/**
 * Imagery: the newest infrared scan from each geostationary satellite, the
 * scans held for a loop, and one mosaic of them on a latitude and longitude
 * grid for the map. Images are served as stored, by their hash, and only
 * those an imagery source stored: never any other raw body.
 */
import { createHash } from 'node:crypto';
import { basisOf, type IntelReader } from '@tesserae/analysis';
import { type ApiImagery, type ApiImageryFrame, type ApiImagerySatellite, type ApiMapLayer, type GeoNavigation, IR_STEP_K, MOSAIC_MAX_ZENITH, satellitePosition } from '@tesserae/core';
import { type DefinedSource, type IrRecord, IR_KEEP_IMAGES, LIMB_ZENITH, encodeGreyPng, meteosatCredit, readIrImage, readIrMeta } from '@tesserae/sources';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Repos } from './repos';

/** West to east, as they sit over the Earth. */
export const IMAGERY_SOURCES = ['goes-west-ir', 'goes-east-ir', 'meteosat-0-ir', 'meteosat-iodc-ir', 'himawari-ir'] as const;

/** EUMETSAT's two positions, which between them see Europe, Africa, the Middle East and Central Asia. */
const METEOSAT_SOURCES: readonly string[] = ['meteosat-0-ir', 'meteosat-iodc-ir'];

/** The mosaic's grid: 0.1°, every longitude, and the latitudes any of them can see within 80°. */
export const MOSAIC_GRID = { lon0: -179.95, lat0: 71.95, step: 0.1, width: 3600, height: 1440 } as const;

export const IMAGERY_NOTES = [
  'Brightness temperature is what the satellite measures near 10.4 µm (10.8 µm for Meteosat), not the air temperature. Cold usually means a high cloud top; thin high cloud reads warmer than its height, and a cold, clear surface (snow, a desert at night) can read like low cloud.',
  'Cloud is drawn shifted away from the satellite by its height times the tangent of the viewing angle: a 10 km cloud top seen at 60° appears about 17 km from where it is.',
  `GOES and Himawari are stored averaged 2 by 2 (4 km below the satellite, coarser towards the edge of its view), a scan every 10 minutes taking about 9.5, north to south. Meteosat is stored at its own 3 km, the hourly scan only, which takes about 12 minutes, south to north. All are coded in ${IR_STEP_K.toFixed(2)} K steps.`,
];

/** What the map cannot show, given which satellites are held. */
export function imageryGap(held: readonly string[]): string {
  const missing = METEOSAT_SOURCES.filter((id) => !held.includes(id));
  if (!missing.length) return 'Beyond about 70° north and south no geostationary satellite sees within 80° of straight down, so the polar regions stay blank.';
  const what = missing.length === 2 ? 'Europe, Africa, the Middle East and Central Asia are' : missing[0] === 'meteosat-0-ir' ? 'Europe, Africa and the eastern Atlantic are' : 'The Middle East, Central Asia and the western Indian Ocean are';
  return `${what} seen within 80° of straight down only by Meteosat (${missing.map((id) => (id === 'meteosat-0-ir' ? 'at 0°' : 'at 45.5° E')).join(' and ')}), and no scan from it is held. It needs a free EUMETSAT account; the polar regions beyond about 70° stay blank in any case.`;
}

/** Kept for callers that show the gap with every satellite held. */
export const IMAGERY_GAP = imageryGap(IMAGERY_SOURCES);

const frameUrl = (sha: string) => `/api/imagery/frames/${sha}.png`;

interface Held {
  sha: string;
  mode: 'live' | 'sample';
  meta: IrRecord;
}

export class ImageryService {
  /** A stored image never changes under its hash, so what is read from it is kept. */
  private readonly metas = new Map<string, IrRecord>();
  private mosaicCache: { key: string; png: Uint8Array; coverage: number } | null = null;

  constructor(
    private readonly repos: Repos,
    private readonly sources: readonly DefinedSource[],
  ) {}

