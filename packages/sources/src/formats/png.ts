/**
 * PNG, written and read without a library: any 8-bit non-palette image,
 * out (the stored infrared images, the Sentinel-2 views) and in, and on
 * request 16-bit images in (SatDump saves each Meteor channel as 16-bit grey).
 * Text chunks carry the metadata, so an image file is its own whole record.
 */
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const paeth = (a: number, b: number, c: number) => {
  const pa = Math.abs(b - c);
  const pb = Math.abs(a - c);
  const pc = Math.abs(a + b - 2 * c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/**
 * One 8-bit grey image, every row filtered by Paeth (the best of the five
 * filters on infrared discs, within 2%), with UTF-8 text chunks.
 */
export function encodeGreyPng(width: number, height: number, pixels: Uint8Array, text: Record<string, string> = {}): Uint8Array {
  return encodePng(width, height, 1, pixels, text);
}

const COLOUR_TYPE: Record<number, number> = { 1: 0, 2: 4, 3: 2, 4: 6 };

/**
 * One 8-bit image of 1 (grey), 2 (grey and alpha), 3 (RGB) or 4 (RGBA)
 * channels, interleaved, every row filtered by Paeth, with UTF-8 text
 * chunks. `level` is zlib's, 1 (fastest) to 9 (smallest).
 */
export function encodePng(width: number, height: number, channels: number, pixels: Uint8Array, text: Record<string, string> = {}, level = 9): Uint8Array {
  const colour = COLOUR_TYPE[channels];
  if (colour === undefined) throw new Error(`png: ${channels} channels cannot be written`);
  const stride = width * channels;
  if (pixels.length !== stride * height) throw new Error(`png: ${pixels.length} bytes for ${width} by ${height} with ${channels} channels`);
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1);
    raw[o] = 4;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[row + x - channels]! : 0;
      const b = y ? pixels[row - stride + x]! : 0;
      const c = x >= channels && y ? pixels[row - stride + x - channels]! : 0;
      raw[o + 1 + x] = (pixels[row + x]! - paeth(a, b, c)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colour;
  const parts: Uint8Array[] = [SIGNATURE, chunk('IHDR', ihdr)];
  for (const [k, v] of Object.entries(text)) {
    // iTXt: keyword, null, no compression, method 0, empty language and translated keyword.
    parts.push(chunk('iTXt', Buffer.concat([Buffer.from(k, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(v, 'utf8')])));
  }
  parts.push(chunk('IDAT', deflateSync(raw, { level })), chunk('IEND', new Uint8Array(0)));
  return Buffer.concat(parts);
}

export interface Png {
  width: number;
  height: number;
  /** 1 grey, 2 grey and alpha, 3 RGB, 4 RGBA. */
  channels: number;
  /** Bits per sample: 8, or 16 when asked for. */
  depth: number;
  /** Samples as stored: one byte each, or two (most significant first) at 16 bits. */
  pixels: Uint8Array;
  text: Record<string, string>;
}

export interface PngReadOptions {
  /** Also read 16-bit images. Off by default: callers that expect a byte per sample keep failing loudly. */
  sixteen?: boolean;
}

/** Read the size and text chunks only, without inflating the pixels. */
export function readPngHeader(bytes: Uint8Array, opts: PngReadOptions = {}): Omit<Png, 'pixels'> {
  return read(bytes, false, opts);
}

export function decodePng(bytes: Uint8Array, opts: PngReadOptions = {}): Png {
  return read(bytes, true, opts) as Png;
}

/** A 16-bit image's samples as numbers. */
export function samples16(png: Png): Uint16Array {
  if (png.depth !== 16) throw new Error(`png: ${png.depth}-bit samples, not 16`);
  const out = new Uint16Array(png.pixels.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = (png.pixels[2 * i]! << 8) | png.pixels[2 * i + 1]!;
  return out;
}

function read(bytes: Uint8Array, withPixels: boolean, opts: PngReadOptions): Omit<Png, 'pixels'> & { pixels?: Uint8Array } {
  if (bytes.length < 8 || !SIGNATURE.every((b, i) => bytes[i] === b)) throw new Error('png: not a PNG file');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  let depth = 0;
  const idat: Uint8Array[] = [];
  const text: Record<string, string> = {};
  while (o + 12 <= bytes.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(...bytes.subarray(o + 4, o + 8));
    const data = bytes.subarray(o + 8, o + 8 + len);
    if (data.length !== len) throw new Error(`png: ${type} chunk cut off`);
    if (crc32(bytes.subarray(o + 4, o + 8 + len)) !== dv.getUint32(o + 8 + len)) throw new Error(`png: ${type} chunk fails its checksum`);
    if (type === 'IHDR') {
      width = dv.getUint32(o + 8);
      height = dv.getUint32(o + 12);
      depth = data[8]!;
      const colour = data[9];
      const interlace = data[12];
      channels = ({ 0: 1, 4: 2, 2: 3, 6: 4 } as Record<number, number>)[colour!] ?? 0;
      const depthRead = depth === 8 || (depth === 16 && opts.sixteen);
      if (!depthRead || !channels || interlace !== 0) throw new Error(`png: only ${opts.sixteen ? '8- and 16-bit' : '8-bit'}, non-palette, non-interlaced images are read (depth ${depth}, colour type ${colour})`);
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'iTXt' || type === 'tEXt') {
      const z = data.indexOf(0);
      const key = Buffer.from(data.subarray(0, z)).toString('latin1');
      if (type === 'tEXt') text[key] = Buffer.from(data.subarray(z + 1)).toString('latin1');
      else {
        if (data[z + 1] !== 0) throw new Error('png: compressed text chunks are not read');
        // Skip the language tag and translated keyword, each ended by a null.
        const lang = data.indexOf(0, z + 3);
        const trans = data.indexOf(0, lang + 1);
        text[key] = Buffer.from(data.subarray(trans + 1)).toString('utf8');
      }
    } else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (!width || !height) throw new Error('png: no header chunk');
  if (!withPixels) return { width, height, channels, depth, text };
  const raw = inflateSync(Buffer.concat(idat));
  // Filters work on bytes, a whole pixel back: two bytes a sample at 16 bits.
  const bpp = (channels * depth) / 8;
  const stride = width * bpp;
  if (raw.length !== (stride + 1) * height) throw new Error(`png: ${raw.length} bytes of image data, expected ${(stride + 1) * height}`);
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    if (f > 4) throw new Error(`png: unknown filter ${f} on row ${y}`);
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp]! : 0;
      const b = y ? px[row - stride + x]! : 0;
      const c = x >= bpp && y ? px[row - stride + x - bpp]! : 0;
      const v = raw[src + x]!;
      px[row + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
    }
  }
  return { width, height, channels, depth, text, pixels: px };
}
