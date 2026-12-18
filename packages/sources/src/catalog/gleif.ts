/**
 * GLEIF's register of legal entities: the companies behind the LEIs, bank
 * codes and register numbers that the held sanctions lists state, with the
 * parent and children each one reports. A company is found only by an
 * identifier a list states, never by its name.
 *
 * What GLEIF holds is what each company (or its issuer) reported. A parent
 * here is the company whose accounts consolidate this one, which usually
 * means control and often majority ownership, but GLEIF gives no share.
 * Many companies on sanctions lists stopped renewing their LEI: their
 * record then stands as it was last checked, marked LAPSED.
 */
import { isValidLei } from '@tesserae/core';
import { defineSource } from '../framework/define';
import type { AssembleContext, Assembled, CompanyKey } from '../framework/types';
import { text } from '../formats';
import { bic11 } from './sanctions';

export const GLEIF_HOST = 'api.gleif.org';
export const GLEIF_API = `https://${GLEIF_HOST}/api/v1`;
const PAGE = 200;
/** Identifiers per request: GLEIF's filters take a comma-separated list, and these keep each URL under about 5 KB. */
const BATCH = { lei: 200, bic: 100, register: 80 } as const;
/** How many children are read for one company; the rest are counted. */
export const GLEIF_CHILDREN_MAX = 200;

/** A company's parent as it reports it, or why it reports none. */
export interface GleifParent {
  lei: string | null;
  /** GLEIF's reason when the company reports no parent: NATURAL_PERSONS, NON_CONSOLIDATING, NO_KNOWN_PERSON, NON_PUBLIC and others. */
  exception: string | null;
  /** The relationship: ACTIVE, or INACTIVE when it has ended. */
  status: string | null;
  /** When the relationship began, as reported. */
  since: string | null;
  /** The relationship record's own registration status: ISSUED, or LAPSED when not renewed. */
  reported: string | null;
}

export interface GleifChild {
  lei: string;
  status: string | null;
  since: string | null;
  reported: string | null;
}

/** A change GLEIF records: a merger, an absorption, a new address, a new name. */
export interface GleifEvent {
  type: string;
  effective: string | null;
  recorded: string | null;
  status: string | null;
}

export interface GleifCompany {
  lei: string;
  /** listed: found by an identifier a held list states; relative: a parent or child of one. */
  role: 'listed' | 'relative';
  /** The legal name as registered, in its own script. A sole proprietor's (a person's) name is not kept. */
  name: string;
  nameLanguage: string | null;
  /** The name in Latin letters, when the legal name is in another script: GLEIF's transliteration or an English legal name. */
  nameLatin: string | null;
  /** Other legal and trading names in Latin letters, at most five. */
  otherNames: string[];
  /** ISO 3166 code of the law it is registered under, sometimes with a region (AE-DU). */
  jurisdiction: string | null;
  /** Country and city of its legal address. Street lines are never kept. */
  country: string | null;
  city: string | null;
  hqCountry: string | null;
  /** GENERAL, BRANCH, FUND, SOLE_PROPRIETOR and others. */
  category: string | null;
  /** ISO 20275 entity legal form code. */
  legalForm: string | null;
  /** ACTIVE, or INACTIVE once it has ceased to exist. */
  status: string | null;
  created: string | null;
  expired: { date: string | null; reason: string | null } | null;
  successor: { lei: string | null; name: string | null } | null;
  registration: { status: string | null; initial: string | null; lastUpdate: string | null; nextRenewal: string | null; corroboration: string | null; managingLou: string | null };
  /** Its number in its home register, and GLEIF's code for that register. */
  registeredAs: string | null;
  registeredAt: string | null;
  bic: string[];
  events: GleifEvent[];
  /** Listed companies only: the identifiers held lists state that found it. */
  matchedBy?: CompanyKey[];
  /** Listed companies only: the parent it reports directly, and at the top of its group. */
  parent?: { direct: GleifParent | null; ultimate: GleifParent | null };
  /** Listed companies only: the companies that report it as their direct parent. */
  children?: GleifChild[];
  /** When it has more children than were read. */
  childrenTotal?: number;
}

