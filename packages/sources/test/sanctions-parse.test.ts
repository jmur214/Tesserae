/**
 * Traps found in the real lists, kept as small cases. The whole-sample
 * behaviour is tested in apps/server/test/sanctions.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { canonicalUnRef, imoNumbers, parseUk } from '../src/catalog/sanctions';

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
