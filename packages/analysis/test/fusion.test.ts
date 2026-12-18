/**
 * The fusion rules at their edges, on small made-up inputs: each test
 * builds only what one rule reads, so the thresholds written in the
 * rules (a surge 3 times the most before, at least 20 events; routine
 * above 10% of days; 25 km past an area's edge) are checked exactly.
 * Real data is checked by the replays and by the server's tests.
 */
import { describe, expect, it } from 'vitest';
import type { ApiBasis } from '@tesserae/core';
import type { HotspotCell, HotspotDay, RfiDay, RfiMeasurement, RfiRegion } from '@tesserae/sources';
import { HOTSPOT_REDUCTION, RFI_REDUCTION } from '@tesserae/sources';
import { clustersOf, correlate, destination, HotspotHistory, km, RadarHistory, radarItems, type AlertItem, type CellItem, type ConflictItem, type Evidence, type FusionData, type HotspotItem, type NewsItem, type OutageItem, type SeismicItem, type Span, type WarningItem } from '../src/fusion';

const DAY = 86_400_000;
const T = '2020-08-04T15:08:18.000Z';
const at = (ms: number) => new Date(Date.parse(T) + ms).toISOString();
const PLACE = { lat: 33.901, lon: 35.519 };

function fusionData(over: { items?: Evidence[]; news?: NewsItem[]; held?: (from: string, to: string) => number; newsFrom?: string; explosionFrom?: string | null; outageFrom?: string | null; near?: string[]; measuredDays?: string[]; hotspots?: HotspotHistory; seismicSpan?: Span; conflictSpan?: Span }): FusionData {
  const news = over.news ?? [];
  const dist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180));
  return {
    items: over.items ?? [],
    news: (p, km, from, to) => news.filter((e) => e.time >= from && e.time < to && dist(p, e.place) <= km),
    newsPoints: (from, to) => news.filter((e) => e.time >= from && e.time < to).map((e) => ({ time: e.time, ...e.place })),
    hotspots: over.hotspots ?? null,
    seismicSpan: over.seismicSpan ?? null,
    conflictSpan: over.conflictSpan ?? null,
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
    expect(out.examined[0]!.without[0]!.reasons).toEqual(['Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.', 'No internet outage data is held.', 'No Bluesky post counts are held.']);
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

/* ------------------------------------------------------------------ */

const D = T.slice(0, 10);
const dayOff = (n: number) => new Date(Date.parse(`${D}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** A day of hotspots: places of 0.01° as [lat, lon, detections], seen at 15:10 UTC. */
function hotDay(day: string, places: [number, number, number][] = []): HotspotDay {
  const cells: HotspotCell[] = places.map(([lat, lon, d]) => [Math.round(lat * 100), Math.round(lon * 100), d, 125, 910, 912]);
  return { day, reduction: HOTSPOT_REDUCTION, files: [], detections: cells.reduce((x, c) => x + c[2], 0), bySatellite: { N20: 1 }, complete: true, cells };
}
let histories = 0;
const history = (days: HotspotDay[]) => {
  const v = `test:${++histories}`;
  return new HotspotHistory('firms', days.map((r) => ({ day: r.day, mode: 'sample' as const, obtainedAt: T, version: v, record: () => r })));
};
/** 61 days held, the last the fire's: hotspots on earlier days where `earlier` puts them. */
function held(fire: [number, number, number][], earlier: Record<number, [number, number, number][]> = {}, from = -60): HotspotDay[] {
  const out: HotspotDay[] = [];
  for (let k = from; k < 0; k++) out.push(hotDay(dayOff(k), earlier[k] ?? []));
  out.push(hotDay(D, fire));
  return out;
}
const FIRE: [number, number, number][] = [
  [33.9, 35.52, 2],
  [33.9, 35.53, 1],
  [33.91, 35.53, 1],
];
function fireItems(h: HotspotHistory): HotspotItem[] {
  return h.days.slice(-3).flatMap((day) =>
    clustersOf(h.record(day)!, 3).map((c) => ({ type: 'hotspot' as const, id: `hotspot:${day}:${c.centre.lat},${c.centre.lon}`, subjectId: null, sourceId: 'firms', kind: 'imagery' as const, time: c.first, endTime: c.last, place: c.centre, label: `${c.detections} thermal hotspots`, url: null, cluster: c })),
  );
}
const FIRST = `${D}T15:10:00.000Z`;
const fromFirst = (ms: number) => new Date(Date.parse(FIRST) + ms).toISOString();
const newsNear = (start: number, count: number, tag: string): NewsItem[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${tag}-${i}`, time: fromFirst(start + i * 60_000), place: { lat: 33.905, lon: 35.53 }, placeName: 'Beirut', title: `report ${tag} ${i}`, url: null }));
const emsc = (ms: number, i: number, place = { lat: 33.95, lon: 35.6 }): SeismicItem =>
  seismic({ id: `event:emsc:${i}`, subjectId: `event:emsc:${i}`, sourceId: 'emsc', time: fromFirst(ms), place, eventType: 'se', typeText: 'suspected explosion', label: 'M2.9 (ml) seismic event, Lebanon' });
