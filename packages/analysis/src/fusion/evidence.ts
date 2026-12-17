/**
 * What the correlator reads: stored events, and the GNSS measurements that
 * are kept per day rather than as events, turned into evidence items with a
 * kind, a place and a time. News-coded events are many, so they are counted
 * where a rule asks, not loaded whole.
 */
import type { ApiBasis, EvidenceKind } from '@tesserae/core';
import { EXPLOSION_TYPES, type InterferenceDay, type SampledRun, type TextShape } from '@tesserae/sources';
import { cellToLatLng } from 'h3-js';
import { gnssShare } from '../map-gnss';
import { basisOf, type IntelReader, type StoredEvent } from '../reader';
import { destination as destinationOf, km, type Place } from './geo';

interface Base {
  /** Stable: the stored event's ID, or one made for a measurement. */
  id: string;
  /** What the detail panel opens, or null when there is nothing to open. */
  subjectId: string | null;
  sourceId: string;
  kind: EvidenceKind;
  time: string;
  endTime: string | null;
  place: Place | null;
  label: string;
  /** The original record's page, when it has one. */
  url: string | null;
}

export interface SeismicItem extends Base {
  type: 'seismic';
  magnitude: number | null;
  /** USGS's word: earthquake, explosion, quarry blast… */
  eventType: string;
  pagerAlert: string | null;
  placeName: string | null;
}

export interface WarningItem extends Base {
  type: 'gnss-warning';
  warningId: string;
  shapes: TextShape[];
  regions: string[];
  /** Until when it is known to be in force: its cancellation time, or the newest list that still held it. */
  inForceTo: string;
}

export interface CellItem extends Base {
  type: 'interference';
  cell: string;
  aircraft: number;
  affected: number;
  share: number;
  /** The UTC day for an archive day; null for a live sampling run of minutes. */
  day: string | null;
}

export interface SpoofItem extends Base {
  type: 'spoofing';
  aircraft: number;
  day: string;
}

export interface OutageItem extends Base {
  type: 'outage';
  /** ISO 3166 alpha-2. */
  country: string;
}

export interface AlertItem extends Base {
  type: 'disaster-alert';
  hazard: string;
  alertLevel: string | null;
  /** Earthquake alerts are computed from the seismic reading: not independent of it. */
  derivedFrom: EvidenceKind | null;
}

export interface NewsItem {
  id: string;
  time: string;
  place: Place;
  placeName: string | null;
  title: string;
  url: string | null;
}

export type Evidence = SeismicItem | WarningItem | CellItem | SpoofItem | OutageItem | AlertItem;

export interface Span {
  from: string;
  to: string;
}

/** Everything a rule may read, from the store or from a replay's captured files. */
export interface FusionData {
  items: Evidence[];
  /** News-coded conflict near a place, from (inclusive) to (exclusive). */
  news(place: Place, withinKm: number, from: string, to: string): NewsItem[];
  /** How many news-coded events are held worldwide in a time range: tells a quiet place from missing data. */
  newsHeld(from: string, to: string): number;
  newsSpan: Span | null;
  /** The span the catalogue of explosion-typed seismic events covers. */
  explosionSpan: Span | null;
  /** The span internet outage data covers. */
  outageSpan: Span | null;
  /** Days of aircraft measurements held, and live sampling runs. */
  measuredDays: string[];
  liveRuns: Span[];
  /** ISO codes of the countries with land within a distance of a place. */
  countriesNear(p: Place, withinKm: number): string[];
  countryName(iso2: string): string | null;
  bases: Map<string, ApiBasis>;
}

export interface GeoLookup {
  /** The ISO code of the country whose land holds a point, or null over water. */
  countryIsoAt(lat: number, lon: number): string | null;
  countryName(iso2: string): string | null;
}

type Body = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const numOf = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const DAY = 86_400_000;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * DAY).toISOString();

/** Measured interference counts only where over 10% of at least this many aircraft reported it, as the GNSS layer's strong band. */
export const MEASURED = { minAircraft: 10, minShare: 0.1 };

function seismic(e: StoredEvent<Body>): SeismicItem | null {
  if (!e.location) return null;
  const b = e.body;
  return {
    type: 'seismic',
    id: e.id,
    subjectId: e.id,
    sourceId: e.sourceId,
    kind: e.evidenceKind,
    time: e.time,
    endTime: null,
    place: e.location,
    label: e.title,
    url: str(b.url),
    magnitude: numOf(b.magnitude),
    eventType: str(b.eventType) ?? 'earthquake',
    pagerAlert: str(b.pagerAlert),
    placeName: str(b.place),
  };
}

