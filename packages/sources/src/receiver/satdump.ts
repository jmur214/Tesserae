/**
 * Your own receiver: what SatDump saves after it decodes a pass, read from
 * its output folder. Tesserae never drives the radio; it reads files.
 *
 * A SatDump output folder holds dataset.json (the satellite, a rough time
 * and the products made) and one folder per instrument, each with
 * product.cbor (its description) and one image per channel. For Meteor-M
 * passes received on 137 MHz (LRPT) the instrument is MSU-MR: up to three
 * of its six channels, 1568 pixels across, eight lines per block of data.
 *
 * Read from SatDump 1.x products, the format of real output folders
 * published from passes in 2023 (checked field by field). For each channel
 * product.cbor gives the time of every eight-line block; with the orbital
 * elements it carries and its projection settings, every pixel can be
 * placed on the ground the way SatDump places it (the rules below are read
 * from SatDump 1.2.2's source). SatDump 2.0 writes products differently;
 * those are recognised and their pictures shown, but not placed, until a
 * real 2.0 pass is available to test against.
 */
import { ecfToGeodetic, fromTle, gmst, lookToGround, stateAt, temeToEcf, type Geodetic, type Orbit, type Pointing, type State } from '@tesserae/orbit';
import { decodeCbor, type CborValue } from '../formats/cbor';

export interface SatDumpDataset {
  satellite: string;
  /** Rough time of the pass, seconds since 1970 (SatDump's own). Null if absent. */
  timestamp: number | null;
  /** Instrument folders, as named in the file (e.g. "MSU-MR"). */
  products: string[];
}

export function parseDataset(bytes: Uint8Array): SatDumpDataset {
  const j = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  const satellite = typeof j.satellite === 'string' ? j.satellite : '';
  const products = Array.isArray(j.products) ? j.products.filter((p): p is string => typeof p === 'string') : [];
  if (!satellite && !products.length) throw new Error('dataset.json: no satellite and no products');
  return { satellite, timestamp: typeof j.timestamp === 'number' && Number.isFinite(j.timestamp) ? j.timestamp : null, products };
}

export interface SatDumpChannel {
  /** Channel name as SatDump writes it ("1", "2", "4"). */
  name: string;
  /** Image file, relative to product.cbor's folder. */
  file: string;
  /** Times of each block of lines, seconds since 1970; -1 where none was received. Empty when the product has none. */
  times: number[];
  /** Lines per time (8 for MSU-MR over LRPT). */
  linesPerTime: number;
}

/** SatDump's "normal_single_line" projection settings, as stored in a product. */
export interface LineProjection {
  type: 'normal_single_line';
  imageWidth: number;
  scanAngleDeg: number;
  timestampOffsetS: number;
  invertScan: boolean;
  rotateYaw: boolean;
  rollOffsetDeg: number;
  pitchOffsetDeg: number;
  yawOffsetDeg: number;
  yawOffsetAscDeg: number;
  yawOffsetDesDeg: number;
  /** Times stand for blocks of this many lines, spaced by scanTimeS. Null when every line has its own time. */
  interpolate: { lines: number; scanTimeS: number } | null;
  /** SatDump's filter for bad times ("simple"), or null for none. */
  timeFilter: { scanTimeS: number; maxDiffS: number; margin: number } | null;
}

export interface SatDumpImageProduct {
  /** "1" for SatDump 1.x products; "2" when the 2.0 layout is recognised. */
  layout: '1' | '2';
  instrument: string;
  bitDepth: number;
  channels: SatDumpChannel[];
  /** Whether channels must be aligned by time before combining (true over LRPT). */
  needsCorrelation: boolean;
  tle: { name: string; line1: string; line2: string; norad: number } | null;
  projection: LineProjection | null;
  /** Why the pass cannot be placed, when projection is null. */
  unplaced: string | null;
}