  private meta(sha: string): IrRecord | null {
    let m = this.metas.get(sha);
    if (!m) {
      const body = this.repos.intel.rawBody(sha)?.body;
      if (!body) return null;
      m = readIrMeta(body);
      this.metas.set(sha, m);
    }
    return m;
  }

  /** Every scan an imagery source holds, oldest first. */
  held(sourceId: string): Held[] {
    return this.repos.intel
      .heldBodies(sourceId, 'latest', IR_KEEP_IMAGES)
      .map((r) => {
        const meta = this.meta(r.raw_sha256);
        return meta ? { sha: r.raw_sha256, mode: r.mode, meta } : null;
      })
      .filter((h): h is Held => !!h)
      .sort((a, b) => a.meta.scanEnd.localeCompare(b.meta.scanEnd));
  }

  /** A stored image's bytes, only if an imagery source stored it: no other raw body is ever served. */
  image(sha: string): Buffer | null {
    return this.isImage(sha) ? (this.repos.intel.rawBody(sha)?.body ?? null) : null;
  }

  /** Whether a hash names an image an imagery source stored. */
  isImage(sha: string): boolean {
    return IMAGERY_SOURCES.some((id) => this.repos.intel.heldBodies(id, 'latest', IR_KEEP_IMAGES).some((r) => r.raw_sha256 === sha));
  }

  /** The newest scan each satellite holds: the one its endpoint state is built from. */
  private latest(sourceId: string): Held | null {
    const st = this.repos.intel.state(sourceId, 'latest');
    if (!st?.raw_sha256) return null;
    const meta = this.meta(st.raw_sha256);
    return meta ? { sha: st.raw_sha256, mode: st.mode, meta } : null;
  }

