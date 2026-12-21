/**
 * DShield, the SANS Internet Storm Center's sensor network: firewall and
 * honeypot logs sent in by volunteers, summarised by the ISC. Four keyless
 * reads, none of them about any particular address:
 *
 *   daily-summary  reports, sources and sensors per day for 30 days;
 *   top-ports      the 20 most reported destination ports on one day;
 *   block          the 20 /24 networks seen by the most sensors over the
 *                  last three days;
 *   daily-sources  every source address the sensors reported on one day,
 *                  per destination port and protocol.
 *
 * DShield sees scanning and brute-forcing against the sensors. It does not
 * see attacks on anyone else, and a source on it is not proof of intent:
 * research scanners are among the busiest addresses every day.
 */
import { isIpv4 } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { collect, json, text } from '../formats';
import type { ParseResult, Subset, SubsetContext } from '../framework/types';

const API = 'https://isc.sans.edu/api';
const FEEDS = 'https://isc.sans.edu/feeds';
const DAY_MS = 86_400_000;

/** A UTC calendar day, `offset` days from `now`: 2026-12-20. */
export function utcDay(now: Date, offset: number): string {
  return new Date(now.getTime() + offset * DAY_MS).toISOString().slice(0, 10);
}

/**
 * A day is still filling while sensors' late reports arrive. On 21 December
 * 2026 the API held 3.4 million reports for the 20th, against about 19
 * million for a full day; the 19th held 16.8 million. A day is taken as
 * settled two days after it ends.
 */
export const SETTLE_MS = 2 * DAY_MS;

export interface DshieldDay {
  kind: 'day';
  date: string;
  /** Log lines (packets or connection attempts) the sensors reported. */
  reports: number;
  /** Distinct source addresses. */
  sources: number;
  /** Distinct sensors (target addresses) reporting. */
  sensors: number;
  /** True while late reports may still raise the day's figures. */
  filling: boolean;
}

export interface DshieldPort {
  kind: 'port';
  date: string;
  rank: number;
  port: number;
  reports: number;
  sensors: number;
  sources: number;
}

export interface DshieldNetwork {
  kind: 'network';
  /** The /24 as CIDR: 147.185.132.0/24. */
  cidr: string;
  /** Sensors that reported scans from the network over the three days. */
  sensors: number;
  /** The network name DShield gives, as given. Null for "-". */
  network: string | null;
  country: string | null;
}

/**
 * One source address on one day. The file has a row per address, port and
 * protocol (999,237 rows for 96,124 addresses on 2026-12-20); they are
 * grouped by address so a day stays small enough to hold.
 */
export interface DshieldSource {
  kind: 'source';
  /** The UTC day the rows cover. */
  date: string;
  ip: string;
  /** Reports summed over every port. */
  reports: number;
  /** The most sensors that reported it on any one port. Sensors are not named, so they cannot be summed across ports. */
  sensors: number;
  /** Distinct destination ports it was reported on. */
  ports: number;
  /** Its busiest ports, most reports first, at most five: [port, IANA protocol (6 TCP, 17 UDP, 0 not stated), reports]. */
  topPorts: [port: number, protocol: number, reports: number][];
  /** Earliest and latest time of day seen on any port, UTC, as DShield writes it: 00:28:21. */
  firstSeen: string;
  lastSeen: string;
}

/** Ports kept per address. */
export const DSHIELD_TOP_PORTS = 5;

export type DshieldRecord = DshieldDay | DshieldPort | DshieldNetwork | DshieldSource;

const int = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
};
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const dayStart = (d: string) => `${d}T00:00:00.000Z`;
const TIME = /^\d{2}:\d{2}:\d{2}$/;

/** DShield pads some octets with zeros ("061.012.…"); 198 rows of 999,237 on 2026-12-20. */
export function unpadIpv4(s: string): string | null {
  const parts = s.trim().split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return null;
  const ip = parts.map((p) => String(Number(p))).join('.');
  return isIpv4(ip) ? ip : null;
}

