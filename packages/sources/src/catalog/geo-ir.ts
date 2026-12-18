// The server and analysis typecheck this file from their own projects, which do not hold the package’s declarations.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../seek-bzip.d.ts" />
/**
 * Clouds now, in infrared, from three geostationary satellites on AWS:
 * GOES-East and GOES-West (NOAA) and Himawari-9 (JMA, redistributed by
 * NOAA). One band, clean infrared near 10.4 µm, which shows cloud by night
 * as by day: colder means higher.
 *
 * Each full disk (24 MB at 2 km) is read whole, decoded to brightness
 * temperature, cleared of pixels that look past the Earth's edge, averaged
 * 2 by 2 and stored as an 8-bit greyscale PNG whose text chunk carries
 * everything needed to read it: satellite, band, scan times, navigation
 * and counts. The PNG is the whole record.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import h5wasm from 'h5wasm/node';
import Bunzip from 'seek-bzip';
import { type GeoNavigation, IR_CODING, IR_STEP_K, codeOfKelvin, kelvinOfCode, latLonToPixel } from '@tesserae/core';
import { defineSource } from '../framework/define';
import type { AssembleContext, Endpoint, Subset } from '../framework/types';
import { decodePng, encodeGreyPng, readPngHeader } from '../formats/png';

/** Version 1: band 13, averaged 2 by 2 to 4 km, 8-bit coding of 170 to 340 K. */
export const IR_REDUCTION = { version: 1, factor: 2 } as const;
/** Images kept per satellite, for a loop: older ones are deleted. */
export const IR_KEEP_IMAGES = 12;
/** The PNG text chunk that holds the record. */
export const IR_TEXT_KEY = 'tesserae-ir';

export interface IrStats {
  minK: number;
  maxK: number;
  meanK: number;
  pixels: number;
}

export interface IrMeta {
  reduction: number;
  satellite: string;
  /** Where it is parked: GOES-East, GOES-West, Himawari. */
  position: string;
  band: number;
  wavelengthUm: number;
  scanStart: string;
  scanEnd: string;
  /** The provider's file names, as read. */
  files: string[];
  /** The satellite's own longitude, which can differ slightly from its grid's. */
  subsatelliteLon: number;
  /** Its own latitude, where the provider states its position (Meteosat): an inclined orbit takes it off the equator. */
  subsatelliteLat?: number;
  /** Pixel size below the satellite, km, as stored. */
  km: number;
  nav: GeoNavigation;
  coding: { minK: number; maxK: number; codes: number };
  /** Every pixel the decoder delivered at the satellite's own resolution (2 km, or 3 km for Meteosat), before anything is cleared or averaged. */
  decoded: IrStats;
  /** Pixels whose line of sight misses the Earth, cleared. */
  cleared: number;
  /**
   * Where the satellite's true position is known (Meteosat): pixels it saw
   * more than LIMB_ZENITH from straight down, cleared. At that angle they
   * smear, and where an inclined orbit lifts the satellite off the
   * equator, the edge of its resampled grid holds values colder than any
   * cloud.
   */
  limbCleared?: number;
  /** The pixels kept at that resolution: on the Earth, with data. */
  earth: IrStats;
  /**
   * What the file states of itself, where it does (GOES), with the size of
   * one count. The file's statistics are taken before its values are packed
   * into counts, so the decoder must agree to within one count.
   */
  stated: (IrStats & { countK: number }) | null;
  /** Pixels the provider's own quality flags set aside. */
  flagged: number;
  /** After averaging and coding, as stored. */
  stored: { pixels: number; clampedCold: number; clampedWarm: number };
  /** Set on a bundled sample, reduced again for the repository. */
  bundled?: string;
  /** Set on a piece cut around a place: what it was cut from. Its other figures (decoded, earth, cleared) are the whole disk's. */
  crop?: IrCrop;
}

/** A piece of a stored image, cut around a place. */
export interface IrCrop {
  centre: { lat: number; lon: number };
  /** The stored image it was cut from: its size, and the piece's first column and row in it. */
  of: { width: number; height: number; col: number; row: number };
  /** When the satellite scanned the centre's line, where the file states each line's time (Meteosat); else null. */
  sensedAt: string | null;
}

export interface IrRecord extends IrMeta {
  width: number;
  height: number;
  bytes: number;
}

/** A full disk at its own resolution, temperature in kelvin, NaN for no data. */
export interface IrGrid {
  kelvin: Float32Array;
  nav: GeoNavigation;
  satellite: string;
  position: string;
  band: number;
  wavelengthUm: number;
  scanStart: string;
  scanEnd: string;
  files: string[];
  subsatelliteLon: number;
  subsatelliteLat?: number;
  km: number;
  stated: IrMeta['stated'];
  flagged: number;
}

/* ------------------------------------------------------------------ */
/* Reading the providers' files                                        */
/* ------------------------------------------------------------------ */

type H5Value = number | bigint | string | ArrayLike<number | bigint> | Record<string, unknown>;
const num = (v: H5Value | undefined): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (v && typeof v === 'object' && 0 in v) return Number((v as ArrayLike<number>)[0]);
  throw new Error(`goes: expected a number, read ${JSON.stringify(v)}`);
};

/**
 * One GOES-R ABI level 2 cloud and moisture imagery file, full disk, one
 * emissive band. Brightness temperature is stored as 12-bit counts with a
 * scale and offset; the quality flags (DQF) mark pixels to leave out.
 */
