/**
 * The brief: posture per domain and overall, the ranked attention list,
 * "since you last looked" and the next 48 hours.
 *
 * Every sentence comes from a template filled with data, and every item
 * carries the sources behind it. Posture is the output of named rules, never
 * an opaque index.
 */
import type {
  ApiAttention,
  ApiAttentionList,
  ApiBasis,
  ApiChange,
  ApiChanges,
  ApiDomainPosture,
  ApiPosture,
  ApiUpcoming,
  ApiUpcomingItem,
  Domain,
  Severity,
} from '@tesserae/core';
import { SEVERITY_ORDER } from '@tesserae/core';
import type { KevRecord, LaunchRecord } from '@tesserae/sources';
import { basisOf, type IntelReader, type JournalEntry } from './reader';
import { CYBER_RULES } from './rules/cyber';
import { GEO_RULES } from './rules/geo';
import { SPACE_RULES, type ScaleBody } from './rules/space';
import type { Rule, RuleContext } from './rules/types';
import { DAY, DOMAIN_LABEL, HOUR, SEVERITY_LABEL, ageSeconds, day, list, plural } from './text';

export const DOMAINS: Domain[] = ['cyber', 'geo', 'space'];
export const RULES: Rule[] = [...CYBER_RULES, ...GEO_RULES, ...SPACE_RULES];

/** The sources each domain's posture rests on, for its basis and its gaps. */
export const DOMAIN_SOURCES: Record<Domain, string[]> = {
  cyber: ['cisa-kev', 'cve-list', 'epss', 'cisa-csaf'],
  geo: ['usgs-earthquakes', 'gdacs', 'ioda', 'cloudflare-radar'],
  space: ['swpc', 'launch-library'],
};

/* ------------------------------------------------------------------ */
/* Attention                                                           */
/* ------------------------------------------------------------------ */

export interface DomainRun {
  domain: Domain;
  items: ApiAttention[];
  error: string | null;
  /** What the domain's rules left out on purpose, and why. */
  notes: { rule: string; text: string }[];
}

/** Run each domain's rules on its own: one domain failing leaves the others standing. */
export function runRules(ctx: RuleContext, rules: Rule[] = RULES): DomainRun[] {
  return DOMAINS.map((domain) => {
    const items: ApiAttention[] = [];
    const errors: string[] = [];
    const notes: DomainRun['notes'] = [];
    for (const rule of rules.filter((r) => r.domain === domain)) {
      try {
        items.push(...rule.run({ ...ctx, note: (text) => notes.push({ rule: rule.id, text }) }));
      } catch (e) {
        errors.push(`${rule.title}: ${(e as Error).message}`);
      }
    }
    return { domain, items, error: errors.length ? errors.join('; ') : null, notes };
  });
}

/**
 * Severity first, then what you watch, then what is yours (your software),
 * then what is new since your last visit, then the most recent. Within each
 * severity the domains take turns, so fifty exploited vulnerabilities cannot
 * bury a severe storm.
 */
export function rank(items: ApiAttention[]): ApiAttention[] {
  const yours = (i: ApiAttention) => Number(i.yours.length > 0);
  const within = (a: ApiAttention, b: ApiAttention) =>
    Number(b.watched) - Number(a.watched) || yours(b) - yours(a) || Number(b.isNew) - Number(a.isNew) || b.time.localeCompare(a.time) || a.key.localeCompare(b.key);
  const out: ApiAttention[] = [];
  for (const sev of ['severe', 'high', 'elevated', 'routine'] as Severity[]) {
    const queues = DOMAINS.map((d) => items.filter((i) => i.severity === sev && i.domain === d).sort(within));
    // Watched items, then yours, lead their tier whatever their domain.
    const lead = queues.flatMap((q) => q.filter((i) => i.watched || i.yours.length)).sort(within);
    const rest = queues.map((q) => q.filter((i) => !i.watched && !i.yours.length));
    out.push(...lead);
    while (rest.some((q) => q.length)) for (const q of rest) if (q.length) out.push(q.shift()!);
  }
  return out;
}

export function attention(ctx: RuleContext, runs = runRules(ctx)): ApiAttentionList {
  return {
    items: rank(runs.flatMap((r) => r.items)),
    failed: runs.filter((r) => r.error).map((r) => ({ domain: r.domain, error: r.error! })),
    notes: runs.flatMap((r) => r.notes.map((n) => ({ domain: r.domain, ...n }))),
  };
}

/* ------------------------------------------------------------------ */
/* Posture                                                             */
/* ------------------------------------------------------------------ */

const maxSeverity = (items: { severity: Severity }[]): Severity =>
  items.reduce<Severity>((m, i) => (SEVERITY_ORDER[i.severity] > SEVERITY_ORDER[m] ? i.severity : m), 'routine');

function sourceGap(r: IntelReader, id: string): string | null {
  const s = r.source(id);
  if (!s) return null;
  if (s.mode === 'none') {
    if (id === 'ioda') return 'No internet-outage data: IODA captures stay on the machine that made them, and none is stored here.';
    if (id === 'cloudflare-radar') return 'Cloudflare Radar is not collected: it needs an API token.';
    return `${s.name} has no data yet.`;
  }
  // A sample's age is stated by its sample mark; only collected data can fall behind its cycle.
  if (s.stale && s.mode !== 'sample') return `${s.name} is out of date: its newest data is older than the source’s own update cycle allows.`;
  return null;
}