export interface GleifDoc {
  /** When GLEIF published the golden copy the answers came from. */
  goldenCopy: string | null;
  asked: { lei: number; bic: number; register: number };
  found: { lei: number; bic: number; register: number };
  /** LEIs a list states that fail the check digits; register numbers matched only by companies in another country, or by more than one in the same. */
  notJoined: { invalidLei: string[]; otherCountry: number; ambiguous: number };
  requests: number;
  companies: GleifCompany[];
}

type J = Record<string, unknown>;
const o = (v: unknown): J => (v && typeof v === 'object' ? (v as J) : {});
const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const a = (v: unknown): J[] => (Array.isArray(v) ? (v as J[]) : []);
const uniq = <T>(xs: T[]) => [...new Set(xs)];
const LATIN = /^[\u0020-\u024F\u1E00-\u1EFF\s]+$/;

function cityOf(e: J, type: string): string | null {
  const alt = a(e.otherAddresses).find((x) => s(x.type) === type && (s(x.language) === 'en' || /TRANSLITERATED/.test(s(x.type) ?? '')));
  return s(o(alt).city) ?? s(o(e.legalAddress).city);
}

/** One of GLEIF's lei-records, reduced to what Tesserae shows. */
export function gleifCompany(x: J, role: GleifCompany['role']): GleifCompany | null {
  const at = o(x.attributes);
  const e = o(at.entity);
  const r = o(at.registration);
  const lei = s(at.lei);
  const legal = o(e.legalName);
  if (!lei || !isValidLei(lei)) return null;
  const person = s(e.category) === 'SOLE_PROPRIETOR';
  const name = s(legal.name);
  if (!name) return null;
  const others = [...a(e.transliteratedOtherNames), ...a(e.otherNames)];
  const latin = others.map((n) => s(n.name)).filter((n): n is string => !!n && LATIN.test(n));
  const preferred = others.find((n) => /TRANSLITERATED/.test(s(n.type) ?? '')) ?? others.find((n) => s(n.language) === 'en' && /LEGAL_NAME/.test(s(n.type) ?? ''));
  const exp = o(e.expiration);
  const succ = o(e.successorEntity);
  return {
    lei,
    role,
    name: person ? 'A sole proprietor (a person)' : name,
    nameLanguage: s(legal.language),
    nameLatin: person || LATIN.test(name) ? null : (s(o(preferred).name) ?? latin[0] ?? null),
    otherNames: person ? [] : uniq(latin.filter((n) => n !== name)).slice(0, 5),
    jurisdiction: s(e.jurisdiction),
    country: s(o(e.legalAddress).country),
    city: person ? null : cityOf(e, 'ALTERNATIVE_LANGUAGE_LEGAL_ADDRESS'),
    hqCountry: s(o(e.headquartersAddress).country),
    category: s(e.category),
    legalForm: s(o(e.legalForm).id),
    status: s(e.status),
    created: s(e.creationDate),
    expired: s(exp.date) || s(exp.reason) ? { date: s(exp.date), reason: s(exp.reason) } : null,
    successor: s(succ.lei) || s(succ.name) ? { lei: s(succ.lei), name: s(succ.name) } : null,
    registration: {
      status: s(r.status),
      initial: s(r.initialRegistrationDate),
      lastUpdate: s(r.lastUpdateDate),
      nextRenewal: s(r.nextRenewalDate),
      corroboration: s(r.corroborationLevel),
      managingLou: s(r.managingLou),
    },
    registeredAs: s(e.registeredAs),
    registeredAt: s(o(e.registeredAt).id),
    bic: Array.isArray(at.bic) ? (at.bic as unknown[]).map(s).filter((b): b is string => !!b) : [],
    events: a(e.eventGroups)
      .flatMap((g) => a(g.events))
      .map((v) => ({ type: s(v.type) ?? 'UNKNOWN', effective: s(v.effectiveDate), recorded: s(v.recordedDate), status: s(v.status) }))
      .sort((p, q) => (q.effective ?? '').localeCompare(p.effective ?? '')),
  };
}

