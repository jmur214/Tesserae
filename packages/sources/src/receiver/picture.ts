/**
 * From a scanned picture to one a person can read: placed points on a
 * coarse grid, the picture drawn north-up on a local grid, and a check of
 * where its coastlines fall against the map's.
 *
 * The local grid is square in kilometres at the pass's middle latitude:
 * each cell is `res` degrees of latitude high and `res / kx` degrees of
 * longitude wide, kx being the cosine of that latitude. Longitudes are
 * taken within 180° of the middle, so a pass over the date line stays in
 * one piece.
 */
import type { LinePlacer } from './satdump';

export const KM_PER_DEG = 111.195;

/** Placed points: every `step`th pixel across and the first and last line of every block. NaN where unplaced. */
export interface PlacedGrid {
  /** Image columns of the grid's columns (the last is the last pixel). */
  xs: number[];
  /** Image lines of the grid's rows: the first and last line of each block, in pairs. */
  ys: number[];
  lat: Float64Array;
  lon: Float64Array;
  /** Time each row was seen, ms since 1970 (NaN where none). */
  tMs: Float64Array;
}

export function placeGrid(placer: LinePlacer, width: number, linesPerBlock: number, step = 8): PlacedGrid {
  const xs: number[] = [];
  for (let x = 0; x < width - 1; x += step) xs.push(x);
  xs.push(width - 1);
  const ys: number[] = [];
  for (let y0 = 0; y0 < placer.lines; y0 += linesPerBlock) ys.push(y0, Math.min(y0 + linesPerBlock - 1, placer.lines - 1));
  const lat = new Float64Array(xs.length * ys.length).fill(NaN);
  const lon = new Float64Array(xs.length * ys.length).fill(NaN);
  const tMs = new Float64Array(ys.length);
  ys.forEach((y, r) => {
    tMs[r] = placer.timeMs(y);
    if (!Number.isFinite(tMs[r])) return;
    xs.forEach((x, c) => {
      const g = placer.place(x, y);
      if (g) {
        lat[r * xs.length + c] = g.latDeg;
        lon[r * xs.length + c] = g.lonDeg;
      }
    });
  });
  return { xs, ys, lat, lon, tMs };
}

/** Move every placed point north and east by kilometres. */
export function shiftGrid(g: PlacedGrid, northKm: number, eastKm: number): PlacedGrid {
  const lat = new Float64Array(g.lat.length);
  const lon = new Float64Array(g.lon.length);
  for (let i = 0; i < lat.length; i++) {
    lat[i] = g.lat[i]! + northKm / KM_PER_DEG;
    lon[i] = g.lon[i]! + eastKm / (KM_PER_DEG * Math.cos((g.lat[i]! * Math.PI) / 180));
  }
  return { ...g, lat, lon };
}

export interface LocalGrid {
  /** Middle longitude; others are taken within 180° of it. */
  lon0: number;
  lonMin: number;
  latMax: number;
  /** Degrees of latitude per cell. */
  res: number;
  /** Cosine of the middle latitude. */
  kx: number;
  width: number;
  height: number;
}

const unwrap = (lon: number, lon0: number) => lon0 + ((((lon - lon0 + 180) % 360) + 360) % 360) - 180;

/** A grid over the placed points (only columns between fromX and toX, when given), cells `cellKm` across. */
export function localGrid(g: PlacedGrid, cellKm: number, fromX = -Infinity, toX = Infinity): LocalGrid | null {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sLat = 0;
  for (let r = 0; r < g.ys.length; r++)
    g.xs.forEach((x, c) => {
      const la = g.lat[r * g.xs.length + c]!;
      if (!Number.isFinite(la) || x < fromX || x > toX) return;
      const lo = (g.lon[r * g.xs.length + c]! * Math.PI) / 180;
      sx += Math.cos(lo);
      sy += Math.sin(lo);
      sLat += la;
      n++;
    });
  if (!n) return null;
  const lon0 = (Math.atan2(sy, sx) * 180) / Math.PI;
  const lat0 = sLat / n;
  let lonMin = Infinity;
  let lonMax = -Infinity;
  let latMin = Infinity;
  let latMax = -Infinity;
  for (let r = 0; r < g.ys.length; r++)
    g.xs.forEach((x, c) => {
      const la = g.lat[r * g.xs.length + c]!;
      if (!Number.isFinite(la) || x < fromX || x > toX) return;
      const lo = unwrap(g.lon[r * g.xs.length + c]!, lon0);
      lonMin = Math.min(lonMin, lo);
      lonMax = Math.max(lonMax, lo);
      latMin = Math.min(latMin, la);
      latMax = Math.max(latMax, la);
    });
  const res = cellKm / KM_PER_DEG;
  const kx = Math.max(0.05, Math.cos((lat0 * Math.PI) / 180));
  return { lon0, lonMin, latMax, res, kx, width: Math.ceil(((lonMax - lonMin) * kx) / res) + 1, height: Math.ceil((latMax - latMin) / res) + 1 };
}

