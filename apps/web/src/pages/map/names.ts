/**
 * Place names on the map, from the bundled Natural Earth names: which to
 * show at a zoom and where they fit, how to frame a place, and finding a
 * place by name or position for "Go to place".
 */
import type { ApiMapNames, ApiMapTowns } from '@tesserae/core';
import type { Rect } from './pins';

/**
 * The web-map zoom the view matches, which Natural Earth's minimum zooms
 * are given in: a whole world 256 × 2^z pixels wide. Equal Earth is not
 * Mercator, but the width it shows a place at is close enough to choose
 * which names fit.
 */
export const zoomLevel = (cssWidth: number, k: number) => Math.log2(Math.max(1, cssWidth * k) / 256);

/** Towns are loaded and shown from this zoom on. */
export const TOWN_ZOOM = 4;

export type NameKind = 'country' | 'ocean' | 'sea' | 'town';

export interface NameCandidate {
  text: string;
  kind: NameKind;
  lon: number;
  lat: number;
  /** The zoom from which Natural Earth would show it: lower comes first. */
  minZoom: number;
}

/** Every name that may show at a zoom, most important first: countries, seas and towns together by the zoom from which each shows. */
export function nameCandidates(names: ApiMapNames | null, towns: ApiMapTowns | null, z: number): NameCandidate[] {
  const out: NameCandidate[] = [];
  const order: Record<NameKind, number> = { ocean: 0, country: 1, sea: 2, town: 3 };
  for (const [text, , lon, lat, minZoom] of names?.countries ?? []) if (minZoom <= z + 1) out.push({ text, kind: 'country', lon, lat, minZoom });
  for (const [text, kind, lon, lat, minZoom] of names?.seas ?? []) {
    // An ocean's name is no help once zoomed far into it.
    if (kind === 'ocean' ? z > 5 : minZoom > z + 1) continue;
    out.push({ text, kind: kind === 'ocean' ? 'ocean' : 'sea', lon, lat, minZoom });
  }
  if (towns && z >= TOWN_ZOOM) for (const [text, lat, lon, , minZoom] of towns.towns) if (minZoom <= z + 0.5) out.push({ text, kind: 'town', lon, lat, minZoom });
  return out.sort((a, b) => a.minZoom - b.minZoom || order[a.kind] - order[b.kind]);
}

/** Type sizes in CSS pixels, and the box each name needs. */
export const NAME_PX: Record<NameKind, number> = { country: 11, ocean: 12, sea: 11, town: 11 };
/** Letter spacing, in ems, as the map's styles set it. */
const SPACING: Record<NameKind, number> = { country: 0.08, ocean: 0.12, sea: 0, town: 0 };

let measurer: { ctx: CanvasRenderingContext2D; family: string } | null | undefined;
const widths = new Map<string, number>();
/** How wide a text is drawn in the page's own type, in CSS pixels; null where nothing can measure (tests). */
export function textWidth(text: string, size: number, weight = 400, italic = false): number | null {
  if (measurer === undefined) {
    const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    measurer = ctx ? { ctx, family: getComputedStyle(document.body).fontFamily || 'sans-serif' } : null;
  }
  if (!measurer) return null;
  const font = `${italic ? 'italic ' : ''}${weight} ${size}px ${measurer.family}`;
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    measurer.ctx.font = font;
    w = measurer.ctx.measureText(text).width;
    // Only once the page's type has loaded is the width its own.
    if (document.fonts.status === 'loaded') widths.set(key, w);
  }
  return w;
}

export function nameBox(c: { text: string; kind: NameKind }, x: number, y: number): Rect {
  const size = NAME_PX[c.kind];
  const measured = textWidth(c.text, size, c.kind === 'country' ? 500 : 400, c.kind === 'sea' || c.kind === 'ocean');
  // Without a measure: capitals run wider than mixed case.
  const w = (measured ?? c.text.length * size * (c.kind === 'country' || c.kind === 'ocean' ? 0.62 : 0.5)) + c.text.length * size * SPACING[c.kind] + 4;
  const h = size * 1.3;
  // A town's name starts just right of its dot.
  return c.kind === 'town' ? { x: x + 4, y: y - h / 2, w, h } : { x: x - w / 2, y: y - h / 2, w, h };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The names that fit: in order of importance, each kept only where it
 * overlaps nothing kept before it and nothing already on the map (pins,
 * their labels, the busiest labels), and lies wholly in view.
 */
export function fitNames<T extends { text: string; kind: NameKind; x: number; y: number }>(cands: T[], taken: Rect[], view: { w: number; h: number }, max = 60): (T & { box: Rect })[] {
  const kept: (T & { box: Rect })[] = [];
  const boxes = [...taken];
  for (const c of cands) {
    if (kept.length >= max) break;
    const box = nameBox(c, c.x, c.y);
    if (box.x < 0 || box.y < 0 || box.x + box.w > view.w || box.y + box.h > view.h) continue;
    // A little room around each, so names do not touch.
    const pad = { x: box.x - 3, y: box.y - 2, w: box.w + 6, h: box.h + 4 };
    if (boxes.some((b) => overlaps(pad, b))) continue;
    boxes.push(box);
    kept.push({ ...c, box });
  }
  return kept;
}

/**
 * The view that shows a box of longitude and latitude: the box's edges
 * projected, then zoomed to fill most of the map, up to a limit. A single
 * point gets the closest zoom allowed.
 */
export function fitView(
  project: (p: [number, number]) => [number, number] | null,
  bounds: [number, number, number, number],
  size: { w: number; h: number },
  kMax: number,
): { k: number; x: number; y: number } {
  const [w, s, e, n] = bounds;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const f = i / 8;
    pts.push([w + (e - w) * f, s], [w + (e - w) * f, n], [w, s + (n - s) * f], [e, s + (n - s) * f]);
  }
  const xy = pts.map((p) => project(p)).filter((p): p is [number, number] => !!p);
  if (!xy.length) return { k: 1, x: 0, y: 0 };
  const x0 = Math.min(...xy.map((p) => p[0]));
  const x1 = Math.max(...xy.map((p) => p[0]));
  const y0 = Math.min(...xy.map((p) => p[1]));
  const y1 = Math.max(...xy.map((p) => p[1]));
  const k = Math.max(1, Math.min(kMax, 0.8 * Math.min(size.w / Math.max(x1 - x0, 1e-6), size.h / Math.max(y1 - y0, 1e-6))));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    k,
    x: Math.min(0, Math.max(size.w - size.w * k, size.w / 2 - cx * k)),
    y: Math.min(0, Math.max(size.h - size.h * k, size.h / 2 - cy * k)),
  };
}

