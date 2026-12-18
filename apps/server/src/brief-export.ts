/**
 * The brief, exported: a self-contained web page (which prints to PDF) or
 * Markdown. Readable offline, with no script and nothing fetched. Every
 * statement carries its source, how it was obtained and its data time, and
 * the end lists every source cited with its licence and credit.
 */
import { attention, changes, posture, runRules, trends, upcoming, DOMAIN_LABEL, RULES, SEVERITY_LABEL, type RuleContext } from '@tesserae/analysis';
import type { ApiAlerts, ApiBasis, Severity } from '@tesserae/core';
import type { DefinedSource } from '@tesserae/sources';

export interface BriefInputs {
  ctx: RuleContext;
  alerts: ApiAlerts;
  sources: readonly DefinedSource[];
  now: Date;
  /** True when you have said what is yours. The file is ranked without it, so a brief you pass on never says what you run or follow. */
  profileLeftOut?: boolean;
}

/** One statement and the sources behind it. */
interface Entry {
  title: string;
  level?: Severity | null;
  lines: string[];
  bases: ApiBasis[];
  /** False when each line already names its source. */
  sourcesLine?: boolean;
}

interface Section {
  heading: string;
  intro: string[];
  entries: Entry[];
  /** Said when there are no entries. */
  empty?: string;
}