const period = (rel: J, type: string) => s(o(a(rel.periods).find((p) => s(p.type) === type)).startDate);

/** The country a register number must belong to: the law it is registered under, or its legal address. */
const inCountry = (x: J, country: string) => {
  const e = o(o(x.attributes).entity);
  return (s(e.jurisdiction) ?? '').slice(0, 2) === country || s(o(e.legalAddress).country) === country;
};

const q = (filter: string, values: string[], page: number) =>
  `${GLEIF_API}/lei-records?filter%5B${encodeURIComponent(filter)}%5D=${values.map(encodeURIComponent).join(',')}&page%5Bsize%5D=${PAGE}&page%5Bnumber%5D=${page}`;

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

const is404 = (e: unknown) => (e as { status?: number }).status === 404;

/** Looks up every identifier asked for, then each found company's parents and children, then those relatives' own records. */
export async function readGleif(ctx: AssembleContext, keys: readonly CompanyKey[]): Promise<GleifDoc> {
  let golden: string | null = null;
  let requests = 0;
  const get = async (url: string): Promise<J> => {
    requests += 1;
    const d = JSON.parse(text(await ctx.fetchBytes(url))) as J;
    const p = s(o(o(d.meta).goldenCopy).publishDate);
    if (p && (!golden || p > golden)) golden = p;
    return d;
  };
  const records = async (filter: string, values: string[], size: number): Promise<J[]> => {
    const out: J[] = [];
    for (const c of chunks(values, size)) {
      for (let page = 1; ; page += 1) {
        const d = await get(q(filter, c, page));
        out.push(...a(d.data));
        if (page >= Number(o(o(d.meta).pagination).lastPage ?? 1)) break;
      }
    }
    return out;
  };

  const leis = uniq(keys.filter((k) => k.type === 'lei').map((k) => k.value.trim().toUpperCase()));
  const invalidLei = leis.filter((l) => !isValidLei(l));
  const bics = uniq(keys.filter((k) => k.type === 'bic').map((k) => bic11(k.value)).filter((b): b is string => !!b));
  const regs = [...new Map(keys.filter((k) => k.type === 'register' && k.country).map((k) => [`${k.value}|${k.country}`, k])).values()];

  const listed = new Map<string, { rec: J; by: CompanyKey[] }>();
  const add = (rec: J, key: CompanyKey) => {
    const lei = s(o(rec.attributes).lei);
    if (!lei) return;
    const it = listed.get(lei) ?? { rec, by: [] };
    if (!it.by.some((b) => b.type === key.type && b.value === key.value)) it.by.push(key);
    listed.set(lei, it);
  };
  const found = { lei: 0, bic: 0, register: 0 };
  for (const x of await records('lei', leis.filter(isValidLei), BATCH.lei)) {
    add(x, { type: 'lei', value: s(o(x.attributes).lei)!, country: null });
    found.lei += 1;
  }
  const wantedBic = new Set(bics);
  for (const x of await records('bic', bics, BATCH.bic)) {
    for (const b of (o(x.attributes).bic as string[] | undefined) ?? []) {
      if (!wantedBic.has(b)) continue;
      add(x, { type: 'bic', value: b, country: null });
      found.bic += 1;
    }
  }
  const byNumber = new Map<string, J[]>();
  for (const x of await records('entity.registeredAs', uniq(regs.map((k) => k.value)), BATCH.register)) {
    const n = s(o(o(x.attributes).entity).registeredAs);
    if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), x]);
  }
  let otherCountry = 0;
  let ambiguous = 0;
  for (const k of regs) {
    const all = byNumber.get(k.value) ?? [];
    const here = all.filter((x) => inCountry(x, k.country!));
    if (here.length === 1) {
      add(here[0]!, k);
      found.register += 1;
    } else if (here.length > 1) ambiguous += 1;
    else if (all.length) otherCountry += 1;
  }

  const companies: GleifCompany[] = [];
  const relatives = new Set<string>();
  for (const [lei, it] of [...listed].sort(([p], [r]) => p.localeCompare(r))) {
    const c = gleifCompany(it.rec, 'listed');
    if (!c) continue;
    const rel = o(it.rec.relationships);
    const parent = async (side: 'direct-parent' | 'ultimate-parent'): Promise<GleifParent | null> => {
      const links = o(o(rel[side]).links);
      try {
        if (links['relationship-record']) {
          const d = o((await get(`${GLEIF_API}/lei-records/${lei}/${side}-relationship`)).data);
          const r = o(o(d.attributes).relationship);
          const p = s(o(r.endNode).id);
          if (p) relatives.add(p);
          return { lei: p, exception: null, status: s(r.status), since: period(r, 'RELATIONSHIP_PERIOD'), reported: s(o(o(d.attributes).registration).status) };
        }
        if (links['reporting-exception']) {
          const d = o((await get(`${GLEIF_API}/lei-records/${lei}/${side}-reporting-exception`)).data);
          return { lei: null, exception: s(o(d.attributes).reason), status: null, since: null, reported: null };
        }
      } catch (e) {
        if (!is404(e)) throw e;
      }
      return null;
    };
    c.matchedBy = it.by;
    c.parent = { direct: await parent('direct-parent'), ultimate: await parent('ultimate-parent') };
    const kids = o(o(rel['direct-children']).links);
    if (kids['relationship-records']) {
      try {
        const d = await get(`${GLEIF_API}/lei-records/${lei}/direct-child-relationships?page%5Bsize%5D=${GLEIF_CHILDREN_MAX}`);
        c.children = a(d.data).map((x) => {
          const r = o(o(x.attributes).relationship);
          const child = s(o(r.startNode).id)!;
          relatives.add(child);
          return { lei: child, status: s(r.status), since: period(r, 'RELATIONSHIP_PERIOD'), reported: s(o(o(x.attributes).registration).status) };
        });
        const total = Number(o(o(d.meta).pagination).total ?? c.children.length);
        if (total > c.children.length) c.childrenTotal = total;
      } catch (e) {
        if (!is404(e)) throw e;
      }
    } else c.children = [];
    companies.push(c);
  }
  const more = [...relatives].filter((l) => !listed.has(l) && isValidLei(l)).sort();
  for (const x of await records('lei', more, BATCH.lei)) {
    const c = gleifCompany(x, 'relative');
    if (c) companies.push(c);
  }
  return { goldenCopy: golden, asked: { lei: leis.length, bic: bics.length, register: regs.length }, found, notJoined: { invalidLei, otherCountry, ambiguous }, requests, companies };
}

