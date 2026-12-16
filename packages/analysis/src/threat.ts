/**
 * Actors, software and techniques. Every object is known by the identifier
 * its owner gives it (G0016, S0154, T1059.001, a MISP UUID) and never by
 * name: two things that share a name stay two things, and each link between
 * them is shown as the statement of the source that makes it.
 *
 * ATT&CK revokes objects when it merges or restructures them. A link that
 * points at a revoked object is followed to its successor, and says so.
 */
import type {
  ApiBasis,
  ApiTechniqueGroup,
  ApiThreatDetail,
  ApiThreatLandscape,
  ApiThreatLink,
  ApiThreatRefTo,
  ApiThreatSummary,
  ApiThreatType,
} from '@tesserae/core';
import { entityId, extractCveMentions, compareCveIds } from '@tesserae/core';
import type {
  AttackMatrix,
  AttackObject,
  AttackObjectType,
  AttackRecord,
  AttackRelationship,
  AttackRelease,
  BreachRecord,
  C2Host,
  ClaimRecord,
  MispActor,
  SpartaItem,
} from '@tesserae/sources';
import { groupId, victimDomain } from '@tesserae/sources';
import { attackCitations, attackPlainText } from '@tesserae/sources';
import { basisOf, type EndpointState, type IntelReader } from './reader';

const TYPE_OF: Record<AttackObjectType, ApiThreatType> = {
  'intrusion-set': 'group',
  campaign: 'campaign',
  malware: 'malware',
  tool: 'tool',
  'attack-pattern': 'technique',
  'x-mitre-tactic': 'tactic',
};

export const THREAT_TYPE_LABEL: Record<ApiThreatType | 'vulnerability', string> = {
  group: 'Group',
  campaign: 'Campaign',
  malware: 'Malware',
  tool: 'Tool',
  technique: 'Technique',
  tactic: 'Tactic',
  actor: 'Threat actor (MISP)',
  sparta: 'Space attack technique (SPARTA)',
  vulnerability: 'Vulnerability',
};

/** Kind labels for things that are not ATT&CK or MISP objects. */
export const RANSOM_GROUP_LABEL = 'Ransomware group (RansomLook)';
export const BREACH_LABEL = 'Data breach (HIBP)';
export const CLAIM_LABEL = 'Ransomware claim';

/** MISP's relation words, as a sentence fragment about the actor. */
const MISP_VERB: Record<string, string> = {
  similar: 'MISP calls it similar to',
  uses: 'MISP says it uses',
  overlaps: 'MISP says it overlaps with',
  'linked-to': 'MISP links it to',
  'part-of': 'MISP says it is part of',
  'related-to': 'MISP relates it to',
  deploys: 'MISP says it deploys',
  delivers: 'MISP says it delivers',
  'associated-with': 'MISP associates it with',
  targets: 'MISP says it targets',
};

const norm = (name: string) => name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const uuidOf = (stixId: string) => stixId.slice(stixId.indexOf('--') + 2);

