import { describe, expect, it } from 'vitest';
import { fromElements, isoMicro, refine, screen, separation, stateAt, type MeanElements } from '../src';

/*
 * Two real element sets from the bundled CelesTrak sample
 * (packages/sources/samples/celestrak-gp/active.csv, captured 2026-12-11T18:31Z),
 * copied field for field.
 */
const row = (csv: string): MeanElements => {
  const [name, intlDes, epochText, n, e, i, raan, w, m, , , id, setNo, rev, bstar, ndot, nddot] = csv.split(',');
  return {
    noradId: Number(id),
    name: name!,
    intlDes: intlDes!,
    epoch: `${epochText!.slice(0, 23)}Z`,
    epochText: epochText!,
    meanMotion: Number(n),
    eccentricity: Number(e),
    inclination: Number(i),
    raan: Number(raan),
    argPericenter: Number(w),
    meanAnomaly: Number(m),
    bstar: Number(bstar),
    meanMotionDot: Number(ndot),
    meanMotionDdot: Number(nddot),
    elementSetNo: Number(setNo),
    revAtEpoch: Number(rev),
  };
};
const ISS = fromElements(row('ISS (ZARYA),1998-067A,2026-12-11T10:52:33.963168,15.49835425,.0007179,51.6306,142.7775,117.8172,242.3545,0,U,25544,999,59923,.14786E-3,.7947E-4,0'));
const STARLINK = fromElements(row('STARLINK-3764,2022-041V,2026-12-11T12:00:02.000160,15.55357872,.0000999,53.1595,277.2524,92.7760,50.5884,0,U,52280,999,585,.14217E-1,.1086024E-1,0'));
const START = Date.parse('2026-12-11T18:31:23Z');

const dist = (t: number) => {
  const a = stateAt(ISS, t)!;
  const b = stateAt(STARLINK, t)!;
  return Math.hypot(a.r[0] - b.r[0], a.r[1] - b.r[1], a.r[2] - b.r[2]);
};

describe('close approaches', () => {
  const { approaches } = screen(ISS, [STARLINK], START, START + 86_400_000, { thresholdKm: 25 });
  const first = approaches[0]!;

  it('finds the real ISS–STARLINK-3764 approach of 11 December', () => {
    expect(first).toBeDefined();
    expect(isoMicro(first.tca)).toMatch(/^2026-12-11T20:00:41\.\d{6}Z$/);
    expect(first.missKm).toBeGreaterThan(20);
    expect(first.missKm).toBeLessThan(25);
    expect(first.speedKmS).toBeGreaterThan(11);
    // The parts add back up to the miss.
    expect(Math.hypot(first.radialKm, first.alongKm, first.crossKm)).toBeCloseTo(first.missKm, 9);
  });

  it('holds the time of closest approach to under a millisecond (regression: never round it)', () => {
    // An independent check: scan ±20 ms around it on a 1 µs grid.
    let best = first.tca;
    let bestD = Infinity;
    for (let dt = -20; dt <= 20; dt += 0.001) {
      const d = dist(first.tca + dt);
      if (d < bestD) {
        bestD = d;
        best = first.tca + dt;
      }
    }
    expect(Math.abs(best - first.tca)).toBeLessThan(0.01);
    expect(Math.abs(bestD - first.missKm)).toBeLessThan(1e-6);
    // The time keeps its fraction of a second…
    expect(first.tca % 1000).not.toBe(0);
    // …because a time rounded to the second can be half a second out, and at
    // 11 km/s that moves the two objects more than 5 km relative to each
    // other: the bug this guards against.
    const rel = (t: number) => {
      const a = stateAt(ISS, t)!;
      const b = stateAt(STARLINK, t)!;
      return [b.r[0] - a.r[0], b.r[1] - a.r[1], b.r[2] - a.r[2]];
    };
    const [x0, y0, z0] = rel(first.tca);
    const [x1, y1, z1] = rel(first.tca + 500);
    expect(Math.hypot(x1! - x0!, y1! - y0!, z1! - z0!)).toBeGreaterThan(5);
  });

  it('refines the same minimum from any bracket around it', () => {
    const a = refine(ISS, STARLINK, first.tca - 45_000, first.tca + 30_000)!;
    expect(Math.abs(a.tca - first.tca)).toBeLessThan(0.01);
  });

  it('labels an object that stays beside the primary as co-located, not as an approach', () => {
    // A copy of the ISS elements, as a docked vehicle carries.
    const docked = fromElements({ ...row('SOYUZ MS-29,2026-200A,2026-12-11T10:52:33.963168,15.49835425,.0007179,51.6306,142.7775,117.8172,242.3545,0,U,100057,999,1,.14786E-3,.7947E-4,0'), meanAnomaly: 242.3546 });
    const r = screen(ISS, [docked], START, START + 86_400_000, { thresholdKm: 25 });
    expect(r.approaches).toEqual([]);
    expect(r.coLocated).toHaveLength(1);
  });

  it('keeps a docked vehicle co-located even when its published elements drift away over days', () => {
    // Tianhe and the docked Tianzhou-10, real rows from the same sample. Their
    // element sets are three hours apart and diverge by kilometres over three
    // days; judged over the whole window they looked like repeated approaches.
    const tianhe = fromElements(row('CSS (TIANHE),2021-035A,2026-12-11T09:15:34.629408,15.60281255,.0006969,41.4712,325.0832,48.2105,311.9328,0,U,48274,999,32084,.23898E-3,.19823E-3,0'));
    const tianzhou = fromElements(row('TIANZHOU-10,2026-102A,2026-12-11T06:11:14.092800,15.60275309,.00069765,41.4711,325.8615,47.3707,312.7719,0,U,69049,999,31209,.2290739E-3,.1898E-3,0'));
    const r = screen(tianhe, [tianzhou], START, START + 3 * 86_400_000, { thresholdKm: 5 });
    expect(r.approaches).toEqual([]);
    expect(r.coLocated).toHaveLength(1);
    expect(r.coLocated[0]!.maxKm).toBeLessThan(2);
    expect(r.coLocated[0]!.driftKm).toBeGreaterThan(r.coLocated[0]!.maxKm);
  });

  it('skips pairs whose altitude bands cannot meet', () => {
    const high = fromElements({ ...row('ISS (ZARYA),1998-067A,2026-12-11T10:52:33.963168,14.2,.0007179,51.6306,142.7775,117.8172,242.3545,0,U,99999,999,59923,.14786E-3,.7947E-4,0') });
    expect(screen(ISS, [high], START, START + 3_600_000).stepped).toBe(0);
  });

  it('gives a separation curve for replay with its low point at the approach', () => {
    const curve = separation(ISS, STARLINK, first.tca - 300_000, first.tca + 300_000, 600);
    const low = curve.reduce((a, b) => (b.km < a.km ? b : a));
    expect(Math.abs(low.t - first.tca)).toBeLessThanOrEqual(1000);
  });
});
