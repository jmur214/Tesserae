import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPasses, fromElements, observer, type MeanElements, type Pass } from '../src';

/*
 * The pass finder against an independent tool. passes.skyfield.json was made
 * by test/independent/skyfield_passes.py (Skyfield and python-sgp4) from the
 * same bundled element sets, for the same site and window.
 */
const reference = JSON.parse(readFileSync(join(import.meta.dirname, 'independent', 'passes.skyfield.json'), 'utf8')) as {
  site: { latDeg: number; lonDeg: number; heightKm: number };
  start: string;
  hours: number;
  passes: { noradId: number; rise: Pt; peak: Pt; set: Pt }[];
};
interface Pt {
  t: string;
  azimuthDeg: number;
  elevationDeg: number;
}

const samples = join(import.meta.dirname, '..', '..', 'sources', 'samples', 'celestrak-gp');
const omm = new Map<number, Record<string, unknown>>();
for (const g of ['amateur', 'weather']) {
  for (const r of JSON.parse(readFileSync(join(samples, `${g}.json`), 'utf8')) as Record<string, unknown>[]) {
    if (!omm.has(r.NORAD_CAT_ID as number)) omm.set(r.NORAD_CAT_ID as number, r);
  }
}
const elements = (r: Record<string, unknown>): MeanElements => ({
  noradId: r.NORAD_CAT_ID as number,
  name: r.OBJECT_NAME as string,
  intlDes: r.OBJECT_ID as string,
  epoch: `${String(r.EPOCH).slice(0, 23)}Z`,
  epochText: String(r.EPOCH),
  meanMotion: r.MEAN_MOTION as number,
  eccentricity: r.ECCENTRICITY as number,
  inclination: r.INCLINATION as number,
  raan: r.RA_OF_ASC_NODE as number,
  argPericenter: r.ARG_OF_PERICENTER as number,
  meanAnomaly: r.MEAN_ANOMALY as number,
  bstar: r.BSTAR as number,
  meanMotionDot: r.MEAN_MOTION_DOT as number,
  meanMotionDdot: r.MEAN_MOTION_DDOT as number,
  elementSetNo: r.ELEMENT_SET_NO as number,
  revAtEpoch: r.REV_AT_EPOCH as number,
});

const site = observer(reference.site);
const start = Date.parse(reference.start);
const end = start + reference.hours * 3_600_000;
const ours = new Map<number, Pass[]>();
for (const id of new Set(reference.passes.map((p) => p.noradId))) {
  ours.set(id, findPasses(fromElements(elements(omm.get(id)!)), site, start, end));
}
const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('pass predictions against Skyfield', () => {
  it('finds every pass Skyfield finds, and no others', () => {
    expect(reference.passes.length).toBeGreaterThanOrEqual(10);
    for (const [id, list] of ours) {
      const theirs = reference.passes.filter((p) => p.noradId === id);
      expect(list.filter((p) => p.rise && p.set).length, `satellite ${id}`).toBe(theirs.length);
    }
  });

  it('agrees on rise, peak and set within the stated tolerance', () => {
    const worst = { riseSetS: 0, peakS: 0, elevationDeg: 0, azimuthDeg: 0 };
    for (const ref of reference.passes) {
      const p = ours.get(ref.noradId)!.find((x) => x.peak && Math.abs(x.peak.t - Date.parse(ref.peak.t)) < 600_000)!;
      expect(p, `pass of ${ref.noradId} peaking ${ref.peak.t}`).toBeDefined();
      worst.riseSetS = Math.max(worst.riseSetS, Math.abs(p.rise!.t - Date.parse(ref.rise.t)) / 1000, Math.abs(p.set!.t - Date.parse(ref.set.t)) / 1000);
      worst.peakS = Math.max(worst.peakS, Math.abs(p.peak.t - Date.parse(ref.peak.t)) / 1000);
      worst.elevationDeg = Math.max(worst.elevationDeg, Math.abs(p.peak.elevationDeg - ref.peak.elevationDeg));
      worst.azimuthDeg = Math.max(worst.azimuthDeg, angle(p.rise!.azimuthDeg, ref.rise.azimuthDeg), angle(p.set!.azimuthDeg, ref.set.azimuthDeg));
    }
    // Stated tolerance. Measured on 2026-12-11 over 55 passes: rise and set
    // 0.15 s, peak 0.11 s, peak elevation 0.0025°, azimuth 0.019°. The rest
    // is mostly UT1 against UTC, which this package does not model.
    expect(worst.riseSetS).toBeLessThan(1);
    expect(worst.peakS).toBeLessThan(1);
    expect(worst.elevationDeg).toBeLessThan(0.05);
    expect(worst.azimuthDeg).toBeLessThan(0.1);
  });
});