export interface ThreatIndex {
  attackState: EndpointState<AttackRecord> | null;
  mispState: EndpointState<MispActor> | null;
  spartaState: EndpointState<SpartaItem> | null;
  attackBasis: ApiBasis | null;
  mispBasis: ApiBasis | null;
  release: string | null;
  byStix: Map<string, AttackObject>;
  byAttackId: Map<string, AttackObject>;
  successor: Map<string, string>;
  predecessors: Map<string, string[]>;
  parent: Map<string, string>;
  children: Map<string, string[]>;
  usesFrom: Map<string, AttackRelationship[]>;
  usesTo: Map<string, AttackRelationship[]>;
  /** Campaign → group, by STIX ID. */
  attributedTo: Map<string, AttackRelationship[]>;
  campaignsOf: Map<string, AttackRelationship[]>;
  tactics: AttackObject[];
  tacticByShort: Map<string, AttackObject>;
  mispActors: Map<string, MispActor>;
  /** ATT&CK STIX ID → MISP actors that link to it, with how. */
  mispLinks: Map<string, { actor: MispActor; how: string[] }[]>;
  sparta: Map<string, SpartaItem>;
  /** Normalised name → entity IDs that carry it as a name or other name. */
  names: Map<string, Set<string>>;
  infrastructure: EndpointState<C2Host>[];
  claimsState: EndpointState<ClaimRecord> | null;
  claimsBasis: ApiBasis | null;
  /** RansomLook group entity ID → its name and claims, newest first. */
  ransomGroups: Map<string, { name: string; claims: ClaimRecord[] }>;
  claimsByUuid: Map<string, ClaimRecord>;
  /** Victim domain → claims naming it. */
  claimsByDomain: Map<string, ClaimRecord[]>;
  breachState: EndpointState<BreachRecord> | null;
  breachBasis: ApiBasis | null;
  breaches: Map<string, BreachRecord>;
  breachesByDomain: Map<string, BreachRecord[]>;
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

export function buildThreatIndex(r: IntelReader): ThreatIndex {
  const attackState = r.endpoint<AttackRecord>('mitre-attack', 'enterprise');
  const mispState = r.endpoint<MispActor>('misp-galaxy', 'threat-actor');
  const spartaState = r.endpoint<SpartaItem>('misp-galaxy', 'sparta-techniques');
  const attackSrc = r.source('mitre-attack');
  const mispSrc = r.source('misp-galaxy');
  const records = attackState?.records ?? [];
  const objects = records.filter((x): x is AttackObject => x.kind === 'object');
  const rels = records.filter((x): x is AttackRelationship => x.kind === 'relationship');
  const release = records.find((x): x is AttackRelease => x.kind === 'release') ?? null;
  const matrix = records.find((x): x is AttackMatrix => x.kind === 'matrix') ?? null;

  const byStix = new Map(objects.map((o) => [o.stixId, o]));
  const byAttackId = new Map<string, AttackObject>();
  for (const o of objects) if (o.attackId && o.type !== 'x-mitre-tactic') byAttackId.set(o.attackId, o);
  for (const o of objects) if (o.attackId && o.type === 'x-mitre-tactic') byAttackId.set(o.attackId, o);

  const successor = new Map<string, string>();
  const predecessors = new Map<string, string[]>();
  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const usesFrom = new Map<string, AttackRelationship[]>();
  const usesTo = new Map<string, AttackRelationship[]>();
  const attributedTo = new Map<string, AttackRelationship[]>();
  const campaignsOf = new Map<string, AttackRelationship[]>();
  for (const rel of rels) {
    switch (rel.type) {
      case 'revoked-by':
        successor.set(rel.source, rel.target);
        push(predecessors, rel.target, rel.source);
        break;
      case 'subtechnique-of':
        parent.set(rel.source, rel.target);
        push(children, rel.target, rel.source);
        break;
      case 'uses':
        push(usesFrom, rel.source, rel);
        push(usesTo, rel.target, rel);
        break;
      case 'attributed-to':
        push(attributedTo, rel.source, rel);
        push(campaignsOf, rel.target, rel);
        break;
    }
  }

  const tacticObjects = objects.filter((o) => o.type === 'x-mitre-tactic');
  const tactics = matrix
    ? matrix.tactics.map((id) => byStix.get(id)).filter((o): o is AttackObject => !!o)
    : tacticObjects.sort((a, b) => (a.attackId ?? '').localeCompare(b.attackId ?? ''));
  const tacticByShort = new Map(tacticObjects.filter((t) => t.shortName).map((t) => [t.shortName!, t]));

  const mispActors = new Map((mispState?.records ?? []).map((a) => [a.uuid, a]));
  const stixByUuid = new Map(objects.map((o) => [uuidOf(o.stixId), o.stixId]));
  const mispLinks = new Map<string, { actor: MispActor; how: string[] }[]>();
  const finalOf = (stix: string): string => {
    const seen = new Set([stix]);
    let at = stix;
    while (successor.has(at) && !seen.has(successor.get(at)!)) {
      at = successor.get(at)!;
      seen.add(at);
    }
    return at;
  };
  /** Each "how" is a whole sentence: MISP's statement, and any revocation Tesserae followed. */
  const addMisp = (stix: string, actor: MispActor, statement: (o: AttackObject) => string) => {
    const named = byStix.get(stix);
    if (!named) return;
    const end = finalOf(stix);
    const shown = byStix.get(end) ?? named;
    let how = statement(named);
    if (end !== stix) how += ` ATT&CK has since replaced ${named.attackId} with ${shown.attackId} ${shown.name}.`;
    const list = mispLinks.get(end) ?? [];
    const entry = list.find((e) => e.actor.uuid === actor.uuid);
    if (entry) {
      if (!entry.how.includes(how)) entry.how.push(how);
    } else list.push({ actor, how: [how] });
    mispLinks.set(end, list);
  };
  for (const a of mispActors.values()) {
    for (const rel of a.related) {
      const stix = stixByUuid.get(rel.uuid);
      if (stix) addMisp(stix, a, (o) => `${MISP_VERB[rel.type] ?? `MISP relates it (“${rel.type}”) to`} ${o.attackId ?? ''} ${o.name}.`.replace('  ', ' '));
    }
    for (const g of a.attackNames) {
      const o = byAttackId.get(g);
      if (o) addMisp(o.stixId, a, () => `MISP lists ${g} among its other names.`);
    }
  }

  const sparta = new Map((spartaState?.records ?? []).map((t) => [t.id, t]));

  const names = new Map<string, Set<string>>();
  const addName = (name: string, id: string) => {
    const k = norm(name);
    if (!k) return;
    const set = names.get(k) ?? new Set<string>();
    set.add(id);
    names.set(k, set);
  };
  for (const o of objects) {
    if (!o.attackId || o.revoked || o.type === 'attack-pattern' || o.type === 'x-mitre-tactic') continue;
    const id = entityId('attack', o.attackId);
    addName(o.name, id);
    for (const a of o.aliases) addName(a, id);
  }
  for (const a of mispActors.values()) {
    const id = entityId('actor', `misp:${a.uuid}`);
    addName(a.name, id);
    for (const syn of a.synonyms) addName(syn, id);
  }

  const infrastructure = [r.endpoint<C2Host>('c2intel-feeds', 'ips'), r.endpoint<C2Host>('c2intel-feeds', 'domains')].filter(
    (x): x is EndpointState<C2Host> => !!x,
  );

  const claimsState = r.endpoint<ClaimRecord>('ransomlook', 'recent');
  const ransomGroups = new Map<string, { name: string; claims: ClaimRecord[] }>();
  const claimsByUuid = new Map<string, ClaimRecord>();
  const claimsByDomain = new Map<string, ClaimRecord[]>();
  for (const c of [...(claimsState?.records ?? [])].sort((a, b) => b.discovered.localeCompare(a.discovered))) {
    const gid = groupId(c.group);
    const g = ransomGroups.get(gid) ?? { name: c.group, claims: [] };
    g.claims.push(c);
    ransomGroups.set(gid, g);
    claimsByUuid.set(c.uuid, c);
    const d = victimDomain(c.victim);
    if (d) push(claimsByDomain, d, c);
  }
  for (const [gid, g] of ransomGroups) addName(g.name, gid);

  const breachState = r.endpoint<BreachRecord>('hibp-breaches', 'breaches');
  const breaches = new Map((breachState?.records ?? []).map((b) => [b.name, b]));
  const breachesByDomain = new Map<string, BreachRecord[]>();
  for (const b of breaches.values()) if (b.domain) push(breachesByDomain, b.domain, b);
  const basisFor = (id: string, st: EndpointState<unknown> | null) => {
    const src = r.source(id);
    return src && st ? basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale }) : null;
  };

  return {
    attackState,
    mispState,
    spartaState,
    attackBasis: attackSrc && attackState ? basisOf(attackSrc, { dataTime: attackState.dataTime, obtainedAt: attackState.obtainedAt, stale: attackState.stale }) : null,
    mispBasis: mispSrc && mispState ? basisOf(mispSrc, { dataTime: mispState.dataTime, obtainedAt: mispState.obtainedAt, stale: mispState.stale }) : null,
    release: release ? `${release.version}` : null,
    byStix,
    byAttackId,
    successor,
    predecessors,
    parent,
    children,
    usesFrom,
    usesTo,
    attributedTo,
    campaignsOf,
    tactics,
    tacticByShort,
    mispActors,
    mispLinks,
    sparta,
    names,
    infrastructure,
    claimsState,
    claimsBasis: basisFor('ransomlook', claimsState),
    ransomGroups,
    claimsByUuid,
    claimsByDomain,
    breachState,
    breachBasis: basisFor('hibp-breaches', breachState),
    breaches,
    breachesByDomain,
  };
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Follow revoked-by to the end of the chain. Stops on a loop. */
export function successorOf(idx: ThreatIndex, stix: string): AttackObject | null {
  const seen = new Set<string>([stix]);
  let at = idx.successor.get(stix);
  let last: string | null = null;
  while (at && !seen.has(at)) {
    seen.add(at);
    last = at;
    at = idx.successor.get(at);
  }
  return last ? (idx.byStix.get(last) ?? null) : null;
}

