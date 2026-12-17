/**
 * Cloud-optimised GeoTIFF, read in parts: the header first, then only the
 * blocks a window needs, each by its own byte range. Enough of TIFF for
 * the Sentinel-2 archive's files and files like them: classic or BigTIFF,
 * either byte order, tiled, 8-bit samples interleaved, uncompressed or
 * Deflate, with or without horizontal differencing.
 *
 * Tested against tifffile reading the same bytes.
 */
import { inflateSync } from 'node:zlib';

export interface TiffImage {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  samples: number;
  bitsPerSample: number[];
  /** 1 none, 8 or 32946 Deflate. */
  compression: number;
  /** 1 none, 2 horizontal differencing. */
  predictor: number;
  /** 1 interleaved. */
  planar: number;
  offsets: number[];
  counts: number[];
  /** Ground size of a pixel, in the file's units, for this image: the full image's scaled by its size. */
  pixelScale: [number, number] | null;
}

export interface TiffGeo {
  /** The projected CRS's EPSG code, from the GeoKey directory. */
  epsg: number | null;
  /** The map position of the full image's top-left corner. */
  originX: number;
  originY: number;
  pixelX: number;
  pixelY: number;
}

export interface TiffHeader {
  littleEndian: boolean;
  bigTiff: boolean;
  /** The full image first, then its overviews, largest first. */
  images: TiffImage[];
  geo: TiffGeo | null;
}

/** The header needs more bytes than were given: read at least this many from the start. */
export class TiffNeedsMore extends Error {
  constructor(readonly bytes: number) {
    super(`tiff: the header needs the first ${bytes} bytes`);
    this.name = 'TiffNeedsMore';
  }
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

const TAG = {
  width: 256,
  height: 257,
  bitsPerSample: 258,
  compression: 259,
  samples: 277,
  planar: 284,
  predictor: 317,
  tileWidth: 322,
  tileHeight: 323,
  tileOffsets: 324,
  tileCounts: 325,
  sampleFormat: 339,
  pixelScale: 33550,
  tiePoint: 33922,
  geoKeys: 34735,
} as const;

/**
 * Read a TIFF's image directories from its first bytes. Throws TiffNeedsMore
 * when a directory or one of its arrays lies beyond them.
 */
export function parseTiffHeader(bytes: Uint8Array): TiffHeader {
  if (bytes.length < 16) throw new TiffNeedsMore(16);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = String.fromCharCode(bytes[0]!, bytes[1]!);
  if (order !== 'II' && order !== 'MM') throw new Error('tiff: not a TIFF file');
  const le = order === 'II';
  const magic = dv.getUint16(2, le);
  if (magic !== 42 && magic !== 43) throw new Error(`tiff: unknown version ${magic}`);
  const big = magic === 43;
  const need = (end: number) => {
    if (end > bytes.length) throw new TiffNeedsMore(Math.max(end, bytes.length * 2));
  };
  const u64 = (o: number) => {
    need(o + 8);
    const v = dv.getBigUint64(o, le);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('tiff: offset too large');
    return Number(v);
  };
  const values = (type: number, count: number, at: number): number[] => {
    const out: number[] = [];
    const size = TYPE_SIZE[type] ?? 1;
    need(at + size * count);
    for (let i = 0; i < count; i++) {
      const o = at + i * size;
      out.push(
        type === 3 || type === 8 ? (type === 3 ? dv.getUint16(o, le) : dv.getInt16(o, le))
        : type === 4 || type === 9 ? (type === 4 ? dv.getUint32(o, le) : dv.getInt32(o, le))
        : type === 16 || type === 17 || type === 18 ? u64(o)
        : type === 12 ? dv.getFloat64(o, le)
        : type === 11 ? dv.getFloat32(o, le)
        : bytes[o]!,
      );
    }
    return out;
  };

  let next = big ? u64(8) : dv.getUint32(4, le);
  const dirs: Map<number, number[]>[] = [];
  const seen = new Set<number>();
  while (next && !seen.has(next)) {
    seen.add(next);
    need(next + (big ? 8 : 2));
    const n = big ? u64(next) : dv.getUint16(next, le);
    const entry = big ? 20 : 12;
    const start = next + (big ? 8 : 2);
    need(start + n * entry + (big ? 8 : 4));
    const tags = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const e = start + i * entry;
      const tag = dv.getUint16(e, le);
      const type = dv.getUint16(e + 2, le);
      const count = big ? u64(e + 4) : dv.getUint32(e + 4, le);
      const size = (TYPE_SIZE[type] ?? 1) * count;
      const inline = size <= (big ? 8 : 4);
      const at = inline ? e + (big ? 12 : 8) : big ? u64(e + 12) : dv.getUint32(e + 8, le);
      if (type === 2) continue; // text tags are not needed
      tags.set(tag, values(type, count, at));
    }
    dirs.push(tags);
    const after = start + n * entry;
    next = big ? u64(after) : dv.getUint32(after, le);
  }
  if (!dirs.length) throw new Error('tiff: no image directory');

