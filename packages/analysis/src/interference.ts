/**
 * Where Sentinel-1 heard radio interference: each noise measurement placed
 * on the ground as a strip, and the strips gathered per pass into H3 cells.
 *
 * A measurement is taken in one sub-swath at one instant. It stands for its
 * sub-swath (about 85 km across) from midway to the previous measurement
 * of that sub-swath to midway to the next (about 37 km along track). The
 * strip is placed by interpolating the product's footprint corners by time
 * along track and by sub-swath across: checked against ESA's geolocation
 * grid, within 2 km. Something heard in a strip is in it, or strong enough
 * to reach it through the antenna's side lobes: a strip says where
 * something may be, not where it is.
 */
import { cellToLatLng, gridDisk, latLngToCell } from 'h3-js';
import type { RfiDay, RfiProduct, RfiRegion } from '@tesserae/sources';

export const RFI_PLACEMENT = {
  version: 1,
  /** H3 resolution 4: cells about 45 km across, near the precision a strip allows. */
  resolution: 4,
  /**
   * Each sub-swath's share of the footprint's width, near range first.
   * ESA's swath bounds on two products: IW1 to 0.34, IW2 to 0.67 or 0.69.
   */
  across: [
    [0, 0.34],
    [0.34, 0.68],
    [0.68, 1],
  ] as [number, number][],
  /** The usual gap between one sub-swath's measurements, for a strip at either end of a product. */
  gapMs: 5_517,
};

export type Corner = [number, number];

export interface RfiStrip {
  pass: string;
  productId: string;
  /** 1 to 3. */
  swath: number;
  time: string;
  heard: boolean;
  /** ESA's maxRfiPsd, larger polarisation: in ESA's units, for ordering within one product only. */
  psd: number;
  /** [longitude, latitude], anticlockwise from first-line near range. */
  corners: [Corner, Corner, Corner, Corner];
}

/** A longitude brought within 180° of a reference, so a shape across the antimeridian stays whole. */
const near = (lon: number, ref: number) => lon + 360 * Math.round((ref - lon) / 360);
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** A footprint's corners with longitudes brought next to the first's, so interpolating across the antimeridian stays whole. */
function unwrapped(c: Corner[]): [Corner, Corner, Corner, Corner] {
  const ref = c[0]![0];
  return c.map(([lon, lat]) => [near(lon, ref), lat] as Corner) as [Corner, Corner, Corner, Corner];
}

/** The point at fraction f along track and g across of unwrapped corners, its longitude not yet wrapped. */
function pointOf([fn, ff, lf, ln]: [Corner, Corner, Corner, Corner], f: number, g: number): Corner {
  const first: Corner = [fn[0] + (ff[0] - fn[0]) * g, fn[1] + (ff[1] - fn[1]) * g];
  const last: Corner = [ln[0] + (lf[0] - ln[0]) * g, ln[1] + (lf[1] - ln[1]) * g];
  return [first[0] + (last[0] - first[0]) * f, first[1] + (last[1] - first[1]) * f];
}

const wrapped = ([lon, lat]: Corner): Corner => [wrap(lon), lat];

/** The point at fraction f along track (0 first line) and g across (0 near range) of a footprint. */
export function footprintPoint(c: Corner[], f: number, g: number): Corner {
  return wrapped(pointOf(unwrapped(c), f, g));
}