/** `# updated 2026-12-21 04:22:41 UTC` or `#    updated: 2026-12-21T17:45:45.614220` → ISO UTC. */
export function headerUpdated(t: string): string | null {
  const m = /^#\s*updated:?\s*(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/m.exec(t);
  return m ? `${m[1]}T${m[2]}.000Z` : null;
}

function parseDays(body: Uint8Array, obtainedAt: Date): ParseResult<DshieldRecord> {
  const rows = json<unknown[]>(body);
  const { records, rejected } = collect(Array.isArray(rows) ? rows : [], (r): DshieldDay | null => {
    const o = r as Record<string, unknown>;
    const reports = int(o.records);
    const sources = int(o.sources);
    const sensors = int(o.targets);
    if (!isDay(o.date) || reports === null || sources === null || sensors === null) return null;
    const filling = obtainedAt.getTime() - (Date.parse(dayStart(o.date)) + DAY_MS) < SETTLE_MS;
    return { kind: 'day', date: o.date, reports, sources, sensors, filling };
  });
  const newest = records.reduce<string | null>((a, r) => (!a || r.date > a ? r.date : a), null);
  const t = newest ? dayStart(newest) : null;
  return { records, rejected, dataTime: t, newest: t };
}

function parsePorts(body: Uint8Array): ParseResult<DshieldRecord> {
  // An object, not an array: rows under "0", "1"… beside "date" and "limit".
  const o = json<Record<string, unknown>>(body);
  const date = isDay(o.date) ? o.date : null;
  const rows = Object.keys(o)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => o[k]);
  const { records, rejected } = collect(rows, (r): DshieldPort | null => {
    const x = r as Record<string, unknown>;
    const rank = int(x.rank);
    const port = int(x.targetport);
    const reports = int(x.records);
    const sensors = int(x.targets);
    const sources = int(x.sources);
    if (!date || rank === null || port === null || port > 65_535 || reports === null || sensors === null || sources === null) return null;
    return { kind: 'port', date, rank, port, reports, sensors, sources };
  });
  const t = date ? dayStart(date) : null;
  return { records, rejected, dataTime: t, newest: t };
}

function parseBlock(body: Uint8Array): ParseResult<DshieldRecord> {
  const t = text(body);
  const lines = t.split('\n').filter((l) => l.trim() && !l.startsWith('#') && !/^Start\t/i.test(l));
  const { records, rejected } = collect(lines, (l): DshieldNetwork | null => {
    // start, end, prefix length, sensors, network name, country, contact. The contact is not kept.
    const [start, , prefix, sensors, name, cc] = l.split('\t').map((c) => c.trim());
    const ip = unpadIpv4(start ?? '');
    const bits = int(prefix);
    const n = int(sensors);
    if (!ip || bits === null || bits > 32 || n === null) return null;
    const clean = (v: string | undefined) => (v && v !== '-' && v !== 'None' ? v : null);
    const country = clean(cc);
    return { kind: 'network', cidr: `${ip}/${bits}`, sensors: n, network: clean(name), country: country && /^[A-Z]{2}$/.test(country) ? country : null };
  });
  const updated = headerUpdated(t);
  return { records, rejected, dataTime: updated, newest: updated };
}

