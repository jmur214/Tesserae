import { latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { collect, json, num, str, toIso } from '../formats';

export interface GdacsRecord {
  eventType: string;
  eventId: number;
  episodeId: number | null;
  name: string;
  alertLevel: 'green' | 'orange' | 'red' | string;
  alertScore: number | null;
  from: string | null;
  to: string | null;
  modified: string | null;
  countries: string | null;
  iso3: string | null;
  lat: number | null;
  lon: number | null;
  severity: string | null;
  isCurrent: boolean;
  url: string | null;
}

export const GDACS_TYPES: Record<string, string> = {
  EQ: 'Earthquake',
  TC: 'Tropical cyclone',
  FL: 'Flood',
  VO: 'Volcano',
  DR: 'Drought',
  WF: 'Wildfire',
  TS: 'Tsunami',
};

type Feature = { properties: Record<string, unknown>; geometry?: { type: string; coordinates?: number[] } };

export const gdacs = defineSource<GdacsRecord>({
  manifest: {
    id: 'gdacs',
    name: 'Disaster alerts',
    provider: 'GDACS (UN and European Commission)',
    homepage: 'https://www.gdacs.org/',
    description: 'Alerts for earthquakes, cyclones, floods, volcanoes, droughts and wildfires, graded by expected humanitarian impact.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'live',
    hosts: ['www.gdacs.org', 'gdacs.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 1_800, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'Free use with attribution',
      url: 'https://www.gdacs.org/About/termsofuse.aspx',
      attribution: 'Alerts: Global Disaster Alert and Coordination System (GDACS).',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: {
      order: 'Unsorted: the list leads with long-running droughts, some starting in 2022.',
      pagination: 'At most 100 per page; pagenumber parameter.',
    },
    traps: [
      'Returns only orange and red alerts unless green is asked for.',
      'Slow: responses can take 20 seconds or more.',
      'Droughts stay "current" for years; sort by modification date, not start date.',
    ],
  },
  endpoints: [
    {
      name: 'events',
      description: 'Current orange and red alerts of every type.',
      url: 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=EQ;TC;FL;VO;DR;WF',
      format: 'json',
      sample: 'events.json',
      newestWithinSeconds: 7 * 86_400,
    },
  ],
  parse(_endpoint, body) {
    const raw = json<{ features: Feature[] }>(body);
    const c = collect(raw.features ?? [], (f) => {
      const p = f.properties;
      const eventId = num(p.eventid);
      const eventType = str(p.eventtype);
      if (eventId === null || !eventType) return null;
      const coords = f.geometry?.type === 'Point' ? f.geometry.coordinates : undefined;
      const sev = (p.severitydata ?? {}) as Record<string, unknown>;
      const url = (p.url ?? {}) as Record<string, unknown>;
      return {
        eventType,
        eventId,
        episodeId: num(p.episodeid),
        name: str(p.name) ?? str(p.eventname) ?? `${eventType} ${eventId}`,
        alertLevel: String(p.alertlevel ?? '').toLowerCase(),
        alertScore: num(p.alertscore),
        from: toIso(p.fromdate),
        to: toIso(p.todate),
        modified: toIso(p.datemodified),
        countries: str(p.country),
        iso3: str(p.iso3),
        lat: coords ? (coords[1] ?? null) : null,
        lon: coords ? (coords[0] ?? null) : null,
        severity: str(sev.severitytext),
        isCurrent: String(p.iscurrent).toLowerCase() === 'true',
        url: str(url.report) ?? str(url.details),
      } satisfies GdacsRecord;
    });
    const newest = latest(c.records.map((r) => r.modified));
    return { ...c, dataTime: newest, newest };
  },
});
