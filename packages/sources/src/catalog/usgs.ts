import { iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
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
}

type Feature = { id: string; properties: Record<string, unknown>; geometry: { coordinates: number[] } };

const B = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary';

export const usgsEarthquakes = defineSource<QuakeRecord>({
  manifest: {
    id: 'usgs-earthquakes',
    name: 'Earthquakes',
    provider: 'US Geological Survey',
    homepage: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php',
    description: 'Earthquakes worldwide, with magnitude, depth and USGS impact alert level.',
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
    traps: ['Magnitudes and locations are revised: "updated" and the review status change after first publication.'],
  },
  endpoints: [
    { name: 'm45-week', description: 'Magnitude 4.5 and above, past 7 days.', url: `${B}/4.5_week.geojson`, format: 'json', sample: '4.5_week.geojson', newestWithinSeconds: 2 * 86_400 },
    { name: 'significant-month', description: 'Significant earthquakes, past 30 days.', url: `${B}/significant_month.geojson`, format: 'json', sample: 'significant_month.geojson', mayBeEmpty: true },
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
      } satisfies QuakeRecord;
    });
    return { ...c, dataTime: iso(raw.metadata.generated), newest: latest(c.records.map((r) => r.time)), sourceTotal: raw.metadata.count };
  },
});
