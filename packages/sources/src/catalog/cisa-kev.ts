import { z } from 'zod';
import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, json, toIso } from '../formats';

const Raw = z.object({
  title: z.string(),
  catalogVersion: z.string(),
  dateReleased: z.string(),
  count: z.number(),
  vulnerabilities: z.array(z.record(z.string(), z.unknown())),
});

export interface KevRecord {
  cveId: string;
  vendor: string;
  product: string;
  name: string;
  dateAdded: string;
  dueDate: string | null;
  /** "Known" or "Unknown" in the source. Unknown does not mean "not used". */
  ransomwareUse: 'known' | 'unknown';
  /** New in 2026. Null when the record predates the field. */
  forensicTriage: boolean | null;
  shortDescription: string;
  requiredAction: string;
  notes: string[];
  cwes: string[];
}

export const cisaKev = defineSource<KevRecord>({
  manifest: {
    id: 'cisa-kev',
    name: 'Known Exploited Vulnerabilities',
    provider: 'CISA',
    homepage: 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
    description: 'Vulnerabilities the US government has evidence of being exploited in the wild.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'changed',
    hosts: ['www.cisa.gov'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'CC0 1.0',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'Newest first by date added.', pagination: 'None: one file.' },
    traps: [
      'A forensicTriage field arrived in 2026 and shifts the CSV columns. Use the JSON.',
      'Ransomware use is the string "Known" or "Unknown". Unknown is not a "no".',
      'The GitHub mirror (cisagov/kev-data, branch develop) trails the primary by about 3 hours.',
    ],
  },
  endpoints: [
    {
      name: 'catalog',
      description: 'The whole catalogue.',
      url: 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
      format: 'json',
      sample: 'known_exploited_vulnerabilities.json',
      newestWithinSeconds: 30 * 86_400,
    },
  ],
  parse(_endpoint, body) {
    const raw = Raw.parse(json(body));
    const { records, rejected } = collect(raw.vulnerabilities, (v) => {
      const cveId = String(v.cveID ?? '');
      const dateAdded = toIso(v.dateAdded);
      if (!/^CVE-\d{4}-\d{4,}$/.test(cveId) || !dateAdded) return null;
      const ft = v.forensicTriage;
      return {
        cveId,
        vendor: String(v.vendorProject ?? ''),
        product: String(v.product ?? ''),
        name: String(v.vulnerabilityName ?? ''),
        dateAdded,
        dueDate: toIso(v.dueDate),
        ransomwareUse: String(v.knownRansomwareCampaignUse).toLowerCase() === 'known' ? 'known' : 'unknown',
        forensicTriage: ft === undefined || ft === null ? null : String(ft).toLowerCase() === 'yes',
        shortDescription: String(v.shortDescription ?? ''),
        requiredAction: String(v.requiredAction ?? ''),
        notes: String(v.notes ?? '')
          .split(/\s;\s/)
          .map((s) => s.trim())
          .filter(Boolean),
        cwes: Array.isArray(v.cwes) ? v.cwes.map(String) : [],
      } satisfies KevRecord;
    });
    return {
      records,
      rejected,
      dataTime: toIso(raw.dateReleased),
      newest: latest(records.map((r) => r.dateAdded)),
      sourceTotal: raw.count,
    };
  },
  normalise(_endpoint, records, ctx) {
    return {
      entities: records.map((r) => ({
        id: entityId('cve', r.cveId),
        kind: 'cve',
        label: r.name || r.cveId,
        labelRank: 3,
        searchTerms: [r.vendor, r.product],
        dataTime: ctx.dataTime,
        body: { ...r },
      })),
      events: [],
      links: [],
    };
  },
  compare(subject, before, after) {
    const a = after as unknown as KevRecord;
    if (!before) {
      const rw = a.ransomwareUse === 'known';
      return [
        note(
          'added',
          `Added to CISA’s exploited list: ${a.vendor} ${a.product}${rw ? ', with known ransomware use' : ''}.`,
          rw ? 'high' : 'elevated',
          undefined,
          a.dateAdded,
        ),
      ];
    }
    const b = before as unknown as KevRecord;
    const out = [];
    if (b.ransomwareUse !== 'known' && a.ransomwareUse === 'known') {
      out.push(note('ransomwareUse', `CISA now lists known ransomware use for ${subject.id.slice(4)}.`, 'high', b.ransomwareUse, a.ransomwareUse));
    }
    if (b.dueDate !== a.dueDate) {
      out.push(note('dueDate', `CISA moved the US federal remediation deadline for ${subject.id.slice(4)}.`, 'routine', b.dueDate, a.dueDate));
    }
    return out;
  },
});
