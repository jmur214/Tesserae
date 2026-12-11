import { entityId, isCveId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, json, text, toIso, unzip, unzipEach, zip } from '../formats';
import { githubRepo, productByRepo, WATCHED_REPOS } from './space-software-list';

/** One OSV record, reduced to what the watchlist needs. */
export interface OsvRecord {
  osvId: string;
  /** The CVE this record describes: its own ID, or a CVE alias. */
  cveId: string | null;
  aliases: string[];
  published: string | null;
  modified: string;
  summary: string | null;
  /** `owner/repo` of every git range, lower case. */
  repos: string[];
  /** Watched product IDs whose repository is among `repos`. */
  products: string[];
  severity: string[];
  /** The CVE record OSV converted this from, when it says so. */
  generatedFrom: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function parseOsvRecord(raw: unknown): OsvRecord | null {
  const o = obj(raw);
  const osvId = str(o.id);
  const modified = toIso(o.modified);
  if (!osvId || !modified) return null;
  const aliases = arr(o.aliases).map(str).filter((x): x is string => !!x);
  const repos = [
    ...new Set(
      arr(o.affected)
        .flatMap((a) => arr(obj(a).ranges))
        .map((r) => str(obj(r).repo))
        .map((u) => (u ? githubRepo(u) : null))
        .filter((x): x is string => !!x),
    ),
  ];
  const products = [...new Set(repos.map((r) => productByRepo(`https://github.com/${r}`)?.id).filter((x): x is string => !!x))];
  const details = str(o.summary) ?? str(o.details);
  return {
    osvId,
    cveId: isCveId(osvId) ? osvId.toUpperCase() : (aliases.find(isCveId)?.toUpperCase() ?? null),
    aliases,
    published: toIso(o.published),
    modified,
    summary: details ? (details.length > 400 ? `${details.slice(0, 399)}…` : details) : null,
    repos,
    products,
    severity: arr(o.severity)
      .map((s) => str(obj(s).score))
      .filter((x): x is string => !!x),
    generatedFrom: str(obj(o.database_specific).osv_generated_from),
  };
}

const ARCHIVE = 'https://osv-vulnerabilities.storage.googleapis.com/GIT/all.zip';

/** True when the raw record names a watched repository in a git range. */
function mentionsWatchedRepo(raw: unknown): boolean {
  return arr(obj(raw).affected)
    .flatMap((a) => arr(obj(a).ranges))
    .some((r) => {
      const repo = str(obj(r).repo);
      const k = repo ? githubRepo(repo) : null;
      return !!k && WATCHED_REPOS.has(k);
    });
}

export const osv = defineSource<OsvRecord>({
  manifest: {
    id: 'osv',
    name: 'OSV git records',
    provider: 'OSV.dev (Google)',
    homepage: 'https://osv.dev',
    description:
      'Vulnerability records mapped to the source repository they affect. Used to find vulnerabilities in watched space software by repository, whatever the record calls the product.',
    domains: ['cyber', 'space'],
    evidenceKind: 'published',
    milestone: 'M2',
    status: 'live',
    hosts: ['osv-vulnerabilities.storage.googleapis.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 21 * 86_400 },
    licence: {
      name: 'CVE Terms of Use (records converted from the CVE List by OSV.dev)',
      url: 'https://google.github.io/osv.dev/data/',
      attribution: 'Records converted by OSV.dev from CVE® records © The MITRE Corporation.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'Archive members in no meaningful order.', pagination: 'None: one archive of every git record.' },
    traps: [
      'The git archive is about 240 MB and holds over 130,000 records. It is read once a week, one record at a time, and only records naming a watched repository are kept.',
      'Some records carry a PyPI or GitHub advisory ID, with the CVE as an alias.',
      'OSV converts CVE records automatically and works out the repository from references and version strings. A wrong mapping is possible, so every match says which key it used.',
      'OSV re-converts records in batches, so the "modified" time moves when nothing changed.',
    ],
  },
  endpoints: [
    {
      name: 'space-software',
      description: 'Records whose git ranges name a watched space-software repository.',
      url: ARCHIVE,
      format: 'zip',
      sample: 'space-software.zip',
      // Records are re-converted in batches; a quiet repository can go weeks without one.
      newestWithinSeconds: 60 * 86_400,
      async assemble(ctx) {
        const all = await ctx.fetchBytes(ARCHIVE);
        const kept: Record<string, Uint8Array> = {};
        let seen = 0;
        unzipEach(all, (name, data) => {
          seen++;
          if (!name.endsWith('.json')) return;
          const t = text(data);
          if (!/github\.com/i.test(t)) return;
          if (mentionsWatchedRepo(JSON.parse(t))) kept[name] = data;
        });
        return {
          body: zip(kept),
          url: ARCHIVE,
          notes:
            `${Object.keys(kept).length} of ${seen} records in the git archive (${all.byteLength} bytes) name a watched repository; ` +
            'each is kept byte-exact, the zip container is ours.',
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const files = Object.entries(unzip(body)).filter(([n]) => n.endsWith('.json'));
    const { records, rejected } = collect(files, ([, b]) => parseOsvRecord(json(b)));
    const newest = latest(records.map((r) => r.modified));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(_endpoint, records) {
    // A record under its own CVE ID wins over one that carries the CVE as an alias.
    const byCve = new Map<string, OsvRecord>();
    for (const r of records) {
      if (!r.cveId || !r.products.length) continue;
      const prev = byCve.get(r.cveId);
      if (!prev || (prev.osvId !== r.cveId && r.osvId === r.cveId)) byCve.set(r.cveId, r);
    }
    const kept = [...byCve.values()];
    return {
      entities: kept.map((r) => ({
        id: entityId('cve', r.cveId!),
        kind: 'cve',
        label: r.cveId!,
        labelRank: 1,
        dataTime: r.modified,
        body: { ...r },
      })),
      events: [],
      links: kept.flatMap((r) => r.products.map((p) => ({ from: entityId('cve', r.cveId!), relation: 'affects', to: entityId('product', p) }))),
    };
  },
  compare(subject, before, after, ctx) {
    if (before) return [];
    const a = after as unknown as OsvRecord;
    // Only a record first published recently is news; the rest are the existing backlog.
    if (!a.published || ctx.obtainedAt.getTime() - Date.parse(a.published) > 30 * 86_400_000) return [];
    return [note('added', `${subject.id.slice(4)} affects watched space software (${a.repos.join(', ')}).`, 'routine')];
  },
});