export interface BriefDocument {
  title: string;
  madeAt: string;
  asOf: string | null;
  sampleOnly: boolean;
  lead: string;
  sections: Section[];
  sources: { name: string; provider: string; how: string; licence: string; url: string | null; attribution: string | null }[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "18 Dec 2026 20:58 UTC", or the date alone for a calendar day. */
export function when(iso: string, day = false): string {
  const d = new Date(iso);
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return day ? date : `${date} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const MODE_WORD: Record<ApiBasis['mode'], string> = { live: 'live', cached: 'collected earlier', sample: 'stored sample', none: 'not collected' };

/** "Known Exploited Vulnerabilities, stored sample, data 10 Dec 2026 20:48 UTC". */
export function basisText(b: ApiBasis): string {
  const parts = [b.sourceName, MODE_WORD[b.mode]];
  parts.push(b.dataTime ? `data ${when(b.dataTime, b.day)}` : 'no data time stated');
  if (b.stale && b.mode !== 'sample') parts.push('out of date');
  return parts.join(', ');
}

const unique = (bases: ApiBasis[]) => [...new Map(bases.map((b) => [`${b.sourceId}|${b.dataTime}|${b.mode}`, b])).values()];

export function briefDocument(inp: BriefInputs): BriefDocument {
  const { ctx, alerts, now } = inp;
  const r = ctx.r;
  const runs = runRules(ctx);
  const p = posture(r, runs);
  const att = attention(ctx);
  const ch = changes(r, { since: ctx.since, watched: ctx.watched });
  const up = upcoming(r);
  const tr = trends(r);
  const cited: ApiBasis[] = [];
  const cite = (bases: ApiBasis[]) => {
    cited.push(...bases);
    return unique(bases);
  };

  const sections: Section[] = [];

  sections.push({
    heading: 'Posture',
    intro: p.overall.detail ? [p.overall.detail] : [],
    entries: p.domains.map((d) => ({
      title: DOMAIN_LABEL[d.domain],
      level: d.level,
      lines: [d.sentence, ...d.gaps.map((g) => `Limit: ${g}`)],
      bases: cite(d.basis.filter((b) => b.mode !== 'none')),
    })),
  });

  const unread = alerts.alerts.filter((a) => !a.read);
  sections.push({
    heading: 'New alerts',
    intro: alerts.sampleOnly ? ['Every source is a stored sample, and samples never raise an alert.'] : [],
    entries: unread.map((a) => ({
      title: `${a.title} (${a.rule.title})`,
      level: a.level,
      lines: a.entries.map((e) => `${e.summary} Recorded ${when(e.at)}.`),
      bases: cite(a.entries.map((e) => e.basis)),
    })),
    empty: 'No new alerts.',
  });

  sections.push({
    heading: 'Needs attention',
    intro: [
      ...(inp.profileLeftOut ? ['Ranked without what you told Tesserae is yours (software, places, countries, satellites), which is never written to a file. On screen, items about it come first within their level.'] : []),
      ...att.failed.map((f) => `${DOMAIN_LABEL[f.domain]} rules could not run: ${f.error}`),
      ...att.notes.map((n) => `Left out by "${n.rule}": ${n.text}`),
    ],
    entries: att.items.map((i) => ({
      title: i.headline,
      level: i.severity,
      lines: [
        `${DOMAIN_LABEL[i.domain]}. Raised by the rule “${RULES.find((x) => x.id === i.rule)?.title ?? i.rule}”. ${i.isNew ? 'New since you last looked. ' : ''}${i.watched ? 'You watch it. ' : ''}`.trim(),
        ...i.reasons.map((x) => `${x.text} (${basisText(x.basis)})`),
        ...i.children.slice(0, 10).map((c) => `${c.label}${c.detail ? `: ${c.detail}` : ''}`),
        ...(i.children.length > 10 ? [`And ${i.children.length - 10} more.`] : []),
      ],
      bases: cite(i.reasons.map((x) => x.basis)),
      sourcesLine: false,
    })),
    empty: 'No attention rule is met.',
  });

  const routine = ch.routine.reduce((n, x) => n + x.count, 0);
  sections.push({
    heading: 'Since you last looked',
    intro: [
      ch.since ? `Changes recorded since your last visit, which ended ${when(ch.since)}.` : ch.journalStart ? `Every change recorded since changes began to be kept, ${when(ch.journalStart)}.` : 'Changes are kept from the second reading of each source.',
      ...(routine ? [`Also ${routine} routine changes: ${ch.routine.map((x) => `${x.count} in ${x.sourceName}`).join(', ')}.`] : []),
    ],
    entries: ch.notable.map((c) => ({
      title: c.summary,
      level: c.significance,
      lines: [`${c.subjectLabel}. Recorded ${when(c.at)}${c.watched ? '. You watch it' : ''}.`],
      bases: cite([c.basis]),
    })),
    empty: ch.total ? 'No notable change.' : 'No change recorded.',
  });

  sections.push({
    heading: 'Next 48 hours',
    intro: [`From ${when(up.from)} to ${when(up.to)}.`, ...up.failed.map((f) => `${DOMAIN_LABEL[f.domain]}: ${f.error}`)],
    entries: up.items.map((u) => ({
      title: u.title,
      lines: [`${when(u.time, u.timePrecision === 'Day')}${u.timePrecision ? ` (known to the ${u.timePrecision.toLowerCase()})` : ''}.`, ...(u.detail ? [u.detail] : [])],
      bases: cite([u.basis]),
    })),
    empty: 'Nothing due in the next 48 hours.',
  });

  sections.push({
    heading: 'Trends',
    intro: tr.failed.map((f) => `${f.key}: ${f.error}`),
    entries: tr.trends.map((t) => ({
      title: t.title,
      lines: [
        [t.latest ? `${t.latest.label}: ${t.latest.value.toLocaleString('en-GB')} ${t.unit}` : null, t.baseline ? `${t.baseline.label}: ${t.baseline.value.toLocaleString('en-GB')}` : null, t.window].filter(Boolean).join('. ') + '.',
        ...(t.note ? [t.note] : []),
      ],
      bases: cite([t.basis]),
    })),
    empty: 'No trend could be worked out.',
  });

  const ids = [...new Set(cited.map((b) => b.sourceId))];
  const sources = ids
    .map((id) => {
      const def = inp.sources.find((s) => s.manifest.id === id);
      const info = r.source(id);
      if (!def || !info) return null;
      const how = [MODE_WORD[info.mode], info.dataTime ? `data ${when(info.dataTime, info.dataDay)}` : null, info.obtainedAt ? `${info.mode === 'sample' ? 'captured' : 'obtained'} ${when(info.obtainedAt)}` : null].filter(Boolean).join(', ');
      return {
        name: def.manifest.name,
        provider: def.manifest.provider,
        how,
        licence: def.manifest.licence.name,
        url: def.manifest.licence.url ?? null,
        attribution: def.manifest.licence.attribution ?? null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.name.localeCompare(b.name));

  const d = now;
  return {
    title: `Brief, ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`,
    madeAt: now.toISOString(),
    asOf: p.asOf,
    sampleOnly: p.sampleOnly,
    lead: p.overall.sentence,
    sections,
    sources,
  };
}

/* ------------------------------------------------------------------ */
/* Markdown                                                            */
/* ------------------------------------------------------------------ */

/**
 * Text as Markdown shows it, never as markup: no link, image, emphasis, code,
 * table cell or HTML can be made from the sources' words, and a line cannot
 * start a heading, list or quote.
 */
export function mdText(s: string): string {
  return s
    .replace(/\n+/g, ' ')
    .replace(/[\\`*_[\]<>|~]/g, '\\$&')
    .replace(/^(\s*)([#+=-])/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');
}

const levelWord = (l: Severity | null | undefined) => (l ? `[${SEVERITY_LABEL[l]}] ` : l === null ? '[Not assessed] ' : '');

function header(doc: BriefDocument): string[] {
  return [
    `Made by Tesserae on ${when(doc.madeAt)}.${doc.asOf ? ` Worked out from data obtained up to ${when(doc.asOf)}.` : ''}`,
    doc.sampleOnly ? 'Every source here is a stored sample of real data, not live collection: nothing in this brief is live.' : null,
    'Each statement names its source, how it was obtained and its data time. Levels follow named rules, described on the Methods page of the app.',
  ].filter((x): x is string => !!x);
}

export function briefMarkdown(doc: BriefDocument): string {
  const out: string[] = [`# ${mdText(doc.title)}`, '', `**${mdText(doc.lead)}**`, ''];
  for (const line of header(doc)) out.push(mdText(line), '');
  for (const s of doc.sections) {
    out.push(`## ${mdText(s.heading)}`, '');
    for (const i of s.intro) out.push(mdText(i), '');
    if (!s.entries.length && s.empty) out.push(`*${mdText(s.empty)}*`, '');
    for (const e of s.entries) {
      out.push(`### ${mdText(levelWord(e.level) + e.title)}`, '');
      for (const l of e.lines) out.push(`- ${mdText(l)}`);
      if (e.bases.length && e.sourcesLine !== false) out.push(`- Sources: ${e.bases.map((b) => mdText(basisText(b))).join('; ')}`);
      out.push('');
    }
  }
  out.push('## Sources', '', '| Source | Provider | How it was obtained | Licence | Credit |', '| --- | --- | --- | --- | --- |');
  for (const s of doc.sources) {
    out.push(`| ${[s.name, s.provider, s.how, s.url ? `${s.licence} (${s.url})` : s.licence, s.attribution ?? ''].map(mdText).join(' | ')} |`);
  }
  out.push('', mdText('Tesserae is receive-only and passive: it never contacts or probes the things it reports on.'), '');
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* Web page                                                            */
/* ------------------------------------------------------------------ */

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const STYLE = `
:root { color-scheme: light; --text: #1b1f24; --muted: #545b64; --faint: #6b727b; --border: #d9dde2; --accent: #1f5fbf;
  --routine: #6b727b; --elevated: #8a6100; --high: #b54708; --severe: #b42318; --sample: #5b3fa8; --sample-bg: #f1edfb; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 860px; padding: 40px 28px 64px; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--text); background: #fff; }
h1 { font-family: Georgia, "Times New Roman", serif; font-size: 30px; line-height: 1.2; margin: 0 0 6px; }
.lead { font-family: Georgia, "Times New Roman", serif; font-size: 22px; font-weight: 600; margin: 0 0 14px; }
.meta { color: var(--muted); margin: 0 0 6px; }
.sample { color: var(--sample); background: var(--sample-bg); border-radius: 6px; padding: 8px 12px; margin: 12px 0; }
h2 { font-size: 22px; margin: 36px 0 10px; padding-top: 14px; border-top: 2px solid var(--text); }
.intro { color: var(--muted); margin: 0 0 10px; }
.entry { padding: 12px 0; border-bottom: 1px solid var(--border); break-inside: avoid; }
h3 { font-size: 17px; margin: 0 0 6px; line-height: 1.35; }
.level { display: inline-block; font-size: 13px; font-weight: 700; margin-right: 8px; text-transform: uppercase; letter-spacing: 0.04em; }
.level.routine { color: var(--routine); } .level.elevated { color: var(--elevated); } .level.high { color: var(--high); } .level.severe { color: var(--severe); } .level.none { color: var(--faint); }
ul { margin: 0; padding-left: 20px; } li { margin: 2px 0; }
.src { color: var(--faint); font-size: 14px; margin: 6px 0 0; }
.empty { color: var(--faint); font-style: italic; }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; vertical-align: top; padding: 6px 8px 6px 0; border-bottom: 1px solid var(--border); }
th { font-weight: 600; }
.foot { color: var(--faint); font-size: 14px; margin-top: 28px; }
a { color: var(--accent); }
@page { size: A4; margin: 16mm 14mm; }
@media print { body { padding: 0; max-width: none; font-size: 11pt; } h2 { break-after: avoid; } .entry, tr { break-inside: avoid; } a { color: inherit; } }
`;

export function briefHtml(doc: BriefDocument, nonce?: string): string {
  const level = (l: Severity | null | undefined) =>
    l === undefined ? '' : l === null ? '<span class="level none">Not assessed</span>' : `<span class="level ${l}">${esc(SEVERITY_LABEL[l])}</span>`;
  const out: string[] = [
    '<!doctype html>',
    '<html lang="en-GB">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // Nothing may load from anywhere, even when the file is opened from disk.
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${nonce ? `'nonce-${esc(nonce)}'` : "'unsafe-inline'"}">`,
    `<title>${esc(`Tesserae · ${doc.title}`)}</title>`,
    `<style${nonce ? ` nonce="${esc(nonce)}"` : ''}>${STYLE}</style>`,
    '</head>',
    '<body>',
    `<h1>${esc(doc.title)}</h1>`,
    `<p class="lead">${esc(doc.lead)}</p>`,
  ];
  const [made, sample, how] = [header(doc)[0]!, doc.sampleOnly ? header(doc)[1]! : null, header(doc).at(-1)!];
  out.push(`<p class="meta">${esc(made)}</p>`);
  if (sample) out.push(`<p class="sample">${esc(sample)}</p>`);
  out.push(`<p class="meta">${esc(how)}</p>`);
  for (const s of doc.sections) {
    out.push(`<section><h2>${esc(s.heading)}</h2>`);
    for (const i of s.intro) out.push(`<p class="intro">${esc(i)}</p>`);
    if (!s.entries.length && s.empty) out.push(`<p class="empty">${esc(s.empty)}</p>`);
    for (const e of s.entries) {
      out.push('<div class="entry">', `<h3>${level(e.level)}${esc(e.title)}</h3>`);
      if (e.lines.length) out.push(`<ul>${e.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`);
      if (e.bases.length && e.sourcesLine !== false) out.push(`<p class="src">Sources: ${e.bases.map((b) => esc(basisText(b))).join('; ')}</p>`);
      out.push('</div>');
    }
    out.push('</section>');
  }
  out.push('<section><h2>Sources</h2>', '<table><thead><tr><th>Source</th><th>How it was obtained</th><th>Licence and credit</th></tr></thead><tbody>');
  for (const s of doc.sources) {
    const licence = s.url ? `<a href="${esc(s.url)}" rel="noreferrer">${esc(s.licence)}</a>` : esc(s.licence);
    out.push(`<tr><td>${esc(s.name)}<br><span class="src">${esc(s.provider)}</span></td><td>${esc(s.how)}</td><td>${licence}${s.attribution ? `<br>${esc(s.attribution)}` : ''}</td></tr>`);
  }
  out.push('</tbody></table></section>');
  out.push('<p class="foot">Tesserae is receive-only and passive: it never contacts or probes the things it reports on.</p>', '</body>', '</html>', '');
  return out.join('\n');
}
