/**
 * Anything that opens in the detail panel: an entity with what each source
 * says about it, or an event as its source reported it. Sources are shown
 * side by side; nothing is averaged.
 */
import { KIND_LABEL, RULES, attackKindLabel, basisOf, day, eventFacts, runRules, statementFacts, type IntelReader, type SoftwareMatcher } from '@tesserae/analysis';
import type { ApiChange, ApiItem, ApiItemLink, ApiOrbitDetail, ApiStatement, ApiThreatDetail, ApiVulnDetail, Severity } from '@tesserae/core';
import { SEVERITY_ORDER, defang, parseEntityId } from '@tesserae/core';
import type { CveRecord, KevRecord, LaunchRecord, SatcatRecord } from '@tesserae/sources';
import { SEGMENT_LABEL, SPACE_SOFTWARE } from '@tesserae/sources';
import type { Repos } from './repos';

/** Kinds shown defanged everywhere: an address, a domain or a URL. */
export const INDICATOR_KINDS = new Set(['ip', 'domain', 'url']);

/** Which source speaks first about each kind of entity: the authoritative one. */
const SOURCE_ORDER = [
  'cisa-kev', 'cve-list', 'epss', 'nvd', 'metasploit', 'nuclei-templates', 'poc-in-github', 'osv', 'cisa-csaf',
  'celestrak-satcat', 'celestrak-gp', 'launch-library', 'swpc', 'mitre-attack', 'misp-galaxy', 'c2intel-feeds',
];
const order = (id: string) => {
  const i = SOURCE_ORDER.indexOf(id);
  return i === -1 ? SOURCE_ORDER.length : i;
};

function threatSummaryLine(t: ApiThreatDetail): string | null {
  if (t.status === 'revoked') return `Revoked by ATT&CK${t.successor ? `: replaced by ${t.successor.officialId} ${t.successor.label}` : ''}`;
  if (t.status === 'deprecated') return 'Deprecated by ATT&CK, with no successor';
  const n = (count: number, one: string, many: string) => (count ? `${count} ${count === 1 ? one : many}` : null);
  switch (t.type) {
    case 'group':
    case 'campaign':
      return [`${t.officialId}`, n(t.software.length, 'piece of software', 'pieces of software'), n(t.techniqueCount, 'technique', 'techniques'), n(t.vulnerabilities.length, 'vulnerability named', 'vulnerabilities named')]
        .filter(Boolean)
        .join(' · ');
    case 'malware':
    case 'tool':
      return [t.officialId, n(t.usedBy.length, 'group or campaign uses it', 'groups and campaigns use it')].filter(Boolean).join(' · ');
    case 'technique':
      return [t.officialId, t.tactics.map((x) => x.label).join(', ') || null, n(t.usedBy.length, 'user', 'users')].filter(Boolean).join(' · ');
    case 'actor':
      return t.misp.length ? `MISP links it to ${t.misp.map((m) => m.officialId).join(', ')}` : 'MISP links it to nothing in ATT&CK';
    case 'sparta':
      return [t.officialId, t.tactics.map((x) => x.label).join(', ') || null].filter(Boolean).join(' · ');
    default:
      return t.officialId;
  }
}

