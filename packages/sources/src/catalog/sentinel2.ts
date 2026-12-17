/**
 * Sentinel-2 at a place: true-colour pictures of one place from the newest
 * passes, read from the open archive of ESA's level-2A products that
 * Element 84 keeps on AWS as cloud-optimised GeoTIFFs.
 *
 * A lookup service, not a feed. It is asked about one place when a person
 * asks; reading the archive tells Amazon Web Services which tile, and
 * which blocks of it, are read: roughly which place is looked at. Never
 * asked while local-only is on. What it returns is shown, not stored.
 *
 * For each pass over the place's tile, ESA's scene classification is read
 * over the view itself, to say how much of the view it saw and how much of
 * that was cloud or cloud shadow; then the true-colour picture is read for
 * the passes chosen, only the blocks the view needs.
 */
import { createHash } from 'node:crypto';
import { sentinel2Tiles, tileParts, toUtm, utmOfEpsg, type UtmZone } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { collect, json, xml } from '../formats';
import { encodePng } from '../formats/png';
import { readTiffHeader, readWindow, type ReadRange, type TiffHeader, type TiffImage, type Window } from '../formats/tiff';

export const S2_HOST = 'sentinel-cogs.s3.us-west-2.amazonaws.com';
export const S2_ROOT = `https://${S2_HOST}`;
export const S2_PREFIX = 'sentinel-s2-l2a-cogs';
/** The PNG text chunk that holds a view's record. */
export const S2_TEXT_KEY = 'tesserae-s2';

/** The views offered: ground width in km, as named, and how each is read. All are 512 pixels square. */
export const S2_VIEWS = {
  5: { level: 0, pixelM: 10 },
  10: { level: 1, pixelM: 20 },
  20: { level: 2, pixelM: 40 },
} as const;
export type S2ViewKm = keyof typeof S2_VIEWS;
export const S2_VIEW_PIXELS = 512;
export const isViewKm = (v: unknown): v is S2ViewKm => v === 5 || v === 10 || v === 20;

/** A scene is clear over a view when it saw at least this share of it… */
export const S2_CLEAR_DATA = 0.98;
/** …and cloud, thin cirrus or cloud shadow covered at most this share of what it saw. */
export const S2_CLEAR_OBSCURED = 0.05;

/** ESA's scene classification (SCL), level 2A. */
export const SCL_CLASSES: Record<number, string> = {
  0: 'no data',
  1: 'saturated or defective',
  2: 'dark area or topographic shadow',
  3: 'cloud shadow',
  4: 'vegetation',
  5: 'not vegetated',
  6: 'water',
  7: 'unclassified',
  8: 'cloud, medium probability',
  9: 'cloud, high probability',
  10: 'thin cirrus',
  11: 'snow or ice',
};

export const S2_CREDIT = (year: number | string) => `Contains modified Copernicus Sentinel data ${year}, processed by ESA; read from Element 84’s cloud-optimised archive on AWS.`;

/** A scene folder's name, as the archive writes it: S2B_40RDR_20250427_0_L2A. */
export interface S2SceneName {
  id: string;
  satellite: string;
  tile: string;
  /** The UTC day, from the name. */
  day: string;
  /** Products of the same day and tile are numbered from 0: reprocessings, or a pass split in two. */
  sequence: number;
}

export function parseSceneName(name: string): S2SceneName | null {
  const m = /^S2([A-D])_(\d{1,2}[C-HJ-NP-X][A-HJ-NP-Z][A-HJ-NP-V])_(\d{4})(\d{2})(\d{2})_(\d+)_L2A$/.exec(name);
  if (!m) return null;
  return { id: name, satellite: `Sentinel-2${m[1]}`, tile: m[2]!, day: `${m[3]}-${m[4]}-${m[5]}`, sequence: Number(m[6]) };
}

/** The folder holding a tile's scenes, with a month (1 to 12) if given: the archive writes months unpadded. */
export function tileFolder(tile: string, year?: number, month?: number): string {
  const t = tileParts(tile);
  if (!t) throw new Error(`not a Sentinel-2 tile: ${tile}`);
  const base = `${S2_PREFIX}/${t.zone}/${t.band}/${t.square}/`;
  return year === undefined ? base : month === undefined ? `${base}${year}/` : `${base}${year}/${month}/`;
}

