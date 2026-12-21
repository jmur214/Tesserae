/**
 * Investigate and pivot: what the stored sources say about one thing, and
 * one hop to each thing they link it to. Every link carries its source and
 * how it was made (stated by a source, mapped by Tesserae's table, or a weak
 * shared context such as a network). Nothing here contacts anything.
 */
import type {
  ApiBasis,
  ApiDossier,
  ApiInfraList,
  ApiInfraNetwork,
  ApiInfraSummary,
  ApiLinkStrength,
  ApiNode,
  ApiPivotEdge,
  ApiPivotGroup,
  ApiStatement,
  ApiThreatRef,
  ApiThreatRefTo,
  ApiTier,
} from '@tesserae/core';
import { cidrRange, compareCveIds, defang, entityId, extractCveMentions, intToIpv4, ipv4ToInt, isIpv4, isValidLei, parseEntityId, refang } from '@tesserae/core';
import type { AttackObject, AttackRelationship, BreachRecord, ClaimRecord, DshieldSource } from '@tesserae/sources';
import { attackCitations, DAILY_SOURCES_BUNDLE_MIN_SENSORS, attackPlainText, breachId, familyOf, groupId, victimDomain } from '@tesserae/sources';
import { attackKindLabel, KIND_LABEL } from './describe';
import { addressesText, dropOf, dropWithin, LARGE_NETWORK, networkOf, specialAddress, type DropListing, type InfraIndex } from './infra';
import type { IntelReader } from './reader';
import { BREACH_LABEL, CLAIM_LABEL, RANSOM_GROUP_LABEL, successorOf, techniqueLabel, THREAT_TYPE_LABEL, type ThreatIndex } from './threat';
import { date as day, list } from './text';
import { TIER_LABEL } from './vulns';
import { shipHeard } from './map-ships';
import { companyDossierFor, listingDossier, listingNode, shipName, vesselDossier, vesselNode, walletDossier, walletNode, websiteGroup, type SanctionsIndex } from './sanctions';
import { companyNode } from './companies';

export interface PivotContext {
  r: IntelReader;
  threat: ThreatIndex;
  infra: InfraIndex;
  /** The sanctions lists held, indexed by what joins them. */
  sanctions: SanctionsIndex;
  /** Urgency tier and title of a vulnerability Tesserae holds. */
  vuln: (id: string) => { tier: ApiTier; title: string } | null;
  countryName: (iso2: string) => string | null;
  /** What each source says about an entity, as the detail panel shows it. */
  statements: (id: string) => ApiStatement[];
}

const EDGE_CAP = 50;
const TECHNIQUE_CAP = 300;

const ATTACK_TYPE: Record<string, string> = {
  'intrusion-set': 'group',
  campaign: 'campaign',
  malware: 'malware',
  tool: 'tool',
  'attack-pattern': 'technique',
  'x-mitre-tactic': 'tactic',
};

/* ------------------------------------------------------------------ */
/* Nodes                                                               */
/* ------------------------------------------------------------------ */

export function indicatorNode(kind: 'ip' | 'domain' | 'url', value: string): ApiNode {
  return { id: entityId(kind, value), kind, kindLabel: KIND_LABEL[kind] ?? kind, label: defang(value), officialId: null, indicator: true };
}

export function asnNode(ctx: PivotContext, asn: number): ApiNode {
  const name = ctx.infra.asnNames.get(asn) ?? ctx.infra.dropNetworks.get(asn)?.name;
  return { id: entityId('asn', `AS${asn}`), kind: 'asn', kindLabel: 'Network', label: name ? `AS${asn} · ${name}` : `AS${asn}`, officialId: `AS${asn}`, indicator: false };
}

function attackNode(ctx: PivotContext, o: AttackObject): ApiNode {
  return {
    id: entityId('attack', o.attackId ?? ''),
    kind: 'attack',
    kindLabel: attackKindLabel(ATTACK_TYPE[o.type]),
    label: o.type === 'attack-pattern' ? techniqueLabel(ctx.threat, o) : o.name,
    officialId: o.attackId,
    indicator: false,
  };
}

function cveNode(ctx: PivotContext, cve: string): ApiNode {
  const v = ctx.vuln(entityId('cve', cve));
  return { id: entityId('cve', cve), kind: 'cve', kindLabel: 'Vulnerability', label: v?.title ?? cve, officialId: cve, indicator: false };
}

function mispNode(uuid: string, name: string): ApiNode {
  return { id: entityId('actor', `misp:${uuid}`), kind: 'actor', kindLabel: THREAT_TYPE_LABEL.actor, label: name, officialId: null, indicator: false };
}

export function ransomGroupNode(id: string, name: string): ApiNode {
  return { id, kind: 'actor', kindLabel: RANSOM_GROUP_LABEL, label: name, officialId: null, indicator: false };
}

export function breachNode(b: BreachRecord): ApiNode {
  return { id: breachId(b.name), kind: 'breach', kindLabel: BREACH_LABEL, label: b.title, officialId: b.name, indicator: false };
}

export function claimNode(c: ClaimRecord): ApiNode {
  // A victim named by a domain is shown defanged, like every domain, though it is not an indicator.
  return { id: `event:ransomlook:${c.uuid}`, kind: 'event', kindLabel: CLAIM_LABEL, label: victimDomain(c.victim) ? defang(c.victim) : c.victim, officialId: null, indicator: false };
}

function ransomlookRef(group: string): ApiThreatRef {
  return { name: `RansomLook: ${group}`, url: `https://www.ransomlook.io/group/${encodeURIComponent(group)}` };
}

function hibpRef(b: BreachRecord): ApiThreatRef {
  return { name: `Have I Been Pwned: ${b.title}`, url: `https://haveibeenpwned.com/Breach/${encodeURIComponent(b.name)}` };
}

const CLAIM_MEANS =
  'A claim is a criminal group’s own word on its leak site. RansomLook records it without checking it, and groups sometimes invent or repost victims. The date is when RansomLook first saw the post, not when any attack happened.';

/** A CIDR block in canonical form (its first address), or null. */
export function canonicalCidr(value: string): { cidr: string; start: number; end: number; bits: number } | null {
  const c = cidrRange(value);
  const bits = Number(value.split('/')[1]);
  if (!c || !isIpv4(value.split('/')[0] ?? '')) return null;
  return { cidr: `${intToIpv4(c.start)}/${bits}`, start: c.start, end: c.end, bits };
}

export function cidrNode(ctx: PivotContext, value: string): ApiNode | null {
  const c = canonicalCidr(value);
  if (!c) return null;
  const listed = ctx.infra.drop.find((d) => d.start === c.start && d.end === c.end);
  return { id: entityId('cidr', c.cidr), kind: 'cidr', kindLabel: KIND_LABEL.cidr ?? 'Address range', label: c.cidr, officialId: listed?.range.sblId ?? null, indicator: false };
}

/** Spamhaus's own page for a DROP record. */
function sblRef(sblId: string): ApiThreatRef {
  return { name: `Spamhaus ${sblId}`, url: `https://check.spamhaus.org/sbl/query/${encodeURIComponent(sblId)}` };
}

function dropEdge(ctx: PivotContext, d: DropListing, statement: string | null): ApiPivotEdge | null {
  const node = cidrNode(ctx, d.range.cidr);
  if (!node || !ctx.infra.dropBasis) return null;
  return { node, statement, refs: [sblRef(d.range.sblId)], basis: ctx.infra.dropBasis, strength: 'stated', detail: `${d.range.sblId} · ${addressesText(d.end - d.start + 1)}` };
}

const DROP_MEANS = 'Spamhaus says the range is leased or taken over by a professional spam or cyber-crime operation, and advises dropping all its traffic.';
const TOR_MEANS =
  'A Tor exit carries traffic for many unrelated Tor users, so traffic from it says nothing about who sent it. Exits are common on blocklists for that reason.';

function countryNode(ctx: PivotContext, iso2: string): ApiNode {
  return { id: entityId('country', iso2), kind: 'country', kindLabel: 'Country', label: ctx.countryName(iso2) ?? iso2, officialId: iso2, indicator: false };
}

