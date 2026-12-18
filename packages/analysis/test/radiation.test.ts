/**
 * The rule "Raised radiation" on made-up days: a station read flat for a
 * week, then raised for a few hours, each test changing one thing (rain
 * near, rain unknown, one hour only, beyond what rain does, midnight, a
 * station near it, too few dry hours, BfS's change of method), then the
 * rule run through fusion.
 */
import { describe, expect, it } from 'vitest';
import { RAIN_GRID, RAIN_REDUCTION, RAIN_SQUARE, RAIN_UNKNOWN, packSquares, radolanXY, type OdlDay, type OdlStation, type RainDay } from '@tesserae/sources';
import { correlate, RADIATION, RADIATION_RULE, RadiationHistory, radiationItem, squaresNear, type DayRecord, type FusionData } from '../src';

const A = { id: 'DEZ0001', lat: 51.0, lon: 10.0 };
const B = { id: 'DEZ0002', lat: 51.1, lon: 10.1 };
const C = { id: 'DEZ0003', lat: 48.0, lon: 11.5 };
const PLACES = [A, B, C];
const station = (p: { id: string; lat: number; lon: number }, k: number): OdlStation => ({ ...p, kenn: String(k).padStart(9, '0'), name: `Station ${k}`, postcode: null, heightM: 200, status: 1, statusText: 'in Betrieb', end: null, value: null, cosmic: null, terrestrial: null });
const STATIONS = PLACES.map((p, i) => station(p, i + 1));

const days = (n: number, last = '2026-12-15') => Array.from({ length: n }, (_, k) => new Date(Date.parse(`${last}T00:00:00Z`) - (n - 1 - k) * 86_400_000).toISOString().slice(0, 10));
const flat = () => Array.from({ length: 24 }, () => 0.1 as number | null);

/** Readings: every station flat at 0.100 µSv/h, with changes by day and station. */
function readings(ds: string[], change: Record<string, Partial<Record<string, Record<number, number | null>>>> = {}): OdlDay[] {
  return ds.map((day) => {
    const stations: Record<string, (number | null)[]> = {};
    for (const p of PLACES) {
      const s = flat();
      for (const [h, v] of Object.entries(change[day]?.[p.id] ?? {})) s[Number(h)] = v;
      stations[p.id] = s;
    }
    const values = Object.values(stations).flat().filter((v) => v !== null).length;
    return { day, stations, counts: { rows: values, values, hours: 24, otherNetwork: 0, outsideDay: 0, unreadable: 0, repeated: 0 }, file: { url: `https://example.invalid/${day}.csv`, bytes: 1, sha256: 'a'.repeat(64) } };
  });
}

/** The square a place falls in. */
const squareAt = (lat: number, lon: number) => {
  const { x, y } = radolanXY(lat, lon);
  return Math.floor(y / RAIN_SQUARE) * RAIN_GRID + Math.floor(x / RAIN_SQUARE);
};

/** Rain: dry everywhere, with squares set by day and hour. */
function rain(ds: string[], set: Record<string, Record<number, [number, number][]>> = {}): RainDay[] {
  return ds.map((day) => ({
    day,
    reduction: RAIN_REDUCTION,
    hours: Array.from({ length: 24 }, (_, h) => {
      const sq = new Uint8Array(RAIN_GRID * RAIN_GRID);
      for (const [i, v] of set[day]?.[h] ?? []) sq[i] = v;
      return packSquares(sq);
    }),
    files: Array.from({ length: 24 }, () => ({ name: 'x', bytes: 1, sha256: 'b'.repeat(64) })),
    counts: { hours: 24, missing: 0 },
  }));
}

let n = 0;
const rows = <T extends { day: string }>(xs: T[]): DayRecord<T>[] => xs.map((x) => ({ day: x.day, mode: 'sample', obtainedAt: '2026-12-16T00:00:00Z', version: `test:${++n}`, record: () => x }));
const history = (r: OdlDay[], w: RainDay[] = rain(r.map((x) => x.day)), st = STATIONS) => new RadiationHistory(st, rows(r), rows(w));

const D = '2026-12-15';
const WEEK = days(9);