  overview(r: IntelReader): ApiImagery {
    const satellites: ApiImagerySatellite[] = [];
    const missing: ApiImagery['missing'] = [];
    for (const id of IMAGERY_SOURCES) {
      const def = this.sources.find((s) => s.manifest.id === id);
      const info = r.source(id);
      if (!def || !info) continue;
      const latest = this.latest(id);
      const st = r.endpoint<IrRecord>(id, 'latest');
      if (!latest || !st) {
        missing.push({ sourceId: id, name: def.manifest.name, reason: 'Nothing held yet: no sample is loaded and nothing has been fetched.' });
        continue;
      }
      const m = latest.meta;
      const frame = (h: Held): ApiImageryFrame => ({ id: h.sha, url: frameUrl(h.sha), scanStart: h.meta.scanStart, scanEnd: h.meta.scanEnd, mode: h.mode });
      const frames = this.held(id).map(frame);
      const notes: string[] = [];
      if (m.bundled) notes.push(`${m.bundled} The stored copy fetched live is twice as sharp.`);
      if (m.stated) notes.push('Decoded counts agree with the file’s own statistics: the same pixel count, and minimum, maximum and mean within one count.');
      if (m.cleared) notes.push(`${m.cleared.toLocaleString('en-GB')} pixels that look past the Earth’s edge were cleared: space reads colder than any cloud.`);
      if (m.limbCleared) notes.push(`${m.limbCleared.toLocaleString('en-GB')} pixels the satellite saw more than ${LIMB_ZENITH}° from straight down, from where it stood, were cleared: they smear, and ${Math.abs(m.subsatelliteLat ?? 0) >= 1 ? `with the satellite ${Math.abs(m.subsatelliteLat!).toFixed(1)}° ${m.subsatelliteLat! < 0 ? 'south' : 'north'} of the equator, its grid’s far edge read colder than any cloud` : 'the long path through the air reads too cold'}.`);
      if (m.subsatelliteLat !== undefined && Math.abs(m.subsatelliteLat) >= 1) notes.push(`${m.satellite} is in an inclined orbit and stood ${Math.abs(m.subsatelliteLat).toFixed(1)}° ${m.subsatelliteLat < 0 ? 'south' : 'north'} of the equator during this scan. Its image is resampled to a grid centred on the equator, so places are right; view angles and the map’s choice of satellite are measured from where it stood.`);
      if (m.flagged) notes.push(`${m.flagged.toLocaleString('en-GB')} pixels set aside by the provider’s quality flags.`);
      satellites.push({
        sourceId: id,
        position: m.position,
        satellite: m.satellite,
        provider: def.manifest.provider,
        band: m.band,
        wavelengthUm: m.wavelengthUm,
        km: m.km,
        subsatelliteLon: m.subsatelliteLon,
        subsatelliteLat: m.subsatelliteLat ?? null,
        channelLabel: `${m.satellite.startsWith('Meteosat') ? 'Channel' : 'Band'} ${m.band}`,
        scanDirection: m.satellite.startsWith('Meteosat') ? 'south to north' : 'north to south',
        nav: m.nav,
        coding: { ...m.coding, stepK: IR_STEP_K },
        basis: basisOf(info, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale }),
        latest: frame(latest),
        frames: frames.length ? frames : [frame(latest)],
        fetchEverySeconds: def.manifest.cadence.fetchEverySeconds,
        keeps: IR_KEEP_IMAGES,
        earth: m.earth,
        // EUMETSAT asks for the year of the data in its credit.
        credit: METEOSAT_SOURCES.includes(id) ? meteosatCredit(new Date(m.scanStart).getUTCFullYear()) : (def.manifest.licence.attribution ?? def.manifest.licence.name),
        notes,
      });
    }
    const mosaic = satellites.length ? this.mosaicInfo(satellites) : null;
    return { satellites, missing, mosaic, gap: imageryGap(satellites.map((s) => s.sourceId)), notes: IMAGERY_NOTES };
  }

  /** Make the current mosaic ahead of its first request. */
  warm(r: IntelReader): void {
    const o = this.overview(r);
    if (o.satellites.length) this.mosaic(this.mosaicKey(o.satellites.map((s) => s.latest.id)));
  }

  /** The map's cloud layer: the mosaic, with each satellite's part and what blank means. */
  mapLayer(r: IntelReader): ApiMapLayer {
    const o = this.overview(r);
    const base = { id: 'clouds' as const, points: [], areas: [], countries: [], cells: [], coverage: null, coverageLabel: null, steps: null };
    if (!o.mosaic) return { ...base, state: 'not-held', bases: [], summary: 'No infrared image is held.', image: null, notes: o.missing.map((m) => `${m.name}: ${m.reason}`) };
    const built = this.mosaic(this.mosaicKey(o.satellites.map((s) => s.latest.id)));
    if (!built) throw new Error('The newest images changed while the picture was being made: ask again.');
    const pct = Math.round(built.coverage * 100);
    return {
      ...base,
      state: 'shown',
      bases: o.satellites.map((s) => s.basis),
      summary: `The newest infrared scan from ${o.satellites.length === 1 ? 'one satellite' : `${o.satellites.length} satellites`}, on one map: ${pct}% of the Earth’s surface seen within ${MOSAIC_MAX_ZENITH}° of straight down.`,
      image: {
        url: o.mosaic.url,
        lon0: o.mosaic.lon0,
        lat0: o.mosaic.lat0,
        step: o.mosaic.step,
        width: o.mosaic.width,
        height: o.mosaic.height,
        coding: o.satellites[0]!.coding,
        parts: o.satellites.map((s) => ({ sourceId: s.sourceId, satellite: s.satellite, position: s.position, subsatelliteLon: s.subsatelliteLon, scanStart: s.latest.scanStart, scanEnd: s.latest.scanEnd, mode: s.latest.mode, nav: s.nav })),
        maxZenith: o.mosaic.maxZenith,
        coverage: built.coverage,
        gap: o.gap,
      },
      notes: [
        ...o.satellites.map((s) => `${s.position} (${s.satellite}): scanned ${s.latest.scanStart.slice(11, 16)} to ${s.latest.scanEnd.slice(11, 16)} UTC on ${s.latest.scanEnd.slice(0, 10)}.`),
        ...o.missing.map((m) => `${m.name}: ${m.reason}`),
        o.gap,
      ],
    };
  }

  private mosaicKey(shas: string[]): string {
    return createHash('sha256').update(shas.join(',')).digest('hex').slice(0, 24);
  }

  private mosaicInfo(sats: ApiImagerySatellite[]): ApiImagery['mosaic'] {
    const key = this.mosaicKey(sats.map((s) => s.latest.id));
    return { url: `/api/imagery/mosaic/${key}.png`, ...MOSAIC_GRID, maxZenith: MOSAIC_MAX_ZENITH, from: sats.map((s) => s.sourceId) };
  }

  /** The mosaic PNG for a key, built on first request from the newest scans; null if the key is not the current one. */
  mosaic(key: string): { png: Uint8Array; coverage: number } | null {
    const latest = IMAGERY_SOURCES.map((id) => this.latest(id)).filter((h): h is Held => !!h);
    if (!latest.length || this.mosaicKey(latest.map((h) => h.sha)) !== key) return null;
    if (this.mosaicCache?.key !== key) {
      const images = latest.map((h) => {
        const { meta, codes } = readIrImage(this.repos.intel.rawBody(h.sha)!.body);
        return { nav: meta.nav, codes };
      });
      const built = buildMosaic(images);
      this.mosaicCache = {
        key,
        coverage: built.coverage,
        png: encodeGreyPng(MOSAIC_GRID.width, MOSAIC_GRID.height, built.codes, {
          'tesserae-mosaic': JSON.stringify({ ...MOSAIC_GRID, maxZenith: MOSAIC_MAX_ZENITH, from: latest.map((h) => ({ satellite: h.meta.satellite, scanStart: h.meta.scanStart, scanEnd: h.meta.scanEnd, sha256: h.sha })), coverage: built.coverage }),
        }),
      };
    }
    return { png: this.mosaicCache.png, coverage: this.mosaicCache.coverage };
  }
}