export async function readGoesFile(bytes: Uint8Array, name: string): Promise<IrGrid> {
  await h5wasm.ready;
  // The Node build of h5wasm opens real paths, so the file goes to a private temporary folder for as long as it is read.
  const dir = mkdtempSync(join(tmpdir(), 'tesserae-goes-'));
  const path = join(dir, 'image.nc');
  try {
    writeFileSync(path, bytes);
    const f = new h5wasm.File(path, 'r');
    try {
      const attr = (o: { attrs: Record<string, { value: unknown }> }, k: string) => o.attrs[k]?.value as H5Value | undefined;
      const text = (k: string) => String(attr(f as never, k) ?? '');
      const ds = (k: string) => {
        const d = f.get(k);
        if (!d || !(d instanceof h5wasm.Dataset)) throw new Error(`goes: ${name} has no ${k}`);
        return d;
      };
      const cmi = ds('CMI');
      const dqf = ds('DQF');
      const [height, width] = cmi.shape as [number, number];
      const scale = num(attr(cmi, 'scale_factor'));
      const offset = num(attr(cmi, 'add_offset'));
      const fill = num(attr(cmi, '_FillValue'));
      const counts = cmi.value as Int16Array | Uint16Array;
      const flags = dqf.value as Int8Array | Uint8Array;
      const kelvin = new Float32Array(width * height);
      let flagged = 0;
      for (let i = 0; i < kelvin.length; i++) {
        // _Unsigned: the counts are 0 to 4095 kept as signed 16-bit; the fill is -1.
        const c = counts[i]! & 0xffff;
        const q = flags[i]!;
        if (c === (fill & 0xffff) || c > 4095) kelvin[i] = NaN;
        else if (q !== 0 && q !== 1) {
          kelvin[i] = NaN;
          flagged++;
        } else kelvin[i] = c * scale + offset;
      }
      const x = ds('x');
      const y = ds('y');
      const proj = ds('goes_imager_projection');
      const req = num(attr(proj, 'semi_major_axis'));
      const sweep = String(attr(proj, 'sweep_angle_axis'));
      if (sweep !== 'x') throw new Error(`goes: ${name} sweeps ${sweep}, not x`);
      const nav: GeoNavigation = {
        lon0: num(attr(proj, 'longitude_of_projection_origin')),
        h: num(attr(proj, 'perspective_point_height')) + req,
        req,
        rpol: num(attr(proj, 'semi_minor_axis')),
        sweep: 'x',
        x0: num(attr(x, 'add_offset')),
        dx: num(attr(x, 'scale_factor')),
        y0: num(attr(y, 'add_offset')),
        dy: num(attr(y, 'scale_factor')),
        width,
        height,
      };
      const scalar = (k: string) => num(ds(k).value as H5Value);
      const platform = text('platform_ID');
      return {
        kelvin,
        nav,
        satellite: /^G\d\d$/.test(platform) ? `GOES-${platform.slice(1)}` : platform,
        position: text('orbital_slot'),
        band: scalar('band_id'),
        wavelengthUm: Math.round(scalar('band_wavelength') * 100) / 100,
        scanStart: new Date(text('time_coverage_start')).toISOString(),
        scanEnd: new Date(text('time_coverage_end')).toISOString(),
        files: [name],
        subsatelliteLon: Math.round(scalar('nominal_satellite_subpoint_lon') * 100) / 100,
        km: 2,
        stated: {
          minK: scalar('min_brightness_temperature'),
          maxK: scalar('max_brightness_temperature'),
          meanK: scalar('mean_brightness_temperature'),
          pixels: scalar('valid_pixel_count'),
          countK: scale,
        },
        flagged,
      };
    } finally {
      f.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One segment of Himawari Standard Data (format version 1.3), header blocks 1 to 11 then the counts. */
export interface HsdSegment {
  satellite: string;
  area: string;
  band: number;
  wavelengthUm: number;
  start: string;
  end: string;
  columns: number;
  lines: number;
  firstLine: number;
  segment: number;
  segments: number;
  nav: { subLon: number; cfac: number; lfac: number; coff: number; loff: number; rs: number; req: number; rpol: number };
  sspLon: number;
  /** Count to brightness temperature, with the error and outside-scan counts as NaN. */
  kelvinOfCount: Float64Array;
  counts: Uint16Array;
  /** The navigation correction the file asks for: rotation (µrad) and the largest shift (pixels). */
  correction: { rotation: number; shift: number };
}

const mjd = (d: number) => new Date(Math.round((d - 40_587) * 86_400_000)).toISOString();

export function readHsdSegment(raw: Uint8Array): HsdSegment {
  const body = raw[0] === 0x42 && raw[1] === 0x5a && raw[2] === 0x68 ? new Uint8Array(Bunzip.decode(raw, undefined, true)) : raw;
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  if (dv.getUint8(0) !== 1) throw new Error('hsd: does not start with the basic information block');
  const le = dv.getUint8(5) === 0;
  const latin = (o: number, n: number) => new TextDecoder('latin1').decode(body.subarray(o, o + n)).replace(/\0.*$/s, '').trim();
  const at: Record<number, number> = {};
  let o = 0;
  for (let i = 0; i < 11; i++) {
    const no = dv.getUint8(o);
    // Block 10's length is 4 bytes; the others' 2.
    const len = no === 10 ? dv.getUint32(o + 1, le) : dv.getUint16(o + 1, le);
    if (no !== i + 1 || len < 3) throw new Error(`hsd: header block ${i + 1} not where expected (read block ${no}, length ${len})`);
    at[no] = o;
    o += len;
  }
  const r8 = (p: number) => dv.getFloat64(p, le);
  const r4 = (p: number) => dv.getFloat32(p, le);
  const i2 = (p: number) => dv.getUint16(p, le);
  const i4 = (p: number) => dv.getUint32(p, le);
  const [b1, b2, b3, b4, b5, b7, b8] = [at[1]!, at[2]!, at[3]!, at[4]!, at[5]!, at[7]!, at[8]!];
  const headerLen = i4(b1 + 70);
  if (headerLen !== o) throw new Error(`hsd: header blocks add up to ${o} bytes, the file says ${headerLen}`);
  const version = latin(b1 + 82, 32);
  if (version !== '1.3') throw new Error(`hsd: format version ${version}, read as 1.3`);
  const columns = i2(b2 + 5);
  const lines = i2(b2 + 7);
  if (i2(b2 + 3) !== 16 || dv.getUint8(b2 + 9) !== 0) throw new Error('hsd: expected uncompressed 16-bit counts');
  const band = i2(b5 + 3);
  if (band < 7) throw new Error(`hsd: band ${band} is not infrared`);
  const wl = r8(b5 + 5);
  const slope = r8(b5 + 19);
  const intercept = r8(b5 + 27);
  const [c0, c1, c2, c, h, k] = [r8(b5 + 35), r8(b5 + 43), r8(b5 + 51), r8(b5 + 83), r8(b5 + 91), r8(b5 + 99)];
  const errCount = i2(b5 + 15);
  const outCount = i2(b5 + 17);
  const lam = wl * 1e-6;
  const kelvinOfCount = new Float64Array(65_536).fill(NaN);
  for (let n = 0; n < 65_536; n++) {
    if (n === errCount || n === outCount) continue;
    // Radiance in W/(m² sr µm), to per metre for Planck's law; then JMA's correction from effective to brightness temperature.
    const I = (slope * n + intercept) * 1e6;
    if (!(I > 0)) continue;
    const te = (h * c) / (k * lam) / Math.log((2 * h * c * c) / (lam ** 5 * I) + 1);
    kelvinOfCount[n] = c0 + c1 * te + c2 * te * te;
  }
  const nCorr = i2(b8 + 19);
  let shift = 0;
  for (let j = 0; j < nCorr; j++) shift = Math.max(shift, Math.abs(r4(b8 + 23 + j * 10)), Math.abs(r4(b8 + 27 + j * 10)));
  const data = body.subarray(headerLen, headerLen + columns * lines * 2);
  if (data.length !== columns * lines * 2) throw new Error(`hsd: ${data.length} bytes of counts, expected ${columns * lines * 2}`);
  const counts = new Uint16Array(columns * lines);
  const ddv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < counts.length; i++) counts[i] = ddv.getUint16(i * 2, le);
  return {
    satellite: latin(b1 + 6, 16),
    area: latin(b1 + 38, 4),
    band,
    wavelengthUm: Math.round(wl * 100) / 100,
    start: mjd(r8(b1 + 46)),
    end: mjd(r8(b1 + 54)),
    columns,
    lines,
    firstLine: i2(b7 + 5),
    segment: dv.getUint8(b7 + 4),
    segments: dv.getUint8(b7 + 3),
    nav: { subLon: r8(b3 + 3), cfac: i4(b3 + 11), lfac: i4(b3 + 15), coff: r4(b3 + 19), loff: r4(b3 + 23), rs: r8(b3 + 27), req: r8(b3 + 35), rpol: r8(b3 + 43) },
    sspLon: r8(b4 + 11),
    kelvinOfCount,
    counts,
    correction: { rotation: r8(b8 + 11), shift },
  };
}

/**
 * A whole Himawari full disk from its segments. Navigation follows CGMS:
 * column c (from 1) looks (c - COFF) × 2¹⁶ / CFAC degrees east, line l
 * (from 1) the same south. The file's navigation correction is not
 * applied: it is checked to be under half a pixel, or the read fails.
 */
export function readHimawari(segments: { name: string; bytes: Uint8Array }[]): IrGrid {
  const read = segments.map((s) => ({ name: s.name, seg: readHsdSegment(s.bytes) })).sort((a, b) => a.seg.segment - b.seg.segment);
  const first = read[0]?.seg;
  if (!first) throw new Error('himawari: no segments');
  if (read.length !== first.segments) throw new Error(`himawari: ${read.length} of ${first.segments} segments`);
  const width = first.columns;
  const height = first.columns;
  const kelvin = new Float32Array(width * height).fill(NaN);
  for (const { seg } of read) {
    if (seg.columns !== width || seg.band !== first.band || seg.satellite !== first.satellite || seg.area !== 'FLDK') throw new Error('himawari: segments of different images');
    if (Math.abs(seg.correction.rotation) > 0 || seg.correction.shift > 0.5) throw new Error(`himawari: segment ${seg.segment} asks for a navigation correction (rotation ${seg.correction.rotation} µrad, shift ${seg.correction.shift} px), which is not applied`);
    const base = (seg.firstLine - 1) * width;
    for (let i = 0; i < seg.counts.length; i++) kelvin[base + i] = seg.kelvinOfCount[seg.counts[i]!]!;
  }
  const n = first.nav;
  const deg = Math.PI / 180;
  const nav: GeoNavigation = {
    lon0: n.subLon,
    h: n.rs * 1000,
    req: n.req * 1000,
    rpol: n.rpol * 1000,
    sweep: 'y',
    x0: (((1 - n.coff) * 2 ** 16) / n.cfac) * deg,
    dx: (2 ** 16 / n.cfac) * deg,
    // Lines run south; y grows north.
    y0: (-((1 - n.loff) * 2 ** 16) / n.lfac) * deg,
    dy: (-(2 ** 16) / n.lfac) * deg,
    width,
    height,
  };
  return {
    kelvin,
    nav,
    satellite: first.satellite,
    position: 'Himawari',
    band: first.band,
    wavelengthUm: first.wavelengthUm,
    scanStart: read[0]!.seg.start,
    scanEnd: read.at(-1)!.seg.end,
    files: read.map((r) => r.name),
    subsatelliteLon: Math.round(first.sspLon * 100) / 100,
    km: 2,
    stated: null,
    flagged: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Reducing to the stored image                                        */
/* ------------------------------------------------------------------ */

/**
 * Clear every pixel whose line of sight misses the Earth. Himawari's scan
 * reaches past the edge, where space reads 70 to 170 K, colder than any
 * cloud. Returns how many were cleared.
 */
/** The steepest view kept where a satellite's true position is known: see IrMeta.limbCleared. */
export const LIMB_ZENITH = 85;

/**
 * Clear the pixels the satellite, from where it stood (nav.sat), saw more
 * than `zenithDeg` from straight down. The ground point of each pixel comes
 * from the grid, as clearOffEarth finds it; the angle from the satellite's
 * true position.
 */
export function clearBeyondLimb(g: Pick<IrGrid, 'kelvin' | 'nav'>, zenithDeg: number = LIMB_ZENITH): number {
  const { nav } = g;
  if (!nav.sat) return 0;
  const { x: Sx, y: Sy, z: Sz } = nav.sat;
  const k = (nav.req * nav.req) / (nav.rpol * nav.rpol);
  const c = nav.h * nav.h - nav.req * nav.req;
  const c0 = Math.cos((nav.lon0 * Math.PI) / 180);
  const s0 = Math.sin((nav.lon0 * Math.PI) / 180);
  const minCos = Math.cos((zenithDeg * Math.PI) / 180);
  const ia = 1 / (nav.req * nav.req);
  const ib = 1 / (nav.rpol * nav.rpol);
  const cx = new Float64Array(nav.width);
  const sx = new Float64Array(nav.width);
  for (let i = 0; i < nav.width; i++) {
    cx[i] = Math.cos(nav.x0 + i * nav.dx);
    sx[i] = Math.sin(nav.x0 + i * nav.dx);
  }
  let cleared = 0;
  for (let j = 0; j < nav.height; j++) {
    const y = nav.y0 + j * nav.dy;
    const cy = Math.cos(y);
    const sy = Math.sin(y);
    for (let i = 0; i < nav.width; i++) {
      const p = j * nav.width + i;
      if (Number.isNaN(g.kelvin[p])) continue;
      const f = cx[i]! * cy;
      const e = nav.sweep === 'x' ? sx[i]! : sx[i]! * cy;
      const n = nav.sweep === 'x' ? cx[i]! * sy : sy;
      const a = f * f + e * e + k * n * n;
      const b = -2 * nav.h * f;
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      // The ground point in the grid's frame (towards its centre, east, north), then turned to Earth-fixed axes.
      const X = nav.h - t * f;
      const Y = t * e;
      const px = X * c0 - Y * s0;
      const py = X * s0 + Y * c0;
      const pz = t * n;
      const nx = px * ia;
      const ny = py * ia;
      const nz = pz * ib;
      const vx = Sx - px;
      const vy = Sy - py;
      const vz = Sz - pz;
      const cz = (nx * vx + ny * vy + nz * vz) / (Math.hypot(nx, ny, nz) * Math.hypot(vx, vy, vz));
      if (cz < minCos) {
        g.kelvin[p] = NaN;
        cleared++;
      }
    }
  }
  return cleared;
}

export function clearOffEarth(g: Pick<IrGrid, 'kelvin' | 'nav'>): number {
  const { nav } = g;
  const k = (nav.req * nav.req) / (nav.rpol * nav.rpol);
  const c = nav.h * nav.h - nav.req * nav.req;
  const cx = new Float64Array(nav.width);
  const sx = new Float64Array(nav.width);
  for (let i = 0; i < nav.width; i++) {
    cx[i] = Math.cos(nav.x0 + i * nav.dx);
    sx[i] = Math.sin(nav.x0 + i * nav.dx);
  }
  let cleared = 0;
  for (let j = 0; j < nav.height; j++) {
    const y = nav.y0 + j * nav.dy;
    const cy = Math.cos(y);
    const sy = Math.sin(y);
    for (let i = 0; i < nav.width; i++) {
      const f = cx[i]! * cy;
      const e = nav.sweep === 'x' ? sx[i]! : sx[i]! * cy;
      const n = nav.sweep === 'x' ? cx[i]! * sy : sy;
      const a = f * f + e * e + k * n * n;
      const b = -2 * nav.h * f;
      if (b * b - 4 * a * c < 0) {
        const p = j * nav.width + i;
        if (!Number.isNaN(g.kelvin[p])) cleared++;
        g.kelvin[p] = NaN;
      }
    }
  }
  return cleared;
}

export function statsOf(kelvin: Float32Array): IrStats {
  let minK = Infinity;
  let maxK = -Infinity;
  let sum = 0;
  let pixels = 0;
  for (const t of kelvin) {
    if (Number.isNaN(t)) continue;
    if (t < minK) minK = t;
    if (t > maxK) maxK = t;
    sum += t;
    pixels++;
  }
  return pixels ? { minK, maxK, meanK: sum / pixels, pixels } : { minK: NaN, maxK: NaN, meanK: NaN, pixels: 0 };
}

/** Average factor by factor (the pixels with data in each block) and code to 8 bits. */
export function reduceGrid(g: Pick<IrGrid, 'kelvin' | 'nav'>, factor: number): { pixels: Uint8Array; nav: GeoNavigation; stored: IrMeta['stored'] } {
  const { nav } = g;
  const w = Math.floor(nav.width / factor);
  const h = Math.floor(nav.height / factor);
  const pixels = new Uint8Array(w * h);
  const stored = { pixels: 0, clampedCold: 0, clampedWarm: 0 };
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      let s = 0;
      let n = 0;
      for (let i = 0; i < factor; i++) {
        const row = (r * factor + i) * nav.width + c * factor;
        for (let j = 0; j < factor; j++) {
          const t = g.kelvin[row + j]!;
          if (!Number.isNaN(t)) {
            s += t;
            n++;
          }
        }
      }
      if (!n) continue;
      const t = s / n;
      if (t < IR_CODING.minK - IR_STEP_K / 2) stored.clampedCold++;
      if (t > IR_CODING.maxK + IR_STEP_K / 2) stored.clampedWarm++;
      pixels[r * w + c] = codeOfKelvin(t);
      stored.pixels++;
    }
  }
  const half = (factor - 1) / 2;
  return { pixels, nav: { ...nav, x0: nav.x0 + half * nav.dx, dx: nav.dx * factor, y0: nav.y0 + half * nav.dy, dy: nav.dy * factor, width: w, height: h }, stored };
}

/** The stored image: decoded statistics first, then off-Earth pixels cleared, averaged and coded. */
export function imageOf(g: IrGrid, factor: number = IR_REDUCTION.factor): { body: Uint8Array; meta: IrMeta } {
  // The file's own statistics count the pixels it delivers, so the decoder's are taken before anything is cleared.
  const decoded = statsOf(g.kelvin);
  const cleared = clearOffEarth(g);
  const limbCleared = g.nav.sat ? clearBeyondLimb(g) : null;
  const earth = statsOf(g.kelvin);
  const r = reduceGrid(g, factor);
  const meta: IrMeta = {
    reduction: IR_REDUCTION.version,
    satellite: g.satellite,
    position: g.position,
    band: g.band,
    wavelengthUm: g.wavelengthUm,
    scanStart: g.scanStart,
    scanEnd: g.scanEnd,
    files: g.files,
    subsatelliteLon: g.subsatelliteLon,
    ...(g.subsatelliteLat !== undefined ? { subsatelliteLat: g.subsatelliteLat } : {}),
    km: g.km * factor,
    nav: r.nav,
    coding: { ...IR_CODING },
    decoded,
    cleared,
    ...(limbCleared !== null ? { limbCleared } : {}),
    earth,
    stated: g.stated,
    flagged: g.flagged,
    stored: r.stored,
  };
  return { body: encodeGreyPng(r.nav.width, r.nav.height, r.pixels, { [IR_TEXT_KEY]: JSON.stringify(meta) }), meta };
}

export function readIrMeta(body: Uint8Array): IrRecord {
  const png = readPngHeader(body);
  const text = png.text[IR_TEXT_KEY];
  if (!text) throw new Error('not a Tesserae infrared image: no record in its text chunk');
  const meta = JSON.parse(text) as IrMeta;
  if (meta.reduction !== IR_REDUCTION.version) throw new Error(`infrared reduction version ${meta.reduction}, read as ${IR_REDUCTION.version}`);
  if (png.channels !== 1 || png.width !== meta.nav.width || png.height !== meta.nav.height) throw new Error(`image is ${png.width} by ${png.height}, its navigation says ${meta.nav.width} by ${meta.nav.height}`);
  return { ...meta, width: png.width, height: png.height, bytes: body.length };
}

/** The stored image's codes with its record. */
export function readIrImage(body: Uint8Array): { meta: IrRecord; codes: Uint8Array } {
  const meta = readIrMeta(body);
  return { meta, codes: decodePng(body).pixels };
}

/**
 * Cut a stored image to the pixels within `half` of a place, as an image of
 * the same kind: the navigation is moved to the piece, so every reader of
 * stored images reads it as it is. Null where the image does not see the
 * place.
 */
export function cropImage(body: Uint8Array, lat: number, lon: number, half: number, sensedAt: string | null = null): { body: Uint8Array; meta: IrMeta } | null {
  const { meta, codes } = readIrImage(body);
  const px = latLonToPixel(meta.nav, lat, lon);
  if (!px) return null;
  const c = Math.round(px.col);
  const r = Math.round(px.row);
  if (c < 0 || r < 0 || c >= meta.width || r >= meta.height) return null;
  const col0 = Math.max(0, c - half);
  const row0 = Math.max(0, r - half);
  const w = Math.min(meta.width - 1, c + half) - col0 + 1;
  const h = Math.min(meta.height - 1, r + half) - row0 + 1;
  const pixels = new Uint8Array(w * h);
  const stored = { pixels: 0, clampedCold: 0, clampedWarm: 0 };
  for (let i = 0; i < h; i++) {
    for (let j = 0; j < w; j++) {
      const v = codes[(row0 + i) * meta.width + col0 + j]!;
      pixels[i * w + j] = v;
      if (v) stored.pixels++;
    }
  }
  const { width, height, bytes: _b, ...rest } = meta;
  const nav: GeoNavigation = { ...meta.nav, x0: meta.nav.x0 + col0 * meta.nav.dx, y0: meta.nav.y0 + row0 * meta.nav.dy, width: w, height: h };
  // Clamping is counted where averaging happens; a piece only says how many of its pixels hold data.
  const next: IrMeta = { ...rest, nav, stored, crop: { centre: { lat, lon }, of: { width, height, col: col0, row: row0 }, sensedAt } };
  return { body: encodeGreyPng(w, h, pixels, { [IR_TEXT_KEY]: JSON.stringify(next) }), meta: next };
}

/** Halve a stored image again (for the repository): average each 2 by 2 block's codes, which are linear in temperature. */
export function halveImage(body: Uint8Array, note: string): { body: Uint8Array; meta: IrMeta } {
  const { meta, codes } = readIrImage(body);
  const kelvin = new Float32Array(codes.length);
  for (let i = 0; i < codes.length; i++) kelvin[i] = kelvinOfCode(codes[i]!) ?? NaN;
  const r = reduceGrid({ kelvin, nav: meta.nav }, 2);
  const { width: _w, height: _h, bytes: _b, ...rest } = meta;
  const next: IrMeta = { ...rest, km: meta.km * 2, nav: r.nav, stored: r.stored, bundled: note };
  return { body: encodeGreyPng(r.nav.width, r.nav.height, r.pixels, { [IR_TEXT_KEY]: JSON.stringify(next) }), meta: next };
}

/* ------------------------------------------------------------------ */
/* Finding the newest scan                                             */
/* ------------------------------------------------------------------ */

export interface S3Object {
  key: string;
  size: number;
  lastModified: string;
}

/** Every key under a prefix, through every page of the listing. */
export async function listKeys(fetchText: (url: string) => Promise<string>, bucket: string, prefix: string): Promise<S3Object[]> {
  const out: S3Object[] = [];
  let token: string | null = null;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ 'list-type': '2', prefix });
    if (token) q.set('continuation-token', token);
    const body = await fetchText(`${bucket}/?${q.toString()}`);
    if (!body.includes('<ListBucketResult')) throw new Error(`the bucket's listing of ${prefix} does not read`);
    for (const m of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const part = m[1]!;
      const key = /<Key>([^<]+)<\/Key>/.exec(part)?.[1];
      if (key) out.push({ key, size: Number(/<Size>(\d+)<\/Size>/.exec(part)?.[1] ?? 0), lastModified: /<LastModified>([^<]+)<\/LastModified>/.exec(part)?.[1] ?? '' });
    }
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(body);
    if (!next) return out;
    token = next[1]!.replace(/&amp;/g, '&');
  }
  throw new Error(`the listing of ${prefix} runs past 20 pages`);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const dayOfYear = (d: Date) => Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;

