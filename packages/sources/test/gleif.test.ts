/**
 * GLEIF's register, and the company identifiers the lists state. The
 * fixtures in fixtures/gleif are GLEIF's own answers for VTB Bank, read on
 * 18 December 2026 (CC0): its record, its direct children, and its reason
 * for naming no direct parent.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidLei } from '@tesserae/core';
import { bic11, checkGleifDoc, gleifCompany, readGleif, type GleifDoc } from '../src/catalog';
import { parseEu, parseOfac, parseUk } from '../src/catalog/sanctions';
import { gleif } from '../src/catalog/gleif';
import type { AssembleContext, CompanyKey } from '../src/framework/types';

const FX = join(__dirname, 'fixtures', 'gleif');
const fx = (name: string) => JSON.parse(readFileSync(join(FX, name), 'utf8')) as Record<string, unknown>;
const enc = (s: string) => new TextEncoder().encode(s);
const VTB = '253400V1H6ART1UQ0N98';

describe('identifiers', () => {
  it('checks LEI check digits', () => {
    expect(isValidLei(VTB)).toBe(true);
    // OFAC states this one with a character missing; GLEIF has 253400MZGXVN18GHCN57.
    expect(isValidLei('253400MZGXN18GHCN57')).toBe(false);
    expect(isValidLei('253400MZGXVN18GHCN57')).toBe(true);
    expect(isValidLei('253400V1H6ART1UQ0N97')).toBe(false);
    expect(isValidLei('851683897')).toBe(false);
  });

  it('writes a BIC in its 11-character form', () => {
    expect(bic11('VTBRRUMM')).toBe('VTBRRUMMXXX');
    expect(bic11(' vtbr ruMM xxx')).toBe('VTBRRUMMXXX');
    expect(bic11('SABRRUMM012')).toBe('SABRRUMM012');
    expect(bic11('VTB')).toBeNull();
  });
});

describe('company identifiers on the lists', () => {
  it('reads OFAC’s LEIs, BICs and register numbers, with the country OFAC gives the number', () => {
    const xml = `<?xml version="1.0"?><sdnList><publshInformation><Publish_Date>12/17/2026</Publish_Date><Record_Count>2</Record_Count></publshInformation>
      <sdnEntry><uid>1</uid><lastName>BANK A</lastName><sdnType>Entity</sdnType><programList><program>RUSSIA-EO14024</program></programList>
        <idList>
          <id><uid>11</uid><idType>Legal Entity Number</idType><idNumber>${VTB}</idNumber></id>
          <id><uid>12</uid><idType>SWIFT/BIC</idType><idNumber>VTBRRUMM</idNumber></id>
          <id><uid>13</uid><idType>Registration Number</idType><idNumber>1027739609391</idNumber><idCountry>Russia</idCountry></id>
          <id><uid>14</uid><idType>Tax ID No.</idType><idNumber>7702070139</idNumber><idCountry>Russia</idCountry></id>
          <id><uid>15</uid><idType>UK Company Number</idType><idNumber>01074897</idNumber></id>
          <id><uid>16</uid><idType>Company Number</idType><idNumber>12345</idNumber></id>
        </idList>
        <addressList><address><uid>9</uid><city>Moscow</city><country>Russia</country></address></addressList></sdnEntry>
      <sdnEntry><uid>2</uid><lastName>SHIP B</lastName><sdnType>Vessel</sdnType><remarks>(Linked To: BANK A)</remarks><programList><program>RUSSIA-EO14024</program></programList>
        <idList><id><uid>21</uid><idType>Vessel Registration Identification</idType><idNumber>IMO 9321304</idNumber></id></idList></sdnEntry>
    </sdnList>`;
    const [bank, ship] = parseOfac(enc(xml), null).records;
    expect(bank!.companyIds).toEqual([
      { type: 'lei', value: VTB, country: null, label: 'Legal Entity Number' },
      { type: 'bic', value: 'VTBRRUMM', country: null, label: 'SWIFT/BIC' },
      { type: 'register', value: '1027739609391', country: 'RU', label: 'Registration Number' },
      { type: 'register', value: '01074897', country: 'GB', label: 'UK Company Number' },
    ]);
    // Tax numbers and numbers too short to tell apart are not joined; a ship has no company identifiers.
    expect(ship!.companyIds).toEqual([]);
    expect(ship!.links).toEqual(['BANK A']);
  });

  it('reads the UK’s free-text registration numbers, and leaves tax numbers out', () => {
    const brn = (v: string) => `<BusinessRegistrationNumber>${v}</BusinessRegistrationNumber>`;
    const xml = `<?xml version="1.0"?><Designations><DateGenerated>16/12/2026</DateGenerated>
      <Designation><LastUpdated>12/11/2026</LastUpdated><DateDesignated>12/11/2026</DateDesignated><UniqueID>RUS0001</UniqueID>
        <Names><Name><Name6>COMPANY C</Name6><NameType>Primary Name</NameType></Name></Names>
        <RegimeName>R</RegimeName><IndividualEntityShip>Entity</IndividualEntityShip><DesignationSource>UK</DesignationSource>
        <Addresses><Address><AddressCountry>Russia</AddressCountry></Address></Addresses>
        <EntityDetails><Entity><BusinessRegistrationNumbers>
          ${brn('OGRN: 114 237 300 24 30')}${brn('INN: 7701350084')}${brn('1534407 (BVI)')}${brn('VAT number: BE480224531')}${brn('1077799030847')}${brn('USCC: 91320509799079580H ')}${brn('Registration number: 226197-3301-ЗАО')}${brn('511145138 (Atlantis)')}
        </BusinessRegistrationNumbers></Entity></EntityDetails></Designation>
    </Designations>`;
    const [c] = parseUk(enc(xml), null).records;
    expect(c!.companyIds.map((i) => [i.value, i.country])).toEqual([
      ['1142373002430', 'RU'],
      ['1534407', 'VG'],
      // A bare number takes the entity’s only address country.
      ['1077799030847', 'RU'],
      ['91320509799079580H', 'CN'],
    ]);
  });

  it('reads the EU’s register numbers with their country, and not its tax numbers', () => {
    const xml = `<?xml version="1.0"?><export generationDate="2026-12-16T17:31:00.000+01:00">
      <sanctionEntity euReferenceNumber="EU.1.1" designationDate="2022-02-28"><subjectType code="enterprise"/>
        <nameAlias wholeName="COMPANY D"/>
        <identification identificationTypeCode="regnumber" number="1027739609391" countryIso2Code="RU"/>
        <identification identificationTypeCode="regnumber" number="74520161" countryIso2Code=""/>
        <identification identificationTypeCode="taxid" number="7702070139" countryIso2Code="RU"/>
        <address countryIso2Code="HK" countryDescription="HONG KONG"/>
      </sanctionEntity>
    </export>`;
    const [d] = parseEu(enc(xml)).records;
    expect(d!.companyIds.map((i) => [i.value, i.country])).toEqual([
      ['1027739609391', 'RU'],
      ['74520161', 'HK'],
    ]);
  });
});

describe('GLEIF records', () => {
  it('keeps what Tesserae shows, in Latin letters where GLEIF gives them, and never a street line', () => {
    const c = gleifCompany(fx('vtb-record.json').data as Record<string, unknown>, 'listed')!;
    expect(c).toMatchObject({
      lei: VTB,
      name: 'Банк ВТБ (публичное акционерное общество)',
      nameLatin: 'VTB Bank (PJSC)',
      jurisdiction: 'RU',
      country: 'RU',
      city: 'Saint Petersburg',
      status: 'ACTIVE',
      registeredAs: '1027739609391',
      registeredAt: 'RA000499',
      bic: ['VTBRRUMMXXX'],
      registration: { status: 'ISSUED', initial: '2015-02-16T11:55:00Z', nextRenewal: '2027-11-17T11:40:22Z' },
    });
    // Newest first.
    expect(c.events.map((e) => [e.type, e.effective?.slice(0, 10)])).toEqual([
      ['ABSORPTION', '2025-12-31'],
      ['ABSORPTION', '2025-06-11'],
      ['CHANGE_HQ_ADDRESS', '2024-12-02'],
      ['ABSORPTION', '2017-12-31'],
    ]);
    expect(JSON.stringify(c)).not.toMatch(/Дегтярный|Degtyarnyy|Воронцовская|191144/);
  });

  it('keeps no name or city for a sole proprietor, who is a person', () => {
    const rec = structuredClone(fx('vtb-record.json').data) as { attributes: { entity: { category: string } } };
    rec.attributes.entity.category = 'SOLE_PROPRIETOR';
    const c = gleifCompany(rec as unknown as Record<string, unknown>, 'relative')!;
    expect(c).toMatchObject({ name: 'A sole proprietor (a person)', nameLatin: null, otherNames: [], city: null, country: 'RU' });
    expect(JSON.stringify(c)).not.toMatch(/ВТБ|VTB Bank/);
  });
});

/** GLEIF's API, played back: lei-records filtered by lei, bic or registeredAs, and the relationship links. */
function fakeGleif(records: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  const asked: string[] = [];
  const meta = { goldenCopy: { publishDate: '2026-12-18T08:00:00Z' }, pagination: { lastPage: 1, total: 0 } };
  const ctx = {
    now: new Date('2026-12-18T20:00:00Z'),
    interest: { focus: new Set<string>() },
    async fetchBytes(url: string) {
      asked.push(url);
      const u = new URL(url);
      const path = u.pathname.replace('/api/v1/', '');
      if (path in extra) {
        const v = extra[path];
        if (v instanceof Error) throw v;
        return enc(JSON.stringify({ meta, ...(v as object) }));
      }
      if (path === 'lei-records') {
        const [k, v] = [...u.searchParams].find(([key]) => key.startsWith('filter['))!;
        const want = v.split(',');
        const field = k.slice(7, -1);
        const data = records.filter((r) => {
          const a = r.attributes as { lei: string; bic: string[]; entity: { registeredAs: string } };
          return field === 'lei' ? want.includes(a.lei) : field === 'bic' ? a.bic.some((b) => want.includes(b)) : want.includes(a.entity.registeredAs);
        });
        return enc(JSON.stringify({ meta: { ...meta, pagination: { lastPage: 1, total: data.length } }, data }));
      }
      throw Object.assign(new Error(`not found: ${path}`), { status: 404 });
    },
  } as unknown as AssembleContext;
  return { ctx, asked };
}