async function assembleGleif(ctx: AssembleContext): Promise<Assembled> {
  const keys = ctx.interest.companies ?? [];
  if (!keys.length) throw new Error('No company identifiers to look up: no held sanctions list states an LEI, a SWIFT/BIC code or a register number.');
  const doc = await readGleif(ctx, keys);
  checkGleifDoc(doc);
  const listed = doc.companies.filter((c) => c.role === 'listed').length;
  return {
    body: new TextEncoder().encode(JSON.stringify(doc)),
    contentType: 'application/json',
    url: `${GLEIF_API}/lei-records`,
    notes: `${listed} companies found from ${doc.asked.lei} LEIs, ${doc.asked.bic} SWIFT/BIC codes and ${doc.asked.register} register numbers the held lists state, and ${doc.companies.length - listed} of their parents and children; ${doc.requests} requests. ${doc.notJoined.otherCountry || doc.notJoined.ambiguous ? `Not joined: ${doc.notJoined.otherCountry} register numbers found only in other countries, ${doc.notJoined.ambiguous} held by more than one company in the same country. ` : ''}${doc.notJoined.invalidLei.length ? `${doc.notJoined.invalidLei.length} stated LEIs fail their check digits. ` : ''}Reduced to what Tesserae shows: no street lines, no sole proprietor's name.`,
  };
}