/** GOES file names: OR_ABI-L2-CMIPF-M6C13_G19_s20263511750213_e…_c….nc, s being year, day of year, hour, minute, second and tenth. */
const GOES_NAME = /OR_ABI-L2-CMIPF-M\dC13_G(\d\d)_s(\d{13})\d_e\d{14}_c\d{14}\.nc$/;

/** The newest band 13 full disk in the hour now and the hour before. */
export async function newestGoes(ctx: Pick<AssembleContext, 'fetchText' | 'now'>, bucket: string, platform: string): Promise<S3Object> {
  for (const back of [0, 1, 2]) {
    const t = new Date(ctx.now.getTime() - back * 3_600_000);
    const prefix = `ABI-L2-CMIPF/${t.getUTCFullYear()}/${pad(dayOfYear(t), 3)}/${pad(t.getUTCHours())}/`;
    const found = (await listKeys(ctx.fetchText, bucket, prefix)).filter((o) => GOES_NAME.exec(o.key)?.[1] === platform.slice(1));
    const newest = found.sort((a, b) => GOES_NAME.exec(a.key)![2]!.localeCompare(GOES_NAME.exec(b.key)![2]!)).at(-1);
    if (newest) return newest;
  }
  throw new Error(`no band 13 full disk from ${platform} in the last three hours`);
}

