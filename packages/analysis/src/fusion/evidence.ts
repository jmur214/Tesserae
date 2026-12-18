/**
 * What the correlator reads: stored events, and the GNSS measurements that
 * are kept per day rather than as events, turned into evidence items with a
 * kind, a place and a time. News-coded events are many, so they are counted
 * where a rule asks, not loaded whole.
 */
import type { ApiBasis, EvidenceKind } from '@tesserae/core';
import { EXPLOSION_TYPES, SHIP_GROUP_LABEL, odlStationPage, type BlueskyDay, type WsprDay, type XrsHour, type HotspotDay, type OdlStation, type InterferenceDay, type RfiDay, type SampledRun, type TextShape } from '@tesserae/sources';
import { cellToLatLng } from 'h3-js';
import { gnssShare } from '../map-gnss';
import { basisOf, type IntelReader, type StoredEvent } from '../reader';
import { buildSanctionsIndex, type SanctionsIndex } from '../sanctions';
import { destination as destinationOf, km, type Place } from './geo';
import { clustersOf, HotspotHistory, type Cluster } from './hotspots';
import { MilitaryHistory, type GatheringRule, type MilitaryDayRecord, type MilitaryGroup } from './military';
import { RadarHistory, type RadarGroup } from './radar';
import { SHIP_STOP, ShipHistory, type ShipDayRecord, type StopAnchor } from './ships';
import { RadiationHistory, type OdlDayRecord, type RadiationScan, type RainDayRecord, type RaisedGroup } from './radiation';
import { cutToTenth, flaresIn, highestFlux, subsolar, WsprHistory, type Flare, type FluxMinute } from './propagation';
import { PostHistory } from './social';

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
  /** USGS's word (earthquake, explosion, quarry blast…), or EMSC's ISF code (ke, se…). */
  eventType: string;
  /** The type in words, for EMSC's codes. */
  typeText?: string;
  pagerAlert: string | null;
  placeName: string | null;
}

/** A cluster of thermal hotspots on one UTC day. */
export interface HotspotItem extends Base {
  type: 'hotspot';
  cluster: Cluster;
}

/** An event of deadly organised violence UCDP placed and dated exactly. */
export interface ConflictItem extends Base {
  type: 'conflict-event';
  /** The UTC days it ran, inclusive. */
  dayStart: string;
  dayEnd: string;
  wherePrec: number;
  datePrec: number;
}

/** Cells where a Sentinel-1 pass heard interference new to them. */
export interface RadarItem extends Base {
  type: 'radar';
  group: RadarGroup;
}

export interface MilitaryItem extends Base {
  type: 'military';
  group: MilitaryGroup;
}

export interface ShipStopItem extends Base {
  type: 'ship-stop';
  stop: StopAnchor;
}