describe('a station raised', () => {
  it('is 1.3 times its usual level or more, and 0.02 µSv/h above it, for 2 hours running, with no rain near', () => {
    const scan = history(readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.14 } } })).scan();
    expect(scan.groups).toHaveLength(1);
    const g = scan.groups[0]!;
    expect([g.from, g.to, g.lat, g.lon, g.open]).toEqual(['2026-12-15T10:00:00.000Z', '2026-12-15T12:00:00.000Z', A.lat, A.lon, false]);
    const s = g.stations[0]!;
    expect([s.id, s.hours, s.values, s.peak, s.beyondRain]).toEqual([A.id, 2, [0.15, 0.14], 0.15, false]);
    expect(s.ratio).toBeCloseTo(1.5);
    expect(s.usual).toEqual({ value: 0.1, hours: 168, highest: 0.1, from: '2026-12-08', to: '2026-12-14' });
    expect(scan).toMatchObject({ days: ['2026-12-14', D], stations: 3, placed: 3, usual: 3, stationHours: 144, dryHours: 144, raisedDry: 2, raisedRain: 0, raisedUnknown: 0, beyond: 0 });
  });

  it('is not one raised for a single hour, nor one raised by less than 0.02 µSv/h', () => {
    expect(history(readings(WEEK, { [D]: { [A.id]: { 10: 0.15 } } })).scan()).toMatchObject({ groups: [], raisedDry: 1 });
    // At a low station: 1.5 times, but only 0.015 above.
    const low = readings(WEEK).map((d) => ({ ...d, stations: { ...d.stations, [A.id]: d.stations[A.id]!.map(() => 0.03) } }));
    low.at(-1)!.stations[A.id]![10] = 0.045;
    low.at(-1)!.stations[A.id]![11] = 0.045;
    expect(history(low).scan()).toMatchObject({ groups: [], raisedDry: 0 });
  });

  it('is not one with rain within 30 km in the hour or the 6 before; rain 7 hours before or 40 km away does not count', () => {
    const r = readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.15 } } });
    const north = (km: number) => squareAt(A.lat + km / 111.2, A.lon);
    const wet = history(r, rain(WEEK, { [D]: { 5: [[north(20), 5]] } })).scan();
    expect(wet).toMatchObject({ groups: [], raisedRain: 2, raisedDry: 0 });
    expect(history(r, rain(WEEK, { [D]: { 3: [[north(20), 5]] } })).scan().groups).toHaveLength(1);
    expect(history(r, rain(WEEK, { [D]: { 5: [[north(40), 5]] } })).scan().groups).toHaveLength(1);
    // Less than 0.1 mm is not rain.
    expect(history(r, rain(WEEK, { [D]: { 5: [[north(20), 0]] } })).scan().groups).toHaveLength(1);
  });

  it('is not judged where rain round it is unknown: a square with no data, or an hour not held', () => {
    const r = readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.15 } } });
    // Unknown in hour 10 makes hours 10 and 11 unknown: each looks 6 hours back.
    expect(history(r, rain(WEEK, { [D]: { 10: [[squareAt(A.lat, A.lon), RAIN_UNKNOWN]] } })).scan()).toMatchObject({ groups: [], raisedUnknown: 2, raisedDry: 0 });
    expect(history(r, rain(WEEK, { [D]: { 11: [[squareAt(A.lat, A.lon), RAIN_UNKNOWN]] } })).scan()).toMatchObject({ groups: [], raisedUnknown: 1, raisedDry: 1 });
    const gap = rain(WEEK);
    gap.at(-1)!.hours[8] = null;
    expect(history(r, gap).scan()).toMatchObject({ groups: [], raisedUnknown: 2 });
  });

  it('is one at 3 times its usual level or more, whatever the weather', () => {
    const r = readings(WEEK, { [D]: { [A.id]: { 10: 0.31, 11: 0.35 } } });
    const scan = history(r, rain(WEEK, { [D]: { 10: [[squareAt(A.lat, A.lon), 40]] } })).scan();
    expect(scan.beyond).toBe(2);
    expect(scan.groups[0]!.stations[0]!).toMatchObject({ beyondRain: true, peak: 0.35 });
  });

  it('runs across midnight, judged against the usual level of its first day', () => {
    const scan = history(readings(WEEK, { '2026-12-14': { [A.id]: { 23: 0.15 } }, [D]: { [A.id]: { 0: 0.15 } } })).scan();
    expect(scan.groups.map((g) => [g.from, g.to])).toEqual([['2026-12-14T23:00:00.000Z', '2026-12-15T01:00:00.000Z']]);
    expect(scan.groups[0]!.stations[0]!.usual.to).toBe('2026-12-13');
  });

  it('says a run to the newest hour held may go on', () => {
    expect(history(readings(WEEK, { [D]: { [A.id]: { 22: 0.15, 23: 0.15 } } })).scan().groups[0]!.open).toBe(true);
    // Not when other stations read later hours than the run's.
    const r = readings(WEEK, { [D]: { [A.id]: { 20: 0.15, 21: 0.15, 22: null, 23: null } } });
    expect(history(r).scan().groups[0]!.open).toBe(false);
  });

  it('joins stations within 30 km in overlapping hours, placed at the highest; one farther is apart', () => {
    const r = readings(WEEK, { [D]: { [A.id]: { 10: 0.14, 11: 0.14 }, [B.id]: { 11: 0.16, 12: 0.17 }, [C.id]: { 11: 0.15, 12: 0.15 } } });
    const groups = history(r).scan().groups;
    expect(groups.map((g) => g.stations.map((s) => s.id))).toEqual([[B.id, A.id], [C.id]]);
    expect([groups[0]!.from, groups[0]!.to, groups[0]!.lat]).toEqual(['2026-12-15T10:00:00.000Z', '2026-12-15T13:00:00.000Z', B.lat]);
  });

  it('is not judged without 48 hours with no rain near in the 7 days before', () => {
    const raised = readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.15 } } });
    // One day of readings before: 24 hours.
    expect(history(raised.slice(-2), rain(WEEK)).scan()).toMatchObject({ groups: [], usual: 0 });
    // Two days before, each dry: just enough.
    expect(history(raised.slice(-3), rain(WEEK)).scan().groups).toHaveLength(1);
    // The same two days, but no rain held before them: the first 6 hours cannot be told dry, so 42 hours, too few.
    expect(history(raised.slice(-3)).scan()).toMatchObject({ groups: [], usual: 0 });
    // Rain near in all but 47 of the hours before.
    const r = readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.15 } } });
    const set: Record<string, Record<number, [number, number][]>> = {};
    for (const d of WEEK.slice(0, -1)) set[d] = Object.fromEntries(Array.from({ length: 24 }, (_, h) => [h, [[squareAt(A.lat, A.lon), 5]]]));
    for (let h = 0; h < 24; h++) delete set['2026-12-14']![h];
    // Day 14 is dry from hour 6 (rain 6 hours before reaches back into day 13): 18 dry hours, too few.
    expect(history(r, rain(WEEK, set)).usual(A.id, D)).toBeNull();
  });

  it('never takes a usual level across BfS’s change of method on 1 July 2025', () => {
    const ds = days(9, '2025-07-03');
    const h = history(readings(ds));
    expect(h.usual(A.id, '2025-07-03')).toMatchObject({ hours: 48, from: '2025-07-01', to: '2025-07-02' });
    expect(h.usual(A.id, '2025-07-02')).toBeNull();
    // Before the change: the 5 days held from 25 June, less the first 6 hours, whose rain before is not held.
    expect(h.usual(A.id, '2025-06-30')).toMatchObject({ hours: 114, from: '2025-06-25', to: '2025-06-29' });
  });

  it('looks for rain in the squares whose centre lies within 30 km on the ground', () => {
    // 30 km at 51° N is 31.4 km on the grid: about 124 squares.
    expect(squaresNear(A.lat, A.lon, RADIATION.rainKm).length).toBeGreaterThan(115);
    expect(squaresNear(A.lat, A.lon, RADIATION.rainKm).length).toBeLessThan(135);
    expect(squaresNear(A.lat, A.lon, RADIATION.rainKm)).toContain(squareAt(A.lat + 25 / 111.2, A.lon));
    expect(squaresNear(A.lat, A.lon, RADIATION.rainKm)).not.toContain(squareAt(A.lat + 36 / 111.2, A.lon));
  });
});

