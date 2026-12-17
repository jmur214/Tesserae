/**
 * Sentinel-2 at a place: naming, listings, tile information, what the
 * classification says over a view, and which passes are shown.
 *
 * The listing and tile information are the captured samples (tile 40RDR,
 * April 2025). The classification blocks are real bytes from the same
 * archive (packages/sources/test/fixtures/sentinel2, from
 * S2B_40RDR_20250427_0_L2A). The passes given to the chooser are written
 * here to test the rule; their numbers are made up and say so.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  S2_CLEAR_DATA,
  S2_CREDIT,
  BUNDLED_SAMPLES_DIR,
  chooseScenes,
  decodeTile,
  isClear,
  listingUrl,
  monthsBetween,
  onePerPass,
  parseListing,
  parseSceneName,
  parseTiffHeader,
  parseTileInfo,
  sawView,
  sceneCover,
  sceneFolder,
  tileFolder,
  viewPlace,
  type S2Cover,
} from '../src/index';

const sample = (name: string) => new Uint8Array(readFileSync(join(BUNDLED_SAMPLES_DIR, 'sentinel2-look', name)));
const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'sentinel2', name)));

describe('Sentinel-2 names and listings', () => {
  it('reads a scene folder’s name, and refuses what is not one', () => {
    expect(parseSceneName('S2B_40RDR_20250427_0_L2A')).toEqual({ id: 'S2B_40RDR_20250427_0_L2A', satellite: 'Sentinel-2B', tile: '40RDR', day: '2025-04-27', sequence: 0 });
    expect(parseSceneName('S2A_5QKB_20250401_1_L2A')).toMatchObject({ tile: '5QKB', sequence: 1 });
    expect(parseSceneName('S2B_40RDR_20250427_0_L1C')).toBeNull();
    expect(parseSceneName('S2B_40RIR_20250427_0_L2A')).toBeNull();
    expect(parseSceneName('../S2B_40RDR_20250427_0_L2A')).toBeNull();
  });

  it('writes folders as the archive does: zones and months unpadded', () => {
    expect(tileFolder('5QKB', 2025, 4)).toBe('sentinel-s2-l2a-cogs/5/Q/KB/2025/4/');
    expect(sceneFolder(parseSceneName('S2B_40RDR_20250427_0_L2A')!)).toBe('sentinel-s2-l2a-cogs/40/R/DR/2025/4/S2B_40RDR_20250427_0_L2A/');
    expect(listingUrl(tileFolder('40RDR'))).toBe('https://sentinel-cogs.s3.us-west-2.amazonaws.com/?list-type=2&delimiter=/&prefix=sentinel-s2-l2a-cogs/40/R/DR/');
    expect(() => tileFolder('40RIR')).toThrow();
  });

  it('reads the captured month listing: eight products in April 2025', () => {
    const l = parseListing(sample('scenes-40RDR-2025-04.xml'));
    expect(l.truncated).toBe(false);
    expect(l.folders).toHaveLength(8);
    expect(l.folders.map((f) => parseSceneName(f)?.tile)).toEqual(Array(8).fill('40RDR'));
    expect(l.folders).toContain('S2B_40RDR_20250427_0_L2A');
  });

  it('reads the captured tile information: time, coverage, product and processing baseline', () => {
    const t = parseTileInfo(sample('tileinfo.json'));
    expect(t.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(t.tileData).toBeGreaterThan(0);
    expect(t.tileData).toBeLessThanOrEqual(1);
    expect(t.product).toMatch(/^S2[A-D]_MSIL2A_/);
    expect(t.baseline).toMatch(/^\d{2}\.\d{2}$/);
    expect(() => parseTileInfo(new TextEncoder().encode('{"timestamp":"x"}'))).toThrow();
  });

  it('credits Copernicus as the licence asks, with the year', () => {
    expect(S2_CREDIT(2025)).toBe('Contains modified Copernicus Sentinel data 2025, processed by ESA; read from Element 84’s cloud-optimised archive on AWS.');
  });

  it('lists the months around a time, each once, newest first', () => {
    expect(monthsBetween(new Date('2025-02-25T00:00:00Z'), new Date('2025-05-03T00:00:00Z'))).toEqual([
      { year: 2025, month: 5 },
      { year: 2025, month: 4 },
      { year: 2025, month: 3 },
      { year: 2025, month: 2 },
    ]);
    expect(monthsBetween(new Date('2024-12-20T00:00:00Z'), new Date('2025-01-02T00:00:00Z'))).toEqual([
      { year: 2025, month: 1 },
      { year: 2024, month: 12 },
    ]);
  });
});

describe('the classification over a view', () => {
  it('shares out a view: no data and defective pixels are not seen; cloud, cirrus and shadow are shares of what was', () => {
    // 10 pixels: 1 without data, 1 defective, 2 cloud (medium and high), 1 cirrus, 1 shadow, 1 snow, 3 ground.
    const c = sceneCover(Uint8Array.from([0, 1, 8, 9, 10, 3, 11, 4, 5, 6]));
    expect(c.pixels).toBe(10);
    expect(c.data).toBeCloseTo(0.8, 12);
    expect(c.cloud).toBeCloseTo(2 / 8, 12);
    expect(c.cirrus).toBeCloseTo(1 / 8, 12);
    expect(c.shadow).toBeCloseTo(1 / 8, 12);
    expect(c.obscured).toBeCloseTo(4 / 8, 12);
    expect(c.snow).toBeCloseTo(1 / 8, 12);
    expect(sceneCover(new Uint8Array(4))).toMatchObject({ data: 0, obscured: 0 });
  });

  it('calls a pass clear only if it saw nearly all the view and little of it was obscured', () => {
    expect(isClear({ data: 1, obscured: 0.05 })).toBe(true);
    expect(isClear({ data: 1, obscured: 0.051 })).toBe(false);
    expect(isClear({ data: S2_CLEAR_DATA, obscured: 0 })).toBe(true);
    expect(isClear({ data: 0.886, obscured: 0 })).toBe(false);
    expect(sawView({ data: 0.886 })).toBe(false);
  });

  it('reads a real classification block and finds cloud where tifffile does', () => {
    const header = parseTiffHeader(fixture('scl-header.bin'));
    const img = header.images[0]!;
    const block = decodeTile(img, fixture('scl-L0-block-99.bin'));
    const c = sceneCover(block);
    expect(c.pixels).toBe(512 * 512);
    expect(c.data).toBe(1);
    // At 511,511 tifffile reads 10 (thin cirrus) and at 100,200 it reads 8 (cloud): the block is not clear.
    expect(c.cloud + c.cirrus).toBeGreaterThan(0);
  });

  it('places a view on the file’s grid, with the place at its centre', () => {
    const header = parseTiffHeader(fixture('scl-header.bin'));
    const img = header.images[0]!;
    const v = viewPlace(header, img, 256, 27.12, 56.07);
    expect(v.epsg).toBe(32640);
    expect(v.pixelM).toBe(20);
    expect(v.window.width).toBe(256);
    expect(Math.abs(v.placePx.x - 128)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(v.placePx.y - 128)).toBeLessThanOrEqual(0.5);
    // The view's corner is on the file's pixel grid.
    expect((v.originX - header.geo!.originX) / 20).toBe(v.window.col);
    expect((header.geo!.originY - v.originY) / 20).toBe(v.window.row);
    // West of zone 40’s central meridian (57° E), true north lies clockwise of up: the convergence is negative.
    expect(v.convergence).toBeLessThan(0);
  });
});

// Passes for the chooser. The covers are written for the test, not measured.
interface P {
  id: string;
  satellite: string;
  time: string;
  baseline: string | null;
  sequence: number;
  cover: S2Cover;
  clear: boolean;
}
const pass = (id: string, time: string, data: number, obscured: number, more: Partial<P> = {}): P => ({
  id,
  satellite: 'Sentinel-2A',
  time,
  baseline: '05.11',
  sequence: 0,
  cover: { pixels: 65_536, data, obscured, cloud: obscured, cirrus: 0, shadow: 0, snow: 0 },
  clear: isClear({ data, obscured }),
  ...more,
});

describe('one product per pass', () => {
  it('keeps the product that saw more of the view when a pass was split in two', () => {
    const a = pass('a', '2024-09-16T09:14:38Z', 0.139, 0, { sequence: 0 });
    const b = pass('b', '2024-09-16T09:14:39Z', 0.886, 0, { sequence: 1 });
    expect(onePerPass([a, b]).map((x) => x.id)).toEqual(['b']);
  });

  it('keeps the newer processing of the same pass, then the later product', () => {
    const old = pass('old', '2020-08-08T08:30:48Z', 1, 0.01, { baseline: '02.14', sequence: 0 });
    const neu = pass('new', '2020-08-08T08:30:48Z', 1, 0.01, { baseline: '05.00', sequence: 1 });
    expect(onePerPass([neu, old]).map((x) => x.id)).toEqual(['new']);
    const s0 = pass('s0', '2020-08-08T08:30:48Z', 1, 0.01, { sequence: 0 });
    const s1 = pass('s1', '2020-08-08T08:30:48Z', 1, 0.01, { sequence: 1 });
    expect(onePerPass([s0, s1]).map((x) => x.id)).toEqual(['s1']);
  });

  it('keeps passes of two satellites, or minutes apart, and lists them newest first', () => {
    const a = pass('a', '2025-04-27T07:01:55Z', 1, 0);
    const b = pass('b', '2025-04-27T07:01:56Z', 1, 0, { satellite: 'Sentinel-2B' });
    const c = pass('c', '2025-04-27T07:05:00Z', 1, 0);
    expect(onePerPass([a, b, c]).map((x) => x.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('which passes are shown', () => {
  const at = '2025-04-26T22:56:00.000Z';

  it('at a time: the newest clear pass before, the first that saw the view after (even if called cloudy), and the first clear one after', () => {
    const passes = [
      pass('b2', '2025-04-17T07:02:00Z', 1, 0.3),
      pass('b1', '2025-04-22T07:02:16Z', 1, 0),
      pass('b0', '2025-04-24T07:02:00Z', 1, 0.4),
      pass('miss', '2025-04-27T06:50:00Z', 0, 0),
      pass('smoke', '2025-04-27T07:01:55Z', 1, 0.999),
      pass('clear', '2025-05-02T07:02:15Z', 1, 0),
    ];
    expect(chooseScenes(passes, at).map((p) => [p.role, p.scene.id])).toEqual([
      ['before', 'b1'],
      ['after', 'smoke'],
      ['clear-after', 'clear'],
    ]);
  });

  it('shows the after pass once when it is also clear', () => {
    const passes = [pass('b', '2020-07-24T08:30:50Z', 1, 0.002), pass('a', '2020-08-08T08:30:48Z', 1, 0.014)];
    expect(chooseScenes(passes, '2020-08-04T15:08:18.000Z').map((p) => [p.role, p.scene.id])).toEqual([
      ['before', 'b'],
      ['after', 'a'],
    ]);
  });

  it('lets the least obscured pass stand in where none is clear, and says it is not clear', () => {
    const passes = [pass('b1', '2025-04-20T07:00:00Z', 1, 0.6), pass('b2', '2025-04-22T07:00:00Z', 0.99, 0.2), pass('a', '2025-04-27T07:00:00Z', 0.4, 0)];
    const picks = chooseScenes(passes, at);
    expect(picks.map((p) => [p.role, p.scene.id, p.scene.clear])).toEqual([['before', 'b2', false]]);
  });

  it('without a time: the newest clear pass and the clear one before it', () => {
    const passes = [pass('old', '2026-11-01T07:00:00Z', 1, 0), pass('mid', '2026-11-20T07:00:00Z', 1, 0.01), pass('cloud', '2026-12-05T07:00:00Z', 1, 0.8), pass('new', '2026-12-10T07:00:00Z', 1, 0.2)];
    expect(chooseScenes(passes, null).map((p) => [p.role, p.scene.id])).toEqual([
      ['earlier', 'old'],
      ['newest', 'mid'],
    ]);
  });

  it('shows nothing when nothing was read', () => {
    expect(chooseScenes([], at)).toEqual([]);
    expect(chooseScenes([], null)).toEqual([]);
  });
});