const HSD_NAME = /HS_H(\d\d)_(\d{8})_(\d{4})_B13_FLDK_R20_S(\d\d)(\d\d)\.DAT\.bz2$/;

/** The newest Himawari timeline (every 10 minutes) whose ten band 13 segments have all arrived. */
export async function newestHimawari(ctx: Pick<AssembleContext, 'fetchText' | 'now'>, bucket: string): Promise<S3Object[]> {
  const start = Math.floor(ctx.now.getTime() / 600_000) * 600_000;
  for (let k = 0; k < 18; k++) {
    const t = new Date(start - k * 600_000);
    const prefix = `AHI-L1b-FLDK/${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())}/${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}/`;
    const segs = (await listKeys(ctx.fetchText, bucket, prefix)).filter((o) => HSD_NAME.test(o.key));
    const total = Number(HSD_NAME.exec(segs[0]?.key ?? '')?.[5] ?? 0);
    if (total && segs.length === total) return segs.sort((a, b) => a.key.localeCompare(b.key));
  }
  throw new Error('no complete Himawari band 13 full disk in the last three hours');
}

/* ------------------------------------------------------------------ */
/* The three sources                                                   */
/* ------------------------------------------------------------------ */

const fileName = (key: string) => key.split('/').at(-1)!;

const kelvinText = (t: number) => `${t.toFixed(1)} K`;