/** A technique's display name: "Parent: Sub" for a sub-technique, as ATT&CK writes it. */
export function techniqueLabel(idx: ThreatIndex, o: AttackObject): string {
  const p = idx.parent.get(o.stixId);
  const parent = p ? idx.byStix.get(p) : null;
  return parent ? `${parent.name}: ${o.name}` : o.name;
}

function refTo(idx: ThreatIndex, o: AttackObject): ApiThreatRefTo {
  return {
    id: entityId('attack', o.attackId ?? uuidOf(o.stixId)),
    officialId: o.attackId ?? uuidOf(o.stixId),
    label: o.type === 'attack-pattern' ? techniqueLabel(idx, o) : o.name,
  };
}

function mispRef(a: MispActor): ApiThreatRefTo {
  return { id: entityId('actor', `misp:${a.uuid}`), officialId: a.uuid, label: a.name };
}

/** The citations a statement uses, matched to the relationship's references by name. */
function refsFor(rel: AttackRelationship): { name: string; url: string | null }[] {
  if (!rel.description) return rel.refs;
  const cited = new Set(attackCitations(rel.description));
  const used = rel.refs.filter((x) => cited.has(x.name));
  return used.length ? used : rel.refs;
}

function statementOf(rel: AttackRelationship): string | null {
  const text = rel.description ? attackPlainText(rel.description) : '';
  return text ? text : null;
}

