/**
 * Your own receiver: the passes SatDump saved, read from its output folder.
 *
 * Tesserae reads files and nothing else: it never tunes, starts or drives
 * the radio, never transmits, and never writes to the folder. The folder is
 * named by TESSERAE_RECEIVER_DIR and read two levels deep; a pass is a
 * folder holding SatDump's dataset.json. Symbolic links are not followed,
 * and nothing outside the folder is read. Without the setting, the bundled
 * sample (someone else's real pass, marked as a sample) is shown alone.
 *
 * A pass is placed line by line from the times on each block of lines, the
 * orbital elements SatDump stored with it and SatDump's own scanner
 * settings; then its coastlines are compared with the map's, and the
 * picture is moved by the difference when both halves of the pass agree.
 */
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { ApiReceiver, ApiReceiverPass, ApiReceiverPassSummary, ApiReceiverPlacement, ApiReceiverShow } from '@tesserae/core';
import {
  REPO_ROOT,
  alignChannels,
  coastCheck,
  decodePng,
  encodePng,
  filterTimes,
  linePlacer,
  localGrid,
  parseDataset,
  parseImageProduct,
  placeGrid,
  productOrbit,
  rasterLand,
  samples16,
  shiftGrid,
  warpLookup,
  type CoastCheck,
  type LocalGrid,
  type PlacedGrid,
  type SatDumpDataset,
  type SatDumpImageProduct,
} from '@tesserae/sources';
import { BASEMAP } from './countries';

export const RECEIVER_SAMPLE_DIR = join(REPO_ROOT, 'assets/receiver-sample');
/** Passes listed at most, newest first. */
const MAX_PASSES = 200;
/** Passes kept worked out in memory (a few tens of MB each). */
const KEEP_BUILT = 2;
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
const MAX_SMALL_BYTES = 4 * 1024 * 1024;
/** Cells of the coastline check, km. */
const CHECK_KM = 1.1;
/** Cells of the view, km, unless the pass is so large that a side would pass MAX_SIDE. */
const VIEW_KM = 1.5;
const MAX_SIDE = 2400;
/** Pointer lookup: the picture line at every this many cells. */
const LINE_STEP = 8;

const SAMPLE_CREDIT =
  'Sample: a real pass received in Bengaluru, India, and decoded with SatDump by carbform, published at github.com/carbform/noaa_meteor_images under the GNU GPL 3.0; its files are bundled unchanged. Not from your receiver.';
const OWN_CREDIT = 'Received by your own station and decoded with SatDump; read from your folder, unchanged.';
const BASEMAP_CREDIT = 'Country lines: Natural Earth, 1:50m.';

/** MSU-MR's channels on Meteor-M, by SatDump's channel name. */
const MSU_MR: Record<string, { band: string; words: string }> = {
  '1': { band: '0.5–0.7 µm', words: 'visible red' },
  '2': { band: '0.7–1.1 µm', words: 'near-infrared: land bright, water dark' },
  '3': { band: '1.6–1.8 µm', words: 'short-wave infrared: snow and ice dark, water cloud bright' },
  '4': { band: '3.5–4.1 µm', words: 'mid-wave infrared' },
  '5': { band: '10.5–11.5 µm', words: 'thermal infrared' },
  '6': { band: '11.5–12.5 µm', words: 'thermal infrared' },
};

export const RECEIVER_NOTES = [
  'Brightness is as decoded, stretched only to be seen: the pictures are not calibrated, and no temperature or reflectance is read from them.',
  'Each block of eight lines carries the time the satellite stamped on it. With the orbital elements SatDump stored with the pass and SatDump’s own settings for the scanner, every line is placed where SatDump would place it. On the two real passes this was tested on, that alone left the coasts 7 and 9 km from the map’s; the coastline check then moves the picture by the difference, but only when the two halves of the pass agree.',
  'Blocks with no time (the signal was lost or garbled) cannot be placed and are left out: the gaps show as breaks in the picture.',
  'The picture is drawn north-up on a flat grid around the pass, square in kilometres at its middle latitude; far from the middle, shapes stretch a little. A pixel is about 1 km straight below the satellite and several km towards the edges of the swath.',
  'Tesserae reads the folder and nothing else: it never tunes, starts or drives the radio, and never transmits.',
];

