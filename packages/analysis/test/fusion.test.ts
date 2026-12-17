/**
 * The fusion rules at their edges, on small made-up inputs: each test
 * builds only what one rule reads, so the thresholds written in the
 * rules (a surge 3 times the most before, at least 20 events; routine
 * above 10% of days; 25 km past an area's edge) are checked exactly.
 * Real data is checked by the replays and by the server's tests.
 */
import { describe, expect, it } from 'vitest';
import type { ApiBasis } from '@tesserae/core';
import { correlate, destination, type AlertItem, type CellItem, type Evidence, type FusionData, type NewsItem, type OutageItem, type SeismicItem, type WarningItem } from '../src/fusion';

const DAY = 86_400_000;
const T = '2020-08-04T15:08:18.000Z';
const at = (ms: number) => new Date(Date.parse(T) + ms).toISOString();
const PLACE = { lat: 33.901, lon: 35.519 };

function fusionData(over: { items?: Evidence[]; news?: NewsItem[]; held?: (from: string, to: string) => number; newsFrom?: string; explosionFrom?: string | null; outageFrom?: string | null; near?: string[]; measuredDays?: string[] }): FusionData {
  const news = over.news ?? [];
  const dist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180));
  return {
    items: over.items ?? [],
    news: (p, km, from, to) => news.filter((e) => e.time >= from && e.time < to && dist(p, e.place) <= km),
    newsHeld: over.held ?? (() => 1000),
    newsSpan: { from: over.newsFrom ?? at(-8 * DAY), to: at(2 * DAY) },
    explosionSpan: over.explosionFrom === null ? null : { from: over.explosionFrom ?? at(-31 * DAY), to: at(DAY) },
    outageSpan: over.outageFrom === null || over.outageFrom === undefined ? null : { from: over.outageFrom, to: at(DAY) },
    measuredDays: over.measuredDays ?? [],
    liveRuns: [],
    countriesNear: () => over.near ?? [],
    countryName: (c) => ({ VU: 'Vanuatu', LB: 'Lebanon' })[c] ?? null,
    bases: new Map<string, ApiBasis>(),
  };
}

const seismic = (over: Partial<SeismicItem> = {}): SeismicItem => ({
  type: 'seismic',
  id: 'event:usgs-earthquakes:a',
  subjectId: 'event:usgs-earthquakes:a',
  sourceId: 'usgs-earthquakes',
  kind: 'signatures',
  time: T,
  endTime: null,
  place: PLACE,
  label: 'M3.3 explosion',
  url: null,
  magnitude: 3.3,
  eventType: 'explosion',
  pagerAlert: null,
  placeName: null,
  ...over,
});