/** A link to the object at the other end of a relationship, followed past revocation. */
function linkTo(idx: ThreatIndex, rel: AttackRelationship, end: 'source' | 'target'): ApiThreatLink | null {
  const at = idx.byStix.get(rel[end]);
  if (!at) return null;
  const next = at.revoked ? successorOf(idx, at.stixId) : null;
  const shown = next ?? at;
  return {
    ...refTo(idx, shown),
    type: TYPE_OF[shown.type],
    statement: statementOf(rel),
    refs: refsFor(rel),
    sourceId: 'mitre-attack',
    ...(next ? { via: refTo(idx, at) } : {}),
  };
}

const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);

function dedupe(links: ApiThreatLink[]): ApiThreatLink[] {
  const seen = new Map<string, ApiThreatLink>();
  for (const l of links) {
    const had = seen.get(l.id);
    if (!had) seen.set(l.id, l);
    else if (!had.statement && l.statement) seen.set(l.id, l);
  }
  return [...seen.values()];
}

/** Every vulnerability named in the text of a link from this object, with that text. */
function vulnerabilitiesOf(idx: ThreatIndex, stix: string): ApiThreatLink[] {
  const out = new Map<string, ApiThreatLink>();
  for (const rel of idx.usesFrom.get(stix) ?? []) {
    if (!rel.description) continue;
    for (const cve of extractCveMentions(rel.description)) {
      if (out.has(cve)) continue;
      const via = idx.byStix.get(rel.target);
      out.set(cve, {
        id: entityId('cve', cve),
        officialId: cve,
        label: cve,
        type: 'vulnerability',
        statement: statementOf(rel),
        refs: refsFor(rel),
        sourceId: 'mitre-attack',
        ...(via ? { via: refTo(idx, via) } : {}),
      });
    }
  }
  return [...out.values()].sort((a, b) => compareCveIds(b.officialId, a.officialId));
}

