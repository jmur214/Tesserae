/**
 * The rule "Ship stopped at sea" on made-up days: one tanker's stop and the
 * days before it, each test changing one thing (a ship's stop nearby,
 * a moored ship, a missing day, a working status, midnight), then the
 * sanctions support with dated, undated and later listings.
 */
import { describe, expect, it } from 'vitest';
import type { ApiBasis } from '@tesserae/core';
import { SHIP_RULE, type SanctionList, type SanctionRecord, type ShipDay, type ShipStop } from '@tesserae/sources';
import { correlate, emptyCompanyIndex, SHIP_STOP, ShipHistory, shipStopItem, type DayRecord, type FusionData, type SanctionsIndex } from '../src';

const PLACE = { lat: 56.45, lon: 11.7 };
const IMO = '9358010';
const H = 3_600;
const t0 = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
const days = (n: number, last = '2026-12-15') => Array.from({ length: n }, (_, k) => new Date(Date.parse(`${last}T00:00:00Z`) - (n - 1 - k) * 86_400_000).toISOString().slice(0, 10));

/** A day holding the given stops, with the tanker kept by identity when it stops. */
function day(d: string, stops: ShipStop[] = [], moored: [number, number][] = []): ShipDay {
  const ours = stops.filter((s) => s.imo === IMO);
  return {
    day: d,
    rule: SHIP_RULE,
    file: { url: `https://example.invalid/aisdk-${d}.zip`, bytes: 600e6, sha256: 'b'.repeat(64), lastModified: null, entry: `aisdk-${d}.csv` },
    counts: { rows: 15e6, classA: 14e6, classB: 5e5, other: 5e5, unplaced: 0, outsideDay: 0, shipsA: 2000, shipsB: 900, kept: 1100, notKept: 900 },
    cells: [],
    moored,
    stops,
    ships: ours.length ? [{ imo: IMO, mmsi: '273000001', name: 'TEST TANKER', destination: 'SKAGEN', group: 'tanker', lengthM: 228, reports: 900, first: ours[0]!.from, last: ours.at(-1)!.to, track: [[ours[0]!.from - t0(d), PLACE.lat, PLACE.lon, 0]] }] : [],
  };
}

const stop = (d: string, fromH: number, toH: number, o: Partial<ShipStop> = {}): ShipStop => ({ imo: IMO, group: 'tanker', from: t0(d) + fromH * H, to: t0(d) + toH * H, lat: PLACE.lat, lon: PLACE.lon, nav: 1, ...o });

const rows = (ds: ShipDay[]): DayRecord<ShipDay>[] => ds.map((x, i) => ({ day: x.day, mode: 'sample', obtainedAt: '2026-12-18T00:00:00Z', version: `test:${Math.random()}:${i}`, record: () => x }));

/** Seven quiet days, then the tanker's stop on 15 December. */
const quiet = (extra: Partial<Record<string, ShipStop[]>> = {}) => days(8).map((d) => day(d, [...(extra[d] ?? []), ...(d === '2026-12-15' ? [stop(d, 10, 13)] : [])]));