/** Grid cell (fractional, centres at .5) of a place. */
export const toCell = (o: LocalGrid, lat: number, lon: number): [number, number] => [((unwrap(lon, o.lon0) - o.lonMin) * o.kx) / o.res, (o.latMax - lat) / o.res];

/** Place of a grid position (fractional cells). */
export const fromCell = (o: LocalGrid, cx: number, cy: number): { lat: number; lon: number } => {
  const lon = o.lonMin + (cx * o.res) / o.kx;
  return { lat: o.latMax - cy * o.res, lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
};

type Vertex = [cx: number, cy: number, ix: number, iy: number];

/** Push the first and last vertices of a row half a pixel outward, along the row. */
function widen(row: (Vertex | null)[]): void {
  const out = (i: number, j: number) => {
    const p = row[i];
    const q = row[j];
    if (!p || !q || p[2] === q[2]) return;
    const k = 0.5 / Math.abs(p[2] - q[2]);
    row[i] = [p[0] + (p[0] - q[0]) * k, p[1] + (p[1] - q[1]) * k, p[2] + (p[2] - q[2]) * k, p[3]];
  };
  if (row.length > 1) {
    out(0, 1);
    out(row.length - 1, row.length - 2);
  }
}

/**
 * For every cell of the local grid, the picture position seen there
 * (x, y; NaN where nothing was), by drawing each block of the placed grid
 * as triangles, from half a line before its first line to half a line
 * after its last, and half a pixel beyond the outer columns, so that
 * neighbouring pixels meet. A later block drawn over an earlier one wins
 * where SatDump's line times make them overlap.
 */
export function warpLookup(g: PlacedGrid, o: LocalGrid, fromX = -Infinity, toX = Infinity): { x: Float32Array; y: Float32Array } {
  const fx = new Float32Array(o.width * o.height).fill(NaN);
  const fy = new Float32Array(o.width * o.height).fill(NaN);
  const nx = g.xs.length;
  const cols = g.xs.flatMap((x, c) => (x >= fromX && x <= toX ? [c] : []));
  const cell = (r: number, c: number): [number, number] | null => {
    const la = g.lat[r * nx + c]!;
    return Number.isFinite(la) ? toCell(o, la, g.lon[r * nx + c]!) : null;
  };
  const tri = (a: Vertex, b: Vertex, c: Vertex) => {
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const maxX = Math.min(o.width - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const maxY = Math.min(o.height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    // A triangle spanning thousands of cells is a pass folded over the edge of the grid: skip it.
    if (!d || maxX - minX > 2000 || maxY - minY > 2000) return;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w1 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / d;
        const w2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / d;
        const w3 = 1 - w1 - w2;
        if (w1 < -1e-9 || w2 < -1e-9 || w3 < -1e-9) continue;
        fx[y * o.width + x] = w1 * a[2] + w2 * b[2] + w3 * c[2];
        fy[y * o.width + x] = w1 * a[3] + w2 * b[3] + w3 * c[3];
      }
    }
  };
  for (let r = 0; r + 1 < g.ys.length; r += 2) {
    if (!Number.isFinite(g.tMs[r]!) || !Number.isFinite(g.tMs[r + 1]!)) continue;
    const ya = g.ys[r]!;
    const yb = g.ys[r + 1]!;
    if (yb <= ya) continue;
    const k = 0.5 / (yb - ya);
    const top: (Vertex | null)[] = [];
    const bottom: (Vertex | null)[] = [];
    for (const c of cols) {
      const a = cell(r, c);
      const b = cell(r + 1, c);
      top.push(a && b ? [a[0] + (a[0] - b[0]) * k, a[1] + (a[1] - b[1]) * k, g.xs[c]!, ya - 0.5] : null);
      bottom.push(a && b ? [b[0] + (b[0] - a[0]) * k, b[1] + (b[1] - a[1]) * k, g.xs[c]!, yb + 0.5] : null);
    }
    widen(top);
    widen(bottom);
    for (let i = 0; i + 1 < cols.length; i++) {
      const p00 = top[i];
      const p01 = top[i + 1];
      const p10 = bottom[i];
      const p11 = bottom[i + 1];
      if (!p00 || !p01 || !p10 || !p11) continue;
      tri(p00, p01, p11);
      tri(p00, p11, p10);
    }
  }
  return { x: fx, y: fy };
}

/**
 * Land on the local grid from polygon rings (lon, lat), filled even-odd
 * cell by cell at cell centres: 1 for land, 0 for sea.
 */
export function rasterLand(rings: [number, number][][], o: LocalGrid): Uint8Array {
  const out = new Uint8Array(o.width * o.height);
  const rows: number[][] = Array.from({ length: o.height }, () => []);
  for (const ring of rings) {
    if (ring.length < 3) continue;
    // Unwrap along the ring, each point within 180° of the one before, so a ring
    // never jumps across the far side of the globe from the pass.
    const pts: [number, number][] = [];
    let lon = o.lon0 + ((((ring[0]![0] - o.lon0 + 180) % 360) + 360) % 360) - 180;
    for (let i = 0; i < ring.length; i++) {
      if (i) lon += ((((ring[i]![0] - ring[i - 1]![0] + 180) % 360) + 360) % 360) - 180;
      pts.push([((lon - o.lonMin) * o.kx) / o.res, (o.latMax - ring[i]![1]) / o.res]);
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of pts) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (maxX < 0 || minX > o.width || maxY < 0 || minY > o.height) continue;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[j]!;
      const [bx, by] = pts[i]!;
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5));
      const y1 = Math.min(o.height - 1, Math.floor(Math.max(ay, by) - 0.5));
      for (let y = y0; y <= y1; y++) {
        const cy = y + 0.5;
        if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) rows[y]!.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
      }
    }
  }
  rows.forEach((xs, y) => {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const to = Math.min(o.width - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = from; x <= to; x++) out[y * o.width + x] = 1;
    }
  });
  return out;
}

