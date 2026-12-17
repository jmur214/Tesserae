/**
 * A stored grey PNG's codes, read as numbers: the image is decoded with no
 * colour conversion, since each grey level is a code, not a colour.
 */
export interface Codes {
  width: number;
  height: number;
  codes: Uint8Array;
}

/** Decoded images by address. An image never changes under its address, so only memory limits the cache. */
const cache = new Map<string, Promise<Codes>>();
const KEEP = 14;

async function decode(url: string): Promise<Codes> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('This browser gave no canvas to read the image with.');
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const codes = new Uint8Array(bitmap.width * bitmap.height);
    for (let i = 0; i < codes.length; i++) codes[i] = rgba[i * 4]!;
    return { width: bitmap.width, height: bitmap.height, codes };
  } finally {
    bitmap.close();
  }
}

export function loadCodes(url: string): Promise<Codes> {
  let p = cache.get(url);
  if (p) {
    // Most recently used last.
    cache.delete(url);
    cache.set(url, p);
    return p;
  }
  p = decode(url);
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  while (cache.size > KEEP) cache.delete(cache.keys().next().value!);
  return p;
}

/** Packed colours as a PNG blob address for an <image> or <img>; the caller revokes it. */
export async function blobUrlOf(pixels: Uint32Array<ArrayBuffer>, width: number, height: number): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser gave no canvas to draw the image with.');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height), 0, 0);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('The image could not be drawn.');
  return URL.createObjectURL(blob);
}
