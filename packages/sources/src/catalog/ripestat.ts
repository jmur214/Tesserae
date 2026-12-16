/**
 * RIPEstat: routing and registry facts about an address, a range or a
 * network, from RIPE NCC's routing collectors (RIS) and the registries.
 *
 * A lookup service, not a feed: it is asked about one particular resource,
 * so RIPE NCC learns what is being looked at. It is never asked while
 * local-only is on, and it is only asked when a person presses the button.
 * Asking RIPEstat about an address does not contact that address.
 *
 * Its terms do not allow redistribution, so captures stay in local-samples
 * and CI tests the parser from shape fixtures.
 *
 * Times in RIPEstat responses carry no zone. They are UTC, as its
 * documentation states and as the response's own "time" matches its Date
 * header.
 */
import { defineSource } from '../framework/define';
import { collect, json } from '../formats';

export const RIPESTAT_BASE = 'https://stat.ripe.net/data';

export interface RipeOrigin {
  asn: number;
  holder: string | null;
}

export interface RipePrefixOverview {
  call: 'prefix-overview';
  /** The resource RIPEstat answered for: an announced prefix where it aligned an address to one. */
  resource: string;
  announced: boolean;
  /** RIPEstat moved to the covering announced prefix because the one asked for is not announced itself. */
  lessSpecific: boolean;
  origins: RipeOrigin[];
  /** The registry block the resource sits in, as RIPEstat describes it: "APNIC (Status: ALLOCATED)". */
  block: { resource: string; desc: string } | null;
  queryTime: string | null;
  messages: string[];
}

export interface RipeRoutingStatus {
  call: 'routing-status';
  resource: string;
  firstSeen: { prefix: string; origin: number | null; time: string } | null;
  lastSeen: { prefix: string; origin: number | null; time: string } | null;
  /** RIS full-feed peers that see it, of all of them (IPv4 for an address or range, both for a network). */
  visibility: { v4: { seeing: number; total: number } | null; v6: { seeing: number; total: number } | null };
  /** Networks announcing it, with the registries holding a route object for each. */
  origins: { asn: number; routeObjects: string[] }[];
  /** For a network: how much address space it announces. */
  announcedSpace: { v4Prefixes: number; v4Addresses: number; v6Prefixes: number } | null;
  neighbours: number | null;
  queryTime: string | null;
  messages: string[];
}

export interface RipeAsOverview {
  call: 'as-overview';
  asn: number;
  holder: string | null;
  announced: boolean;
  block: { resource: string; desc: string } | null;
  queryTime: string | null;
  messages: string[];
}

export type RipeRecord = RipePrefixOverview | RipeRoutingStatus | RipeAsOverview;

