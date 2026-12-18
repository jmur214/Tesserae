/**
 * Sanctions: the primary lists Tesserae holds, indexed by what joins them.
 * A listing is identified by its list's own ID. Two lists' entries are shown
 * together only where both state the same official identifier (an IMO
 * ship number, a UN reference); names never join anything, because unrelated
 * people and companies share names and transliterations vary.
 */
import type { ApiBasis, ApiNode, ApiPivotEdge, ApiPivotGroup, ApiDossier, ApiThreatRef } from '@tesserae/core';
import { defang, entityId, isValidImo, isValidLei } from '@tesserae/core';
import type { CompanyKey, GleifCompany, SanctionList, SanctionRecord, SanctionSubject } from '@tesserae/sources';
import { canonicalUnRef, listingId, SANCTION_LIST_NAME, vesselId, walletId } from '@tesserae/sources';
import { buildCompanyIndex, companyDossier, companyKeysWanted, emptyCompanyIndex, companyGroups, companyNode, companyNotes, joinText, type CompanyIndex, type CompanyJoin } from './companies';
import { basisOf, type EndpointState, type IntelReader } from './reader';
import { date as day, list } from './text';

/**
 * bundled: whether a stored sample of the list ships with Tesserae or stays on this machine.
 * subset: whether a bundled sample holds only part of the list (with no individuals); the EU's list of ships is bundled whole.
 */
export const SANCTION_SOURCES: { list: SanctionList; sourceId: string; endpoint: string; homepage: string; bundled: boolean; subset: boolean }[] = [
  { list: 'ofac', sourceId: 'ofac-sdn', endpoint: 'sdn', homepage: 'https://sanctionslist.ofac.treas.gov/', bundled: true, subset: true },
  { list: 'uk', sourceId: 'uk-sanctions', endpoint: 'list', homepage: 'https://www.gov.uk/government/publications/the-uk-sanctions-list', bundled: true, subset: true },
  { list: 'eu', sourceId: 'eu-sanctions', endpoint: 'list', homepage: 'https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions', bundled: true, subset: true },
  // The UN's terms allow personal, non-commercial use only: it is fetched for a local copy and never bundled.
  { list: 'un', sourceId: 'un-sanctions', endpoint: 'list', homepage: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list', bundled: false, subset: false },
  { list: 'eu-ships', sourceId: 'eu-ships', endpoint: 'list', homepage: 'https://eur-lex.europa.eu/eli/reg/2014/833/oj', bundled: true, subset: false },
];

export const LISTING_LABEL = 'Sanctions listing';
export const SUBJECT_LABEL: Record<SanctionSubject, string> = { individual: 'Person', entity: 'Entity', vessel: 'Ship', aircraft: 'Aircraft' };

export interface SanctionsIndex {
  /** Per list: its basis, and how many entries of each kind it holds. subset: a bundled sample, which holds part of the list and no individuals. */
  lists: { list: SanctionList; sourceId: string; name: string; basis: ApiBasis; total: number; bySubject: Partial<Record<SanctionSubject, number>>; sample: boolean; subset: boolean }[];
  byId: Map<string, SanctionRecord>;
  byImo: Map<string, SanctionRecord[]>;
  byWallet: Map<string, SanctionRecord[]>;
  byWebsite: Map<string, SanctionRecord[]>;
  byUnRef: Map<string, SanctionRecord[]>;
  /** Entities, ships and aircraft by list and name in capitals, to follow a list's own links ("Linked To") within that list. */
  byListName: Map<string, SanctionRecord[]>;
  /** GLEIF's companies, joined to the listings by the identifiers they state. */
  companies: CompanyIndex;
  basis(list: SanctionList): ApiBasis | null;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
};

/** A wallet's key: hex addresses compare in lower case, others as written. */
const walletKey = (a: string) => (/^0x[0-9a-f]{40}$/i.test(a) ? a.toLowerCase() : a);

export function buildSanctionsIndex(r: IntelReader): SanctionsIndex {
  const idx: SanctionsIndex = {
    lists: [],
    byId: new Map(),
    byImo: new Map(),
    byWallet: new Map(),
    byWebsite: new Map(),
    byUnRef: new Map(),
    byListName: new Map(),
    companies: emptyCompanyIndex(),
    basis: () => null,
  };
  const bases = new Map<SanctionList, ApiBasis>();
  for (const s of SANCTION_SOURCES) {
    const src = r.source(s.sourceId);
    const st = r.endpoint<SanctionRecord>(s.sourceId, s.endpoint) as EndpointState<SanctionRecord> | null;
    if (!src || !st) continue;
    const basis = basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale });
    bases.set(s.list, basis);
    const bySubject: Partial<Record<SanctionSubject, number>> = {};
    for (const rec of st.records) {
      bySubject[rec.subject] = (bySubject[rec.subject] ?? 0) + 1;
      idx.byId.set(listingId(rec.list, rec.listId), rec);
      for (const n of rec.imo) if (isValidImo(n)) push(idx.byImo, n, rec);
      for (const w of rec.wallets) push(idx.byWallet, walletKey(w.address), rec);
      for (const h of rec.websites) push(idx.byWebsite, h, rec);
      if (rec.unRef) push(idx.byUnRef, rec.unRef, rec);
      if (rec.subject !== 'individual') push(idx.byListName, `${rec.list}|${rec.name.toUpperCase()}`, rec);
    }
    const sample = st.mode === 'sample';
    idx.lists.push({ list: s.list, sourceId: s.sourceId, name: SANCTION_LIST_NAME[s.list], basis, total: st.records.length, bySubject, sample, subset: sample && s.subset });
  }
  idx.basis = (l) => bases.get(l) ?? null;
  idx.companies = buildCompanyIndex(r, idx.byId.values());
  return idx;
}