const FOLDER_NOTE = 'Set TESSERAE_RECEIVER_DIR to the folder where SatDump saves its passes (one folder per pass, each with dataset.json). Tesserae reads it, two folders deep, and never writes to it.';

/** "METEOR-M2-3" → "Meteor-M N2-3". */
export function satelliteName(code: string): string {
  const m = /^METEOR-M2-(\d+)$/i.exec(code.trim());
  if (m) return `Meteor-M N2-${m[1]}`;
  return code.trim() || 'Unknown satellite';
}

interface Entry {
  id: string;
  origin: 'own' | 'sample';
  dir: string;
  folder: string;
  dataset: SatDumpDataset | null;
  problem: string | null;
}

/** A regular file inside a pass's folder, or null: links are never followed. */
function readSmall(path: string, max: number): Uint8Array | null {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > max) return null;
    return new Uint8Array(readFileSync(path));
  } catch {
    return null;
  }
}

const safeName = (n: string) => !!n && !n.includes('/') && !n.includes('\\') && n !== '..' && n !== '.' && !n.includes('\0');

function entryOf(dir: string, root: string, origin: Entry['origin']): Entry {
  const rel = relative(root, dir).split(sep).join('/');
  const folder = origin === 'sample' ? rel : rel || '.';
  const id = `${origin}:${folder}`;
  const bytes = readSmall(join(dir, 'dataset.json'), MAX_SMALL_BYTES);
  if (!bytes) return { id, origin, dir, folder, dataset: null, problem: 'dataset.json could not be read.' };
  try {
    return { id, origin, dir, folder, dataset: parseDataset(bytes), problem: null };
  } catch (e) {
    return { id, origin, dir, folder, dataset: null, problem: `dataset.json could not be read: ${(e as Error).message}.` };
  }
}

/** Pass folders under a root, two levels deep, without following links. */
function findPasses(root: string, origin: Entry['origin']): Entry[] {
  const out: Entry[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length > MAX_PASSES * 5) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    if (names.includes('dataset.json')) {
      out.push(entryOf(dir, root, origin));
      return;
    }
    if (depth >= 2) return;
    for (const n of names.sort()) {
      if (n.startsWith('.')) continue;
      const p = join(dir, n);
      try {
        if (lstatSync(p).isDirectory()) walk(p, depth + 1);
      } catch {
        // Gone, or not ours to read: skip.
      }
    }
  };
  walk(root, 0);
  return out;
}

interface Channel {
  name: string;
  /** Aligned lines, width × lines, as decoded (16-bit, or 8-bit values). */
  data: Uint16Array;
  /** Stretch: values at the low and high ends. */
  lo: number;
  hi: number;
}

interface Built {
  pass: ApiReceiverPass;
  width: number;
  lines: number;
  channels: Channel[];
  /** View cells: the picture's pixel index (x + y·width) seen there, or −1. */
  view: Int32Array | null;
  pictures: Map<string, Uint8Array>;
}

/** 0.5% and 99.5% of the non-zero values: the stretch. */
function stretchOf(data: Uint16Array): [number, number] {
  const hist = new Uint32Array(65_536);
  let n = 0;
  for (const v of data)
    if (v) {
      hist[v]!++;
      n++;
    }
  if (!n) return [0, 1];
  const at = (share: number) => {
    let acc = 0;
    const want = n * share;
    for (let v = 0; v < 65_536; v++) {
      acc += hist[v]!;
      if (acc >= want) return v;
    }
    return 65_535;
  };
  const lo = at(0.005);
  const hi = at(0.995);
  return [lo, Math.max(lo + 1, hi)];
}

const byte = (v: number, c: Channel) => (v ? Math.max(1, Math.min(255, Math.round(((v - c.lo) / (c.hi - c.lo)) * 255))) : 0);

