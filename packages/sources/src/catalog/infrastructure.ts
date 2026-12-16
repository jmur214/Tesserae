/**
 * Attacker infrastructure and the network data to place it, all keyless:
 *
 *   c2intel-feeds  command-and-control servers found by scanning, labelled
 *                  with the software they answered as (C2IntelFeeds);
 *   ipsum          addresses with the number of public blocklists that list
 *                  them (stamparm/ipsum);
 *   ip-asn         which network announces each address (origin-asn, from
 *                  public routing data, via sapics/ip-location-db);
 *   ip-country     which country each address is placed in (server-country,
 *                  same repository): an estimate, country-level only.
 *
 * Nothing here contacts a listed address. The lists are downloaded whole
 * from GitHub and looked up locally.
 */
import { entityId, ipv4ToInt, isIpv4 } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { collect, csvRows, text, unzip, zip } from '../formats';
import type { AssembleContext, EntityClaim, Rejected, Subset, SubsetContext } from '../framework/types';
import { familyOf } from './c2-families';

/* ------------------------------------------------------------------ */
/* C2IntelFeeds                                                        */
/* ------------------------------------------------------------------ */

export interface C2Host {
  /** An address, or a domain for the domain list. */
  host: string;
  kind: 'ip' | 'domain';
  /** The feed's label, verbatim: "Possible Cobaltstrike C2 IP". */
  label: string;
  /** ATT&CK software ID Tesserae maps the label to, if any (see c2-families.ts). */
  family: string | null;
  familyName: string | null;
  /** Domain list only: the request path the beacon used, and the address the feed saw. */
  path: string | null;
  ip: string | null;
}

const C2_BASE = 'https://raw.githubusercontent.com/drb-ra/C2IntelFeeds/master/feeds/';

function parseC2(endpoint: string, body: Uint8Array): { records: C2Host[]; rejected: Rejected[] } {
  const rows = csvRows(text(body), ',').filter((r) => r.length && !(r[0] ?? '').startsWith('#') && (r[0] ?? '').trim());
  return collect(rows, (r) => {
    const host = (r[0] ?? '').trim().toLowerCase();
    const label = (r[1] ?? '').trim();
    if (!host || !label) return null;
    const fam = familyOf(label);
    if (endpoint === 'ips') {
      if (!isIpv4(host)) return null;
      return { host, kind: 'ip', label, family: fam?.attackId ?? null, familyName: fam?.name ?? null, path: null, ip: null };
    }
    const ip = (r[3] ?? '').trim();
    return {
      host,
      kind: 'domain',
      label,
      family: fam?.attackId ?? null,
      familyName: fam?.name ?? null,
      path: (r[2] ?? '').trim() || null,
      ip: isIpv4(ip) ? ip : null,
    };
  });
}