/**
 * The decoder must agree with what the GOES file states of itself: the same
 * pixel count, and minimum, maximum and mean within one count (0.06 K for
 * band 13), the rounding the file's own packing makes.
 */
export function checkAgainstStated(m: IrMeta): string | null {
  if (!m.stated) return null;
  const d = m.decoded;
  const s = m.stated;
  const k = (t: number) => `${t.toFixed(3)} K`;
  if (d.pixels !== s.pixels) return `${d.pixels.toLocaleString('en-GB')} pixels decoded, the file says ${s.pixels.toLocaleString('en-GB')}`;
  if (Math.abs(d.minK - s.minK) > s.countK || Math.abs(d.maxK - s.maxK) > s.countK) return `decoded ${k(d.minK)} to ${k(d.maxK)}, the file says ${k(s.minK)} to ${k(s.maxK)}, more than one count (${k(s.countK)}) apart`;
  if (Math.abs(d.meanK - s.meanK) > s.countK) return `decoded mean ${k(d.meanK)}, the file says ${k(s.meanK)}`;
  return null;
}

function subset(body: Uint8Array, guard?: (m: IrRecord) => void): Subset {
  const before = readIrMeta(body);
  guard?.(before);
  const r = halveImage(body, `Reduced again for the repository: ${before.km} km pixels averaged 2 by 2 to ${before.km * 2} km.`);
  return { body: r.body, kept: `${r.meta.nav.width} by ${r.meta.nav.height} pixels at ${r.meta.km} km`, original: `${before.width} by ${before.height} pixels at ${before.km} km` };
}

