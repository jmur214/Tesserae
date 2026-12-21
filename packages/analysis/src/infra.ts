/**
 * Attacker infrastructure and the networks it sits in, from stored lists
 * only. Nothing here resolves a name or contacts an address.
 *
 * Sharing a network is a weak link: hosting and cloud networks hold many
 * unrelated customers. Every place that offers it says so, and gives the
 * network's size where Tesserae knows it.
 */
import { cidrRange, intToIpv4, ipv4ToInt, specialPurpose, type ApiBasis } from '@tesserae/core';
import type { AsnRange, C2Host, DropNetwork, DropRange, DropRecord, DshieldRecord, DshieldSource, ListedIp, TorExit } from '@tesserae/sources';
import { basisOf, type EndpointState, type IntelReader } from './reader';

export interface NetworkInfo {
  asn: number;
  name: string | null;
  /** The announced range holding the address. */
  range: { start: string; end: string; size: number } | null;
  /** Every range of the network, where Tesserae holds them all. Null when it does not. */
  footprint: { ranges: number; addresses: number } | null;
}

export interface C2Listing {
  host: C2Host;
  endpoint: 'ips' | 'domains';
  basis: ApiBasis;
}

/** A range on Spamhaus DROP, with its addresses as integers. */
export interface DropListing {
  start: number;
  end: number;
  range: DropRange;
}

/** What the stored lists name in one network. */
export interface NetworkHosts {
  c2: string[];
  listed: string[];
  /** Tor exit addresses: context, not a finding. */
  tor: string[];
  /** DROP ranges whose first address this network announces. */
  drop: DropListing[];
}

export interface InfraIndex {
  asnState: EndpointState<AsnRange> | null;
  asnBasis: ApiBasis | null;
  ipsumBasis: ApiBasis | null;
  c2Basis: ApiBasis | null;
  starts: Float64Array;
  ranges: AsnRange[];
  asnNames: Map<number, string>;
  /** Ranges and addresses per network, from the ranges held. */
  held: Map<number, { ranges: number; addresses: number }>;
  /** Networks whose every range is held: all of them for live data, the documented subset for the sample. */
  complete: (asn: number) => boolean;
  c2: Map<string, C2Listing[]>;
  /** Domains the C2 list gives an address for, by that address. */
  c2DomainsByIp: Map<string, C2Listing[]>;
  listed: Map<string, number>;
  ipsumState: EndpointState<ListedIp> | null;
  torState: EndpointState<TorExit> | null;
  torBasis: ApiBasis | null;
  tor: Set<string>;
  dropBasis: ApiBasis | null;
  /** DROP ranges by first address. Some nest inside others. */
  drop: DropListing[];
  dropStarts: Float64Array;
  dropNetworksBasis: ApiBasis | null;
  dropNetworks: Map<number, DropNetwork>;
  /** Listed hosts per network, from every stored list. */
  byAsn: Map<number, NetworkHosts>;
  /** DShield's sensors: one day's source addresses, by address. Seen scanning is context, not a listing. */
  dshieldState: EndpointState<DshieldRecord> | null;
  dshieldBasis: ApiBasis | null;
  dshield: Map<string, DshieldSource>;
}

