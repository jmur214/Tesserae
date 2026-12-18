/**
 * Companies from GLEIF's register, joined to the sanctions lists, on the real
 * bundled samples. The expected figures were worked out separately, in
 * Python, straight from the sample files (scripts are not part of the app):
 * GLEIF's sample of 18 Dec 2026 holds 202 companies, 154 reached from the
 * bundled lists' identifiers and 48 of their parents and children. OFAC
 * 17013 (VTB Bank) states its LEI, 253400V1H6ART1UQ0N98, and its number in
 * Russia's register, 1027739609391; 8 companies report VTB Bank as their direct
 * parent, and 4 of those are reached from the lists. OFAC 18722 states the
 * SWIFT/BIC code ARMJAM22, which GLEIF gives to VTB Bank (Armenia). OFAC
 * 34741 (Sovcomflot) states LEI 253400DYLWR5A6YAWJ69, which has not been
 * renewed since 14 Sep 2021; OFAC's entry for the tanker ANATOLY KOLODKIN
 * links it to that company. Sistema heads the group of MTS Bank (OFAC) and
 * is reached only as its ultimate parent.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiDossier, ApiFindings } from '@tesserae/core';
import { recognise } from '@tesserae/core';
import { SOURCES, type EgressGateway } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
let gateway: EgressGateway;
const contacted: string[] = [];

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  gateway = createGateway({
    fetchImpl: (async (url: string | URL) => {
      contacted.push(String(url));
      return new Response('{}', { status: 200 });
    }) as never,
  });
  const clock = new Date('2026-12-17T02:00:00Z');
  app = await buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => clock });
}, 120_000);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

async function get<T>(url: string): Promise<T> {
  const res = await app.inject(url);
  expect(res.statusCode, url).toBe(200);
  return res.json<T>();
}
const investigate = (q: string) => get<ApiDossier>(`/api/investigate?q=${encodeURIComponent(q)}`);
const group = (d: ApiDossier, key: string) => d.pivots.find((g) => g.key === key);
const CONSOLIDATION = 'GLEIF states no share, so it does not show that a company is owned 50% or more.';

describe('companies (GLEIF)', () => {
  it('a typed LEI opens its company, and only when its check digits hold', async () => {
    expect(recognise('253400V1H6ART1UQ0N98')[0]).toMatchObject({ id: 'company:253400V1H6ART1UQ0N98', confidence: 'exact' });
    expect((await investigate('LEI 253400dylwr5a6yawj69')).node.id).toBe('company:253400DYLWR5A6YAWJ69');
    // One digit wrong: not taken for an LEI when typed, and said plainly when asked for by id.
    expect((await app.inject('/api/investigate?q=253400V1H6ART1UQ0N97')).statusCode).toBe(404);
    const bad = await investigate('company:253400V1H6ART1UQ0N97');
    expect([bad.verdictLevel, bad.notes]).toEqual(['unlisted', ['This is not a valid LEI: its check digits do not hold.']]);
  });

  it('VTB Bank: its record, its reason for naming no parent, and the companies it consolidates', async () => {
    const d = await investigate('company:253400V1H6ART1UQ0N98');
    expect(d.node).toMatchObject({ label: 'VTB Bank (PJSC)', kindLabel: 'Company (LEI)', officialId: 'LEI 253400V1H6ART1UQ0N98' });
    expect(d.verdict).toBe('VTB Bank (PJSC): a company registered in Russia. On the OFAC SDN list, joined by an identifier the list states.');
    expect(d.notes[0]).toBe(
      'GLEIF’s record: VTB Bank (PJSC) (Банк ВТБ (публичное акционерное общество)), Saint Petersburg, Russia, number 1027739609391 in its home register and legal form 4TYO (ISO 20275). Its LEI is kept up to date, next due 17 Nov 2027.',
    );
    expect(d.notes[1]).toMatch(/^Changes it reported to GLEIF: an absorption \(one company taken into another\), 31 Dec 2025;/);
    expect(d.notes).toContain('GLEIF’s records here are a stored sample: the companies the bundled lists name by an identifier, as GLEIF had them when it was captured.');

    const listings = group(d, 'company-listings')!;
    expect(listings.edges.map((e) => [e.node.id, e.statement])).toEqual([
      ['listing:ofac:17013', 'The list states its LEI, 253400V1H6ART1UQ0N98.'],
    ]);
    expect(listings.note).toContain('Names are never matched.');

    const parents = group(d, 'company-parents')!;
    expect(parents.edges).toEqual([]);
    expect(parents.note).toMatch(/^It names no parent, direct or ultimate: it says no person or company controls it\. /);
    expect(parents.note).toContain(CONSOLIDATION);

    const children = group(d, 'company-children')!;
    expect(children.total).toBe(8);
    expect(children.note).toMatch(/^8 companies report it as their direct parent; 4 of them on no held list by any identifier\. /);
    // Those on a list come first.
    expect(children.edges.map((e) => [e.node.id, e.detail])).toEqual([
      ['company:25340077S9WKUJJ9YT95', 'listed'],
      ['company:2534001V6UL0XTK2JV78', 'listed'],
      ['company:253400QNUPKPRDBSAQ31', 'listed'],
      ['company:254900JHWE3G4G31ZK94', 'listed'],
      ['company:253400NUHHU2RJ8KWS36', 'Moscow, Russia'],
      ['company:254900F23AOTVJF93825', 'Luanda, Angola'],
      ['company:74OG4PIVJ3TT4O5NSN12', 'LONDON, United Kingdom'],
      ['company:2534006SR63SEUSS8172', 'Moscow, Russia'],
    ]);
    expect(children.edges[0]!.statement).toBe('Reports it as its direct parent since 24 Jul 2007. The report has not been renewed. On the OFAC SDN list.');
    expect(children.edges[6]!.statement).toBe('Reports it as its direct parent since 6 Jun 2012. The report has not been renewed. On no held list, by any identifier.');
    expect(children.edges[0]!.refs).toEqual([{ name: 'GLEIF: the LEI record', url: 'https://search.gleif.org/#/record/25340077S9WKUJJ9YT95' }]);
  });

  it('a listing reaches its company by the SWIFT/BIC code it states, and shows the parent the company reports', async () => {
    const d = await investigate('listing:ofac:18722');
    const co = group(d, 'company')!;
    expect(co.edges.map((e) => [e.node.id, e.statement])).toEqual([['company:25340077S9WKUJJ9YT95', 'The list states its SWIFT/BIC code ARMJAM22, which GLEIF maps to this LEI.']]);
    expect(group(d, 'company-parents')!.edges.map((e) => [e.node.id, e.statement, e.detail])).toEqual([
      ['company:253400V1H6ART1UQ0N98', 'Its direct parent, as it reports it, since 24 Jul 2007. The report has not been renewed, so it may be out of date. On the OFAC SDN list.', 'listed'],
    ]);
    expect(d.notes).toContain(
      'GLEIF’s record: "VTB Bank (Armenia)" Closed Joint-Stock Company, Yerevan, Armenia, number 64 in its home register and legal form W9K6 (ISO 20275). Its LEI has not been renewed since it fell due on 23 Jul 2021, so the record stands as last checked on 3 Mar 2026.',
    );

    // An LEI the list states is preferred to the register number it also states.
    const scf = await investigate('listing:ofac:34741');
    expect(group(scf, 'company')!.edges.map((e) => e.statement)).toEqual(['The list states its LEI, 253400DYLWR5A6YAWJ69.']);
  });

  it('a parent or child on no held list shows only its links to the companies the lists reach', async () => {
    const child = await investigate('company:74OG4PIVJ3TT4O5NSN12');
    expect([child.verdict, child.verdictLevel]).toEqual(['VTB CAPITAL PLC: a company registered in the United Kingdom. On no held list by any identifier.', 'unlisted']);
    const up = group(child, 'company-parents')!;
    expect(up.edges.map((e) => e.node.id)).toEqual(['company:253400V1H6ART1UQ0N98']);
    expect(up.note).toMatch(/^Only its link to a company the held lists reach was read; it may report an ultimate parent too\. /);

    const top = await investigate('company:213800JSZ2UUK4QQK694');
    expect(top.verdictLevel).toBe('unlisted');
    const down = group(top, 'company-children')!;
    expect(down.note).toMatch(/^1 company the held lists reach reports it as its direct or ultimate parent\. Only those were read: it may consolidate others\. /);
    expect(down.edges.map((e) => [e.node.label, e.statement])).toEqual([['PJSC "MTS Bank"', 'Reports it as its ultimate parent, the top of its group, since 4 Jul 2018. On the OFAC SDN list.']]);
    expect(contacted).toEqual([]);
  });

  it('the ship-stop finding names the company OFAC links the ship to, shown and not counted', async () => {
    const out = await get<ApiFindings>('/api/findings');
    const f = out.findings.find((x) => x.id === 'finding:ship-stop:ship-stop:9610808:1797311407')!;
    expect(f.kinds).toEqual(['signals', 'financial']);
    const ofac = f.pieces.find((p) => p.label.includes('OFAC'))!;
    expect(ofac.counted).toBe(true);
    expect(ofac.detail).toBe(
      'Joined by the IMO number the ship broadcast, which the list states. A ship can broadcast another ship’s number; the list says nothing of where the ship was. OFAC links the ship to JOINT STOCK COMPANY SOVCOMFLOT, also on its list. GLEIF’s register (a stored sample, 18 Dec 2026) records it as PAO SCF (публичное акционерное общество "Современный коммерческий флот"), registered in Russia, LEI 253400DYLWR5A6YAWJ69.',
    );
    // The company is not a piece of its own: it adds no kind.
    expect(f.pieces.filter((p) => p.label.includes('SOVCOMFLOT') || p.label.includes('PAO SCF'))).toEqual([]);
  });
});