function techniquesByTactic(idx: ThreatIndex, links: ApiThreatLink[]): ApiTechniqueGroup[] {
  const groups = new Map<string, ApiThreatLink[]>();
  const none: ApiThreatLink[] = [];
  for (const l of links) {
    const o = idx.byAttackId.get(l.officialId);
    const tactics = o?.tactics ?? [];
    if (!tactics.length) none.push(l);
    for (const t of tactics) push(groups, t, l);
  }
  const out: ApiTechniqueGroup[] = [];
  for (const t of idx.tactics) {
    const list = t.shortName ? groups.get(t.shortName) : undefined;
    if (list?.length) out.push({ tactic: refTo(idx, t), techniques: list.sort((a, b) => a.officialId.localeCompare(b.officialId)) });
  }
  // Tactics the matrix does not list, if any, keep their place at the end rather than vanish.
  for (const [short, list] of groups) {
    if (!idx.tacticByShort.has(short) || !idx.tactics.includes(idx.tacticByShort.get(short)!)) {
      out.push({ tactic: { id: `tactic:${short}`, officialId: short, label: short }, techniques: list });
    }
  }
  if (none.length) out.push({ tactic: null, techniques: none });
  return out;
}

function sameNameOf(idx: ThreatIndex, id: string, names: string[]): ApiThreatLink[] {
  const others = new Set<string>();
  for (const n of names) for (const other of idx.names.get(norm(n)) ?? []) if (other !== id) others.add(other);
  const out: ApiThreatLink[] = [];
  for (const other of others) {
    if (other.startsWith('attack:')) {
      const o = idx.byAttackId.get(other.slice('attack:'.length));
      if (!o) continue;
      const shared = [o.name, ...o.aliases].filter((n) => names.some((m) => norm(m) === norm(n)));
      out.push({ ...refTo(idx, o), type: TYPE_OF[o.type], statement: `ATT&CK gives it the name ${shared.map((x) => `“${x}”`).join(', ')}.`, refs: [], sourceId: 'mitre-attack' });
    } else if (other.startsWith('actor:misp:')) {
      const a = idx.mispActors.get(other.slice('actor:misp:'.length));
      if (!a) continue;
      const shared = [a.name, ...a.synonyms].filter((n) => names.some((m) => norm(m) === norm(n)));
      out.push({ ...mispRef(a), type: 'actor', statement: `MISP gives it the name ${shared.map((x) => `“${x}”`).join(', ')}.`, refs: [], sourceId: 'misp-galaxy' });
    }
  }
  return out.sort(byLabel);
}

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

const EMPTY = {
  successor: null,
  replaces: [],
  description: '',
  aliases: [],
  parent: null,
  subtechniques: [],
  tactics: [],
  platforms: [],
  firstSeen: null,
  lastSeen: null,
  usedBy: [],
  software: [],
  techniques: [],
  techniqueCount: 0,
  vulnerabilities: [],
  campaigns: [],
  attributedTo: [],
  misp: [],
  sameName: [],
  news: [],
  newsTotal: 0,
  notes: [],
} satisfies Partial<ApiThreatDetail>;