type Obj = { [key: string]: CborValue };
const isObj = (v: CborValue): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array);
const n = (v: CborValue, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const b = (v: CborValue, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export function parseImageProduct(bytes: Uint8Array): SatDumpImageProduct {
  const c = decodeCbor(bytes);
  if (!isObj(c)) throw new Error('product.cbor: not a map');
  if (c.type !== 'image') throw new Error(`product.cbor: a ${String(c.type)} product, not an image`);
  const images = Array.isArray(c.images) ? c.images.filter(isObj) : [];
  if (!images.length) throw new Error('product.cbor: no images listed');
  // SatDump 2.0 gives each image its own bit depth and a channel transform.
  const layout: '1' | '2' = images.some((i) => 'abs_index' in i || 'transform' in i) ? '2' : '1';
  const top = layout === '1' && Array.isArray(c.timestamps) ? c.timestamps : null;
  const channels: SatDumpChannel[] = images.map((i, k) => {
    const raw = Array.isArray(i.timestamps) ? i.timestamps : top ?? [];
    return {
      name: typeof i.name === 'string' ? i.name : String(k + 1),
      file: typeof i.file === 'string' ? i.file : '',
      times: raw.map((t) => n(t, -1)),
      linesPerTime: Math.max(1, n(i.ifov_y, 1)),
    };
  });
  for (const ch of channels) {
    if (!ch.file || ch.file.includes('..') || ch.file.startsWith('/') || ch.file.includes('\\')) throw new Error(`product.cbor: channel ${ch.name} names no usable file`);
  }
  const t = isObj(c.tle ?? null) ? (c.tle as Obj) : null;
  const tle = t && typeof t.line1 === 'string' && typeof t.line2 === 'string' ? { name: typeof t.name === 'string' ? t.name : '', line1: t.line1, line2: t.line2, norad: n(t.norad, -1) } : null;
  let projection: LineProjection | null = null;
  let unplaced: string | null = null;
  const pc = isObj(c.projection_cfg ?? null) ? (c.projection_cfg as Obj) : null;
  if (layout === '2') unplaced = 'Written by SatDump 2.0, whose layout is not read for placement yet: no real 2.0 pass has been available to test against.';
  else if (!tle) unplaced = 'The product carries no orbital elements.';
  else if (!pc) unplaced = 'The product carries no projection settings.';
  else if (pc.type !== 'normal_single_line') unplaced = `Projection type "${String(pc.type)}" is not read (only "normal_single_line").`;
  else if (!channels.some((ch) => ch.times.length)) unplaced = 'The product carries no line times.';
  else {
    const tf = isObj(pc.timefilter ?? null) ? (pc.timefilter as Obj) : null;
    projection = {
      type: 'normal_single_line',
      imageWidth: n(pc.image_width, 0),
      scanAngleDeg: n(pc.scan_angle, 0),
      timestampOffsetS: n(pc.timestamp_offset, 0),
      invertScan: b(pc.invert_scan, false),
      rotateYaw: b(pc.rotate_yaw, false),
      rollOffsetDeg: n(pc.roll_offset, 0),
      pitchOffsetDeg: n(pc.pitch_offset, 0),
      yawOffsetDeg: n(pc.yaw_offset, 0),
      yawOffsetAscDeg: n(pc.yaw_offset_asc, 0),
      yawOffsetDesDeg: n(pc.yaw_offset_des, 0),
      interpolate: typeof pc.interpolate_timestamps === 'number' ? { lines: pc.interpolate_timestamps, scanTimeS: n(pc.interpolate_timestamps_scantime, 0) } : null,
      timeFilter: tf && tf.type === 'simple' ? { scanTimeS: n(tf.scan_time, 0), maxDiffS: n(tf.max_diff, 0), margin: n(tf.margin, 1.5) } : null,
    };
    if (!(projection.imageWidth > 0) || !(projection.scanAngleDeg > 0)) {
      unplaced = 'The projection settings give no image width or scan angle.';
      projection = null;
    }
  }
  return {
    layout,
    instrument: typeof c.instrument === 'string' ? c.instrument : '',
    bitDepth: n(c.bit_depth, 8),
    channels,
    needsCorrelation: b(c.needs_correlation, false),
    tle,
    projection,
    unplaced,
  };
}

/** The middle value of a sorted copy (the upper middle for an even count), as SatDump takes it. */
function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
}

/**
 * SatDump's "simple" time filter: a time far from the median, earlier than
 * the one before, or more than maxDiff after it is dropped (-1). As in
 * SatDump, the first time is always dropped (it has no time before it to
 * agree with), and differences are taken in whole seconds, the way its
 * integer abs() rounds them.
 */
export function filterTimes(times: number[], f: NonNullable<LineProjection['timeFilter']>): number[] {
  const out = [...times];
  const total = f.scanTimeS * times.length;
  const range = total * 0.5 + total * f.margin;
  const mid = median(out);
  let last = -1;
  for (let i = 0; i < out.length; i++) {
    const v = out[i]!;
    if (v === -1) continue;
    if (Math.abs(Math.trunc(mid - v)) > range) {
      last = v;
      out[i] = -1;
      continue;
    }
    if (last >= v || Math.abs(Math.trunc(last - v)) > f.maxDiffS) {
      last = v;
      out[i] = -1;
      continue;
    }
    last = v;
  }
  return out;
}

/**
 * The time of every image line, seconds since 1970, NaN where the line has
 * none: filtered, then spread over each block the way SatDump spreads it
 * (for 8 lines: the block's time minus 4 scan times, up to plus 3).
 */
export function lineTimes(times: number[], p: LineProjection): Float64Array {
  const kept = p.timeFilter ? filterTimes(times, p.timeFilter) : times;
  if (!p.interpolate) return Float64Array.from(kept, (t) => (t === -1 ? NaN : t));
  // SatDump's own loop: from -(n/2) up to, not including, n/2, in whole numbers.
  const half = Math.trunc(p.interpolate.lines / 2);
  const out = new Float64Array(kept.length * 2 * half);
  let k = 0;
  for (const t of kept) for (let i = -half; i < half; i++) out[k++] = t === -1 ? NaN : t + i * p.interpolate.scanTimeS;
  return out;
}

/** The pointing of pixel x on a line: across-track angle as roll (or yaw when the product says rotate_yaw). */
export function pixelPointing(x: number, p: LineProjection, ascending: boolean): Pointing {
  const w = p.imageWidth;
  const fx = p.invertScan ? x : w - 1 - x;
  const angle = ((fx - w / 2) / w) * p.scanAngleDeg;
  if (p.rotateYaw) {
    const yaw = p.yawOffsetAscDeg !== 0 || p.yawOffsetDesDeg !== 0 ? (ascending ? p.yawOffsetAscDeg : p.yawOffsetDesDeg) : p.yawOffsetDeg;
    return { rollDeg: p.rollOffsetDeg, pitchDeg: p.pitchOffsetDeg, yawDeg: yaw + angle };
  }
  // SatDump 1.2.2 takes a further 0.06° off the roll.
  return { rollDeg: -angle + p.rollOffsetDeg - 0.06, pitchDeg: p.pitchOffsetDeg, yawDeg: p.yawOffsetDeg };
}

/** Places pixels of one channel's lines on the ground. */
export interface LinePlacer {
  /** Line count (times × lines per time). */
  lines: number;
  /** Time of a line, ms since 1970, or NaN. */
  timeMs(y: number): number;
  /** Where pixel (x, y) looks, or null (no time for that line, or the ray misses). */
  place(x: number, y: number): Geodetic | null;
  /** Satellite's sub-point at line y, or null. */
  subPoint(y: number): Geodetic | null;
}

export function linePlacer(orbit: Orbit, times: number[], p: LineProjection): LinePlacer {
  const lt = lineTimes(times, p);
  type Line = { s: State; tMs: number; ascending: boolean };
  const cache = new Map<number, Line | null>();
  const subLat = (tMs: number) => {
    const s = stateAt(orbit, tMs);
    return s ? ecfToGeodetic(temeToEcf(s.r, gmst(tMs))).latDeg : NaN;
  };
  const line = (y: number): Line | null => {
    const hit = cache.get(y);
    if (hit !== undefined) return hit;
    const t = lt[y];
    let v: Line | null = null;
    if (t !== undefined && Number.isFinite(t)) {
      const tMs = (t + p.timestampOffsetS) * 1000;
      const s = stateAt(orbit, tMs);
      // Heading north or south, from the sub-point now and a second later, as SatDump decides.
      if (s) v = { s, tMs, ascending: subLat(tMs) < subLat(tMs + 1000) };
    }
    cache.set(y, v);
    return v;
  };
  return {
    lines: lt.length,
    timeMs: (y) => (Number.isFinite(lt[y] ?? NaN) ? lt[y]! * 1000 : NaN),
    place(x, y) {
      if (x < 0 || x >= p.imageWidth) return null;
      const l = line(y);
      return l ? lookToGround(l.s, l.tMs, pixelPointing(x, p, l.ascending)) : null;
    },
    subPoint(y) {
      const l = line(y);
      return l ? ecfToGeodetic(temeToEcf(l.s.r, gmst(l.tMs))) : null;
    },
  };
}

export function productOrbit(pr: SatDumpImageProduct): Orbit | null {
  if (!pr.tle) return null;
  try {
    return fromTle(pr.tle.line1, pr.tle.line2, pr.tle.name);
  } catch {
    return null;
  }
}

/**
 * Align channels by time, as SatDump does before combining them: keep the
 * blocks of the first channel whose time every other channel also has, and
 * for each, the first block of each channel with that time. Returns, for
 * every kept block, the block index in each channel, and the kept times.
 */
export function alignChannels(channels: SatDumpChannel[]): { times: number[]; blocks: number[][] } {
  const [first, ...rest] = channels;
  if (!first) return { times: [], blocks: [] };
  const index = rest.map((ch) => {
    const m = new Map<number, number>();
    ch.times.forEach((t, i) => {
      if (!m.has(t)) m.set(t, i);
    });
    return m;
  });
  const times: number[] = [];
  const blocks: number[][] = [];
  first.times.forEach((t, i) => {
    const others = index.map((m) => m.get(t));
    if (others.every((o) => o !== undefined)) {
      times.push(t);
      blocks.push([i, ...(others as number[])]);
    }
  });
  return { times, blocks };
}