const notesOf = (m: IrMeta, extra: string, sourceKm: number) =>
  `Reduced by Tesserae (reduction ${IR_REDUCTION.version}): ${m.satellite} ${m.satellite.startsWith('Meteosat') ? 'channel' : 'band'} ${m.band} (${m.wavelengthUm} µm), scanned ${m.scanStart} to ${m.scanEnd}. ` +
  `${m.earth.pixels.toLocaleString('en-GB')} pixels on the Earth at ${sourceKm} km, ${kelvinText(m.earth.minK)} to ${kelvinText(m.earth.maxK)}${m.cleared ? ` (${m.cleared.toLocaleString('en-GB')} beyond its edge cleared)` : ''}${m.limbCleared ? ` (${m.limbCleared.toLocaleString('en-GB')} seen more than ${LIMB_ZENITH}° from straight down, from where the satellite stood, cleared)` : ''}; ${m.km === sourceKm ? 'kept at that size' : `averaged to ${m.km} km`} and coded in ${IR_STEP_K.toFixed(2)} K steps (${m.stored.pixels.toLocaleString('en-GB')} pixels kept). ${extra}`;

export interface IrEndpointOptions {
  /** The satellite's own pixel size below it, km: 2 unless set. */
  sourceKm?: number;
  /** Set for an endpoint that waits on the provider (a job it runs): see Endpoint.runsForSeconds. */
  runsForSeconds?: number;
  /** Refuses a stored image that may not go into the repository, saying why. */
  bundleGuard?: (m: IrRecord) => void;
}