/**
 * A position typed as decimal degrees: "25.12, 56.33", "25.12 56.33",
 * "25.12° N, 56.33° E", "33.9S 18.4E". Latitude first, as the app writes
 * them. Null when it is not one.
 */
export function parsePosition(text: string): { lat: number; lon: number } | null {
  const t = text.trim().toUpperCase().replace(/°/g, ' ');
  const m = /^([+-]?\d{1,2}(?:\.\d+)?)\s*([NS])?\s*[,;\s]\s*([+-]?\d{1,3}(?:\.\d+)?)\s*([EW])?$/.exec(t);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[3]);
  if (m[2] === 'S') lat = -Math.abs(lat);
  if (m[4] === 'W') lon = -Math.abs(lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

export interface PlaceHit {
  name: string;
  /** "Country", "Sea", "Town in Russia". */
  kind: string;
  bounds: [number, number, number, number];
  /** Where to mark it: a town's or a typed position's point. */
  point: { lat: number; lon: number } | null;
}

/** Letters only, without accents: "Århus" finds "arhus". */
export const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** About this far either side of a town, in degrees: a city and what is round it. */
const TOWN_SPAN = 0.6;

/**
 * Places whose name starts with what is typed, or has a word that does:
 * exact names first, then countries, seas and towns by importance. A
 * typed position comes first of all.
 */
export function findPlaces(
  q: string,
  names: ApiMapNames | null,
  towns: ApiMapTowns | null,
  countryBounds: (iso2: string | null, name: string) => [number, number, number, number] | null,
  max = 6,
): PlaceHit[] {
  const pos = parsePosition(q);
  if (pos) {
    const d = 0.5;
    return [{ name: `${Math.abs(pos.lat).toFixed(2)}° ${pos.lat >= 0 ? 'N' : 'S'}, ${Math.abs(pos.lon).toFixed(2)}° ${pos.lon >= 0 ? 'E' : 'W'}`, kind: 'Position', bounds: [pos.lon - d, pos.lat - d, pos.lon + d, pos.lat + d], point: pos }];
  }
  const f = fold(q);
  if (f.length < 2) return [];
  const score = (name: string, alt?: string | null): number | null => {
    const all = [name, ...(alt ? alt.split('|') : [])].map(fold);
    if (all.includes(f)) return 0;
    if (all.some((a) => a.startsWith(f))) return 1;
    if (all.some((a) => a.split(' ').some((w) => w.startsWith(f)))) return 2;
    return null;
  };
  const hits: (PlaceHit & { score: number; rank: number })[] = [];
  for (const [name, iso2, lon, lat, , rank] of names?.countries ?? []) {
    const sc = score(name);
    if (sc === null) continue;
    hits.push({ name, kind: 'Country', bounds: countryBounds(iso2, name) ?? [lon - 3, lat - 3, lon + 3, lat + 3], point: null, score: sc, rank });
  }
  for (const [name, kind, , , , rank, w, s, e, n] of names?.seas ?? []) {
    const sc = score(name);
    if (sc === null) continue;
    hits.push({ name, kind: kind.charAt(0).toUpperCase() + kind.slice(1), bounds: [w, s, e, n], point: null, score: sc, rank: rank + 1 });
  }
  for (const [name, lat, lon, rank, , country, alt] of towns?.towns ?? []) {
    const sc = score(name, alt);
    if (sc === null) continue;
    const dLon = TOWN_SPAN / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    hits.push({ name, kind: `Town in ${country}`, bounds: [lon - dLon, lat - TOWN_SPAN, lon + dLon, lat + TOWN_SPAN], point: { lat, lon }, score: sc, rank: rank + 2 });
  }
  return hits
    .sort((a, b) => a.score - b.score || a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, max)
    .map(({ score: _s, rank: _r, ...h }) => h);
}