/** `count` events from `start`, one a minute, a few hundred metres from the place. */
const newsAt = (start: number, count: number, tag: string): NewsItem[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${tag}-${i}`, time: at(start + i * 60_000), place: { lat: PLACE.lat + 0.003, lon: PLACE.lon }, placeName: 'Beirut', title: `report ${tag} ${i}`, url: null }));

const explosionRule = (d: FusionData) => correlate(d, { rules: ['explosion'] });

describe('explosion rule: news surge', () => {
  it('finds a surge of 20 against at most 6 in any 24 hours before', () => {
    const out = explosionRule(fusionData({ items: [seismic()], news: [...newsAt(-3 * DAY, 6, 'before'), ...newsAt(HOURS(1), 20, 'after')] }));
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signatures', 'published']);
    expect(f.label).toBe('Corroborated (2 kinds)');
    expect(f.says).not.toMatch(/caused/);
    const surge = f.pieces.find((p) => p.kind === 'published')!;
    expect(surge.label).toBe('20 news-coded conflict events within 25 km in the 24 hours after');
    expect(surge.baseRate).toBe('At most 6 in any 24 hours of the 7 days before; 0 in a typical 24 hours.');
  });

  it('needs 3 times the most before: 20 against 7 is no surge', () => {
    const out = explosionRule(fusionData({ items: [seismic()], news: [...newsAt(-3 * DAY, 7, 'before'), ...newsAt(HOURS(1), 20, 'after')] }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons.join(' ')).toMatch(/No news surge: 20 news-coded conflict events .* at most 7/);
  });

  it('needs at least 20 even where it was quiet before', () => {
    expect(explosionRule(fusionData({ items: [seismic()], news: newsAt(HOURS(1), 19, 'after') })).findings).toHaveLength(0);
    expect(explosionRule(fusionData({ items: [seismic()], news: newsAt(HOURS(1), 20, 'after') })).findings).toHaveLength(1);
  });

  it('cannot judge a surge with fewer than 7 days of news before it', () => {
    const out = explosionRule(fusionData({ items: [seismic()], news: newsAt(HOURS(1), 400, 'after'), newsFrom: at(-6 * DAY) }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.reasons[0]!.text).toBe('A news surge cannot be judged: fewer than 7 days of news-coded events are held before it.');
  });

  it('cannot judge a surge across a gap in the news held', () => {
    const gap = at(-3 * DAY);
    const held = (from: string) => (from === gap ? 300 : 1000);
    const out = explosionRule(fusionData({ items: [seismic()], news: newsAt(HOURS(1), 400, 'after'), held }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons[0]).toMatch(/missing or thin for the 24 hours from 1 Aug 2020 15:08 UTC/);
  });
});

function HOURS(h: number) {
  return h * 3_600_000;
}

describe('explosion rule: routine places', () => {
  const blast = (daysBefore: number, i: number): SeismicItem => seismic({ id: `event:usgs-earthquakes:b${i}`, subjectId: null, time: at(-daysBefore * DAY), place: destination(PLACE, 6, 90) });

  it('skips a place where explosions came on more than 10% of the 30 days before', () => {
    const out = explosionRule(fusionData({ items: [seismic(), blast(2, 1), blast(5, 2), blast(9, 3), blast(20, 4)], news: newsAt(HOURS(1), 400, 'after') }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons[0]).toBe('Routine: explosion-typed events within 10 km on 4 of the 30 days before, as blasting at a mine or quarry recurs.');
  });

  it('keeps one where they came on 3 of 30 days, exactly 10%', () => {
    const out = explosionRule(fusionData({ items: [seismic(), blast(2, 1), blast(5, 2), blast(9, 3)], news: newsAt(HOURS(1), 400, 'after') }));
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]!.pieces[0]!.baseRate).toBe('Explosion-typed events within 10 km on 3 days of the 30 days before.');
  });

  it('does not count explosions beyond 10 km', () => {
    const far = (d: number, i: number) => ({ ...blast(d, i), place: destination(PLACE, 11, 90) });
    expect(explosionRule(fusionData({ items: [seismic(), far(2, 1), far(5, 2), far(9, 3), far(20, 4)], news: newsAt(HOURS(1), 400, 'after') })).findings).toHaveLength(1);
  });

  it('cannot tell routine from rare with fewer than 7 days of the catalogue', () => {
    const out = explosionRule(fusionData({ items: [seismic()], news: newsAt(HOURS(1), 400, 'after'), explosionFrom: at(-6 * DAY) }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.reasons[0]!.text).toMatch(/^Whether explosions recur here is unknown/);
  });
});

describe('strong-earthquake rule', () => {
  const quake = seismic({ eventType: 'earthquake', magnitude: 6.3, label: 'M6.3 earthquake' });
  const alert: AlertItem = {
    type: 'disaster-alert',
    id: 'event:gdacs:EQ-1',
    subjectId: 'event:gdacs:EQ-1',
    sourceId: 'gdacs',
    kind: 'published',
    time: at(HOURS(1)),
    endTime: null,
    place: destination(PLACE, 40, 0),
    label: 'Orange earthquake alert',
    url: null,
    hazard: 'EQ',
    alertLevel: 'Orange',
    derivedFrom: 'signatures',
  };
  const outage = (ms: number, i = 0): OutageItem => ({ type: 'outage', id: `event:ioda:o${i}`, subjectId: null, sourceId: 'ioda', kind: 'network', time: at(ms), endTime: null, place: null, label: 'Internet outage, Lebanon', url: null, country: 'LB' });
  const quakeRule = (d: FusionData) => correlate(d, { rules: ['strong-earthquake'] });

  it('makes no finding from a quake and its own GDACS alert', () => {
    const out = quakeRule(fusionData({ items: [quake, alert] }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons).toEqual(['Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.', 'No internet outage data is held.']);
  });

  it('counts an outage nearby in the 12 hours after, and shows the alert without counting it', () => {
    const out = quakeRule(fusionData({ items: [quake, alert, outage(HOURS(2))], outageFrom: at(-40 * DAY), near: ['LB'] }));
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signatures', 'network']);
    const shown = f.pieces.find((p) => p.basis.sourceId === 'gdacs')!;
    expect(shown.counted).toBe(false);
    expect(shown.notCounted).toMatch(/seismic reading/);
    expect(f.pieces.find((p) => p.kind === 'network')!.baseRate).toBe('Outages in Lebanon began on 0 days of the 30 days before.');
  });

  it('does not count an outage after 12 hours, or where outages are routine', () => {
    expect(quakeRule(fusionData({ items: [quake, outage(HOURS(13))], outageFrom: at(-40 * DAY), near: ['LB'] })).findings).toHaveLength(0);
    const routine = [1, 3, 8, 15].map((d, i) => outage(-d * DAY, i + 1));
    const out = quakeRule(fusionData({ items: [quake, outage(HOURS(2)), ...routine], outageFrom: at(-40 * DAY), near: ['LB'] }));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons).toContain('Outages are routine in Lebanon: they began on 4 of the 30 days before.');
  });

  it('ignores an earthquake below magnitude 6 with no PAGER alert', () => {
    expect(quakeRule(fusionData({ items: [{ ...quake, magnitude: 5.9 }, outage(HOURS(2))], outageFrom: at(-40 * DAY), near: ['LB'] })).examined[0]!.anchors).toBe(0);
    expect(quakeRule(fusionData({ items: [{ ...quake, magnitude: 5.9, pagerAlert: 'yellow' }, outage(HOURS(2))], outageFrom: at(-40 * DAY), near: ['LB'] })).findings).toHaveLength(1);
  });
});

describe('GNSS warning rule', () => {
  const DAY0 = '2026-12-15';
  const square: [number, number][] = [
    [25, 56],
    [25, 57],
    [26, 57],
    [26, 56],
  ];
  const warning: WarningItem = {
    type: 'gnss-warning',
    id: 'event:nga-warnings:TEST',
    subjectId: 'event:nga-warnings:TEST',
    sourceId: 'nga-warnings',
    kind: 'published',
    time: '2026-03-03T16:47:00.000Z',
    endTime: null,
    place: { lat: 25.5, lon: 56.5 },
    label: 'GNSS interference',
    url: null,
    warningId: 'TEST',
    shapes: [{ part: null, kind: 'area', points: square, radiusNm: null, text: '', when: null }],
    regions: ['Gulf of Oman'],
    inForceTo: '2026-12-15T14:45:00.000Z',
  };
  const cell = (place: { lat: number; lon: number }, day = DAY0): CellItem => ({ type: 'interference', id: `gnss-cell:${day}:${place.lat}`, subjectId: null, sourceId: 'adsb-history', kind: 'signals', time: `${day}T00:00:00.000Z`, endTime: `${day}T23:59:59.999Z`, place, label: 'cell', url: null, cell: 'x', aircraft: 40, affected: 10, share: 0.25, day });
  const gnssRule = (items: Evidence[]) => correlate(fusionData({ items: [warning, ...items], measuredDays: [DAY0] }), { rules: ['gnss-warning'] });

  it('counts interference inside the area or up to 25 km past its edge', () => {
    expect(gnssRule([cell({ lat: 25.5, lon: 56.5 })]).findings[0]!.pieces[1]!.distanceKm).toBe(0);
    expect(gnssRule([cell(destination({ lat: 25.5, lon: 57 }, 24, 90))]).findings).toHaveLength(1);
    expect(gnssRule([cell(destination({ lat: 25.5, lon: 57 }, 26, 90))]).findings).toHaveLength(0);
  });

  it('counts it only while the warning was in force', () => {
    expect(gnssRule([cell({ lat: 25.5, lon: 56.5 }, '2026-12-16')]).findings).toHaveLength(0);
    expect(gnssRule([cell({ lat: 25.5, lon: 56.5 }, '2026-03-02')]).findings).toHaveLength(0);
  });

  it('says why when nothing was measured', () => {
    const out = gnssRule([cell(destination({ lat: 25.5, lon: 57 }, 60, 90))]);
    expect(out.examined[0]!.without[0]!.reasons[0]).toBe('No interference over 10% was measured within the warning’s reach while it was in force; the nearest such cell was 60 km from it.');
  });
});
