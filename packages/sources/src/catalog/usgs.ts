import { iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note, pagerSeverity } from '../framework/normalise';
import { collect, json, num, str } from '../formats';

export interface QuakeRecord {
  id: string;
  time: string;
  updated: string | null;
  magnitude: number | null;
  magnitudeType: string | null;
  place: string | null;
  title: string;
  lat: number;
  lon: number;
  depthKm: number | null;
  /** USGS PAGER alert level: green, yellow, orange, red. Null when not issued. */
  pagerAlert: string | null;
  tsunami: boolean;
  significance: number | null;
  /** automatic or reviewed */
  reviewStatus: string | null;
  url: string | null;
  /** USGS's own word for what it was: earthquake, explosion, quarry blast… Null when not given. */
  eventType: string | null;
}

type Feature = { id: string; properties: Record<string, unknown>; geometry: { coordinates: number[] } };

const B = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary';
const FDSN = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

/**
 * The types USGS gives to explosions, as opposed to blasting at quarries and
 * mines (typed "quarry blast" or "mining explosion"), which it also records.
 */
export const EXPLOSION_TYPES = ['explosion', 'chemical explosion', 'nuclear explosion', 'accidental explosion', 'industrial explosion', 'experimental explosion'] as const;

/** True for anything USGS does not call an earthquake (null is taken as an earthquake, as the feeds mean). */
export const notEarthquake = (eventType: string | null | undefined) => !!eventType && eventType !== 'earthquake';

/** "M5.1 earthquake, 238 km W of Adak, Alaska". Magnitude to one decimal, as USGS reports it; USGS's type when not an earthquake. */
export function quakeTitle(q: Pick<QuakeRecord, 'magnitude' | 'magnitudeType' | 'place'> & { eventType?: string | null }): string {
  const what = notEarthquake(q.eventType) ? q.eventType! : 'earthquake';
  const m = q.magnitude === null ? what.charAt(0).toUpperCase() + what.slice(1) : `M${q.magnitude.toFixed(1)} ${what}`;
  return q.place ? `${m}, ${q.place}` : m;
}

export const usgsEarthquakes = defineSource<QuakeRecord>({
  manifest: {
    id: 'usgs-earthquakes',
    name: 'Earthquakes',
    provider: 'US Geological Survey',
    homepage: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php',
    description: 'Earthquakes worldwide, with magnitude, depth and USGS impact alert level, and the seismic events USGS types as explosions.',
    domains: ['geo'],
    evidenceKind: 'signatures',
    milestone: 'M1',
    status: 'live',
    hosts: ['earthquake.usgs.gov'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 60, fetchEverySeconds: 300, staleAfterSeconds: 3_600 },
    licence: {
      name: 'US government work (public domain)',
      url: 'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits',
      attribution: 'Data: US Geological Survey.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'Newest first.', pagination: 'None: fixed windows (hour, day, week, month).' },
    traps: [
      'Magnitudes and locations are revised: "updated" and the review status change after first publication.',
      'Not everything is an earthquake: the "type" property says explosion, quarry blast and more. Most explosions are blasting at a few mines, typed "explosion" by the local network.',
    ],
  },
  endpoints: [
    { name: 'm45-week', description: 'Magnitude 4.5 and above, past 7 days.', url: `${B}/4.5_week.geojson`, format: 'json', sample: '4.5_week.geojson', newestWithinSeconds: 2 * 86_400 },
    { name: 'significant-month', description: 'Significant earthquakes, past 30 days.', url: `${B}/significant_month.geojson`, format: 'json', sample: 'significant_month.geojson', mayBeEmpty: true },
    {
      name: 'explosions-month',
      description: 'Seismic events typed as explosions, past 30 days, any magnitude: for fusion, and to tell blasting that recurs from an explosion that does not.',
      url: (ctx) => `${FDSN}?format=geojson&orderby=time&eventtype=${EXPLOSION_TYPES.map(encodeURIComponent).join(',')}&starttime=${new Date(ctx.now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10)}`,
      format: 'json',
      sample: 'explosions_month.geojson',
      mayBeEmpty: true,
    },
  ],
  parse(_endpoint, body) {
    const raw = json<{ metadata: { generated: number; count: number }; features: Feature[] }>(body);
    const c = collect(raw.features, (f) => {
      const p = f.properties;
      const [lon, lat, depth] = f.geometry?.coordinates ?? [];
      const time = num(p.time);
      if (!f.id || time === null || lat === undefined || lon === undefined) return null;
      const updated = num(p.updated);
      return {
        id: f.id,
        time: iso(time),
        updated: updated === null ? null : iso(updated),
        magnitude: num(p.mag),
        magnitudeType: str(p.magType),
        place: str(p.place),
        title: str(p.title) ?? f.id,
        lat,
        lon,
        depthKm: depth ?? null,
        pagerAlert: str(p.alert),
        tsunami: p.tsunami === 1,
        significance: num(p.sig),
        reviewStatus: str(p.status),
        url: str(p.url),
        eventType: str(p.type),
      } satisfies QuakeRecord;
    });
    return { ...c, dataTime: iso(raw.metadata.generated), newest: latest(c.records.map((r) => r.time)), sourceTotal: raw.metadata.count };
  },
  normalise(_endpoint, records) {
    return {
      entities: [],
      events: records.map((q) => ({
        id: eventId('usgs-earthquakes', q.id),
        type: notEarthquake(q.eventType) ? 'seismic-other' : 'earthquake',
        domain: 'geo' as const,
        time: q.time,
        endTime: null,
        title: quakeTitle(q),
        location: { lat: q.lat, lon: q.lon },
        entities: [],
        body: {
          magnitude: q.magnitude,
          magnitudeType: q.magnitudeType,
          place: q.place,
          depthKm: q.depthKm,
          pagerAlert: q.pagerAlert,
          tsunamiFlag: q.tsunami,
          significance: q.significance,
          reviewStatus: q.reviewStatus,
          url: q.url,
          updated: q.updated,
          eventType: q.eventType,
        },
      })),
      links: [],
    };
  },
  compare(_subject, before, after) {
    const pager = (v: unknown) => (typeof v === 'string' ? v : null);
    if (!before) return [note('added', String(after.title), pagerSeverity(pager(after.pagerAlert)))];
    const out = [];
    if (pager(before.pagerAlert) !== pager(after.pagerAlert) && after.pagerAlert) {
      out.push(note('pagerAlert', `USGS PAGER alert for ${String(after.title)} is now ${String(after.pagerAlert)}.`, pagerSeverity(pager(after.pagerAlert)), before.pagerAlert, after.pagerAlert));
    }
    const bm = Number(before.magnitude);
    const am = Number(after.magnitude);
    if (Number.isFinite(bm) && Number.isFinite(am) && Math.abs(am - bm) >= 0.3) {
      out.push(note('magnitude', `Magnitude revised from ${bm.toFixed(1)} to ${am.toFixed(1)}: ${String(after.place ?? '')}.`, 'routine', bm, am));
    }
    return out;
  },
});