export function irEndpoint(url: string, description: string, assemble: (ctx: AssembleContext) => Promise<{ body: Uint8Array; meta: IrMeta; url: string; extra: string }>, opts: IrEndpointOptions = {}): Endpoint {
  return {
    name: 'latest',
    description,
    url,
    format: 'png',
    sample: 'latest.png',
    // A scan arrives about 10 to 15 minutes after it starts (Meteosat's hourly one about 75 minutes before the next); one older than 3 hours means the listing or the feed has stopped.
    newestWithinSeconds: 3 * 3_600,
    // About 2.7 MB each: the newest 12 make a loop of 6 hours at the usual 30 minutes, or 12 hours of Meteosat's hourly scans.
    keepBodies: IR_KEEP_IMAGES,
    ...(opts.runsForSeconds ? { runsForSeconds: opts.runsForSeconds } : {}),
    async assemble(ctx) {
      const a = await assemble(ctx);
      return { body: a.body, contentType: 'image/png', url: a.url, notes: notesOf(a.meta, a.extra, opts.sourceKm ?? 2) };
    },
    bundleSubset: (body) => subset(body, opts.bundleGuard),
  };
}

export function parseIr(body: Uint8Array) {
  const m = readIrMeta(body);
  const wrong = checkAgainstStated(m);
  if (wrong) throw new Error(`the decoder disagrees with the file's own statistics: ${wrong}`);
  if (m.stored.pixels < 0.5 * m.width * m.height) throw new Error(`only ${m.stored.pixels} of ${m.width * m.height} pixels hold data: less than half a disk`);
  return { records: [m], rejected: [], dataTime: m.scanEnd, newest: m.scanEnd };
}

const NOAA_LICENCE = {
  name: 'NOAA open data: no restrictions, attribution requested',
  url: 'https://registry.opendata.aws/noaa-goes/',
  attribution: 'NOAA GOES-R series imagery, via the NOAA Open Data Dissemination Program. Modified by Tesserae (averaged and recoded): not the original data, and not endorsed by NOAA.',
  redistribution: 'bundled' as const,
};

const GOES_TRAPS = [
  'The files carry a boilerplate attribute, "Access is restricted to approved users only"; NOAA publishes them openly on AWS under the Open Data Dissemination Program, whose terms ask only for attribution.',
  'Counts are signed 16-bit numbers marked _Unsigned: read them as 0 to 4095, with -1 (65535) the fill.',
  'The projection is centred on 75.0° W (East) and 137.0° W (West); the satellites themselves stand about 0.2° off, which the file states separately.',
  'GOES sweeps the x angle, Meteosat and Himawari the y angle: the same scan angles name different places.',
  'jsfive reads the pixels but not the attributes, which GOES stores densely; h5wasm reads both.',
];

const GOES_POLICY = { minIntervalMs: 200, maxPerHour: 600 };