/* ------------------------------------------------------------------ */
/* Nodes and words                                                     */
/* ------------------------------------------------------------------ */

export function listingNode(rec: SanctionRecord): ApiNode {
  return {
    id: listingId(rec.list, rec.listId),
    kind: 'listing',
    kindLabel: `${SUBJECT_LABEL[rec.subject]} on the ${SANCTION_LIST_NAME[rec.list]}`,
    label: rec.name,
    officialId: rec.listId,
    indicator: false,
  };
}

export function vesselNode(imo: string, name?: string | null): ApiNode {
  return { id: vesselId(imo), kind: 'vessel', kindLabel: 'Ship', label: name ?? `IMO ${imo}`, officialId: `IMO ${imo}`, indicator: false };
}

export function walletNode(address: string, currency?: string): ApiNode {
  return { id: walletId(address), kind: 'wallet', kindLabel: currency ? `Digital-currency address (${currency})` : 'Digital-currency address', label: address, officialId: null, indicator: false };
}

function listRef(rec: SanctionRecord): ApiThreatRef {
  // The EU's list of ships is read from the consolidated text, which is not the Official Journal, and the acts since.
  if (rec.legalAct?.url) return { name: `${rec.list === 'eu-ships' ? 'EUR-Lex' : 'Official Journal'}: ${rec.legalAct.title}`, url: rec.legalAct.url };
  const s = SANCTION_SOURCES.find((x) => x.list === rec.list)!;
  return { name: `${SANCTION_LIST_NAME[rec.list]}: the official list`, url: s.homepage };
}

/** "listed 12 Nov 2026", or why there is no date. */
export function listedWhen(rec: SanctionRecord): string {
  if (rec.designated) return `listed ${day(rec.designated)}`;
  return rec.list === 'ofac' ? 'OFAC gives no listing date' : 'no listing date given';
}

/** A ship's name for display: a list that names a ship by its number gives the name as an alias. */
export function shipName(rec: SanctionRecord): string {
  return /^IMO\s*\d{7}$/i.test(rec.name.trim()) ? (rec.aliases[0] ?? rec.name) : rec.name;
}

type Part = Pick<ApiDossier, 'verdict' | 'verdictLevel' | 'pivots'> & { notes?: string[] };

const CAP = 50;
const group = (key: string, title: string, strength: ApiPivotGroup['strength'], note: string | null, edges: ApiPivotEdge[]): ApiPivotGroup => ({
  key,
  title,
  note,
  strength,
  edges: edges.slice(0, CAP),
  total: edges.length,
});

function listingEdge(idx: SanctionsIndex, rec: SanctionRecord, statement: string | null = null): ApiPivotEdge | null {
  const basis = idx.basis(rec.list);
  if (!basis) return null;
  return { node: listingNode(rec), statement, refs: [listRef(rec)], basis, strength: 'stated', detail: listedWhen(rec) };
}

const NO_NAME_MATCH =
  'Lists are joined only where both state the same IMO number or UN reference, or identifiers that lead to the same company in GLEIF’s register. Names never join entries: unrelated people and companies share names, and spellings differ between lists.';

