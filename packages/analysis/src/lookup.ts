/**
 * Lookup answers in plain words. A lookup is asked for by a person, and its
 * answer is shown, never stored: RIPEstat's terms do not allow its data to
 * be kept and passed on.
 *
 * Where the stored network table places the same address, the two are
 * compared: they come from different data (a routing snapshot and a
 * published table) and may differ for good reasons, so a difference is
 * stated, not resolved.
 */
import type { ApiLookupFact, ApiLookupResult } from '@tesserae/core';
import type { RipeAsOverview, RipePrefixOverview, RipeRecord, RipeRoutingStatus } from '@tesserae/sources';
import { networkOf } from './infra';
import { asnNode, cidrNode, type PivotContext } from './pivot';
import { date, list } from './text';

const NAME = 'RIPEstat';
const ATTRIBUTION = 'Routing and registry data: RIPEstat, RIPE NCC. Shown here, not stored.';

const ref = (resource: string) => ({ name: `RIPEstat: ${resource}`, url: `https://stat.ripe.net/resource/${encodeURIComponent(resource)}` });
const count = (n: number) => n.toLocaleString('en-GB');

function millions(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `${Math.round(n / 1000)} thousand` : count(n);
}

function seenBy(v: { seeing: number; total: number } | null): string | null {
  return v ? `${count(v.seeing)} of ${count(v.total)} routing-collector peers` : null;
}

function find<T extends RipeRecord['call']>(records: RipeRecord[], call: T): Extract<RipeRecord, { call: T }> | null {
  return (records.find((r) => r.call === call) as Extract<RipeRecord, { call: T }> | undefined) ?? null;
}

/** RIPEstat's own messages, said to be its own. */
const serviceNotes = (messages: string[]) => [...new Set(messages)].map((m) => `RIPEstat says: ${m}`);

const MULTIPLE_ORIGINS =
  'More than one network announces it. That can be normal (a provider and its customer, or one service run from many places) or a sign of a hijack; RIPEstat states it, it does not judge it.';

/** For an address or a range: who announces it, since when, how widely it is seen, and the registry block. */
export function ripestatAddressAnswer(
  ctx: PivotContext,
  kind: 'ip' | 'cidr',
  asked: string,
  records: RipeRecord[],
  obtainedAt: string,
): ApiLookupResult {
  const po: RipePrefixOverview | null = find(records, 'prefix-overview');
  const rs: RipeRoutingStatus | null = find(records, 'routing-status');
  const facts: ApiLookupFact[] = [];
  const said = serviceNotes([...(po?.messages ?? []), ...(rs?.messages ?? [])]);
  const notes: string[] = [];
  const prefix = po?.announced ? po.resource : null;
  const origins = po?.origins ?? [];

  if (prefix) facts.push({ label: 'Announced prefix', value: prefix, node: cidrNode(ctx, prefix) });
  for (const o of origins) facts.push({ label: 'Announced by', value: `AS${o.asn}${o.holder ? ` · ${o.holder}` : ''}`, node: asnNode(ctx, o.asn) });
  if (rs?.firstSeen) facts.push({ label: 'First seen announced', value: `${date(rs.firstSeen.time)}${rs.firstSeen.origin !== null ? `, by AS${rs.firstSeen.origin}` : ''}`, node: null });
  const vis = seenBy(rs?.visibility.v4 ?? null);
  if (vis) facts.push({ label: 'Seen by', value: vis, node: null });
  const routeObjects = [...new Set((rs?.origins ?? []).flatMap((o) => o.routeObjects))];
  if (rs) facts.push({ label: 'Route objects', value: routeObjects.length ? `In ${list(routeObjects)}` : 'None found in the registries RIPEstat reads', node: null });
  if (po?.block) facts.push({ label: 'Registry block', value: `${po.block.resource}, ${po.block.desc}`, node: null });

  // The stored table, read for the same address: agreement or a stated difference.
  const ip = kind === 'ip' ? asked : asked.split('/')[0]!;
  const stored = networkOf(ctx.infra, ip);
  if (stored && origins.length) {
    const same = origins.some((o) => o.asn === stored.asn);
    notes.push(
      same
        ? `The stored network table agrees: it places the address in AS${stored.asn}.`
        : `The stored network table places the address in AS${stored.asn}, which RIPEstat does not name now. The table is a published snapshot (${ctx.infra.asnBasis?.dataTime ? date(ctx.infra.asnBasis.dataTime) : 'date not stated'}); routing may have changed since, or the table may be wrong.`,
    );
  }
  if (origins.length > 1) notes.push(MULTIPLE_ORIGINS);
  const first = rs?.firstSeen ?? null;
  const changed = first && first.origin !== null && origins.length > 0 && !origins.some((o) => o.asn === first.origin);
  if (changed) {
    notes.push(
      `The network announcing it has changed since it was first seen: AS${first.origin} then, ${list(origins.map((o) => `AS${o.asn}`))} now. A range can change hands for ordinary reasons, and taken-over ranges change hands too.`,
    );
  }

  const by = list(origins.map((o) => `AS${o.asn}`)) || 'a network RIPEstat does not name';
  const summary = prefix
    ? `${prefix === asked ? prefix : `${asked} lies in ${prefix}, which`} is announced by ${by}${vis ? ` and seen by ${vis}` : ''}.` +
      (first ? ` It was first seen announced on ${date(first.time)}${changed ? `, by AS${first.origin}` : ''}.` : '')
    : `No announced prefix covers ${asked}, as the routing collectors see it now.${po?.block ? ` It sits in ${po.block.resource}, ${po.block.desc}.` : ''}`;
  return {
    sourceId: 'ripestat',
    name: NAME,
    asked,
    obtainedAt,
    dataTime: rs?.queryTime ?? po?.queryTime ?? null,
    summary,
    facts,
    // What the answer means first, then the service's own messages.
    notes: [...notes, ...said],
    refs: [ref(asked)],
    attribution: ATTRIBUTION,
    stored: false,
  };
}

