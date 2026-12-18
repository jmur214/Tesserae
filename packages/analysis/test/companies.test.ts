/**
 * Joining listings to GLEIF's companies, on made-up listings and a made-up
 * register (every LEI below is invented, with valid check digits). The
 * real-data checks are in apps/server/test/companies.test.ts; the bundled
 * samples hold no company that two lists both reach, so that case is here.
 */
import { describe, expect, it } from 'vitest';
import type { CompanyId, GleifCompany, SanctionList, SanctionRecord } from '@tesserae/sources';
import { buildCompanyIndex, companyGroups, companyKey, companyKeysWanted, inCountry, type IntelReader } from '../src';

/** An LEI with valid check digits (ISO 7064 mod 97-10) from an 18-character stem. */
function lei(stem: string): string {
  const n = BigInt([...`${stem}00`].map((ch) => (/\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55))).join(''));
  return `${stem}${String(98n - (n % 97n)).padStart(2, '0')}`;
}
const A = lei('TESTA0000000000001');
const B = lei('TESTB0000000000002');
const P = lei('TESTP0000000000003');

function company(code: string, over: Partial<GleifCompany>): GleifCompany {
  return {
    lei: code,
    role: 'listed',
    name: 'Test Company',
    nameLanguage: 'en',
    nameLatin: null,
    otherNames: [],
    jurisdiction: 'RU',
    country: 'RU',
    city: 'Moscow',
    hqCountry: 'RU',
    category: 'GENERAL',
    legalForm: null,
    status: 'ACTIVE',
    created: null,
    expired: null,
    successor: null,
    registration: { status: 'ISSUED', initial: null, lastUpdate: null, nextRenewal: '2027-06-01T00:00:00Z', corroboration: null, managingLou: null },
    registeredAs: '1027700000001',
    registeredAt: null,
    bic: [],
    events: [],
    ...over,
  } as GleifCompany;
}

function listing(list: SanctionList, listId: string, name: string, companyIds: CompanyId[]): SanctionRecord {
  return { list, listId, subject: 'entity', name, aliases: [], programmes: [], designated: '2024-02-23', updated: null, countries: [], countryCodes: [], places: [], unRef: null, imo: [], companyImo: [], companyIds, links: [], wallets: [], websites: [], measures: null, origin: null, legalAct: null, reason: null } as SanctionRecord;
}

function reader(companies: GleifCompany[]): IntelReader {
  const info = { id: 'gleif', name: 'Legal entities (LEI register)', provider: 'GLEIF', domains: ['geo'], evidenceKind: 'financial', licence: 'CC0', mode: 'sample', dataTime: '2026-12-18T08:00:00Z', obtainedAt: '2026-12-18T20:00:00Z', stale: false };
  return {
    source: (id: string) => (id === 'gleif' ? info : null),
    endpoint: (id: string, ep: string) => (id === 'gleif' && ep === 'companies' ? { records: companies, mode: 'sample', dataTime: info.dataTime, obtainedAt: info.obtainedAt, stale: false } : null),
  } as unknown as IntelReader;
}

const reg = (value: string, country: string | null): CompanyId => ({ type: 'register', value, country, label: 'Registration number' });

describe('companies joined to listings', () => {
  const registered = company(A, { matchedBy: [{ type: 'register', value: '1027700000001', country: 'RU' }], parent: { direct: { lei: P, exception: null, status: 'ACTIVE', since: '2019-01-01T00:00:00Z', reported: 'ISSUED' }, ultimate: { lei: P, exception: null, status: 'ACTIVE', since: '2019-01-01T00:00:00Z', reported: 'ISSUED' } }, children: [] });
  const byLei = company(B, { name: 'Other Company', registeredAs: '7700000002', matchedBy: [{ type: 'lei', value: B, country: null }], parent: { direct: null, ultimate: null }, children: [] });
  const parent = company(P, { role: 'relative', name: 'Parent Holding' });
  const ofac = listing('ofac', '1', 'TEST COMPANY JSC', [reg('1027700000001', 'RU')]);
  const uk = listing('uk', 'RUS1', 'Test Company', [reg('1027700000001', 'RU')]);
  // The same number from another country, and the second company's name with no identifier: neither joins.
  const elsewhere = listing('eu', 'EU.1', 'TEST COMPANY JSC', [reg('1027700000001', 'KZ')]);
  const sameName = listing('eu', 'EU.2', 'Other Company', []);
  const idx = buildCompanyIndex(reader([registered, byLei, parent]), [ofac, uk, elsewhere, sameName]);

  it('joins two lists’ entries to one company by a register number in the same country, and never by name', () => {
    expect(idx.listingsOf.get(A)!.map((j) => `${j.rec.list}:${j.rec.listId}`)).toEqual(['ofac:1', 'uk:RUS1']);
    expect(idx.ofListing.has('listing:eu:EU.1')).toBe(false);
    expect(idx.listingsOf.has(B)).toBe(false);

    const groups = companyGroups(idx, A, ofac, (j) => ({ node: { id: `listing:${j.rec.list}:${j.rec.listId}`, kind: 'listing', kindLabel: 'Listing', label: j.rec.name, officialId: j.rec.listId, indicator: false }, statement: null, refs: [], basis: idx.basis!, strength: 'stated' }));
    expect(groups.map((g) => [g.key, g.edges.map((e) => e.node.id)])).toEqual([
      ['company-listings', ['listing:uk:RUS1']],
      ['company-parents', [`company:${P}`]],
    ]);
    expect(groups[0]!.title).toBe('The same company on other lists');
    // The ultimate parent is the direct one: shown once.
    expect(groups[1]!.edges[0]!.statement).toBe('Its direct parent, as it reports it, since 1 Jan 2019. On no held list, by any identifier.');
  });

  it('a parent that no list reaches still leads back to the listed company that reports it', () => {
    const g = companyGroups(idx, P, null, () => null);
    expect(g.map((x) => [x.key, x.edges.map((e) => [e.node.id, e.statement])])).toEqual([['company-children', [[`company:${A}`, 'Reports it as its direct parent since 1 Jan 2019. On the OFAC SDN list and UK Sanctions List.']]]]);
  });

  it('asks GLEIF for each identifier once, an 8-character BIC in its 11-character form', () => {
    const recs = [ofac, uk, listing('ofac', '2', 'BANK', [{ type: 'bic', value: 'ABCDRUMM', country: null, label: 'SWIFT/BIC' }, { type: 'lei', value: A.toLowerCase(), country: null, label: 'LEI' }, { type: 'lei', value: `${A.slice(0, 18)}00`, country: null, label: 'LEI' }])];
    expect(companyKeysWanted(recs)).toEqual([
      { type: 'register', value: '1027700000001', country: 'RU' },
      { type: 'bic', value: 'ABCDRUMM', country: null },
      { type: 'lei', value: A.toLowerCase(), country: null },
    ]);
    expect(companyKey({ type: 'bic', value: 'ABCDRUMM', country: null })).toBe('bic|ABCDRUMMXXX');
    expect(companyKey(reg('1027700000001', null))).toBeNull();
  });

  it('puts “the” before the countries that take it', () => {
    expect([inCountry('GB'), inCountry('RU'), inCountry('AE'), inCountry('KY'), inCountry('NL'), inCountry(null)]).toEqual(['in the United Kingdom', 'in Russia', 'in the United Arab Emirates', 'in the Cayman Islands', 'in the Netherlands', 'in a country not given']);
  });
});
