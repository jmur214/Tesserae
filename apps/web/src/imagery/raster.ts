/**
 * Pictures from stored codes: shading infrared codes for the screen, and
 * laying a latitude and longitude grid on the map's Equal Earth projection.
 * Plain arithmetic with no DOM, so it is tested beside d3 itself.
 *
 * Colours are packed for a Uint32Array over ImageData's bytes, which reads
 * them little-endian (as every browser platform is): red in the low byte.
 */
import { IR_CODING, IR_STEP_K } from '@tesserae/core';

/** One packed colour per code, 0 to 255. */
export type Lut = Uint32Array;

export const pack = (r: number, g: number, b: number, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;

const kelvin = (code: number) => IR_CODING.minK + (code - 1) * IR_STEP_K;

/**
 * Grey, cold white: `coldK` and colder are white, `warmK` and warmer black,
 * evenly between. Code 0, no data, is clear.
 */
export function greyLut(coldK: number, warmK: number): Lut {
  const lut = new Uint32Array(256);
  for (let c = 1; c < 256; c++) {
    const t = Math.min(1, Math.max(0, (warmK - kelvin(c)) / (warmK - coldK)));
    const v = Math.round(t * 255);
    lut[c] = pack(v, v, v);
  }
  return lut;
}

/**
 * Cloud over the map: one ink, stronger as it gets colder. Clear from
 * `clearK` up, full strength (`maxAlpha`) from `fullK` down. Code 0 is
 * clear; the caller draws what no data means.
 */
/** Where the map's cloud shade starts and where it is full. */
export const CLOUD_CLEAR_K = 285;
export const CLOUD_FULL_K = 205;

export function cloudLut(ink: [number, number, number], maxAlpha: number, clearK = CLOUD_CLEAR_K, fullK = CLOUD_FULL_K): Lut {
  const lut = new Uint32Array(256);
  for (let c = 1; c < 256; c++) {
    const t = Math.min(1, Math.max(0, (clearK - kelvin(c)) / (clearK - fullK)));
    lut[c] = t > 0 ? pack(ink[0], ink[1], ink[2], Math.round(t * maxAlpha * 255)) : 0;
  }
  return lut;
}

/** Codes through a table, for an image the size of the codes. */
export function shade(codes: Uint8Array, lut: Lut): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(codes.length);
  for (let i = 0; i < codes.length; i++) out[i] = lut[codes[i]!]!;
  return out;
}

/* ------------------------------------------------------------------ */
/* Equal Earth, inverted row by row                                    */
/* ------------------------------------------------------------------ */

// The constants of d3-geo's geoEqualEarth (Šavrič, Patterson and Jenny, 2018).
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;
const DEG = 180 / Math.PI;

/** The parametric latitude's projected y, and its rate of change. */
const yOf = (l: number) => {
  const l2 = l * l;
  const l6 = l2 * l2 * l2;
  return l * (A1 + A2 * l2 + l6 * (A3 + A4 * l2));
};
const dyOf = (l: number) => {
  const l2 = l * l;
  const l6 = l2 * l2 * l2;
  return A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2);
};

/** The projected y of the poles: beyond it is outside the map. */
const Y_POLE = yOf(Math.asin(M));

/** How d3 places the projection: x = tx + k·X, y = ty − k·Y (its scale and translate), turned to centre on a longitude. */
export interface ProjectionFrame {
  k: number;
  tx: number;
  ty: number;
  /** The longitude in the middle, in degrees: 0, or 150 for the Pacific. */
  c?: number;
}

/** A longitude brought into −180 to 180. */
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/**
 * A screen row's latitude, and degrees of longitude per screen unit along
 * it; null outside the map. Newton's method, as d3 inverts it.
 */