/** For a network: its registered holder, what it announces, and how widely it is seen. */
export function ripestatNetworkAnswer(ctx: PivotContext, asn: number, records: RipeRecord[], obtainedAt: string): ApiLookupResult {
  const ao: RipeAsOverview | null = find(records, 'as-overview');
  const rs: RipeRoutingStatus | null = find(records, 'routing-status');
  const facts: ApiLookupFact[] = [];
  const said = serviceNotes([...(ao?.messages ?? []), ...(rs?.messages ?? [])]);
  const notes: string[] = [];
  const asked = `AS${asn}`;

  if (ao?.holder) facts.push({ label: 'Registered holder', value: ao.holder, node: null });
  const space = rs?.announcedSpace;
  if (space && (space.v4Prefixes || space.v6Prefixes)) {
    const parts = [
      space.v4Prefixes ? `${count(space.v4Prefixes)} IPv4 prefixes (${millions(space.v4Addresses)} addresses)` : null,
      space.v6Prefixes ? `${count(space.v6Prefixes)} IPv6 prefixes` : null,
    ].filter((x): x is string => x !== null);
    facts.push({ label: 'Announces', value: list(parts), node: null });
  }
  if (rs?.firstSeen) facts.push({ label: 'First seen announcing', value: `${date(rs.firstSeen.time)} (${rs.firstSeen.prefix})`, node: null });
  const v4 = seenBy(rs?.visibility.v4 ?? null);
  const v6 = seenBy(rs?.visibility.v6 ?? null);
  if (v4) facts.push({ label: 'Seen by (IPv4)', value: v4, node: null });
  if (v6) facts.push({ label: 'Seen by (IPv6)', value: v6, node: null });
  if (rs?.neighbours !== null && rs?.neighbours !== undefined) facts.push({ label: 'Neighbouring networks', value: count(rs.neighbours), node: null });
  if (ao?.block) facts.push({ label: 'Registry block', value: `${ao.block.resource}, ${ao.block.desc}`, node: null });

  const storedName = ctx.infra.asnNames.get(asn);
  if (storedName && ao?.holder) {
    notes.push(`The stored network table names it “${storedName}”. RIPEstat gives the registry’s holder record, which can be worded differently.`);
  }

  const announced = ao?.announced ?? !!(space && (space.v4Prefixes || space.v6Prefixes));
  const summary = announced
    ? `${asked}${ao?.holder ? ` (${ao.holder})` : ''} announces ${space ? list([space.v4Prefixes ? `${count(space.v4Prefixes)} IPv4 prefixes` : '', space.v6Prefixes ? `${count(space.v6Prefixes)} IPv6 prefixes` : ''].filter(Boolean)) || 'address space' : 'address space'}${v4 ? `, seen by ${v4}` : ''}.`
    : `${asked}${ao?.holder ? ` (${ao.holder})` : ''} announces nothing the routing collectors see now.`;
  return {
    sourceId: 'ripestat',
    name: NAME,
    asked,
    obtainedAt,
    dataTime: rs?.queryTime ?? ao?.queryTime ?? null,
    summary,
    facts,
    // What the answer means first, then the service's own messages.
    notes: [...notes, ...said],
    refs: [ref(asked)],
    attribution: ATTRIBUTION,
    stored: false,
  };
}