function showsOf(names: string[]): ApiReceiverShow[] {
  const has = (n: string) => names.includes(n);
  const out: ApiReceiverShow[] = [];
  if (has('1') && has('2'))
    out.push({ key: '221', label: 'Natural-looking (2-2-1)', hint: 'Near-infrared as red and green, visible red as blue: land green-brown, sea dark, cloud white. Not true colour.' });
  if (has('1') && has('2') && has('3'))
    out.push({ key: '321', label: 'False colour (3-2-1)', hint: 'Short-wave infrared as red: snow and ice cyan, water cloud pale, land in browns and greens.' });
  for (const n of names) {
    const c = MSU_MR[n];
    out.push({ key: `ch${n}`, label: `Channel ${n}`, hint: c ? `${c.band}, ${c.words}.` : 'One channel, as decoded.' });
  }
  return out;
}

function landRings(): [number, number][][] {
  const fc = JSON.parse(readFileSync(BASEMAP, 'utf8')) as {
    features: { geometry: { type: 'Polygon'; coordinates: [number, number][][] } | { type: 'MultiPolygon'; coordinates: [number, number][][][] } | null }[];
  };
  return fc.features.flatMap((f) => (!f.geometry ? [] : f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat()));
}

let rings: [number, number][][] | null = null;
const basemapRings = () => (rings ??= landRings());

/** Country outlines over the grid as an SVG path in cell units, rings unwrapped point to point as the land raster is. */
function outlinesPath(o: LocalGrid): string {
  const parts: string[] = [];
  for (const ring of basemapRings()) {
    if (ring.length < 2) continue;
    const pts: [number, number][] = [];
    let lon = o.lon0 + ((((ring[0]![0] - o.lon0 + 180) % 360) + 360) % 360) - 180;
    for (let i = 0; i < ring.length; i++) {
      if (i) lon += ((((ring[i]![0] - ring[i - 1]![0] + 180) % 360) + 360) % 360) - 180;
      pts.push([((lon - o.lonMin) * o.kx) / o.res, (o.latMax - ring[i]![1]) / o.res]);
    }
    if (pts.every(([x]) => x < -2) || pts.every(([x]) => x > o.width + 2) || pts.every(([, y]) => y < -2) || pts.every(([, y]) => y > o.height + 2)) continue;
    parts.push(`M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`);
  }
  return parts.join('');
}

/** The ground seen, one ring per unbroken stretch of rows: down the first column, back up the last. */
function footprintOf(g: PlacedGrid): [number, number][][] {
  const nx = g.xs.length;
  const out: [number, number][][] = [];
  let left: [number, number][] = [];
  let right: [number, number][] = [];
  const flush = () => {
    if (left.length >= 2) out.push([...left, ...right.reverse(), left[0]!]);
    left = [];
    right = [];
  };
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (let r = 0; r < g.ys.length; r++) {
    let a = -1;
    let b = -1;
    for (let c = 0; c < nx; c++)
      if (Number.isFinite(g.lat[r * nx + c]!)) {
        if (a < 0) a = c;
        b = c;
      }
    if (a < 0) {
      flush();
      continue;
    }
    left.push([r3(g.lon[r * nx + a]!), r3(g.lat[r * nx + a]!)]);
    right.push([r3(g.lon[r * nx + b]!), r3(g.lat[r * nx + b]!)]);
  }
  flush();
  return out;
}

const km1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const dir = (v: number, pos: string, neg: string) => `${km1(Math.abs(v))} km ${v >= 0 ? pos : neg}`;