/** The checks a document must pass, from a fetch or a sample. */
export function checkGleifDoc(doc: GleifDoc): void {
  if (!Array.isArray(doc.companies)) throw new Error('no companies');
  for (const c of doc.companies) {
    if (!isValidLei(c.lei)) throw new Error(`invalid LEI ${c.lei}`);
    if (c.role !== 'listed' && c.role !== 'relative') throw new Error(`unknown role for ${c.lei}`);
    if (c.role === 'listed' && !c.matchedBy?.length) throw new Error(`${c.lei} is listed but nothing found it`);
  }
}

export const gleif = defineSource<GleifCompany>({
  manifest: {
    id: 'gleif',
    name: 'Legal entities (LEI register)',
    provider: 'Global Legal Entity Identifier Foundation (GLEIF)',
    homepage: 'https://www.gleif.org/en/lei-data/gleif-api',
    description:
      'The register of Legal Entity Identifiers: who a company is in its own country’s register, its legal name and status, the changes it reported, and the parent and children it reports. Read only for companies a held sanctions list names by an LEI, a SWIFT/BIC code or a register number.',
    domains: ['geo'],
    evidenceKind: 'financial',
    milestone: 'M8',
    status: 'live',
    hosts: [GLEIF_HOST],
    auth: { kind: 'none', env: [] },
    // GLEIF publishes three golden copies a day; companies and groups change slowly, and a full read is many requests.
    cadence: { updatesEverySeconds: 8 * 3_600, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 30 * 86_400 },
    licence: {
      name: 'CC0 1.0 (no rights reserved)',
      url: 'https://www.gleif.org/en/meta/lei-data-terms-of-use',
      attribution: 'Source: Global Legal Entity Identifier Foundation (GLEIF), LEI data under CC0.',
      redistribution: 'bundled',
      note: 'GLEIF’s LEI data is free to use and share under CC0. Tesserae keeps a company’s names, country, city and register entries, never street lines; for a sole proprietor, a person, it keeps no name.',
    },
    storageClass: 'reference',
    defaults: {
      order: 'By LEI.',
      pagination: 'Pages of up to 200 records; a filter takes a comma-separated list of values.',
    },
    traps: [
      'A parent is the company whose accounts consolidate this one, as the company reports it. That usually means control and often majority ownership, but GLEIF gives no share: it is not a statement that a company is owned 50% or more.',
      'A company may decline to name its parent, with a reason (natural persons own it, it is not consolidated, disclosure would harm it, or no reason is given). In the bundled sample (18 December 2026), of the 102 companies found by an LEI, 91 gave such a reason and 8 named a direct parent.',
      'An LEI must be renewed each year. Many listed companies stopped renewing: their record is marked LAPSED and stands as last checked, often years ago. On 18 December 2026, 80 of the 179 companies OFAC names by an LEI were LAPSED.',
      'OFAC states some LEIs with a character missing; the check digits catch them, and the company is then found by its register number if the list states one.',
      'A register number alone is not unique: the same digits are used by registers in other countries. A number is joined only to a company registered in the country the list gives for it, and only when there is exactly one.',
      'The BIC filter matches 11-character codes only: an 8-character code is looked up as its XXX form.',
      'GLEIF asks programs to keep to about 60 requests a minute. Tesserae waits a second between requests, so a full read for the whole lists takes about half an hour; it runs once a week.',
    ],
  },
  hostPolicies: { [GLEIF_HOST]: { minIntervalMs: 1_050, maxPerHour: 3_000 } },
  endpoints: [
    {
      name: 'companies',
      description: 'The companies the held sanctions lists name by an LEI, a SWIFT/BIC code or a register number, with the parents and children they report.',
      url: `${GLEIF_API}/lei-records`,
      format: 'json',
      sample: 'companies.json',
      runsForSeconds: 40 * 60,
      async assemble(ctx) {
        return assembleGleif(ctx);
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint !== 'companies') throw new Error(`gleif has no endpoint ${endpoint}`);
    const doc = JSON.parse(text(body)) as GleifDoc;
    checkGleifDoc(doc);
    return { records: doc.companies, rejected: [], dataTime: doc.goldenCopy, newest: doc.goldenCopy };
  },
});
