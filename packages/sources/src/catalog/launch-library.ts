import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, json, num, str, toIso } from '../formats';

export interface LaunchRecord {
  id: string;
  name: string;
  /** No earlier than: the scheduled time. */
  net: string;
  /** How precise `net` is, as the source states it (Second, Minute, Hour, Day, Month…). */
  netPrecision: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  status: { abbrev: string; name: string };
  provider: string | null;
  rocket: string | null;
  mission: { name: string | null; type: string | null; orbit: string | null; description: string | null };
  pad: { name: string | null; location: string | null; countryCode: string | null; lat: number | null; lon: number | null };
  lastUpdated: string | null;
  webcastLive: boolean;
}

type Row = Record<string, unknown>;
const o = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {});

function toLaunch(r: Row): LaunchRecord | null {
  const id = str(r.id);
  const net = toIso(r.net);
  if (!id || !net) return null;
  const status = o(r.status);
  const mission = o(r.mission);
  const pad = o(r.pad);
  const location = o(pad.location);
  const country = o(pad.country ?? location.country);
  return {
    id,
    name: str(r.name) ?? id,
    net,
    netPrecision: str(o(r.net_precision).name),
    windowStart: toIso(r.window_start),
    windowEnd: toIso(r.window_end),
    status: { abbrev: str(status.abbrev) ?? '?', name: str(status.name) ?? 'Unknown' },
    provider: str(o(r.launch_service_provider).name),
    rocket: str(o(o(r.rocket).configuration).full_name) ?? str(o(o(r.rocket).configuration).name),
    mission: {
      name: str(mission.name),
      type: str(mission.type),
      orbit: str(o(mission.orbit).abbrev),
      description: str(mission.description),
    },
    pad: {
      name: str(pad.name),
      location: str(location.name),
      countryCode: str(country.alpha_2_code),
      lat: num(pad.latitude),
      lon: num(pad.longitude),
    },
    lastUpdated: toIso(r.last_updated),
    webcastLive: r.webcast_live === true,
  };
}

const B = 'https://ll.thespacedevs.com/2.3.0/launches';

export const launchLibrary = defineSource<LaunchRecord>({
  manifest: {
    id: 'launch-library',
    name: 'Launches',
    provider: 'The Space Devs (Launch Library 2)',
    homepage: 'https://thespacedevs.com/llapi',
    description: 'Upcoming and recent orbital launches worldwide.',
    domains: ['space'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'live',
    hosts: ['ll.thespacedevs.com'],
    auth: { kind: 'none', env: [], note: 'Free tier: 15 requests per hour.' },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 1_800, staleAfterSeconds: 12 * 3_600 },
    licence: {
      name: 'Free to use and share; attribution encouraged. Images carry their own licences.',
      url: 'https://thespacedevs.com/llapi',
      attribution: 'Launch data: The Space Devs, Launch Library 2.',
      redistribution: 'bundled',
      note: 'Text fields only; image URLs are not followed.',
    },
    storageClass: 'event',
    defaults: {
      order: 'The plain /launches/ list starts at Sputnik in 1957. /upcoming/ is soonest first; /previous/ newest first.',
      pagination: 'limit and offset; 10 by default.',
    },
    traps: [
      '/launches/upcoming/ includes launches from the past day, so a launch appears in both lists. De-duplicate by ID.',
      'The response shape depends on the mode parameter (list, normal, detailed).',
      'Only version 2.3.0 is supported; the development mirror lags by weeks.',
    ],
  },
  hostPolicies: { 'll.thespacedevs.com': { minIntervalMs: 5_000, maxPerHour: 12 } },
  endpoints: [
    { name: 'upcoming', description: 'Next launches, soonest first.', url: `${B}/upcoming/?limit=30&mode=normal`, format: 'json', sample: 'upcoming.json' },
    { name: 'previous', description: 'Recent launches, newest first.', url: `${B}/previous/?limit=30&mode=normal`, format: 'json', sample: 'previous.json', newestWithinSeconds: 14 * 86_400 },
  ],
  parse(endpoint, body) {
    const raw = json<{ count: number; results: Row[] }>(body);
    const c = collect(raw.results, toLaunch);
    const updated = latest(c.records.map((r) => r.lastUpdated));
    return {
      ...c,
      dataTime: updated,
      newest: endpoint === 'previous' ? latest(c.records.map((r) => r.net)) : updated,
      sourceTotal: raw.count,
    };
  },
  normalise(_endpoint, records) {
    return {
      entities: records.map((l) => ({
        id: entityId('launch', l.id),
        kind: 'launch',
        label: l.name,
        labelRank: 3,
        searchTerms: [l.provider, l.rocket, l.mission.name, l.pad.location].filter((x): x is string => !!x),
        dataTime: l.lastUpdated,
        body: { ...l },
      })),
      events: [],
      links: records.flatMap((l) =>
        l.pad.countryCode && /^[A-Z]{2}$/.test(l.pad.countryCode)
          ? [{ from: entityId('launch', l.id), relation: 'launches-from', to: entityId('country', l.pad.countryCode) }]
          : [],
      ),
    };
  },
  compare(_subject, before, after) {
    const a = after as unknown as LaunchRecord;
    if (!before) {
      return ['Go', 'TBD', 'TBC'].includes(a.status.abbrev) ? [note('added', `Newly listed launch: ${a.name}, no earlier than ${a.net.slice(0, 16).replace('T', ' ')} UTC.`, 'routine')] : [];
    }
    const b = before as unknown as LaunchRecord;
    const out = [];
    if (b.status.abbrev !== a.status.abbrev) {
      const failed = /fail/i.test(a.status.abbrev);
      out.push(
        note(
          'status',
          a.status.abbrev === 'Success' ? `Launched: ${a.name}.` : failed ? `${a.status.name}: ${a.name}.` : `${a.name} is now “${a.status.name}”.`,
          failed ? 'elevated' : 'routine',
          b.status.abbrev,
          a.status.abbrev,
        ),
      );
    }
    const shift = Date.parse(a.net) - Date.parse(b.net);
    if (Math.abs(shift) >= 3_600_000 && !['Success', 'Failure', 'Partial Failure'].includes(a.status.abbrev)) {
      out.push(note('net', `${a.name} moved ${shift > 0 ? 'later' : 'earlier'}, to no earlier than ${a.net.slice(0, 16).replace('T', ' ')} UTC.`, 'routine', b.net, a.net));
    }
    return out;
  },
});