/** Every noise measurement of a product as a strip on the ground. */
export function stripsOf(p: RfiProduct): RfiStrip[] {
  const t0 = Date.parse(p.start);
  const span = Date.parse(p.stop) - t0;
  const u = unwrapped(p.corners);
  const out: RfiStrip[] = [];
  for (const swath of [1, 2, 3]) {
    const rows = p.noise.filter((n) => n[0] === swath).sort((a, b) => a[1] - b[1]);
    const [g0, g1] = RFI_PLACEMENT.across[swath - 1]!;
    rows.forEach((n, i) => {
      const before = i > 0 ? (n[1] + rows[i - 1]![1]) / 2 : n[1] - RFI_PLACEMENT.gapMs / 2;
      const after = i + 1 < rows.length ? (n[1] + rows[i + 1]![1]) / 2 : n[1] + RFI_PLACEMENT.gapMs / 2;
      const f0 = before / span;
      const f1 = after / span;
      out.push({
        pass: p.pass,
        productId: p.id,
        swath,
        time: new Date(t0 + n[1]).toISOString(),
        heard: n[2] > 0,
        psd: n[3],
        corners: [wrapped(pointOf(u, f0, g0)), wrapped(pointOf(u, f0, g1)), wrapped(pointOf(u, f1, g1)), wrapped(pointOf(u, f1, g0))],
      });
    });
  }
  return out;
}

/**
 * Every cell met so far, numbered once: a day's passes keep numbers, not
 * names, so 30 days of them stay small. Centres are kept with them.
 */
const table = { ids: new Map<string, number>(), names: [] as string[], lon: [] as number[], lat: [] as number[] };

function cellNumber(cell: string): number {
  let i = table.ids.get(cell);
  if (i === undefined) {
    i = table.names.length;
    const [lat, lon] = cellToLatLng(cell);
    table.ids.set(cell, i);
    table.names.push(cell);
    table.lon.push(lon);
    table.lat.push(lat);
  }
  return i;
}

/** The H3 index of a numbered cell. */
export const cellName = (i: number) => table.names[i]!;
/** The number of a cell met so far, or undefined. */
export const knownCell = (name: string): number | undefined => table.ids.get(name);
/** The centre of a numbered cell, [longitude, latitude]. */
export const cellCentre = (i: number): Corner => [table.lon[i]!, table.lat[i]!];

/** Whether (x, y) lies inside a polygon given as two coordinate lists. */
function inside(xs: number[], ys: number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if (ys[i]! > y !== ys[j]! > y && x < ((xs[j]! - xs[i]!) * (y - ys[i]!)) / (ys[j]! - ys[i]!) + xs[i]!) hit = !hit;
  }
  return hit;
}

/** Whether a point lies inside a quadrilateral, on a flat frame around the point. */
export function insideQuad(q: Corner[], p: Corner): boolean {
  const k = Math.cos((p[1] * Math.PI) / 180);
  return inside(
    q.map(([lon]) => (near(lon, p[0]) - p[0]) * k),
    q.map(([, lat]) => lat - p[1]),
    0,
    0,
  );
}

/** The cells within two rings of a numbered cell, numbered: the same places are passed over again and again. */
const disks = new Map<number, Uint32Array>();
function diskOf(i: number): Uint32Array {
  let d = disks.get(i);
  if (!d) disks.set(i, (d = Uint32Array.from(gridDisk(cellName(i), 2), cellNumber)));
  return d;
}

/**
 * The numbered cells whose centres lie in a strip, judged on a flat frame
 * around the strip's middle. A strip is at most about 90 km corner to
 * corner, and cell centres at resolution 4 are about 40 km apart, so every
 * such cell is within two rings of the cell at the strip's middle.
 */
