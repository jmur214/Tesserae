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
import { compareCveIds, defang, entityId, extractCveMentions, ipv4ToInt, isIpv4, parseEntityId, refang } from '@tesserae/core';
import type { AttackObject, AttackRelationship } from '@tesserae/sources';
import { attackCitations, attackPlainText, familyOf } from '@tesserae/sources';
import { attackKindLabel, KIND_LABEL } from './describe';
import { addressesText, LARGE_NETWORK, networkOf, specialAddress, type InfraIndex } from './infra';
import type { IntelReader } from './reader';
import { successorOf, techniqueLabel, THREAT_TYPE_LABEL, type ThreatIndex } from './threat';
import { TIER_LABEL } from './vulns';

export interface PivotContext {
  r: IntelReader;
  threat: ThreatIndex;
  infra: InfraIndex;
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

function asnNode(ctx: PivotContext, asn: number): ApiNode {
  const name = ctx.infra.asnNames.get(asn);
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
      const uuid = p.value.replace(/^misp:/, '');
      const a = ctx.threat.mispActors.get(uuid);
      return a ? mispNode(uuid, a.name) : null;
    }
    case 'country':
      return countryNode(ctx, p.value);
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
    const basis = o.startsWith('attack:') ? ctx.threat.attackBasis : ctx.threat.mispBasis;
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
    case 'attack': {
      const o = ctx.threat.byAttackId.get(p.value);
      if (!o) return { ...base, verdict: `ATT&CK holds no object ${p.value} in the stored release.`, verdictLevel: 'unlisted', pivots: [] };
      return { ...base, ...attackDossier(ctx, o, from) };
    }
    case 'cve':
      return { ...base, ...cveDossier(ctx, p.value) };
    case 'actor':
      return { ...base, ...mispDossier(ctx, p.value.replace(/^misp:/, '')) };
    case 'country':
      return { ...base, ...countryDossier(ctx, p.value) };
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

  const parts: string[] = [];
  if (c2.length) parts.push(c2Sentence(c2));
  if (domains.length) parts.push(`C2IntelFeeds gives it as the address of ${domains.length === 1 ? 'a listed domain' : `${domains.length} listed domains`}`);
  if (lists) parts.push(`${lists === 1 ? 'one of the public blocklists' : `${lists} of the public blocklists`} IPsum counts ${lists === 1 ? 'names' : 'name'} it`);
  else if (ctx.infra.ipsumState) notes.push('IPsum’s stored list does not name this address.');
  const where = net ? ` It is in AS${net.asn}${net.name ? ` (${net.name})` : ''}.` : ctx.infra.asnState ? ' No stored routing range holds it.' : '';
  if (!net && ctx.infra.asnState?.mode === 'sample') notes.push('The stored network data is a sample that keeps only the ranges around listed addresses, so most addresses have no network here.');
  if (from && from.startsWith('asn:')) notes.push('You came here from its network. Sharing a network is a weak link on its own.');
  if (!parts.length) {
    return { verdict: `No stored list names this address.${where}`, verdictLevel: 'unlisted', pivots, notes: [UNLISTED_NOTE, ...notes] };
  }
  const sentence = parts.join('; ');
  return { verdict: `${sentence[0]!.toUpperCase()}${sentence.slice(1)}.${where}`, verdictLevel: 'listed', pivots, notes };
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
  if (!c2.length) return { verdict: 'No stored list names this domain.', verdictLevel: 'unlisted', pivots, notes: [UNLISTED_NOTE] };
  const paths = [...new Set(c2.map((l) => l.host.path).filter(Boolean))];
  return {
    verdict: `${c2Sentence(c2)}.${paths.length ? ` Path seen: ${paths.slice(0, 2).join(', ')}.` : ''}`,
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

function asnDossier(ctx: PivotContext, asn: number, from: string | null): Part {
  const name = ctx.infra.asnNames.get(asn) ?? null;
  const held = ctx.infra.held.get(asn);
  const footprint = ctx.infra.complete(asn) ? held : null;
  const hosts = ctx.infra.byAsn.get(asn) ?? { c2: [], listed: [] };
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
  if (!held) {
    return {
      verdict: `Tesserae holds no routing ranges for AS${asn}.`,
      verdictLevel: 'unlisted',
      pivots,
      notes: ctx.infra.asnState?.mode === 'sample' ? ['The stored network data is a sample that keeps only the networks around listed addresses.'] : [],
    };
  }
  const counts = [
    hosts.c2.length ? `${hosts.c2.length} command-and-control ${hosts.c2.length === 1 ? 'host' : 'hosts'}` : null,
    hosts.listed.length ? `${hosts.listed.length} blocklisted ${hosts.listed.length === 1 ? 'address' : 'addresses'}` : null,
  ].filter(Boolean);
  return {
    verdict: `${name ? `${name} (AS${asn})` : `AS${asn}`}. ${sizeText}${counts.length ? ` Stored lists name ${counts.join(' and ')} in it.` : ' No stored list names an address in it.'}`,
    verdictLevel: 'known',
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