  const first = dirs[0]!;
  const one = (t: Map<number, number[]>, tag: number, dflt?: number): number => {
    const v = t.get(tag)?.[0] ?? dflt;
    if (v === undefined) throw new Error(`tiff: tag ${tag} missing`);
    return v;
  };
  let geo: TiffGeo | null = null;
  const scale = first.get(TAG.pixelScale);
  const tie = first.get(TAG.tiePoint);
  if (scale && tie && tie.length >= 6) {
    let epsg: number | null = null;
    let pointLike = false;
    const keys = first.get(TAG.geoKeys);
    if (keys && keys.length >= 4) {
      for (let i = 0; i < keys[3]!; i++) {
        const [id, loc, , value] = keys.slice(4 + i * 4, 8 + i * 4);
        // ProjectedCSTypeGeoKey, held inline.
        if (id === 3072 && loc === 0) epsg = value ?? null;
        // GTRasterTypeGeoKey: 2 means the tie point is a pixel's centre, not its corner.
        if (id === 1025 && loc === 0) pointLike = value === 2;
      }
    }
    // The tie point maps raster (i, j) to map (x, y); the top-left corner is x − i·sx, y + j·sy.
    const half = pointLike ? 0.5 : 0;
    geo = { epsg, originX: tie[3]! - (tie[0]! + half) * scale[0]!, originY: tie[4]! + (tie[1]! + half) * scale[1]!, pixelX: scale[0]!, pixelY: scale[1]! };
  }
  const fullWidth = one(first, TAG.width);
  const images = dirs.map((t): TiffImage => {
    const width = one(t, TAG.width);
    const samples = one(t, TAG.samples, 1);
    const fmt = t.get(TAG.sampleFormat)?.[0] ?? 1;
    if (fmt !== 1) throw new Error(`tiff: sample format ${fmt} is not read (unsigned integers only)`);
    if (!t.has(TAG.tileOffsets)) throw new Error('tiff: not tiled');
    return {
      width,
      height: one(t, TAG.height),
      tileWidth: one(t, TAG.tileWidth),
      tileHeight: one(t, TAG.tileHeight),
      samples,
      bitsPerSample: t.get(TAG.bitsPerSample) ?? [1],
      compression: one(t, TAG.compression, 1),
      predictor: one(t, TAG.predictor, 1),
      planar: one(t, TAG.planar, 1),
      offsets: t.get(TAG.tileOffsets)!,
      counts: t.get(TAG.tileCounts) ?? [],
      pixelScale: geo ? [(geo.pixelX * fullWidth) / width, (geo.pixelY * fullWidth) / width] : null,
    };
  });
  return { littleEndian: le, bigTiff: big, images, geo };
}

/** Blocks across one row of an image. */
export const tilesAcross = (img: TiffImage) => Math.ceil(img.width / img.tileWidth);

/** Decode one block to its samples, interleaved, tileWidth × tileHeight × samples bytes. */
export function decodeTile(img: TiffImage, raw: Uint8Array): Uint8Array {
  if (img.bitsPerSample.some((b) => b !== 8)) throw new Error(`tiff: ${img.bitsPerSample.join(',')}-bit samples are not read (8-bit only)`);
  if (img.planar !== 1 && img.samples > 1) throw new Error('tiff: separate planes are not read');
  const size = img.tileWidth * img.tileHeight * img.samples;
  let out: Uint8Array;
  if (img.compression === 1) out = raw;
  else if (img.compression === 8 || img.compression === 32946) out = inflateSync(raw);
  else throw new Error(`tiff: compression ${img.compression} is not read`);
  if (out.length < size) throw new Error(`tiff: block holds ${out.length} bytes, expected ${size}`);
  out = new Uint8Array(out.buffer, out.byteOffset, size).slice();
  if (img.predictor === 2) {
    const s = img.samples;
    const row = img.tileWidth * s;
    for (let y = 0; y < img.tileHeight; y++) {
      const o = y * row;
      for (let x = s; x < row; x++) out[o + x] = (out[o + x]! + out[o + x - s]!) & 255;
    }
  } else if (img.predictor !== 1) throw new Error(`tiff: predictor ${img.predictor} is not read`);
  return out;
}

/** A window of an image in its own pixels; it may reach past the image's edges. */
export interface Window {
  col: number;
  row: number;
  width: number;
  height: number;
}