export interface CoastShift {
  /** Where the picture's coastlines sit from the map's: km north and east (negative: south, west). */
  northKm: number;
  eastKm: number;
  correlation: number;
  pixels: number;
}

export interface CoastCheck {
  settled: boolean;
  /** Why it did not settle, in words. */
  reason: string | null;
  whole: CoastShift | null;
  halves: CoastShift[];
  /** Correlation with no shift, for comparison. */
  unshifted: number | null;
  /** Search reach, km each way. */
  reachKm: number;
}

export interface CoastOptions {
  /** Cells within this many of a coast (a square either side), on either side, are used. */
  bandCells?: number;
  /** Search this many cells each way. */
  reachCells?: number;
  /** The brightest share of coastal cells is left out as cloud. */
  cloudShare?: number;
  minPixels?: number;
  minCorrelation?: number;
  /** Halves must agree within this many km. */
  agreeKm?: number;
}

/**
 * Where the picture's coastlines fall against the map's: the shift of the
 * land mask that best matches the picture's brightness (near-infrared:
 * dark sea, bright land) within a band either side of the coast, found by
 * correlation over whole cells and refined by a parabola through the
 * neighbours. The two halves of the pass, north and south of the middle
 * row, are measured apart as a check on each other.
 */
export function coastCheck(values: Float32Array, land: Uint8Array, o: LocalGrid, opts: CoastOptions = {}): CoastCheck {
  const band = opts.bandCells ?? 10;
  const reach = opts.reachCells ?? 15;
  const cloudShare = opts.cloudShare ?? 0.15;
  const minPixels = opts.minPixels ?? 5000;
  const minCorrelation = opts.minCorrelation ?? 0.2;
  const agreeKm = opts.agreeKm ?? 4;
  const cellKm = o.res * KM_PER_DEG;
  const W = o.width;
  const H = o.height;
  // Share of land in a square around each cell, from an integral image: between 0 and 1 means near a coast.
  const integral = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += land[y * W + x]!;
      integral[(y + 1) * (W + 1) + x + 1] = integral[y * (W + 1) + x + 1]! + row;
    }
  }
  const near = (x: number, y: number) => {
    const x0 = Math.max(0, x - band);
    const x1 = Math.min(W, x + band + 1);
    const y0 = Math.max(0, y - band);
    const y1 = Math.min(H, y + band + 1);
    const s = integral[y1 * (W + 1) + x1]! - integral[y0 * (W + 1) + x1]! - integral[y1 * (W + 1) + x0]! + integral[y0 * (W + 1) + x0]!;
    return s > 0 && s < (x1 - x0) * (y1 - y0);
  };
  const cells: number[] = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = values[y * W + x]!;
      if (Number.isFinite(v) && v > 0 && near(x, y)) cells.push(y * W + x);
    }
  const result: CoastCheck = { settled: false, reason: null, whole: null, halves: [], unshifted: null, reachKm: reach * cellKm };
  if (cells.length < minPixels) {
    result.reason = `Too little coast seen: ${cells.length.toLocaleString('en-GB')} cells near a coastline, ${minPixels.toLocaleString('en-GB')} needed.`;
    return result;
  }
  const sorted = cells.map((i) => values[i]!).sort((a, b) => a - b);
  const cut = sorted[Math.floor(sorted.length * (1 - cloudShare))]!;
  const kept = cells.filter((i) => values[i]! < cut);
  const midRow = Math.floor(kept.map((i) => Math.floor(i / W)).sort((a, b) => a - b)[Math.floor(kept.length / 2)]!);

  const search = (use: number[]): { shift: CoastShift; zero: number; edge: boolean } | null => {
    if (use.length < 2) return null;
    const corr = new Map<number, number>();
    const at = (dx: number, dy: number) => {
      const key = (dy + reach + 1) * 1000 + dx + reach + 1;
      const hit = corr.get(key);
      if (hit !== undefined) return hit;
      let n = 0;
      let sv = 0;
      let svv = 0;
      let sl = 0;
      let svl = 0;
      for (const i of use) {
        const x = (i % W) - dx;
        const y = Math.floor(i / W) - dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const v = values[i]!;
        const l = land[y * W + x]!;
        n++;
        sv += v;
        svv += v * v;
        sl += l;
        svl += v * l;
      }
      const cov = svl - (sv * sl) / n;
      const vv = svv - (sv * sv) / n;
      const ll = sl - (sl * sl) / n;
      const c = n > 1 && vv > 0 && ll > 0 ? cov / Math.sqrt(vv * ll) : -1;
      corr.set(key, c);
      return c;
    };
    // Every second cell first, then every cell around the best of those.
    let best = { c: -Infinity, dx: 0, dy: 0 };
    for (let dy = -reach; dy <= reach; dy += 2)
      for (let dx = -reach; dx <= reach; dx += 2) {
        const c = at(dx, dy);
        if (c > best.c) best = { c, dx, dy };
      }
    const coarse = best;
    for (let dy = Math.max(-reach, coarse.dy - 2); dy <= Math.min(reach, coarse.dy + 2); dy++)
      for (let dx = Math.max(-reach, coarse.dx - 2); dx <= Math.min(reach, coarse.dx + 2); dx++) {
        const c = at(dx, dy);
        if (c > best.c) best = { c, dx, dy };
      }
    const edge = Math.abs(best.dx) === reach || Math.abs(best.dy) === reach;
    const refine = (cm: number, c0: number, cp: number) => {
      const den = cm - 2 * c0 + cp;
      return den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (cm - cp)) / den)) : 0;
    };
    const ddx = edge ? 0 : refine(at(best.dx - 1, best.dy), best.c, at(best.dx + 1, best.dy));
    const ddy = edge ? 0 : refine(at(best.dx, best.dy - 1), best.c, at(best.dx, best.dy + 1));
    // The land mask moved dy cells down (south) matches: the picture's coast sits that far south of the map's.
    return { shift: { northKm: -(best.dy + ddy) * cellKm, eastKm: (best.dx + ddx) * cellKm, correlation: best.c, pixels: use.length }, zero: at(0, 0), edge };
  };

  const whole = search(kept);
  if (!whole) {
    result.reason = 'Too little coast seen.';
    return result;
  }
  result.whole = whole.shift;
  result.unshifted = whole.zero;
  const halves = [kept.filter((i) => Math.floor(i / W) < midRow), kept.filter((i) => Math.floor(i / W) >= midRow)].map(search);
  result.halves = halves.flatMap((h) => (h ? [h.shift] : []));
  if (whole.edge) result.reason = `The best match is at the edge of the search (${Math.round(reach * cellKm)} km), so it may lie beyond it.`;
  else if (whole.shift.correlation < minCorrelation) result.reason = `The coastlines match too weakly (correlation ${whole.shift.correlation.toFixed(2)}, ${minCorrelation} needed): cloud, or little contrast.`;
  else if (result.halves.length < 2 || halves.some((h) => !h || h.shift.pixels < minPixels / 4)) result.reason = 'One half of the pass shows too little coast to check the other.';
  else if (halves.some((h) => h!.edge)) result.reason = 'One half of the pass matches best at the edge of the search, so the halves cannot confirm each other.';
  else {
    const [a, b2] = result.halves as [CoastShift, CoastShift];
    const apart = Math.hypot(a.northKm - b2.northKm, a.eastKm - b2.eastKm);
    if (apart > agreeKm) result.reason = `The two halves of the pass disagree by ${apart.toFixed(1)} km (${agreeKm} km allowed).`;
    else result.settled = true;
  }
  return result;
}