/** The node for any entity ID, whether or not a source holds a claim about it. */
export function nodeFor(ctx: PivotContext, id: string): ApiNode | null {
  const p = parseEntityId(id);
  if (!p) return null;
  switch (p.kind) {
    case 'ip':
    case 'domain':
    case 'url':
      return indicatorNode(p.kind, p.value);
    case 'asn': {
      const n = Number(p.value.replace(/^AS/i, ''));
      return Number.isInteger(n) ? asnNode(ctx, n) : null;
    }
    case 'attack': {
      const o = ctx.threat.byAttackId.get(p.value);
      return o ? attackNode(ctx, o) : null;
    }
    case 'cve':
      return cveNode(ctx, p.value);
    case 'actor': {
      if (p.value.startsWith('ransomlook:')) {
        const g = ctx.threat.ransomGroups.get(id);
        return g ? ransomGroupNode(id, g.name) : null;
      }
      const uuid = p.value.replace(/^misp:/, '');
      const a = ctx.threat.mispActors.get(uuid);
      return a ? mispNode(uuid, a.name) : null;
    }
    case 'breach': {
      const b = ctx.threat.breaches.get(p.value.replace(/^hibp:/, ''));
      return b && p.value.startsWith('hibp:') ? breachNode(b) : null;
    }
    case 'event': {
      const c = p.value.startsWith('ransomlook:') ? ctx.threat.claimsByUuid.get(p.value.slice('ransomlook:'.length)) : null;
      return c ? claimNode(c) : { id, kind: p.kind, kindLabel: 'Event', label: p.value, officialId: null, indicator: false };
    }
    case 'country':
      return countryNode(ctx, p.value);
    case 'cidr':
      return cidrNode(ctx, p.value);
    case 'listing': {
      const rec = ctx.sanctions.byId.get(id);
      if (rec) return listingNode(rec);
      if (p.value.startsWith('un:')) return { id, kind: 'listing', kindLabel: 'UN sanctions listing', label: `UN reference ${p.value.slice(3)}`, officialId: p.value.slice(3), indicator: false };
      return null;
    }
    case 'vessel': {
      const m = /^imo:(\d{7})$/.exec(p.value);
      if (!m) return { id, kind: 'vessel', kindLabel: KIND_LABEL.vessel ?? 'Ship', label: p.value.replace(/^mmsi:/, 'MMSI '), officialId: null, indicator: false };
      const rec = ctx.sanctions.byImo.get(m[1]!)?.[0];
      return vesselNode(m[1]!, rec ? shipName(rec) : null);
    }
    case 'company':
      return companyNode(p.value, ctx.sanctions.companies.byLei.get(p.value));
    case 'wallet': {
      const rec = ctx.sanctions.byWallet.get(/^0x/i.test(p.value) ? p.value.toLowerCase() : p.value)?.[0];
      return walletNode(p.value, rec?.wallets.find((w) => w.address.toLowerCase() === p.value.toLowerCase())?.currency);
    }
    default:
      return { id, kind: p.kind, kindLabel: KIND_LABEL[p.kind] ?? p.kind, label: p.value, officialId: null, indicator: false };
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const TESSERAE_BASIS: ApiBasis = { sourceId: 'tesserae', sourceName: 'Read from the indicator itself', mode: 'none', dataTime: null, obtainedAt: null, stale: false };

function group(key: string, title: string, strength: ApiLinkStrength, note: string | null, edges: ApiPivotEdge[], cap = EDGE_CAP): ApiPivotGroup {
  return { key, title, note, strength, edges: edges.slice(0, cap), total: edges.length };
}

function refsOf(rel: AttackRelationship): ApiThreatRef[] {
  if (!rel.description) return rel.refs;
  const cited = new Set(attackCitations(rel.description));
  const used = rel.refs.filter((x) => cited.has(x.name));
  return used.length ? used : rel.refs;
}

const plain = (rel: AttackRelationship) => (rel.description ? attackPlainText(rel.description) || null : null);

function refTo(ctx: PivotContext, o: AttackObject): ApiThreatRefTo {
  return { id: entityId('attack', o.attackId ?? ''), officialId: o.attackId ?? '', label: o.type === 'attack-pattern' ? techniqueLabel(ctx.threat, o) : o.name };
}

/** The object a relationship points at, followed past revocation. */
function endOf(ctx: PivotContext, stix: string): { shown: AttackObject; via: AttackObject | null } | null {
  const at = ctx.threat.byStix.get(stix);
  if (!at || !at.attackId) return null;
  if (!at.revoked) return { shown: at, via: null };
  const next = successorOf(ctx.threat, at.stixId);
  return next?.attackId ? { shown: next, via: at } : { shown: at, via: null };
}

function attackEdge(ctx: PivotContext, rel: AttackRelationship, end: 'source' | 'target', detail?: string): ApiPivotEdge | null {
  const e = endOf(ctx, rel[end]);
  if (!e || !ctx.threat.attackBasis) return null;
  return {
    node: attackNode(ctx, e.shown),
    statement: plain(rel),
    refs: refsOf(rel),
    basis: ctx.threat.attackBasis,
    strength: 'stated',
    ...(e.via ? { via: refTo(ctx, e.via) } : {}),
    ...(detail ? { detail } : {}),
  };
}

function uniqueBy<T>(xs: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Others that share a name, leaving out any a source already links in `shown`. */
function sameNameGroup(ctx: PivotContext, id: string, names: string[], shown: ApiPivotGroup[]): ApiPivotGroup | null {
  const norm = (n: string) => n.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const linked = new Set(shown.flatMap((g) => g.edges.map((e) => e.node.id)));
  const others = new Set<string>();
  for (const n of names) for (const o of ctx.threat.names.get(norm(n)) ?? []) if (o !== id && !linked.has(o)) others.add(o);
  const edges: ApiPivotEdge[] = [];
  for (const o of others) {
    const node = nodeFor(ctx, o);
    if (!node) continue;
    const basis = o.startsWith('attack:') ? ctx.threat.attackBasis : o.startsWith('actor:ransomlook:') ? ctx.threat.claimsBasis : ctx.threat.mispBasis;
    if (!basis) continue;
    edges.push({ node, statement: null, refs: [], basis, strength: 'weak' });
  }
  if (!edges.length) return null;
  return group(
    'same-name',
    'Shares a name with',
    'weak',
    'A shared name is not evidence of being the same. Vendors reuse and reassign names, so Tesserae keeps each of these apart. Any a source actually links are shown above instead.',
    edges.sort((a, b) => a.node.label.localeCompare(b.node.label)),
  );
}

/* ------------------------------------------------------------------ */
/* The dossier                                                         */
/* ------------------------------------------------------------------ */

export interface DossierInput {
  /** What was typed or pasted: an identifier, defanged or not, or an entity ID. */
  query: string;
  /** The node the analyst came from, to put the links that continue that path first. */
  from?: string | null;
}

/** The entity a query names, if it names one by its form. */
export function idForQuery(query: string): string | null {
  const q = refang(query.trim());
  if (!q) return null;
  if (parseEntityId(q) && /^[a-z]+:/.test(q)) return q;
  const imo = /^IMO\s?(\d{7})$/i.exec(q);
  if (imo) return entityId('vessel', `imo:${imo[1]}`);
  const lei = /^(?:LEI:?\s?)?([0-9A-Z]{20})$/i.exec(q);
  if (lei && isValidLei(lei[1]!.toUpperCase())) return entityId('company', lei[1]!.toUpperCase());
  if (/^0x[0-9a-f]{40}$/i.test(q) || /^(bc|ltc)1[02-9ac-hj-np-z]{25,87}$/.test(q) || /^[13LMT][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(q)) return entityId('wallet', q);
  if (/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(q)) {
    const c = canonicalCidr(q);
    return c ? entityId('cidr', c.cidr) : null;
  }
  if (isIpv4(q)) return entityId('ip', q);
  if (/^AS\d{1,10}$/i.test(q)) return entityId('asn', q);
  if (/^CVE-\d{4}-\d{4,}$/i.test(q)) return entityId('cve', q);
  if (/^(T\d{4}(\.\d{3})?|TA\d{4}|G\d{4}|S\d{4}|C\d{4})$/i.test(q)) return entityId('attack', q);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q)) return entityId('url', q);
  if (/^[a-f0-9]{64}$/i.test(q)) return entityId('hash', `sha256:${q}`);
  if (/^[a-f0-9]{40}$/i.test(q)) return entityId('hash', `sha1:${q}`);
  if (/^[a-f0-9]{32}$/i.test(q)) return entityId('hash', `md5:${q}`);
  if (/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(q)) return entityId('domain', q);
  return null;
}

/** The hosts an investigation must never contact. */
export function hostsToGuard(id: string): string[] {
  const p = parseEntityId(id);
  if (!p) return [];
  if (p.kind === 'ip' || p.kind === 'domain') return [p.value.toLowerCase()];
  if (p.kind === 'url') {
    try {
      return [new URL(p.value).hostname.toLowerCase().replace(/^\[|\]$/g, '')];
    } catch {
      return [];
    }
  }
  return [];
}

const DSHIELD_MEANS =
  'DShield’s sensors record whatever is sent to them, research scanners such as Censys and Shodan included, so being seen scanning is not on its own a sign of harm. A day’s file is written early the next morning and holds the reports received by then.';

const PROTOCOLS: Record<number, string> = { 6: 'TCP', 17: 'UDP' };

/** What DShield's sensors saw from an address on the stored day, naming the source and the day. */
export function dshieldSentence(s: DshieldSource): string {
  const n = (x: number) => x.toLocaleString('en-GB');
  const top = s.topPorts[0];
  const port = top ? `, most to port ${top[0]}${PROTOCOLS[top[1]] ? `/${PROTOCOLS[top[1]]}` : ''}` : '';
  return `DShield’s sensors received ${n(s.reports)} ${s.reports === 1 ? 'report' : 'reports'} from it on ${s.date} (UTC), to ${s.ports === 1 ? 'one port' : `${n(s.ports)} ports`}${port}; up to ${n(s.sensors)} ${s.sensors === 1 ? 'sensor' : 'sensors'} reported it on one port.`;
}

const UNLISTED_NOTE =
  'Not being named is not evidence of being safe: the stored lists cover a small part of hostile infrastructure, and a sample is older still.';

export function dossier(ctx: PivotContext, input: DossierInput): Omit<ApiDossier, 'guarded' | 'localOnly' | 'liveDns' | 'lookups'> | null {
  const id = idForQuery(input.query);
  if (!id) return null;
  const node = nodeFor(ctx, id);
  if (!node) return null;
  const p = parseEntityId(id)!;
  const from = input.from ?? null;
  const base = { node, statements: ctx.statements(id), notes: [] as string[] };
  switch (p.kind) {
    case 'ip':
      return { ...base, ...ipDossier(ctx, p.value, from) };
    case 'domain':
      return { ...base, ...domainDossier(ctx, p.value) };
    case 'url':
      return { ...base, ...urlDossier(p.value) };
    case 'asn':
      return { ...base, ...asnDossier(ctx, Number(p.value.slice(2)), from) };
    case 'cidr':
      return { ...base, ...cidrDossier(ctx, p.value, from) };
    case 'attack': {
      const o = ctx.threat.byAttackId.get(p.value);
      if (!o) return { ...base, verdict: `ATT&CK holds no object ${p.value} in the stored release.`, verdictLevel: 'unlisted', pivots: [] };
      return { ...base, ...attackDossier(ctx, o, from) };
    }
    case 'cve':
      return { ...base, ...cveDossier(ctx, p.value) };
    case 'actor':
      if (p.value.startsWith('ransomlook:')) return { ...base, ...ransomGroupDossier(ctx, id) };
      return { ...base, ...mispDossier(ctx, p.value.replace(/^misp:/, '')) };
    case 'breach':
      return { ...base, ...breachDossier(ctx, p.value) };
    case 'event':
      if (p.value.startsWith('ransomlook:')) return { ...base, ...claimDossier(ctx, p.value.slice('ransomlook:'.length)) };
      return { ...base, verdict: 'Tesserae has no investigation for this kind of event yet.', verdictLevel: 'unrecognised', pivots: [] };
    case 'country':
      return { ...base, ...countryDossier(ctx, p.value) };
    case 'listing':
      return { ...base, ...listingDossier(ctx.sanctions, id) };
    case 'vessel':
      return { ...base, ...(vesselDossier(ctx.sanctions, p.value, /^imo:\d{7}$/.test(p.value) ? shipHeard(ctx.r, p.value.slice(4)) : []) ?? { verdict: 'Tesserae holds no ship data keyed by MMSI yet: ships are joined by IMO number.', verdictLevel: 'unlisted' as const, pivots: [] }) };
    case 'wallet':
      return { ...base, ...walletDossier(ctx.sanctions, p.value) };
    case 'company':
      return { ...base, ...companyDossierFor(ctx.sanctions, p.value) };
    case 'hash':
      return {
        ...base,
        verdict: 'No stored source lists file hashes yet, so Tesserae can say nothing about this file.',
        verdictLevel: 'unlisted',
        pivots: [],
      };
    default:
      return { ...base, verdict: 'Tesserae has no investigation for this kind of identifier yet.', verdictLevel: 'unrecognised', pivots: [] };
  }
}

type Part = Pick<ApiDossier, 'verdict' | 'verdictLevel' | 'pivots'> & { notes?: string[] };

function c2Sentence(listings: { host: { label: string } }[]): string {
  const labels = [...new Set(listings.map((l) => `“${l.host.label}”`))];
  return `C2IntelFeeds lists it as ${labels.join(' and ')}, seen in the past 30 days`;
}

function softwareEdges(ctx: PivotContext, labels: string[]): ApiPivotEdge[] {
  const out: ApiPivotEdge[] = [];
  for (const label of new Set(labels)) {
    const fam = familyOf(label);
    const o = fam ? ctx.threat.byAttackId.get(fam.attackId) : null;
    if (!fam || !o || !ctx.infra.c2Basis) continue;
    out.push({
      node: attackNode(ctx, o),
      statement: `C2IntelFeeds labels it “${label}”. Tesserae maps that label to ATT&CK ${fam.attackId} by its own table: ${fam.basis}`,
      refs: [],
      basis: ctx.infra.c2Basis,
      strength: 'mapped',
    });
  }
  return uniqueBy(out, (e) => e.node.id);
}

function ipDossier(ctx: PivotContext, ip: string, from: string | null): Part {
  if (!isIpv4(ip)) {
    return { verdict: 'Only IPv4 addresses can be looked up so far: the stored lists and network data are IPv4.', verdictLevel: 'unrecognised', pivots: [] };
  }
  const special = specialAddress(ip);
  if (special) {
    return {
      verdict: `${special} address. It identifies nothing on the public internet, so no public list or network record can hold it.`,
      verdictLevel: 'special',
      pivots: [],
    };
  }
  const c2 = ctx.infra.c2.get(ip) ?? [];
  const lists = ctx.infra.listed.get(ip) ?? 0;
  const domains = ctx.infra.c2DomainsByIp.get(ip) ?? [];
  const net = networkOf(ctx.infra, ip);
  const pivots: ApiPivotGroup[] = [];
  const notes: string[] = [];

  if (net && ctx.infra.asnBasis) {
    const size = net.footprint ? ` AS${net.asn} announces ${addressesText(net.footprint.addresses)} in all.` : '';
    pivots.push(
      group('network', 'Network', 'stated', null, [
        {
          node: asnNode(ctx, net.asn),
          statement: `Announced in ${net.range!.start}–${net.range!.end} (${addressesText(net.range!.size)}) by AS${net.asn}, from public routing data.${size}`,
          refs: [],
          basis: ctx.infra.asnBasis,
          strength: 'stated',
        },
      ]),
    );
  }
  const sw = softwareEdges(ctx, [...c2, ...domains].map((l) => l.host.label));
  if (sw.length) pivots.push(group('software', 'Software it is listed for', 'mapped', 'The list names software in a free-text label; Tesserae maps the label to an ATT&CK identifier with a table listed in Methods.', sw));
  if (domains.length && ctx.infra.c2Basis) {
    pivots.push(
      group(
        'domains',
        'Domains the list ties to this address',
        'stated',
        null,
        domains.map((d) => ({
          node: indicatorNode('domain', d.host.host),
          statement: `C2IntelFeeds lists the domain as “${d.host.label}” and gives this address for it.`,
          refs: [],
          basis: d.basis,
          strength: 'stated' as const,
        })),
      ),
    );
  }

  const drop = dropOf(ctx.infra, ip);
  if (drop) {
    const e = dropEdge(ctx, drop, DROP_MEANS);
    if (e) pivots.push(group('drop', 'Range on Spamhaus DROP', 'stated', null, [e]));
  }
  const tor = ctx.infra.tor.has(ip);

  const parts: string[] = [];
  if (drop) parts.push(`Spamhaus DROP lists the range that holds it, ${drop.range.cidr} (${drop.range.sblId})`);
  if (c2.length) parts.push(c2Sentence(c2));
  if (domains.length) parts.push(`C2IntelFeeds gives it as the address of ${domains.length === 1 ? 'a listed domain' : `${domains.length} listed domains`}`);
  if (lists) parts.push(`${lists === 1 ? 'one of the public blocklists' : `${lists} of the public blocklists`} IPsum counts ${lists === 1 ? 'names' : 'name'} it`);
  else if (ctx.infra.ipsumState) notes.push('IPsum’s stored list does not name this address.');
  const where = net ? ` It is in AS${net.asn}${net.name ? ` (${net.name})` : ''}.` : ctx.infra.asnState ? ' No stored routing range holds it.' : '';
  if (!net && ctx.infra.asnState?.mode === 'sample') notes.push('The stored network data is a sample that keeps only the ranges around listed addresses, so most addresses have no network here.');
  if (from && from.startsWith('asn:')) notes.push('You came here from its network. Sharing a network is a weak link on its own.');
  const seen = ctx.infra.dshield.get(ip);
  const seenText = seen ? ` ${dshieldSentence(seen)}` : '';
  if (seen) notes.push(DSHIELD_MEANS);
  if (!parts.length && tor) {
    return {
      verdict: `A Tor exit: the Tor Project saw Tor traffic leave the Tor network from this address. No stored list names it.${seenText}${where}`,
      verdictLevel: 'known',
      pivots,
      notes: [TOR_MEANS, ...notes],
    };
  }
  if (!parts.length && seen) {
    return { verdict: `${seenText.trim()} No stored list names it.${where}`, verdictLevel: 'known', pivots, notes: [...notes, UNLISTED_NOTE] };
  }
  if (!parts.length) {
    return { verdict: `No stored list names this address.${where}`, verdictLevel: 'unlisted', pivots, notes: [UNLISTED_NOTE, ...notes] };
  }
  if (tor) {
    parts.push('it is also a Tor exit, by the Tor Project’s measurement');
    notes.unshift(TOR_MEANS);
  }
  const sentence = parts.join('; ');
  return { verdict: `${sentence[0]!.toUpperCase()}${sentence.slice(1)}.${seenText}${where}`, verdictLevel: 'listed', pivots, notes };
}

function domainDossier(ctx: PivotContext, domain: string): Part {
  const c2 = ctx.infra.c2.get(domain.toLowerCase()) ?? [];
  const pivots: ApiPivotGroup[] = [];
  const ips = [...new Set(c2.map((l) => l.host.ip).filter((x): x is string => !!x))];
  if (ips.length && ctx.infra.c2Basis) {
    pivots.push(
      group(
        'address',
        'Address the list gives for it',
        'stated',
        'The list’s own record of where the domain pointed. Tesserae does not resolve names: that would contact servers the domain’s owner may control.',
        ips.map((ip) => ({ node: indicatorNode('ip', ip), statement: null, refs: [], basis: ctx.infra.c2Basis!, strength: 'stated' as const })),
      ),
    );
  }
  const sw = softwareEdges(ctx, c2.map((l) => l.host.label));
  if (sw.length) pivots.push(group('software', 'Software it is listed for', 'mapped', null, sw));

  // As a victim: named in a ransomware claim, or a breached service. Neither says the domain is hostile.
  const d = domain.toLowerCase().replace(/^www\./, '');
  const claims = ctx.threat.claimsByDomain.get(d) ?? [];
  const breaches = [...(ctx.threat.breachesByDomain.get(d) ?? [])].sort((a, b) => b.addedDate.localeCompare(a.addedDate));
  if (claims.length && ctx.threat.claimsBasis) {
    pivots.push(
      group(
        'claims',
        'Ransomware claims that name it as a victim',
        'stated',
        CLAIM_MEANS,
        claims.map((c) => ({ node: claimNode(c), statement: null, refs: [ransomlookRef(c.group)], basis: ctx.threat.claimsBasis!, strength: 'stated' as const, detail: `${c.group} · ${day(c.discovered)}` })),
      ),
    );
  }
  if (breaches.length && ctx.threat.breachBasis) {
    pivots.push(
      group(
        'breaches',
        'Breaches of it that Have I Been Pwned records',
        'stated',
        null,
        breaches.map((b) => ({ node: breachNode(b), statement: null, refs: [hibpRef(b)], basis: ctx.threat.breachBasis!, strength: 'stated' as const, detail: `added ${day(b.addedDate)}` })),
      ),
    );
  }
  const sanctioned = websiteGroup(ctx.sanctions, d);
  if (sanctioned) pivots.unshift(sanctioned);
  const victim: string[] = [];
  if (sanctioned) {
    const names = sanctioned.edges.map((e) => e.node.label);
    victim.push(`a sanctions list names it as the website of ${list(names.slice(0, 2))}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`);
  }
  if (claims.length) victim.push(`RansomLook recorded ${claims.length === 1 ? 'a ransomware claim' : `${claims.length} ransomware claims`} naming it as a victim, the latest by ${claims[0]!.group}, first seen ${day(claims[0]!.discovered)}`);
  if (breaches.length) victim.push(`Have I Been Pwned records ${breaches.length === 1 ? 'a breach' : `${breaches.length} breaches`} of it, the latest added ${day(breaches[0]!.addedDate)}`);
  const victimText = victim.length ? ` ${victim.map((v) => `${v[0]!.toUpperCase()}${v.slice(1)}.`).join(' ')}` : '';
  const victimNote = 'Being named as a victim says nothing against the domain itself.';

  if (!c2.length && victim.length) {
    return {
      verdict: victimText.trim(),
      verdictLevel: sanctioned ? 'listed' : 'known',
      pivots,
      notes: [...(claims.length || breaches.length ? [victimNote] : []), ...(claims.length ? [CLAIM_MEANS] : [])],
    };
  }
  if (!c2.length) return { verdict: 'No stored list names this domain.', verdictLevel: 'unlisted', pivots, notes: [UNLISTED_NOTE] };
  const paths = [...new Set(c2.map((l) => l.host.path).filter(Boolean))];
  return {
    verdict: `${c2Sentence(c2)}.${paths.length ? ` Path seen: ${paths.slice(0, 2).join(', ')}.` : ''}${victimText}`,
    verdictLevel: 'listed',
    pivots,
    notes: ['A listed domain can be a legitimate service used as a front. Read the label before acting on it.'],
  };
}

function urlDossier(url: string): Part {
  const host = hostsToGuard(entityId('url', url))[0] ?? null;
  if (!host) return { verdict: 'This does not read as a URL.', verdictLevel: 'unrecognised', pivots: [] };
  const kind = isIpv4(host) ? 'ip' : 'domain';
  return {
    verdict: 'No stored source lists URLs yet. Its host can be looked up.',
    verdictLevel: 'unlisted',
    pivots: [group('host', 'Host in this URL', 'stated', null, [{ node: indicatorNode(kind, host), statement: 'Read from the URL itself.', refs: [], basis: TESSERAE_BASIS, strength: 'stated' }])],
  };
}

function ransomGroupDossier(ctx: PivotContext, id: string): Part {
  const g = ctx.threat.ransomGroups.get(id);
  const basis = ctx.threat.claimsBasis;
  if (!g || !basis) return { verdict: 'RansomLook’s stored claims do not name this group.', verdictLevel: 'unlisted', pivots: [] };
  const pivots: ApiPivotGroup[] = [
    group(
      'claims',
      'Claims it posted',
      'stated',
      CLAIM_MEANS,
      g.claims.map((c) => ({ node: claimNode(c), statement: null, refs: [ransomlookRef(g.name)], basis, strength: 'stated' as const, detail: day(c.discovered) })),
    ),
  ];
  const same = sameNameGroup(ctx, id, [g.name], pivots);
  if (same) pivots.push(same);
  const n = g.claims.length;
  return {
    verdict: `${g.name}: a group that posts claims on a leak site, as RansomLook tracks it. RansomLook first saw ${n === 1 ? 'one claim' : `${n} claims`} from it in the 7 days its stored list covers, the latest on ${day(g.claims[0]!.discovered)}.`,
    verdictLevel: 'known',
    pivots,
    notes: ['RansomLook’s name for the group is its only identifier here. Groups rename and split, and a shared name with an ATT&CK or MISP entry is not evidence they are the same.'],
  };
}

function claimDossier(ctx: PivotContext, uuid: string): Part {
  const c = ctx.threat.claimsByUuid.get(uuid);
  const basis = ctx.threat.claimsBasis;
  if (!c || !basis) return { verdict: 'RansomLook’s stored list holds no such claim.', verdictLevel: 'unlisted', pivots: [] };
  const gid = groupId(c.group);
  const pivots: ApiPivotGroup[] = [
    group('group', 'Group that posted it', 'stated', null, [
      { node: ransomGroupNode(gid, c.group), statement: null, refs: [ransomlookRef(c.group)], basis, strength: 'stated' },
    ]),
  ];
  const domain = victimDomain(c.victim);
  if (domain) {
    pivots.push(
      group('victim', 'Victim, by the domain the post names', 'stated', 'A victim, not a hostile host. Tesserae never contacts it.', [
        { node: indicatorNode('domain', domain), statement: null, refs: [], basis, strength: 'stated' },
      ]),
    );
  }
  return {
    verdict: `${c.group} claims “${domain ? defang(c.victim) : c.victim}” on its leak site. RansomLook first saw the post on ${day(c.discovered)}.`,
    verdictLevel: 'known',
    pivots,
    notes: [CLAIM_MEANS],
  };
}

const BREACH_FLAGS: [keyof BreachRecord, string][] = [
  ['fabricated', 'HIBP found the data to be fabricated: it is not a real breach of the service.'],
  ['spamList', 'It is a spam list, not a breach of the service.'],
  ['stealerLog', 'The data comes from information-stealing malware logs, not from the service itself.'],
  ['malware', 'The data comes from malware.'],
  ['retired', 'HIBP has retired it.'],
  ['sensitive', 'HIBP marks it sensitive: it does not show it in public searches of an address.'],
];

/** Plain-language flags HIBP sets on a breach, worst first. */
export function breachFlags(b: BreachRecord): string[] {
  const out = BREACH_FLAGS.filter(([k]) => b[k] === true).map(([, text]) => text);
  if (!b.verified && !b.fabricated) out.unshift('HIBP has not verified it.');
  if (b.malware && b.stealerLog) out.splice(out.indexOf('The data comes from malware.'), 1);
  return out;
}

function breachDossier(ctx: PivotContext, value: string): Part {
  const b = value.startsWith('hibp:') ? ctx.threat.breaches.get(value.slice(5)) : null;
  const basis = ctx.threat.breachBasis;
  if (!b || !basis) return { verdict: 'Have I Been Pwned’s stored catalogue holds no such breach.', verdictLevel: 'unlisted', pivots: [] };
  const pivots: ApiPivotGroup[] = [];
  if (b.domain) {
    pivots.push(
      group('service', 'The breached service', 'stated', 'A victim, not a hostile host. Tesserae never contacts it.', [
        { node: indicatorNode('domain', b.domain), statement: null, refs: [hibpRef(b)], basis, strength: 'stated' },
      ]),
    );
    const claims = ctx.threat.claimsByDomain.get(b.domain.replace(/^www\./, '')) ?? [];
    if (claims.length && ctx.threat.claimsBasis) {
      pivots.push(
        group(
          'claims',
          'Ransomware claims naming the same domain',
          'weak',
          `Matched by domain only: a claim and a breach of the same service can be unrelated. ${CLAIM_MEANS}`,
          claims.map((c) => ({ node: claimNode(c), statement: null, refs: [ransomlookRef(c.group)], basis: ctx.threat.claimsBasis!, strength: 'weak' as const, detail: `${c.group} · ${day(c.discovered)}` })),
        ),
      );
    }
  }
  const classes = b.dataClasses.map((x) => x.toLowerCase());
  const exposed = classes.length ? `, exposing ${list(classes.length > 4 ? [...classes.slice(0, 4), `${classes.length - 4} more kinds of data`] : classes)}` : '';
  return {
    verdict:
      `${b.title}: a breach Have I Been Pwned records${b.breachDate ? `, which it dates to ${day(b.breachDate)}` : ''}. ` +
      `HIBP added it on ${day(b.addedDate)} with ${b.pwnCount.toLocaleString('en-GB')} accounts in its copy${exposed}.` +
      (breachFlags(b).length ? ` ${breachFlags(b).join(' ')}` : ''),
    verdictLevel: 'known',
    pivots,
    notes: [
      'The count is of unique accounts in HIBP’s copy: not people, and not necessarily everyone the breach affected.',
      ...(b.description ? [`HIBP’s description: ${b.description}`] : []),
    ],
  };
}

/** Addresses a stored list names inside a block, sorted. */
function within(ips: Iterable<string>, start: number, end: number): string[] {
  const out: string[] = [];
  for (const ip of ips) {
    const n = ipv4ToInt(ip);
    if (n !== null && n >= start && n <= end) out.push(ip);
  }
  return out.sort((a, b) => (ipv4ToInt(a) ?? 0) - (ipv4ToInt(b) ?? 0));
}

function cidrDossier(ctx: PivotContext, value: string, from: string | null): Part {
  const c = canonicalCidr(value);
  if (!c) return { verdict: 'This does not read as an IPv4 address range.', verdictLevel: 'unrecognised', pivots: [] };
  const size = c.end - c.start + 1;
  const pivots: ApiPivotGroup[] = [];
  const notes: string[] = [];
  const skip = from?.startsWith('ip:') ? from.slice(3) : null;

  const drops = dropWithin(ctx.infra, c.start, c.end);
  const exact = drops.find((d) => d.start === c.start && d.end === c.end) ?? null;
  const holding = drops.filter((d) => d !== exact && d.start <= c.start && d.end >= c.end).sort((a, b) => a.end - a.start - (b.end - b.start));
  const inside = drops.filter((d) => d !== exact && !holding.includes(d));
  const others = [...holding, ...inside].map((d) => dropEdge(ctx, d, null)).filter((e): e is ApiPivotEdge => !!e);
  if (others.length) {
    pivots.push(group('drop', exact ? 'Other DROP ranges that overlap it' : 'DROP ranges that overlap it', 'stated', DROP_MEANS, others));
  }

  // Networks that announce some of it, from the routing ranges held.
  const nets = new Map<number, number>();
  for (const r of ctx.infra.ranges) {
    if (r[0] > c.end) break;
    if (r[1] < c.start) continue;
    const overlap = Math.min(r[1], c.end) - Math.max(r[0], c.start) + 1;
    nets.set(r[2], (nets.get(r[2]) ?? 0) + overlap);
  }
  if (nets.size && ctx.infra.asnBasis) {
    pivots.push(
      group(
        'network',
        nets.size === 1 ? 'Network that announces it' : 'Networks that announce parts of it',
        'stated',
        null,
        [...nets]
          .sort((a, b) => b[1] - a[1])
          .map(([asn, n]) => ({
            node: asnNode(ctx, asn),
            statement: `Announces ${addressesText(n)} of it, from public routing data.`,
            refs: [],
            basis: ctx.infra.asnBasis!,
            strength: 'stated' as const,
          })),
      ),
    );
  } else if (ctx.infra.asnState) {
    notes.push(
      ctx.infra.asnState.mode === 'sample'
        ? 'No stored routing range overlaps it. The stored network data is a sample, so it may be announced all the same.'
        : 'No routing range in the stored data overlaps it: nobody announced it when the data was built. Unannounced space on DROP is often held for later misuse.',
    );
  }

  const c2 = within(new Set([...ctx.infra.c2.keys(), ...ctx.infra.c2DomainsByIp.keys()].filter(isIpv4)), c.start, c.end).filter((ip) => ip !== skip);
  if (c2.length && ctx.infra.c2Basis) {
    pivots.push(
      group(
        'c2',
        'Command-and-control hosts listed in it',
        'weak',
        'Sharing a range is a weak link on its own.',
        c2.map((ip) => ({ node: indicatorNode('ip', ip), statement: null, refs: [], basis: ctx.infra.c2Basis!, strength: 'weak' as const })),
      ),
    );
  }
  const listed = within(ctx.infra.listed.keys(), c.start, c.end).filter((ip) => ip !== skip && !c2.includes(ip));
  if (listed.length && ctx.infra.ipsumBasis) {
    pivots.push(
      group(
        'listed',
        'Blocklisted addresses in it',
        'weak',
        `Sharing a range is a weak link on its own.${ctx.infra.ipsumState?.mode === 'sample' ? ' The stored IPsum sample keeps addresses on three or more lists, so it undercounts.' : ''}`,
        listed.map((ip) => {
          const n = ctx.infra.listed.get(ip) ?? 0;
          return { node: indicatorNode('ip', ip), statement: null, refs: [], basis: ctx.infra.ipsumBasis!, strength: 'weak' as const, detail: `on ${n} ${n === 1 ? 'list' : 'lists'}` };
        }),
        25,
      ),
    );
  }
  const tor = within(ctx.infra.tor, c.start, c.end).filter((ip) => ip !== skip);
  if (tor.length && ctx.infra.torBasis) {
    pivots.push(
      group('tor', 'Tor exits in it', 'weak', TOR_MEANS, tor.map((ip) => ({ node: indicatorNode('ip', ip), statement: null, refs: [], basis: ctx.infra.torBasis!, strength: 'weak' as const })), 25),
    );
  }

  const what = `${c.cidr}: ${addressesText(size)}.`;
  const counts = [
    c2.length ? `${c2.length} command-and-control ${c2.length === 1 ? 'host' : 'hosts'}` : null,
    listed.length ? `${listed.length} blocklisted ${listed.length === 1 ? 'address' : 'addresses'}` : null,
    tor.length ? `${tor.length} Tor ${tor.length === 1 ? 'exit' : 'exits'}` : null,
  ].filter(Boolean);
  const countText = counts.length ? ` Stored lists name ${counts.length > 1 ? `${counts.slice(0, -1).join(', ')} and ${counts.at(-1)}` : counts[0]} in it.` : '';
  if (exact || holding.length) {
    const d = exact ?? holding[0]!;
    const e = exact ? dropEdge(ctx, exact, DROP_MEANS) : null;
    if (e) pivots.unshift(group('listing', 'Spamhaus listing', 'stated', null, [e]));
    return {
      verdict: `${what} ${
        exact
          ? `Spamhaus DROP lists it as ${d.range.sblId}.${holding[0] ? ` It lies inside ${holding[0].range.cidr} (${holding[0].range.sblId}), also on DROP.` : ''}`
          : `It lies inside ${d.range.cidr}, which Spamhaus DROP lists as ${d.range.sblId}.`
      }${countText}`,
      verdictLevel: 'listed',
      pivots,
      notes,
    };
  }
  if (inside.length || counts.length) {
    const dropText = inside.length ? ` Spamhaus DROP lists ${inside.length === 1 ? 'one range' : `${inside.length} ranges`} inside it.` : '';
    return { verdict: `${what}${dropText}${countText}`, verdictLevel: inside.length || c2.length || listed.length ? 'listed' : 'known', pivots, notes };
  }
  return { verdict: `${what} No stored list names it or anything in it.`, verdictLevel: 'unlisted', pivots, notes: [UNLISTED_NOTE, ...notes] };
}

function asnDossier(ctx: PivotContext, asn: number, from: string | null): Part {
  const dropNet = ctx.infra.dropNetworks.get(asn) ?? null;
  const name = ctx.infra.asnNames.get(asn) ?? dropNet?.name ?? null;
  const held = ctx.infra.held.get(asn);
  const footprint = ctx.infra.complete(asn) ? held : null;
  const hosts = ctx.infra.byAsn.get(asn) ?? { c2: [], listed: [], tor: [], drop: [] };
  const skip = from?.startsWith('ip:') ? from.slice(3) : null;
  const large = footprint ? footprint.addresses >= LARGE_NETWORK : null;
  const sizeText = footprint
    ? `It announces ${addressesText(footprint.addresses)} in ${footprint.ranges.toLocaleString('en-GB')} ${footprint.ranges === 1 ? 'range' : 'ranges'}.`
    : `Tesserae holds only ${held?.ranges ?? 0} of its ranges, so its size is not known here.`;
  const weakNote = `${footprint ? `AS${asn} announces ${addressesText(footprint.addresses)}.` : `The size of AS${asn} is not known from the stored data.`} ${
    large
      ? 'A network this large is shared by many unrelated customers: being in it is not evidence of a link.'
      : 'Sharing a network is weak evidence of a link on its own.'
  }`;
  const pivots: ApiPivotGroup[] = [];
  const c2 = hosts.c2.filter((ip) => ip !== skip).sort((a, b) => (ipv4ToInt(a) ?? 0) - (ipv4ToInt(b) ?? 0));
  if (c2.length && ctx.infra.c2Basis) {
    pivots.push(
      group(
        'c2',
        'Command-and-control hosts listed in this network',
        'weak',
        `${weakNote}${skip && hosts.c2.includes(skip) ? ` Not counting ${defang(skip)}, where this trail came from.` : ''}`,
        c2.map((ip) => {
          const l = ctx.infra.c2.get(ip) ?? ctx.infra.c2DomainsByIp.get(ip) ?? [];
          return { node: indicatorNode('ip', ip), statement: l[0] ? `Listed as “${l[0].host.label}”.` : null, refs: [], basis: ctx.infra.c2Basis!, strength: 'weak' as const };
        }),
      ),
    );
  }
  const listed = hosts.listed
    .filter((ip) => ip !== skip && !ctx.infra.c2.has(ip))
    .map((ip) => ({ ip, n: ctx.infra.listed.get(ip) ?? 0 }))
    .sort((a, b) => b.n - a.n || (ipv4ToInt(a.ip) ?? 0) - (ipv4ToInt(b.ip) ?? 0));
  if (listed.length && ctx.infra.ipsumBasis) {
    pivots.push(
      group(
        'listed',
        'Other blocklisted addresses in this network',
        'weak',
        `${weakNote}${ctx.infra.ipsumState?.mode === 'sample' ? ' The stored IPsum sample keeps addresses on three or more lists, so it undercounts.' : ''}${
          skip && hosts.listed.includes(skip) ? ` Not counting ${defang(skip)}, where this trail came from.` : ''
        }`,
        listed.map(({ ip, n }) => ({
          node: indicatorNode('ip', ip),
          statement: null,
          refs: [],
          basis: ctx.infra.ipsumBasis!,
          strength: 'weak' as const,
          detail: `on ${n} ${n === 1 ? 'list' : 'lists'}`,
        })),
        25,
      ),
    );
  }
  const dropEdges = hosts.drop.map((d) => dropEdge(ctx, d, null)).filter((e): e is ApiPivotEdge => !!e);
  if (dropEdges.length) {
    pivots.unshift(
      group(
        'drop',
        'Ranges it announces that are on Spamhaus DROP',
        'stated',
        `${DROP_MEANS} Which network announces a range is from public routing data.`,
        dropEdges,
      ),
    );
  }
  const tor = hosts.tor.filter((ip) => ip !== skip).sort((a, b) => (ipv4ToInt(a) ?? 0) - (ipv4ToInt(b) ?? 0));
  if (tor.length && ctx.infra.torBasis) {
    pivots.push(
      group(
        'tor',
        'Tor exits in this network',
        'weak',
        `${TOR_MEANS} Volunteers run them in ordinary hosting networks, so they say little about the network.`,
        tor.map((ip) => ({ node: indicatorNode('ip', ip), statement: null, refs: [], basis: ctx.infra.torBasis!, strength: 'weak' as const })),
        25,
      ),
    );
  }
  const dropSentence = dropNet
    ? `Spamhaus ASN-DROP lists it${dropNet.name && dropNet.name !== name ? ` as ${dropNet.name}` : ''}${dropNet.cc ? `, with the country ${ctx.countryName(dropNet.cc) ?? dropNet.cc}` : ''}: Spamhaus says spam or cyber-crime operations control it, or took it over. `
    : '';
  const counts = [
    hosts.drop.length ? `${hosts.drop.length} ${hosts.drop.length === 1 ? 'range' : 'ranges'} on Spamhaus DROP` : null,
    hosts.c2.length ? `${hosts.c2.length} command-and-control ${hosts.c2.length === 1 ? 'host' : 'hosts'}` : null,
    hosts.listed.length ? `${hosts.listed.length} blocklisted ${hosts.listed.length === 1 ? 'address' : 'addresses'}` : null,
  ].filter(Boolean);
  const countText = counts.length
    ? ` Stored lists name ${counts.length > 1 ? `${counts.slice(0, -1).join(', ')} and ${counts.at(-1)}` : counts[0]} in it.`
    : ' No stored list names an address in it.';
  const torText = hosts.tor.length ? ` It also holds ${hosts.tor.length} Tor ${hosts.tor.length === 1 ? 'exit' : 'exits'}.` : '';
  const title = name ? `${name} (AS${asn})` : `AS${asn}`;
  if (!held) {
    return {
      verdict: dropNet ? `${title}. ${dropSentence}Tesserae holds no routing ranges for it.` : `Tesserae holds no routing ranges for AS${asn}.`,
      verdictLevel: dropNet ? 'listed' : 'unlisted',
      pivots,
      notes: ctx.infra.asnState?.mode === 'sample' ? ['The stored network data is a sample that keeps only the networks around listed addresses.'] : [],
    };
  }
  return {
    verdict: `${title}. ${dropSentence}${sizeText}${countText}${torText}`,
    verdictLevel: dropNet ? 'listed' : 'known',
    pivots,
  };
}

function vulnEdges(ctx: PivotContext, rels: AttackRelationship[], end: 'source' | 'target'): ApiPivotEdge[] {
  const out: ApiPivotEdge[] = [];
  for (const rel of rels) {
    if (!rel.description || !ctx.threat.attackBasis) continue;
    const other = endOf(ctx, rel[end]);
    for (const cve of extractCveMentions(rel.description)) {
      const v = ctx.vuln(entityId('cve', cve));
      out.push({
        node: cveNode(ctx, cve),
        statement: plain(rel),
        refs: refsOf(rel),
        basis: ctx.threat.attackBasis,
        strength: 'stated',
        ...(other ? { via: refTo(ctx, other.shown) } : {}),
        ...(v ? { tier: v.tier } : {}),
      });
    }
  }
  return uniqueBy(out, (e) => `${e.node.id}|${e.via?.id ?? ''}`).sort((a, b) => compareCveIds(b.node.officialId ?? '', a.node.officialId ?? ''));
}

function attackDossier(ctx: PivotContext, o: AttackObject, from: string | null): Part {
  const t = ctx.threat;
  const type = ATTACK_TYPE[o.type]!;
  const id = entityId('attack', o.attackId!);
  const pivots: ApiPivotGroup[] = [];
  const notes: string[] = [];
  const inAttack = t.release ? `ATT&CK ${t.release}` : 'ATT&CK';

  if (o.revoked) {
    const next = successorOf(t, o.stixId);
    return {
      verdict: `ATT&CK revoked ${o.attackId} ${o.name}${next ? ` and replaced it with ${next.attackId} ${techniqueLabelOr(ctx, next)}` : ''}.`,
      verdictLevel: 'known',
      pivots: next && t.attackBasis
        ? [group('successor', 'Replaced by', 'stated', null, [{ node: attackNode(ctx, next), statement: 'ATT&CK’s revoked-by relationship.', refs: [], basis: t.attackBasis, strength: 'stated' }])]
        : [],
    };
  }

  const usesFrom = t.usesFrom.get(o.stixId) ?? [];
  const usesTo = t.usesTo.get(o.stixId) ?? [];

  if (type === 'group' || type === 'campaign') {
    const software = uniqueBy(
      usesFrom.filter((r) => ['malware', 'tool'].includes(t.byStix.get(r.target)?.type ?? '')).map((r) => attackEdge(ctx, r, 'target')).filter((e): e is ApiPivotEdge => !!e),
      (e) => e.node.id,
    ).sort((a, b) => a.node.label.localeCompare(b.node.label));
    const fromTech = from?.startsWith('attack:') ? t.byAttackId.get(from.slice(7)) : null;
    const techniqueRels = usesFrom.filter((r) => t.byStix.get(r.target)?.type === 'attack-pattern');
    const techniques = uniqueBy(
      techniqueRels
        .map((r) => {
          const n = r.description ? extractCveMentions(r.description).length : 0;
          const target = t.byStix.get(r.target);
          const tactic = target?.tactics.map((s) => t.tacticByShort.get(s)?.name).filter(Boolean).join(', ');
          return attackEdge(ctx, r, 'target', [tactic, n ? `names ${n} ${n === 1 ? 'vulnerability' : 'vulnerabilities'}` : null].filter(Boolean).join(' · ') || undefined);
        })
        .filter((e): e is ApiPivotEdge => !!e),
      (e) => e.node.id,
    ).sort((a, b) => Number(/names \d/.test(b.detail ?? '')) - Number(/names \d/.test(a.detail ?? '')) || (a.node.officialId ?? '').localeCompare(b.node.officialId ?? ''));
    const vulns = vulnEdges(ctx, usesFrom, 'target');
    if (vulns.length) {
      pivots.push(group('vulnerabilities', 'Vulnerabilities ATT&CK names in its links', 'stated', 'Named in the text ATT&CK gives for how it uses a technique or tool, with the reports it cites.', vulns));
    }
    if (techniques.length) {
      pivots.push(group('techniques', 'Techniques it uses', 'stated', 'Those whose text names a vulnerability come first.', techniques, TECHNIQUE_CAP));
    }
    if (software.length) pivots.push(group('software', 'Software it uses', 'stated', null, software));
    const camps = (t.campaignsOf.get(o.stixId) ?? []).map((r) => attackEdge(ctx, r, 'source')).filter((e): e is ApiPivotEdge => !!e);
    if (camps.length) pivots.push(group('campaigns', 'Campaigns attributed to it', 'stated', null, camps));
    const attr = (t.attributedTo.get(o.stixId) ?? []).map((r) => attackEdge(ctx, r, 'target')).filter((e): e is ApiPivotEdge => !!e);
    if (attr.length) pivots.push(group('attributed', 'Attributed to', 'stated', null, attr));
    const misp = mispEdgesFor(ctx, o);
    if (misp.length) {
      pivots.push(
        group('misp', 'MISP threat actors linked to it', 'stated', misp.length > 1 ? `MISP links ${misp.length} of its actors here. Each is MISP’s statement; none is merged.` : 'MISP’s statement; nothing is merged.', misp),
      );
    }
    const same = sameNameGroup(ctx, id, [o.name, ...o.aliases], pivots);
    if (same) pivots.push(same);
    if (fromTech) notes.push(`You came here from ${fromTech.attackId} ${techniqueLabelOr(ctx, fromTech)}.`);
    notes.push('ATT&CK states no country for groups. Any attribution is in its description and the reports it cites.');
    const counts = [
      software.length ? `${software.length} ${software.length === 1 ? 'piece' : 'pieces'} of software` : null,
      techniques.length ? `${techniques.length} ${techniques.length === 1 ? 'technique' : 'techniques'}` : null,
      vulns.length ? `${new Set(vulns.map((v) => v.node.id)).size} named ${vulns.length === 1 ? 'vulnerability' : 'vulnerabilities'}` : null,
    ].filter(Boolean);
    const seen = type === 'campaign' && o.lastSeen ? ` Last seen ${o.lastSeen.slice(0, 7)}, as ATT&CK states it.` : '';
    return {
      verdict: `${o.name} (${o.attackId}), a ${type} in ${inAttack}${counts.length ? `, linked to ${counts.join(', ')}` : ''}.${seen}`,
      verdictLevel: 'known',
      pivots,
      notes,
    };
  }

  if (type === 'malware' || type === 'tool') {
    const users = uniqueBy(usesTo.map((r) => attackEdge(ctx, r, 'source')).filter((e): e is ApiPivotEdge => !!e), (e) => e.node.id).sort(
      (a, b) => Number(b.node.kindLabel.startsWith('Group')) - Number(a.node.kindLabel.startsWith('Group')) || a.node.label.localeCompare(b.node.label),
    );
    if (users.length) pivots.push(group('users', 'Groups and campaigns that use it', 'stated', null, users));
    const hosts = [...t.infrastructure.flatMap((st) => st.records)].filter((h) => h.family === o.attackId);
    if (hosts.length && ctx.infra.c2Basis) {
      pivots.push(
        group(
          'hosts',
          'Hosts listed as its servers',
          'mapped',
          `C2IntelFeeds labels these “${hosts[0]!.label}”; Tesserae maps the label to ${o.attackId} (Methods). ${
            o.attackId === 'S0154' ? 'Cobalt Strike is sold commercially and cracked copies are common, so a server is not evidence of any one group.' : ''
          }`.trim(),
          hosts.map((h) => ({
            node: indicatorNode(h.kind, h.host),
            statement: h.kind === 'domain' && h.ip ? `Listed with address ${defang(h.ip)}.` : null,
            refs: [],
            basis: ctx.infra.c2Basis!,
            strength: 'mapped' as const,
          })),
        ),
      );
    }
    const techniques = uniqueBy(
      usesFrom.filter((r) => t.byStix.get(r.target)?.type === 'attack-pattern').map((r) => attackEdge(ctx, r, 'target')).filter((e): e is ApiPivotEdge => !!e),
      (e) => e.node.id,
    ).sort((a, b) => (a.node.officialId ?? '').localeCompare(b.node.officialId ?? ''));
    if (techniques.length) pivots.push(group('techniques', 'Techniques it uses', 'stated', null, techniques, TECHNIQUE_CAP));
    else if (t.attackState?.mode === 'sample') notes.push('The stored ATT&CK sample keeps the techniques of Cobalt Strike only, among software.');
    const same = sameNameGroup(ctx, id, [o.name, ...o.aliases], pivots);
    if (same) pivots.push(same);
    const listed = hosts.length ? `; C2IntelFeeds lists ${hosts.length} hosts that Tesserae maps to it` : '';
    return {
      verdict: `${o.name} (${o.attackId}), ${type} in ${inAttack}. ATT&CK links ${users.length} ${users.length === 1 ? 'group or campaign' : 'groups and campaigns'} to it${listed}.`,
      verdictLevel: 'known',
      pivots,
      notes,
    };
  }

  if (type === 'technique') {
    const fromObj = from?.startsWith('attack:') ? t.byAttackId.get(from.slice(7)) : null;
    let vulns = vulnEdges(ctx, usesTo, 'source');
    if (fromObj) {
      const first = vulns.filter((v) => v.via?.officialId === fromObj.attackId);
      vulns = [...first, ...vulns.filter((v) => v.via?.officialId !== fromObj.attackId)];
      if (first.length) notes.push(`The first ${first.length === 1 ? 'vulnerability is' : `${first.length} vulnerabilities are`} named for ${fromObj.name}, where you came from.`);
    }
    if (vulns.length) pivots.push(group('vulnerabilities', 'Vulnerabilities named in uses of it', 'stated', 'Named in the text ATT&CK gives for how a group, campaign or tool uses this technique.', vulns));
    const users = uniqueBy(usesTo.map((r) => attackEdge(ctx, r, 'source')).filter((e): e is ApiPivotEdge => !!e), (e) => e.node.id).sort((a, b) =>
      a.node.label.localeCompare(b.node.label),
    );
    if (users.length) pivots.push(group('users', 'Groups, campaigns and software that use it', 'stated', t.attackState?.mode === 'sample' ? 'The stored sample keeps the software links of Cobalt Strike only.' : null, users));
    const parent = t.parent.get(o.stixId);
    const p = parent ? t.byStix.get(parent) : null;
    if (p && t.attackBasis) pivots.push(group('parent', 'Sub-technique of', 'stated', null, [{ node: attackNode(ctx, p), statement: null, refs: [], basis: t.attackBasis, strength: 'stated' }]));
    const subs = (t.children.get(o.stixId) ?? []).map((s) => t.byStix.get(s)).filter((x): x is AttackObject => !!x && !x.revoked);
    if (subs.length && t.attackBasis) {
      pivots.push(group('subtechniques', 'Sub-techniques', 'stated', null, subs.map((s) => ({ node: attackNode(ctx, s), statement: null, refs: [], basis: t.attackBasis!, strength: 'stated' as const }))));
    }
    const tactics = o.tactics.map((s) => t.tacticByShort.get(s)?.name).filter(Boolean);
    return {
      verdict: `${techniqueLabel(t, o)} (${o.attackId}), a technique${tactics.length ? ` for ${tactics.join(' and ')}` : ''}. ATT&CK links ${users.length} ${users.length === 1 ? 'user' : 'users'} to it${vulns.length ? ` and names ${new Set(vulns.map((v) => v.node.id)).size} vulnerabilities in those links` : ''}.`,
      verdictLevel: 'known',
      pivots,
      notes,
    };
  }

  return { verdict: `${o.name} (${o.attackId}), a ${type} in ${inAttack}.`, verdictLevel: 'known', pivots };
}

function techniqueLabelOr(ctx: PivotContext, o: AttackObject): string {
  return o.type === 'attack-pattern' ? techniqueLabel(ctx.threat, o) : o.name;
}

function mispEdgesFor(ctx: PivotContext, o: AttackObject): ApiPivotEdge[] {
  const basis = ctx.threat.mispBasis;
  if (!basis) return [];
  return (ctx.threat.mispLinks.get(o.stixId) ?? [])
    .map(({ actor, how }) => ({
      node: mispNode(actor.uuid, actor.name),
      statement: how.join(' '),
      refs: [],
      basis,
      strength: 'stated' as const,
    }))
    .sort((a, b) => a.node.label.localeCompare(b.node.label));
}

function cveDossier(ctx: PivotContext, cve: string): Part {
  const t = ctx.threat;
  const rels = [...t.usesFrom.values()].flat().filter((r) => r.description && extractCveMentions(r.description).includes(cve.toUpperCase()));
  const users: ApiPivotEdge[] = [];
  for (const r of rels) {
    const e = attackEdge(ctx, r, 'source');
    const via = endOf(ctx, r.target);
    if (e) users.push({ ...e, ...(via ? { via: refTo(ctx, via.shown) } : {}) });
  }
  const pivots: ApiPivotGroup[] = [];
  if (users.length) {
    pivots.push(group('exploited-by', 'Groups and campaigns ATT&CK says exploited it', 'stated', 'From the text ATT&CK gives for each link, with the reports it cites.', uniqueBy(users, (e) => e.node.id)));
  }
  const v = ctx.vuln(entityId('cve', cve));
  const who = users.length ? ` ATT&CK names it in the activity of ${new Set(users.map((u) => u.node.id)).size === 1 ? users[0]!.node.label : `${new Set(users.map((u) => u.node.id)).size} groups and campaigns`}.` : '';
  return {
    verdict: v
      ? `${cve.toUpperCase()}: ${v.title}. Its urgency tier is ${TIER_LABEL[v.tier]}.${who}`
      : `Tesserae holds no record for ${cve.toUpperCase()}.${who}`,
    verdictLevel: v || users.length ? 'known' : 'unlisted',
    pivots,
  };
}

function mispDossier(ctx: PivotContext, uuid: string): Part {
  const a = ctx.threat.mispActors.get(uuid);
  const basis = ctx.threat.mispBasis;
  if (!a || !basis) return { verdict: 'MISP’s stored galaxy holds no such actor.', verdictLevel: 'unlisted', pivots: [] };
  const pivots: ApiPivotGroup[] = [];
  const edges = new Map<string, ApiPivotEdge>();
  for (const [stix, entries] of ctx.threat.mispLinks) {
    const entry = entries.find((e) => e.actor.uuid === uuid);
    const o = ctx.threat.byStix.get(stix);
    if (!entry || !o?.attackId) continue;
    const node = attackNode(ctx, o);
    edges.set(node.id, { node, statement: entry.how.join(' '), refs: [], basis, strength: 'stated' });
  }
  if (edges.size) {
    pivots.push(
      group('attack', 'ATT&CK objects MISP links it to', 'stated', edges.size > 1 ? 'Each is MISP’s statement. Where they disagree, both are shown and none is picked.' : 'MISP’s statement; nothing is merged.', [...edges.values()]),
    );
  }
  if (a.country) {
    pivots.push(group('country', 'Said to operate from', 'stated', 'MISP’s statement, not a finding.', [{ node: countryNode(ctx, a.country), statement: null, refs: [], basis, strength: 'stated' }]));
  }
  const same = sameNameGroup(ctx, entityId('actor', `misp:${uuid}`), [a.name, ...a.synonyms], pivots);
  if (same) pivots.push(same);
  return {
    verdict: `${a.name}, a threat actor in MISP’s community galaxy${a.country ? `, said to operate from ${ctx.countryName(a.country) ?? a.country}` : ''}${a.sponsor ? `; suspected sponsor “${a.sponsor}”` : ''}.`,
    verdictLevel: 'known',
    pivots,
    notes: ['MISP’s galaxy is community-maintained and carries no version date. Its country and sponsor are its statements.'],
  };
}

function countryDossier(ctx: PivotContext, iso2: string): Part {
  const basis = ctx.threat.mispBasis;
  const actors = [...ctx.threat.mispActors.values()].filter((a) => a.country === iso2.toUpperCase());
  const pivots: ApiPivotGroup[] = [];
  if (actors.length && basis) {
    pivots.push(
      group(
        'actors',
        'Threat actors MISP says operate from it',
        'stated',
        'MISP’s statements, which vary in age and evidence. Being listed here is not a finding about the state.',
        actors.map((a) => ({ node: mispNode(a.uuid, a.name), statement: a.sponsor ? `Suspected sponsor: ${a.sponsor}.` : null, refs: [], basis, strength: 'stated' as const })).sort((x, y) => x.node.label.localeCompare(y.node.label)),
        100,
      ),
    );
  }
  const name = ctx.countryName(iso2) ?? iso2;
  return {
    verdict: actors.length ? `${name}. MISP’s galaxy says ${actors.length} threat ${actors.length === 1 ? 'actor operates' : 'actors operate'} from it.` : `${name}. No stored threat source places an actor here.`,
    verdictLevel: actors.length ? 'known' : 'unlisted',
    pivots,
  };
}

/* ------------------------------------------------------------------ */
/* The infrastructure panel                                            */
/* ------------------------------------------------------------------ */

export function infraSummary(ctx: PivotContext): ApiInfraSummary {
  const { infra, threat } = ctx;
  const lists: ApiInfraList[] = [];
  const c2Ips = [...infra.c2.values()].flat().filter((l) => l.endpoint === 'ips');
  const c2Domains = [...infra.c2.values()].flat().filter((l) => l.endpoint === 'domains');
  if (infra.c2Basis) {
    lists.push({ sourceId: 'c2intel-feeds', basis: c2Ips[0]?.basis ?? infra.c2Basis, what: 'Command-and-control addresses, past 30 days', count: c2Ips.length, sampleNote: null });
    if (c2Domains.length) lists.push({ sourceId: 'c2intel-feeds', basis: c2Domains[0]!.basis, what: 'Command-and-control domains, past 30 days', count: c2Domains.length, sampleNote: null });
  }
  if (infra.ipsumBasis && infra.ipsumState) {
    lists.push({
      sourceId: 'ipsum',
      basis: infra.ipsumBasis,
      what: 'Addresses on public blocklists, with how many lists name each',
      count: infra.ipsumState.records.length,
      sampleNote: infra.ipsumState.mode === 'sample' ? 'The stored sample keeps addresses on three or more lists.' : null,
    });
  }
  if (infra.dropBasis && infra.drop.length) {
    lists.push({
      sourceId: 'spamhaus-drop',
      basis: infra.dropBasis,
      what: 'Address ranges Spamhaus says spam or cyber-crime operations lease or took over',
      count: infra.drop.length,
      sampleNote: null,
    });
  }
  if (infra.dropNetworksBasis && infra.dropNetworks.size) {
    lists.push({ sourceId: 'spamhaus-drop', basis: infra.dropNetworksBasis, what: 'Networks Spamhaus says such operations control', count: infra.dropNetworks.size, sampleNote: null });
  }
  if (infra.dshieldBasis && infra.dshield.size) {
    lists.push({
      sourceId: 'dshield',
      basis: infra.dshieldBasis,
      what: `Addresses DShield’s sensors received reports from on ${[...infra.dshield.values()][0]!.date}: context, not a finding`,
      count: infra.dshield.size,
      sampleNote: infra.dshieldState?.mode === 'sample' ? `The stored sample keeps addresses at least ${DAILY_SOURCES_BUNDLE_MIN_SENSORS} sensors reported on one port, and those on the stored C2 list.` : null,
    });
  }
  if (infra.torBasis && infra.tor.size) {
    lists.push({ sourceId: 'tor-exits', basis: infra.torBasis, what: 'Tor exit addresses: context, not a finding', count: infra.tor.size, sampleNote: null });
  }
  const networks: ApiInfraNetwork[] = [...infra.byAsn]
    .filter(([, v]) => v.c2.length > 0)
    .map(([asn, v]) => ({ node: asnNode(ctx, asn), c2: v.c2.length, listed: v.listed.length, addresses: infra.complete(asn) ? (infra.held.get(asn)?.addresses ?? null) : null }))
    .sort((a, b) => b.c2 - a.c2 || b.listed - a.listed)
    .slice(0, 6);
  const fam = new Map<string, { hosts: number; label: string }>();
  for (const l of [...infra.c2.values()].flat()) {
    if (!l.host.family) continue;
    const f = fam.get(l.host.family) ?? { hosts: 0, label: l.host.label };
    f.hosts++;
    fam.set(l.host.family, f);
  }
  const families = [...fam]
    .map(([id, f]) => {
      const o = threat.byAttackId.get(id);
      return o ? { node: attackNode(ctx, o), ...f } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const notes = [
    'Listed hosts cluster in large hosting and cloud networks, which rent to anyone. A network’s count says where servers are rented, not who runs them.',
  ];
  if (!lists.length) notes.push('No infrastructure list is stored.');
  return { lists, networks, families, example: c2Ips[0]?.host.host ?? null, notes };
}