export function posture(r: IntelReader, runs: DomainRun[]): ApiPosture {
  const domains: ApiDomainPosture[] = runs.map((run) => {
    const ids = DOMAIN_SOURCES[run.domain];
    const present = ids.map((id) => r.source(id)).filter((s) => s && s.mode !== 'none');
    const basis: ApiBasis[] = present.map((s) => basisOf(s!));
    const gaps = ids.map((id) => sourceGap(r, id)).filter((g): g is string => !!g);
    if (run.error) gaps.unshift(`Some rules could not run: ${run.error}`);
    gaps.push(...run.notes.map((n) => n.text));
    const name = DOMAIN_LABEL[run.domain];
    if (!present.length) {
      return { domain: run.domain, level: null, sentence: `${name} is not assessed: none of its sources has data.`, drivers: [], basis, gaps };
    }
    const level = maxSeverity(run.items);
    const top = rank(run.items.filter((i) => i.severity === level));
    const drivers = top.slice(0, 3).map((i) => ({ key: i.key, subjectId: i.subjectId, headline: i.headline, severity: i.severity }));
    const sentence =
      level === 'routine'
        ? `${name} is routine: no attention rule is met in ${plural(present.length, 'source')}.`
        : `${name} is ${SEVERITY_LABEL[level].toLowerCase()}: ${top[0]!.headline}${top.length > 1 ? `, and ${plural(top.length - 1, 'more item')} at this level` : ''}.`;
    return { domain: run.domain, level, sentence, drivers, basis, gaps };
  });

  const assessed = domains.filter((d) => d.level);
  const sampleOnly = r.sources().every((s) => s.mode === 'sample' || s.mode === 'none');
  const asOf =
    r
      .sources()
      .map((s) => s.obtainedAt)
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? null;
  if (!assessed.length) {
    return { overall: { level: null, sentence: 'Not assessed: no source has any data yet.', detail: null, domains: [] }, domains, asOf, sampleOnly };
  }
  const level = maxSeverity(assessed.map((d) => ({ severity: d.level! })));
  const leading = assessed.filter((d) => d.level === level);
  const names = leading.map((d) => DOMAIN_LABEL[d.domain].toLowerCase());
  const sentence = level === 'routine' ? `Routine across ${list(names)}.` : `${SEVERITY_LABEL[level]} overall, driven by ${list(names)}.`;
  const lead = rank(runs.flatMap((x) => x.items).filter((i) => i.severity === level))[0];
  const detail = level === 'routine' ? 'No attention rule is met.' : lead ? `Leading item: ${lead.headline}.` : null;
  return { overall: { level, sentence, detail, domains: leading.map((d) => d.domain) }, domains, asOf, sampleOnly };
}

/* ------------------------------------------------------------------ */
/* Since you last looked                                               */
/* ------------------------------------------------------------------ */

/** Links by which a change names something you watch without being about it: a claim or a breach naming your domain. */
export const NAMES_RELATIONS = ['names-victim', 'breach-of'];

export function changes(r: IntelReader, opts: { since: string | null; watched: ReadonlySet<string> }): ApiChanges {
  const via = new Map<string, string>();
  for (const w of opts.watched) for (const rel of NAMES_RELATIONS) for (const l of r.linksTo(w, rel)) via.set(l.fromId, w);
  const start = r.journalStart();
  const entries = r.journal({ since: opts.since, limit: 2_000 });
  const toApi = (j: JournalEntry): ApiChange => {
    const src = r.source(j.sourceId);
    return {
      id: j.id,
      at: j.at,
      subjectId: j.subjectId,
      subjectKind: j.subjectKind,
      subjectLabel: j.subjectLabel,
      domain: j.domain,
      basis: src
        ? { ...basisOf(src), mode: j.mode, obtainedAt: j.at }
        : { sourceId: j.sourceId, sourceName: j.sourceId, mode: j.mode, dataTime: null, obtainedAt: j.at, stale: false },
      summary: j.summary,
      significance: j.significance,
      watched: opts.watched.has(j.subjectId) || via.has(j.subjectId),
      via: opts.watched.has(j.subjectId) ? null : (via.get(j.subjectId) ?? null),
    };
  };
  const all = entries.map(toApi);
  const notable = all
    .filter((c) => c.significance !== 'routine' || c.watched)
    .sort((a, b) => Number(b.watched) - Number(a.watched) || SEVERITY_ORDER[b.significance] - SEVERITY_ORDER[a.significance] || b.at.localeCompare(a.at))
    .slice(0, 60);
  const routineBySource = new Map<string, ApiChange[]>();
  for (const c of all) if (c.significance === 'routine' && !c.watched) routineBySource.set(c.basis.sourceId, [...(routineBySource.get(c.basis.sourceId) ?? []), c]);
  const routine = [...routineBySource.entries()]
    .map(([sourceId, list_]) => ({ sourceId, sourceName: list_[0]!.basis.sourceName, count: list_.length, examples: list_.slice(0, 5) }))
    .sort((a, b) => b.count - a.count);
  return {
    since: opts.since,
    journalStart: start,
    notable,
    routine,
    total: all.length,
    sampleOnly: r.sources().every((s) => s.mode === 'sample' || s.mode === 'none'),
  };
}

