import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TiffNeedsMore, assembleWindow, decodeTile, parseTiffHeader, rangesFor, readTiffHeader, readWindow, tilesForWindow, type ReadRange } from '../src/formats/tiff';

const DIR = join(__dirname, 'fixtures/sentinel2');
const bin = (f: string) => new Uint8Array(readFileSync(join(DIR, f)));
interface RefTile {
  index: number;
  offset: number;
  bytes: number;
  sha256Decoded: string;
  samples: Record<string, number[]>;
  mean: number;
}
interface RefFile {
  total: number;
  level: number;
  width: number;
  height: number;
  tile: [number, number];
  samples: number;
  compression: number;
  predictor: number;
  levels: number;
  pixelScale: [number, number];
  tiePoint: number[];
  tiles: RefTile[];
}
const REF = JSON.parse(readFileSync(join(DIR, 'reference.json'), 'utf8')) as { source: string; files: Record<'tci' | 'scl', RefFile> };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** The captured bytes of a file, served by range as the archive would, refusing anything not captured. */
function served(stem: 'tci' | 'scl'): ReadRange {
  const ref = REF.files[stem];
  const head = bin(`${stem}-header.bin`);
  const blocks = ref.tiles.map((t) => ({ start: t.offset, bytes: bin(`${stem}-L${ref.level}-block-${t.index}.bin`) }));
  return async (start, end) => {
    if (end <= head.length) return { bytes: head.subarray(start, end), total: ref.total };
    const b = blocks.find((x) => start >= x.start && end <= x.start + x.bytes.length);
    if (!b) throw new Error(`not captured: ${start}-${end}`);
    return { bytes: b.bytes.subarray(start - b.start, end - b.start), total: ref.total };
  };
}

describe('TIFF headers of the Sentinel-2 archive, against tifffile', () => {
  for (const stem of ['tci', 'scl'] as const) {
    it(`reads ${stem.toUpperCase()}.tif’s directories, overviews and position`, () => {
      const ref = REF.files[stem];
      const h = parseTiffHeader(bin(`${stem}-header.bin`));
      expect(h.littleEndian).toBe(true);
      expect(h.bigTiff).toBe(false);
      expect(h.images).toHaveLength(ref.levels);
      const img = h.images[ref.level]!;
      expect([img.width, img.height, img.tileWidth, img.tileHeight, img.samples, img.compression, img.predictor]).toEqual([ref.width, ref.height, ...ref.tile, ref.samples, ref.compression, ref.predictor]);
      for (const t of ref.tiles) {
        expect(img.offsets[t.index]).toBe(t.offset);
        expect(img.counts[t.index]).toBe(t.bytes);
      }
      expect(h.geo).toEqual({ epsg: 32640, originX: ref.tiePoint[3], originY: ref.tiePoint[4], pixelX: ref.pixelScale[0], pixelY: ref.pixelScale[1] });
      // Each overview's pixel is the full image's scaled by its size: 10 m true colour is 20 m at the first overview.
      expect(img.pixelScale![0]).toBeCloseTo((ref.pixelScale[0] * ref.width * 2 ** ref.level) / ref.width, 9);
    });
  }

  it('asks for more when a directory lies beyond the bytes given', () => {
    expect(() => parseTiffHeader(bin('tci-header.bin').subarray(0, 1000))).toThrow(TiffNeedsMore);
  });

  it('refuses what it cannot read', () => {
    expect(() => parseTiffHeader(new Uint8Array(64))).toThrow(/not a TIFF/);
  });

  it('reads the header in as few requests as it needs', async () => {
    const asked: number[] = [];
    const read = served('tci');
    const r = await readTiffHeader(async (s, e) => {
      asked.push(e);
      return read(s, e);
    }, 1024);
    expect(r.header.images).toHaveLength(5);
    expect(asked[0]).toBe(1024);
    expect(asked.length).toBeGreaterThan(1);
  });
});

describe('TIFF blocks, against tifffile', () => {
  for (const stem of ['tci', 'scl'] as const) {
    it(`decodes ${stem.toUpperCase()}.tif’s blocks byte for byte (Deflate, then horizontal differencing)`, () => {
      const ref = REF.files[stem];
      const img = parseTiffHeader(bin(`${stem}-header.bin`)).images[ref.level]!;
      for (const t of ref.tiles) {
        const px = decodeTile(img, bin(`${stem}-L${ref.level}-block-${t.index}.bin`));
        expect(px.length).toBe(ref.tile[0] * ref.tile[1] * ref.samples);
        expect(sha(px)).toBe(t.sha256Decoded);
        for (const [yx, v] of Object.entries(t.samples)) {
          const [y, x] = yx.split(',').map(Number) as [number, number];
          const o = (y * ref.tile[0] + x) * ref.samples;
          expect([...px.subarray(o, o + ref.samples)]).toEqual(v);
        }
      }
    });
  }

  it('finds the blocks a window touches and reads them in one request where they are neighbours', () => {
    const img = parseTiffHeader(bin('scl-header.bin')).images[0]!;
    const w = { col: 300, row: 4800, width: 512, height: 512 };
    expect(tilesForWindow(img, w)).toEqual([99, 100, 110, 111]);
    const ranges = rangesFor(img, tilesForWindow(img, w));
    expect(ranges.flatMap((r) => r.tiles).sort((a, b) => a - b)).toEqual([99, 100, 110, 111]);
    expect(ranges.length).toBeLessThanOrEqual(2);
    // Off the image's top-left: nothing to read.
    expect(tilesForWindow(img, { col: -600, row: -600, width: 100, height: 100 })).toEqual([]);
  });

  it('puts a window together across four blocks, with nothing outside the image', async () => {
    const ref = REF.files.scl;
    const img = parseTiffHeader(bin('scl-header.bin')).images[0]!;
    const w = { col: 300, row: 4800, width: 512, height: 512 };
    // Only the captured blocks can be served, so no gaps between them are read.
    const { pixels, ranges } = await readWindow(served('scl'), img, w, 0);
    expect(ranges).toHaveLength(4);
    const t99 = ref.tiles.find((t) => t.index === 99)!;
    // Block 99 is row 9, column 0: rows 4608 to 5119, columns 0 to 511.
    const at = (y: number, x: number) => pixels[(y - w.row) * w.width + (x - w.col)];
    const blocks = new Map(ref.tiles.map((t) => [t.index, decodeTile(img, bin(`scl-L0-block-${t.index}.bin`))]));
    const whole = assembleWindow(img, w, blocks);
    expect(sha(whole)).toBe(sha(pixels));
    // Every reference sample that falls inside the window is where it should be.
    let checked = 0;
    for (const t of ref.tiles) {
      const ty = Math.floor(t.index / 11) * 512;
      const tx = (t.index % 11) * 512;
      for (const [yx, v] of Object.entries(t.samples)) {
        const [y, x] = yx.split(',').map(Number) as [number, number];
        if (ty + y < w.row || ty + y >= w.row + w.height || tx + x < w.col || tx + x >= w.col + w.width) continue;
        expect(at(ty + y, tx + x)).toBe(v[0]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(at(4608 + 511, 511)).toBe(t99.samples['511,511']![0]);
    const edge = assembleWindow(img, { col: 5400, row: 5400, width: 200, height: 200 }, new Map());
    expect(edge.every((v) => v === 0)).toBe(true);
  });
});