function summaryFor(kind: string, claims: Map<string, Record<string, unknown>>): string | null {
  switch (kind) {
    case 'cve': {
      const kev = claims.get('cisa-kev') as unknown as KevRecord | undefined;
      const cve = claims.get('cve-list') as unknown as CveRecord | undefined;
      const top = cve?.cvss.reduce((m, c) => Math.max(m, c.baseScore), 0);
      const parts = [
        kev ? `On CISA’s exploited list since ${day(kev.dateAdded)} ${kev.dateAdded.slice(0, 4)}${kev.ransomwareUse === 'known' ? ', with known ransomware use' : ''}` : null,
        top ? `CVSS ${top.toFixed(1)}` : null,
        cve?.ssvc ? `CISA: exploitation ${cve.ssvc.exploitation}` : null,
      ].filter(Boolean);
      return parts.length ? parts.join(' · ') : null;
    }
    case 'sat': {
      const s = claims.get('celestrak-satcat') as unknown as SatcatRecord | undefined;
      if (!s) return null;
      const type = { PAY: 'Payload', 'R/B': 'Rocket body', DEB: 'Debris', UNK: 'Unknown object' }[s.objectType] ?? s.objectType;
      return [type, s.intlDes, s.launchDate ? `launched ${s.launchDate.slice(0, 10)}` : null, s.decayDate ? `re-entered ${s.decayDate.slice(0, 10)}` : 'in orbit']
        .filter(Boolean)
        .join(' · ');
    }
    case 'launch': {
      const l = claims.get('launch-library') as unknown as LaunchRecord | undefined;
      return l ? [l.status.name, l.provider, l.pad.location].filter(Boolean).join(' · ') : null;
    }
    case 'spacewx': {
      const b = claims.get('swpc');
      return b ? `${String(b.scale)}${String(b.level ?? '?')} now${b.text && b.text !== 'none' ? ` (${String(b.text)})` : ''}` : null;
    }
    default:
      return null;
  }
}

/** Space software is described by the watchlist itself: no source makes claims about it. */
function productSummary(id: string): string | null {
  const p = SPACE_SOFTWARE.find((x) => `product:${x.id}` === id);
  return p ? `${SEGMENT_LABEL[p.segment]} · ${p.owner} · ${p.role}` : null;
}

function journalFor(repos: Repos, r: IntelReader, id: string, watched: boolean): ApiChange[] {
  return repos.fused.journal({ subjectId: id, limit: 50 }).map((j) => {
    const src = r.source(j.source_id);
    return {
      id: j.id,
      at: j.at,
      subjectId: j.subject_id,
      subjectKind: j.subject_kind,
      subjectLabel: j.subject_label,
      domain: j.domain,
      basis: src
        ? { ...basisOf(src), mode: j.mode, obtainedAt: j.at }
        : { sourceId: j.source_id, sourceName: j.source_id, mode: j.mode, dataTime: null, obtainedAt: j.at, stale: false },
      summary: j.summary,
      significance: j.significance,
      watched,
      // This journal is the item's own, so the change is about it directly.
      via: null,
    };
  });
}

function linksFor(repos: Repos, id: string): ApiItemLink[] {
  const rows = repos.fused.links(id);
  const other = rows.map((l) => (l.from_id === id ? l.to_id : l.from_id));
  const labels = repos.fused.labels([...new Set(other)]);
  return rows
    .map((l): ApiItemLink => {
      const out = l.from_id === id;
      const target = out ? l.to_id : l.from_id;
      const known = labels.get(target);
      const kind = known?.kind ?? parseEntityId(target)?.kind ?? 'unknown';
      return {
        id: target,
        label: known?.label ? (INDICATOR_KINDS.has(kind) ? defang(known.label) : known.label) : null,
        kind,
        relation: l.relation,
        direction: out ? 'out' : 'in',
        sourceId: l.source_id,
        time: l.data_time,
      };
    })
    .sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''));
}

function attentionFor(r: IntelReader, id: string, watched: ReadonlySet<string>, software: SoftwareMatcher): ApiItem['attention'] {
  return runRules({ r, watched, since: null, software }, RULES)
    .flatMap((run) => run.items)
    .filter((i) => i.subjectId === id || i.children.some((c) => c.subjectId === id))
    .map((i) => ({ rule: i.rule, severity: i.severity, headline: i.headline }));
}

const maxSev = (xs: { severity: Severity }[]): Severity | null =>
  xs.reduce<Severity | null>((m, x) => (!m || SEVERITY_ORDER[x.severity] > SEVERITY_ORDER[m] ? x.severity : m), null);