export function buildInfraIndex(r: IntelReader): InfraIndex {
  const asnState = r.endpoint<AsnRange>('ip-asn', 'ranges');
  const ipsumState = r.endpoint<ListedIp>('ipsum', 'list');
  const c2Ips = r.endpoint<C2Host>('c2intel-feeds', 'ips');
  const c2Domains = r.endpoint<C2Host>('c2intel-feeds', 'domains');
  const torState = r.endpoint<TorExit>('tor-exits', 'exits');
  const dropRanges = r.endpoint<DropRecord>('spamhaus-drop', 'ranges');
  const dropNets = r.endpoint<DropRecord>('spamhaus-drop', 'networks');
  const dshieldState = r.endpoint<DshieldRecord>('dshield', 'daily-sources');
  const bas = (id: string, st: EndpointState<unknown> | null) => {
    const src = r.source(id);
    return src && st ? basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale }) : null;
  };

  const ranges = [...(asnState?.records ?? [])].sort((a, b) => a[0] - b[0]);
  const starts = Float64Array.from(ranges.map((x) => x[0]));
  const asnNames = new Map<number, string>();
  const held = new Map<number, { ranges: number; addresses: number }>();
  for (const [s, e, asn, name] of ranges) {
    if (name && !asnNames.has(asn)) asnNames.set(asn, name);
    const h = held.get(asn) ?? { ranges: 0, addresses: 0 };
    h.ranges++;
    h.addresses += e - s + 1;
    held.set(asn, h);
  }

  const c2 = new Map<string, C2Listing[]>();
  const c2DomainsByIp = new Map<string, C2Listing[]>();
  const c2Basis = bas('c2intel-feeds', c2Ips ?? c2Domains);
  for (const [endpoint, st] of [['ips', c2Ips], ['domains', c2Domains]] as const) {
    const b = bas('c2intel-feeds', st);
    if (!st || !b) continue;
    for (const host of st.records) {
      const key = host.kind === 'domain' ? host.host.toLowerCase() : host.host;
      const listing = { host, endpoint, basis: b };
      c2.set(key, [...(c2.get(key) ?? []), listing]);
      if (host.kind === 'domain' && host.ip) c2DomainsByIp.set(host.ip, [...(c2DomainsByIp.get(host.ip) ?? []), listing]);
    }
  }
  const listed = new Map((ipsumState?.records ?? []).map((x) => [x.ip, x.lists]));
  const drop = (dropRanges?.records ?? [])
    .filter((x): x is DropRange => x.kind === 'range')
    .map((range) => ({ range, ...cidrRange(range.cidr)! }))
    .filter((x) => Number.isFinite(x.start))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const dropNetworks = new Map(
    (dropNets?.records ?? []).filter((x): x is DropNetwork => x.kind === 'network').map((x) => [x.asn, x] as const),
  );

  const idx: InfraIndex = {
    asnState,
    asnBasis: bas('ip-asn', asnState),
    ipsumBasis: bas('ipsum', ipsumState),
    c2Basis,
    starts,
    ranges,
    asnNames,
    held,
    complete: () => false,
    c2,
    c2DomainsByIp,
    listed,
    ipsumState,
    torState,
    torBasis: bas('tor-exits', torState),
    tor: new Set((torState?.records ?? []).map((x) => x.ip)),
    dropBasis: bas('spamhaus-drop', dropRanges),
    drop,
    dropStarts: Float64Array.from(drop.map((x) => x.start)),
    dropNetworksBasis: bas('spamhaus-drop', dropNets),
    dropNetworks,
    byAsn: new Map(),
    dshieldState,
    dshieldBasis: bas('dshield', dshieldState),
    dshield: new Map((dshieldState?.records ?? []).filter((x): x is DshieldSource => x.kind === 'source').map((x) => [x.ip, x] as const)),
  };

  // The sample keeps every range of the networks that host an address on the bundled C2 list (its
  // capture note says so). That holds only while both are the bundled samples.
  const sampleComplete = new Set<number>();
  if (asnState?.mode === 'sample' && c2Ips?.mode === 'sample') {
    for (const h of c2Ips.records) {
      const n = rangeOf(idx, h.host);
      if (n) sampleComplete.add(n[2]);
    }
  }
  idx.complete = (asn) => asnState?.mode === 'live' || sampleComplete.has(asn);

  const hostsOf = (asn: number): NetworkHosts => {
    let e = idx.byAsn.get(asn);
    if (!e) idx.byAsn.set(asn, (e = { c2: [], listed: [], tor: [], drop: [] }));
    return e;
  };
  for (const ip of new Set([...c2.keys(), ...[...c2DomainsByIp.keys()]])) {
    const n = rangeOf(idx, ip);
    if (!n) continue;
    const e = hostsOf(n[2]);
    if (!e.c2.includes(ip)) e.c2.push(ip);
  }
  for (const ip of listed.keys()) {
    const n = rangeOf(idx, ip);
    if (n) hostsOf(n[2]).listed.push(ip);
  }
  for (const ip of idx.tor) {
    const n = rangeOf(idx, ip);
    if (n) hostsOf(n[2]).tor.push(ip);
  }
  for (const d of drop) {
    const n = rangeOf(idx, intToIpv4(d.start));
    if (n) hostsOf(n[2]).drop.push(d);
  }
  return idx;
}

/** The narrowest DROP range holding an address, if any. */
export function dropOf(idx: InfraIndex, ip: string): DropListing | null {
  const n = ipv4ToInt(ip);
  if (n === null || !idx.drop.length) return null;
  let lo = 0;
  let hi = idx.dropStarts.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx.dropStarts[mid]! <= n) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  let found: DropListing | null = null;
  for (let i = best; i >= 0 && i > best - 64; i--) {
    const d = idx.drop[i]!;
    if (d.start <= n && n <= d.end && (!found || d.end - d.start < found.end - found.start)) found = d;
  }
  return found;
}

/** DROP ranges that overlap a block: those inside it and any that hold it. */
export function dropWithin(idx: InfraIndex, start: number, end: number): DropListing[] {
  return idx.drop.filter((d) => d.start <= end && d.end >= start);
}

/** The announced range holding an address, by binary search. */
export function rangeOf(idx: InfraIndex, ip: string): AsnRange | null {
  const n = ipv4ToInt(ip);
  if (n === null || !idx.ranges.length) return null;
  let lo = 0;
  let hi = idx.starts.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx.starts[mid]! <= n) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  // Ranges can nest; walk back over any that start earlier but still cover the address.
  for (let i = best; i >= 0 && i > best - 64; i--) {
    const r = idx.ranges[i]!;
    if (r[0] <= n && n <= r[1]) return r;
  }
  return null;
}

export function networkOf(idx: InfraIndex, ip: string): NetworkInfo | null {
  const r = rangeOf(idx, ip);
  if (!r) return null;
  const [s, e, asn] = r;
  const h = idx.held.get(asn);
  return {
    asn,
    name: idx.asnNames.get(asn) ?? null,
    range: { start: intToIpv4(s), end: intToIpv4(e), size: e - s + 1 },
    footprint: idx.complete(asn) && h ? h : null,
  };
}

/** Networks this large hold many unrelated customers. */
export const LARGE_NETWORK = 1 << 20;

/** A few words for a network's size: "4.2 million addresses". */
export function addressesText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} billion addresses`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} million addresses`;
  if (n >= 10_000) return `${Math.round(n / 1000)} thousand addresses`;
  return `${n.toLocaleString('en-GB')} addresses`;
}

/** Why an address cannot be on any public list, if that is so. */
export function specialAddress(ip: string): string | null {
  return specialPurpose(ip);
}
