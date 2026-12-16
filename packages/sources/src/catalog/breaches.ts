/**
 * Have I Been Pwned's catalogue of breaches: one record per breach it has
 * loaded, with the breached service's domain, the dates, the number of
 * accounts in its copy and the kinds of data exposed. No email address or
 * person is ever asked about; this is the public list of breaches only.
 *
 * A breach is its own entity, keyed by HIBP's stable name for it
 * (`breach:hibp:Adobe`). It links to the breached service's domain as a
 * victim, never as a malicious host.
 */
import { defang, entityId } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { collect, json, toIso } from '../formats';
import type { EntityClaim } from '../framework/types';
import { plain } from './feeds';

export interface BreachRecord {
  /** HIBP's stable identifier: "Adobe". */
  name: string;
  title: string;
  /** The breached service's domain, where HIBP gives one. */
  domain: string | null;
  /** When the breach happened, as HIBP states it (a date, often approximate). */
  breachDate: string | null;
  /** When HIBP loaded it. */
  addedDate: string;
  modifiedDate: string | null;
  /** Unique accounts in HIBP's copy: not people, and not the size of the breach itself. */
  pwnCount: number;
  dataClasses: string[];
  /** HIBP's description, as plain text. */
  description: string;
  verified: boolean;
  fabricated: boolean;
  sensitive: boolean;
  spamList: boolean;
  malware: boolean;
  stealerLog: boolean;
  retired: boolean;
}

interface RawBreach {
  Name?: unknown;
  Title?: unknown;
  Domain?: unknown;
  BreachDate?: unknown;
  AddedDate?: unknown;
  ModifiedDate?: unknown;
  PwnCount?: unknown;
  DataClasses?: unknown;
  Description?: unknown;
  IsVerified?: unknown;
  IsFabricated?: unknown;
  IsSensitive?: unknown;
  IsSpamList?: unknown;
  IsMalware?: unknown;
  IsStealerLog?: unknown;
  IsRetired?: unknown;
}

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function breachId(name: string): string {
  return entityId('breach', `hibp:${name}`);
}

export const hibpBreaches = defineSource<BreachRecord>({
  manifest: {
    id: 'hibp-breaches',
    name: 'Have I Been Pwned breaches',
    provider: 'Have I Been Pwned (Troy Hunt)',
    homepage: 'https://haveibeenpwned.com/',
    description:
      'Every data breach Have I Been Pwned has loaded: the breached service, when it happened, when HIBP added it, how many accounts are in its copy and what kinds of data were exposed. The public list only; no person is looked up.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M4',
    status: 'live',
    hosts: ['haveibeenpwned.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 2 * 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'CC BY 4.0',
      url: 'https://haveibeenpwned.com/API/v3#License',
      attribution: 'Breach data: Have I Been Pwned (haveibeenpwned.com), CC BY 4.0.',
      redistribution: 'bundled',
      note: 'HIBP asks for clear, visible attribution with a link to haveibeenpwned.com wherever its data is shown, and a user agent that names the app.',
    },
    storageClass: 'reference',
    defaults: { order: 'By name, ascending.', pagination: 'None: the whole catalogue in one response.' },
    traps: [
      'PwnCount is the number of unique accounts in HIBP’s copy. It is not the number of people, and not necessarily everyone the breach affected.',
      'BreachDate is a date with no time, and often an estimate. AddedDate is when HIBP loaded the data, which can be years later.',
      'Some entries are flagged: unverified, fabricated (the data was found to be fake), a spam list, or malware logs. Tesserae says so wherever it shows one.',
      'Descriptions are HTML. They are shown as plain text and their links are not followed.',
      'Requests without a user agent may be refused.',
    ],
  },
  endpoints: [
    {
      name: 'breaches',
      description: 'The whole catalogue of breaches HIBP has loaded.',
      url: 'https://haveibeenpwned.com/api/v3/breaches',
      format: 'json',
      sample: 'breaches.json',
      minRecords: 900,
      newestWithinSeconds: 60 * 86_400,
    },
  ],
  parse(_endpoint, body) {
    const raw = json<RawBreach[]>(body);
    const { records, rejected } = collect(Array.isArray(raw) ? raw : [], (b): BreachRecord | null => {
      const name = s(b.Name);
      const addedDate = toIso(b.AddedDate);
      const pwnCount = Number(b.PwnCount);
      if (!name || !addedDate || !Number.isInteger(pwnCount) || pwnCount < 0) return null;
      return {
        name,
        title: s(b.Title) ?? name,
        domain: s(b.Domain)?.toLowerCase() ?? null,
        breachDate: s(b.BreachDate),
        addedDate,
        modifiedDate: toIso(b.ModifiedDate),
        pwnCount,
        dataClasses: Array.isArray(b.DataClasses) ? b.DataClasses.filter((x): x is string => typeof x === 'string') : [],
        description: plain(s(b.Description) ?? ''),
        verified: b.IsVerified === true,
        fabricated: b.IsFabricated === true,
        sensitive: b.IsSensitive === true,
        spamList: b.IsSpamList === true,
        malware: b.IsMalware === true,
        stealerLog: b.IsStealerLog === true,
        retired: b.IsRetired === true,
      };
    });
    let newest: string | null = null;
    for (const r of records) {
      const t = r.modifiedDate && r.modifiedDate > r.addedDate ? r.modifiedDate : r.addedDate;
      if (!newest || t > newest) newest = t;
    }
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(_endpoint, records) {
    const entities: EntityClaim[] = [];
    const links: { from: string; relation: string; to: string }[] = [];
    for (const b of records) {
      const id = breachId(b.name);
      entities.push({
        id,
        kind: 'breach',
        label: b.title,
        labelRank: 3,
        searchTerms: [b.name, ...(b.domain ? [b.domain] : [])],
        dataTime: b.modifiedDate ?? b.addedDate,
        body: { ...b },
      });
      if (b.domain) links.push({ from: id, relation: 'breach-of', to: entityId('domain', b.domain) });
    }
    return { entities, events: [], links };
  },
  compare(_subject, before, after) {
    const a = after as unknown as BreachRecord;
    const of = a.domain ? `, a breach of ${defang(a.domain)}` : '';
    if (!before) return [note('added', `Have I Been Pwned added ${a.title}${of}: ${a.pwnCount.toLocaleString('en-GB')} accounts.`, 'routine')];
    const b = before as unknown as BreachRecord;
    const out = [];
    if (b.pwnCount !== a.pwnCount) {
      out.push(note('pwnCount', `Have I Been Pwned changed its count for ${a.title} to ${a.pwnCount.toLocaleString('en-GB')} accounts.`, 'routine', b.pwnCount, a.pwnCount));
    }
    if (b.verified !== a.verified || b.fabricated !== a.fabricated) {
      const now = a.fabricated ? 'fabricated' : a.verified ? 'verified' : 'unverified';
      out.push(note('verified', `Have I Been Pwned now marks ${a.title} ${now}.`, 'routine', b.verified, a.verified));
    }
    return out;
  },
});