function cellNumbersOfStrip(s: RfiStrip): number[] {
  const [c0, c1, c2, c3] = s.corners;
  // The middle, as footprintPoint(corners, 0.5, 0.5) gives it, without the arrays.
  const ref = c0[0];
  const l1 = near(c1[0], ref);
  const l2 = near(c2[0], ref);
  const l3 = near(c3[0], ref);
  const midLon = wrap((ref + (l1 - ref) * 0.5 + (l3 + (l2 - l3) * 0.5 - (ref + (l1 - ref) * 0.5)) * 0.5));
  const firstLat = c0[1] + (c1[1] - c0[1]) * 0.5;
  const midLat = firstLat + (c3[1] + (c2[1] - c3[1]) * 0.5 - firstLat) * 0.5;
  const k = Math.cos((midLat * Math.PI) / 180);
  xs[0] = (near(c0[0], midLon) - midLon) * k;
  xs[1] = (near(c1[0], midLon) - midLon) * k;
  xs[2] = (near(c2[0], midLon) - midLon) * k;
  xs[3] = (near(c3[0], midLon) - midLon) * k;
  ys[0] = c0[1] - midLat;
  ys[1] = c1[1] - midLat;
  ys[2] = c2[1] - midLat;
  ys[3] = c3[1] - midLat;
  const x0 = Math.min(xs[0], xs[1], xs[2], xs[3]);
  const x1 = Math.max(xs[0], xs[1], xs[2], xs[3]);
  const y0 = Math.min(ys[0], ys[1], ys[2], ys[3]);
  const y1 = Math.max(ys[0], ys[1], ys[2], ys[3]);
  const out: number[] = [];
  for (const i of diskOf(cellNumber(latLngToCell(midLat, midLon, RFI_PLACEMENT.resolution)))) {
    const x = (near(table.lon[i]!, midLon) - midLon) * k;
    const y = table.lat[i]! - midLat;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside4(x, y)) out.push(i);
  }
  return out;
}

/** The strip being judged, on its flat frame: reused, so judging a strip makes no arrays. */
const xs = new Float64Array(4);
const ys = new Float64Array(4);
function inside4(x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    if (ys[i]! > y !== ys[j]! > y && x < ((xs[j]! - xs[i]!) * (y - ys[i]!)) / (ys[j]! - ys[i]!) + xs[i]!) hit = !hit;
  }
  return hit;
}

/** The cells (H3 indexes) whose centres lie in a strip. */
export const cellsOfStrip = (s: RfiStrip): string[] => cellNumbersOfStrip(s).map(cellName);

/** One pass over the ground: the cells it measured and those where it heard something, numbered. */
export interface RfiPass {
  pass: string;
  start: string;
  stop: string;
  /** Sorted cell numbers (see cellName). */
  measured: Uint32Array;
  heard: Uint32Array;
  /** The flagged strips, for showing where. */
  strips: RfiStrip[];
}

const sorted = (set: Set<number>) => Uint32Array.from(set).sort();

/** A day's products as passes. A pass that runs past midnight is joined across days by `passesOf`. */
export function dayPasses(day: RfiDay): RfiPass[] {
  const open = new Map<string, { pass: string; start: string; stop: string; measured: Set<number>; heard: Set<number>; strips: RfiStrip[] }>();
  for (const p of day.products) {
    let pass = open.get(p.pass);
    if (!pass) {
      pass = { pass: p.pass, start: p.start, stop: p.stop, measured: new Set(), heard: new Set(), strips: [] };
      open.set(p.pass, pass);
    }
    if (p.start < pass.start) pass.start = p.start;
    if (p.stop > pass.stop) pass.stop = p.stop;
    for (const s of stripsOf(p)) {
      const cells = cellNumbersOfStrip(s);
      for (const c of cells) pass.measured.add(c);
      if (s.heard) {
        for (const c of cells) pass.heard.add(c);
        pass.strips.push(s);
      }
    }
  }
  return [...open.values()].map((p) => ({ ...p, measured: sorted(p.measured), heard: sorted(p.heard) }));
}

/** Passes from several days, joined by pass, earliest first. */
export function passesOf(days: Iterable<readonly RfiPass[]>): RfiPass[] {
  const out = new Map<string, RfiPass>();
  for (const day of days) {
    for (const p of day) {
      const have = out.get(p.pass);
      if (!have) {
        out.set(p.pass, p);
        continue;
      }
      out.set(p.pass, {
        pass: p.pass,
        start: p.start < have.start ? p.start : have.start,
        stop: p.stop > have.stop ? p.stop : have.stop,
        measured: sorted(new Set([...have.measured, ...p.measured])),
        heard: sorted(new Set([...have.heard, ...p.heard])),
        strips: [...have.strips, ...p.strips],
      });
    }
  }
  return [...out.values()].sort((a, b) => a.start.localeCompare(b.start) || a.pass.localeCompare(b.pass));
}