/** A copy of VTB's record under another LEI, number and country. */
function other(lei: string, number: string, country: string, links: Record<string, unknown> = {}) {
  type Rec = { attributes: { lei: string; bic: string[]; entity: { registeredAs: string; jurisdiction: string; legalAddress: { country: string }; legalName: { name: string } } }; relationships: Record<string, unknown> };
  const r = structuredClone(fx('vtb-record.json').data) as Rec;
  r.attributes.lei = lei;
  r.attributes.bic = [];
  r.attributes.entity.registeredAs = number;
  r.attributes.entity.jurisdiction = country;
  r.attributes.entity.legalAddress.country = country;
  r.attributes.entity.legalName.name = `COMPANY ${lei.slice(0, 4)}`;
  r.relationships = links;
  return r as unknown as Record<string, unknown>;
}

describe('reading GLEIF', () => {
  const vtb = fx('vtb-record.json').data as Record<string, unknown>;
  const children = fx('vtb-children.json');
  const exception = fx('vtb-parent-exception.json');
  // A company in Hong Kong that happens to have VTB's Russian register number.
  const hk = other('5493001KJTIIGC8Y1R12', '1027739609391', 'HK');

  it('finds companies by LEI, BIC and register number in the right country, then their parents and children', async () => {
    const kids = (children.data as { attributes: { relationship: { startNode: { id: string } } } }[]).map((c) => other(c.attributes.relationship.startNode.id, '1', 'RU'));
    const { ctx, asked } = fakeGleif([vtb, hk, ...kids], {
      [`lei-records/${VTB}/direct-parent-reporting-exception`]: exception,
      [`lei-records/${VTB}/ultimate-parent-reporting-exception`]: { data: { attributes: { reason: 'NATURAL_PERSONS' } } },
      [`lei-records/${VTB}/direct-child-relationships`]: children,
    });
    const keys: CompanyKey[] = [
      { type: 'lei', value: VTB, country: null },
      { type: 'lei', value: '253400MZGXN18GHCN57', country: null },
      { type: 'bic', value: 'VTBRRUMM', country: null },
      { type: 'register', value: '1027739609391', country: 'RU', label: 'x' } as CompanyKey,
      { type: 'register', value: '1027739609391', country: 'KZ' },
      { type: 'register', value: '99', country: null },
    ];
    const doc = await readGleif(ctx, keys);
    expect(doc.goldenCopy).toBe('2026-12-18T08:00:00Z');
    expect(doc.asked).toEqual({ lei: 2, bic: 1, register: 2 });
    expect(doc.found).toEqual({ lei: 1, bic: 1, register: 1 });
    // The Kazakh number matched only companies elsewhere; the mistyped LEI fails its check digits.
    expect(doc.notJoined).toEqual({ invalidLei: ['253400MZGXN18GHCN57'], otherCountry: 1, ambiguous: 0 });
    const listed = doc.companies.filter((c) => c.role === 'listed');
    expect(listed.map((c) => c.lei)).toEqual([VTB]);
    expect(listed[0]!.matchedBy!.map((m) => m.type)).toEqual(['lei', 'bic', 'register']);
    expect(listed[0]!.parent).toEqual({
      direct: { lei: null, exception: 'NO_KNOWN_PERSON', status: null, since: null, reported: null },
      ultimate: { lei: null, exception: 'NATURAL_PERSONS', status: null, since: null, reported: null },
    });
    expect(listed[0]!.children).toHaveLength(8);
    expect(listed[0]!.children![0]).toEqual({ lei: '253400NUHHU2RJ8KWS36', status: 'ACTIVE', since: '2018-03-29T21:00:00Z', reported: 'LAPSED' });
    // The children's own records are read in one batch, as relatives.
    expect(doc.companies.filter((c) => c.role === 'relative')).toHaveLength(8);
    expect(asked.filter((u) => u.includes('filter%5Blei%5D'))).toHaveLength(2);
    expect(asked.some((u) => u.includes('filter%5Bbic%5D=VTBRRUMMXXX'))).toBe(true);
    expect(() => checkGleifDoc(doc)).not.toThrow();
  });

  it('refuses a register number two companies in the same country have', async () => {
    const twin = other('5493001KJTIIGC8Y1R12', '1027739609391', 'RU');
    const { ctx } = fakeGleif([vtb, twin]);
    const doc = await readGleif(ctx, [{ type: 'register', value: '1027739609391', country: 'RU' }]);
    expect(doc.companies).toEqual([]);
    expect(doc.notJoined.ambiguous).toBe(1);
  });

  it('passes on any failure but a missing record', async () => {
    const { ctx } = fakeGleif([vtb], { [`lei-records/${VTB}/direct-parent-reporting-exception`]: Object.assign(new Error('Hourly budget spent'), { status: undefined }) });
    await expect(readGleif(ctx, [{ type: 'lei', value: VTB, country: null }])).rejects.toThrow(/budget/);
  });

  it('parses a document, and rejects one with a listed company nothing found', () => {
    const doc: GleifDoc = { goldenCopy: '2026-12-18T08:00:00Z', asked: { lei: 1, bic: 0, register: 0 }, found: { lei: 1, bic: 0, register: 0 }, notJoined: { invalidLei: [], otherCountry: 0, ambiguous: 0 }, requests: 1, companies: [{ ...gleifCompany(vtb, 'listed')!, matchedBy: [{ type: 'lei', value: VTB, country: null }] }] };
    const r = gleif.parse('companies', enc(JSON.stringify(doc)), { obtainedAt: new Date(), lastModified: null } as never);
    expect(r.records).toHaveLength(1);
    expect(r.dataTime).toBe('2026-12-18T08:00:00Z');
    const bad = { ...doc, companies: [{ ...doc.companies[0]!, matchedBy: [] }] };
    expect(() => gleif.parse('companies', enc(JSON.stringify(bad)), { obtainedAt: new Date(), lastModified: null } as never)).toThrow(/nothing found it/);
  });
});