export function rowInverse(frame: ProjectionFrame, y: number): { lat: number; lonPerUnit: number } | null {
  const Y = (frame.ty - y) / frame.k;
  if (Math.abs(Y) > Y_POLE) return null;
  let l = Y;
  for (let i = 0; i < 12; i++) {
    const d = (yOf(l) - Y) / dyOf(l);
    l -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return { lat: Math.asin(Math.sin(l) / M) * DEG, lonPerUnit: ((M * dyOf(l)) / Math.cos(l) / frame.k) * DEG };
}

/** Where a place falls on the map, as d3 places it. */
export function project(frame: ProjectionFrame, lat: number, lon: number): { x: number; y: number } {
  const l = Math.asin(M * Math.sin(lat / DEG));
  const rel = frame.c ? wrapLon(lon - frame.c) : lon;
  return { x: frame.tx + (frame.k * (rel / DEG) * Math.cos(l)) / (M * dyOf(l)), y: frame.ty - frame.k * yOf(l) };
}

/** A screen point's latitude and longitude, or null outside the map. */
export function invert(frame: ProjectionFrame, x: number, y: number): { lat: number; lon: number } | null {
  const r = rowInverse(frame, y);
  if (!r) return null;
  const rel = (x - frame.tx) * r.lonPerUnit;
  return Math.abs(rel) > 180 ? null : { lat: r.lat, lon: frame.c ? wrapLon(rel + frame.c) : rel };
}

/** Codes on a latitude and longitude grid: centre of the first pixel and the step, rows running south. */
export interface LatLonGrid {
  lon0: number;
  lat0: number;
  step: number;
  width: number;
  height: number;
  codes: Uint8Array;
}

/** The code at a place, nearest grid point; 0 off the grid. */
export function codeAt(grid: LatLonGrid, lat: number, lon: number): number {
  const row = Math.round((grid.lat0 - lat) / grid.step);
  if (row < 0 || row >= grid.height) return 0;
  let col = Math.round((lon - grid.lon0) / grid.step);
  // A grid round the whole world joins at the antimeridian.
  if (Math.abs(grid.width * grid.step - 360) < 1e-6) col = ((col % grid.width) + grid.width) % grid.width;
  if (col < 0 || col >= grid.width) return 0;
  return grid.codes[row * grid.width + col]!;
}

/**
 * A rectangle of the map (in its own units) drawn at pxW by pxH: each
 * pixel takes the nearest grid point. Off the map is clear; on it with no
 * data, `blank(i, j)` gives the colour, so a pattern keeps its size on
 * screen at any zoom.
 */
export function renderOnMap(
  grid: LatLonGrid,
  frame: ProjectionFrame,
  rect: { x: number; y: number; w: number; h: number },
  pxW: number,
  pxH: number,
  lut: Lut,
  blank: (i: number, j: number) => number,
): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(pxW * pxH);
  const sx = rect.w / pxW;
  const sy = rect.h / pxH;
  const whole = Math.abs(grid.width * grid.step - 360) < 1e-6;
  for (let j = 0; j < pxH; j++) {
    const r = rowInverse(frame, rect.y + (j + 0.5) * sy);
    if (!r) continue;
    const row = Math.round((grid.lat0 - r.lat) / grid.step);
    const inRow = row >= 0 && row < grid.height;
    const base = row * grid.width;
    for (let i = 0; i < pxW; i++) {
      const rel = (rect.x + (i + 0.5) * sx - frame.tx) * r.lonPerUnit;
      if (rel < -180 || rel > 180) continue;
      const lon = frame.c ? wrapLon(rel + frame.c) : rel;
      let code = 0;
      if (inRow) {
        let col = Math.round((lon - grid.lon0) / grid.step);
        if (whole) col = col >= grid.width ? col - grid.width : col < 0 ? col + grid.width : col;
        if (col >= 0 && col < grid.width) code = grid.codes[base + col]!;
      }
      out[j * pxW + i] = code ? lut[code]! : blank(i, j);
    }
  }
  return out;
}

/** The middle of the longest run of no data along a latitude: where to say why it is blank. */
export function widestGap(grid: LatLonGrid, lat: number): { lon: number; widthDeg: number } | null {
  const row = Math.round((grid.lat0 - lat) / grid.step);
  if (row < 0 || row >= grid.height) return null;
  const at = (i: number) => grid.codes[row * grid.width + (i % grid.width)]!;
  // Start from a point with data, so a run across the antimeridian is counted whole.
  let start = 0;
  while (start < grid.width && at(start) === 0) start++;
  if (start === grid.width) return { lon: 0, widthDeg: 360 };
  let best = { from: 0, len: 0 };
  let run = 0;
  for (let n = 1; n <= grid.width; n++) {
    if (at(start + n) === 0) run++;
    else {
      if (run > best.len) best = { from: start + n - run, len: run };
      run = 0;
    }
  }
  if (!best.len) return null;
  const mid = grid.lon0 + (best.from + (best.len - 1) / 2) * grid.step;
  return { lon: ((((mid + 180) % 360) + 360) % 360) - 180, widthDeg: best.len * grid.step };
}