const ucdp = (day: string, place = { lat: 33.93, lon: 35.55 }): ConflictItem => ({ type: 'conflict-event', id: `event:ucdp-candidate:${day}`, subjectId: `event:ucdp-candidate:${day}`, sourceId: 'ucdp-candidate', kind: 'published', time: `${day}T00:00:00.000Z`, endTime: null, place, label: '4 deaths near Beirut', url: null, dayStart: day, dayEnd: day, wherePrec: 1, datePrec: 1 });
const fireRule = (over: Parameters<typeof fusionData>[0] & { days: HotspotDay[] }) => {
  const h = history(over.days);
  return correlate(fusionData({ ...over, hotspots: h, items: [...fireItems(h), ...(over.items ?? [])] }), { rules: ['fire'] });
};

describe('fire rule: the anchor', () => {
  it('finds a new fire with a news surge in the 24 hours from 12 hours before it', () => {
    const out = fireRule({ days: held(FIRE), news: newsNear(-HOURS(11), 25, 'after') });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['imagery', 'published']);
    expect(f.headline).toBe('New fire');
    expect(f.place).toBe('33.90° N, 35.53° E');
    expect(f.pieces[0]!.baseRate).toBe('Hotspots within 3 km on 0 of the 60 days before. None within 3 km the day before.');
    expect(f.pieces[1]!.label).toBe('25 news-coded conflict events within 25 km in the 24 hours from 12 hours before the first hotspot');
  });

  it('does not count news that came only before the 12 hours', () => {
    const out = fireRule({ days: held(FIRE), news: newsNear(-HOURS(13), 25, 'before') });
    expect(out.findings).toHaveLength(0);
  });

  it('examines only a fire’s first day: one with hotspots within 3 km the day before continues it', () => {
    const out = fireRule({ days: held(FIRE, { [-1]: [[33.92, 35.55, 1]] }), news: newsNear(-HOURS(11), 25, 'after') });
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.reasons[0]!.text).toBe('Continues hotspots seen within 3 km the day before.');
  });

  it('skips a place with hotspots on more than 10% of the days held, and keeps one at exactly 10%', () => {
    const flare = (ks: number[]) => Object.fromEntries(ks.map((k) => [k, [[33.92, 35.55, 1]] as [number, number, number][]]));
    const news = newsNear(-HOURS(11), 25, 'after');
    const routine = fireRule({ days: held(FIRE, flare([-3, -9, -15, -22, -30, -41, -55])), news });
    expect(routine.findings).toHaveLength(0);
    expect(routine.examined[0]!.without[0]!.reasons[0]).toBe('Routine: hotspots within 3 km on 7 of the 60 days before, as a gas flare or a plant shows.');
    expect(fireRule({ days: held(FIRE, flare([-3, -9, -15, -22, -30, -41])), news }).findings).toHaveLength(1);
  });

  it('does not count hotspots more than 3 km away as the same place', () => {
    const far = Object.fromEntries([-1, -2, -3, -4, -5, -6, -7, -8].map((k) => [k, [[33.9, 35.57, 1]] as [number, number, number][]]));
    expect(fireRule({ days: held(FIRE, far), news: newsNear(-HOURS(11), 25, 'after') }).findings).toHaveLength(1);
  });

  it('cannot judge a fire new with fewer than 30 of the 60 days before held', () => {
    const out = fireRule({ days: held(FIRE, {}, -29), news: newsNear(-HOURS(11), 25, 'after') });
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.reasons[0]!.text).toBe('Whether hotspots recur here is unknown: fewer than 30 of the 60 days before are held.');
  });

  it('needs a second kind: a new fire alone is not a finding', () => {
    const out = fireRule({ days: held(FIRE), seismicSpan: { from: fromFirst(-40 * DAY), to: fromFirst(DAY) }, conflictSpan: { from: `${dayOff(-90)}T00:00:00.000Z`, to: `${dayOff(5)}T00:00:00.000Z` } });
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons[0]).toBe('Nothing of another kind near it in time: fewer than 20 news-coded conflict events within 25 km, no event UCDP places within 10 km and no seismic event within 30 km.');
  });
});