/** Why a listing that states company identifiers reached no company. */
function companyIdsNote(idx: SanctionsIndex, rec: SanctionRecord): string {
  const ids = rec.companyIds.map((i) => `${i.label} ${i.value}${i.country ? ` (${i.country})` : ''}`);
  const bad = rec.companyIds.filter((i) => i.type === 'lei' && !isValidLei(i.value));
  const head = `The list states ${list(ids.slice(0, 4))}${ids.length > 4 ? ` and ${ids.length - 4} more` : ''}.`;
  if (!idx.companies.basis) return `${head} GLEIF’s register is not held, so they lead nowhere yet.`;
  return `${head} None leads to a company in GLEIF’s register as held${bad.length ? `: ${bad.map((b) => b.value).join(', ')} fails the LEI check digits` : ''}. A company without an LEI is not in it, and a register number is joined only where the list gives its country.`;
}

function companyEdgeFor(idx: SanctionsIndex, lei: string, statement: string): ApiPivotEdge | null {
  const basis = idx.companies.basis;
  if (!basis) return null;
  const c = idx.companies.byLei.get(lei);
  return { node: companyNode(lei, c), statement, refs: [{ name: 'GLEIF: the LEI record', url: `https://search.gleif.org/#/record/${lei}` }], basis, strength: 'stated' };
}

/**
 * The entries a listing links to on its own list (OFAC's "Linked To"),
 * followed only where exactly one entry of the list has that name, with
 * the company GLEIF's register holds for each, if any.
 */
export function linkedEntries(idx: SanctionsIndex, rec: SanctionRecord): { rec: SanctionRecord; company: GleifCompany | null }[] {
  const out: { rec: SanctionRecord; company: GleifCompany | null }[] = [];
  for (const name of rec.links) {
    const hits = idx.byListName.get(`${rec.list}|${name.toUpperCase()}`) ?? [];
    if (hits.length !== 1 || hits[0] === rec) continue;
    const lei = idx.companies.ofListing.get(listingId(hits[0]!.list, hits[0]!.listId))?.lei;
    out.push({ rec: hits[0]!, company: lei ? (idx.companies.byLei.get(lei) ?? null) : null });
  }
  return out;
}

/** The company identifiers the held lists state, for GLEIF's source. */
export function companiesWanted(r: IntelReader): CompanyKey[] {
  return companyKeysWanted(buildSanctionsIndex(r).byId.values());
}

/** The dossier for company:<LEI>, with the listings that reach it. */
export function companyDossierFor(idx: SanctionsIndex, lei: string): Part {
  return companyDossier(idx.companies, lei, (j: CompanyJoin) => listingEdge(idx, j.rec, joinText(j.by)));
}

const UN_NOT_HELD =
  'The UN list itself is not held here. Its terms allow personal, non-commercial use only, so Tesserae fetches it only into a copy on your machine and never bundles it.';

const SAMPLE_NOTE =
  'The bundled samples keep entities, ships and aircraft only, and a part of each list: an entry missing here may be on the full list.';

/* ------------------------------------------------------------------ */
/* Dossiers                                                            */
/* ------------------------------------------------------------------ */

