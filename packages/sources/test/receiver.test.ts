/**
 * Your own receiver: SatDump's product description (CBOR), its 16-bit
 * channel pictures, line times and placing, and the coastline check, tested
 * on a real Meteor-M N2-3 pass (the bundled sample, its files unchanged).
 * Expected values were read from the same files with cbor2 and Pillow.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  alignChannels,
  coastCheck,
  decodeCbor,
  decodePng,
  filterTimes,
  linePlacer,
  lineTimes,
  localGrid,
  parseDataset,
  parseImageProduct,
  placeGrid,
  productOrbit,
  rasterLand,
  samples16,
  warpLookup,
  type LineProjection,
  type PlacedGrid,
} from '../src';
import { CborError } from '../src/formats/cbor';

const PASS = join(REPO_ROOT, 'assets/receiver-sample/2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz');
const file = (name: string) => new Uint8Array(readFileSync(join(PASS, name)));
/** Great-circle distance, km (haversine on a 6371 km sphere). */
function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)));

describe('CBOR', () => {
  it('reads the examples of RFC 8949, appendix A', () => {
    const cases: [string, unknown][] = [
      ['00', 0],
      ['17', 23],
      ['1818', 24],
      ['1903e8', 1000],
      ['1a000f4240', 1_000_000],
      ['1bffffffffffffffff', 18446744073709551615n],
      ['20', -1],
      ['3903e7', -1000],
      ['fb3ff199999999999a', 1.1],
      ['f93e00', 1.5],
      ['f97bff', 65504],
      ['fa47c35000', 100000],
      ['f90001', 5.960464477539063e-8],
      ['f9c400', -4],
      ['f97c00', Infinity],
      ['f4', false],
      ['f5', true],
      ['f6', null],
      ['f7', undefined],
      ['60', ''],
      ['6449455446', 'IETF'],
      ['62c3bc', 'ü'],
      ['83010203', [1, 2, 3]],
      ['a26161016162820203', { a: 1, b: [2, 3] }],
      ['a201020304', { 1: 2, 3: 4 }],
      ['9f018202039f0405ffff', [1, [2, 3], [4, 5]]],
      ['7f657374726561646d696e67ff', 'streaming'],
      ['c11a514b67b0', 1363896240],
    ];
    for (const [h, want] of cases) expect(decodeCbor(hex(h)), h).toEqual(want);
    expect(Number.isNaN(decodeCbor(hex('f97e00')))).toBe(true);
    expect(decodeCbor(hex('4401020304'))).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('refuses what is cut off, left over or malformed', () => {
    for (const h of ['1a000f', '8301', '6449', 'a161', '0000', 'ff', '1c', '9f01']) expect(() => decodeCbor(hex(h)), h).toThrow(CborError);
    expect(() => decodeCbor(hex('62c328'))).toThrow();
    // Nested too deep.
    expect(() => decodeCbor(hex('81'.repeat(80) + '00'))).toThrow(CborError);
  });
});

describe('16-bit PNG', () => {
  it('decodes SatDump’s channel pictures as Pillow does', () => {
    const png = decodePng(file('MSU-MR/MSU-MR-2.png'), { sixteen: true });
    expect([png.width, png.height, png.depth, png.channels]).toEqual([1568, 2008, 16, 1]);
    const v = samples16(png);
    expect([v[400 * 1568 + 784], v[403 * 1568 + 100], v[405 * 1568 + 1500], v[1100 * 1568 + 10]]).toEqual([20224, 23296, 46592, 0]);
    expect(Math.max(...v.filter((_, i) => i % 97 === 0))).toBeLessThanOrEqual(65280);
    expect(samples16(decodePng(file('MSU-MR/MSU-MR-1.png'), { sixteen: true }))[400 * 1568 + 784]).toBe(19968);
  });

  it('refuses 16-bit pictures unless asked', () => {
    expect(() => decodePng(file('MSU-MR/MSU-MR-2.png'))).toThrow(/8-bit/);
  });
});

describe('SatDump products', () => {
  const pr = parseImageProduct(file('MSU-MR/product.cbor'));

  it('reads dataset.json', () => {
    expect(parseDataset(file('dataset.json'))).toEqual({ satellite: 'METEOR-M2-3', timestamp: 1700107615.674699, products: ['MSU-MR'] });
    expect(() => parseDataset(new TextEncoder().encode('{}'))).toThrow();
  });

  it('reads the image product field by field', () => {
    expect(pr.layout).toBe('1');
    expect(pr.instrument).toBe('msu_mr');
    expect(pr.bitDepth).toBe(16);
    expect(pr.needsCorrelation).toBe(true);
    expect(pr.channels.map((c) => [c.name, c.file, c.times.length, c.times.filter((t) => t === -1).length, c.linesPerTime])).toEqual([
      ['1', 'MSU-MR-1.png', 254, 107, 8],
      ['2', 'MSU-MR-2.png', 251, 104, 8],
      ['3', 'MSU-MR-3.png', 253, 107, 8],
    ]);
    expect(pr.channels[0]!.times.find((t) => t !== -1)).toBe(1700107571.353607);
    expect(pr.tle).toEqual({
      name: 'METEOR-M2 3',
      line1: '1 57166U 23091A   23319.08740745  .00000033  00000+0  33630-4 0  9997',
      line2: '2 57166  98.7461  10.3406 0004647  45.5030 314.6527 14.23854761 20016',
      norad: 57166,
    });
    expect(pr.projection).toEqual({
      type: 'normal_single_line',
      imageWidth: 1568,
      scanAngleDeg: 110.1,
      timestampOffsetS: -0.8,
      invertScan: false,
      rotateYaw: false,
      rollOffsetDeg: -0.29,
      pitchOffsetDeg: 0,
      yawOffsetDeg: 0,
      yawOffsetAscDeg: 0,
      yawOffsetDesDeg: 0,
      interpolate: { lines: 8, scanTimeS: 0.2 },
      timeFilter: { scanTimeS: 1.6, maxDiffS: 10, margin: 1.5 },
    } satisfies LineProjection);
    expect(pr.unplaced).toBeNull();
  });

  it('refuses channel files that would leave the folder', () => {
    const bytes = file('MSU-MR/product.cbor');
    const text = Buffer.from(bytes).toString('latin1').replace('MSU-MR-1.png', '../MSU-1.png');
    expect(() => parseImageProduct(new Uint8Array(Buffer.from(text, 'latin1')))).toThrow(/usable file/);
  });

  it('filters times as SatDump does: the first always, and the first after each long gap', () => {
    const times = pr.channels[0]!.times;
    const kept = filterTimes(times, pr.projection!.timeFilter!);
    const before = times.filter((t) => t !== -1).length;
    const after = kept.filter((t) => t !== -1).length;
    // Dropped: the first time, and the first after each gap longer than 10 s.
    let gaps = 0;
    let last = -1;
    for (const t of times) {
      if (t === -1) continue;
      if (last !== -1 && t - last > 10) gaps++;
      last = t;
    }
    expect(before - after).toBe(1 + gaps);
    expect(kept.findIndex((t) => t !== -1)).toBeGreaterThan(times.findIndex((t) => t !== -1));
  });

  it('spreads each block’s time over its eight lines, 0.2 s apart, from 0.8 s before', () => {
    const lt = lineTimes([100, -1, 101.6], { ...pr.projection!, timeFilter: null });
    expect(lt.length).toBe(24);
    expect(lt[0]).toBeCloseTo(99.2, 9);
    expect(lt[7]).toBeCloseTo(100.6, 9);
    expect(Number.isNaN(lt[8]!)).toBe(true);
    expect(lt[16]).toBeCloseTo(100.8, 9);
  });

  it('aligns channels by time, never by a missing time', () => {
    const a = alignChannels(pr.channels);
    const kept = a.times.filter((t) => t > 0);
    expect(kept.length).toBe(141);
    for (const [i, t] of a.times.entries()) if (t > 0) pr.channels.forEach((ch, c) => expect(ch.times[a.blocks[i]![c]!]).toBe(t));
  });

  it('places the middle of the scan under the satellite and the edges about 1,400 km out', () => {
    const orbit = productOrbit(pr)!;
    const a = alignChannels(pr.channels);
    const times = a.times.filter((t) => t > 0);
    const placer = linePlacer(orbit, times, pr.projection!);
    const y = 400;
    const sub = placer.subPoint(y)!;
    const mid = placer.place(783.5, y) ?? placer.place(784, y)!;
    const left = placer.place(0, y)!;
    const right = placer.place(1567, y)!;
    // The roll offset (−0.35° in all) puts the middle pixel about 5 km from the sub-point.
    expect(distanceKm(sub.latDeg, sub.lonDeg, mid.latDeg, mid.lonDeg)).toBeLessThan(10);
    for (const edge of [left, right]) {
      const d = distanceKm(sub.latDeg, sub.lonDeg, edge.latDeg, edge.lonDeg);
      expect(d).toBeGreaterThan(1300);
      expect(d).toBeLessThan(1500);
    }
    // A descending morning pass over India: the swath runs across, west to east.
    expect(sub.latDeg).toBeGreaterThan(5);
    expect(sub.latDeg).toBeLessThan(35);
    expect(sub.lonDeg).toBeGreaterThan(65);
    expect(sub.lonDeg).toBeLessThan(95);
    expect(placer.subPoint(y + 80)!.latDeg).toBeLessThan(sub.latDeg);
    expect(placer.place(-1, y)).toBeNull();
    expect(placer.place(0, 0)).toBeNull();
  });
});

/** Rings of the bundled basemap's land. */
function landRings(): [number, number][][] {
  const fc = JSON.parse(readFileSync(join(REPO_ROOT, 'assets/basemap/countries-50m.geojson'), 'utf8')) as {
    features: { geometry: { type: 'Polygon'; coordinates: [number, number][][] } | { type: 'MultiPolygon'; coordinates: [number, number][][][] } | null }[];
  };
  return fc.features.flatMap((f) => (!f.geometry ? [] : f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat()));
}

describe('placing the picture and checking it against the coastlines', () => {
  const pr = parseImageProduct(file('MSU-MR/product.cbor'));
  const orbit = productOrbit(pr)!;
  const a = alignChannels(pr.channels);
  const keep = a.times.flatMap((t, i) => (t > 0 ? [i] : []));
  const times = keep.map((i) => a.times[i]!);
  const placer = linePlacer(orbit, times, pr.projection!);
  const grid = placeGrid(placer, 1568, 8, 8);
  // Near-infrared, aligned to the kept blocks.
  const nirRaw = samples16(decodePng(file('MSU-MR/MSU-MR-2.png'), { sixteen: true }));
  const nir = new Uint16Array(1568 * keep.length * 8);
  keep.forEach((i, k) => nir.set(nirRaw.subarray(a.blocks[i]![1]! * 8 * 1568, (a.blocks[i]![1]! + 1) * 8 * 1568), k * 8 * 1568));
  const rings = landRings();

  const check = (g: PlacedGrid) => {
    const o = localGrid(g, 1.1, 1568 * 0.15, 1568 * 0.85)!;
    const lk = warpLookup(g, o, 1568 * 0.15, 1568 * 0.85);
    const values = new Float32Array(o.width * o.height).fill(NaN);
    for (let i = 0; i < values.length; i++) {
      if (!Number.isFinite(lk.x[i]!)) continue;
      const x = Math.min(1567, Math.max(0, Math.round(lk.x[i]!)));
      const y = Math.min(keep.length * 8 - 1, Math.max(0, Math.round(lk.y[i]!)));
      values[i] = nir[y * 1568 + x]!;
    }
    return coastCheck(values, rasterLand(rings, o), o);
  };

  it('places the grid’s points as each pixel is placed, and the warp’s cells within 2.5 km of theirs', () => {
    let worst = 0;
    for (const r of [10, 101, 201]) {
      const y = grid.ys[r]!;
      for (const c of [0, 20, 98, 150, grid.xs.length - 1]) {
        const g = placer.place(grid.xs[c]!, y)!;
        worst = Math.max(worst, distanceKm(g.latDeg, g.lonDeg, grid.lat[r * grid.xs.length + c]!, grid.lon[r * grid.xs.length + c]!));
      }
    }
    expect(worst).toBeLessThan(0.001);
    // Between grid points, the warp interpolates: compare with placing the pixel itself.
    const o = localGrid(grid, 1.5)!;
    const lk = warpLookup(grid, o);
    let n = 0;
    let far = 0;
    for (let i = 0; i < lk.x.length; i += 997) {
      if (!Number.isFinite(lk.x[i]!)) continue;
      const cx = (i % o.width) + 0.5;
      const cy = Math.floor(i / o.width) + 0.5;
      const at = placer.place(lk.x[i]!, Math.round(lk.y[i]!));
      if (!at) continue;
      const lon = o.lonMin + (cx * o.res) / o.kx;
      const lat = o.latMax - cy * o.res;
      // A cell's centre against the whole pixel and line seen there: up to half of each, plus the warp's own error.
      far = Math.max(far, distanceKm(lat, lon, at.latDeg, at.lonDeg));
      n++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(far).toBeLessThan(2.5);
  });

  it('finds the coasts 7 km north and 2 km east of the map’s, both halves agreeing', () => {
    const c = check(grid);
    expect(c.settled, c.reason ?? '').toBe(true);
    expect(c.whole!.northKm).toBeGreaterThan(6);
    expect(c.whole!.northKm).toBeLessThan(8);
    expect(c.whole!.eastKm).toBeGreaterThan(1);
    expect(c.whole!.eastKm).toBeLessThan(3);
    expect(c.whole!.correlation).toBeGreaterThan(c.unshifted!);
    expect(c.halves.length).toBe(2);
  });

  it('measures a known move: the same pass moved 10 km south and 5 km west reads that much less, within a cell', async () => {
    const { shiftGrid } = await import('../src');
    const c = check(shiftGrid(grid, -10, -5));
    const before = check(grid).whole!;
    expect(c.settled, c.reason ?? '').toBe(true);
    // Within a cell (1.1 km): the grid over the moved pass is laid out afresh.
    expect(Math.abs(c.whole!.northKm - (before.northKm - 10))).toBeLessThan(1.1);
    expect(Math.abs(c.whole!.eastKm - (before.eastKm - 5))).toBeLessThan(1.1);
  });

  it('does not settle on a picture of open sea', () => {
    const sea = new Float32Array(400 * 400).fill(5000);
    const o = { lon0: 70, lonMin: 65, latMax: 0, res: 1.1 / 111.195, kx: 1, width: 400, height: 400 };
    const c = coastCheck(sea, rasterLand(rings, o), o);
    expect(c.settled).toBe(false);
    expect(c.reason).toMatch(/Too little coast/);
  });
});