export const c2IntelFeeds = defineSource<C2Host>({
  manifest: {
    id: 'c2intel-feeds',
    name: 'C2IntelFeeds',
    provider: 'drb-ra (community)',
    homepage: 'https://github.com/drb-ra/C2IntelFeeds',
    description:
      'Command-and-control servers seen in the past 30 days, found by scanning and labelled with the attack software they answered as. Mostly Cobalt Strike.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'live',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 7 * 86_400 },
    licence: {
      name: 'CC BY-NC-SA 4.0',
      url: 'https://github.com/drb-ra/C2IntelFeeds/blob/master/License.md',
      attribution: 'C2IntelFeeds by drb-ra, CC BY-NC-SA 4.0.',
      redistribution: 'bundled',
      note: 'Non-commercial use only, share-alike.',
    },
    storageClass: 'reference',
    defaults: { order: 'By address or domain, ascending.', pagination: 'None: one file per list and window.' },
    traps: [
      'The files carry no dates, neither per row nor for the file. The 30-day list means seen in the past 30 days; only the time Tesserae obtained it is known.',
      'Every label says "Possible": the feed infers the software from how the server answered a scan. It is a lead, not a confirmed compromise.',
      'Cobalt Strike is sold commercially and cracked copies are everywhere, so a Cobalt Strike server says little about who runs it.',
      'Domain rows include "fronting" domains: big legitimate services abused to hide the real server. Never block or judge those on this alone.',
    ],
  },
  endpoints: [
    {
      name: 'ips',
      description: 'Addresses of command-and-control servers seen in the past 30 days.',
      url: `${C2_BASE}IPC2s-30day.csv`,
      format: 'csv',
      sample: 'IPC2s-30day.csv',
      undated: 'The list carries no dates; it covers the past 30 days.',
      minRecords: 50,
    },
    {
      name: 'domains',
      description: 'Domains used by command-and-control servers in the past 30 days, with the request path and the address seen.',
      url: `${C2_BASE}domainC2swithURLwithIP-30day.csv`,
      format: 'csv',
      sample: 'domainC2swithURLwithIP-30day.csv',
      undated: 'The list carries no dates; it covers the past 30 days.',
      minRecords: 20,
    },
  ],
  parse(endpoint, body) {
    const { records, rejected } = parseC2(endpoint, body);
    return { records, rejected, dataTime: null, newest: null };
  },
  normalise(_endpoint, records) {
    const entities: EntityClaim[] = [];
    const links: { from: string; relation: string; to: string }[] = [];
    for (const h of records) {
      const id = h.kind === 'ip' ? entityId('ip', h.host) : entityId('domain', h.host);
      entities.push({
        id,
        kind: h.kind,
        label: h.host,
        labelRank: 1,
        dataTime: null,
        body: { label: h.label, family: h.family, familyName: h.familyName, path: h.path, ip: h.ip },
      });
      if (h.family) links.push({ from: id, relation: 'c2-of', to: entityId('attack', h.family) });
      if (h.ip) links.push({ from: id, relation: 'seen-at', to: entityId('ip', h.ip) });
    }
    return { entities, events: [], links };
  },
});

/* ------------------------------------------------------------------ */
/* IPsum                                                               */
/* ------------------------------------------------------------------ */

export interface ListedIp {
  ip: string;
  /** How many of the public lists IPsum reads include this address. */
  lists: number;
}