function placementOf(check: CoastCheck | null, why: string | null): ApiReceiverPlacement {
  if (!check)
    return { method: 'none', words: why ?? 'Not placed.', offsetKm: null, halvesKm: [], correlation: null, unsettled: null };
  const offset = check.whole ? { north: check.whole.northKm, east: check.whole.eastKm } : null;
  const halvesKm = check.halves.map((h) => ({ north: h.northKm, east: h.eastKm }));
  const correlation = check.whole && check.unshifted !== null ? { unshifted: check.unshifted, best: check.whole.correlation } : null;
  if (check.settled && offset) {
    const apart = halvesKm.length === 2 ? Math.hypot(halvesKm[0]!.north - halvesKm[1]!.north, halvesKm[0]!.east - halvesKm[1]!.east) : 0;
    return {
      method: 'checked',
      words: `As SatDump’s settings placed it, its coastlines sat ${dir(offset.north, 'north', 'south')} and ${dir(offset.east, 'east', 'west')} of the map’s, so the picture is moved back by that. The two halves of the pass agreed within ${km1(apart)} km: expect places to be right within a few km, and less sure towards the edges of the swath.`,
      offsetKm: offset,
      halvesKm,
      correlation,
      unsettled: null,
    };
  }
  return {
    method: 'stored',
    words: `Placed by SatDump’s settings alone: the coastline check did not settle, so places may be several km off (7 and 9 km on the two passes tested). ${check.reason ?? ''}`.trim(),
    offsetKm: offset,
    halvesKm,
    correlation,
    unsettled: check.reason,
  };
}

/** The first image product of a pass that can be read, with its folder. */
function productOf(e: Entry): { pr: SatDumpImageProduct; dir: string; name: string } | { problem: string } {
  if (!e.dataset) return { problem: e.problem ?? 'dataset.json could not be read.' };
  const tried: string[] = [];
  for (const name of e.dataset.products) {
    if (!safeName(name)) continue;
    const dir = join(e.dir, name);
    // The product's folder itself must not be a link either.
    try {
      if (!lstatSync(dir).isDirectory()) throw new Error();
    } catch {
      tried.push(`${name}: not a folder`);
      continue;
    }
    const bytes = readSmall(join(dir, 'product.cbor'), MAX_SMALL_BYTES);
    if (!bytes) {
      tried.push(`${name}: no product.cbor`);
      continue;
    }
    try {
      return { pr: parseImageProduct(bytes), dir, name };
    } catch (err) {
      tried.push(`${name}: ${(err as Error).message}`);
    }
  }
  return { problem: tried.length ? `No picture could be read (${tried.join('; ')}).` : 'SatDump listed no product folder.' };
}

/** SatDump's correction to the stamped times, and where a block's first and last lines fall from its stamped time, seconds. */
function spread(pr: SatDumpImageProduct): { offset: number; first: number; last: number; lineS: number } {
  const p = pr.projection;
  const half = p?.interpolate ? Math.trunc(p.interpolate.lines / 2) : 0;
  const lineS = p?.interpolate?.scanTimeS ?? 0;
  return { offset: p?.timestampOffsetS ?? 0, first: -half * lineS, last: (half - 1) * lineS, lineS };
}

/** Times of the kept blocks, filtered the way SatDump filters them for placing (NaN where dropped). */
function keptTimes(pr: SatDumpImageProduct, times: number[]): number[] {
  const f = pr.projection?.timeFilter;
  return f ? filterTimes(times, f) : times;
}

function summaryOf(e: Entry): { summary: ApiReceiverPassSummary; product: ReturnType<typeof productOf> } {
  const code = e.dataset?.satellite ?? '';
  const product = productOf(e);
  const base: ApiReceiverPassSummary = {
    id: e.id,
    origin: e.origin,
    folder: e.folder,
    satelliteCode: code,
    satellite: satelliteName(code),
    instrument: '',
    start: null,
    end: null,
    channels: [],
    placeable: false,
    problem: null,
  };
  if ('problem' in product) return { summary: { ...base, problem: product.problem }, product };
  const { pr } = product;
  const times = pr.channels[0]?.times ?? [];
  const valid = keptTimes(pr, times).filter((t) => t > 0);
  const { offset, first, last } = spread(pr);
  const iso = (t: number) => new Date(t * 1000).toISOString();
  return {
    summary: {
      ...base,
      instrument: pr.instrument.toUpperCase().replace('_', '-'),
      start: valid.length ? iso(Math.min(...valid) + offset + first) : null,
      end: valid.length ? iso(Math.max(...valid) + offset + last) : null,
      channels: pr.channels.map((c) => c.name),
      placeable: !!pr.projection,
      problem: null,
    },
    product,
  };
}