export function threatDetail(idx: ThreatIndex, id: string): ApiThreatDetail | null {
  if (id.startsWith('attack:')) return attackDetail(idx, id.slice('attack:'.length));
  if (id.startsWith('actor:misp:')) return mispDetail(idx, id.slice('actor:misp:'.length));
  if (id.startsWith('sparta:')) return spartaDetail(idx, id.slice('sparta:'.length));
  return null;
}

function attackDetail(idx: ThreatIndex, attackId: string): ApiThreatDetail | null {
  const o = idx.byAttackId.get(attackId);
  if (!o || !idx.attackBasis) return null;
  const type = TYPE_OF[o.type];
  const notes: string[] = [];
  const sample = idx.attackState?.mode === 'sample';

  const outgoing = (idx.usesFrom.get(o.stixId) ?? []).map((rel) => linkTo(idx, rel, 'target')).filter((l): l is ApiThreatLink => !!l);
  const software = dedupe(outgoing.filter((l) => l.type === 'malware' || l.type === 'tool')).sort(byLabel);
  const techniqueLinks = dedupe(outgoing.filter((l) => l.type === 'technique'));
  const usedBy = dedupe((idx.usesTo.get(o.stixId) ?? []).map((rel) => linkTo(idx, rel, 'source')).filter((l): l is ApiThreatLink => !!l)).sort(
    (a, b) => typeRank(a.type) - typeRank(b.type) || byLabel(a, b),
  );
  const campaigns = (idx.campaignsOf.get(o.stixId) ?? []).map((rel) => linkTo(idx, rel, 'source')).filter((l): l is ApiThreatLink => !!l);
  const attributedTo = (idx.attributedTo.get(o.stixId) ?? []).map((rel) => linkTo(idx, rel, 'target')).filter((l): l is ApiThreatLink => !!l);

  const misp: ApiThreatLink[] = (idx.mispLinks.get(o.stixId) ?? [])
    .map(({ actor, how }) => ({
      ...mispRef(actor),
      type: 'actor' as const,
      statement: how.join(' '),
      refs: actor.refs.slice(0, 3).map((u) => ({ name: hostOf(u), url: u })),
      sourceId: 'misp-galaxy',
    }))
    .sort(byLabel);

  const next = o.revoked ? successorOf(idx, o.stixId) : null;
  const status: ApiThreatDetail['status'] = o.revoked ? 'revoked' : o.deprecated ? 'deprecated' : 'current';
  if (o.revoked && !next) notes.push('ATT&CK marks this revoked but names no successor in the stored release.');
  if (o.deprecated) notes.push('ATT&CK deprecated this without a successor. It is kept so old references still resolve.');
  if (type === 'group') notes.push('ATT&CK states no country for groups. Any attribution is in the description and its cited reports.');
  if (sample && (type === 'technique' || type === 'malware' || type === 'tool')) {
    notes.push(
      'The stored ATT&CK sample keeps the techniques of Cobalt Strike only, among software. Other software’s techniques arrive with the live release.',
    );
  }
  if (misp.length > 1 && type === 'group') {
    notes.push(`MISP links ${misp.length} of its actors to this group. Each link is MISP’s statement; Tesserae does not merge them or pick one.`);
  }

  const children = (idx.children.get(o.stixId) ?? []).map((s) => idx.byStix.get(s)).filter((x): x is AttackObject => !!x && !x.revoked);
  const p = idx.parent.get(o.stixId);
  const parentObj = p ? idx.byStix.get(p) : null;
  const id = entityId('attack', attackId);

  return {
    ...EMPTY,
    type,
    officialId: attackId,
    basis: idx.attackBasis,
    release: idx.release,
    status,
    successor: next ? refTo(idx, next) : null,
    replaces: (idx.predecessors.get(o.stixId) ?? []).map((s) => idx.byStix.get(s)).filter((x): x is AttackObject => !!x).map((x) => refTo(idx, x)),
    description: attackPlainText(o.description),
    aliases: o.aliases,
    parent: parentObj ? refTo(idx, parentObj) : null,
    subtechniques: children.map((c) => refTo(idx, c)).sort((a, b) => a.officialId.localeCompare(b.officialId)),
    tactics: o.tactics.map((t) => idx.tacticByShort.get(t)).filter((x): x is AttackObject => !!x).map((t) => refTo(idx, t)),
    platforms: o.platforms,
    firstSeen: o.firstSeen,
    lastSeen: o.lastSeen,
    usedBy,
    software,
    techniques: techniquesByTactic(idx, techniqueLinks),
    techniqueCount: techniqueLinks.length,
    vulnerabilities: vulnerabilitiesOf(idx, o.stixId),
    campaigns,
    attributedTo,
    misp,
    sameName: type === 'technique' || type === 'tactic' ? [] : sameNameOf(idx, id, [o.name, ...o.aliases]),
    news: [],
    newsTotal: 0,
    notes,
  };
}