/** "# Last update: Fri, 11 Dec 2026 03:00:04 +0100" */
function ipsumUpdated(body: string): string | null {
  const m = /^#\s*Last update:\s*(.+)$/m.exec(body);
  if (!m) return null;
  const t = Date.parse(m[1]!.trim());
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** On three or more lists (IPsum's own levels/3.txt), plus any address another bundled sample lists. */
export function ipsumSubset(body: Uint8Array, ctx: SubsetContext): Subset | null {
  const lines = text(body).split('\n');
  const keepIps = ctx.keepIps ?? new Set<string>();
  let total = 0;
  const kept = lines.filter((l) => {
    if (!l.trim() || l.startsWith('#')) return true;
    total++;
    const [ip, n] = l.split('\t');
    return Number(n) >= 3 || keepIps.has((ip ?? '').trim());
  });
  const rows = kept.filter((l) => l.trim() && !l.startsWith('#')).length;
  return {
    body: new TextEncoder().encode(kept.join('\n')),
    kept: `${rows} of ${total} addresses, lines verbatim and in the original order: those on 3 or more lists (IPsum’s own level 3), and any address another bundled sample lists. The header is kept whole.`,
    original: `${total} addresses, ${body.byteLength} bytes`,
  };
}

export const ipsum = defineSource<ListedIp>({
  manifest: {
    id: 'ipsum',
    name: 'IPsum',
    provider: 'Miroslav Štampar (stamparm)',
    homepage: 'https://github.com/stamparm/ipsum',
    description:
      'Addresses that appear on public lists of suspicious or malicious hosts, with the number of lists that include each. More lists, more agreement.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'live',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 7 * 86_400 },
    licence: {
      name: 'The Unlicense (public domain)',
      url: 'https://github.com/stamparm/ipsum/blob/master/LICENSE',
      attribution: 'IPsum by Miroslav Štampar, public domain (The Unlicense).',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By number of lists, highest first.', pagination: 'None: one file.' },
    traps: [
      'An address on one list is weak evidence: IPsum’s own advice is to act only on 3 or more. Tesserae shows the count, never just "listed".',
      'The lists are mostly of scanners and brute-force sources, which change address often. A listing says what was seen, not who owns the address now.',
      'The file is dated in its header with a time-zone offset ("+0100"); it is converted to UTC.',
    ],
  },
  endpoints: [
    {
      name: 'list',
      description: 'Every listed address and the number of lists that include it.',
      url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/ipsum.txt',
      format: 'text',
      sample: 'ipsum.txt',
      minRecords: 1_000,
      newestWithinSeconds: 3 * 86_400,
      bundleSubset: ipsumSubset,
    },
  ],
  parse(_endpoint, body) {
    const t = text(body);
    const rows = t.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    const { records, rejected } = collect(rows, (l) => {
      const [ip, n] = l.trim().split(/\s+/);
      const lists = Number(n);
      if (!ip || !isIpv4(ip) || !Number.isInteger(lists) || lists < 1) return null;
      return { ip, lists };
    });
    const updated = ipsumUpdated(t);
    return { records, rejected, dataTime: updated, newest: updated };
  },
});

/* ------------------------------------------------------------------ */
/* origin-asn                                                          */
/* ------------------------------------------------------------------ */

/**
 * One announced IPv4 range: first and last address as unsigned integers,
 * the origin network, and its name the first time that network appears
 * (later ranges of the same network leave it out, to keep the store small).
 */
export type AsnRange = [start: number, end: number, asn: number, name?: string];

const ILD = 'https://raw.githubusercontent.com/sapics/ip-location-db/main/origin-asn/';

/** "3.0.202612111118" → 2026-12-11T11:18:00Z: the package version carries the build time. */
export function versionTime(version: string): string | null {
  const m = /\.(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(version.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00.000Z` : null;
}

/** One dataset directory of the repository: its package.json (which dates it) and one CSV, byte-exact. */
function ildAssembler(base: string, file: string) {
  return async (ctx: AssembleContext) => {
    const pkg = await ctx.fetchBytes(`${base}package.json`);
    const csv = await ctx.fetchBytes(`${base}${file}`);
    return {
      body: zip({ 'package.json': pkg, [file]: csv }),
      url: base,
      notes: `Two files from one directory of the repository, byte-exact: package.json (its version carries the build time) and ${file}. The zip container is ours.`,
    };
  };
}

function ildParts(body: Uint8Array, file: string): { version: string | null; csv: string } {
  const files = unzip(body);
  const pkg = files['package.json'];
  let version: string | null = null;
  if (pkg) {
    try {
      version = String((JSON.parse(text(pkg)) as { version?: unknown }).version ?? '') || null;
    } catch {
      version = null;
    }
  }
  return { version, csv: files[file] ? text(files[file]) : '' };
}

/** First address at or after `s` in a sorted list, by binary search. */
function anyWithin(sorted: number[], s: number, e: number): boolean {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < s) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo]! <= e;
}

/**
 * The ranges that hold an address another bundled sample lists, and every
 * range of the networks that host a command-and-control address, so their
 * size can be stated offline.
 */
export function asnSubset(body: Uint8Array, ctx: SubsetContext): Subset | null {
  const files = unzip(body);
  const csv = files['origin-asn-ipv4.csv'];
  if (!csv) return null;
  const ints = (set: ReadonlySet<string> | undefined) =>
    [...(set ?? [])]
      .map(ipv4ToInt)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b);
  const want = ints(ctx.keepIps);
  const whole = ints(ctx.keepNetworksOf);
  const lines = text(csv).split('\n').filter((l) => l.trim());
  const parsed = lines.map((l) => {
    const [a, b, asn] = l.split(',', 3);
    return { l, s: ipv4ToInt(a ?? ''), e: ipv4ToInt(b ?? ''), asn: (asn ?? '').trim() };
  });
  const wholeAsns = new Set(parsed.filter((p) => p.s !== null && p.e !== null && anyWithin(whole, p.s, p.e)).map((p) => p.asn));
  const kept = parsed.filter((p) => p.s !== null && p.e !== null && (wholeAsns.has(p.asn) || anyWithin(want, p.s, p.e))).map((p) => p.l);
  return {
    body: zip({ ...files, 'origin-asn-ipv4.csv': new TextEncoder().encode(kept.join('\n') + '\n') }),
    kept:
      `${kept.length} of ${lines.length} IPv4 ranges, rows verbatim and in the original order: every range of the ${wholeAsns.size} networks that host a ` +
      'C2IntelFeeds address, the range holding each address the bundled IPsum and Tor exit samples list, and the range holding the first address ' +
      'of each Spamhaus DROP range. package.json is kept whole.',
    original: `${lines.length} ranges, ${csv.byteLength} bytes`,
  };
}

export const ipAsn = defineSource<AsnRange>({
  manifest: {
    id: 'ip-asn',
    name: 'IP to network (origin-asn)',
    provider: 'sapics/ip-location-db, from public routing data',
    homepage: 'https://github.com/sapics/ip-location-db',
    description:
      'Which network (autonomous system) announces each IPv4 range, compiled daily from public routing archives and registry statistics. Used offline: no lookup leaves the machine.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'changed',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 60 * 86_400 },
    licence: {
      name: 'PDDL 1.0',
      url: 'https://opendatacommons.org/licenses/pddl/1-0/',
      attribution: 'origin-asn from sapics/ip-location-db, Public Domain Dedication and License 1.0.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By first address, ascending.', pagination: 'None: one file per address family.' },
    traps: [
      'The repository was rewritten on 2026-06-18: old dataset names and paths return 404.',
      'The network is the one that announces the range in routing (the origin AS). For a hosting provider that is the provider, not its customer.',
      'The CSV has no header and no date. The build time is read from the package version next to it (3.0.YYYYMMDDhhmm).',
      'IPv4 only for now. The GeoLite2 variants in the same repository have a restrictive licence and are not used.',
    ],
  },
  endpoints: [
    {
      name: 'ranges',
      description: 'Every announced IPv4 range with its origin network, and the version that dates it.',
      url: ILD,
      format: 'zip',
      sample: 'origin-asn.zip',
      minRecords: 1_000,
      assemble: ildAssembler(ILD, 'origin-asn-ipv4.csv'),
      bundleSubset: asnSubset,
    },
  ],
  parse(_endpoint, body) {
    const { version, csv } = ildParts(body, 'origin-asn-ipv4.csv');
    const named = new Set<number>();
    const rows = csvRows(csv, ',').filter((r) => r.length >= 3);
    const { records, rejected } = collect(rows, (r): AsnRange | null => {
      const s = ipv4ToInt(r[0] ?? '');
      const e = ipv4ToInt(r[1] ?? '');
      const asn = Number(r[2]);
      if (s === null || e === null || e < s || !Number.isInteger(asn) || asn < 0) return null;
      const name = (r[3] ?? '').trim();
      if (named.has(asn) || !name) return [s, e, asn];
      named.add(asn);
      return [s, e, asn, name];
    });
    const t = version ? versionTime(version) : null;
    return { records, rejected, dataTime: t, newest: t };
  },
});

/* ------------------------------------------------------------------ */
/* server-country                                                      */
/* ------------------------------------------------------------------ */

/** One IPv4 range and the country it is placed in: first and last address as unsigned integers, ISO 3166-1 alpha-2. */
export type CountryRange = [start: number, end: number, cc: string];

const ILD_COUNTRY = 'https://raw.githubusercontent.com/sapics/ip-location-db/main/server-country/';

/** The range holding each address another bundled sample lists, so the samples join up. */
export function countrySubset(body: Uint8Array, ctx: SubsetContext): Subset | null {
  const files = unzip(body);
  const csv = files['server-country-ipv4.csv'];
  if (!csv) return null;
  const want = [...(ctx.keepIps ?? [])]
    .map(ipv4ToInt)
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b);
  const lines = text(csv).split('\n').filter((l) => l.trim());
  const kept = lines.filter((l) => {
    const [a, b] = l.split(',', 3);
    const s = ipv4ToInt(a ?? '');
    const e = ipv4ToInt(b ?? '');
    return s !== null && e !== null && anyWithin(want, s, e);
  });
  return {
    body: zip({ ...files, 'server-country-ipv4.csv': new TextEncoder().encode(kept.join('\n') + '\n') }),
    kept:
      `${kept.length} of ${lines.length} IPv4 ranges, rows verbatim and in the original order: the range holding each address the bundled ` +
      'C2IntelFeeds, IPsum and Tor exit samples list, and the range holding the first address of each Spamhaus DROP range. package.json is kept whole.',
    original: `${lines.length} ranges, ${csv.byteLength} bytes`,
  };
}

export const ipCountry = defineSource<CountryRange>({
  manifest: {
    id: 'ip-country',
    name: 'IP to country (server-country)',
    provider: 'sapics/ip-location-db, from registry statistics, routing data and operator geofeeds',
    homepage: 'https://github.com/sapics/ip-location-db',
    description:
      'The country each IPv4 range is placed in, compiled daily from the regional registries’ public statistics, public routing archives and the geofeeds network operators publish. Country-level only, and an estimate. Used offline: no lookup leaves the machine.',
    domains: ['cyber', 'geo'],
    evidenceKind: 'network',
    milestone: 'M5',
    status: 'live',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 60 * 86_400 },
    licence: {
      name: 'PDDL 1.0',
      url: 'https://opendatacommons.org/licenses/pddl/1-0/',
      attribution: 'server-country from sapics/ip-location-db, Public Domain Dedication and License 1.0.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By first address, ascending.', pagination: 'None: one file per address family.' },
    traps: [
      'A country, not a place: there are no coordinates, and the country is an estimate. Hosting, cloud and VPN addresses are often used from somewhere else entirely.',
      'server-country favours where the server or relay sits; its sibling user-country favours where the people using it are. Tesserae places infrastructure, so it reads server-country.',
      'The repository does not use registry WHOIS for places (several registries forbid it), so a country here is not the registrant’s address either.',
      'Codes are ISO 3166-1 alpha-2, plus a few the registries use that are not countries. The CSV has no header and no date: the build time is read from the package version next to it.',
    ],
  },
  endpoints: [
    {
      name: 'ranges',
      description: 'Every IPv4 range the dataset places, with its country code, and the version that dates it.',
      url: ILD_COUNTRY,
      format: 'zip',
      sample: 'server-country.zip',
      minRecords: 1_000,
      assemble: ildAssembler(ILD_COUNTRY, 'server-country-ipv4.csv'),
      bundleSubset: countrySubset,
    },
  ],
  parse(_endpoint, body) {
    const { version, csv } = ildParts(body, 'server-country-ipv4.csv');
    const rows = csvRows(csv, ',').filter((r) => r.length >= 3);
    const { records, rejected } = collect(rows, (r): CountryRange | null => {
      const s = ipv4ToInt(r[0] ?? '');
      const e = ipv4ToInt(r[1] ?? '');
      const cc = (r[2] ?? '').trim().toUpperCase();
      if (s === null || e === null || e < s || !/^[A-Z]{2}$/.test(cc)) return null;
      return [s, e, cc];
    });
    const t = version ? versionTime(version) : null;
    return { records, rejected, dataTime: t, newest: t };
  },
});
