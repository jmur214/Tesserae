/**
 * Sentinel-2 at a place: the look service and its routes.
 *
 * Live, it reads the open archive through the egress gateway, only when a
 * person asks and never while local-only is on; what it reads is shown and
 * kept in memory, not stored. Offline, the looks stored with the replays
 * are made by the same code from the bytes captured for them: listings,
 * tile information and classification blocks as received, and the pictures
 * as the crops made when they were captured.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import type { ApiLook, ApiLookKm, ApiLookPick, ApiLookScene, ApiLookStored, ApiLookView, ApiLooks } from '@tesserae/core';
import {
  EgressError,
  S2_CREDIT,
  S2_TEXT_KEY,
  chooseScenes,
  findTile,
  isViewKm,
  monthsBetween,
  onePerPass,
  parseSceneName,
  readPngHeader,
  sceneOverView,
  scenesIn,
  trueColourView,
  type EgressGateway,
  type S2Reader,
  type S2SceneName,
  type S2SceneOverView,
  type S2ViewMeta,
  type TiffHeader,
} from '@tesserae/sources';
import { REPLAYS_DIR } from './replays';

export const LOOK_SOURCE = 'sentinel2-look';
/** Passes read on each side of a time before giving up on a clear one. */
const READ_EACH_SIDE = 6;
/** Passes read for the newest look before giving up on two clear ones. */
const READ_NEWEST = 12;
const DAY = 86_400_000;

export const LOOK_NOTES = [
  'True colour as ESA delivers it: bands 4, 3 and 2 (red, green and blue), brightness scaled by ESA. Nothing is sharpened or recoloured; “Brighten” changes only how it is shown.',
  'Cloud and shadow over the view are from ESA’s scene classification, at 20 m. It often calls smoke, dust, haze and bright ground cloud, and can miss thin cloud: the picture is the check.',
  'A pass is clear when it saw at least 98% of the view and at most 5% of that was cloud, thin cirrus or cloud shadow. Shown at a time: the newest clear pass before it; the first pass after it that saw the view, whatever the classification says, as smoke from the event is often called cloud; and the first clear pass after, if later. Without a time: the newest clear pass and the clear one before it. Where none is clear, the least obscured stands in and is marked.',
  'Times are when the satellite crossed the tile, in UTC. Sentinel-2 passes in the late morning, local solar time, every few days; a pass can cover only part of a tile and miss the place.',
  'Up is the UTM grid’s north; true north differs by the angle given under each picture. The place is marked where its latitude and longitude fall on that grid.',
];

/** A reader that counts what it reads. */
interface Counting extends S2Reader {
  requests: number;
  bytes: number;
}

/** One request and its answer, as captured for a stored look. */
interface Captured {
  url: string;
  start?: number;
  end?: number;
  total?: number | null;
  sha256: string;
  body: string;
}

/** The archive through the egress gateway. `keep` decides which answers are captured. */
export function gatewayReader(gateway: EgressGateway, headers: Map<string, TiffHeader>, keep?: { captured: Captured[]; test: (url: string) => boolean }): Counting {
  const r: Counting = {
    requests: 0,
    bytes: 0,
    headers,
    async get(url) {
      r.requests++;
      const res = await gateway.fetch(LOOK_SOURCE, url);
      r.bytes += res.body.length;
      if (keep?.test(url)) keep.captured.push({ url, sha256: sha(res.body), body: Buffer.from(res.body).toString('base64') });
      return res.body;
    },
    async range(url, start, end) {
      r.requests++;
      const res = await gateway.fetch(LOOK_SOURCE, url, { headers: { range: `bytes=${start}-${end - 1}` } });
      const t = res.headers['content-range']?.split('/')[1];
      const total = t && /^\d+$/.test(t) ? Number(t) : null;
      // A server that ignores the range sends the whole file.
      const bytes = res.status === 206 ? res.body : res.body.subarray(start, end);
      r.bytes += res.body.length;
      if (keep?.test(url)) keep.captured.push({ url, start, end, total, sha256: sha(bytes), body: Buffer.from(bytes).toString('base64') });
      return { bytes, total };
    },
  };
  return r;
}

