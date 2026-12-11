import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { EgressError } from '../framework/egress';
import { formatProbability, note } from '../framework/normalise';
import { collect, csv, maybeGunzip, num, text, toIso } from '../formats';
import type { AssembleContext, Subset, SubsetContext } from '../framework/types';

export interface EpssRecord {
  cveId: string;
  /** Probability of exploitation activity in the next 30 days, 0–1. */
  epss: number;
  percentile: number;
}

export interface EpssMeta {
  modelVersion: string | null;
  scoreDate: string | null;
}

/** Line 1 of the file is a comment: `#model_version:v2026.06.15,score_date:2026-12-11T12:00:20Z`. */
export function readEpssHeader(body: Uint8Array): EpssMeta {
  const first = text(body.subarray(0, 512)).split('\n', 1)[0] ?? '';
  const m = /model_version:([^,]+),score_date:(\S+)/.exec(first);
  return { modelVersion: m?.[1] ?? null, scoreDate: m ? toIso(m[2]) : null };
}

/** The EPSS model changed on this date and every score shifted. Trends must mark it. */
export const EPSS_MODEL_BREAKS = [{ date: '2026-06-15', model: 'v2026.06.15', note: 'EPSS v5: all scores shifted that day.' }];

/**
 * The daily file scores every CVE (over 400,000 rows). The bundled sample
 * keeps the two header lines and, verbatim, the rows for CVEs other samples
 * mention plus the highest-scoring rows, decompressed.
 */
export function epssSubset(raw: Uint8Array, ctx: SubsetContext): Subset | null {
  const all = text(maybeGunzip(raw)).split('\n');
  const header = all.slice(0, 2);
  const rows = all.slice(2).filter((l) => l.trim());
  if (rows.length <= 5_000) return null;
  const score = (l: string) => Number(l.split(',')[1]);
  const related = rows.filter((l) => ctx.keepCves.has(l.slice(0, l.indexOf(','))));
  const relatedSet = new Set(related);
  const top = [...rows].sort((a, b) => score(b) - score(a)).filter((l) => !relatedSet.has(l)).slice(0, 2_000);
  const keepSet = new Set([...related, ...top]);
  const kept = rows.filter((l) => keepSet.has(l)); // original order
  return {
    body: new TextEncoder().encode([...header, ...kept].join('\n') + '\n'),
    kept:
      `${kept.length} of ${rows.length} rows, verbatim and in original order: ${related.length} for CVEs other samples mention, ` +
      `plus the ${top.length} highest-scoring others. Decompressed. Percentiles are from the full file.`,
    original: `${rows.length} rows, gzip, ${raw.byteLength} bytes`,
  };
}

function archiveUrl(d: Date): string {
  const day = d.toISOString().slice(0, 10);
  return `https://raw.githubusercontent.com/empiricalsec/epss_scores/main/${day.slice(0, 4)}/epss_scores-${day}.csv.gz`;
}

const DAY_MS = 86_400_000;
const ARCHIVE = 'https://raw.githubusercontent.com/empiricalsec/epss_scores/main/';

/** One day's score for one CVE, with the model that produced it. */
export interface EpssPoint {
  scoreDate: string;
  model: string;
  cveId: string;
  epss: number;
  percentile: number;
}

/** History is sampled every 14 days, plus both sides of each model change. */
export const EPSS_HISTORY_STEP_DAYS = 14;
export const EPSS_HISTORY_POINTS = 15;

async function tryFetch(ctx: AssembleContext, url: string): Promise<Uint8Array | null> {
  try {
    return await ctx.fetchBytes(url);
  } catch (e) {
    if (e instanceof EgressError && e.code === 'http' && e.status === 404) return null;
    throw e;
  }
}

/**
 * Scores over time for the vulnerabilities followed closely. Each output row
 * is a verbatim row of that day's file, prefixed with the file's own score
 * date and model version, so a model change is visible in the data itself.
 */
async function assembleHistory(ctx: AssembleContext) {
  const keep = ctx.interest.focus;
  // The newest file: today's may not be published yet.
  let newest: Date | null = null;
  for (let back = 0; back <= 3 && !newest; back++) {
    const d = new Date(ctx.now.getTime() - back * DAY_MS);
    if (await tryFetch(ctx, archiveUrl(d))) newest = d;
  }
  if (!newest) throw new Error('No EPSS file found for the last four days.');
  const days = new Set<string>();
  for (let k = 0; k < EPSS_HISTORY_POINTS; k++) days.add(new Date(newest.getTime() - k * EPSS_HISTORY_STEP_DAYS * DAY_MS).toISOString().slice(0, 10));
  const oldest = [...days].sort()[0]!;
  for (const b of EPSS_MODEL_BREAKS) {
    if (b.date < oldest) continue;
    days.add(b.date);
    days.add(new Date(Date.parse(b.date) - DAY_MS).toISOString().slice(0, 10));
  }
  const rows: string[] = [];
  const fetched: string[] = [];
  const missing: string[] = [];
  for (const day of [...days].sort()) {
    const raw = await tryFetch(ctx, archiveUrl(new Date(`${day}T12:00:00Z`)));
    if (!raw) {
      missing.push(day);
      continue;
    }
    const body = maybeGunzip(raw);
    const h = readEpssHeader(body);
    fetched.push(day);
    for (const line of text(body).split('\n')) {
      const cve = line.slice(0, line.indexOf(','));
      if (keep.has(cve)) rows.push(`${h.scoreDate ?? day},${h.modelVersion ?? 'unknown'},${line.trim()}`);
    }
  }
  const header = '#history:verbatim rows from the daily files, each prefixed with that file\'s score_date and model_version';
  return {
    body: new TextEncoder().encode([header, 'score_date,model_version,cve,epss,percentile', ...rows].join('\n') + '\n'),
    contentType: 'text/csv',
    url: ARCHIVE,
    notes:
      `${fetched.length} daily files (every ${EPSS_HISTORY_STEP_DAYS} days, plus both sides of each model change), ` +
      `rows for ${keep.size} vulnerabilities followed closely` +
      (missing.length ? `. No file for ${missing.join(', ')}.` : '.'),
  };
}