describe('a ship stopped at sea', () => {
  it('is a tanker under a knot for 2 hours or more where no other ship stopped on any of the 7 days before', () => {
    const got = new ShipHistory('ais-denmark', rows(quiet())).stops();
    expect(got.anchors).toHaveLength(1);
    const a = got.anchors[0]!;
    expect([a.imo, a.day, a.from, a.to, a.open]).toEqual([IMO, '2026-12-15', t0('2026-12-15') + 10 * H, t0('2026-12-15') + 13 * H, false]);
    expect(a.daysBefore).toEqual(days(8).slice(0, 7));
    expect(a.ship.name).toBe('TEST TANKER');
    expect(got).toMatchObject({ examined: 1, port: 0, usual: 0, working: 0, unknown: 0 });
  });

  it('is not one shorter than 2 hours', () => {
    const ds = days(8).map((d) => day(d, d === '2026-12-15' ? [stop(d, 10, 11.99)] : []));
    expect(new ShipHistory('a', rows(ds)).stops()).toMatchObject({ anchors: [], examined: 0 });
  });

  it('is not where another ship stopped within 3 km on a day before, but is beyond it', () => {
    const other = (km: number): ShipStop => ({ imo: null, group: 'cargo', from: t0('2026-12-10') + H, to: t0('2026-12-10') + 2 * H, lat: Math.round((PLACE.lat + km / 111.2) * 100) / 100, lon: PLACE.lon, nav: 1 });
    const usual = new ShipHistory('a', rows(quiet({ '2026-12-10': [other(2.2)] }))).stops();
    expect(usual).toMatchObject({ anchors: [], usual: 1 });
    const beyond = new ShipHistory('a', rows(quiet({ '2026-12-10': [other(4.4)] }))).stops();
    expect(beyond.anchors).toHaveLength(1);
    expect(beyond.anchors[0]!.nearestBefore).toEqual({ km: 4.4, day: '2026-12-10' });
  });

  it('counts its own earlier stops too: a ferry resting at its own berth each night is not unusual', () => {
    const got = new ShipHistory('a', rows(quiet({ '2026-12-12': [stop('2026-12-12', 1, 3)] }))).stops();
    expect(got).toMatchObject({ anchors: [], usual: 1 });
  });

  it('does not count its own stop that ended under 6 hours before: one wait split by a drift or a gap in reception', () => {
    const ds = days(9).map((d) => day(d, d === '2026-12-14' ? [stop(d, 20, 23.8)] : d === '2026-12-15' ? [stop(d, 2, 5)] : []));
    const got = new ShipHistory('a', rows(ds)).stops();
    expect(got.anchors.map((a) => [a.day, a.nearestBefore])).toEqual([
      ['2026-12-14', null],
      ['2026-12-15', null],
    ]);
  });

  it('is not by a port: where a ship reported being moored within a cell of 0.02°, that day or before', () => {
    const D = SHIP_RULE.mooredCellDeg;
    const ds = quiet();
    ds[2]!.moored = [[Math.round(PLACE.lat / D) + 1, Math.round(PLACE.lon / D)]];
    expect(new ShipHistory('a', rows(ds)).stops()).toMatchObject({ anchors: [], port: 1 });
    ds[2]!.moored = [[Math.round(PLACE.lat / D) + 2, Math.round(PLACE.lon / D)]];
    expect(new ShipHistory('a', rows(ds)).stops().anchors).toHaveLength(1);
  });

  it('is not a ship saying it is restricted in its ability to manoeuvre, nor a tug', () => {
    const working = days(8).map((d) => day(d, d === '2026-12-15' ? [stop(d, 10, 13, { nav: 3 })] : []));
    expect(new ShipHistory('a', rows(working)).stops()).toMatchObject({ anchors: [], working: 1 });
    const tug = days(8).map((d) => day(d, d === '2026-12-15' ? [stop(d, 10, 13, { group: 'tug' })] : []));
    expect(new ShipHistory('a', rows(tug)).stops()).toMatchObject({ anchors: [], examined: 0 });
  });

  it('is not judged when any of the 7 days before is not held', () => {
    const ds = quiet().filter((d) => d.day !== '2026-12-11');
    expect(new ShipHistory('a', rows(ds)).stops()).toMatchObject({ anchors: [], unknown: 1 });
  });

  it('joins a stop across midnight, and judges it against the days before its first day', () => {
    const ds = days(9).map((d) => day(d, d === '2026-12-14' ? [stop(d, 23, 23.99)] : d === '2026-12-15' ? [stop(d, 0.1, 1.5)] : []));
    const got = new ShipHistory('a', rows(ds)).stops();
    expect(got.anchors).toHaveLength(1);
    const a = got.anchors[0]!;
    expect([a.day, a.from, a.to]).toEqual(['2026-12-14', t0('2026-12-14') + 23 * H, t0('2026-12-15') + 1.5 * H]);
    expect(a.daysBefore[0]).toBe('2026-12-07');
  });

  it('says a stop running to the end of the newest day held may have gone on', () => {
    const ds = days(8).map((d) => day(d, d === '2026-12-15' ? [stop(d, 20, 23.95)] : []));
    expect(new ShipHistory('a', rows(ds)).stops().anchors[0]!.open).toBe(true);
  });
});

/* ------------------------------------------------------------------ */