/**
 * Each grid point takes the code of the pixel that sees it in the satellite
 * that sees it most directly, within MOSAIC_MAX_ZENITH; 0 where none does.
 * The same choice as bestView and latLonToPixel in @tesserae/core, with
 * what depends only on the row or the column worked out once.
 */
export function buildMosaic(images: { nav: GeoNavigation; codes: Uint8Array }[], grid: { lon0: number; lat0: number; step: number; width: number; height: number } = MOSAIC_GRID): { codes: Uint8Array; coverage: number } {
  const DEG = Math.PI / 180;
  const out = new Uint8Array(grid.width * grid.height);
  const cosL = new Float64Array(grid.width);
  const sinL = new Float64Array(grid.width);
  for (let i = 0; i < grid.width; i++) {
    const lam = (grid.lon0 + i * grid.step) * DEG;
    cosL[i] = Math.cos(lam);
    sinL[i] = Math.sin(lam);
  }
  const sats = images.map(({ nav, codes }) => ({
    nav,
    codes,
    // View angles from where the satellite stood; the pixel lookup below uses its grid, which is centred on the equator.
    ...((p) => ({ sx: p.x, sy: p.y, sz: p.z }))(satellitePosition(nav)),
    c0: Math.cos(nav.lon0 * DEG),
    s0: Math.sin(nav.lon0 * DEG),
    e2: 1 - (nav.rpol * nav.rpol) / (nav.req * nav.req),
  }));
  const minCos = Math.cos(MOSAIC_MAX_ZENITH * DEG);
  let covered = 0;
  let total = 0;
  for (let j = 0; j < grid.height; j++) {
    const phi = (grid.lat0 - j * grid.step) * DEG;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    // The row's ground points and normals, and each satellite's geocentric radius and latitude.
    const rows = sats.map((s) => {
      const N = s.nav.req / Math.sqrt(1 - s.e2 * sp * sp);
      const phic = Math.atan((1 - s.e2) * Math.tan(phi));
      const rc = s.nav.rpol / Math.sqrt(1 - s.e2 * Math.cos(phic) ** 2);
      return { N, pz: N * (1 - s.e2) * sp, rcc: rc * Math.cos(phic), rcs: rc * Math.sin(phic) };
    });
    for (let i = 0; i < grid.width; i++) {
      total += cp;
      let best = -1;
      let bestCos = minCos;
      for (let k = 0; k < sats.length; k++) {
        const s = sats[k]!;
        const row = rows[k]!;
        const vx = s.sx - row.N * cp * cosL[i]!;
        const vy = s.sy - row.N * cp * sinL[i]!;
        const vz = s.sz - row.pz;
        const cz = (vx * cp * cosL[i]! + vy * cp * sinL[i]! + vz * sp) / Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (cz > bestCos) {
          bestCos = cz;
          best = k;
        }
      }
      if (best < 0) continue;
      const s = sats[best]!;
      const row = rows[best]!;
      const cd = cosL[i]! * s.c0 + sinL[i]! * s.s0;
      const sd = sinL[i]! * s.c0 - cosL[i]! * s.s0;
      const X = row.rcc * cd;
      const Y = row.rcc * sd;
      const Z = row.rcs;
      const tmp = s.nav.h - X;
      const x = s.nav.sweep === 'x' ? Math.atan(Y / Math.hypot(Z, tmp)) : Math.atan(Y / tmp);
      const y = s.nav.sweep === 'x' ? Math.atan(Z / tmp) : Math.atan(Z / Math.hypot(Y, tmp));
      const col = Math.round((x - s.nav.x0) / s.nav.dx);
      const r = Math.round((y - s.nav.y0) / s.nav.dy);
      if (col < 0 || r < 0 || col >= s.nav.width || r >= s.nav.height) continue;
      const code = s.codes[r * s.nav.width + col]!;
      out[j * grid.width + i] = code;
      if (code) covered += cp;
    }
  }
  // The share of the Earth's surface with data, cells weighted by the cosine of latitude; the grid leaves out only the poles beyond 72°, which no satellite here sees.
  const sphere = total / Math.sin(grid.lat0 * DEG + (grid.step * DEG) / 2);
  return { codes: out, coverage: covered / sphere };
}

