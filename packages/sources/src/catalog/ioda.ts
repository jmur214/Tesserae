import { entityId, iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note } from '../framework/normalise';
import { collect, json, num, str } from '../formats';

export interface OutageEvent {
  /** e.g. "country/LA", "asn/12345", "geoasn/32654-US" */
  location: string;
  entityType: string;
  entityCode: string;
  name: string | null;
  start: string;
  end: string;
  durationSeconds: number;
  /** bgp, ping-slash24, merit-nt (telescope), gtr (Google traffic)… */
  datasource: string;
  score: number | null;
  method: string | null;
}

/** What each IODA data source measures, in plain words. */
export const IODA_SIGNALS: Record<string, string> = {
  bgp: 'routing data (BGP)',
  'ping-slash24': 'active probing',
  'merit-nt': 'the network telescope',
  gtr: 'Google traffic',
};

const API = 'https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events';
/** A week holds about 330 country and 1,000 region events. A full page means some were cut off. */
const PAGE = 5_000;

export const ioda = defineSource<OutageEvent>({
  manifest: {
    id: 'ioda',
    name: 'Internet outages',
    provider: 'IODA, Georgia Tech',
    homepage: 'https://ioda.inetintel.cc.gatech.edu/',
    description: 'Internet connectivity drops by country, region and network, from routing, active probing and telescope signals.',
    domains: ['cyber', 'geo'],
    evidenceKind: 'network',
    milestone: 'M1',
    status: 'live',
    hosts: ['api.ioda.inetintel.cc.gatech.edu'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 300, fetchEverySeconds: 900, staleAfterSeconds: 2 * 3_600 },
    licence: {
      name: 'All rights reserved (Georgia Tech Research Corporation)',
      url: 'https://ioda.inetintel.cc.gatech.edu/',
      attribution: 'Outage data: IODA, Georgia Tech.',
      redistribution: 'local-only',
      note: 'Responses state "All Rights Reserved". Captures stay on your machine; Cloudflare Radar backs the offline view.',
    },
    storageClass: 'event',
    defaults: {
      order: 'Oldest first, with no entity filter: a capped request returns only events that began before the window.',
      pagination: 'limit and page; the window silently extends 14 days back to include events already under way.',
    },
    traps: [
      'With no entity type, a 7-day request holds thousands of network-level events; a limit of 500 returned only ones that began before the window. Ask per entity type.',
      'Alerts include "normal" recovery rows, which are not outages.',
      'Times are Unix seconds.',
    ],
  },
  endpoints: (['country', 'region'] as const).map((entityType) => ({
    name: `${entityType}-events`,
    description: `Outage events by ${entityType} in the last 7 days.`,
    url: (ctx: { now: Date }) => {
      const until = Math.floor(ctx.now.getTime() / 1000);
      return `${API}?entityType=${entityType}&from=${until - 7 * 86_400}&until=${until}&limit=${PAGE}`;
    },
    format: 'json' as const,
    sample: `${entityType}-events.json`,
    mayBeEmpty: true,
    pageLimit: PAGE,
  })),
  parse(_endpoint, body) {
    const raw = json<{ data: Record<string, unknown>[] }>(body);
    const c = collect(raw.data ?? [], (e) => {
      const location = str(e.location);
      const start = num(e.start);
      const duration = num(e.duration);
      if (!location || start === null || duration === null) return null;
      const [entityType = '', entityCode = ''] = location.split('/');
      return {
        location,
        entityType,
        entityCode,
        name: str(e.location_name),
        start: iso(start * 1000),
        end: iso((start + duration) * 1000),
        durationSeconds: duration,
        datasource: String(e.datasource ?? 'unknown'),
        score: num(e.score),
        method: str(e.method),
      } satisfies OutageEvent;
    });
    const t = latest(c.records.map((r) => r.end));
    return { ...c, dataTime: t, newest: t };
  },
  normalise(_endpoint, records, ctx) {
    const until = Date.parse(ctx.dataTime ?? ctx.obtainedAt.toISOString());
    return {
      entities: [],
      events: records.map((o) => {
        // An outage still under way ends at the window's edge: the query's "until".
        const ongoing = until - Date.parse(o.end) <= 15 * 60_000;
        const where = o.name ?? o.entityCode;
        return {
          id: eventId('ioda', `${o.location}:${o.datasource}:${Date.parse(o.start) / 1000}`),
          type: 'outage',
          domain: 'geo' as const,
          time: o.start,
          endTime: ongoing ? null : o.end,
          title: `Internet outage in ${where}, seen in ${IODA_SIGNALS[o.datasource] ?? o.datasource}`,
          location: null,
          entities: o.entityType === 'country' && /^[A-Z]{2}$/.test(o.entityCode) ? [entityId('country', o.entityCode)] : [],
          body: {
            entityType: o.entityType,
            entityCode: o.entityCode,
            place: where,
            datasource: o.datasource,
            signal: IODA_SIGNALS[o.datasource] ?? o.datasource,
            score: o.score,
            method: o.method,
            durationSeconds: o.durationSeconds,
            lastSeen: o.end,
            ongoing,
          },
        };
      }),
      links: [],
      complete: true,
    };
  },
  compare(_subject, before, after) {
    // Telescope-only detections are too noisy to journal (see the traps above).
    if (before || after.datasource === 'merit-nt' || after.entityType !== 'country') return [];
    return [note('added', String(after.title), 'routine')];
  },
});