/** The blocks a window touches, by index (row-major). */
export function tilesForWindow(img: TiffImage, w: Window): number[] {
  const across = tilesAcross(img);
  const down = Math.ceil(img.height / img.tileHeight);
  const out: number[] = [];
  const r0 = Math.max(0, Math.floor(w.row / img.tileHeight));
  const r1 = Math.min(down - 1, Math.floor((w.row + w.height - 1) / img.tileHeight));
  const c0 = Math.max(0, Math.floor(w.col / img.tileWidth));
  const c1 = Math.min(across - 1, Math.floor((w.col + w.width - 1) / img.tileWidth));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(r * across + c);
  return out;
}

/**
 * Byte ranges to read for some blocks: neighbours in the file joined when
 * the gap between them is under `gap` bytes, so a window is read in few
 * requests. Empty blocks (no bytes) need no read.
 */
export function rangesFor(img: TiffImage, tiles: number[], gap = 65_536): { start: number; end: number; tiles: number[] }[] {
  const parts = tiles
    .filter((t) => (img.counts[t] ?? 0) > 0)
    .map((t) => ({ t, start: img.offsets[t]!, end: img.offsets[t]! + img.counts[t]! }))
    .sort((a, b) => a.start - b.start);
  const out: { start: number; end: number; tiles: number[] }[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && p.start - last.end < gap) {
      last.end = Math.max(last.end, p.end);
      last.tiles.push(p.t);
    } else out.push({ start: p.start, end: p.end, tiles: [p.t] });
  }
  return out;
}

/**
 * Put a window together from decoded blocks. Pixels outside the image, or
 * in a block that is empty or missing, are 0 in every sample.
 */
export function assembleWindow(img: TiffImage, w: Window, blocks: Map<number, Uint8Array>): Uint8Array {
  const s = img.samples;
  const out = new Uint8Array(w.width * w.height * s);
  const across = tilesAcross(img);
  for (const t of tilesForWindow(img, w)) {
    const block = blocks.get(t);
    if (!block) continue;
    const ty = Math.floor(t / across) * img.tileHeight;
    const tx = (t % across) * img.tileWidth;
    const y0 = Math.max(w.row, ty);
    const y1 = Math.min(w.row + w.height, ty + img.tileHeight, img.height);
    const x0 = Math.max(w.col, tx);
    const x1 = Math.min(w.col + w.width, tx + img.tileWidth, img.width);
    for (let y = y0; y < y1; y++) {
      const src = ((y - ty) * img.tileWidth + (x0 - tx)) * s;
      const dst = ((y - w.row) * w.width + (x0 - w.col)) * s;
      out.set(block.subarray(src, src + (x1 - x0) * s), dst);
    }
  }
  return out;
}

/** A byte range read from a file: the bytes, and the file's whole length. */
export type ReadRange = (start: number, end: number) => Promise<{ bytes: Uint8Array; total: number | null }>;

/** Read a file's header, asking for more if its directories need it. */
export async function readTiffHeader(read: ReadRange, first = 65_536): Promise<{ header: TiffHeader; bytes: Uint8Array; total: number | null }> {
  let want = first;
  for (let i = 0; i < 4; i++) {
    const r = await read(0, want);
    try {
      return { header: parseTiffHeader(r.bytes), bytes: r.bytes, total: r.total };
    } catch (e) {
      if (!(e instanceof TiffNeedsMore) || r.bytes.length < want) throw e;
      want = Math.max(e.bytes, want * 2);
    }
  }
  throw new Error('tiff: the header is too large');
}

/**
 * Read a window of one image of a file: only the blocks it needs, joining
 * neighbours less than `gap` bytes apart into one request. Returns the
 * pixels and the ranges read.
 */
export async function readWindow(read: ReadRange, img: TiffImage, w: Window, gap = 65_536): Promise<{ pixels: Uint8Array; ranges: { start: number; end: number; bytes: Uint8Array }[] }> {
  const blocks = new Map<number, Uint8Array>();
  const ranges: { start: number; end: number; bytes: Uint8Array }[] = [];
  for (const r of rangesFor(img, tilesForWindow(img, w), gap)) {
    const { bytes } = await read(r.start, r.end);
    if (bytes.length !== r.end - r.start) throw new Error(`tiff: read ${bytes.length} bytes of ${r.end - r.start}`);
    ranges.push({ start: r.start, end: r.end, bytes });
    for (const t of r.tiles) blocks.set(t, decodeTile(img, bytes.subarray(img.offsets[t]! - r.start, img.offsets[t]! - r.start + img.counts[t]!)));
  }
  return { pixels: assembleWindow(img, w, blocks), ranges };
}