function build(e: Entry): Built {
  const { summary, product } = summaryOf(e);
  if ('problem' in product) throw new ReceiverError(422, product.problem);
  const { pr, dir: productDir } = product;
  // Decode every channel that can be read.
  const decoded: { ch: SatDumpImageProduct['channels'][number]; px: Uint16Array; width: number; height: number }[] = [];
  const unread: string[] = [];
  for (const ch of pr.channels) {
    const bytes = readSmall(join(productDir, ch.file), MAX_IMAGE_BYTES);
    if (!bytes) {
      unread.push(`channel ${ch.name}: ${ch.file} missing`);
      continue;
    }
    try {
      const png = decodePng(bytes, { sixteen: true });
      if (png.channels !== 1) throw new Error('not a grey image');
      if (png.width > 8192 || png.height > 65_536) throw new Error('too large');
      decoded.push({ ch, px: png.depth === 16 ? samples16(png) : Uint16Array.from(png.pixels), width: png.width, height: png.height });
    } catch (err) {
      unread.push(`channel ${ch.name}: ${(err as Error).message}`);
    }
  }
  const width = decoded[0]?.width ?? 0;
  const usable = decoded.filter((d) => d.width === width);
  if (!usable.length) throw new ReceiverError(422, `No channel picture could be read${unread.length ? ` (${unread.join('; ')})` : ''}.`);
  const lpb = usable[0]!.ch.linesPerTime;
  const anyTimes = usable.some((d) => d.ch.times.length);

  // Blocks kept: those with a time on every channel (aligned by time where SatDump says to), or all blocks when there are no times.
  let blockTimes: number[];
  let blocks: number[][];
  let totalBlocks: number;
  if (anyTimes) {
    const a = pr.needsCorrelation && usable.length > 1 ? alignChannels(usable.map((d) => d.ch)) : { times: usable[0]!.ch.times, blocks: usable[0]!.ch.times.map((_, i) => usable.map(() => i)) };
    const keep = a.times.flatMap((t, i) => (t > 0 ? [i] : []));
    blockTimes = keep.map((i) => a.times[i]!);
    blocks = keep.map((i) => a.blocks[i]!);
    totalBlocks = Math.max(...usable.map((d) => d.ch.times.length));
  } else {
    const n = Math.min(...usable.map((d) => Math.floor(d.height / lpb)));
    blockTimes = [];
    blocks = Array.from({ length: n }, (_, i) => usable.map(() => i));
    totalBlocks = n;
  }
  const lines = blocks.length * lpb;
  const channels: Channel[] = usable.map((d, c) => {
    const data = new Uint16Array(width * lines);
    blocks.forEach((b, k) => {
      const from = b[c]! * lpb * width;
      const to = Math.min(d.px.length, from + lpb * width);
      if (from < d.px.length) data.set(d.px.subarray(from, to), k * lpb * width);
    });
    const [lo, hi] = stretchOf(data);
    return { name: d.ch.name, data, lo, hi };
  });

  // Gaps: runs of blocks missing between kept ones.
  let gaps = 0;
  for (let k = 1; k < blockTimes.length; k++) if (blockTimes[k]! - blockTimes[k - 1]! > 3 * (pr.projection?.timeFilter?.scanTimeS ?? 1.6)) gaps++;

  // Placing.
  const orbit = productOrbit(pr);
  const p = pr.projection;
  let check: CoastCheck | null = null;
  let grid: PlacedGrid | null = null;
  let why: string | null = pr.unplaced;
  if (p && orbit && blockTimes.length) {
    if (p.imageWidth !== width) why = `The pictures are ${width} pixels across, but SatDump’s settings are for ${p.imageWidth}.`;
    else {
      const placer = linePlacer(orbit, blockTimes, p);
      grid = placeGrid(placer, width, lpb, 8);
      if (!grid.lat.some(Number.isFinite)) {
        grid = null;
        why = 'No line could be placed: the stored orbital elements do not reach the pass’s times.';
      }
    }
  } else if (p && !orbit) why = 'The stored orbital elements could not be read.';
  else if (p && !blockTimes.length) why = 'No block of lines carries a time.';

  // The coastline check needs land brighter than water: a daylight channel of MSU-MR (near-infrared best). At night, in the thermal channels, the contrast can turn round.
  const daylight = pr.instrument === 'msu_mr' ? (channels.find((c) => c.name === '2') ?? channels.find((c) => c.name === '1') ?? channels.find((c) => c.name === '3') ?? null) : null;
  if (grid && !daylight)
    check = {
      settled: false,
      reason: pr.instrument === 'msu_mr' ? 'The coastline check needs a daylight channel (1, 2 or 3), and this pass has none.' : `The coastline check is set up for Meteor-M’s MSU-MR only, not ${pr.instrument || 'this instrument'}.`,
      whole: null,
      halves: [],
      unshifted: null,
      reachKm: 0,
    };
  if (grid && daylight) {
    // Over the middle 70% of the swath, where pixels are smallest.
    const nir = daylight;
    const fromX = width * 0.15;
    const toX = width * 0.85;
    const og = localGrid(grid, CHECK_KM, fromX, toX);
    if (og) {
      const lk = warpLookup(grid, og, fromX, toX);
      const values = new Float32Array(og.width * og.height).fill(NaN);
      for (let i = 0; i < values.length; i++) {
        const x = lk.x[i]!;
        if (!Number.isFinite(x)) continue;
        const xi = Math.min(width - 1, Math.max(0, Math.round(x)));
        const yi = Math.min(lines - 1, Math.max(0, Math.round(lk.y[i]!)));
        values[i] = nir.data[yi * width + xi]!;
      }
      check = coastCheck(values, rasterLand(basemapRings(), og), og);
      if (check.settled && check.whole) grid = shiftGrid(grid, -check.whole.northKm, -check.whole.eastKm);
    }
  }
  const placed = placementOf(grid ? (check ?? { settled: false, reason: 'Too little of the pass could be gridded to check.', whole: null, halves: [], unshifted: null, reachKm: 0 }) : null, grid ? null : (why ?? 'Not placed.'));

  // The view: north-up cells.
  let view: Int32Array | null = null;
  let viewMeta: ApiReceiverPass['view'] = null;
  if (grid) {
    let cellKm = VIEW_KM;
    let o = localGrid(grid, cellKm);
    while (o && Math.max(o.width, o.height) > MAX_SIDE) {
      cellKm *= 1.25;
      o = localGrid(grid, cellKm);
    }
    if (o) {
      const lk = warpLookup(grid, o);
      view = new Int32Array(o.width * o.height).fill(-1);
      for (let i = 0; i < view.length; i++) {
        const x = lk.x[i]!;
        if (!Number.isFinite(x)) continue;
        const xi = Math.min(width - 1, Math.max(0, Math.round(x)));
        const yi = Math.min(lines - 1, Math.max(0, Math.round(lk.y[i]!)));
        view[i] = yi * width + xi;
      }
      const lw = Math.ceil(o.width / LINE_STEP);
      const lh = Math.ceil(o.height / LINE_STEP);
      const lineGrid = new Uint16Array(lw * lh).fill(65_535);
      for (let y = 0; y < lh; y++)
        for (let x = 0; x < lw; x++) {
          const v = lk.y[y * LINE_STEP * o.width + x * LINE_STEP];
          if (v !== undefined && Number.isFinite(v)) lineGrid[y * lw + x] = Math.min(65_534, Math.max(0, Math.round(v)));
        }
      viewMeta = {
        width: o.width,
        height: o.height,
        cellKm,
        lonMin: o.lonMin,
        latMax: o.latMax,
        res: o.res,
        kx: o.kx,
        lines: { step: LINE_STEP, width: lw, height: lh, data: Buffer.from(lineGrid.buffer, lineGrid.byteOffset, lineGrid.byteLength).toString('base64') },
        outlines: outlinesPath(o),
      };
    }
  }

  const start = summary.start ? Date.parse(summary.start) / 1000 : null;
  const { offset, first, lineS } = spread(pr);
  const filtered = blockTimes.length && pr.projection?.timeFilter ? filterTimes(blockTimes, pr.projection.timeFilter) : blockTimes;
  const pass: ApiReceiverPass = {
    ...summary,
    channels: channels.map((c) => c.name),
    shows: showsOf(channels.map((c) => c.name)),
    view: viewMeta,
    raw: { width: Math.ceil(width / 2), height: Math.ceil(lines / 2), scale: 2 },
    timing: {
      blockS: filtered.map((t) => (t > 0 && start !== null ? Math.round((t + offset + first - start) * 1000) / 1000 : null)),
      linesPerBlock: lpb,
      lineS,
    },
    footprint: grid ? footprintOf(grid) : [],
    blocks: { timed: blocks.length, total: totalBlocks, gaps },
    elements:
      orbit && pr.tle && start !== null ? { epoch: new Date(orbit.epochMs).toISOString(), ageDays: Math.round(((start * 1000 - orbit.epochMs) / 86_400_000) * 10) / 10, norad: pr.tle.norad } : null,
    placed,
    credit: `${e.origin === 'sample' ? SAMPLE_CREDIT : OWN_CREDIT} ${BASEMAP_CREDIT}`,
    notes: [...RECEIVER_NOTES, ...(unread.length ? [`Not read: ${unread.join('; ')}.`] : [])],
  };
  return { pass, width, lines, channels, view, pictures: new Map() };
}