const basis = (sourceId: string, dataTime: string): ApiBasis => ({ sourceId, sourceName: sourceId, mode: 'sample', dataTime, obtainedAt: dataTime, stale: false });
const SOURCE: Record<SanctionList, string> = { ofac: 'ofac-sdn', uk: 'uk-sanctions', eu: 'eu-sanctions', un: 'un-sanctions', 'eu-ships': 'eu-ships' };

function listing(list: SanctionList, designated: string | null): SanctionRecord {
  return { list, listId: `${list}-1`, subject: 'vessel', name: 'TEST TANKER', aliases: [], programmes: ['RUSSIA'], designated, updated: null, countries: [], countryCodes: [], places: [], unRef: null, imo: [IMO], companyImo: [], companyIds: [], links: [], wallets: [], websites: [], measures: null, origin: null, legalAct: null, reason: null };
}

function sanctions(recs: SanctionRecord[], heldAt: string): SanctionsIndex {
  const lists = [...new Set(recs.map((r) => r.list))];
  return {
    lists: lists.map((l) => ({ list: l, sourceId: SOURCE[l], name: `${l} list`, basis: basis(SOURCE[l], heldAt), total: 1, bySubject: { vessel: 1 }, sample: true, subset: true })),
    byId: new Map(),
    byImo: new Map([[IMO, recs]]),
    byWallet: new Map(),
    byWebsite: new Map(),
    byUnRef: new Map(),
    byListName: new Map(),
    companies: emptyCompanyIndex(),
    basis: (l) => (lists.includes(l) ? basis(SOURCE[l], heldAt) : null),
  };
}

function data(idx: SanctionsIndex | null): FusionData {
  const h = new ShipHistory('ais-denmark', rows(quiet()));
  return {
    items: h.stops().anchors.map((a) => shipStopItem(a)),
    news: () => [],
    newsHeld: () => 0,
    newsSpan: null,
    explosionSpan: null,
    outageSpan: null,
    sanctions: idx,
    ships: { days: h.days, examined: 1, port: 0, usual: 0, working: 0, unknown: 0, region: null },
    measuredDays: [],
    liveRuns: [],
    countriesNear: (_p, km) => (km >= 25 ? ['DK'] : []),
    countryName: (c) => ({ DK: 'Denmark' })[c] ?? null,
    bases: new Map(),
  };
}

const run = (idx: SanctionsIndex | null) => correlate(data(idx), { rules: ['ship-stop'] });

describe('the sanctions support', () => {
  it('counts a listing dated before the stop: a finding of signals and financial evidence', () => {
    const out = run(sanctions([listing('uk', '2024-11-25')], '2026-12-16T15:17:08.000Z'));
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signals', 'financial']);
    expect(f.headline).toBe('Ship stopped at sea: TEST TANKER, off Denmark');
    expect(f.pieces.find((p) => p.role === 'support')!.counted).toBe(true);
  });

  it('counts an undated listing only when the list held is from 7 days after the stop or less', () => {
    expect(run(sanctions([listing('ofac', null)], '2026-12-16T14:06:12.000Z')).findings).toHaveLength(1);
    const late = run(sanctions([listing('ofac', null)], '2026-12-23T14:06:12.000Z'));
    expect(late.findings).toHaveLength(0);
    expect(late.examined[0]!.without[0]!.reasons[0]).toMatch(/cannot be shown to come before the stop/);
  });

  it('does not count a listing dated after the stop, and says so', () => {
    const out = run(sanctions([listing('uk', '2026-12-16')], '2026-12-16T15:17:08.000Z'));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]).toMatchObject({ anchors: 1, findings: 0 });
  });

  it('makes no finding for a ship on no list held, nor with no list held', () => {
    const none = run(sanctions([], '2026-12-16T15:17:08.000Z'));
    expect(none.findings).toHaveLength(0);
    expect(run(null).examined[0]!.without[0]!.reasons[0]).toBe('No sanctions list is held.');
  });

  it('states its thresholds as the rule states them', () => {
    const rule = run(null).rules.find((r) => r.id === 'ship-stop')!;
    expect(rule.anchor).toContain(`at least ${SHIP_STOP.minSeconds / 3600} hours`);
    expect(rule.anchor).toContain(`within ${SHIP_STOP.usualKm} km on any of the ${SHIP_STOP.daysBefore} days before`);
  });
});
