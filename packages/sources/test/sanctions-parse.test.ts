/**
 * Traps found in the real lists, kept as small cases. The whole-sample
 * behaviour is tested in apps/server/test/sanctions.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalUnRef, imoNumbers, normaliseListings, parseEu, parseOfac, parseUk, parseUn, type SanctionRecord } from '../src/catalog/sanctions';
import { listSamples, loadSample, SHAPE_FIXTURES_DIR } from '../src/framework/samples';

const enc = (s: string) => new TextEncoder().encode(s);

describe('sanctions parsing', () => {
  it('reads IMO numbers however they are written', () => {
    expect(imoNumbers('IMO 9321304')).toEqual(['9321304']);
    expect(imoNumbers('IMO9321304')).toEqual(['9321304']);
    expect(imoNumbers('IMO  9321304')).toEqual(['9321304']);
    expect(imoNumbers('RS 123456')).toEqual([]);
    expect(imoNumbers('12345678')).toEqual([]);
  });

  it('puts UN references in the UN’s own form', () => {
    expect(canonicalUnRef('QDE.123')).toBe('QDe.123');
    expect(canonicalUnRef('KPe.043')).toBe('KPe.043');
    expect(canonicalUnRef(' TAi.010 ')).toBe('TAi.010');
    expect(canonicalUnRef('')).toBeNull();
  });

  it('skips an empty Primary Name, keeps a ship listed under its number, and stores no personal details', () => {
    const xml = `<?xml version="1.0"?><Designations><DateGenerated>16/12/2026</DateGenerated>
      <Designation><LastUpdated>12/11/2026</LastUpdated><DateDesignated>12/11/2026</DateDesignated><UniqueID>RUS3811</UniqueID>
        <Names><Name><Name6>IMO 9321304 </Name6><NameType>Primary Name</NameType></Name><Name><Name6>ALMA</Name6><NameType>Alias</NameType></Name></Names>
        <RegimeName>R</RegimeName><IndividualEntityShip>Ship</IndividualEntityShip><DesignationSource>UK</DesignationSource>
        <SanctionsImposed>De-flag|Prohibition of port entry</SanctionsImposed>
        <ShipDetails><Ship><IMONumbers><IMONumber>IMO9321304</IMONumber></IMONumbers></Ship></ShipDetails></Designation>
      <Designation><LastUpdated>01/02/2026</LastUpdated><DateDesignated>01/02/2026</DateDesignated><UniqueID>XXX0001</UniqueID>
        <Names><Name><NameType>Primary Name</NameType></Name><Name><Name1>A</Name1><Name6>PERSON A</Name6><NameType>Primary Name</NameType></Name></Names>
        <RegimeName>R</RegimeName><IndividualEntityShip>Individual</IndividualEntityShip><DesignationSource>UN</DesignationSource>
        <UNReferenceNumber>QDE.999</UNReferenceNumber>
        <Addresses><Address><AddressLine1>1 Street</AddressLine1><AddressCountry>Nowhere</AddressCountry></Address></Addresses>
        <IndividualDetails><Individual><DOBs><DOB>01/01/1970</DOB></DOBs><Nationalities><Nationality>Somewhere</Nationality></Nationalities></Individual></IndividualDetails></Designation>
    </Designations>`;
    const r = parseUk(enc(xml), new Date('2026-12-16T15:17:08Z'));
    expect(r.rejected).toEqual([]);
    expect(r.dataTime).toBe('2026-12-16T15:17:08.000Z');
    const [ship, person] = r.records;
    expect(ship).toMatchObject({ subject: 'vessel', name: 'IMO 9321304', aliases: ['ALMA'], imo: ['9321304'], measures: 'De-flag; Prohibition of port entry', designated: '2026-11-12' });
    expect(person).toMatchObject({ subject: 'individual', name: 'PERSON A', unRef: 'QDe.999', countries: ['Somewhere'], reason: null });
    // No address, no date of birth: only what the analysis needs.
    expect(JSON.stringify(person)).not.toMatch(/1970|Street|Nowhere/);
  });
});

describe('the countries a listing names', () => {
  // Expected counts worked out separately in Python from the same sample XML.
  const count = (recs: SanctionRecord[]) => {
    const by = new Map<string, number>();
    for (const r of recs) for (const p of r.places) by.set(`${p.role}:${p.code}`, (by.get(`${p.role}:${p.code}`) ?? 0) + 1);
    return (keys: string[]) => Object.fromEntries(keys.map((k) => [k, by.get(k) ?? 0]));
  };
  const keys = ['address:RU', 'address:IR', 'address:KP', 'address:PA', 'address:null', 'flag:RU', 'flag:IR', 'flag:KP', 'flag:PA', 'flag:null', 'nationality:null'];
  const ofac = parseOfac(loadSample('ofac-sdn', 'sdn')!.body, null).records;
  const uk = parseUk(loadSample('uk-sanctions', 'list')!.body, null).records;
  const eu = parseEu(loadSample('eu-sanctions', 'list')!.body).records;

  it('keeps where an entity is, whose national a person is and whose flag a ship flies apart, with each list’s own words', () => {
    expect(count(ofac)(keys)).toEqual({ 'address:RU': 373, 'address:IR': 349, 'address:KP': 5, 'address:PA': 5, 'address:null': 2, 'flag:RU': 243, 'flag:IR': 192, 'flag:KP': 73, 'flag:PA': 275, 'flag:null': 19, 'nationality:null': 0 });
    expect(count(uk)(keys)).toEqual({ 'address:RU': 41, 'address:IR': 58, 'address:KP': 56, 'address:PA': 1, 'address:null': 0, 'flag:RU': 118, 'flag:IR': 0, 'flag:KP': 20, 'flag:PA': 127, 'flag:null': 0, 'nationality:null': 0 });
    expect(count(eu)(keys)).toMatchObject({ 'address:RU': 845, 'address:KP': 19, 'address:PA': 1, 'address:null': 0 });
  });

  it('leaves regions, unknowns and false flags without a country', () => {
    const unplaced = [...new Set(ofac.flatMap((r) => r.places.filter((p) => !p.code).map((p) => p.name)))].sort();
    expect(unplaced).toEqual(['Botswana False', 'Mozambique (False)', 'None Identified', 'Region: Commonwealth of Independent States', 'Region: Crimea', 'Unknown']);
    expect([...uk, ...eu].flatMap((r) => r.places).filter((p) => !p.code)).toEqual([]);
    // No individual's address is kept, so none is placed by one.
    expect([...ofac, ...uk, ...eu].filter((r) => r.subject === 'individual' && r.places.some((p) => p.role === 'address'))).toEqual([]);
  });
});


/*
 * The UN list. Its terms allow personal, non-commercial use only, so nothing
 * of it is committed: these cases run on a fixture written by hand with
 * invented entries (fixtures/un-sanctions/README.md), and the checks on the
 * real list run only where a local copy exists.
 */
