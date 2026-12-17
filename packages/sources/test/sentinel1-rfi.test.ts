import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cornersOf, passOf, productOf, readRfiDay, readRfiReport } from '../src/catalog/sentinel1-rfi';
import { loadSampleHistory } from '../src/framework/samples';

const dir = join(__dirname, 'fixtures', 'sentinel1-rfi');
const read = (id: string, f: string) => readFileSync(join(dir, id, f), 'utf8');
const SIBERIA = 'S1C_IW_GRDH_1SDV_20261115T001940_20261115T002005_010340_014A6F_D61F';
const CHUKCHI = 'S1C_IW_GRDH_1SDV_20261118T184613_20261118T184642_010395_014C62_7582';
const product = (id: string) =>
  productOf(
    id,
    read(id, 'map-overlay.kml'),
    ['vv', 'vh'].map((pol) => ({ pol, body: read(id, `rfi-iw-${pol}.xml`) })),
  );

describe('Sentinel-1 interference reports', () => {
  it('names the pass by mission and datatake, and refuses other names', () => {
    expect(passOf(SIBERIA)).toBe('S1C:014A6F');
    expect(() => passOf('S1C_IW_GRDH_1SDV_bad')).toThrow('not a Sentinel-1 product name');
  });

  it('reads the footprint from first-line near range, and brings longitudes past 180° back', () => {
    expect(cornersOf(read(SIBERIA, 'map-overlay.kml'))).toEqual([
      [90.963699, 54.477303],
      [86.939407, 54.892391],
      [86.545425, 53.399055],
      [90.429535, 52.987572],
    ]);
    const c = cornersOf(read(CHUKCHI, 'map-overlay.kml'));
    expect(c.every(([lon]) => Math.abs(lon) <= 180)).toBe(true);
    expect(c[0]![0]).toBeCloseTo(-178.725433, 6);
  });

  it('reads one polarisation’s report: its times, mitigation and every noise measurement', () => {
    const r = readRfiReport(read(CHUKCHI, 'rfi-iw-vv.xml'));
    expect(r.mitigation).toBe('None');
    expect(r.noise).toHaveLength(20);
    expect(r.noise.filter((n) => n.heard)).toHaveLength(0);
    expect(new Date(r.start).toISOString()).toBe('2026-11-18T18:46:13.498Z');
  });

  it('joins the polarisations measurement by measurement, flagging which heard', () => {
    const p = product(SIBERIA);
    expect(p.pass).toBe('S1C:014A6F');
    expect(p.pols).toEqual(['vv', 'vh']);
    expect(p.mitigation).toEqual(['TimeFrequency', 'TimeFrequency']);
    expect(p.noise).toHaveLength(20);
    // VV flagged two measurements; VH one of the same two.
    expect(p.noise.filter((n) => n[2] > 0)).toHaveLength(2);
    expect(p.noise.filter((n) => n[2] === 3)).toHaveLength(1);
    expect(p.noise.filter((n) => n[2] === 1)).toHaveLength(1);
  });

  it('builds the same product the captured day holds', () => {
    const day = loadSampleHistory('sentinel1-rfi', 'reports')
      .map((s) => readRfiDay(s.body))
      .find((d) => d.day === '2026-11-15');
    expect(day, 'the bundled history holds 15 November 2026').toBeDefined();
    expect(day!.products.find((p) => p.id === SIBERIA)).toEqual(product(SIBERIA));
  });
});