/** Radiation stations raised beyond their usual level with no rain near, or beyond what rain does. */
export interface RadiationItem extends Base {
  type: 'radiation';
  group: RaisedGroup;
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

/** A flare at M5 or more in GOES's X-ray flux, placed under the Sun at its peak. */
export interface FlareItem extends Base {
  type: 'flare';
  flare: Flare;
}

export type Evidence = SeismicItem | WarningItem | CellItem | SpoofItem | OutageItem | AlertItem | HotspotItem | ConflictItem | RadarItem | MilitaryItem | ShipStopItem | RadiationItem | FlareItem;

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
  /** Thermal hotspots held per UTC day. */
  hotspots?: HotspotHistory | null;
  /** Radar interference held: its days, and what the passes on the days examined heard, cell by cell. */
  radar?: { days: string[]; fresh: number; recurring: number; unknown: number; region: { lat: number; lon: number; km: number } | null } | null;
  /** Military-flagged aircraft held: their days, and what the cell-blocks with enough of them on the days examined were judged. */
  military?: { days: string[]; judged: number; usual: number; coverage: number; unknown: number; region: { lat: number; lon: number; km: number } | null; most: { day: string; block: number; cell: string; count: number; place: { lat: number; lon: number } } | null } | null;
  /** Ships in Danish waters held: their days, and how the long stops on the days examined were judged. */
  ships?: { days: string[]; examined: number; port: number; usual: number; working: number; unknown: number; region: { lat: number; lon: number; km: number } | null } | null;
  /** The sanctions lists held, by IMO number: read only when a ship's stop is examined. */
  sanctions?: SanctionsIndex | null;
  /** Radiation readings held: their days, the rain days, and how the readings on the days examined were judged. */
  radiation?: { days: string[]; rainDays: string[]; scan: Omit<RadiationScan, 'groups'>; stationsHeld: boolean } | null;
  /** X-ray flux and WSPR's counts held: what judges a flare's fade, and what a quiet stretch held. */
  propagation?: {
    wspr: WsprHistory | null;
    flux: { sourceId: string; from: string; to: string; satellite: number | null; minutes: number; highest: FluxMinute | null } | null;
    flares: number;
  } | null;
  /** Bluesky's post counts held, read round strong earthquakes. */
  posts?: PostHistory | null;
  /** The span EMSC's catalogue covers, for a seismic base rate. */
  seismicSpan?: Span | null;
  /** The span UCDP's researched conflict covers. */
  conflictSpan?: Span | null;
  /** Every news-coded conflict event with a place in a time range, as points: for rules that count news near many places. */
  newsPoints?(from: string, to: string): { time: string; lat: number; lon: number }[];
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

/** "27.12° N, 56.07° E": to the 0.01° hotspots are held at. */
const latLonText = (p: Place) => `${Math.abs(p.lat).toFixed(2)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(2)}° ${p.lon < 0 ? 'W' : 'E'}`;

/** The fire rule examines clusters of at least this many hotspots, on this many of the newest days held. */
export const FIRE_MIN_DETECTIONS = 3;
export const FIRE_EXAMINE_DAYS = 3;

/** The radar rule examines the passes of this many of the newest days held. */
export const RADAR_EXAMINE_DAYS = 3;
/** A cell is new to interference when at least this many passes in the days before measured it and none heard anything there. */
export const RADAR_QUIET = { days: 30, minPasses: 4 };

const MISSION: Record<string, string> = { S1A: 'Sentinel-1A', S1B: 'Sentinel-1B', S1C: 'Sentinel-1C', S1D: 'Sentinel-1D' };
/** "Sentinel-1A" from a pass "S1A:075465". */
export const missionOf = (pass: string) => MISSION[pass.split(':')[0]!] ?? pass.split(':')[0]!;
/** Two significant figures: cells are about 1,770 km² each, and their edges are not where a transmitter is. */
const areaText = (km2: number) => `about ${Number(km2.toPrecision(2)).toLocaleString('en-GB')} km²`;

/** Groups of cells newly heard on the newest days held, as anchors. */
export function radarItems(h: RadarHistory, kind: EvidenceKind = 'signals'): { items: RadarItem[]; fresh: number; recurring: number; unknown: number } {
  const from = h.days.at(-RADAR_EXAMINE_DAYS) ?? h.days[0]!;
  const got = h.newGroups(from, RADAR_QUIET.minPasses, RADAR_QUIET.days);
  const items = got.groups.map(
    (g): RadarItem => ({
      type: 'radar',
      id: `radar:${g.pass}:${g.names[0]}`,
      subjectId: null,
      sourceId: h.sourceId,
      kind,
      time: g.first,
      endTime: g.last,
      place: g.centre,
      label: `${missionOf(g.pass)} heard interference in ${g.cells.length === 1 ? 'one cell' : `${g.cells.length} cells`} (${areaText(g.areaKm2)}) where at least ${g.quiet} passes before heard none`,
      url: null,
      group: g,
    }),
  );
  return { items, fresh: got.fresh, recurring: got.recurring, unknown: got.unknown };
}

/** The gathering rule examines this many of the newest days held: a night's activity runs across midnight UTC. */
export const GATHERING_EXAMINE_DAYS = 2;
/** What makes a cell and block a gathering: see GATHERING_RULE in correlate.ts, which states it. */
export const GATHERING: GatheringRule = { min: 8, factor: 3, daysBefore: 7, coverageFactor: 1.5, coverageSlack: 10 };

const BLOCK_START = ['00:00', '06:00', '12:00', '18:00'];

/** The busiest cell and block on the days examined, with its centre. */
function busiestOf(h: MilitaryHistory): NonNullable<FusionData['military']>['most'] {
  const b = h.busiest(h.days.at(-GATHERING_EXAMINE_DAYS) ?? h.days[0]!);
  if (!b) return null;
  const [lat, lon] = cellToLatLng(b.cell);
  return { ...b, place: { lat, lon } };
}

export function militaryItems(h: MilitaryHistory, kind: EvidenceKind = 'signals'): { items: MilitaryItem[]; judged: number; usual: number; coverage: number; unknown: number } {
  const from = h.days.at(-GATHERING_EXAMINE_DAYS) ?? h.days[0]!;
  const got = h.gatherings(from, GATHERING);
  const items = got.groups.map((g): MilitaryItem => {
    const first = g.aircraft.reduce((t, a) => Math.min(t, a.from), Infinity);
    const last = g.aircraft.reduce((t, a) => Math.max(t, a.to), 0);
    const day0 = Date.parse(`${g.day}T00:00:00Z`);
    return {
      type: 'military',
      id: `military:${g.day}:${g.block}:${g.cells[0]}`,
      subjectId: null,
      sourceId: h.sourceId,
      kind,
      time: new Date(day0 + first * 1000).toISOString(),
      endTime: new Date(day0 + last * 1000).toISOString(),
      place: g.centre,
      label: `${g.count} military-flagged aircraft heard in ${g.cells.length === 1 ? 'one cell' : `${g.cells.length} touching cells`} of about 120 km between ${BLOCK_START[g.block]} and ${g.block === 3 ? '24:00' : BLOCK_START[g.block + 1]} UTC, at least ${GATHERING.factor} times the most there in the same hours of the ${GATHERING.daysBefore} days before`,
      url: null,
      group: g,
    };
  });
  return { items, judged: got.judged, usual: got.usual, coverage: got.coverage, unknown: got.unknown };
}

/** Fallbacks for a reader that cannot query by place: filter what it holds. */
function newsFrom(r: IntelReader): Pick<FusionData, 'news' | 'newsHeld' | 'newsSpan' | 'newsPoints'> {
  if (r.eventsNear && r.eventStats) {
    const stats = r.eventStats('gdelt-events', { type: 'conflict' });
    return {
      newsPoints: r.eventPoints ? (from, to) => r.eventPoints!('gdelt-events', { from, to, type: 'conflict' }) : undefined,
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
    newsPoints: (from, to) => all.filter((e) => e.time >= from && e.time < to).map((e) => ({ time: e.time, lat: e.location!.lat, lon: e.location!.lon })),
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
  // EMSC's catalogue: a second seismic source, read by the fire rule.
  const emsc = r.events<Body>('emsc', { type: 'seismic' });
  if (emsc.length) base('emsc');
  for (const e of emsc) {
    const s = seismic(e);
    if (s) items.push({ ...s, eventType: str(e.body.eventType) ?? '', typeText: str(e.body.eventTypeText) ?? undefined });
  }
  const emscState = r.endpoint('emsc', 'recent');
  const emscTimes = emsc.map((e) => e.time).sort();
  const seismicSpan = emscState?.covers ?? (emscTimes.length && emscState?.dataTime ? { from: emscTimes[0]!, to: emscState.dataTime } : null);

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

  // Researched conflict: UCDP's events placed at an exact place on an exact day.
  const ucdp = r.events<Body>('ucdp-candidate', { type: 'organised-violence' });
  let conflictSpan = null as Span | null;
  if (ucdp.length) {
    base('ucdp-candidate');
    for (const e of ucdp) {
      const wherePrec = numOf(e.body.wherePrec) ?? 9;
      const datePrec = numOf(e.body.datePrec) ?? 9;
      if (!e.location || wherePrec !== 1 || datePrec !== 1) continue;
      items.push({
        type: 'conflict-event',
        id: e.id,
        subjectId: e.id,
        sourceId: e.sourceId,
        kind: e.evidenceKind,
        time: e.time,
        endTime: e.endTime,
        place: e.location,
        label: e.title,
        url: null,
        dayStart: e.time.slice(0, 10),
        dayEnd: (e.endTime ?? e.time).slice(0, 10),
        wherePrec,
        datePrec,
      });
    }
    const days = ucdp.map((e) => (e.endTime ?? e.time).slice(0, 10)).sort();
    const st = r.endpoint('ucdp-candidate', 'candidate');
    conflictSpan = { from: `${ucdp.map((e) => e.time.slice(0, 10)).sort()[0]!}T00:00:00.000Z`, to: st?.dataTime ?? `${days.at(-1)!}T00:00:00.000Z` };
  }

  // Thermal hotspots: clusters on the newest days held start the fire rule.
  let hotspots = null as HotspotHistory | null;
  const hotDays = r.days?.<HotspotDay>('firms', 'hotspots') ?? [];
  if (hotDays.length) {
    base('firms');
    hotspots = new HotspotHistory('firms', hotDays);
    const kind = r.source('firms')?.evidenceKind ?? 'imagery';
    const ids = new Set<string>();
    for (const day of hotspots.days.slice(-FIRE_EXAMINE_DAYS)) {
      const rec = hotspots.record(day);
      if (!rec) continue;
      for (const c of clustersOf(rec, FIRE_MIN_DETECTIONS)) {
        // Two clusters can round to one centre (one round another): the ID stays unique.
        const base = `hotspot:${day}:${c.centre.lat.toFixed(2)},${c.centre.lon.toFixed(2)}`;
        let id = base;
        for (let k = 2; ids.has(id); k++) id = `${base}:${k}`;
        ids.add(id);
        items.push({
          type: 'hotspot',
          id,
          subjectId: null,
          sourceId: 'firms',
          kind,
          time: c.first,
          endTime: c.last,
          place: c.centre,
          label: `${c.detections.toLocaleString('en-GB')} thermal hotspots in ${c.cells.length === 1 ? 'one place' : `${c.cells.length.toLocaleString('en-GB')} places`} of about 1 km, at ${latLonText(c.centre)}`,
          url: null,
          cluster: c,
        });
      }
    }
  }

  // Radar interference: groups of cells newly heard on the newest days held start the radar rule.
  let radar = null as FusionData['radar'];
  const rfiDays = r.days?.<RfiDay>('sentinel1-rfi', 'reports') ?? [];
  if (rfiDays.length) {
    base('sentinel1-rfi');
    const h = new RadarHistory('sentinel1-rfi', rfiDays);
    const got = radarItems(h, r.source('sentinel1-rfi')?.evidenceKind ?? 'signals');
    items.push(...got.items);
    radar = { days: h.days, fresh: got.fresh, recurring: got.recurring, unknown: got.unknown, region: h.region ? { lat: h.region.lat, lon: h.region.lon, km: h.region.km } : null };
  }

  // Military-flagged aircraft: cells and blocks where more gathered than on any of the days before start the gathering rule.
  let military = null as FusionData['military'];
  const milDays = (r.days?.('adsb-history', 'day') ?? []) as MilitaryDayRecord[];
  if (milDays.length) {
    const h = new MilitaryHistory('adsb-history', milDays);
    if (h.days.length) {
      base('adsb-history');
      const got = militaryItems(h, r.source('adsb-history')?.evidenceKind ?? 'signals');
      items.push(...got.items);
      const region = h.region;
      military = { days: h.days, judged: got.judged, usual: got.usual, coverage: got.coverage, unknown: got.unknown, region, most: busiestOf(h) };
    }
  }

  // Ships in Danish waters: long stops by merchant ships where ships seldom stop start the ship-stop rule.
  let ships = null as FusionData['ships'];
  let sanctions = null as SanctionsIndex | null;
  const shipDays = (r.days?.('ais-denmark', 'day') ?? []) as ShipDayRecord[];
  if (shipDays.length) {
    const h = new ShipHistory('ais-denmark', shipDays);
    if (h.days.length) {
      base('ais-denmark');
      const got = h.stops();
      const kind = r.source('ais-denmark')?.evidenceKind ?? 'signals';
      for (const a of got.anchors) items.push(shipStopItem(a, kind));
      ships = { days: h.days, examined: got.examined, port: got.port, usual: got.usual, working: got.working, unknown: got.unknown, region: h.region };
      if (got.anchors.length) {
        sanctions = buildSanctionsIndex(r);
        for (const l of sanctions.lists) base(l.sourceId);
      }
    }
  }

  // Radiation in Germany: stations raised beyond their usual level, with no rain near, start the radiation rule.
  let radiation = null as FusionData['radiation'];
  const odlDays = (r.days?.('bfs-odl', 'day') ?? []) as OdlDayRecord[];
  if (odlDays.length) {
    const stations = (r.endpoint<OdlStation>('bfs-odl', 'stations')?.records ?? []).filter((x): x is OdlStation => !!x && typeof x === 'object' && 'kenn' in x);
    const rainDays = (r.days?.('dwd-rain', 'day') ?? []) as RainDayRecord[];
    const h = new RadiationHistory(stations, odlDays, rainDays);
    if (h.days.length) {
      base('bfs-odl');
      if (h.rainDays.length) base('dwd-rain');
      const { groups, ...scan } = h.scan();
      const kind = r.source('bfs-odl')?.evidenceKind ?? 'signatures';
      for (const g of groups) items.push(radiationItem(g, kind));
      radiation = { days: h.days, rainDays: h.rainDays, scan, stationsHeld: stations.length > 0 };
    }
  }

  // Shortwave fades: flares at M5 or more in the X-ray flux held start the fade rule, and WSPR's counts judge them.
  let propagation = null as FusionData['propagation'];
  const wsprDays = r.days?.<WsprDay>('wspr', 'day') ?? [];
  const wspr = wsprDays.length ? new WsprHistory(wsprDays.map((d) => d.record())) : null;
  if (wspr) base('wspr');
  const flux = fluxHeld(r);
  if (flux) {
    base(flux.sourceId);
    const kind = r.source(flux.sourceId)?.evidenceKind ?? 'signatures';
    const flares = flaresIn(flux.points, flux.satellite);
    for (const f of flares) items.push(flareItem(f, flux.sourceId, kind));
    const times = flux.points.map((p) => p.time).sort();
    propagation = { wspr, flux: { sourceId: flux.sourceId, from: times[0]!, to: times.at(-1)!, satellite: flux.satellite, minutes: flux.points.length, highest: highestFlux(flux.points) }, flares: flares.length };
  } else if (wspr) propagation = { wspr, flux: null, flares: 0 };

  // Posts round strong earthquakes: Bluesky's counts, by language.
  const postDays = r.days?.<BlueskyDay>('bluesky', 'counts') ?? [];
  const posts = postDays.length ? new PostHistory(postDays.map((d) => d.record())) : null;
  if (posts?.days.length) base('bluesky');

  const news = newsFrom(r);
  if (news.newsSpan) base('gdelt-events');

  return {
    items,
    ...news,
    explosionSpan,
    outageSpan,
    hotspots,
    radar,
    military,
    ships,
    sanctions,
    radiation,
    propagation,
    posts,
    seismicSpan,
    conflictSpan,
    measuredDays,
    liveRuns,
    countriesNear: countriesNearBy(geo),
    countryName: geo.countryName,
    bases,
  };
}

/**
 * The long-wave X-ray flux held, minute by minute: of GOES's instrument
 * files (what a replay holds), NOAA's week and NOAA's day, the one that
 * covers the most minutes. A bundled hour of instrument files never hides
 * the week beside it.
 */
function fluxHeld(r: IntelReader): { sourceId: string; satellite: number | null; points: FluxMinute[] } | null {
  const held: { sourceId: string; satellite: number | null; points: FluxMinute[] }[] = [];
  const hours = (r.endpoint<XrsHour>('goes-xrs', 'hour')?.records ?? []).filter((h): h is XrsHour => !!h && Array.isArray((h as XrsHour).minutes));
  if (hours.length) {
    const points = hours.flatMap((h) => h.minutes.flatMap((v, i) => (v === null ? [] : [{ time: new Date(Date.parse(h.hour) + i * 60_000).toISOString(), flux: v }])));
    if (points.length) held.push({ sourceId: 'goes-xrs', satellite: hours[0]!.satellite, points });
  }
  for (const endpoint of ['xray-week', 'xray']) {
    const recs = (r.endpoint<{ kind?: string; energy?: string; time: string; flux: number; satellite: number | null }>('swpc', endpoint)?.records ?? []).filter((x) => x?.kind === 'flux' && x.energy === '0.1-0.8nm' && Number.isFinite(x.flux));
    if (!recs.length) continue;
    const sats = new Map<number | null, number>();
    for (const x of recs) sats.set(x.satellite, (sats.get(x.satellite) ?? 0) + 1);
    const satellite = [...sats].sort((a, b) => b[1] - a[1])[0]![0];
    // Only the primary satellite's minutes: a second one would double every minute.
    held.push({ sourceId: 'swpc', satellite, points: recs.filter((x) => x.satellite === satellite).map((x) => ({ time: x.time, flux: x.flux })) });
  }
  return held.reduce<(typeof held)[number] | null>((m, h) => (!m || h.points.length > m.points.length ? h : m), null);
}

const sci = (v: number) => {
  const e = Math.floor(Math.log10(v));
  return `${cutToTenth(v / 10 ** e).toFixed(1)} × 10${String(e).replace('-', '⁻').replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)]!)} W/m²`;
};
export { sci as fluxText };

/** A flare as evidence: its class, its peak, and how long it stayed at M5 or more. */
export function flareItem(f: Flare, sourceId: string, kind: EvidenceKind = 'signatures'): FlareItem {
  return {
    type: 'flare',
    id: `flare:${f.peak}`,
    subjectId: null,
    sourceId,
    kind,
    time: f.start,
    endTime: f.end,
    place: subsolar(f.peak),
    label: `X-ray flare ${f.cls} measured by GOES${f.satellite ? `-${f.satellite}` : ''}, peaking at ${f.peak.slice(11, 16)} UTC (${sci(f.peakFlux)}), at M5 or more for ${f.minutes} ${f.minutes === 1 ? 'minute' : 'minutes'}`,
    url: null,
    flare: f,
  };
}

const hm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

/** A long stop as evidence: what the ship broadcast, where, and for how long. */
export function shipStopItem(a: StopAnchor, kind: EvidenceKind = 'signals'): ShipStopItem {
  const h = (a.to - a.from) / 3600;
  const name = a.ship.name ?? `IMO ${a.imo}`;
  return {
    type: 'ship-stop',
    id: `ship-stop:${a.imo}:${a.from}`,
    subjectId: null,
    sourceId: 'ais-denmark',
    kind,
    time: new Date(a.from * 1000).toISOString(),
    endTime: new Date(a.to * 1000).toISOString(),
    place: { lat: a.lat, lon: a.lon },
    label: `${name} (IMO ${a.imo}, ${SHIP_GROUP_LABEL[a.group].toLowerCase()}) under 1 knot for ${h.toFixed(1)} hours from ${hm(a.from)} UTC${a.open ? ', to the end of the newest day held' : ''}, where no ship had stopped within ${SHIP_STOP.usualKm} km on the ${a.daysBefore.length} days before`,
    url: null,
    stop: a,
  };
}

const ratioText = (v: number) => `${v.toFixed(1)} times`;

/** Raised stations as evidence: how high, against what, and for how long. */
export function radiationItem(g: RaisedGroup, kind: EvidenceKind = 'signatures'): RadiationItem {
  const top = g.stations[0]!;
  const others = g.stations.length - 1;
  return {
    type: 'radiation',
    id: `radiation:${top.id}:${g.from}`,
    subjectId: null,
    sourceId: 'bfs-odl',
    kind,
    time: g.from,
    endTime: g.to,
    place: { lat: g.lat, lon: g.lon },
    label: `Radiation at ${top.name} ${ratioText(top.ratio)} its usual level (${top.peak.toFixed(3)} against ${top.usual.value.toFixed(3)} µSv/h) for ${top.hours} hours${top.beyondRain ? ', beyond what rain does' : ' with no rain near'}${others ? `, and ${others} ${others === 1 ? 'station' : 'stations'} near it` : ''}`,
    url: odlStationPage(top.kenn),
    group: g,
  };
}

export const isExplosion = (t: string) => (EXPLOSION_TYPES as readonly string[]).includes(t);