/** The captured answers, served again; anything not captured is refused. */
export function capturedReader(captured: Captured[]): Counting {
  const find = (url: string, start?: number, end?: number) => {
    const c = captured.find((x) => x.url === url && x.start === start && x.end === end);
    if (!c) throw new Error(`not captured: ${url}${start !== undefined ? ` bytes ${start} to ${end}` : ''}`);
    const body = new Uint8Array(Buffer.from(c.body, 'base64'));
    if (sha(body) !== c.sha256) throw new Error(`captured answer altered: ${url}`);
    return { body, total: c.total ?? null };
  };
  const r: Counting = {
    requests: 0,
    bytes: 0,
    headers: new Map(),
    async get(url) {
      const { body } = find(url);
      r.requests++;
      r.bytes += body.length;
      return body;
    },
    async range(url, start, end) {
      const { body, total } = find(url, start, end);
      r.requests++;
      r.bytes += body.length;
      return { bytes: body, total };
    },
  };
  return r;
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export interface LookQuery {
  lat: number;
  lon: number;
  at: string | null;
  km: ApiLookKm;
}

const sceneApi = (s: S2SceneOverView): ApiLookScene => ({
  id: s.id,
  satellite: s.satellite,
  tile: s.tile,
  time: s.time,
  product: s.product,
  baseline: s.baseline,
  tileData: s.tileData,
  data: s.cover.data,
  obscured: s.cover.obscured,
  cloud: s.cover.cloud,
  cirrus: s.cover.cirrus,
  shadow: s.cover.shadow,
  snow: s.cover.snow,
  clear: s.clear,
});

export function viewApi(meta: S2ViewMeta, url: string): ApiLookView {
  return {
    scene: meta.scene,
    km: meta.km,
    url,
    size: meta.size,
    pixelM: meta.pixelM,
    epsg: meta.epsg,
    originX: meta.originX,
    originY: meta.originY,
    placePx: meta.placePx,
    convergence: meta.convergence,
    noData: meta.noData,
    bytesRead: meta.ranges.reduce((n, x) => n + (x.end - x.start), 0),
  };
}

type Look = Omit<ApiLook, 'mode' | 'stored' | 'title' | 'widths' | 'obtainedAt'>;

/**
 * Find the tile, list its passes in the months around the time (or the
 * last 75 days), read each pass's classification over the view until a
 * clear one is found on each side, choose, and make the chosen pictures.
 */
export async function runLook(r: Counting, q: LookQuery, now: Date, view: (s: S2SceneOverView) => Promise<ApiLookView | null>): Promise<Look> {
  const base: Look = { place: { lat: q.lat, lon: q.lon }, at: q.at, km: q.km, tile: null, scenes: [], unread: 0, picks: [], requests: 0, bytesRead: 0, missing: null, notes: [...LOOK_NOTES], credit: S2_CREDIT(now.getUTCFullYear()) };
  const found = await findTile(r, q.lat, q.lon);
  if (!found) return { ...base, requests: r.requests, bytesRead: r.bytes, missing: 'The archive holds no Sentinel-2 tile over this place. The satellites image land and coastal waters from 56° S to 84° N, and some islands; not the open ocean.' };
  const at = q.at ? Date.parse(q.at) : null;
  const months = at !== null ? monthsBetween(new Date(at - 60 * DAY), new Date(Math.min(now.getTime(), at + 45 * DAY))) : monthsBetween(new Date(now.getTime() - 75 * DAY), now);
  const names = (await scenesIn(r, found.tile, months)).filter((s) => found.years.includes(Number(s.day.slice(0, 4))));
  const read: S2SceneOverView[] = [];
  const failed: string[] = [];
  const over = async (s: S2SceneName) => {
    try {
      const o = await sceneOverView(r, s, q.lat, q.lon, q.km);
      read.push(o);
      return o;
    } catch (e) {
      if (e instanceof EgressError && (e.code === 'local-only' || e.code === 'host-not-allowed' || e.code === 'halted')) throw e;
      failed.push(`${s.id} could not be read: ${(e as Error).message}`);
      return null;
    }
  };
  // Within a day the later product first: a reprocessing, or the larger part of a split pass.
  const newestFirst = (a: S2SceneName, b: S2SceneName) => b.day.localeCompare(a.day) || b.sequence - a.sequence;
  const oldestFirst = (a: S2SceneName, b: S2SceneName) => a.day.localeCompare(b.day) || b.sequence - a.sequence;
  if (q.at) {
    const day = q.at.slice(0, 10);
    let n = 0;
    for (const s of names.filter((x) => x.day <= day).sort(newestFirst)) {
      if (n++ >= READ_EACH_SIDE) break;
      const o = await over(s);
      if (o?.clear && o.time < q.at) break;
    }
    n = 0;
    for (const s of names.filter((x) => x.day >= day).sort(oldestFirst)) {
      if (read.some((x) => x.id === s.id)) continue;
      if (n++ >= READ_EACH_SIDE) break;
      const o = await over(s);
      if (o?.clear && o.time > q.at) break;
    }
  } else {
    let n = 0;
    let clear = 0;
    for (const s of [...names].sort(newestFirst)) {
      if (n++ >= READ_NEWEST) break;
      const o = await over(s);
      if (o?.clear && ++clear >= 2) break;
    }
  }
  const passes = onePerPass(read);
  const picks: ApiLookPick[] = [];
  for (const p of chooseScenes(passes, q.at)) {
    let v: ApiLookView | null = null;
    try {
      v = await view(p.scene);
    } catch (e) {
      if (e instanceof EgressError && (e.code === 'local-only' || e.code === 'host-not-allowed' || e.code === 'halted')) throw e;
      failed.push(`The picture of ${p.scene.id} could not be made: ${(e as Error).message}`);
    }
    picks.push({ role: p.role, scene: p.scene.id, clear: p.scene.clear, view: v });
  }
  const years = [...new Set(picks.map((p) => passes.find((s) => s.id === p.scene)!.time.slice(0, 4)))].sort();
  return {
    ...base,
    tile: found.tile,
    scenes: passes.map(sceneApi),
    unread: names.length - read.length,
    picks: picks.sort((a, b) => passes.find((s) => s.id === a.scene)!.time.localeCompare(passes.find((s) => s.id === b.scene)!.time)),
    requests: r.requests,
    bytesRead: r.bytes,
    missing: passes.length ? null : `No pass over tile ${found.tile} in the months looked at could be read.`,
    notes: [...LOOK_NOTES, ...failed],
    credit: S2_CREDIT(years.length ? years.join(' and ') : now.getUTCFullYear()),
  };
}

/** What a stored look says about itself. */
interface StoredIndex {
  replayId: string;
  title: string;
  placeName: string;
  place: { lat: number; lon: number };
  at: string;
  km: ApiLookKm;
  capturedAt: string;
  /** What the capture read from the archive, true colour included (only part of it is kept). */
  requests: number;
  bytesRead: number;
  /** The pictures made when it was captured, by scene. */
  views: Record<string, string>;
}

const STORED_FILE = /^[A-Za-z0-9_.-]+\.png$/;

export class LookService {
  private readonly headers = new Map<string, TiffHeader>();
  private readonly images = new Map<string, Uint8Array>();
  private readonly looks = new Map<string, { at: number; look: ApiLook }>();
  private readonly storedLooks = new Map<string, ApiLook>();

  constructor(
    private readonly deps: { gateway: EgressGateway | null; localOnly: () => boolean; now: () => Date; dir?: string },
  ) {}

  private get dir(): string {
    return this.deps.dir ?? REPLAYS_DIR;
  }

  status(): 'available' | 'local-only' | 'offline' {
    return !this.deps.gateway ? 'offline' : this.deps.localOnly() ? 'local-only' : 'available';
  }

  private index(replayId: string): StoredIndex | null {
    const f = join(this.dir, replayId, 'look', 'look.json');
    if (!/^[a-z0-9-]+$/.test(replayId) || !existsSync(f)) return null;
    return JSON.parse(readFileSync(f, 'utf8')) as StoredIndex;
  }

  async storedList(): Promise<ApiLookStored[]> {
    if (!existsSync(this.dir)) return [];
    const out: ApiLookStored[] = [];
    for (const x of readdirSync(this.dir).map((id) => this.index(id))) {
      if (!x) continue;
      const look = await this.storedLook(x.replayId);
      const after = look?.picks.find((p) => p.role === 'after')?.view ?? look?.picks.at(-1)?.view ?? null;
      out.push({ replayId: x.replayId, title: x.title, place: x.place, placeName: x.placeName, at: x.at, km: x.km, thumbnail: after?.url ?? null });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

  /** A look stored with a replay, made again from its captured bytes by the same code. */
  async storedLook(replayId: string): Promise<ApiLook | null> {
    const held = this.storedLooks.get(replayId);
    if (held) return held;
    const x = this.index(replayId);
    if (!x) return null;
    const folder = join(this.dir, replayId, 'look');
    const captured = JSON.parse(gunzipSync(readFileSync(join(folder, 'captured.json.gz'))).toString('utf8')) as Captured[];
    const look = await runLook(capturedReader(captured), { lat: x.place.lat, lon: x.place.lon, at: x.at, km: x.km }, new Date(x.capturedAt), async (s) => {
      const file = x.views[s.id];
      if (!file || !STORED_FILE.test(file) || !existsSync(join(folder, file))) return null;
      const meta = JSON.parse(readPngHeader(readFileSync(join(folder, file))).text[S2_TEXT_KEY] ?? 'null') as S2ViewMeta | null;
      return meta ? viewApi(meta, `/api/imagery/looks/${replayId}/${file}`) : null;
    });
    const out: ApiLook = {
      ...look,
      title: x.title,
      mode: 'sample',
      stored: { replayId, capturedAt: x.capturedAt },
      widths: [x.km],
      obtainedAt: x.capturedAt,
      requests: x.requests,
      bytesRead: x.bytesRead,
    };
    this.storedLooks.set(replayId, out);
    return out;
  }

  storedImage(replayId: string, file: string): Buffer | null {
    if (!/^[a-z0-9-]+$/.test(replayId) || !STORED_FILE.test(file)) return null;
    const f = join(this.dir, replayId, 'look', file);
    return existsSync(f) ? readFileSync(f) : null;
  }

  image(key: string): Uint8Array | null {
    return this.images.get(key) ?? null;
  }

  private keep(key: string, png: Uint8Array): void {
    this.images.delete(key);
    this.images.set(key, png);
    // About 40 pictures of 0.5 to 1 MB each.
    while (this.images.size > 40) this.images.delete(this.images.keys().next().value!);
  }

  private reader(): Counting {
    if (!this.deps.gateway) throw new EgressError('network', 'The app is running offline.');
    return gatewayReader(this.deps.gateway, this.headers);
  }

  private async makeView(r: S2Reader, s: S2SceneOverView, q: Pick<LookQuery, 'lat' | 'lon' | 'km'>): Promise<ApiLookView> {
    const key = createHash('sha256').update(`${s.id}|${q.km}|${q.lat.toFixed(6)}|${q.lon.toFixed(6)}`).digest('hex').slice(0, 32);
    const { png, meta } = await trueColourView(r, s, q.lat, q.lon, q.km);
    this.keep(key, png);
    return viewApi(meta, `/api/imagery/look/image/${key}.png`);
  }

  /** A live look. Throws EgressError when the archive cannot be asked. */
  async live(q: LookQuery, title: string | null = null): Promise<ApiLook> {
    const id = `${q.lat.toFixed(6)}|${q.lon.toFixed(6)}|${q.at ?? ''}|${q.km}`;
    const held = this.looks.get(id);
    const now = this.deps.now();
    if (held && now.getTime() - held.at < 10 * 60_000 && (!held.look.picks.length || held.look.picks.every((p) => !p.view || this.images.has(p.view.url.split('/').at(-1)!.replace(/\.png$/, ''))))) return { ...held.look, title };
    const r = this.reader();
    const look = await runLook(r, q, now, (s) => this.makeView(r, s, q));
    const out: ApiLook = { ...look, title, mode: 'live', stored: null, widths: [5, 10, 20], obtainedAt: now.toISOString() };
    this.looks.set(id, { at: now.getTime(), look: out });
    return out;
  }

  /** A live picture of one more pass. */
  async liveView(q: Pick<LookQuery, 'lat' | 'lon' | 'km'> & { scene: string }): Promise<{ view: ApiLookView; scene: ApiLookScene }> {
    const r = this.reader();
    const name = parseSceneName(q.scene);
    if (!name) throw new Error('not a Sentinel-2 scene name');
    const s = await sceneOverView(r, name, q.lat, q.lon, q.km);
    return { view: await this.makeView(r, s, q), scene: sceneApi(s) };
  }
}

/** Capture a look for a replay: run it live, keep every answer but the true-colour blocks, and keep the pictures made. */
export async function captureLook(gateway: EgressGateway, x: Omit<StoredIndex, 'capturedAt' | 'views' | 'requests' | 'bytesRead'>, dir = REPLAYS_DIR, log: (s: string) => void = () => {}): Promise<void> {
  const captured: Captured[] = [];
  const r = gatewayReader(gateway, new Map(), { captured, test: (url) => !url.endsWith('/TCI.tif') });
  const folder = join(dir, x.replayId, 'look');
  mkdirSync(folder, { recursive: true });
  const views: Record<string, string> = {};
  const now = new Date();
  const look = await runLook(r, { lat: x.place.lat, lon: x.place.lon, at: x.at, km: x.km }, now, async (s) => {
    const { png, meta } = await trueColourView(r, s, x.place.lat, x.place.lon, x.km);
    const file = `${s.id}-${x.km}km.png`;
    writeFileSync(join(folder, file), png);
    views[s.id] = file;
    log(`  picture ${file}: ${Math.round(png.length / 1024)} KB, ${meta.ranges.length} ranges read, ${Math.round(meta.noData * 100)}% without data`);
    return viewApi(meta, file);
  });
  for (const s of look.scenes) log(`  ${s.id} ${s.time} data ${(s.data * 100).toFixed(1)}% obscured ${(s.obscured * 100).toFixed(1)}%${s.clear ? ' clear' : ''}`);
  for (const p of look.picks) log(`  ${p.role}: ${p.scene}${p.clear ? '' : ' (not clear)'}`);
  for (const n of look.notes.slice(LOOK_NOTES.length)) log(`  note: ${n}`);
  writeFileSync(join(folder, 'captured.json.gz'), gzipSync(Buffer.from(JSON.stringify(captured))));
  const index: StoredIndex = { ...x, capturedAt: now.toISOString(), requests: look.requests, bytesRead: look.bytesRead, views };
  writeFileSync(join(folder, 'look.json'), `${JSON.stringify(index, null, 2)}\n`);
  log(`  ${look.requests} requests, ${Math.round(look.bytesRead / 1024)} KB read; ${captured.length} answers kept`);
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

function query(body: Record<string, unknown>): LookQuery | string {
  const lat = num(body.lat);
  const lon = num(body.lon);
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return 'Give a latitude (−90 to 90) and a longitude (−180 to 180).';
  const km = body.km === undefined ? 5 : num(body.km);
  if (!isViewKm(km)) return 'The width must be 5, 10 or 20 km.';
  let at: string | null = null;
  if (body.at !== undefined && body.at !== null && body.at !== '') {
    const t = typeof body.at === 'string' ? Date.parse(body.at) : NaN;
    if (Number.isNaN(t)) return 'The time must be a date and time, such as 2025-04-26T08:30:00Z.';
    at = new Date(t).toISOString();
  }
  return { lat, lon, at, km };
}

function refusal(e: unknown): { code: number; body: { error: string; message: string } } {
  if (e instanceof EgressError) {
    if (e.code === 'local-only') return { code: 409, body: { error: 'local-only', message: 'Local only is on, so Sentinel-2’s archive is not asked. Turn it off to look: Amazon Web Services would see roughly which place you look at.' } };
    if (e.code === 'rate-limited') return { code: 429, body: { error: 'rate-limited', message: e.message } };
    return { code: 502, body: { error: e.code, message: e.message } };
  }
  return { code: 500, body: { error: 'failed', message: (e as Error).message } };
}

export function lookRoutes(app: FastifyInstance, deps: { service: LookService; learns: string }): void {
  const s = deps.service;
  app.get('/api/imagery/looks', async (): Promise<ApiLooks> => ({ stored: await s.storedList(), live: s.status(), learns: deps.learns }));
  app.get<{ Params: { id: string } }>('/api/imagery/looks/:id', async (req, reply) => {
    const look = await s.storedLook(req.params.id);
    return look ?? reply.code(404).send({ error: 'not-found', message: 'No look is stored with that replay.' });
  });
  app.get<{ Params: { id: string; file: string } }>('/api/imagery/looks/:id/:file', async (req, reply) => {
    const png = s.storedImage(req.params.id, req.params.file);
    if (!png) return reply.code(404).send({ error: 'not-found' });
    return reply.type('image/png').header('cache-control', 'public, max-age=86400').send(png);
  });
  app.get<{ Params: { key: string } }>('/api/imagery/look/image/:key', async (req, reply) => {
    const png = s.image(req.params.key.replace(/\.png$/, ''));
    if (!png) return reply.code(404).send({ error: 'not-found', message: 'That picture is no longer held: look again.' });
    return reply.type('image/png').header('cache-control', 'private, max-age=3600').send(Buffer.from(png));
  });
  app.post<{ Body: Record<string, unknown> }>('/api/imagery/look', async (req, reply) => {
    const q = query(req.body ?? {});
    if (typeof q === 'string') return reply.code(400).send({ error: 'bad-request', message: q });
    const state = s.status();
    if (state === 'offline') return reply.code(503).send({ error: 'offline', message: 'The app is running offline, so Sentinel-2’s archive cannot be asked. The looks stored with the replays can be shown.' });
    try {
      return await s.live(q, typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : null);
    } catch (e) {
      const r = refusal(e);
      return reply.code(r.code).send(r.body);
    }
  });
  app.post<{ Body: Record<string, unknown> }>('/api/imagery/look/view', async (req, reply) => {
    const q = query(req.body ?? {});
    if (typeof q === 'string') return reply.code(400).send({ error: 'bad-request', message: q });
    const scene = typeof req.body?.scene === 'string' ? req.body.scene : '';
    if (s.status() === 'offline') return reply.code(503).send({ error: 'offline', message: 'The app is running offline: only the pictures stored with the replays can be shown.' });
    try {
      return await s.liveView({ ...q, scene });
    } catch (e) {
      const r = refusal(e);
      return reply.code(r.code).send(r.body);
    }
  });
}
