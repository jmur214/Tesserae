/**
 * Live sampling of chosen areas: the reduction on real snapshots from the
 * first run captured (airline flights only, addresses replaced; see
 * fixtures/adsb-live/README.md), checked against figures worked out
 * separately in Python; constructed snapshots that isolate one rule each;
 * and a run against a fake API that drops connections.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { latLngToCell } from 'h3-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GNSS_AREAS, SAMPLING_RULE, adsbLive, checkGnssAreas, reduceRun, requestsPerDay, type LiveAircraft, type LiveSnapshot, type SampledRun } from '../src/catalog/adsb-live';
import { EgressError } from '../src/framework/egress';
import type { AssembleContext, GnssArea } from '../src/framework/types';

const FIXTURES = resolve(__dirname, 'fixtures/adsb-live');
const real = JSON.parse(readFileSync(resolve(FIXTURES, 'snapshots.json'), 'utf8')) as { areas: (GnssArea & { snapshots: LiveSnapshot[] })[] };
const expected = JSON.parse(readFileSync(resolve(FIXTURES, 'expected.json'), 'utf8')) as {
  areas: { name: string; aircraft: number; affected: number; unjudged: number; readsbLost: number; readsbLastGood: [number, number][] }[];
  rows: number;
  used: number;
  excluded: Record<string, number>;
  cells: SampledRun['cells'];
};
const areasOf = (xs: typeof real.areas): GnssArea[] => xs.map(({ name, lat, lon, radiusNm }) => ({ name, lat, lon, radiusNm }));

describe('a real run reduced to cells and areas', () => {
  const run = reduceRun(
    areasOf(real.areas),
    real.areas.map((a) => a.snapshots),
    [1, 1],
  );

  it('finds what the separate Python working found, area by area', () => {
    expect(run.areas.map(({ name, aircraft, affected, unjudged, readsbLost, readsbLastGood }) => ({ name, aircraft, affected, unjudged, readsbLost, readsbLastGood }))).toEqual(expected.areas);
    // Two aircraft over the eastern Mediterranean went from good to poor; over the Gulf, 14 were poor from the start.
    expect(run.areas.map((a) => [a.affected, a.unjudged])).toEqual([
      [2, 0],
      [0, 14],
    ]);
  });

  it('and cell by cell', () => {
    expect(run.cells).toEqual(expected.cells);
    expect(run.cells).toHaveLength(113);
    expect(run.cells.filter((c) => c[2] > 0).map((c) => c[0])).toEqual(['842d843ffffffff', '842da17ffffffff']);
  });

  it('counts the rows it used and why it left the others out', () => {
    expect(run.counts.rows).toBe(expected.rows);
    expect(run.counts.used).toBe(expected.used);
    expect(run.counts.excluded).toEqual({ multilateration: 0, relayed: 0, radar: 0, other: 0, ground: 0, stale: 0, noNacp: 0, ...expected.excluded });
  });

  it('states the snapshots received and missed, and the requests made', () => {
    expect(run.areas.map((a) => [a.snapshots.length, a.missed])).toEqual([
      [3, 1],
      [3, 1],
    ]);
    expect(run.requests).toBe(8);
    expect(run.started).toBe('2026-12-16T23:30:15.505Z');
    expect(run.ended).toBe('2026-12-16T23:36:15.000Z');
  });

  it('counts an aircraft in two overlapping areas once per cell', () => {
    const emed = real.areas[0]!;
    const twice = reduceRun(areasOf([emed, { ...emed, name: 'The same circle again' }]), [emed.snapshots, emed.snapshots]);
    const once = reduceRun(areasOf([emed]), [emed.snapshots]);
    expect(twice.cells).toEqual(once.cells);
    expect(twice.areas[1]!.affected).toBe(once.areas[0]!.affected);
    expect(twice.counts.rows).toBe(2 * once.counts.rows);
  });

  it('keeps no aircraft address', () => {
    const text = JSON.stringify(run);
    for (const a of real.areas.flatMap((x) => x.snapshots.flatMap((s) => s.ac))) expect(text).not.toContain(a.hex);
  });
});

describe('the rule, one case at a time', () => {
  const area: GnssArea = { name: 'Test', lat: 55, lon: 20, radiusNm: 100 };
  const t0 = Date.parse('2026-12-16T12:00:00Z');
  const ac = (hex: string, nac_p: number | undefined, extra: Partial<LiveAircraft> = {}): LiveAircraft => ({ hex, type: 'adsb_icao', alt_baro: 35000, lat: 55, lon: 20, nac_p, seen_pos: 1, ...extra });
  const snaps = (...rounds: LiveAircraft[][]): LiveSnapshot[] => rounds.map((ac, k) => ({ now: t0 + k * 120_000, ac }));
  const one = (...rounds: LiveAircraft[][]) => reduceRun([area], [snaps(...rounds)]);
  const cell = latLngToCell(55, 20, SAMPLING_RULE.resolution);

  it('good, then poor: affected', () => {
    const r = one([ac('a', 9)], [ac('a', 0)]);
    expect(r.areas[0]).toMatchObject({ aircraft: 1, affected: 1, unjudged: 0 });
    expect(r.cells).toEqual([[cell, 1, 1, 0, 0]]);
  });

  it('poor, then good, or poor throughout: not judged, never affected', () => {
    expect(one([ac('a', 0)], [ac('a', 9)]).areas[0]).toMatchObject({ affected: 0, unjudged: 1 });
    expect(one([ac('a', 2)], [ac('a', 2)]).cells).toEqual([[cell, 1, 0, 1, 0]]);
  });

  it('NACp 7 is neither good nor poor', () => {
    expect(one([ac('a', 7)], [ac('a', 7)]).areas[0]).toMatchObject({ aircraft: 1, affected: 0, unjudged: 0 });
    expect(one([ac('a', 7)], [ac('a', 0)]).areas[0]).toMatchObject({ affected: 0, unjudged: 1 });
  });

  it('orders reports by when the position was heard, not by snapshot', () => {
    // The second snapshot repeats a position heard before the first one's.
    const r = reduceRun([area], [[{ now: t0, ac: [ac('a', 0, { seen_pos: 1 })] }, { now: t0 + 30_000, ac: [ac('a', 9, { seen_pos: 50 })] }]]);
    expect(r.areas[0]).toMatchObject({ affected: 1 });
  });

  it('leaves out multilateration, relays, radar, the ground and stale positions', () => {
    const r = one([
      ac('m', 0, { type: 'mlat' }),
      ac('r', 0, { type: 'adsr_icao' }),
      ac('t', 0, { type: 'tisb_icao' }),
      ac('o', 0, { type: 'mode_s' }),
      ac('g', 0, { alt_baro: 'ground' }),
      ac('s', 0, { seen_pos: 61 }),
      ac('n', undefined),
    ]);
    expect(r.counts).toEqual({ rows: 7, used: 0, excluded: { multilateration: 1, relayed: 1, radar: 1, other: 1, ground: 1, stale: 1, noNacp: 1 } });
    expect(r.cells).toEqual([]);
  });

  it('shows readsb’s mark apart, with where it says GNSS was last good', () => {
    const r = one([ac('a', 0, { gpsOkBefore: t0 - 60_000, gpsOkLat: 56.66, gpsOkLon: 15.44 })]);
    expect(r.areas[0]).toMatchObject({ affected: 0, unjudged: 1, readsbLost: 1, readsbLastGood: [[56.7, 15.4]] });
    expect(r.cells).toEqual([[cell, 1, 0, 1, 1]]);
  });
});

describe('the areas you choose', () => {
  it('rounds what it keeps and refuses what the API or the allowance cannot take', () => {
    expect(checkGnssAreas([{ name: ' Gulf ', lat: 26.123, lon: 52.987, radiusNm: 149.6 }])).toEqual([{ name: 'Gulf', lat: 26.12, lon: 52.99, radiusNm: 150 }]);
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `A${i}`, lat: 0, lon: 0, radiusNm: 50 }));
    expect(checkGnssAreas(five)).toMatch(/at most 4 areas/);
    expect(checkGnssAreas([{ name: 'X', lat: 0, lon: 0, radiusNm: 300 }])).toMatch(/from 10 to 250/);
    expect(checkGnssAreas([{ name: 'X', lat: 91, lon: 0, radiusNm: 50 }])).toMatch(/latitude/);
    expect(checkGnssAreas([{ name: 'X', lat: '1', lon: 0, radiusNm: 50 }])).toMatch(/latitude/);
    expect(checkGnssAreas([{ name: '', lat: 0, lon: 0, radiusNm: 50 }])).toMatch(/name/);
    expect(checkGnssAreas([{ name: 'X', lat: 0, lon: 0, radiusNm: 50 }, { name: 'x', lat: 1, lon: 1, radiusNm: 50 }])).toMatch(/two areas have this name/);
    expect(checkGnssAreas('areas')).toMatch(/list/);
    expect(checkGnssAreas([{ name: 'Riga', lat: 56.95, lon: 24.1, radiusNm: 100 }, { name: 'Tallinn', lat: 59.44, lon: 24.75, radiusNm: 60 }])).toMatch(/Tallinn overlaps Riga/);
    expect(checkGnssAreas([{ name: 'Riga', lat: 56.95, lon: 24.1, radiusNm: 80 }, { name: 'Tallinn', lat: 59.44, lon: 24.75, radiusNm: 60 }])).toHaveLength(2);
  });

  it('starts with four hot spots that do not overlap', () => {
    expect(checkGnssAreas(DEFAULT_GNSS_AREAS)).toEqual(DEFAULT_GNSS_AREAS);
  });

  it('costs four requests a run per area, every two hours', () => {
    expect(requestsPerDay(4)).toBe(192);
    expect(adsbLive.manifest.cadence.fetchEverySeconds).toBe(7_200);
  });
});

describe('a run against an API that drops connections', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const areas: GnssArea[] = [
    { name: 'One', lat: 55, lon: 20, radiusNm: 100 },
    { name: 'Two', lat: 34, lon: 34, radiusNm: 100 },
  ];
  const body = (now: number) => JSON.stringify({ now, ac: [{ hex: 'abc123', type: 'adsb_icao', alt_baro: 30000, lat: 55, lon: 20, nac_p: 9, seen_pos: 1 }] });

  async function runWith(answer: (url: string, n: number) => string | Error) {
    vi.useFakeTimers({ now: Date.parse('2026-12-16T12:00:00Z') });
    const asked: string[] = [];
    const ctx = {
      now: new Date(),
      interest: { focus: new Set<string>(), areas },
      secret: () => undefined,
      fetchBytes: async () => new Uint8Array(),
      streamBytes: async () => {
        throw new Error('not used');
      },
      fetchText: async (url: string) => {
        asked.push(url);
        const a = answer(url, asked.length);
        if (a instanceof Error) throw a;
        return a;
      },
    } as unknown as AssembleContext;
    const done = adsbLive.endpoints[0]!.assemble!(ctx).then(
      (r) => ({ ok: true as const, run: JSON.parse(new TextDecoder().decode(r.body)) as SampledRun, notes: r.notes }),
      (e: unknown) => ({ ok: false as const, error: e as Error }),
    );
    await vi.runAllTimersAsync();
    return { result: await done, asked };
  }
  const dropped = () => new EgressError('network', 'Could not reach api.adsb.lol: fetch failed');

  it('asks a dropped request once more and keeps the run', async () => {
    const { result, asked } = await runWith((_, n) => (n === 1 ? dropped() : body(Date.now())));
    expect(result.ok && result.run.areas.map((a) => [a.snapshots.length, a.missed])).toEqual([
      [4, 0],
      [4, 0],
    ]);
    expect(asked).toHaveLength(9);
  });

  it('records a snapshot as missed when the second ask drops too', async () => {
    const { result } = await runWith((url, n) => (url.includes('/34/34/') && n <= 3 ? dropped() : body(Date.now())));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.run.areas.map((a) => [a.snapshots.length, a.missed])).toEqual([
      [4, 0],
      [3, 1],
    ]);
    expect(result.run.requests).toBe(8);
    expect(result.notes).toMatch(/1 got no answer/);
  });

  it('asks again at most four times in a run', async () => {
    const { result, asked } = await runWith((url) => (url.includes('/34/34/') ? dropped() : body(Date.now())));
    expect(result.ok && result.run.areas[1]).toMatchObject({ snapshots: [], missed: 4 });
    expect(asked).toHaveLength(8 + 4);
  });

  it('ends the run on an HTTP error, such as 429, rather than ask again', async () => {
    const { result, asked } = await runWith((_, n) => (n === 2 ? new EgressError('http', 'api.adsb.lol answered HTTP 429.', 429) : body(Date.now())));
    expect(result.ok).toBe(false);
    expect(asked).toHaveLength(2);
  });

  it('fails when nothing at all was received', async () => {
    const { result } = await runWith(() => dropped());
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.message).toMatch(/fetch failed/);
  });
});

describe('the bundled run', () => {
  const run = JSON.parse(readFileSync(resolve(__dirname, '../samples/adsb-live/areas.json'), 'utf8')) as SampledRun;

  it('parses, and its data time is the end of the run', () => {
    const p = adsbLive.parse('areas', readFileSync(resolve(__dirname, '../samples/adsb-live/areas.json')), { obtainedAt: new Date('2026-12-16T23:36:20Z'), lastModified: null });
    expect(p.dataTime).toBe('2026-12-16T23:36:15.000Z');
    expect(run.areas.map((a) => a.name)).toEqual(['Baltic, around Kaliningrad', 'Black Sea', 'Eastern Mediterranean', 'The Gulf']);
    expect(run.requests).toBe(16);
  });

  it('refuses a run that does not add up or was made by another rule', () => {
    const bad = (d: unknown) => () => adsbLive.parse('areas', new TextEncoder().encode(JSON.stringify(d)), { obtainedAt: new Date('2026-12-16T23:36:20Z'), lastModified: null });
    expect(bad({ ...run, rule: { ...run.rule, version: 0 } })).toThrow(/sampling rule 0/);
    expect(bad({ ...run, cells: [['842d843ffffffff', 1, 2, 0, 0]] })).toThrow(/does not add up/);
    expect(bad({ ...run, areas: [{ ...run.areas[0], missed: 4 }] })).toThrow(/more snapshots than a run takes/);
  });
});