export class ReceiverError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Which channels make a picture, as red, green and blue (one name: grey). */
function recipe(key: string, names: string[]): string[] | null {
  if (key === '221' && names.includes('1') && names.includes('2')) return ['2', '2', '1'];
  if (key === '321' && ['1', '2', '3'].every((n) => names.includes(n))) return ['3', '2', '1'];
  const m = /^ch(\w+)$/.exec(key);
  return m && names.includes(m[1]!) ? [m[1]!] : null;
}

export class ReceiverService {
  private built = new Map<string, Built>();
  private scanned: { at: number; own: Entry[]; sample: Entry[]; state: ApiReceiver['folder'] } | null = null;

  constructor(
    private readonly dir: string | null,
    private readonly sampleDir = RECEIVER_SAMPLE_DIR,
    private readonly now = () => Date.now(),
  ) {}

  private scan() {
    if (this.scanned && this.now() - this.scanned.at < 15_000) return this.scanned;
    let state: ApiReceiver['folder'];
    let own: Entry[] = [];
    if (!this.dir) state = { state: 'unset', name: null, message: `No receiver folder is set, so the sample pass is shown. ${FOLDER_NOTE}` };
    else {
      const name = this.dir.split(/[\\/]/).filter(Boolean).pop() ?? this.dir;
      let root: string | null;
      try {
        root = realpathSync(this.dir);
        if (!lstatSync(root).isDirectory()) root = null;
      } catch {
        root = null;
      }
      if (!root) state = { state: 'missing', name, message: `The receiver folder “${name}” is not there, or is not a folder. ${FOLDER_NOTE}` };
      else {
        try {
          readdirSync(root);
          own = findPasses(root, 'own');
          state = { state: 'ok', name, message: own.length ? `Read from “${name}”, two folders deep.` : `No SatDump pass found in “${name}”, two folders deep: the sample is shown until one is.` };
        } catch {
          state = { state: 'unreadable', name, message: `The receiver folder “${name}” cannot be read. ${FOLDER_NOTE}` };
        }
      }
    }
    const sample = findPasses(this.sampleDir, 'sample');
    this.scanned = { at: this.now(), own, sample, state };
    return this.scanned;
  }

