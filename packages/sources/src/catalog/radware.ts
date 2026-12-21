/**
 * Radware's Live Threat Map: the JSON its public page polls. Not an
 * offered API: it is undocumented and can change or close at any time.
 * Radware's website terms allow informational, non-commercial use only and
 * forbid copying, so nothing from it is ever bundled.
 *
 *   attacks    about ten seconds of events, each a source country, a
 *              destination country, a type and a weight;
 *   top-ports  the most targeted ports over the last day, as shares.
 *
 * Every event is sampled and anonymised by Radware, and placed by country
 * only: there are no addresses to look up and no volumes to count.
 */
import { defineSource } from '../framework/define';
import { collect, json } from '../formats';
import type { ParseResult } from '../framework/types';

const API = 'https://ltm-prod-api.radware.com';

/** The categories the map's own legend gives, under the names its API uses. */
export const RADWARE_TYPES = ['scanners', 'webAttackers', 'dDosAttackers', 'intruders', 'anonymizers', 'botnets', 'ioTBotnets'] as const;
export type RadwareType = (typeof RADWARE_TYPES)[number];

export interface RadwareAttack {
  kind: 'attack';
  /** UTC, to the millisecond. Radware writes it with no zone and seven decimals. */
  time: string;
  /** ISO 3166 alpha-2, as given. */
  source: string;
  /** Null where Radware leaves it blank, as it did for 16% to 21% of events on 17 December 2026. */
  destination: string | null;
  type: RadwareType;
  weight: 'Light' | 'Medium' | 'Heavy';
}

export interface RadwarePortShare {
  kind: 'port';
  protocol: 'tcp' | 'udp';
  port: number;
  /** Radware's figure: a whole-number share of its sample, in per cent. */
  share: number;
}

export type RadwareRecord = RadwareAttack | RadwarePortShare;

const isType = (v: unknown): v is RadwareType => typeof v === 'string' && (RADWARE_TYPES as readonly string[]).includes(v);
const isWeight = (v: unknown): v is RadwareAttack['weight'] => v === 'Light' || v === 'Medium' || v === 'Heavy';
const cc = (v: unknown): string | null => (typeof v === 'string' && /^[A-Z]{2}$/.test(v.trim()) ? v.trim() : null);