function statementsWithBodies(repos: Repos, r: IntelReader, id: string): { statements: ApiStatement[]; bodies: Map<string, Record<string, unknown>> } {
  const claims = repos.fused.claimsFor(id).sort((a, b) => order(a.source_id) - order(b.source_id));
  const bodies = new Map(claims.map((c) => [c.source_id, JSON.parse(c.body) as Record<string, unknown>]));
  const statements: ApiStatement[] = claims.flatMap((c) => {
    const src = r.source(c.source_id);
    if (!src) return [];
    const { facts, url } = statementFacts(c.source_id, bodies.get(c.source_id)!);
    return [
      {
        basis: { ...basisOf(src, { dataTime: c.data_time, obtainedAt: c.obtained_at }), mode: c.mode ?? src.mode },
        licence: src.licence,
        url,
        facts,
      },
    ];
  });
  return { statements, bodies };
}

/** What each source says about an entity, authoritative source first. */
export function statementsFor(repos: Repos, r: IntelReader, id: string): ApiStatement[] {
  return statementsWithBodies(repos, r, id).statements;
}

export function buildItem(
  repos: Repos,
  r: IntelReader,
  id: string,
  vulnOf: (id: string) => ApiVulnDetail | null = () => null,
  orbitOf: (id: string) => ApiOrbitDetail | null = () => null,
  threatOf: (id: string) => ApiThreatDetail | null = () => null,
): ApiItem | null {
  const watchedIds = repos.user.watchedIds();
  const watched = watchedIds.has(id);

  if (id.startsWith('event:')) {
    const e = repos.fused.event(id);
    if (!e) return null;
    const src = r.source(e.source_id);
    const body = JSON.parse(e.body) as Record<string, unknown>;
    const { facts, url, when, placeNote } = eventFacts(e.source_id, e.type, { time: e.time, endTime: e.end_time, body });
    const statement: ApiStatement | null = src
      ? { basis: { ...basisOf(src), mode: e.mode ?? src.mode }, licence: src.licence, url, facts }
      : null;
    const attention = attentionFor(r, id, watchedIds, repos.user.softwareMatcher());
    return {
      id,
      kind: e.type,
      kindLabel: KIND_LABEL[e.type] ?? e.type,
      label: e.title,
      summary: null,
      severity: maxSev(attention),
      time: e.time,
      ...(src?.dataDay ? { day: true as const } : {}),
      ...(when ? { when } : {}),
      location: e.lat !== null && e.lon !== null ? { lat: e.lat, lon: e.lon, ...(placeNote ? { note: placeNote } : {}) } : null,
      statements: statement ? [statement] : [],
      links: linksFor(repos, id),
      journal: journalFor(repos, r, id, watched),
      watched,
      attention,
    };
  }

  const entity = repos.fused.entity(id);
  if (!entity) return null;
  const { statements, bodies } = statementsWithBodies(repos, r, id);
  const attention = attentionFor(r, id, watchedIds, repos.user.softwareMatcher());
  const launch = bodies.get('launch-library') as unknown as LaunchRecord | undefined;
  const vuln = entity.kind === 'cve' ? vulnOf(id) : null;
  const orbit = entity.kind === 'sat' ? orbitOf(id) : null;
  const threat = entity.kind === 'attack' || entity.kind === 'actor' || entity.kind === 'sparta' ? threatOf(id) : null;
  return {
    id,
    kind: entity.kind,
    kindLabel: entity.kind === 'attack' ? attackKindLabel(bodies.get('mitre-attack')?.type) : (KIND_LABEL[entity.kind] ?? entity.kind),
    // A vulnerability is titled by the same rule everywhere it is listed (vulns.ts titleOf).
    // An indicator is never shown in a form that could be followed or resolved.
    label: vuln?.title ?? (INDICATOR_KINDS.has(entity.kind) ? defang(entity.label) : entity.label),
    summary: threat ? threatSummaryLine(threat) : entity.kind === 'product' ? productSummary(id) : summaryFor(entity.kind, bodies),
    ...(vuln ? { vuln } : {}),
    ...(orbit ? { orbit } : {}),
    ...(threat ? { threat } : {}),
    severity: maxSev(attention),
    time: launch?.net ?? null,
    location: launch?.pad.lat !== null && launch?.pad.lat !== undefined && launch.pad.lon !== null ? { lat: launch.pad.lat, lon: launch.pad.lon } : null,
    statements,
    links: linksFor(repos, id),
    journal: journalFor(repos, r, id, watched),
    watched,
    attention,
  };
}