function parseSources(body: Uint8Array): ParseResult<DshieldRecord> {
  const t = text(body);
  const updated = headerUpdated(t);
  // Written early each day for the day before: the rows hold times of day only.
  const date = updated ? utcDay(new Date(updated), -1) : null;
  const lines = t.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  const byIp = new Map<string, { reports: number; sensors: number; first: string; last: string; ports: Set<number>; rows: [number, number, number][] }>();
  const { rejected } = collect(lines, (l) => {
    const [addr, port, protocol, reports, sensors, firstSeen, lastSeen] = l.split('\t').map((c) => c.trim());
    const ip = unpadIpv4(addr ?? '');
    const p = int(port);
    const proto = int(protocol);
    const r = int(reports);
    const s = int(sensors);
    if (!date || !ip || p === null || p > 65_535 || proto === null || proto > 255 || r === null || s === null) return null;
    if (!TIME.test(firstSeen ?? '') || !TIME.test(lastSeen ?? '')) return null;
    const a = byIp.get(ip);
    if (!a) {
      byIp.set(ip, { reports: r, sensors: s, first: firstSeen!, last: lastSeen!, ports: new Set([p]), rows: [[p, proto, r]] });
    } else {
      a.reports += r;
      a.sensors = Math.max(a.sensors, s);
      if (firstSeen! < a.first) a.first = firstSeen!;
      if (lastSeen! > a.last) a.last = lastSeen!;
      a.ports.add(p);
      a.rows.push([p, proto, r]);
    }
    return true;
  });
  const records: DshieldSource[] = [];
  for (const [ip, a] of byIp) {
    const topPorts = a.rows.sort((x, y) => y[2] - x[2] || x[0] - y[0]).slice(0, DSHIELD_TOP_PORTS);
    records.push({ kind: 'source', date: date!, ip, reports: a.reports, sensors: a.sensors, ports: a.ports.size, topPorts, firstSeen: a.first, lastSeen: a.last });
  }
  return { records, rejected, dataTime: updated, newest: updated };
}

/** Rows from addresses at least this many sensors reported are kept in the bundled sample. */
export const DAILY_SOURCES_BUNDLE_MIN_SENSORS = 20;

/**
 * The daily file is about 43 MB. The bundled copy keeps its header and
 * footer whole and the rows, verbatim and in order, of sources at least 20
 * sensors reported, plus any address another bundled sample lists.
 */
export function dailySourcesSubset(body: Uint8Array, ctx: SubsetContext): Subset | null {
  const lines = text(body).split('\n');
  const isRow = (l: string) => !!l.trim() && !l.startsWith('#');
  const keepIps = new Set(ctx.keepIps ?? []);
  for (const l of lines) {
    if (!isRow(l)) continue;
    const cols = l.split('\t');
    const ip = unpadIpv4(cols[0] ?? '');
    if (ip && Number(cols[4]) >= DAILY_SOURCES_BUNDLE_MIN_SENSORS) keepIps.add(ip);
  }
  let total = 0;
  let rows = 0;
  const addresses = new Set<string>();
  const kept = lines.filter((l) => {
    if (!isRow(l)) return true;
    total++;
    const ip = unpadIpv4(l.split('\t')[0] ?? '');
    if (!ip || !keepIps.has(ip)) return false;
    rows++;
    addresses.add(ip);
    return true;
  });
  return {
    body: new TextEncoder().encode(kept.join('\n')),
    kept: `${rows} of ${total} rows (${addresses.size} addresses), verbatim and in the original order: every row of each source that at least ${DAILY_SOURCES_BUNDLE_MIN_SENSORS} sensors reported on some port, and of any address another bundled sample lists. The header and the licence footer are kept whole.`,
    original: `${total} rows, ${body.byteLength} bytes`,
  };
}