/** `2026-12-17T18:21:58.5666667` → `2026-12-17T18:21:58.566Z`. Read as UTC: they fell within a minute of the server's own clock when checked. */
export function radwareTime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/.exec(v.trim());
  if (!m) return null;
  const ms = (m[2] ?? '').padEnd(3, '0').slice(0, 3);
  const iso = `${m[1]}.${ms}Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** A 204 with no body is how the API answered every call on 21 December 2026. */
const isEmpty = (body: Uint8Array) => body.byteLength === 0 || new TextDecoder().decode(body).trim() === '';

function parseAttacks(body: Uint8Array): ParseResult<RadwareRecord> {
  if (isEmpty(body)) return { records: [], rejected: [], dataTime: null, newest: null };
  // An array of one-second batches, each an array of events.
  const batches = json<unknown[]>(body);
  const events = (Array.isArray(batches) ? batches : []).flatMap((b) => (Array.isArray(b) ? b : []));
  const { records, rejected } = collect(events, (e): RadwareAttack | null => {
    const o = e as Record<string, unknown>;
    const time = radwareTime(o.attackTime);
    const source = cc(o.sourceCountry);
    const blank = typeof o.destinationCountry === 'string' && o.destinationCountry.trim() === '';
    const destination = cc(o.destinationCountry);
    if (!time || !source || !isType(o.type) || !isWeight(o.weight) || (!destination && !blank)) return null;
    return { kind: 'attack', time, source, destination, type: o.type, weight: o.weight };
  });
  const newest = records.reduce<string | null>((a, r) => (r.kind === 'attack' && (!a || r.time > a) ? r.time : a), null);
  return { records, rejected, dataTime: newest, newest };
}

function parsePorts(body: Uint8Array): ParseResult<RadwareRecord> {
  if (isEmpty(body)) return { records: [], rejected: [], dataTime: null, newest: null };
  const o = json<Record<string, unknown>>(body);
  const rows = (['tcp', 'udp'] as const).flatMap((protocol) => (Array.isArray(o[protocol]) ? (o[protocol] as unknown[]).map((r) => ({ protocol, r })) : []));
  const { records, rejected } = collect(rows, ({ protocol, r }): RadwarePortShare | null => {
    const x = r as Record<string, unknown>;
    const port = Number(x.name);
    const share = Number(x.value);
    if (!Number.isInteger(port) || port < 0 || port > 65_535 || !Number.isFinite(share) || share < 0 || share > 100) return null;
    return { kind: 'port', protocol, port, share };
  });
  return { records, rejected, dataTime: null, newest: null };
}

export const radwareThreatMap = defineSource<RadwareRecord>({
  manifest: {
    id: 'radware-threat-map',
    name: 'Radware Live Threat Map',
    provider: 'Radware',
    homepage: 'https://livethreatmap.radware.com/',
    description:
      'A sampled stream of attacks Radware’s honeypots and cloud services saw, each placed only by source and destination country, with its type (scanner, web attacker, DDoS, intruder, botnet) and a weight. Read from the JSON behind Radware’s public map, which is not an offered API.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M5',
    status: 'degraded',
    hosts: ['ltm-prod-api.radware.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 1, fetchEverySeconds: 600, staleAfterSeconds: 3_600 },
    licence: {
      name: 'Radware website terms of use: informational and non-commercial use only; no copying',
      url: 'https://www.radware.com/termsofuse/',
      attribution: 'Live Threat Map data: Radware.',
      redistribution: 'local-only',
      note: 'The terms grant a licence to use the website for informational, non-commercial and internal purposes, and forbid copying or making derivative works of its content. Captures stay on the account holder’s machine; the test fixtures are written by hand and hold no Radware data.',
    },
    storageClass: 'stream',
    defaults: { order: 'Attacks oldest first, in one-second batches; ports by share, highest first.', pagination: 'None. `limit` is in seconds of events, not events.' },
    traps: [
      'Not an offered API: the JSON behind the public page, found in its script. It can change or close without notice.',
      'On 21 December 2026 every call answered 204 with no body, whatever headers were sent, while the page itself still loaded. On 16 and 17 December the same calls returned data.',
      'Sampled and anonymised by Radware, at an unstated rate. The "counts" endpoint returns shares that add up to about 100, not volumes, so it is not read.',
      'Events are placed by country only. A source country is where the sending address is registered or hosted, not who sent it; a destination is where Radware’s sensors and customers are. Only 24 destination countries appeared in 7,500 events on 17 December.',
      'Between 16% and 21% of destinations were blank (two spaces) on 17 December. Those events are kept with no destination.',
      'Event times sit on a grid of 1/300 s within each second: the second’s events are spread evenly for the animation, so times finer than the second mean nothing.',
      'Times are written with no zone and seven decimals. They fell within a minute of the server’s own clock when checked, so they are read as UTC.',
      'About 80% of events are "scanners", the same kind of traffic DShield records with addresses and ports.',
      'The `/api` path on livethreatmap.radware.com redirects (301) to ltm-prod-api.radware.com, which is called directly. Neither sends CORS headers, so a browser page elsewhere cannot read it.',
      'Not read: the hourly and daily timelines, and the top attackers, targets, DDoS vectors, web violations and OWASP lists, as no capture of them was kept when the API last answered.',
    ],
  },
  hostPolicies: { 'ltm-prod-api.radware.com': { minIntervalMs: 5_000, maxPerHour: 20 } },
  endpoints: [
    {
      name: 'attacks',
      description: 'The last ten seconds or so of sampled events: source and destination country, type and weight.',
      url: `${API}/map/attacks?limit=10`,
      format: 'json',
      sample: 'attacks.json',
      minRecords: 100,
      newestWithinSeconds: 600,
    },
    {
      name: 'top-ports',
      description: 'The TCP and UDP ports most targeted in Radware’s sample over the last day, as shares.',
      url: `${API}/top/ports?interval=day`,
      format: 'json',
      sample: 'top-ports.json',
      undated:
        'Radware’s top lists state no time of their own: they cover the day before they were obtained.',
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'attacks') return parseAttacks(body);
    if (endpoint === 'top-ports') return parsePorts(body);
    throw new Error(`radware-threat-map: unknown endpoint ${endpoint}`);
  },
});