function goesSource(o: { id: string; name: string; bucket: string; platform: string; where: string }) {
  const bucket = `https://${o.bucket}.s3.amazonaws.com`;
  return defineSource<IrRecord>({
    manifest: {
      id: o.id,
      name: o.name,
      provider: 'NOAA, on AWS',
      homepage: 'https://registry.opendata.aws/noaa-goes/',
      description: `The newest full-disk infrared image from ${o.platform.replace('G', 'GOES-')}, ${o.where}: clean longwave window, band 13 (10.3 µm), every 10 minutes. Brightness temperature, so cloud shows by night as by day, colder meaning higher. Kept at 4 km, coded in 0.67 K steps.`,
      domains: ['geo', 'space'],
      evidenceKind: 'imagery',
      milestone: 'M8',
      status: 'live',
      hosts: [`${o.bucket}.s3.amazonaws.com`],
      auth: { kind: 'none', env: [] },
      cadence: { updatesEverySeconds: 600, fetchEverySeconds: 1_800, staleAfterSeconds: 2 * 3_600 },
      licence: NOAA_LICENCE,
      storageClass: 'stream',
      defaults: { order: 'Files by name, which holds the scan start.', pagination: 'S3 listings of up to 1,000 keys, continued by a token.' },
      traps: GOES_TRAPS,
    },
    hostPolicies: { [`${o.bucket}.s3.amazonaws.com`]: GOES_POLICY },
    endpoints: [
      irEndpoint(`${bucket}/?list-type=2&prefix=ABI-L2-CMIPF/`, `The newest band 13 full disk (one 24 MB file), decoded, averaged to 4 km and stored as a greyscale PNG with its navigation.`, async (ctx) => {
        const obj = await newestGoes(ctx, bucket, o.platform);
        const bytes = await ctx.fetchBytes(`${bucket}/${obj.key}`);
        if (bytes.length !== obj.size) throw new Error(`${fileName(obj.key)}: ${bytes.length} bytes read, the listing says ${obj.size}`);
        const g = await readGoesFile(bytes, fileName(obj.key));
        const r = imageOf(g);
        const wrong = checkAgainstStated(r.meta);
        return {
          ...r,
          url: `${bucket}/${obj.key}`,
          extra: `${wrong ? `The decoder disagrees with the file: ${wrong}.` : 'The decoded pixel count matches the file’s own, and its minimum, maximum and mean are within one count (the file’s statistics are taken before packing).'} ${g.flagged ? `${g.flagged} pixels set aside by the file’s quality flags.` : ''} On AWS at ${obj.lastModified}.`.trim(),
        };
      }),
    ],
    parse: (_e, body) => parseIr(body),
  });
}

export const goesEastIr = goesSource({ id: 'goes-east-ir', name: 'Clouds now, infrared: GOES-East', bucket: 'noaa-goes19', platform: 'G19', where: 'over the Americas and the Atlantic' });
export const goesWestIr = goesSource({ id: 'goes-west-ir', name: 'Clouds now, infrared: GOES-West', bucket: 'noaa-goes18', platform: 'G18', where: 'over the Pacific and western North America' });

const HIMAWARI_BUCKET = 'https://noaa-himawari9.s3.amazonaws.com';

export const himawariIr = defineSource<IrRecord>({
  manifest: {
    id: 'himawari-ir',
    name: 'Clouds now, infrared: Himawari-9',
    provider: 'Japan Meteorological Agency, redistributed by NOAA on AWS',
    homepage: 'https://registry.opendata.aws/noaa-himawari/',
    description:
      'The newest full-disk infrared image from Himawari-9, over East Asia, Australia and the western Pacific: band 13 (10.4 µm), every 10 minutes. Brightness temperature from JMA’s calibration, so cloud shows by night as by day, colder meaning higher. Kept at 4 km, coded in 0.67 K steps.',
    domains: ['geo', 'space'],
    evidenceKind: 'imagery',
    milestone: 'M8',
    status: 'live',
    hosts: ['noaa-himawari9.s3.amazonaws.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 600, fetchEverySeconds: 1_800, staleAfterSeconds: 2 * 3_600 },
    licence: {
      name: 'NOAA open data, from JMA: attribution requested',
      url: 'https://registry.opendata.aws/noaa-himawari/',
      attribution: 'Himawari-9 data from the Japan Meteorological Agency, via NOAA on AWS. Modified by Tesserae (averaged and recoded): not the original data, and not endorsed by JMA or NOAA.',
      redistribution: 'bundled',
    },
    storageClass: 'stream',
    defaults: { order: 'One folder per 10-minute timeline; ten segment files per band, north to south.', pagination: 'S3 listings of up to 1,000 keys, continued by a token.' },
    traps: [
      'Each image is ten bzip2 files, one per tenth of the disk from north to south; the last arrives about 15 minutes after the timeline starts. An image is read only once all ten are there.',
      'The bzip2 files hold several streams one after another: a decoder that stops after the first returns 900 KB of 6 MB.',
      'The scan reaches past the Earth’s edge, and those pixels read 70 to 170 K, colder than any cloud. They are cleared by geometry.',
      'Columns and lines count from 1 in CGMS navigation (COFF 2750.5 for 5,500 columns), and lines run south.',
      'Counts convert to radiance by a straight line, then to brightness temperature by Planck’s law and JMA’s quadratic correction, all stated in each file.',
      'JAXA’s and DIAS’s copies of the same data carry other terms (non-commercial, no redistribution): only the NOAA copy is read.',
    ],
  },
  hostPolicies: { 'noaa-himawari9.s3.amazonaws.com': { minIntervalMs: 200, maxPerHour: 1_200 } },
  endpoints: [
    irEndpoint(`${HIMAWARI_BUCKET}/?list-type=2&prefix=AHI-L1b-FLDK/`, 'The newest band 13 full disk whose ten segments have all arrived (24 MB of bzip2), decoded, cleared beyond the Earth’s edge, averaged to 4 km and stored as a greyscale PNG with its navigation.', async (ctx) => {
      const objs = await newestHimawari(ctx, HIMAWARI_BUCKET);
      const segments = [];
      for (const obj of objs) {
        const bytes = await ctx.fetchBytes(`${HIMAWARI_BUCKET}/${obj.key}`);
        if (bytes.length !== obj.size) throw new Error(`${fileName(obj.key)}: ${bytes.length} bytes read, the listing says ${obj.size}`);
        segments.push({ name: fileName(obj.key), bytes });
      }
      const g = readHimawari(segments);
      const r = imageOf(g);
      const folder = objs[0]!.key.split('/').slice(0, -1).join('/');
      return { ...r, url: `${HIMAWARI_BUCKET}/${folder}/`, extra: `${objs.length} segments; the last on AWS at ${objs.map((o) => o.lastModified).sort().at(-1)}.` };
    }),
  ],
  parse: (_e, body) => parseIr(body),
});