function cells(d: InterferenceDay, sourceId: string, kind: EvidenceKind): CellItem[] {
  const out: CellItem[] = [];
  for (const [h, aircraft, affected] of d.cells) {
    const share = gnssShare(aircraft, affected);
    if (aircraft < MEASURED.minAircraft || share <= MEASURED.minShare) continue;
    const [lat, lon] = cellToLatLng(h);
    out.push({
      type: 'interference',
      id: `gnss-cell:${d.day}:${h}`,
      subjectId: null,
      sourceId,
      kind,
      time: `${d.day}T00:00:00.000Z`,
      endTime: addDays(`${d.day}T00:00:00.000Z`, 1),
      place: { lat, lon },
      label: `${Math.round(share * 100)}% of ${aircraft} aircraft reported position accuracy dropping from good to poor`,
      url: null,
      cell: h,
      aircraft,
      affected,
      share,
      day: d.day,
    });
  }
  return out;
}

function liveCells(run: SampledRun, sourceId: string, kind: EvidenceKind): CellItem[] {
  const out: CellItem[] = [];
  for (const [h, aircraft, affected] of run.cells) {
    const share = gnssShare(aircraft, affected);
    if (aircraft < MEASURED.minAircraft || share <= MEASURED.minShare) continue;
    const [lat, lon] = cellToLatLng(h);
    out.push({
      type: 'interference',
      id: `gnss-live:${run.started}:${h}`,
      subjectId: null,
      sourceId,
      kind,
      time: run.started,
      endTime: run.ended,
      place: { lat, lon },
      label: `${Math.round(share * 100)}% of ${aircraft} aircraft, sampled live for minutes, reported accuracy dropping from good to poor`,
      url: null,
      cell: h,
      aircraft,
      affected,
      share,
      day: null,
    });
  }
  return out;
}

/** Fallbacks for a reader that cannot query by place: filter what it holds. */
function newsFrom(r: IntelReader): Pick<FusionData, 'news' | 'newsHeld' | 'newsSpan'> {
  if (r.eventsNear && r.eventStats) {
    const stats = r.eventStats('gdelt-events', { type: 'conflict' });
    return {
      news: (p, withinKm, from, to) =>
        r.eventsNear!<Body>('gdelt-events', { lat: p.lat, lon: p.lon, km: withinKm, from, to, type: 'conflict' })
          .filter((e) => e.location && km(p, e.location) <= withinKm)
          .map(newsItem),
      newsHeld: (from, to) => r.eventStats!('gdelt-events', { from, to, type: 'conflict' }).count,
      newsSpan: stats.first && stats.last ? { from: stats.first, to: stats.last } : null,
    };
  }
  const all = r.events<Body>('gdelt-events', { type: 'conflict' }).filter((e) => e.location);
  const times = all.map((e) => e.time).sort();
  return {
    news: (p, withinKm, from, to) => all.filter((e) => e.time >= from && e.time < to && km(p, e.location!) <= withinKm).map(newsItem),
    newsHeld: (from, to) => all.filter((e) => e.time >= from && e.time < to).length,
    newsSpan: times.length ? { from: times[0]!, to: times.at(-1)! } : null,
  };
}

function newsItem(e: StoredEvent<Body>): NewsItem {
  return { id: e.id, time: e.time, place: e.location!, placeName: str(e.body.place), title: e.title, url: str(e.body.url) };
}

/** Points round a place, to find the countries near it from the basemap's land. */
const RINGS = [0, 0.25, 0.5, 0.75, 1];
const BEARINGS = 16;

export function countriesNearBy(geo: GeoLookup): (p: Place, withinKm: number) => string[] {
  return (p, withinKm) => {
    const out = new Set<string>();
    for (const f of RINGS) {
      for (let b = 0; b < (f ? BEARINGS : 1); b++) {
        const q = f ? destinationOf(p, withinKm * f, (360 / BEARINGS) * b) : p;
        const iso = geo.countryIsoAt(q.lat, q.lon);
        if (iso) out.add(iso);
      }
    }
    return [...out].sort();
  };
}