/** Per numbered cell, over some passes: how many measured it and how many heard something there. */
export function cellCounts(passes: Iterable<RfiPass>): Map<number, { measured: number; heard: number }> {
  const out = new Map<number, { measured: number; heard: number }>();
  for (const p of passes) {
    let h = 0;
    for (const c of p.measured) {
      let x = out.get(c);
      if (!x) out.set(c, (x = { measured: 0, heard: 0 }));
      x.measured++;
      // Both lists are sorted: walk the heard list alongside.
      while (h < p.heard.length && p.heard[h]! < c) h++;
      if (p.heard[h] === c) x.heard++;
    }
  }
  return out;
}

/** Each stored day placed once, by the version of its record. */
const placed = new Map<string, RfiPass[]>();
const KEEP_PLACED = 70;

type StoredDay = { day: string; version: string; record(): RfiDay };
const placedKey = (d: StoredDay) => `${RFI_PLACEMENT.version}:${d.day}:${d.version}`;

/**
 * The same day held in another store (each test's, or a store made again)
 * has another version: it is known again by what it holds, when it was read
 * and how much, and is not placed twice.
 */
const sameDay = new Map<string, RfiPass[]>();
const contentKey = (r: RfiDay) => `${RFI_PLACEMENT.version}:${r.day}:${r.reduction.version}:${r.readAt}:${r.products.length}:${r.measurements}:${r.heard}`;

function placedOf(d: StoredDay): { passes: RfiPass[]; region: RfiRegion | null } {
  const key = placedKey(d);
  const had = placed.get(key);
  if (had) return { passes: had, region: null };
  const rec = d.record();
  // A replay's day keeps only the products near one place: a few, placed in milliseconds and not kept.
  if (rec.region) return { passes: dayPasses(rec), region: rec.region };
  const same = contentKey(rec);
  const passes = sameDay.get(same) ?? dayPasses(rec);
  placed.set(key, passes);
  sameDay.delete(same);
  sameDay.set(same, passes);
  while (sameDay.size > KEEP_PLACED) sameDay.delete(sameDay.keys().next().value!);
  return { passes, region: null };
}

/** Places a stored day unless it is placed already, for those who place days a slice at a time: true when it did the work. */
export function placeDay(d: StoredDay): boolean {
  if (placed.has(placedKey(d))) return false;
  placedOf(d);
  return true;
}

/**
 * The passes of some stored days, placed, and the region they were kept
 * for when they hold only the products near one place. A day is placed the
 * first time it is asked for (about a tenth of a second) and kept while its
 * record is unchanged.
 */
export function placedDays(days: readonly StoredDay[]): { passes: RfiPass[]; region: RfiRegion | null } {
  const want = new Set<string>();
  const out: RfiPass[][] = [];
  let region: RfiRegion | null = null;
  for (const d of days) {
    want.add(placedKey(d));
    const got = placedOf(d);
    out.push(got.passes);
    region ??= got.region;
  }
  // Two months of days are kept at most: a replaced record's day goes first, as the oldest put in.
  for (const k of placed.keys()) if (placed.size > KEEP_PLACED && !want.has(k)) placed.delete(k);
  return { passes: passesOf(out), region };
}

export const placedPasses = (days: readonly StoredDay[]): RfiPass[] => placedDays(days).passes;

/**
 * Places every day given that is not placed yet, one day at a time,
 * yielding to other work between days: about a tenth of a second each, so
 * a server places a month in the background without ever stopping.
 */
export async function placeInSlices(days: readonly StoredDay[], stopped: () => boolean = () => false): Promise<void> {
  for (const d of days) {
    if (stopped()) return;
    if (placeDay(d)) await new Promise((resolve) => setImmediate(resolve));
  }
}