/** RIPEstat writes UTC without a zone. */
function utc(t: unknown): string | null {
  if (typeof t !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(t)) return null;
  const iso = /(Z|[+-]\d{2}:?\d{2})$/.test(t) ? t : `${t}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function block(v: unknown): { resource: string; desc: string } | null {
  const b = obj(v);
  const resource = str(b.resource);
  const desc = str(b.desc);
  return resource && desc ? { resource, desc } : null;
}

function messages(raw: Record<string, unknown>): string[] {
  return arr(raw.messages)
    .map((m) => (Array.isArray(m) ? str(m[1]) : null))
    .filter((m): m is string => m !== null);
}

function seen(v: unknown): RipeRoutingStatus['firstSeen'] {
  const s = obj(v);
  const prefix = str(s.prefix);
  const time = utc(s.time);
  return prefix && time ? { prefix, origin: num(s.origin), time } : null;
}

function visibility(v: unknown): { seeing: number; total: number } | null {
  const o = obj(v);
  const seeing = num(o.ris_peers_seeing);
  const total = num(o.total_ris_peers);
  return seeing !== null && total ? { seeing, total } : null;
}

function parseCall(call: string, raw: Record<string, unknown>): RipeRecord | null {
  if (raw.status !== 'ok') return null;
  const d = obj(raw.data);
  const msgs = messages(raw);
  if (call === 'prefix-overview') {
    const resource = str(d.resource);
    if (!resource) return null;
    return {
      call,
      resource,
      announced: d.announced === true,
      lessSpecific: d.is_less_specific === true,
      origins: arr(d.asns)
        .map((a) => ({ asn: num(obj(a).asn), holder: str(obj(a).holder) }))
        .filter((a): a is RipeOrigin => a.asn !== null),
      block: block(d.block),
      queryTime: utc(d.query_time),
      messages: msgs,
    };
  }
  if (call === 'routing-status') {
    const resource = str(d.resource) ?? seen(d.last_seen)?.prefix ?? null;
    if (!resource) return null;
    const vis = obj(d.visibility);
    const space = obj(d.announced_space);
    const v4 = obj(space.v4);
    const v6 = obj(space.v6);
    return {
      call,
      resource,
      firstSeen: seen(d.first_seen),
      lastSeen: seen(d.last_seen),
      visibility: { v4: visibility(vis.v4), v6: visibility(vis.v6) },
      origins: arr(d.origins)
        .map((o) => ({ asn: num(obj(o).origin), routeObjects: arr(obj(o).route_objects).map(str).filter((x): x is string => x !== null) }))
        .filter((o): o is { asn: number; routeObjects: string[] } => o.asn !== null),
      announcedSpace: d.announced_space ? { v4Prefixes: num(v4.prefixes) ?? 0, v4Addresses: num(v4.ips) ?? 0, v6Prefixes: num(v6.prefixes) ?? 0 } : null,
      neighbours: num(d.observed_neighbours),
      queryTime: utc(d.query_time) ?? seen(d.last_seen)?.time ?? null,
      messages: msgs,
    };
  }
  if (call === 'as-overview') {
    const asn = num(d.resource);
    if (asn === null) return null;
    return {
      call,
      asn,
      holder: str(d.holder),
      announced: d.announced === true,
      block: block(d.block),
      queryTime: utc(d.query_endtime) ?? utc(d.query_starttime),
      messages: msgs,
    };
  }
  return null;
}

/** Which data call an endpoint, or a lookup, uses. */
const CALL: Record<string, string> = {
  'prefix-overview': 'prefix-overview',
  'routing-status': 'routing-status',
  'as-overview': 'as-overview',
  'as-routing-status': 'routing-status',
};

/**
 * The requests one lookup makes: two for an address or range, two for a
 * network. RIPEstat allows 8 at once from one address; a lookup makes them
 * one after the other. No `sourceapp` is sent: RIPE asks for one only from
 * regular, heavy use, and it would name this app to RIPE with every lookup.
 */
export function ripestatRequests(kind: 'ip' | 'cidr' | 'asn', resource: string): { endpoint: string; url: string }[] {
  const q = encodeURIComponent(kind === 'asn' ? `AS${resource.replace(/^AS/i, '')}` : resource);
  const at = (call: string) => `${RIPESTAT_BASE}/${call}/data.json?resource=${q}`;
  return kind === 'asn'
    ? [
        { endpoint: 'as-overview', url: at('as-overview') },
        { endpoint: 'as-routing-status', url: at('routing-status') },
      ]
    : [
        { endpoint: 'prefix-overview', url: at('prefix-overview') },
        { endpoint: 'routing-status', url: at('routing-status') },
      ];
}

/** The example resources captured for tests: an address on the bundled C2 list and the network that announces it. */
const EXAMPLE_IP = '1.117.74.144';
const EXAMPLE_ASN = '45090';

export const ripestat = defineSource<RipeRecord>({
  manifest: {
    id: 'ripestat',
    name: 'RIPEstat',
    provider: 'RIPE NCC',
    homepage: 'https://stat.ripe.net/',
    description:
      'Routing and registry facts about one address, range or network, asked for on demand: which networks announce it, since when, how widely the routing collectors see it, and which registry block it sits in.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'live',
    hosts: ['stat.ripe.net'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 8 * 3_600, fetchEverySeconds: 86_400, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'RIPEstat Service Terms and Conditions',
      url: 'https://www.ripe.net/about-us/legal/ripestat-service-terms-and-conditions',
      attribution: 'Routing and registry data: RIPEstat, RIPE NCC.',
      redistribution: 'local-only',
      note: 'The terms do not allow its data to be redistributed. Lookup results are shown, never stored; test captures stay in local-samples.',
    },
    storageClass: 'reference',
    defaults: { order: 'One answer per request.', pagination: 'None.' },
    traps: [
      'Times carry no zone. They are UTC.',
      'Asked about an address inside an announced prefix, RIPEstat answers for the covering prefix and says so in a message; that prefix is what is shown, with the message.',
      'Routing data is refreshed every 8 hours (00:00, 08:00, 16:00 UTC), so "now" means the latest of those.',
      'Routes seen by fewer than 10 of the routing collectors’ full-feed peers are left out of routing status.',
      'At most 8 requests at once from one address. Lookups are made one at a time, at most 240 requests an hour.',
    ],
    lookup: {
      learns:
        'Which address, range or network you looked up, and when, from this computer’s internet address. It is never asked about a domain, and asking it does not contact the thing you are investigating.',
    },
  },
  // One lookup is two requests, one after the other. RIPE asks heavy users (over 1,000 a day) to register; this stays far below.
  hostPolicies: { 'stat.ripe.net': { minIntervalMs: 200, maxPerHour: 240 } },
  endpoints: [
    {
      name: 'prefix-overview',
      description: 'Who announces an address’s prefix, and the registry block it sits in. Captured for tests only.',
      url: ripestatRequests('ip', EXAMPLE_IP)[0]!.url,
      format: 'json',
      sample: 'prefix-overview.json',
      newestWithinSeconds: 2 * 86_400,
      captureOnly: true,
    },
    {
      name: 'routing-status',
      description: 'Since when an address’s prefix has been announced, by whom, and how widely it is seen. Captured for tests only.',
      url: ripestatRequests('ip', EXAMPLE_IP)[1]!.url,
      format: 'json',
      sample: 'routing-status.json',
      newestWithinSeconds: 2 * 86_400,
      captureOnly: true,
    },
    {
      name: 'as-overview',
      description: 'A network’s registered holder and whether it announces anything. Captured for tests only.',
      url: ripestatRequests('asn', EXAMPLE_ASN)[0]!.url,
      format: 'json',
      sample: 'as-overview.json',
      newestWithinSeconds: 2 * 86_400,
      captureOnly: true,
    },
    {
      name: 'as-routing-status',
      description: 'How much address space a network announces, and how widely it is seen. Captured for tests only.',
      url: ripestatRequests('asn', EXAMPLE_ASN)[1]!.url,
      format: 'json',
      sample: 'as-routing-status.json',
      newestWithinSeconds: 2 * 86_400,
      captureOnly: true,
    },
  ],
  parse(endpoint, body) {
    const raw = obj(json(body));
    const call = CALL[endpoint];
    const { records, rejected } = collect([raw], (r) => (call ? parseCall(call, r) : null));
    const t = records[0]?.queryTime ?? null;
    return { records, rejected, dataTime: t, newest: t };
  },
});