describe('fire rule: researched conflict and seismic events', () => {
  const spans = { seismicSpan: { from: fromFirst(-40 * DAY), to: fromFirst(DAY) }, conflictSpan: { from: `${dayOff(-90)}T00:00:00.000Z`, to: `${dayOff(5)}T00:00:00.000Z` } };

  it('counts an event UCDP places within 10 km on the day', () => {
    const out = fireRule({ days: held(FIRE), items: [ucdp(D)], ...spans });
    expect(out.findings[0]!.kinds).toEqual(['imagery', 'published']);
    expect(fireRule({ days: held(FIRE), items: [ucdp(D, destination({ lat: 33.9, lon: 35.53 }, 11, 90))], ...spans }).findings).toHaveLength(0);
    expect(fireRule({ days: held(FIRE), items: [ucdp(dayOff(2))], ...spans }).findings).toHaveLength(0);
  });

  it('says when UCDP has not yet published the days round it', () => {
    const out = fireRule({ days: held(FIRE), items: [emsc(HOURS(1), 1)], ...spans, conflictSpan: { from: `${dayOff(-90)}T00:00:00.000Z`, to: `${dayOff(-20)}T00:00:00.000Z` } });
    expect(out.findings[0]!.notes).toContain(`UCDP’s events are held only to ${new Date(`${dayOff(-20)}T00:00:00Z`).getUTCDate()} Jul 2020, before the days round it: UCDP publishes a month or more after.`);
  });

  it('counts a seismic event within 30 km from 36 hours before to 12 hours after, with UCDP as three kinds', () => {
    const out = fireRule({ days: held(FIRE), items: [emsc(-HOURS(30), 1), ucdp(D)], ...spans });
    expect(out.findings[0]!.kinds).toEqual(['imagery', 'published', 'signatures']);
    expect(out.findings[0]!.label).toBe('Well corroborated (3 kinds)');
    expect(fireRule({ days: held(FIRE), items: [emsc(HOURS(13), 1)], ...spans }).findings).toHaveLength(0);
    expect(fireRule({ days: held(FIRE), items: [emsc(-HOURS(37), 1)], ...spans }).findings).toHaveLength(0);
  });

  it('does not count a seismic event where EMSC records them on more than 10% of the 30 days before', () => {
    const before = [3, 6, 9, 12].map((d, i) => emsc(-HOURS(36) - d * DAY, i + 10));
    const out = fireRule({ days: held(FIRE), items: [emsc(HOURS(1), 1), ...before], ...spans });
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons).toContain('Seismic events within 30 km are routine: EMSC recorded them on 4 of the 30 days before.');
  });
});