export const dshield = defineSource<DshieldRecord>({
  manifest: {
    id: 'dshield',
    name: 'DShield sensors',
    provider: 'SANS Internet Storm Center',
    homepage: 'https://isc.sans.edu/',
    description:
      'What the Internet Storm Center’s volunteer sensors (firewalls and honeypots) were sent: totals per day, the most reported ports, the networks most sensors saw, and every source address of a day by port. It shows scanning and brute-forcing aimed at the sensors, not attacks on anyone else.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'changed',
    hosts: ['isc.sans.edu'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 4 * 86_400 },
    licence: {
      name: 'CC BY-NC-SA 4.0 (the API); the feeds carry CC BY-NC-SA 2.5',
      url: 'https://isc.sans.edu/api/',
      attribution: 'DShield data: SANS Technology Institute, Internet Storm Center, https://isc.sans.edu (CC BY-NC-SA).',
      redistribution: 'bundled',
      note: 'Attribution, non-commercial, share-alike: the samples are kept apart from the code licence, as with the ISC diaries. The ISC also asks that the data is never resold, and that feeds are not downloaded more than once an hour.',
    },
    storageClass: 'reference',
    defaults: {
      order: 'Days oldest first; ports and networks by rank; daily sources by sensors reporting, most first.',
      pagination: 'None. The API returns the number of rows asked for; the feeds are whole files.',
    },
    traps: [
      'A day keeps growing for about two days as sensors send late reports: on 21 December 2026 the 20th held 3.4 million reports against about 19 million for a full day. The last two days of the summary are marked as still filling, and top ports are read for the day before yesterday.',
      'The daily sources file is written early each morning for the day before, so it too is a partial day: on 21 December it held 96,124 sources, the same as the API’s figure for the 20th at that time. Its rows hold times of day only; the day is the one before the header’s update date.',
      'The API’s top-addresses call is broken: asked for a date it returns ranks with no address ("source": null); asked for none, it returned the same list on 17 and 21 December 2026. Tesserae reads addresses from the daily sources file instead.',
      'The API’s per-source summary (`sources`) stopped at 12 December 2026, and its sort by attacks returns nothing. Not used.',
      'The static top-ports feed was last updated on 19 December 2026 when checked on the 21st. The API’s dated call is used instead.',
      '"THIS IS NOT A BLOCKLIST": the file’s own words. Reports are unfiltered, and research scanners (Censys, Shodan, cloud ranges) are among the busiest sources every day.',
      'Counts depend on how many sensors reported that day, between about 770 and 1,600 in December 2026. Compare days by share, not raw counts, where the sensor count moved.',
      'Some addresses are written with zero-padded octets ("061.…") and are unpadded. 0.0.0.0 and protocol 0 (not stated) appear in the file.',
      'The block list names each network as registered and adds a contact address. The contact is not kept.',
      'The ISC asks for contact details in the User-Agent. Tesserae sends its generic agent, which it accepted on 21 December 2026; never the account holder’s address.',
    ],
  },
  hostPolicies: { 'isc.sans.edu': { minIntervalMs: 3_000, maxPerHour: 30 } },
  endpoints: [
    {
      name: 'daily-summary',
      description: 'Reports, distinct sources and reporting sensors per day, for the last 30 days.',
      url: (ctx) => `${API}/dailysummary/${utcDay(ctx.now, -30)}/${utcDay(ctx.now, -1)}?json`,
      format: 'json',
      sample: 'dailysummary.json',
      minRecords: 25,
      newestWithinSeconds: 3 * 86_400,
    },
    {
      name: 'top-ports',
      description: 'The 20 destination ports with the most reports on the day before yesterday, with sources and sensors for each.',
      url: (ctx) => `${API}/topports/records/20/${utcDay(ctx.now, -2)}?json`,
      format: 'json',
      sample: 'topports.json',
      minRecords: 20,
      newestWithinSeconds: 4 * 86_400,
      expectedAgeSeconds: 2 * 86_400,
    },
    {
      name: 'block',
      description: 'The 20 /24 networks that the most sensors reported scans from over the last three days, with the name and country DShield gives.',
      url: `${FEEDS}/block.txt`,
      format: 'text',
      sample: 'block.txt',
      minRecords: 20,
      newestWithinSeconds: 2 * 86_400,
    },
    {
      name: 'daily-sources',
      description: 'Every source address the sensors reported on one day, per destination port and protocol, with reports, sensors and first and last time seen.',
      url: `${FEEDS}/daily_sources`,
      format: 'text',
      sample: 'daily_sources.txt',
      // Addresses, after grouping: about 96,000 to 200,000 a day live, 676 in the bundled subset of 2026-12-20.
      minRecords: 500,
      newestWithinSeconds: 2 * 86_400,
      fetchEverySeconds: 86_400,
      bundleSubset: dailySourcesSubset,
    },
  ],
  parse(endpoint, body, ctx) {
    if (endpoint === 'daily-summary') return parseDays(body, ctx.obtainedAt);
    if (endpoint === 'top-ports') return parsePorts(body);
    if (endpoint === 'block') return parseBlock(body);
    if (endpoint === 'daily-sources') return parseSources(body);
    throw new Error(`dshield: unknown endpoint ${endpoint}`);
  },
});
