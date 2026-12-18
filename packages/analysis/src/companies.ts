/**
 * Companies: GLEIF's register joined to the sanctions lists held. A listing
 * reaches a company only through an identifier its list states: an LEI, a
 * SWIFT/BIC code, or a number in a company register of the country the list
 * gives (and then only where one company in that country has it). Names
 * never join. Two lists' entries that reach the same company are shown
 * together, as the same company, and never merged.
 *
 * A parent is the company whose accounts consolidate this one, as the
 * company reports it to GLEIF: usually control, often majority ownership,
 * never a stated share.
 */
import type { ApiBasis, ApiNode, ApiPivotEdge, ApiPivotGroup, ApiDossier } from '@tesserae/core';
import { entityId, isValidLei } from '@tesserae/core';
import type { CompanyId, CompanyKey, GleifChild, GleifCompany, GleifParent, SanctionRecord } from '@tesserae/sources';
import { bic11, listingId, SANCTION_LIST_NAME } from '@tesserae/sources';
import { basisOf, type EndpointState, type IntelReader } from './reader';
import { date as day, list, plural } from './text';

export interface CompanyJoin {
  rec: SanctionRecord;
  /** The identifier the list states that reached the company. */
  by: CompanyId;
}

/** A child's link to its parent; ultimate when the parent is the top of its group and not its direct parent. */
export type CompanyLink = GleifChild & { ultimate?: true };

export interface CompanyIndex {
  basis: ApiBasis | null;
  sample: boolean;
  byLei: Map<string, GleifCompany>;
  /** LEI to the listings that reach it. */
  listingsOf: Map<string, CompanyJoin[]>;
  /** Listing ID to the LEI it reaches, with how. */
  ofListing: Map<string, { lei: string; by: CompanyId }>;
  /** A parent's LEI to the listed companies that report it as their direct or ultimate parent, with the link as each reports it. */
  childrenOf: Map<string, CompanyLink[]>;
  /** A child's LEI to the listed company it reports as its direct parent, read from that company's children. */
  parentOf: Map<string, GleifParent>;
}