const typeRank = (t: ApiThreatLink['type']) => ['group', 'campaign', 'malware', 'tool', 'actor'].indexOf(t) + 1 || 9;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function mispDetail(idx: ThreatIndex, uuid: string): ApiThreatDetail | null {
  const a = idx.mispActors.get(uuid);
  if (!a || !idx.mispBasis) return null;
  const links: ApiThreatLink[] = [];
  for (const [stix, entries] of idx.mispLinks) {
    const entry = entries.find((e) => e.actor.uuid === uuid);
    const o = idx.byStix.get(stix);
    if (!entry || !o) continue;
    links.push({ ...refTo(idx, o), type: TYPE_OF[o.type], statement: entry.how.join(' '), refs: [], sourceId: 'misp-galaxy' });
  }
  const notes: string[] = [];
  const groups = links.filter((l) => l.type === 'group');
  if (groups.length > 1) notes.push(`MISP links this actor to ${groups.length} ATT&CK groups. Each link is MISP’s statement; Tesserae does not merge them or pick one.`);
  notes.push('MISP’s galaxy is community-maintained and its copy carries no version date. Country and sponsor are MISP’s statements, not findings.');
  const id = entityId('actor', `misp:${uuid}`);
  return {
    ...EMPTY,
    type: 'actor',
    officialId: uuid,
    basis: idx.mispBasis,
    release: null,
    status: 'current',
    description: a.description,
    aliases: a.synonyms,
    misp: links.sort((x, y) => typeRank(x.type) - typeRank(y.type) || byLabel(x, y)),
    sameName: sameNameOf(idx, id, [a.name, ...a.synonyms]),
    news: [],
    newsTotal: 0,
    notes,
  };
}