function sendPng(reply: FastifyReply, png: Uint8Array) {
  return reply.header('content-type', 'image/png').header('cache-control', 'private, max-age=31536000, immutable').send(Buffer.from(png));
}

export function imageryRoutes(app: FastifyInstance, deps: { service: ImageryService; reader: () => IntelReader }): void {
  app.get('/api/imagery', async (): Promise<ApiImagery> => deps.service.overview(deps.reader()));

  // The mosaic takes a second or two to make: made once the server is up, not while the map waits for it.
  let closed = false;
  app.addHook('onClose', async () => {
    closed = true;
  });
  setTimeout(() => {
    if (closed) return;
    try {
      deps.service.warm(deps.reader());
    } catch {
      // Made on request instead, where a failure is reported.
    }
  }, 50).unref();

  app.get<{ Params: { file: string } }>('/api/imagery/frames/:file', async (req, reply) => {
    const sha = /^([0-9a-f]{64})\.png$/.exec(req.params.file)?.[1];
    const body = sha ? deps.service.image(sha) : null;
    if (!body) return reply.code(404).send({ error: 'unknown-image' });
    return sendPng(reply, body);
  });

  app.get<{ Params: { file: string } }>('/api/imagery/mosaic/:file', async (req, reply) => {
    const key = /^([0-9a-f]{24})\.png$/.exec(req.params.file)?.[1];
    const m = key ? deps.service.mosaic(key) : null;
    if (!m) return reply.code(404).send({ error: 'unknown-mosaic', message: 'Not the current mosaic: ask /api/imagery for its address.' });
    return sendPng(reply, m.png);
  });
}