export function listingDossier(idx: SanctionsIndex, id: string): Part {
  const rec = idx.byId.get(id);
  if (!rec) {
    const un = id.startsWith('listing:un:');
    const unHeld = !!idx.basis('un');
    return {
      verdict: !un
        ? 'No stored sanctions list holds this entry.'
        : unHeld
          ? 'The UN list held does not have this reference. It may have been removed from the list, or never existed; the lists below that cite it are what is held.'
          : `${UN_NOT_HELD} The lists below that implement this UN entry are what it holds.`,
      verdictLevel: 'unlisted',
      pivots: un ? unPivots(idx, id.slice('listing:un:'.length), null) : [],
      notes: idx.lists.some((l) => l.subset) ? [SAMPLE_NOTE] : [],
    };
  }
  const basis = idx.basis(rec.list)!;
  const pivots: ApiPivotGroup[] = [];
  // The same ship named by other lists.
  for (const n of rec.imo.filter(isValidImo)) {
    const others = (idx.byImo.get(n) ?? []).filter((o) => o !== rec);
    pivots.push(
      group(
        `imo-${n}`,
        `IMO ${n}`,
        'stated',
        others.length ? `Every stored list that names IMO ${n}. The number identifies the ship; the names lists give it can differ.` : `No other stored list names IMO ${n}.`,
        [
          { node: vesselNode(n, rec.subject === 'vessel' ? shipName(rec) : null), statement: null, refs: [], basis, strength: 'stated' as const },
          ...others.map((o) => listingEdge(idx, o)).filter((e): e is ApiPivotEdge => !!e),
        ],
      ),
    );
  }
  if (rec.unRef) pivots.push(...unPivots(idx, rec.unRef, rec));
  if (rec.list === 'un') pivots.push(...unPivots(idx, rec.listId, rec));
  if (rec.wallets.length) {
    pivots.push(
      group(
        'wallets',
        'Digital-currency addresses it names',
        'stated',
        'OFAC lists these addresses as belonging to the entry. Tesserae holds no ledger, so it cannot say what passed through them.',
        rec.wallets.map((w) => ({ node: walletNode(w.address, w.currency), statement: null, refs: [], basis, strength: 'stated' as const, detail: w.currency })),
      ),
    );
  }
  if (rec.websites.length) {
    pivots.push(
      group(
        'websites',
        'Websites it names',
        'stated',
        'As the list gives them. Tesserae never contacts them, and a site may have changed hands since.',
        rec.websites.map((h) => ({ node: { id: entityId('domain', h), kind: 'domain', kindLabel: 'Domain', label: defang(h), officialId: null, indicator: true }, statement: null, refs: [], basis, strength: 'stated' as const })),
      ),
    );
  }
  const company = idx.companies.ofListing.get(listingId(rec.list, rec.listId)) ?? null;
  if (company) {
    const edge = companyEdgeFor(idx, company.lei, joinText(company.by));
    if (edge) pivots.push(group('company', 'The company, in GLEIF’s register', 'stated', 'GLEIF’s register of Legal Entity Identifiers: the company as its home register records it, reached by an identifier the list states, never by name.', [edge]));
    pivots.push(...companyGroups(idx.companies, company.lei, rec, (j) => listingEdge(idx, j.rec, joinText(j.by))));
  }
  const subject = SUBJECT_LABEL[rec.subject].toLowerCase();
  const programmes = rec.programmes.length ? ` under ${list(rec.programmes.slice(0, 3))}${rec.programmes.length > 3 ? ` and ${rec.programmes.length - 3} more` : ''}` : '';
  // The UN listing an entry implements is counted apart: it is not another list naming the same thing.
  const unId = rec.unRef ? listingId('un', rec.unRef) : null;
  const unHeld = !!unId && idx.byId.has(unId);
  const shared = pivots
    .filter((g) => g.key.startsWith('imo-') || g.key === 'un')
    .reduce((a, g) => a + g.edges.filter((e) => e.node.kind === 'listing' && e.node.id !== unId).length, 0);
  const notes: string[] = [];
  // The list's own statement of reasons or remark is shown in full beside the dossier, under what the source says.
  if (rec.measures) notes.push(`Measures: ${rec.measures}`);
  if (rec.legalAct) notes.push(`Legal act: ${rec.legalAct.title}${rec.legalAct.date ? `, published ${day(rec.legalAct.date)}` : ''}. Only the Official Journal is authentic.`);
  if (rec.companyImo.length) notes.push(`The list gives IMO ${list(rec.companyImo)} for this company. IMO numbers shipowners and managers as well as ships, so a company’s number is never joined to a ship.`);
  if (rec.aliases.length) notes.push(`Other names the list gives: ${rec.aliases.slice(0, 12).join('; ')}${rec.aliases.length > 12 ? `; and ${rec.aliases.length - 12} more` : ''}.`);
  if (rec.subject === 'individual') notes.push('Tesserae does not store dates of birth, document numbers or addresses for people. The official list has them.');
  if (company) notes.push(...companyNotes(idx.companies, company.lei, rec.designated));
  else if (rec.companyIds.length) notes.push(companyIdsNote(idx, rec));
  notes.push(NO_NAME_MATCH);
  if (idx.lists.find((l) => l.list === rec.list)?.subset) notes.push(SAMPLE_NOTE);
  return {
    verdict:
      `${rec.name}: ${subject === 'entity' ? 'an entity' : subject === 'aircraft' ? 'an aircraft' : `a ${subject}`} on the ${SANCTION_LIST_NAME[rec.list]}${programmes}, ${listedWhen(rec)}.` +
      (unHeld ? ' It implements a UN listing, which is held.' : '') +
      (shared ? ` ${shared === 1 ? 'One other stored list names' : `${shared} entries on other stored lists name`} the same ${rec.imo.length ? 'ship' : 'UN listing'}.` : ''),
    verdictLevel: 'listed',
    pivots,
    notes,
  };
}