/* ------------------------------------------------------------------ */
/* Next 48 hours                                                       */
/* ------------------------------------------------------------------ */

const pct = (p: number | null | undefined) => (p === null || p === undefined ? 'not stated' : `${p}%`);

export function upcoming(r: IntelReader): ApiUpcoming {
  const items: ApiUpcomingItem[] = [];
  const failed: ApiUpcoming['failed'] = [];
  const refs: string[] = [];

  try {
    const src = r.source('launch-library');
    if (src?.obtainedAt) {
      refs.push(src.obtainedAt);
      for (const l of r.claims<LaunchRecord>('launch-library')) {
        const ahead = -ageSeconds(l.body.net, src.obtainedAt);
        if (ahead < 0 || ahead > 48 * HOUR || ['Success', 'Failure', 'Partial Failure'].includes(l.body.status.abbrev)) continue;
        items.push({
          key: `launch:${l.body.id}`,
          subjectId: l.entityId,
          kind: 'launch',
          domain: 'space',
          time: l.body.net,
          timePrecision: l.body.netPrecision,
          title: l.body.name,
          detail: [l.body.provider, l.body.pad.location, `status “${l.body.status.name}”`].filter(Boolean).join(' · '),
          basis: basisOf(src, { dataTime: l.dataTime }),
        });
      }
    }
  } catch (e) {
    failed.push({ domain: 'space', error: `Launches: ${(e as Error).message}` });
  }

  try {
    const src = r.source('swpc');
    const g = r.claim<ScaleBody>('spacewx:G', 'swpc');
    const rr = r.claim<ScaleBody>('spacewx:R', 'swpc');
    const s = r.claim<ScaleBody>('spacewx:S', 'swpc');
    // The forecast's own fetch, not the source's newest: SWPC's other files are fetched far more often.
    const at = r.endpoint('swpc', 'scales')?.obtainedAt ?? src?.obtainedAt;
    if (src && at && g) {
      refs.push(at);
      for (const f of g.body.forecast) {
        const ahead = -ageSeconds(f.date, at);
        // A forecast day that began before the data was obtained still covers the hours ahead.
        if (ahead < -DAY || ahead > 48 * HOUR) continue;
        const rf = rr?.body.forecast.find((x) => x.date === f.date);
        const sf = s?.body.forecast.find((x) => x.date === f.date);
        items.push({
          key: `forecast:${f.date.slice(0, 10)}`,
          subjectId: g.entityId,
          kind: 'forecast',
          domain: 'space',
          time: f.date,
          timePrecision: 'Day',
          title: `Space weather forecast for ${day(f.date)}: G${f.level ?? '?'}${f.text && f.text !== 'none' ? ` (${f.text})` : ', no storm'}`,
          detail: `Radio blackouts: ${pct(rf?.minorProb)} chance of R1–R2, ${pct(rf?.majorProb)} of R3 or more. Solar radiation storm (S1 or more): ${pct(sf?.prob)}.`,
          basis: basisOf(src, { dataTime: g.dataTime }),
        });
      }
    }
  } catch (e) {
    failed.push({ domain: 'space', error: `Space weather forecast: ${(e as Error).message}` });
  }

  try {
    const src = r.source('cisa-kev');
    const kev = r.endpoint<KevRecord>('cisa-kev', 'catalog');
    if (src && kev) {
      refs.push(kev.obtainedAt);
      const due = kev.records.filter((k) => {
        const ahead = -ageSeconds(k.dueDate, kev.obtainedAt);
        return ahead >= -DAY && ahead <= 48 * HOUR;
      });
      if (due.length) {
        const first = due.map((k) => k.dueDate!).sort()[0]!;
        items.push({
          key: 'kev-deadlines',
          subjectId: 'source:cisa-kev',
          kind: 'deadline',
          domain: 'cyber',
          time: first,
          timePrecision: 'Day',
          title: `${plural(due.length, 'CISA remediation deadline')} for US federal agencies`,
          detail: due
            .slice(0, 6)
            .map((k) => `${k.cveId} (${k.vendor} ${k.product}), ${day(k.dueDate!)}`)
            .join('; ') + (due.length > 6 ? `; and ${due.length - 6} more` : ''),
          basis: basisOf(src, { dataTime: kev.dataTime }),
        });
      }
    }
  } catch (e) {
    failed.push({ domain: 'cyber', error: `Remediation deadlines: ${(e as Error).message}` });
  }

  const from = refs.sort()[0] ?? new Date(0).toISOString();
  const to = new Date(Date.parse(refs.sort().at(-1) ?? from) + 48 * HOUR * 1000).toISOString();
  return { from, to, items: items.sort((a, b) => a.time.localeCompare(b.time)), failed };
}