/** Read what the rules need from stored data. */
export function fusionData(r: IntelReader, geo: GeoLookup): FusionData {
  const items: Evidence[] = [];
  const bases = new Map<string, ApiBasis>();
  const base = (id: string) => {
    const s = r.source(id);
    if (s && !bases.has(id)) bases.set(id, basisOf(s));
  };

  // Seismic events, earthquakes and others alike.
  const quakes = r.events<Body>('usgs-earthquakes');
  if (quakes.length) base('usgs-earthquakes');
  for (const e of quakes) {
    const s = seismic(e);
    if (s) items.push(s);
  }
  const expl = r.endpoint('usgs-earthquakes', 'explosions-month');
  const explosionSpan = expl?.covers ?? (expl?.dataTime ? { from: addDays(expl.dataTime, -30), to: expl.dataTime } : null);

  // Warnings of GNSS interference.
  for (const e of r.events<Body>('nga-warnings', { type: 'nav-warning' })) {
    if (e.body.category !== 'gnss') continue;
    base('nga-warnings');
    const shapes = (e.body.shapes as TextShape[] | undefined) ?? [];
    items.push({
      type: 'gnss-warning',
      id: e.id,
      subjectId: e.id,
      sourceId: e.sourceId,
      kind: e.evidenceKind,
      time: e.time,
      endTime: e.endTime,
      place: e.location,
      label: e.title,
      url: null,
      warningId: String(e.body.id ?? e.id),
      shapes,
      regions: Array.isArray(e.body.regions) ? (e.body.regions as string[]) : [],
      inForceTo: e.endTime ?? str(e.body.lastSeen) ?? e.time,
    });
  }

  // Measured interference: archive days and live runs.
  const measuredDays: string[] = [];
  const liveRuns: Span[] = [];
  const hist = r.source('adsb-history');
  const day = r.endpoint<InterferenceDay>('adsb-history', 'day')?.records[0];
  if (hist && day) {
    base('adsb-history');
    measuredDays.push(day.day);
    items.push(...cells(day, hist.id, hist.evidenceKind));
    for (const [k, p] of (day.spoofing?.places ?? []).entries()) {
      items.push({
        type: 'spoofing',
        id: `gnss-spoof:${day.day}:${k}`,
        subjectId: null,
        sourceId: hist.id,
        kind: hist.evidenceKind,
        time: p.from,
        endTime: p.to,
        place: { lat: p.lat, lon: p.lon },
        label: `${p.aircraft} aircraft at cruise height reported standing still here, as spoofed positions do`,
        url: null,
        aircraft: p.aircraft,
        day: day.day,
      });
    }
  }
  const live = r.source('adsb-live');
  const run = r.endpoint<SampledRun>('adsb-live', 'areas')?.records[0];
  if (live && run) {
    base('adsb-live');
    liveRuns.push({ from: run.started, to: run.ended });
    items.push(...liveCells(run, live.id, live.evidenceKind));
  }

  // Internet outages by country.
  let outageSpan = null as Span | null;
  for (const id of ['ioda', 'cloudflare-radar']) {
    const evs = r.events<Body>(id, { type: 'outage' });
    if (!evs.length) continue;
    base(id);
    for (const e of evs) {
      const iso = e.entities.find((x) => x.startsWith('country:'))?.slice(8).toUpperCase() ?? (e.body.entityType === 'country' ? str(e.body.entityCode) : null);
      if (!iso || !/^[A-Z]{2}$/.test(iso)) continue;
      items.push({ type: 'outage', id: e.id, subjectId: e.id, sourceId: id, kind: e.evidenceKind, time: e.time, endTime: e.endTime, place: null, label: e.title, url: null, country: iso });
    }
    const times = evs.map((e) => e.time).sort();
    const src = r.source(id);
    const to = src?.dataTime ?? times.at(-1)!;
    // IODA's endpoint covers the week before its data time.
    const from = addDays(to, -7) < times[0]! ? addDays(to, -7) : times[0]!;
    outageSpan = outageSpan ? { from: from < outageSpan.from ? from : outageSpan.from, to: to > outageSpan.to ? to : outageSpan.to } : { from, to };
  }

  // Disaster alerts: an earthquake alert is computed from the seismic reading.
  for (const e of r.events<Body>('gdacs', { type: 'hazard' })) {
    if (!e.location) continue;
    const quake = e.body.eventType === 'EQ';
    base('gdacs');
    items.push({
      type: 'disaster-alert',
      id: e.id,
      subjectId: e.id,
      sourceId: e.sourceId,
      kind: e.evidenceKind,
      time: e.time,
      endTime: e.endTime,
      place: e.location,
      label: e.title,
      url: str(e.body.url),
      hazard: str(e.body.eventType) ?? '',
      alertLevel: str(e.body.alertLevel),
      derivedFrom: quake ? 'signatures' : null,
    });
  }

  const news = newsFrom(r);
  if (news.newsSpan) base('gdelt-events');

  return {
    items,
    ...news,
    explosionSpan,
    outageSpan,
    measuredDays,
    liveRuns,
    countriesNear: countriesNearBy(geo),
    countryName: geo.countryName,
    bases,
  };
}

export const isExplosion = (t: string) => (EXPLOSION_TYPES as readonly string[]).includes(t);