export const epss = defineSource<EpssRecord>({
  manifest: {
    id: 'epss',
    name: 'Exploit Prediction Scoring System',
    provider: 'FIRST',
    homepage: 'https://www.first.org/epss/',
    description: 'Daily estimate of how likely each vulnerability is to see exploitation activity in the next 30 days.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'changed',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'Free use; attribution requested by FIRST. No formal open licence.',
      url: 'https://www.first.org/epss/user-guide',
      attribution: 'EPSS scores by FIRST.org (first.org/epss).',
      redistribution: 'bundled',
      note: 'Only a small attributed extract is bundled, pending a clear licence.',
    },
    storageClass: 'reference',
    defaults: { order: 'By CVE ID, oldest first.', pagination: 'None: one daily file of about 425,000 rows.' },
    traps: [
      'The daily file moved host in 2026. The official archive is the empiricalsec/epss_scores repository.',
      'Line 1 is a comment carrying the model version and score date.',
      'Model v5 arrived 2026-06-15 and shifted every score: mark the break on trend charts.',
      'It is an estimate of exploitation activity, not of impact. Never shown as a severity.',
    ],
  },
  endpoints: [
    {
      name: 'scores',
      description: 'All scores for the latest day.',
      url: (ctx) => archiveUrl(ctx.now),
      format: 'csv',
      sample: 'epss_scores.csv',
      newestWithinSeconds: 3 * 86_400,
      bundleSubset: epssSubset,
    },
    {
      name: 'month-ago',
      description: 'All scores 30 days before, to measure how each score moved.',
      url: (ctx) => archiveUrl(new Date(ctx.now.getTime() - 30 * DAY_MS)),
      format: 'csv',
      sample: 'epss_scores-30-days-earlier.csv',
      expectedAgeSeconds: 30 * 86_400,
      bundleSubset: epssSubset,
    },
    {
      name: 'history',
      description: 'Scores every 14 days for the vulnerabilities followed closely, with each day’s model version.',
      url: ARCHIVE,
      format: 'csv',
      sample: 'history.csv',
      fetchEverySeconds: 7 * 86_400,
      newestWithinSeconds: 7 * 86_400,
      assemble: assembleHistory,
    },
  ],
  parse(endpoint, raw) {
    const body = maybeGunzip(raw);
    if (endpoint === 'history') {
      const { rows } = csv(body, { comments: '#' });
      const { records, rejected } = collect(rows, (r) => {
        const e = num(r.epss);
        const p = num(r.percentile);
        const at = toIso(r.score_date);
        if (!r.cve || e === null || p === null || !at || !r.model_version) return null;
        return { scoreDate: at, model: r.model_version, cveId: r.cve, epss: e, percentile: p } satisfies EpssPoint;
      });
      const newest = latest(records.map((x) => x.scoreDate));
      return { records: records as unknown as EpssRecord[], rejected, dataTime: newest, newest };
    }
    const header = readEpssHeader(body);
    const { rows } = csv(body, { comments: '#' });
    const { records, rejected } = collect(rows, (r) => {
      const e = num(r.epss);
      const p = num(r.percentile);
      if (!r.cve || e === null || p === null) return null;
      return { cveId: r.cve, epss: e, percentile: p };
    });
    return { records, rejected, dataTime: header.scoreDate, newest: header.scoreDate };
  },
  normalise(endpoint, records, ctx) {
    // Only today's scores are claims. Earlier days are read as endpoint
    // records, so they never overwrite the current score.
    if (endpoint !== 'scores') return { entities: [], events: [], links: [] };
    return {
      entities: records.map((r) => ({
        id: entityId('cve', r.cveId),
        kind: 'cve',
        label: r.cveId,
        labelRank: 1,
        dataTime: ctx.dataTime,
        body: { epss: r.epss, percentile: r.percentile, scoreDate: ctx.dataTime },
      })),
      events: [],
      links: [],
    };
  },
  compare(subject, before, after) {
    // Scores move a little every day. Only a move into a higher band is news.
    if (!before) return [];
    const b = Number(before.epss);
    const a = Number(after.epss);
    const id = subject.id.slice(4);
    for (const [band, significance] of [
      [0.5, 'elevated'],
      [0.1, 'routine'],
    ] as const) {
      if (b < band && a >= band) {
        return [note('epss', `Exploitation probability for ${id} rose from ${formatProbability(b)} to ${formatProbability(a)} (EPSS estimate).`, significance, b, a)];
      }
    }
    return [];
  },
});