function spartaDetail(idx: ThreatIndex, spartaId: string): ApiThreatDetail | null {
  const t = idx.sparta.get(spartaId);
  if (!t || !idx.mispBasis) return null;
  const parent = t.parent ? idx.sparta.get(t.parent) : null;
  const subs = [...idx.sparta.values()].filter((x) => x.parent === t.id);
  const ref = (x: SpartaItem): ApiThreatRefTo => ({ id: entityId('sparta', x.id), officialId: x.id, label: x.name });
  return {
    ...EMPTY,
    type: 'sparta',
    officialId: t.id,
    basis: idx.mispBasis,
    release: null,
    status: 'current',
    description: t.description,
    parent: parent ? ref(parent) : null,
    subtechniques: subs.map(ref).sort((a, b) => a.officialId.localeCompare(b.officialId)),
    tactics: t.tactics.map((x) => ({ id: `sparta-tactic:${x}`, officialId: x, label: x })),
    notes: [
      'SPARTA is The Aerospace Corporation’s framework for attacks on spacecraft, read here from MISP’s copy. It describes what is possible, not what has been observed.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Summaries and the landscape                                         */
/* ------------------------------------------------------------------ */

export function threatSummary(idx: ThreatIndex, o: AttackObject, reason: string): ApiThreatSummary {
  const uses = (idx.usesFrom.get(o.stixId) ?? []).map((rel) => idx.byStix.get(rel.target)).filter((x): x is AttackObject => !!x);
  return {
    ...refTo(idx, o),
    type: TYPE_OF[o.type],
    reason,
    techniqueCount: new Set(uses.filter((u) => u.type === 'attack-pattern').map((u) => u.stixId)).size,
    softwareCount: new Set(uses.filter((u) => u.type === 'malware' || u.type === 'tool').map((u) => u.stixId)).size,
    firstSeen: o.firstSeen,
    lastSeen: o.lastSeen,
    modified: o.modified,
  };
}

/** Groups and campaigns that use one piece of software, by ATT&CK's own links. */
export function usersOf(idx: ThreatIndex, stix: string): AttackObject[] {
  return (idx.usesTo.get(stix) ?? [])
    .map((rel) => idx.byStix.get(rel.source))
    .filter((x): x is AttackObject => !!x && (x.type === 'intrusion-set' || x.type === 'campaign') && !x.revoked && !x.deprecated);
}

const YEAR_MS = 365 * 86_400_000;

export function threatLandscape(idx: ThreatIndex): ApiThreatLandscape {
  const objects = [...idx.byStix.values()];
  const live = objects.filter((o) => !o.revoked && !o.deprecated && o.attackId);
  const count = (t: AttackObjectType) => live.filter((o) => o.type === t).length;

  const recentCampaigns = live
    .filter((o) => o.type === 'campaign' && o.lastSeen)
    .sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''))
    .slice(0, 8)
    .map((o) => threatSummary(idx, o, `Last seen ${o.lastSeen!.slice(0, 7)}, as ATT&CK states it`));

  const families = new Map<string, number>();
  for (const st of idx.infrastructure) for (const h of st.records) if (h.family) families.set(h.family, (families.get(h.family) ?? 0) + 1);
  const onInfrastructure = [...families]
    .map(([attackId, listed]) => {
      const sw = idx.byAttackId.get(attackId);
      if (!sw) return null;
      const users = usersOf(idx, sw.stixId)
        .map((u) => threatSummary(idx, u, `ATT&CK links it to ${sw.name}`))
        .sort((a, b) => (b.lastSeen ?? b.modified ?? '').localeCompare(a.lastSeen ?? a.modified ?? ''));
      return { software: refTo(idx, sw), listed, listSource: 'c2intel-feeds', users };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  const releaseTime = idx.attackState?.dataTime ?? null;
  const changed = objects
    .filter((o) => (o.revoked || o.deprecated) && o.attackId && releaseTime && o.modified && o.modified <= releaseTime && Date.parse(releaseTime) - Date.parse(o.modified) <= YEAR_MS)
    .map((o) => {
      const next = o.revoked ? successorOf(idx, o.stixId) : null;
      return {
        id: entityId('attack', o.attackId!),
        officialId: o.attackId!,
        label: o.type === 'attack-pattern' ? techniqueLabel(idx, o) : o.name,
        status: (o.revoked ? 'revoked' : 'deprecated') as 'revoked' | 'deprecated',
        successor: next ? refTo(idx, next) : null,
        modified: o.modified,
      };
    })
    .sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? '') || a.officialId.localeCompare(b.officialId));

  const notes: string[] = [];
  if (!idx.attackState) notes.push('No ATT&CK data is stored, so groups, software and techniques cannot be shown.');
  notes.push('“Last seen” for a campaign is ATT&CK’s statement from published reporting, often months after the activity.');
  if (onInfrastructure.length) {
    notes.push(
      'Software on an infrastructure list links to groups only through ATT&CK. Cobalt Strike in particular is sold commercially and cracked copies are common, so its servers are not evidence of any one group.',
    );
  }

  return {
    basis: idx.attackBasis,
    release: idx.release,
    counts: {
      groups: count('intrusion-set'),
      campaigns: count('campaign'),
      software: count('malware') + count('tool'),
      techniques: count('attack-pattern'),
      revoked: objects.filter((o) => o.revoked).length,
      mispActors: idx.mispActors.size,
      sparta: idx.sparta.size,
    },
    recentCampaigns,
    onInfrastructure,
    changed,
    notes,
  };
}
