/**
 * The browser's pass planner on the bundled element sets, checked against the
 * independent Skyfield predictions the orbit package already holds (same
 * site: Greenwich; same window).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiDownlink, ApiMeanElements, ApiRadioTarget } from '@tesserae/core';
import { C_KM_S } from '@tesserae/orbit';
import { bestDownlink, khz, mhz, plan } from '../src/orbit/plan';
import type { Place } from '../src/orbit/place';

const root = join(import.meta.dirname, '..', '..', '..');
const reference = JSON.parse(readFileSync(join(root, 'packages/orbit/test/independent/passes.skyfield.json'), 'utf8')) as {
  site: { latDeg: number; lonDeg: number; heightKm: number };
  start: string;
  hours: number;
  passes: { noradId: number; peak: { t: string; elevationDeg: number } }[];
};

const omm = new Map<number, Record<string, unknown>>();
for (const g of ['amateur', 'weather']) {
  for (const r of JSON.parse(readFileSync(join(root, 'packages/sources/samples/celestrak-gp', `${g}.json`), 'utf8')) as Record<string, unknown>[]) {
    if (!omm.has(r.NORAD_CAT_ID as number)) omm.set(r.NORAD_CAT_ID as number, r);
  }
}
const mean = (id: number): ApiMeanElements => {
  const r = omm.get(id)!;
  return {
    noradId: id,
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
  };
};
const link = (hz: number, rank: ApiDownlink['rank'], inUse: boolean | null, inRange = true): ApiDownlink => ({
  hz,
  highHz: null,
  mode: 'FM',
  use: 'test',
  rank,
  inUse,
  inRtlSdrRange: inRange,
  evidence: [],
});
const target = (id: number, downlinks: ApiDownlink[], geostationary = false): ApiRadioTarget => ({
  noradId: id,
  name: String(omm.get(id)?.OBJECT_NAME ?? id),
  geostationary,
  antenna: '',
  downlinks,
  heard: null,
  elementsHeld: omm.has(id),
  mean: omm.has(id) ? mean(id) : null,
});

const site: Place = { latDeg: reference.site.latDeg, lonDeg: reference.site.lonDeg, heightM: reference.site.heightKm * 1000, how: 'typed', label: null };
const start = Date.parse(reference.start);

describe('the browser pass planner', () => {
  const so50 = target(27607, [link(436_795_000, 'heard', true)]);
  const p = plan([so50], site, start, reference.hours, 0);
  const complete = p.passes.filter((x) => x.pass.rise && x.pass.set);

  it('finds the same SO-50 passes as Skyfield, peaks within a second', () => {
    const theirs = reference.passes.filter((x) => x.noradId === 27607);
    expect(complete).toHaveLength(theirs.length);
    for (const ref of theirs) {
      const ours = complete.find((x) => Math.abs(x.pass.peak.t - Date.parse(ref.peak.t)) < 60_000);
      expect(ours, ref.peak.t).toBeDefined();
      expect(Math.abs(ours!.pass.peak.t - Date.parse(ref.peak.t))).toBeLessThan(1_000);
      expect(Math.abs(ours!.pass.peak.elevationDeg - ref.peak.elevationDeg)).toBeLessThan(0.01);
    }
  });

  it('gives Doppler that rises above the frequency and sets below it, within the physical limit', () => {
    // Nothing in low orbit closes on a ground station faster than its orbital speed, about 7.6 km/s.
    const limit = (436_795_000 * 7.6) / C_KM_S;
    for (const x of complete) {
      expect(x.doppler!.rise!).toBeGreaterThan(0);
      expect(x.doppler!.set!).toBeLessThan(0);
      expect(x.doppler!.max).toBeLessThan(limit);
    }
  });

  it('honours the lowest-peak filter and sorts by rise time', () => {
    const high = plan([so50], site, start, reference.hours, 30).passes;
    expect(high.length).toBeLessThan(p.passes.length);
    expect(high.every((x) => x.pass.peak.elevationDeg >= 30)).toBe(true);
    const rises = p.passes.map((x) => x.pass.rise?.t ?? start);
    expect(rises).toEqual([...rises].sort((a, b) => a - b));
  });

  it('points a fixed dish at a geostationary satellite, and says when it is below the horizon', () => {
    const goes18 = target(51850, [link(1_694_100_000, 'operator', true)], true);
    const f = plan([goes18], site, start, 24, 0).fixed[0]!;
    // GOES-18 sits near 137° W: from London it is far below the horizon.
    expect(f.elevationDeg).toBeLessThan(-20);
    expect(p.skipped).toEqual([]);
    expect(plan([target(99999999, [])], site, start, 24, 0).skipped[0]?.why).toBe('no element set held');
  });

  it('chooses a frequency the operator calls in use over one it has retired, and never one out of range', () => {
    const t = target(25544, [link(145_825_000, 'operator', false), link(2_400_000_000, 'operator', true, false), link(437_800_000, 'listed', null), link(437_825_000, 'operator', true)]);
    expect(bestDownlink(t)?.hz).toBe(437_825_000);
    expect(bestDownlink(target(25544, [link(145_825_000, 'operator', false)]))).toBeNull();
  });

  it('writes frequencies and shifts plainly', () => {
    expect(mhz({ hz: 435_610_000, highHz: 435_670_000 })).toBe('435.610–435.670 MHz');
    expect(khz(3_449)).toBe('+3.4 kHz');
    expect(khz(-8_160)).toBe('−8.2 kHz');
  });
});