export function sceneFolder(scene: S2SceneName): string {
  const [y, m] = scene.day.split('-').map(Number) as [number, number];
  return `${tileFolder(scene.tile, y, m)}${scene.id}/`;
}

/** A listing of one folder level: the folders under a prefix. */
export function listingUrl(prefix: string, token?: string): string {
  return `${S2_ROOT}/?list-type=2&delimiter=/&prefix=${encodeURI(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
}

interface ListBucketResult {
  ListBucketResult?: { Prefix?: string; IsTruncated?: boolean | string; NextContinuationToken?: string; CommonPrefixes?: { Prefix?: string } | { Prefix?: string }[] };
}

/** The sub-folders an S3 listing names, as their last path part. */
export function parseListing(body: Uint8Array): { folders: string[]; truncated: boolean; next: string | null } {
  const r = xml<ListBucketResult>(body).ListBucketResult;
  if (!r) throw new Error('not an S3 listing');
  const cps = r.CommonPrefixes === undefined ? [] : Array.isArray(r.CommonPrefixes) ? r.CommonPrefixes : [r.CommonPrefixes];
  const folders = cps.map((c) => String(c.Prefix ?? '').replace(/\/$/, '').split('/').at(-1)!).filter(Boolean);
  return { folders, truncated: String(r.IsTruncated) === 'true', next: r.NextContinuationToken ?? null };
}

/** A scene's tile information (tileinfo_metadata.json, about 1 KB). */
export interface S2TileInfo {
  /** When the satellite crossed the tile, UTC. */
  time: string;
  /** Share of the whole tile with data, 0 to 1. */
  tileData: number;
  product: string;
  /** ESA's processing baseline, as 05.11. */
  baseline: string | null;
}

export function parseTileInfo(body: Uint8Array): S2TileInfo {
  const d = json<Record<string, unknown>>(body);
  const time = typeof d.timestamp === 'string' && !Number.isNaN(Date.parse(d.timestamp)) ? new Date(d.timestamp).toISOString() : null;
  const cover = typeof d.dataCoveragePercentage === 'number' ? d.dataCoveragePercentage / 100 : null;
  const product = typeof d.productName === 'string' ? d.productName : null;
  if (!time || cover === null || !product) throw new Error('tile information without a time, coverage or product name');
  const b = /_N(\d{2})(\d{2})_/.exec(product);
  return { time, tileData: cover, product, baseline: b ? `${b[1]}.${b[2]}` : null };
}

/**
 * What the scene classification says about a view. Shares are of the view
 * (data) or of what was seen (the rest). Pixels ESA marks as saturated or
 * defective count as not seen: the true-colour picture is black there (at
 * Toropets on 16 September 2024, an 11% stripe across the view).
 */
export interface S2Cover {
  pixels: number;
  data: number;
  obscured: number;
  cloud: number;
  cirrus: number;
  shadow: number;
  snow: number;
}

export function sceneCover(scl: Uint8Array): S2Cover {
  const n = new Array<number>(16).fill(0);
  for (const v of scl) n[v < 16 ? v : 15]!++;
  const seen = scl.length - n[0]! - n[1]!;
  const of = (k: number) => (seen ? k / seen : 0);
  return {
    pixels: scl.length,
    data: scl.length ? seen / scl.length : 0,
    obscured: of(n[3]! + n[8]! + n[9]! + n[10]!),
    cloud: of(n[8]! + n[9]!),
    cirrus: of(n[10]!),
    shadow: of(n[3]!),
    snow: of(n[11]!),
  };
}

export const isClear = (c: Pick<S2Cover, 'data' | 'obscured'>) => c.data >= S2_CLEAR_DATA && c.obscured <= S2_CLEAR_OBSCURED;

/** Where a view lies in one image of a file. */
export interface S2ViewPlace {
  window: Window;
  zone: UtmZone;
  epsg: number;
  /** The view's top-left corner and pixel size on the file's UTM grid. */
  originX: number;
  originY: number;
  pixelM: number;
  /** The place, in the view's pixels (from its top-left corner). */
  placePx: { x: number; y: number };
  /** Grid convergence at the place, degrees: true north is this far anticlockwise of up. */
  convergence: number;
}

/** A window of `size` pixels centred on a place, in an image whose pixels are `pixelM` on the ground. */
export function viewPlace(header: TiffHeader, img: TiffImage, size: number, lat: number, lon: number): S2ViewPlace {
  const g = header.geo;
  if (!g || g.epsg === null) throw new Error('the file states no position or no projection');
  const zone = utmOfEpsg(g.epsg);
  if (!zone) throw new Error(`the file is on EPSG ${g.epsg}, not a UTM zone`);
  const pixelM = img.pixelScale![0];
  const p = toUtm(lat, lon, zone);
  const col = (p.easting - g.originX) / pixelM;
  const row = (g.originY - p.northing) / pixelM;
  const c0 = Math.round(col - size / 2);
  const r0 = Math.round(row - size / 2);
  return {
    window: { col: c0, row: r0, width: size, height: size },
    zone,
    epsg: g.epsg,
    originX: g.originX + c0 * pixelM,
    originY: g.originY - r0 * pixelM,
    pixelM,
    placePx: { x: col - c0, y: row - r0 },
    convergence: p.convergence,
  };
}

/** How the module reads the archive: a whole small file, or a byte range of a large one. */
export interface S2Reader {
  /** A whole file or listing. */
  get(url: string): Promise<Uint8Array>;
  /** Bytes start to end (end exclusive), and the file's whole length if the server says. */
  range(url: string, start: number, end: number): Promise<{ bytes: Uint8Array; total: number | null }>;
  /** Headers already read, by URL: files in the archive do not change. */
  headers?: Map<string, TiffHeader>;
}

/** A file's header, read once. The classification's directories fit in its first 16 KB; true colour's in 64 KB. */
async function headerOf(r: S2Reader, url: string, first = 65_536): Promise<TiffHeader> {
  const held = r.headers?.get(url);
  if (held) return held;
  const { header } = await readTiffHeader((s, e) => r.range(url, s, e), first);
  r.headers?.set(url, header);
  return header;
}

/** The tile holding a place that the archive has, best first, with the years it holds. */
export async function findTile(r: S2Reader, lat: number, lon: number): Promise<{ tile: string; years: number[]; margin: number } | null> {
  for (const c of sentinel2Tiles(lat, lon)) {
    const years = parseListing(await r.get(listingUrl(tileFolder(c.tile)))).folders.map(Number).filter((y) => y >= 2015 && y <= 2100);
    if (years.length) return { tile: c.tile, years: years.sort((a, b) => a - b), margin: c.margin };
  }
  return null;
}

/** The scenes of a tile in some months, as named by the archive. */
export async function scenesIn(r: S2Reader, tile: string, months: { year: number; month: number }[]): Promise<S2SceneName[]> {
  const out: S2SceneName[] = [];
  for (const m of months) {
    let token: string | undefined;
    do {
      const l = parseListing(await r.get(listingUrl(tileFolder(tile, m.year, m.month), token)));
      for (const f of l.folders) {
        const s = parseSceneName(f);
        if (s && s.tile === tile) out.push(s);
      }
      token = l.truncated && l.next ? l.next : undefined;
    } while (token);
  }
  return out;
}

/** A scene as seen over one view: when, how much of the view it saw, and how much of that was obscured. */
export interface S2SceneOverView extends S2SceneName {
  time: string;
  tileData: number;
  product: string;
  baseline: string | null;
  cover: S2Cover;
  clear: boolean;
}

/** Read a scene's tile information and its classification over a view (the classification is 20 m, coarser at 20 km). */
export async function sceneOverView(r: S2Reader, scene: S2SceneName, lat: number, lon: number, km: S2ViewKm): Promise<S2SceneOverView> {
  const folder = `${S2_ROOT}/${sceneFolder(scene)}`;
  const info = parseTileInfo(await r.get(`${folder}tileinfo_metadata.json`));
  const url = `${folder}SCL.tif`;
  const header = await headerOf(r, url, 16_384);
  const ground = S2_VIEWS[km].pixelM * S2_VIEW_PIXELS;
  // The classification's level whose pixel is no finer than 20 m and gives at most 512 across.
  const level = header.images.findIndex((im) => ground / im.pixelScale![0] <= S2_VIEW_PIXELS);
  const img = header.images[Math.max(0, level)]!;
  const size = Math.round(ground / img.pixelScale![0]);
  const v = viewPlace(header, img, size, lat, lon);
  const { pixels } = await readWindow((s, e) => r.range(url, s, e), img, v.window);
  const cover = sceneCover(pixels);
  return { ...scene, time: info.time, tileData: info.tileData, product: info.product, baseline: info.baseline, cover, clear: isClear(cover) };
}

/**
 * Two products of the same pass (the same satellite within two minutes)
 * are shown once: the one that saw more of the view, then the newer
 * processing, then the later product.
 */
export function onePerPass<T extends Pick<S2SceneOverView, 'satellite' | 'time' | 'cover' | 'baseline' | 'sequence'>>(scenes: T[]): T[] {
  const better = (a: T, b: T) =>
    a.cover.data !== b.cover.data ? a.cover.data > b.cover.data : (a.baseline ?? '') !== (b.baseline ?? '') ? (a.baseline ?? '') > (b.baseline ?? '') : a.sequence > b.sequence;
  const kept: T[] = [];
  for (const s of [...scenes].sort((a, b) => a.time.localeCompare(b.time))) {
    const i = kept.findIndex((k) => k.satellite === s.satellite && Math.abs(Date.parse(k.time) - Date.parse(s.time)) <= 120_000);
    if (i < 0) kept.push(s);
    else if (better(s, kept[i]!)) kept[i] = s;
  }
  return kept.sort((a, b) => b.time.localeCompare(a.time));
}

/** Why a pass is shown. */
export type S2Role = 'before' | 'after' | 'clear-after' | 'newest' | 'earlier';

export interface S2Pick<T> {
  role: S2Role;
  scene: T;
}

const leastObscured = <T extends Pick<S2SceneOverView, 'cover'>>(xs: T[]) =>
  xs.filter((x) => x.cover.data > 0.5).sort((a, b) => a.cover.obscured - b.cover.obscured || b.cover.data - a.cover.data)[0] ?? null;

/** Saw the whole view, or as near as the classification can tell. */
export const sawView = (c: Pick<S2Cover, 'data'>) => c.data >= S2_CLEAR_DATA;

/**
 * Which passes to show.
 *
 * At a time (a finding's): the newest clear pass before it; the first pass
 * after it that saw the view, whatever the classification says of it,
 * because smoke and dust from the event are often classified as cloud
 * (at Shahid Rajaee the day after, 99.9% of the view); and the first clear
 * pass after, if that is a later one.
 *
 * Without a time: the newest clear pass, and the clear one before it.
 *
 * Where no pass is clear, the least obscured of those that saw most of the
 * view stands in, and the caller says it is not clear.
 */
export function chooseScenes<T extends Pick<S2SceneOverView, 'time' | 'cover' | 'clear'>>(scenes: T[], at: string | null): S2Pick<T>[] {
  const byTime = [...scenes].sort((a, b) => a.time.localeCompare(b.time));
  const out: S2Pick<T>[] = [];
  if (at) {
    const before = byTime.filter((s) => s.time < at);
    const after = byTime.filter((s) => s.time > at);
    const b = before.filter((s) => s.clear).at(-1) ?? leastObscured(before);
    const seen = after.find((s) => sawView(s.cover)) ?? leastObscured(after);
    const clear = after.find((s) => s.clear) ?? null;
    if (b) out.push({ role: 'before', scene: b });
    if (seen) out.push({ role: 'after', scene: seen });
    if (clear && clear !== seen) out.push({ role: 'clear-after', scene: clear });
    return out;
  }
  const clear = byTime.filter((s) => s.clear);
  const newest = clear.at(-1) ?? leastObscured(byTime);
  if (!newest) return out;
  const earlier = clear.filter((s) => s.time < newest.time).at(-1) ?? leastObscured(byTime.filter((s) => s.time < newest.time));
  if (earlier) out.push({ role: 'earlier', scene: earlier });
  out.push({ role: 'newest', scene: newest });
  return out;
}

/** The record a view's PNG carries. */
export interface S2ViewMeta {
  version: 1;
  scene: string;
  satellite: string;
  tile: string;
  time: string;
  product: string;
  km: S2ViewKm;
  size: number;
  pixelM: number;
  epsg: number;
  originX: number;
  originY: number;
  place: { lat: number; lon: number };
  placePx: { x: number; y: number };
  convergence: number;
  /** Share of the view with no data. */
  noData: number;
  /** What was read: the file, and each byte range with its SHA-256. */
  url: string;
  ranges: { start: number; end: number; sha256: string }[];
  credit: string;
}

/**
 * Read a scene's true-colour picture over a view and make it a PNG:
 * RGBA, with no-data pixels (0 in all three bands) transparent.
 */
export async function trueColourView(r: S2Reader, scene: S2SceneOverView, lat: number, lon: number, km: S2ViewKm): Promise<{ png: Uint8Array; meta: S2ViewMeta }> {
  const url = `${S2_ROOT}/${sceneFolder(scene)}TCI.tif`;
  const header = await headerOf(r, url);
  const view = S2_VIEWS[km];
  const img = header.images[view.level];
  if (!img || img.samples !== 3) throw new Error(`the true-colour file has no ${view.pixelM} m image of three bands`);
  const v = viewPlace(header, img, S2_VIEW_PIXELS, lat, lon);
  const read: ReadRange = (s, e) => r.range(url, s, e);
  const { pixels, ranges } = await readWindow(read, img, v.window);
  const n = S2_VIEW_PIXELS * S2_VIEW_PIXELS;
  const rgba = new Uint8Array(n * 4);
  let empty = 0;
  for (let i = 0; i < n; i++) {
    const a = pixels[i * 3]!;
    const b = pixels[i * 3 + 1]!;
    const c = pixels[i * 3 + 2]!;
    const none = a === 0 && b === 0 && c === 0;
    if (none) empty++;
    rgba[i * 4] = a;
    rgba[i * 4 + 1] = b;
    rgba[i * 4 + 2] = c;
    rgba[i * 4 + 3] = none ? 0 : 255;
  }
  const meta: S2ViewMeta = {
    version: 1,
    scene: scene.id,
    satellite: scene.satellite,
    tile: scene.tile,
    time: scene.time,
    product: scene.product,
    km,
    size: S2_VIEW_PIXELS,
    pixelM: v.pixelM,
    epsg: v.epsg,
    originX: v.originX,
    originY: v.originY,
    place: { lat, lon },
    placePx: v.placePx,
    convergence: v.convergence,
    noData: empty / n,
    url,
    ranges: ranges.map((x) => ({ start: x.start, end: x.end, sha256: createHash('sha256').update(x.bytes).digest('hex') })),
    credit: S2_CREDIT(scene.time.slice(0, 4)),
  };
  return { png: encodePng(S2_VIEW_PIXELS, S2_VIEW_PIXELS, 4, rgba, { [S2_TEXT_KEY]: JSON.stringify(meta), Copyright: meta.credit }), meta };
}

/** Months to list: from `from` to `to`, inclusive, newest first. */
export function monthsBetween(from: Date, to: Date): { year: number; month: number }[] {
  const out: { year: number; month: number }[] = [];
  let y = to.getUTCFullYear();
  let m = to.getUTCMonth() + 1;
  const stop = from.getUTCFullYear() * 12 + from.getUTCMonth();
  while (y * 12 + (m - 1) >= stop) {
    out.push({ year: y, month: m });
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

// The archive's own example for the capture-only endpoints: the tile holding Shahid Rajaee port.
const EXAMPLE_TILE = '40RDR';
const EXAMPLE_SCENE = parseSceneName('S2B_40RDR_20250427_0_L2A')!;

type S2Record = S2SceneName | (S2TileInfo & { scene: string });

export const sentinel2Look = defineSource<S2Record>({
  manifest: {
    id: 'sentinel2-look',
    name: 'Sentinel-2 at a place',
    provider: 'ESA Copernicus, via Element 84’s open archive on AWS',
    homepage: 'https://registry.opendata.aws/sentinel-2-l2a-cogs/',
    description:
      'True-colour pictures of one place, 5 to 20 km across at 10 to 40 m pixels, from Sentinel-2’s passes over it, with how much of the view each pass saw clearly. Asked for on demand; only the parts of each file the view needs are read.',
    domains: ['geo'],
    evidenceKind: 'imagery',
    milestone: 'M8',
    status: 'live',
    hosts: [S2_HOST],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3 * 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 30 * 86_400 },
    licence: {
      name: 'Copernicus Sentinel data: free, full and open',
      url: 'https://sentinel.esa.int/documents/247904/690755/Sentinel_Data_Legal_Notice',
      attribution: 'Contains modified Copernicus Sentinel data, processed by ESA; read from Element 84’s cloud-optimised archive on AWS.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'Folders by tile, year and month (unpadded), then one folder per product.', pagination: 'S3 listings of up to 1,000 folders, continued by a token.' },
    traps: [
      'Months in folder names are not padded: April 2025 is 2025/4, and zones 1 to 9 are not padded either (5QKB).',
      'The tile information’s cloudyPixelPercentage read 0.0 for every scene tried, cloudy ones included. Cloud is measured instead from ESA’s scene classification over the view itself.',
      'Two products of the same pass can sit side by side (_0 and _1): a reprocessing with a newer baseline, or a pass split between two products, each covering part of the tile. They are shown once.',
      'A tile is 109.8 km square and its corner is not always a round number (40RDR starts 20 m north of its 100 km square): the file’s own position is used.',
      'True colour is ESA’s product (bands 4, 3 and 2, scaled by ESA), dark at high latitudes in winter. Where a scene has no data, all three bands are 0.',
      'The classification can say a pixel was seen where the picture is black: ESA marks it saturated or defective (class 1). At Toropets on 16 September 2024 that was an 11% stripe across the view. Such pixels count as not seen.',
      'ESA’s classification calls smoke, dust and haze cloud: at Shahid Rajaee the morning after the explosion it called 99.9% of the view obscured, while the port shows under the plume. The first pass after an event is shown whatever the classification says.',
    ],
    lookup: {
      learns:
        'Which 110 km tile of the Earth you look at, and which few kilometres of it, and when, from this computer’s internet address: Amazon Web Services hosts the archive. It is never asked about a person, address or network.',
    },
  },
  hostPolicies: { [S2_HOST]: { minIntervalMs: 100, maxPerHour: 3_000 } },
  endpoints: [
    {
      name: 'scenes',
      description: 'The scenes of one tile in one month: the folder listing. Captured for tests: April 2025 over Shahid Rajaee port.',
      url: listingUrl(tileFolder(EXAMPLE_TILE, 2025, 4)),
      format: 'xml',
      sample: 'scenes-40RDR-2025-04.xml',
      captureOnly: true,
    },
    {
      name: 'tile-info',
      description: 'One scene’s tile information: when the satellite crossed and how much of the tile it saw. Captured for tests.',
      url: `${S2_ROOT}/${sceneFolder(EXAMPLE_SCENE)}tileinfo_metadata.json`,
      format: 'json',
      sample: 'tileinfo.json',
      captureOnly: true,
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'scenes') {
      const { folders } = parseListing(body);
      const { records, rejected } = collect(folders, (f) => parseSceneName(f));
      const newest = records.map((r) => `${r.day}T00:00:00.000Z`).sort().at(-1) ?? null;
      return { records, rejected, dataTime: newest, newest };
    }
    const info = parseTileInfo(body);
    return { records: [{ ...info, scene: EXAMPLE_SCENE.id }], rejected: [], dataTime: info.time, newest: info.time };
  },
});
