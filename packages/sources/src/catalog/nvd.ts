/**
 * NVD, used only where it adds something: its analysis status, its own
 * severity scores and the product identifiers (CPE) it assigns.
 *
 * Since 2026-04-15 NIST enriches only vulnerabilities on the exploited list
 * or in federal-use and critical software. "Deferred" means it will not be
 * analysed: that is policy, not backlog, and is shown as such.
 */
import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, json, toIso, unzip } from '../formats';
import { fetchPerCve } from './cve-list';

export interface NvdScore {
  version: string;
  baseScore: number;
  severity: string | null;
  vector: string | null;
  /** Who scored it: nvd@nist.gov, or the CNA's address. */
  source: string;
  /** NVD marks its own score "Primary". */
  primary: boolean;
}

export interface NvdRecord {
  cveId: string;
  vulnStatus: string;
  published: string | null;
  lastModified: string;
  scores: NvdScore[];
  /** `vendor:product` from the CPE criteria NVD assigned, unique. */
  cpes: string[];
  cwes: string[];
  cisaExploitAdd: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const METRIC_KEYS: [string, string][] = [
  ['cvssMetricV40', '4.0'],
  ['cvssMetricV31', '3.1'],
  ['cvssMetricV30', '3.0'],
  ['cvssMetricV2', '2.0'],
];

/** NVD times have no zone and are UTC: "2026-12-09T23:17:06.500". */
const nvdTime = (v: unknown) => {
  const s = str(v);
  return s ? toIso(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`) : null;
};

export function parseNvdRecord(raw: unknown): NvdRecord | null {
  // The mirror stores the API's `cve` object directly; the API wraps it.
  const top = obj(raw);
  const c = top.cve ? obj(top.cve) : top;
  const cveId = str(c.id);
  const lastModified = nvdTime(c.lastModified);
  if (!cveId || !lastModified) return null;
  const metrics = obj(c.metrics);
  const scores: NvdScore[] = [];
  for (const [key, version] of METRIC_KEYS) {
    for (const m of arr(metrics[key]).map(obj)) {
      const d = obj(m.cvssData);
      if (typeof d.baseScore !== 'number') continue;
      scores.push({
        version,
        baseScore: d.baseScore,
        severity: str(d.baseSeverity) ?? str(m.baseSeverity),
        vector: str(d.vectorString),
        source: str(m.source) ?? 'unknown',
        primary: m.type === 'Primary',
      });
    }
  }
  const cpes = new Set<string>();
  for (const conf of arr(c.configurations))
    for (const node of arr(obj(conf).nodes))
      for (const match of arr(obj(node).cpeMatch)) {
        const parts = (str(obj(match).criteria) ?? '').split(':');
        if (parts.length > 4 && parts[3] && parts[4]) cpes.add(`${parts[3]}:${parts[4]}`);
      }
  return {
    cveId: cveId.toUpperCase(),
    vulnStatus: str(c.vulnStatus) ?? 'Unknown',
    published: nvdTime(c.published),
    lastModified,
    scores,
    cpes: [...cpes].sort(),
    cwes: [
      ...new Set(
        arr(c.weaknesses)
          .flatMap((w) => arr(obj(w).description))
          .map((d) => str(obj(d).value))
          .filter((x): x is string => !!x && x.startsWith('CWE-')),
      ),
    ],
    cisaExploitAdd: str(c.cisaExploitAdd),
  };
}

/** Where the mirror keeps a record: CVE-2026/CVE-2026-1496xx/CVE-2026-149694.json. */
export function nvdRecordPath(cveId: string): string {
  const id = cveId.toUpperCase();
  const [, year, seq] = id.split('-');
  return `CVE-${year}/CVE-${year}-${seq!.slice(0, -2)}xx/${id}.json`;
}

const MIRROR = 'https://raw.githubusercontent.com/fkie-cad/nvd-json-data-feeds/main/';

export const nvd = defineSource<NvdRecord>({
  manifest: {
    id: 'nvd',
    name: 'National Vulnerability Database',
    provider: 'NIST (through the fkie-cad mirror)',
    homepage: 'https://nvd.nist.gov',
    description:
      'NIST’s analysis of a vulnerability, where it has made one: status, its own severity scores and product identifiers. Since April 2026 most new records are not analysed.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M2',
    status: 'degraded',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 21 * 86_400 },
    licence: {
      name: 'NVD terms (public domain, with the NVD notice)',
      url: 'https://nvd.nist.gov/developers/terms-of-use',
      attribution: 'This product uses data from the NVD API but is not endorsed or certified by the NVD.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'One file per CVE.', pagination: 'None.' },
    traps: [
      'Since 2026-04-15 NIST analyses only exploited vulnerabilities and federal-use or critical software. "Deferred" means never scheduled.',
      'Mass modification-date bumps (2026-04-28, 2026-06-17) make "last modified" useless for incremental sync.',
      'The mirror stores the API’s inner record, without the wrapper the API returns.',
      'New "affected" and "ssvcV203" keys appeared in 2026 and break strict parsers.',
      'Record times carry no zone; they are UTC.',
    ],
  },
  endpoints: [
    {
      name: 'records',
      description: 'NVD’s record for each vulnerability followed closely. One request each, weekly.',
      url: MIRROR,
      format: 'zip',
      sample: 'tracked-records.zip',
      assemble: (ctx) => fetchPerCve(ctx, ctx.interest.focus, (id) => `${MIRROR}${nvdRecordPath(id)}`, MIRROR, 'NVD records'),
    },
  ],
  parse(_endpoint, body) {
    const files = Object.entries(unzip(body)).filter(([n]) => n.endsWith('.json'));
    const { records, rejected } = collect(files, ([, b]) => parseNvdRecord(json(b)));
    const newest = latest(records.map((r) => r.lastModified));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(_endpoint, records) {
    return {
      entities: records.map((r) => ({ id: entityId('cve', r.cveId), kind: 'cve', label: r.cveId, labelRank: 1, dataTime: r.lastModified, body: { ...r } })),
      events: [],
      links: [],
    };
  },
  compare(subject, before, after) {
    if (!before || before.vulnStatus === after.vulnStatus) return [];
    return [note('vulnStatus', `NVD status for ${subject.id.slice(4)} changed to ${String(after.vulnStatus)}.`, 'routine', before.vulnStatus, after.vulnStatus)];
  },
});