describe('explosion rule: thermal hotspots', () => {
  const near: [number, number, number][] = [[33.92, 35.53, 2]];
  const explosion = (days: HotspotDay[]) => explosionRule({ ...fusionData({ items: [seismic()] }), hotspots: history(days) });

  it('counts hotspots within 5 km from 12 hours before to 36 hours after', () => {
    const out = explosion(held(near));
    expect(out.findings[0]!.kinds).toEqual(['signatures', 'imagery']);
    expect(out.findings[0]!.pieces[1]!.label).toBe('2 thermal hotspots within 5 km, from 12 hours before to 36 hours after');
  });

  it('does not count hotspots at a place that shows hot on more than 10% of the days before', () => {
    const flare = Object.fromEntries([-2, -5, -9, -14, -20, -26, -33].map((k) => [k, near]));
    const out = explosion(held(near, flare));
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons).toContain('Hotspots within 5 km are routine: hotspots came within 3 km of them on 7 of the 60 days before, as a gas flare or a plant does.');
  });

  it('counts only USGS’s catalogue as routine blasting', () => {
    const other = [2, 5, 9, 20].map((d, i) => seismic({ id: `event:emsc:x${i}`, sourceId: 'emsc', eventType: 'ex', time: at(-d * DAY) }));
    const out = explosionRule({ ...fusionData({ items: [seismic(), ...other] }), hotspots: history(held(near)) });
    expect(out.findings).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */

/**
 * Radar interference: one footprint of about 180 by 220 km over Lebanon and
 * Syria, measured by a pass every 5 days. A pass hears the strip of its
 * fifth measurement in the middle sub-swath, or nothing.
 */
const FOOTPRINT: [number, number][] = [
  [35, 35],
  [37, 35],
  [37, 33],
  [35, 33],
];
const stamp = (iso: string) => iso.replace(/[-:]/g, '').slice(0, 15);
/** A day with one product of one pass, starting at 15:10 UTC. */
function rfiDay(day: string, take: number, heard: boolean, region?: RfiRegion): RfiDay {
  const start = `${day}T15:10:00.000Z`;
  const stop = `${day}T15:10:25.000Z`;
  const noise: RfiMeasurement[] = [];
  for (const swath of [1, 2, 3]) for (let i = 0; i < 10; i++) noise.push([swath, 1250 + 2500 * i, heard && swath === 2 && i === 4 ? 1 : 0, 0]);
  const id = `S1A_IW_GRDH_1SDV_${stamp(start)}_${stamp(stop)}_033000_${take.toString(16).toUpperCase().padStart(6, '0')}_ABCD`;
  const product = { id, pass: `S1A:${take.toString(16).toUpperCase().padStart(6, '0')}`, start, stop, corners: FOOTPRINT, pols: ['vv'], mitigation: ['None'], noise };
  return { day, reduction: RFI_REDUCTION, listed: { 'IW/DV': 1 }, ...(region ? { region } : {}), unread: [], products: [product], measurements: noise.length, heard: heard ? 1 : 0, readAt: start };
}
let radarSets = 0;
/** Passes on the given days before the pass judged (day 0, which hears), and any after. */
function radarHistory(quiet: number[], heardBefore: number[] = [], after: { day: number; heard: boolean }[] = [], region?: RfiRegion): RadarHistory {
  const v = `test-radar:${++radarSets}`;
  const days = [...quiet.map((k) => rfiDay(dayOff(k), 100 + k + 50, false, region)), ...heardBefore.map((k) => rfiDay(dayOff(k), 100 + k + 50, true, region)), rfiDay(D, 150, true, region), ...after.map((a) => rfiDay(dayOff(a.day), 200 + a.day, a.heard, region))];
  return new RadarHistory('sentinel1-rfi', days.map((r) => ({ day: r.day, mode: 'sample' as const, obtainedAt: T, version: v, record: () => r })));
}
const QUIET4 = [-20, -15, -10, -5];

describe('radar history: interference new to a place', () => {
  it('finds the cells a pass heard where 4 passes in the 30 days before measured them and heard none', () => {
    const h = radarHistory(QUIET4);
    const got = h.newGroups(D, 4, 30);
    expect(got.groups).toHaveLength(1);
    const g = got.groups[0]!;
    expect(g.pass).toBe('S1A:000096');
    expect(g.quiet).toBe(4);
    expect(g.lastQuiet).toBe(`${dayOff(-5)}T15:10:00.000Z`);
    expect(g.first).toBe(`${D}T15:10:11.250Z`);
    expect(g.later).toEqual({ measured: 0, heard: 0 });
    expect(got.fresh).toBe(g.cells.length);
    expect([got.recurring, got.unknown]).toEqual([0, 0]);
    // The strip's middle lies 45% of the way along the footprint and halfway across.
    expect(km(g.centre, { lat: 34.1, lon: 36 })).toBeLessThan(40);
  });

  it('cannot judge cells measured on only 3 passes before, and does not call recurring interference new', () => {
    const few = radarHistory([-15, -10, -5]).newGroups(D, 4, 30);
    expect(few.groups).toHaveLength(0);
    expect(few.unknown).toBeGreaterThan(0);
    const again = radarHistory(QUIET4, [-12]).newGroups(D, 4, 30);
    expect(again.groups).toHaveLength(0);
    expect(again.recurring).toBeGreaterThan(0);
  });

  it('counts only passes in the 30 days before', () => {
    expect(radarHistory([-35, -15, -10, -5]).newGroups(D, 4, 30).groups).toHaveLength(0);
  });

  it('tells whether later passes heard it again', () => {
    const g = radarHistory(QUIET4, [], [
      { day: 3, heard: true },
      { day: 6, heard: false },
    ]).newGroups(D, 4, 30).groups[0]!;
    expect(g.later).toEqual({ measured: 2, heard: 1 });
  });

  it('in a replay of one place, judges only the cells within its distance: passes further out were not kept', () => {
    const near = radarHistory(QUIET4, [], [], { lat: 34.1, lon: 36, km: 100, hours: [], outside: 0 });
    expect(near.newGroups(D, 4, 30).groups).toHaveLength(1);
    const far = radarHistory(QUIET4, [], [], { lat: 34.1, lon: 38, km: 100, hours: [], outside: 0 });
    expect(far.newGroups(D, 4, 30)).toEqual({ groups: [], fresh: 0, recurring: 0, unknown: 0 });
  });
});

describe('radar rule', () => {
  const items = () => radarItems(radarHistory(QUIET4)).items;
  const HEARD = `${D}T15:10:11.250Z`;
  const fromHeard = (ms: number) => new Date(Date.parse(HEARD) + ms).toISOString();
  const newsOff = (start: number, count: number, tag: string, kmAway: number): NewsItem[] => {
    const p = destination(items()[0]!.place!, kmAway, 45);
    return Array.from({ length: count }, (_, i) => ({ id: `${tag}-${i}`, time: fromHeard(start + i * 60_000), place: p, placeName: null, title: `report ${tag} ${i}`, url: null }));
  };
  const spans = { conflictSpan: { from: `${dayOff(-90)}T00:00:00.000Z`, to: `${dayOff(5)}T00:00:00.000Z` } };
  const radarRule = (over: Parameters<typeof fusionData>[0]) => correlate(fusionData({ near: ['LB'], ...over, items: [...items(), ...(over.items ?? [])] }), { rules: ['radar'] });
  const fighting = (day: string, kmAway = 30) => ucdp(day, destination(items()[0]!.place!, kmAway, 200));

  it('finds new interference with a news surge within 50 km in the 24 hours from 12 hours before the pass, and never says what transmitted', () => {
    const out = radarRule({ news: newsOff(-HOURS(11), 25, 'after', 45) });
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signals', 'published']);
    expect(f.headline).toBe('New radar interference, Lebanon');
    expect(f.place).toMatch(/^Lebanon, 34\.\d° N, 3[56]\.\d° E$/);
    expect(f.pieces[0]!.label).toMatch(/^Sentinel-1A heard interference in (one cell|\d cells) \(about [\d,]+ km²\) where at least 4 passes before heard none$/);
    expect(f.pieces[0]!.timing).toBe(`Heard 4 Aug 2020 15:10 UTC, by Sentinel-1A. A pass listens over a place for well under a minute, every few days: it may have begun any time after the last quiet pass, 30 Jul 2020 15:10 UTC`);
    expect(f.pieces[0]!.baseRate).toBe('Each of its cells was measured on at least 4 passes held in the 30 days before, and none heard anything there. No later pass held has measured these cells yet.');
    expect(f.pieces[1]!.label).toBe('25 news-coded conflict events within 50 km in the 24 hours from 12 hours before the pass');
    expect(JSON.stringify(f)).not.toMatch(/patriot|missile|air.?defen[cs]e|jammer|battery/i);
  });

  it('does not count news beyond 50 km, or before the 12 hours', () => {
    const far = radarRule({ news: newsOff(-HOURS(11), 25, 'after', 55) });
    expect(far.findings).toHaveLength(0);
    expect(far.examined[0]!.without[0]!.reasons[0]).toBe('No news surge: no news-coded conflict event within 50 km in the 24 hours from 12 hours before the pass.');
    // Ten events within 50 km: counted exactly, below the twenty a surge needs.
    const thin = radarRule({ news: newsOff(-HOURS(11), 10, 'after', 45) });
    expect(thin.examined[0]!.without[0]!.reasons[0]).toBe('No news surge: 10 news-coded conflict events within 50 km in the 24 hours from 12 hours before the pass, fewer than the 20 a surge needs.');
    expect(radarRule({ news: newsOff(-HOURS(13), 25, 'before', 10) }).findings).toHaveLength(0);
  });

  it('counts an event UCDP places within 50 km on the day before the pass, where fighting is not routine', () => {
    const out = radarRule({ items: [fighting(dayOff(-1)), ...[-10, -20, -30].map((k) => fighting(dayOff(k)))], ...spans });
    expect(out.findings).toHaveLength(1);
    const piece = out.findings[0]!.pieces.find((p) => p.role === 'support')!;
    expect(piece.baseRate).toBe('UCDP placed events within 50 km on 3 days of the 30 days before.');
    // Four days of the thirty before: routine.
    const routine = radarRule({ items: [fighting(dayOff(-1)), ...[-10, -20, -25, -30].map((k) => fighting(dayOff(k)))], ...spans });
    expect(routine.findings).toHaveLength(0);
    expect(routine.examined[0]!.without[0]!.reasons).toContain('Fighting within 50 km is routine: UCDP placed events there on 4 of the 30 days before.');
    expect(radarRule({ items: [fighting(dayOff(-2))], ...spans }).findings).toHaveLength(0);
    expect(radarRule({ items: [fighting(D, 55)], ...spans }).findings).toHaveLength(0);
  });

  it('needs a second kind: new interference alone is not a finding', () => {
    const out = radarRule({ ...spans });
    expect(out.findings).toHaveLength(0);
    expect(out.examined[0]!.without[0]!.reasons).toEqual([
      'No news surge: no news-coded conflict event within 50 km in the 24 hours from 12 hours before the pass.',
      'No event UCDP places within 50 km on the day of the pass or the day before.',
    ]);
  });
});