/* ------------------------------------------------------------------ */

function data(h: RadiationHistory): FusionData {
  const { groups, ...scan } = h.scan();
  return {
    items: groups.map((g) => radiationItem(g)),
    news: () => [],
    newsHeld: () => 0,
    newsSpan: null,
    explosionSpan: null,
    outageSpan: null,
    radiation: { days: h.days, rainDays: h.rainDays, scan, stationsHeld: true },
    measuredDays: [],
    liveRuns: [],
    countriesNear: (_p, km) => (km >= 25 ? ['DE'] : []),
    countryName: (c) => ({ DE: 'Germany' })[c] ?? null,
    bases: new Map(),
  };
}

describe('the rule through fusion', () => {
  it('examines a raised station as an anchor and says what it was measured against', () => {
    const out = correlate(data(history(readings(WEEK, { [D]: { [A.id]: { 10: 0.15, 11: 0.14 } } }))), { rules: ['radiation'] });
    const ex = out.examined[0]!;
    expect([ex.rule, ex.anchors, ex.findings]).toEqual(['radiation', 1, 0]);
    const w = ex.without[0]!;
    expect(w.label).toBe('Radiation at Station 1 1.5 times its usual level (0.150 against 0.100 µSv/h) for 2 hours with no rain near');
    expect(w.reasons).toContain('No thermal hotspot data is held.');
    // What it says of the station never guesses at a cause.
    expect(JSON.stringify(out.examined)).not.toMatch(/release|leak|accident|attack|nuclear/i);
  });

  it('says how the hours were judged when nothing was raised, and when nothing is held', () => {
    const quiet = correlate(data(history(readings(WEEK))), { rules: ['radiation'] });
    expect(quiet.examined[0]!.idle).toBe('On the days examined (14 Dec 2026 to 15 Dec 2026), 3 of 3 stations had a usual level. No station-hour read 1.3 times usual or more; none read 3 times usual. The highest reading with no rain near was 1.00 times usual, at Station 1 (14 Dec 2026 00:00 UTC).');
    const none = correlate({ ...data(history(readings(WEEK))), radiation: null }, { rules: ['radiation'] });
    expect(none.examined[0]!.idle).toBe('No day of radiation readings from Germany is held.');
  });

  it('states its thresholds as the rule states them', () => {
    const rule = correlate(data(history(readings(WEEK))), { rules: ['radiation'] }).rules.find((r) => r.id === 'radiation')!;
    expect(rule.anchor).toContain(`at least ${RADIATION.factor} times its usual level`);
    expect(rule.anchor).toContain(`within ${RADIATION.rainKm} km in the hour of each reading or the ${RADIATION.rainHoursBefore} before`);
    expect(rule.anchor).toContain(`median of its readings over the ${RADIATION.usualDays} days before`);
    expect(RADIATION_RULE.raised).toBe(RADIATION);
  });
});