const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });
/** "Russia", from RU; a jurisdiction with a region (AE-DU) is named by its country. */
export function countryText(code: string | null): string | null {
  if (!code) return null;
  try {
    return COUNTRY.of(code.slice(0, 2).toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/** "in Russia", "in the United Kingdom": where a company is registered, in words. */
export function inCountry(code: string | null): string {
  const name = countryText(code);
  if (!name) return 'in a country not given';
  return /^(United |Netherlands|Philippines|Bahamas|Gambia|Czech Republic|Central African|Dominican Republic|Comoros|Maldives)|Islands$/.test(name) ? `in the ${name}` : `in ${name}`;
}

/** The key a stated identifier is matched under: an LEI or BIC alone, a register number with its country. */
export function companyKey(k: CompanyKey): string | null {
  if (k.type === 'lei') return isValidLei(k.value.toUpperCase()) ? `lei|${k.value.toUpperCase()}` : null;
  if (k.type === 'bic') {
    const b = bic11(k.value);
    return b ? `bic|${b}` : null;
  }
  return k.country ? `register|${k.value}|${k.country}` : null;
}

/** The company identifiers the held lists state, for GLEIF's source to look up. */
export function companyKeysWanted(records: Iterable<SanctionRecord>): CompanyKey[] {
  const out = new Map<string, CompanyKey>();
  for (const rec of records)
    for (const id of rec.companyIds) {
      const k = companyKey(id);
      if (k && !out.has(k)) out.set(k, { type: id.type, value: id.value, country: id.country });
    }
  return [...out.values()];
}

export function emptyCompanyIndex(): CompanyIndex {
  return { basis: null, sample: false, byLei: new Map(), listingsOf: new Map(), ofListing: new Map(), childrenOf: new Map(), parentOf: new Map() };
}

export function buildCompanyIndex(r: IntelReader, listings: Iterable<SanctionRecord>): CompanyIndex {
  const idx = emptyCompanyIndex();
  const src = r.source('gleif');
  const st = r.endpoint<GleifCompany>('gleif', 'companies') as EndpointState<GleifCompany> | null;
  if (!src || !st) return idx;
  idx.basis = basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale });
  idx.sample = st.mode === 'sample';
  const found = new Map<string, string>();
  for (const c of st.records) {
    idx.byLei.set(c.lei, c);
    for (const m of c.matchedBy ?? []) {
      const k = companyKey(m);
      if (k) found.set(k, c.lei);
    }
    if (c.role !== 'listed') continue;
    const p = c.parent?.direct;
    if (p?.lei) idx.childrenOf.set(p.lei, [...(idx.childrenOf.get(p.lei) ?? []), { lei: c.lei, status: p.status, since: p.since, reported: p.reported }]);
    const u = c.parent?.ultimate;
    if (u?.lei && u.lei !== p?.lei) idx.childrenOf.set(u.lei, [...(idx.childrenOf.get(u.lei) ?? []), { lei: c.lei, status: u.status, since: u.since, reported: u.reported, ultimate: true }]);
    for (const k of c.children ?? []) if (!idx.parentOf.has(k.lei)) idx.parentOf.set(k.lei, { lei: c.lei, exception: null, status: k.status, since: k.since, reported: k.reported });
  }
  // The most direct identifier first: an LEI, then a SWIFT/BIC code, then a register number.
  const rank = { lei: 0, bic: 1, register: 2 } as const;
  for (const rec of listings) {
    for (const id of [...rec.companyIds].sort((a, b) => rank[a.type] - rank[b.type])) {
      const k = companyKey(id);
      const lei = k ? found.get(k) : undefined;
      if (!lei) continue;
      const lid = listingId(rec.list, rec.listId);
      if (!idx.ofListing.has(lid)) idx.ofListing.set(lid, { lei, by: id });
      const joins = idx.listingsOf.get(lei) ?? [];
      if (!joins.some((j) => j.rec === rec)) joins.push({ rec, by: id });
      idx.listingsOf.set(lei, joins);
    }
  }
  return idx;
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

/** GLEIF's reasons for naming no parent, in plain words. */
export const PARENT_EXCEPTION: Record<string, string> = {
  NATURAL_PERSONS: 'it says people, not a company, control it',
  NON_CONSOLIDATING: 'it says the company that controls it does not prepare consolidated accounts',
  NO_KNOWN_PERSON: 'it says no person or company controls it',
  NON_PUBLIC: 'it says who controls it is not public',
  BINDING_LEGAL_COMMITMENTS: 'it says a legal commitment stops it naming its parent',
  LEGAL_OBSTACLES: 'it says the law stops it naming its parent',
  DISCLOSURE_DETRIMENTAL: 'it says naming its parent would harm it or its parent',
  DETRIMENT_NOT_EXCLUDED: 'it says naming its parent might harm it',
  CONSENT_NOT_OBTAINED: 'it says its parent did not consent to being named',
};

/** GLEIF's event types, in plain words. */
const EVENT: Record<string, string> = {
  CHANGE_LEGAL_NAME: 'changed its legal name',
  CHANGE_OTHER_NAMES: 'changed its other names',
  CHANGE_LEGAL_ADDRESS: 'moved its legal address',
  CHANGE_HQ_ADDRESS: 'moved its headquarters',
  CHANGE_LEGAL_FORM: 'changed its legal form',
  MERGERS_AND_ACQUISITIONS: 'a merger or acquisition',
  ABSORPTION: 'an absorption (one company taken into another)',
  ACQUISITION_BRANCH: 'took over a branch',
  BREAKUP: 'a break-up',
  SPIN_OFF: 'a spin-off',
  DEMERGER: 'a demerger',
  LIQUIDATION: 'liquidation',
  VOLUNTARY_ARBITRARY_DISSOLUTION: 'dissolved by its own decision',
  CHARITY_DISSOLUTION: 'a charity dissolved',
  BANKRUPTCY: 'bankruptcy',
  INSOLVENCY: 'insolvency',
  TRANSFORMATION_UMBRELLA_TO_STANDALONE: 'a fund made standalone',
  TRANSFORMATION_STANDALONE_TO_UMBRELLA: 'a fund put under an umbrella',
  TRANSFORMATION_SUBFUND_TO_STANDALONE: 'a sub-fund made standalone',
};
export const eventText = (t: string) => EVENT[t] ?? t.toLowerCase().replace(/_/g, ' ');

/** Completes "Its LEI …": "is kept up to date, next due 17 Nov 2027", "has not been renewed since it fell due on 7 Aug 2020, …". */
export function registrationText(c: GleifCompany): string {
  const r = c.registration;
  switch (r.status) {
    case 'ISSUED':
      return `is kept up to date${r.nextRenewal ? `, next due ${day(r.nextRenewal)}` : ''}`;
    case 'LAPSED':
      return `has not been renewed since it fell due${r.nextRenewal ? ` on ${day(r.nextRenewal)}` : ''}, so the record stands as last checked${r.lastUpdate ? ` on ${day(r.lastUpdate)}` : ''}`;
    case 'RETIRED':
      return 'is retired: the company has ceased to exist or merged';
    case 'MERGED':
      return 'was merged into another record';
    case 'ANNULLED':
      return 'was annulled: it was issued in error';
    case 'DUPLICATE':
      return 'is a duplicate of another record';
    case 'PENDING_TRANSFER':
    case 'PENDING_ARCHIVAL':
      return 'is being moved between issuers';
    default:
      return r.status ? `has the status ${r.status.toLowerCase().replace(/_/g, ' ')}` : 'is of unknown status';
  }
}

export function companyName(c: GleifCompany): string {
  return c.nameLatin ? `${c.nameLatin} (${c.name})` : c.name;
}

export function companyNode(lei: string, c: GleifCompany | undefined): ApiNode {
  return { id: entityId('company', lei), kind: 'company', kindLabel: 'Company (LEI)', label: c ? (c.nameLatin ?? c.name) : `LEI ${lei}`, officialId: `LEI ${lei}`, indicator: false };
}

const where = (c: GleifCompany) => [c.city, countryText(c.country)].filter(Boolean).join(', ') || null;

/** How a listing's identifier reached the company, in words. */
export function joinText(by: CompanyId): string {
  if (by.type === 'lei') return `The list states its LEI, ${by.value}.`;
  if (by.type === 'bic') return `The list states its SWIFT/BIC code ${by.value}, which GLEIF maps to this LEI.`;
  return `The list states ${by.label.toLowerCase()} ${by.value}${by.country ? ` ${inCountry(by.country)}` : ''}, which GLEIF records as its number in its home register; no other company there has it.`;
}

/* ------------------------------------------------------------------ */
/* Pivots                                                              */
/* ------------------------------------------------------------------ */

type Part = Pick<ApiDossier, 'verdict' | 'verdictLevel' | 'pivots'> & { notes?: string[] };
const CAP = 50;
const group = (key: string, title: string, note: string | null, edges: ApiPivotEdge[]): ApiPivotGroup => ({ key, title, note, strength: 'stated', edges: edges.slice(0, CAP), total: edges.length });

export const CONSOLIDATION_NOTE =
  'As each company reports it to GLEIF: a parent is the company whose accounts consolidate it. That usually means control and often majority ownership, but GLEIF states no share, so it does not show that a company is owned 50% or more.';

/** Where a company stands on the held lists: "on the OFAC SDN list", or "on no held list". */
function listedText(idx: CompanyIndex, lei: string): string {
  const lists = [...new Set((idx.listingsOf.get(lei) ?? []).map((j) => SANCTION_LIST_NAME[j.rec.list]))];
  return lists.length ? `On the ${list(lists)}.` : 'On no held list, by any identifier.';
}

function companyEdge(idx: CompanyIndex, lei: string, statement: string | null): ApiPivotEdge | null {
  if (!idx.basis) return null;
  const c = idx.byLei.get(lei);
  const listed = idx.listingsOf.has(lei);
  return {
    node: companyNode(lei, c),
    statement: [statement, listedText(idx, lei)].filter(Boolean).join(' '),
    refs: [{ name: 'GLEIF: the LEI record', url: `https://search.gleif.org/#/record/${lei}` }],
    basis: idx.basis,
    strength: 'stated',
    detail: listed ? 'listed' : c ? (where(c) ?? (c.status === 'INACTIVE' ? 'inactive' : '')) : 'not held',
  };
}

function parentEdge(idx: CompanyIndex, p: GleifParent | null, word: string): { edge: ApiPivotEdge | null; note: string | null } {
  if (!p) return { edge: null, note: null };
  if (!p.lei) return { edge: null, note: `It names no ${word} parent: ${p.exception ? (PARENT_EXCEPTION[p.exception] ?? p.exception.toLowerCase().replace(/_/g, ' ')) : 'it gives no reason'}.` };
  const bits = [`Its ${word} parent, as it reports it${p.since ? `, since ${day(p.since)}` : ''}.`];
  if (p.status === 'INACTIVE') bits.push('The relationship has ended.');
  if (p.reported === 'LAPSED') bits.push('The report has not been renewed, so it may be out of date.');
  return { edge: companyEdge(idx, p.lei, bits.join(' ')), note: null };
}

/** Draws a listing as an edge; the sanctions module supplies it. */
export type ListingEdge = (j: CompanyJoin) => ApiPivotEdge | null;

/** The groups a company adds to a dossier: its other listings, its parents, its children. */
export function companyGroups(idx: CompanyIndex, lei: string, self: SanctionRecord | null, listingEdgeOf: ListingEdge): ApiPivotGroup[] {
  const c = idx.byLei.get(lei);
  if (!c || !idx.basis) return [];
  const groups: ApiPivotGroup[] = [];
  const others = (idx.listingsOf.get(lei) ?? []).filter((j) => j.rec !== self);
  if (others.length) {
    groups.push(
      group(
        'company-listings',
        self ? 'The same company on other lists' : 'Sanctions listings that reach it',
        'Each list states an identifier that leads to this company: an LEI, a SWIFT/BIC code, or a register number in the same country. Names are never matched.',
        others.map(listingEdgeOf).filter((e): e is ApiPivotEdge => !!e),
      ),
    );
  }
  const direct = parentEdge(idx, c.parent?.direct ?? null, 'direct');
  const top = c.parent?.ultimate?.lei && c.parent.ultimate.lei === c.parent.direct?.lei ? { edge: null, note: null } : parentEdge(idx, c.parent?.ultimate ?? null, 'ultimate');
  const same = !!c.parent?.direct?.exception && c.parent.direct.exception === c.parent.ultimate?.exception;
  const parentNotes = same ? [direct.note!.replace('no direct parent', 'no parent, direct or ultimate')] : [direct.note, top.note].filter(Boolean);
  if (c.role === 'listed' && (direct.edge || top.edge || parentNotes.length)) {
    groups.push(group('company-parents', 'Its parent companies', [...parentNotes, CONSOLIDATION_NOTE].join(' '), [direct.edge, top.edge].filter((e): e is ApiPivotEdge => !!e)));
  }
  // A parent or child of a listed company: only its link to that company was read.
  const relative = c.role === 'relative';
  const up = relative ? parentEdge(idx, idx.parentOf.get(lei) ?? null, 'direct').edge : null;
  if (up) groups.push(group('company-parents', 'Its parent companies', `Only its link to a company the held lists reach was read; it may report an ultimate parent too. ${CONSOLIDATION_NOTE}`, [up]));
  const kids = (relative ? (idx.childrenOf.get(lei) ?? []) : (c.children ?? [])).map((k: CompanyLink) => ({ k, listed: idx.listingsOf.has(k.lei) }));
  if (kids.length) {
    const unlisted = kids.filter((k) => !k.listed).length;
    kids.sort((p, q) => Number(q.listed) - Number(p.listed) || Number(p.k.status === 'INACTIVE') - Number(q.k.status === 'INACTIVE'));
    groups.push(
      group(
        'company-children',
        'Companies it consolidates',
        relative
          ? `${plural(kids.length, 'company', 'companies')} the held lists reach ${kids.length === 1 ? 'reports it as its' : 'report it as their'} direct or ultimate parent. Only those were read: it may consolidate others. ${CONSOLIDATION_NOTE}`
          : `${kids.length === 1 ? '1 company reports it as its' : `${kids.length} companies report it as their`} direct parent${c.childrenTotal ? ` (${c.childrenTotal} in all; the first ${kids.length} were read)` : ''}; ${kids.length === 1 ? (unlisted ? 'it is on no held list by any identifier' : 'it is on a held list') : unlisted ? `${unlisted} of them on no held list by any identifier` : 'every one is on a held list'}. A list names a company by its own identifiers: one that consolidates into a listed company may still be outside the lists, or listed under an identifier Tesserae does not hold. ${CONSOLIDATION_NOTE}`,
        kids
          .map(({ k }) =>
            companyEdge(
              idx,
              k.lei,
              [`Reports it as its ${k.ultimate ? 'ultimate parent, the top of its group' : 'direct parent'}${k.since ? `${k.ultimate ? ',' : ''} since ${day(k.since)}` : ''}.`, k.status === 'INACTIVE' ? 'The relationship has ended.' : null, k.reported === 'LAPSED' ? 'The report has not been renewed.' : null].filter(Boolean).join(' '),
            ),
          )
          .filter((e): e is ApiPivotEdge => !!e),
      ),
    );
  }
  return groups;
}

/** Notes on a company's record: its status, the changes it reported, and anything after a listing's date. */
export function companyNotes(idx: CompanyIndex, lei: string, listedOn: string | null): string[] {
  const c = idx.byLei.get(lei);
  if (!c) return [];
  const notes: string[] = [];
  const reg = [c.registeredAs ? `number ${c.registeredAs} in its home register` : null, c.legalForm ? `legal form ${c.legalForm} (ISO 20275)` : null].filter(Boolean);
  notes.push(
    `GLEIF’s record: ${companyName(c)}, ${where(c) ?? 'country not given'}${reg.length ? `, ${list(reg as string[])}` : ''}. Its LEI ${registrationText(c)}.` +
      (c.status === 'INACTIVE' ? ` The company is recorded as no longer active${c.expired?.date ? ` since ${day(c.expired.date)}` : ''}${c.expired?.reason ? ` (${c.expired.reason.toLowerCase().replace(/_/g, ' ')})` : ''}.` : '') +
      (c.successor?.lei || c.successor?.name ? ` Its successor: ${c.successor.name ?? ''}${c.successor.lei ? ` (LEI ${c.successor.lei})` : ''}.` : ''),
  );
  const events = c.events.filter((e) => e.status !== 'CANCELLED' && e.status !== 'WITHDRAWN');
  if (events.length) {
    const after = listedOn ? events.filter((e) => e.effective && e.effective.slice(0, 10) > listedOn.slice(0, 10)) : [];
    notes.push(`Changes it reported to GLEIF: ${events.slice(0, 6).map((e) => `${eventText(e.type)}${e.effective ? `, ${day(e.effective)}` : ''}`).join('; ')}${events.length > 6 ? `; and ${events.length - 6} more` : ''}.`);
    if (after.length) notes.push(`${plural(after.length, 'change')} took effect after the listing date (${day(listedOn!)}): ${after.map((e) => `${eventText(e.type)}, ${day(e.effective!)}`).join('; ')}.`);
  }
  if (idx.sample) notes.push('GLEIF’s records here are a stored sample: the companies the bundled lists name by an identifier, as GLEIF had them when it was captured.');
  return notes;
}

/** The dossier for company:<LEI>. */
export function companyDossier(idx: CompanyIndex, lei: string, listingEdgeOf: ListingEdge): Part {
  const c = idx.byLei.get(lei);
  if (!c) {
    return {
      verdict: idx.basis ? 'GLEIF’s register as held has no company with this LEI. Tesserae reads GLEIF only for companies a held sanctions list names, and their parents and children.' : 'GLEIF’s register is not held.',
      verdictLevel: 'unlisted',
      pivots: [],
      notes: isValidLei(lei) ? [] : ['This is not a valid LEI: its check digits do not hold.'],
    };
  }
  const joins = idx.listingsOf.get(lei) ?? [];
  const lists = [...new Set(joins.map((j) => SANCTION_LIST_NAME[j.rec.list]))];
  const dated = joins.map((j) => j.rec.designated).filter((d): d is string => !!d).sort()[0] ?? null;
  return {
    verdict:
      `${c.nameLatin ?? c.name}: a company registered ${inCountry(c.jurisdiction ?? c.country)}${c.status === 'INACTIVE' ? ', no longer active' : ''}. ` +
      (lists.length ? `On the ${list(lists)}, joined by ${joins.length === 1 ? 'an identifier the list states' : 'identifiers the lists state'}.` : 'On no held list by any identifier.'),
    verdictLevel: lists.length ? 'listed' : 'unlisted',
    pivots: [...(joins.length ? [group('company-listings', 'Sanctions listings that reach it', 'Each list states an identifier that leads to this company: an LEI, a SWIFT/BIC code, or a register number in the same country. Names are never matched.', joins.map(listingEdgeOf).filter((e): e is ApiPivotEdge => !!e))] : []), ...companyGroups(idx, lei, null, listingEdgeOf).filter((g) => g.key !== 'company-listings')],
    notes: companyNotes(idx, lei, dated),
  };
}