describe('the UN list', () => {
  const fixture = readFileSync(join(SHAPE_FIXTURES_DIR, 'un-sanctions', 'list.xml.shape'), 'utf8');
  const r = parseUn(enc(fixture));
  const byRef = new Map(r.records.map((x) => [x.listId, x]));

  it('reads the list’s own time, trims references and writes out the regime', () => {
    expect(r.rejected).toEqual([]);
    expect(r.dataTime).toBe('2026-01-02T00:00:03.694Z');
    expect([...byRef.keys()]).toEqual(['XXi.001', 'XXe.001', 'XXe.002', 'XXe.003']);
    expect(byRef.get('XXi.001')).toMatchObject({
      list: 'un',
      subject: 'individual',
      name: 'EXAMPLE PERSON ONE',
      aliases: ['Example Alias', 'ПРИМЕР'],
      // GB is Guinea-Bissau's regime, not Great Britain.
      programmes: ['Guinea-Bissau'],
      // A zone suffix on a day is dropped; the latest amendment is the one kept.
      designated: '2001-10-06',
      updated: '2019-03-04',
      unRef: null,
    });
  });

  it('keeps a person’s nationality only: no birth date, place of birth, document, address, title or remark', () => {
    const person = byRef.get('XXi.001')!;
    expect(person.places).toEqual([
      { name: 'Iran (Islamic Republic of)', code: 'IR', role: 'nationality' },
      { name: 'former Soviet Union', code: null, role: 'nationality' },
    ]);
    expect(person.reason).toBeNull();
    expect(JSON.stringify(person)).not.toMatch(/1900|X0000000|Invented Street|Invented City|Birthplace|Türkiye|Yemen|personal details|Male|Invented title/);
  });

  it('tells a ship from a shipping company by how its IMO number is written', () => {
    expect(byRef.get('XXe.001')).toMatchObject({
      subject: 'entity',
      // The name repeated as a former name is not an alias.
      aliases: ['Example Maritime Ltd'],
      imo: [],
      // Only a number the remark calls an IMO number; a telephone number is not one.
      companyImo: ['7654321'],
      places: [
        { name: "Democratic People's Republic of Korea", code: 'KP', role: 'address' },
        { name: 'China, Hong Kong Special Administrative Region', code: 'HK', role: 'address' },
      ],
    });
    expect(byRef.get('XXe.002')).toMatchObject({ subject: 'vessel', imo: ['1234567'], companyImo: [], places: [{ name: 'Cameroon', code: 'CM', role: 'flag' }] });
    // "IMO:" with a number that fails the ship check digit is not taken for a ship.
    expect(byRef.get('XXe.003')).toMatchObject({ subject: 'entity', imo: [], companyImo: ['1234568'], places: [] });
  });

  it('rejects an entry with no reference, and its own entries implement nothing', () => {
    const bad = parseUn(enc(fixture.replace('<REFERENCE_NUMBER>XXe.002</REFERENCE_NUMBER>', '<REFERENCE_NUMBER> </REFERENCE_NUMBER>')));
    expect(bad.records).toHaveLength(3);
    expect(bad.rejected).toHaveLength(1);
    const n = normaliseListings(r.records, r.dataTime);
    expect(n.entities.map((e) => e.id)).toEqual(['listing:un:XXi.001', 'listing:un:XXe.001', 'listing:un:XXe.002', 'listing:un:XXe.003']);
    expect(n.links.filter((l) => l.relation === 'implements')).toEqual([]);
    expect(n.links).toContainEqual({ from: 'listing:un:XXe.002', relation: 'names-vessel', to: 'vessel:imo:1234567' });
  });

  const local = listSamples('un-sanctions').find((x) => x.scope === 'local');
  describe.skipIf(!local)('on the local copy of the real list', () => {
    const un = local ? parseUn(loadSample('un-sanctions', 'list')!.body) : { records: [], rejected: [] };
    const refs = new Set(un.records.map((x) => x.listId));

    it('parses every entry and keeps nothing personal beyond a nationality', () => {
      expect(un.rejected).toEqual([]);
      expect(refs.size).toBe(un.records.length);
      const people = un.records.filter((x) => x.subject === 'individual');
      expect(people.filter((x) => x.reason || x.places.some((p) => p.role !== 'nationality'))).toEqual([]);
    });

    it('places every country it names, but the former Soviet Union', () => {
      const unplaced = [...new Set(un.records.flatMap((x) => x.places.filter((p) => !p.code).map((p) => p.name)))];
      expect(unplaced.filter((n) => n !== 'former Soviet Union')).toEqual([]);
    });

    it('holds the UN listing that the UK and EU entries say they implement', () => {
      // A listing removed since the bundled samples were captured is allowed for, up to 2%.
      for (const id of ['uk-sanctions', 'eu-sanctions'] as const) {
        const body = loadSample(id, 'list')!.body;
        const recs = id === 'uk-sanctions' ? parseUk(body, null).records : parseEu(body).records;
        const cited = recs.filter((x) => x.unRef);
        const missing = cited.filter((x) => !refs.has(x.unRef!));
        expect(cited.length).toBeGreaterThan(0);
        expect(missing.length, `${id}: ${missing.map((x) => x.unRef).join(', ')}`).toBeLessThanOrEqual(Math.ceil(cited.length * 0.02));
      }
    });
  });
});
