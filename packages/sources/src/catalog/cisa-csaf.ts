import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, csvRows, json, text, toIso, unzip, zip } from '../formats';

export interface CsafChange {
  path: string;
  changedAt: string;
}

export interface CsafAdvisory {
  id: string;
  title: string;
  released: string | null;
  updated: string;
  status: string | null;
  vendors: string[];
  cves: string[];
  /** Highest CVSS base score among the advisory's vulnerabilities. */
  maxCvss: number | null;
  url: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function parseCsafDocument(raw: unknown): CsafAdvisory | null {
  const d = obj(raw);
  const doc = obj(d.document);
  const tracking = obj(doc.tracking);
  const id = typeof tracking.id === 'string' ? tracking.id : null;
  const updated = toIso(tracking.current_release_date);
  if (!id || !updated) return null;
  const vendors = arr(obj(d.product_tree).branches)
    .map(obj)
    .filter((b) => b.category === 'vendor')
    .map((b) => String(b.name));
  const vulns = arr(d.vulnerabilities).map(obj);
  const scores = vulns
    .flatMap((v) => arr(v.scores).map(obj))
    .flatMap((sc) => [obj(sc.cvss_v4).baseScore, obj(sc.cvss_v3).baseScore])
    .filter((n): n is number => typeof n === 'number');
  const self = arr(doc.references)
    .map(obj)
    .find((r) => r.category === 'self');
  return {
    id,
    title: String(doc.title ?? id),
    released: toIso(tracking.initial_release_date),
    updated,
    status: typeof tracking.status === 'string' ? tracking.status : null,
    vendors,
    cves: vulns.map((v) => v.cve).filter((c): c is string => typeof c === 'string'),
    maxCvss: scores.length ? Math.max(...scores) : null,
    url: typeof self?.url === 'string' ? self.url : `https://www.cisa.gov/news-events/ics-advisories/${id.toLowerCase()}`,
  };
}

const BASE = 'https://raw.githubusercontent.com/cisagov/CSAF/develop/csaf_files/OT/white';
const RECENT_DOCUMENTS = 25;

export const cisaCsaf = defineSource<CsafChange | CsafAdvisory>({
  manifest: {
    id: 'cisa-csaf',
    name: 'CISA advisories (CSAF)',
    provider: 'CISA',
    homepage: 'https://github.com/cisagov/CSAF',
    description: 'CISA’s industrial-control-system and other advisories in the machine-readable CSAF format.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'live',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 3 * 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'US government work (TLP:CLEAR)',
      url: 'https://github.com/cisagov/CSAF',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'changes.csv is newest first.', pagination: 'None.' },
    traps: [
      'CISA’s advisories RSS feed refuses automated clients. This repository is the reliable route.',
      'The default branch is "develop", not "main".',
      'Some documents are vendor advisories republished by CISA.',
    ],
  },
  endpoints: [
    {
      name: 'changes',
      description: 'Every advisory file with its last change time, newest first.',
      url: `${BASE}/changes.csv`,
      format: 'csv',
      sample: 'changes.csv',
      newestWithinSeconds: 14 * 86_400,
    },
    {
      name: 'documents',
      description: 'Recent advisory documents, fetched one by one from the change list.',
      url: `${BASE}/changes.csv`,
      format: 'zip',
      sample: 'recent-documents.zip',
      captureOnly: true,
      newestWithinSeconds: 14 * 86_400,
      async assemble(ctx) {
        const rows = csvRows(text(await ctx.fetchBytes(`${BASE}/changes.csv`)), ',');
        const paths = rows.map((r) => r[0]).filter((p): p is string => !!p && p.endsWith('.json')).slice(0, RECENT_DOCUMENTS);
        const files: Record<string, Uint8Array> = {};
        for (const p of paths) files[p] = await ctx.fetchBytes(`${BASE}/${p}`);
        return {
          body: zip(files),
          url: `${BASE}/`,
          notes: `The ${paths.length} most recently changed documents listed in changes.csv, each byte-exact; the zip container is ours.`,
        };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'changes') {
      const { records, rejected } = collect(csvRows(body, ','), (row) => {
        const changedAt = toIso(row[1]);
        return row[0] && changedAt ? ({ path: row[0], changedAt } satisfies CsafChange) : null;
      });
      const newest = latest(records.map((r) => r.changedAt));
      return { records, rejected, dataTime: newest, newest };
    }
    const files = Object.entries(unzip(body)).filter(([n]) => n.endsWith('.json'));
    const { records, rejected } = collect(files, ([, b]) => parseCsafDocument(json(b)));
    const newest = latest(records.map((r) => r.updated));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(endpoint, records) {
    if (endpoint !== 'documents') return { entities: [], events: [], links: [] };
    const docs = records as CsafAdvisory[];
    return {
      entities: docs.map((a) => ({
        id: entityId('advisory', a.id),
        kind: 'advisory',
        label: a.title,
        labelRank: 3,
        searchTerms: a.vendors,
        dataTime: a.updated,
        body: { ...a },
      })),
      events: [],
      links: docs.flatMap((a) => a.cves.map((c) => ({ from: entityId('advisory', a.id), relation: 'covers', to: entityId('cve', c) }))),
    };
  },
  compare(subject, before, after) {
    const a = after as unknown as CsafAdvisory;
    const id = subject.id.slice('advisory:'.length);
    if (!before) {
      // The list holds the most recently changed documents, so "first seen" is often a revision.
      const isNew = a.released && Date.parse(a.updated) - Date.parse(a.released) < 2 * 86_400_000;
      if (!isNew) return [note('updated', `ICS advisory ${id} revised: ${a.title}.`, 'routine')];
      const critical = (a.maxCvss ?? 0) >= 9;
      return [note('added', `New ICS advisory ${id}: ${a.title}${critical ? ` (CVSS up to ${a.maxCvss!.toFixed(1)})` : ''}.`, critical ? 'elevated' : 'routine')];
    }
    const b = before as unknown as CsafAdvisory;
    return b.updated !== a.updated ? [note('updated', `ICS advisory ${id} revised: ${a.title}.`, 'routine', b.updated, a.updated)] : [];
  },
});
