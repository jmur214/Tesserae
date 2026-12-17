/**
 * The European-Mediterranean Seismological Centre's catalogue, through its
 * FDSN event service on SeismicPortal: earthquakes and other seismic events
 * worldwide, with many small events in Europe and round it that USGS does
 * not list. A second seismic source for fusion: an explosion large enough to
 * shake the ground is often recorded, and usually typed an earthquake.
 */
import { latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId } from '../framework/normalise';
import { collect, json, num, str } from '../formats';

export interface EmscRecord {
  /** SeismicPortal's event ID, e.g. 20240918_0000245. */
  id: string;
  time: string;
  updated: string | null;
  lat: number;
  lon: number;
  depthKm: number | null;
  magnitude: number | null;
  magnitudeType: string | null;
  /** Flinn-Engdahl region, as EMSC writes it (upper case). */
  region: string | null;
  /** ISF event type code: certainty, then type (ke known earthquake, se suspected earthquake…). */
  eventType: string | null;
  /** The agency whose solution this is. */
  author: string | null;
}

type Feature = { id?: string; properties: Record<string, unknown> };

const Q = 'https://www.seismicportal.eu/fdsnws/event/1/query';

/** What the ISF codes' letters mean (ISC, "Nomenclature of event types"). */
const CERTAINTY: Record<string, string> = { k: 'known', s: 'suspected', f: 'felt', d: 'damaging', u: 'unknown' };
const TYPE: Record<string, string> = {
  e: 'earthquake',
  a: 'human-made event',
  x: 'explosion',
  f: 'accidental explosion',
  h: 'chemical explosion',
  g: 'controlled explosion',
  j: 'experimental explosion',
  d: 'industrial explosion',
  m: 'mining explosion',
  n: 'nuclear explosion',
  i: 'induced event',
  r: 'rock burst',
  l: 'landslide',
  v: 'volcanic eruption',
  o: 'other event',
  u: 'event',
};

/** "suspected earthquake" for se; the code itself when its letters are not ones the standard lists. */
export function emscTypeText(code: string | null): string {
  if (!code) return 'event, type not given';
  const c = CERTAINTY[code[0] ?? ''];
  const t = TYPE[code[1] ?? ''];
  if (!c || !t || code.length !== 2) return `event typed "${code}"`;
  // Felt, damaging and known all assert the type; only suspected and unknown qualify it.
  return c === 'suspected' ? `suspected ${t}` : c === 'unknown' ? `${t} of unknown certainty` : t;
}

const SMALL = new Set(['and', 'of', 'the', 'off', 'near']);
/** "WESTERN RUSSIA" to "Western Russia". */
export function flinnName(r: string): string {
  return r
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .replace(/-([a-z])/g, (_m, ch: string) => `-${ch.toUpperCase()}`);
}

export function emscTitle(e: Pick<EmscRecord, 'magnitude' | 'magnitudeType' | 'region'>): string {
  const m = e.magnitude === null ? 'Seismic event' : `M${e.magnitude.toFixed(1)}${e.magnitudeType ? ` (${e.magnitudeType})` : ''} seismic event`;
  return e.region ? `${m}, ${flinnName(e.region)}` : m;
}

const iso = (v: string | null) => {
  if (!v) return null;
  const t = Date.parse(v.endsWith('Z') ? v : `${v}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

export const emsc = defineSource<EmscRecord>({
  manifest: {
    id: 'emsc',
    name: 'Seismic events (EMSC)',
    provider: 'European-Mediterranean Seismological Centre',
    homepage: 'https://www.seismicportal.eu/fdsn-wsevent.html',
    description: 'Earthquakes and other seismic events worldwide from the EMSC catalogue, with small events in Europe and round it that USGS does not list. Used by fusion as a second seismic source.',
    domains: ['geo'],
    evidenceKind: 'signatures',
    milestone: 'M6',
    status: 'live',
    hosts: ['www.seismicportal.eu'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 300, fetchEverySeconds: 1_800, staleAfterSeconds: 3 * 3_600 },
    licence: {
      name: 'CC BY 4.0',
      url: 'https://www.emsc-csem.org/about/data-policy',
      attribution: 'Data: European-Mediterranean Seismological Centre (EMSC), SeismicPortal.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'Newest first (orderby=time).', pagination: 'limit and offset; one page of up to 1,000 here.' },
    traps: [
      'Mirroring the whole database is prohibited: only the last 12 hours are fetched, every 30 minutes.',
      'The JSON event type is an ISF code (ke known earthquake, se suspected earthquake, kh chemical explosion…), while the QuakeML for the same event may say only "earthquake": two events coded kh in Serbia in December 2026 read "earthquake, known" in QuakeML. Tesserae shows the code’s meaning and does not use it to call anything an explosion.',
      'A query with no events returns HTTP 204 and no body, not an empty list.',
      'Times carry no zone letter in places; they are UTC.',
    ],
  },
  endpoints: [
    {
      name: 'recent',
      description: 'Every event in the last 12 hours, any magnitude.',
      url: (ctx) => `${Q}?format=json&orderby=time&limit=1000&starttime=${new Date(ctx.now.getTime() - 12 * 3_600_000).toISOString().slice(0, 19)}`,
      format: 'json',
      sample: 'recent.json',
      pageLimit: 1000,
      newestWithinSeconds: 6 * 3_600,
    },
  ],
  parse(_endpoint, body) {
    // No events is HTTP 204 with no body.
    const raw = body.length ? json<{ features: Feature[] }>(body) : { features: [] };
    const c = collect(raw.features ?? [], (f) => {
      const p = f.properties ?? {};
      const id = str(p.unid) ?? str(f.id);
      const time = iso(str(p.time));
      const lat = num(p.lat);
      const lon = num(p.lon);
      if (!id || !time || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      return {
        id,
        time,
        updated: iso(str(p.lastupdate)),
        lat,
        lon,
        // The property, not the geometry: its third coordinate is negative for recent events.
        depthKm: num(p.depth),
        magnitude: num(p.mag),
        magnitudeType: str(p.magtype),
        region: str(p.flynn_region),
        eventType: str(p.evtype),
        author: str(p.auth),
      } satisfies EmscRecord;
    });
    const updated = latest(c.records.map((r) => r.updated ?? r.time));
    return { ...c, dataTime: updated, newest: latest(c.records.map((r) => r.time)) };
  },
  normalise(_endpoint, records) {
    return {
      entities: [],
      events: records.map((e) => ({
        id: eventId('emsc', e.id),
        type: 'seismic',
        domain: 'geo' as const,
        time: e.time,
        endTime: null,
        title: emscTitle(e),
        location: { lat: e.lat, lon: e.lon },
        entities: [],
        body: {
          magnitude: e.magnitude,
          magnitudeType: e.magnitudeType,
          place: e.region ? flinnName(e.region) : null,
          depthKm: e.depthKm,
          eventType: e.eventType,
          eventTypeText: emscTypeText(e.eventType),
          author: e.author,
          url: `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(e.id)}`,
          updated: e.updated,
        },
      })),
      links: [],
    };
  },
});