  list(): ApiReceiver {
    const s = this.scan();
    const own = s.own.map((e) => summaryOf(e).summary).sort((a, b) => (b.start ?? '').localeCompare(a.start ?? '') || a.folder.localeCompare(b.folder));
    const passes = [...own.slice(0, MAX_PASSES), ...(own.length ? [] : s.sample.map((e) => summaryOf(e).summary))];
    return { folder: s.state, passes, more: Math.max(0, own.length - MAX_PASSES), notes: RECEIVER_NOTES };
  }

  private entry(id: string): Entry | null {
    const s = this.scan();
    return [...s.own, ...s.sample].find((e) => e.id === id) ?? null;
  }

  private get(id: string): Built {
    const hit = this.built.get(id);
    if (hit) {
      this.built.delete(id);
      this.built.set(id, hit);
      return hit;
    }
    const e = this.entry(id);
    if (!e) throw new ReceiverError(404, 'No such pass in the receiver folder or the sample.');
    const b = build(e);
    this.built.set(id, b);
    while (this.built.size > KEEP_BUILT) this.built.delete(this.built.keys().next().value!);
    return b;
  }

  pass(id: string): ApiReceiverPass {
    return this.get(id).pass;
  }

  /** A picture of the pass: placed (north-up cells) or as received (half size). PNG. */
  picture(id: string, kind: 'view' | 'raw', show: string): Uint8Array {
    const b = this.get(id);
    const key = `${kind}:${show}`;
    const hit = b.pictures.get(key);
    if (hit) return hit;
    const names = b.channels.map((c) => c.name);
    const r = recipe(show, names);
    if (!r) throw new ReceiverError(400, `This pass has no picture “${show}”.`);
    const chans = r.map((n) => b.channels.find((c) => c.name === n)!);
    const bands = chans.length === 1 ? 1 : 3;
    const out = bands + 1;
    let png: Uint8Array;
    if (kind === 'view') {
      const meta = b.pass.view;
      if (!b.view || !meta) throw new ReceiverError(404, 'This pass is not placed, so only the picture as received can be shown.');
      const px = new Uint8Array(meta.width * meta.height * out);
      for (let i = 0; i < b.view.length; i++) {
        const at = b.view[i]!;
        if (at < 0) continue;
        // A pixel missing on any channel of the picture is left out, rather than shown in a false colour.
        let seen = true;
        for (let k = 0; k < bands; k++) {
          const v = byte(chans[k]!.data[at]!, chans[k]!);
          px[i * out + k] = v;
          if (!v) seen = false;
        }
        px[i * out + bands] = seen ? 255 : 0;
      }
      png = encodePng(meta.width, meta.height, out, px, {}, 6);
    } else {
      const w = Math.ceil(b.width / 2);
      const h = Math.ceil(b.lines / 2);
      const px = new Uint8Array(w * h * out);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let seen = true;
          for (let k = 0; k < bands; k++) {
            const c = chans[k]!;
            let s = 0;
            let n = 0;
            for (let dy = 0; dy < 2; dy++)
              for (let dx = 0; dx < 2; dx++) {
                const yy = y * 2 + dy;
                const xx = x * 2 + dx;
                if (yy >= b.lines || xx >= b.width) continue;
                const v = c.data[yy * b.width + xx]!;
                if (v) {
                  s += v;
                  n++;
                }
              }
            const v = n ? byte(s / n, c) : 0;
            px[(y * w + x) * out + k] = v;
            if (!v) seen = false;
          }
          px[(y * w + x) * out + bands] = seen ? 255 : 0;
        }
      png = encodePng(w, h, out, px, {}, 6);
    }
    b.pictures.set(key, png);
    return png;
  }
}

export function receiverRoutes(app: FastifyInstance, deps: { service: ReceiverService }): void {
  const s = deps.service;
  const fail = (e: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (e instanceof ReceiverError) return reply.code(e.status).send({ error: e.status === 404 ? 'not-found' : 'unreadable', message: e.message });
    throw e;
  };
  app.get('/api/imagery/receiver', async (): Promise<ApiReceiver> => s.list());
  app.get<{ Querystring: { id?: string } }>('/api/imagery/receiver/pass', async (req, reply) => {
    try {
      return s.pass(String(req.query.id ?? ''));
    } catch (e) {
      return fail(e, reply);
    }
  });
  app.get<{ Querystring: { id?: string; kind?: string; show?: string } }>('/api/imagery/receiver/picture', async (req, reply) => {
    const kind = req.query.kind === 'raw' ? 'raw' : 'view';
    try {
      const png = s.picture(String(req.query.id ?? ''), kind, String(req.query.show ?? ''));
      return reply.type('image/png').header('cache-control', 'private, max-age=3600').send(Buffer.from(png));
    } catch (e) {
      return fail(e, reply);
    }
  });
}