function unPivots(idx: SanctionsIndex, ref: string, self: SanctionRecord | null): ApiPivotGroup[] {
  const canon = canonicalUnRef(ref)!;
  const un = idx.byId.get(listingId('un', canon));
  const implementing = (idx.byUnRef.get(canon) ?? []).filter((o) => o !== self);
  const edges = [
    ...(un && un !== self ? [listingEdge(idx, un, 'The UN listing itself.')] : []),
    ...implementing.map((o) => listingEdge(idx, o, `States UN reference ${o.unRef}.`)),
  ].filter((e): e is ApiPivotEdge => !!e);
  const note =
    self?.list === 'un'
      ? implementing.length
        ? 'Each list states that its entry implements this UN listing.'
        : 'No other stored list states this reference. A list may implement a UN listing without citing it, or not yet.'
      : [
          implementing.length ? 'Each list states that its entry implements this UN listing.' : 'No other stored list states this UN reference.',
          !idx.basis('un') ? UN_NOT_HELD : un ? null : 'The UN list held does not have it: it may have been removed from the list since.',
        ]
          .filter(Boolean)
          .join(' ');
  return [group('un', `UN reference ${canon}`, 'stated', note, edges)];
}

/** `heard`: where the ship data held heard it, in sentences. */
export function vesselDossier(idx: SanctionsIndex, value: string, heard: string[] = []): Part | null {
  const m = /^imo:(\d{7})$/.exec(value);
  if (!m) return null;
  const n = m[1]!;
  const recs = idx.byImo.get(n) ?? [];
  if (!recs.length) {
    return {
      verdict: `No stored sanctions list names IMO ${n}.`,
      verdictLevel: 'unlisted',
      pivots: [],
      notes: [`Being absent from the lists held is not clearance: Tesserae holds ${idx.lists.length === 1 ? 'one list' : `${idx.lists.length} lists`}, not every authority’s.`, ...(idx.lists.some((l) => l.subset) ? [SAMPLE_NOTE] : []), ...heard],
    };
  }
  const names = [...new Set(recs.map(shipName))];
  const lists = [...new Set(recs.map((r) => SANCTION_LIST_NAME[r.list]))];
  return {
    verdict: `IMO ${n}${names.length ? ` (${list(names.slice(0, 3))})` : ''}: named on ${list(lists)}.`,
    verdictLevel: 'listed',
    pivots: [
      group(
        'listings',
        'Sanctions listings that name it',
        'stated',
        'Each list states this IMO number. Names and flags can differ between lists and change over time; the number does not.',
        recs.map((r) => listingEdge(idx, r, r.countries.length ? `Flag or country given: ${list(r.countries)}.` : null)).filter((e): e is ApiPivotEdge => !!e),
      ),
    ],
    notes: [
      ...(names.length > 1 ? [`The lists name it ${list(names.map((x) => `“${x}”`))}. Ships are renamed and reflagged, which is why the number is what joins them.`] : []),
      ...(heard.length ? heard : ['Tesserae holds no ship positions, so it cannot say where the ship is.']),
    ],
  };
}

export function walletDossier(idx: SanctionsIndex, address: string): Part {
  const recs = idx.byWallet.get(walletKey(address)) ?? [];
  if (!recs.length) {
    return {
      verdict: 'No stored sanctions list names this address.',
      verdictLevel: 'unlisted',
      pivots: [],
      notes: ['Tesserae holds no ledger, so it cannot say whether funds moved to or from a listed address.', ...(idx.lists.some((l) => l.subset) ? [SAMPLE_NOTE] : [])],
    };
  }
  const currencies = [...new Set(recs.flatMap((r) => r.wallets.filter((w) => walletKey(w.address) === walletKey(address)).map((w) => w.currency)))];
  return {
    verdict: `${SANCTION_LIST_NAME[recs[0]!.list]} names this ${currencies.join('/')} address on the entry for ${list(recs.map((r) => r.name))}.`,
    verdictLevel: 'listed',
    pivots: [group('listings', 'Listings that name it', 'stated', null, recs.map((r) => listingEdge(idx, r)).filter((e): e is ApiPivotEdge => !!e))],
    notes: [
      'OFAC gives the currency as a code (XBT is bitcoin, TRX Tron, ETH Ether). The same address form can be valid on more than one chain.',
      'Tesserae holds no ledger, so it cannot say what passed through the address.',
    ],
  };
}

/** Listings that name a website, for a domain's dossier. */
export function websiteGroup(idx: SanctionsIndex, domain: string): ApiPivotGroup | null {
  const recs = idx.byWebsite.get(domain.toLowerCase().replace(/^www\./, '')) ?? [];
  if (!recs.length) return null;
  return group(
    'sanctions',
    'Sanctions listings that name it as a website',
    'stated',
    'The list names the site as the entry’s. That is a statement about who ran it when listed, not about the server today.',
    recs.map((r) => listingEdge(idx, r)).filter((e): e is ApiPivotEdge => !!e),
  );
}
