/**
 * Sanctions lists on the real bundled samples. The expected figures were
 * worked out separately, in Python, straight from the sample files (scripts
 * are not part of the app): the OFAC subset holds 3,143 entries (1,575
 * entities, 1,564 vessels, 4 aircraft) naming 600 digital-currency addresses
 * in 37 entries; 305 IMO numbers on UK ships are also on OFAC vessels; 22 EU
 * entries state a UN reference that a UK entry also states (EU.4128.76 and
 * DPR0142 both state KPe.043); OFAC 59096 names the website aminexchange.ca.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiDossier, ApiItem, ApiSearch } from '@tesserae/core';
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
  const clock = new Date('2026-12-16T19:00:00Z');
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

describe('sanctions lists', () => {
  it('joins a ship across lists by its IMO number, never by name', async () => {
    expect(recognise('IMO 8628597')[0]).toMatchObject({ id: 'vessel:imo:8628597', confidence: 'exact' });
    const d = await investigate('IMO 8628597');
    expect(d.verdictLevel).toBe('listed');
    expect(d.verdict).toMatch(/^IMO 8628597 .*named on OFAC SDN list and UK Sanctions List\.$/);
    const ids = d.pivots.find((g) => g.key === 'listings')!.edges.map((e) => e.node.id);
    expect(ids.sort()).toEqual(['listing:ofac:23771', 'listing:uk:DPR0076']);

    // From the UK entry, the same number leads to OFAC's.
    const uk = await investigate('listing:uk:DPR0076');
    const imo = uk.pivots.find((g) => g.key === 'imo-8628597')!;
    expect(imo.edges.map((e) => e.node.id)).toEqual(['vessel:imo:8628597', 'listing:ofac:23771']);
    expect(uk.notes.join(' ')).toContain('Names never join entries');
  });

  it('a UK ship listed under its number shows the name the list gives as an alias', async () => {
    const d = await investigate('listing:uk:RUS3811');
    expect(d.node).toMatchObject({ label: 'IMO 9321304', officialId: 'RUS3811', kindLabel: 'Ship on the UK Sanctions List' });
    expect(d.verdict).toBe('IMO 9321304: a ship on the UK Sanctions List under The Russia (Sanctions) (EU Exit) Regulations 2019, listed 12 Nov 2026.');
    const g = d.pivots.find((x) => x.key === 'imo-9321304')!;
    expect(g.edges[0]!.node).toMatchObject({ label: 'ALMA', officialId: 'IMO 9321304' });
    expect(g.note).toBe('No other stored list names IMO 9321304.');
  });

  it('links an EU and a UK entry that state the same UN reference, in the UN’s own form', async () => {
    const d = await investigate('listing:eu:EU.4128.76');
    const un = d.pivots.find((g) => g.key === 'un')!;
    expect(un.title).toBe('UN reference KPe.043');
    expect(un.edges.map((e) => e.node.id)).toEqual(['listing:uk:DPR0142']);
    expect(d.notes.some((n) => n.startsWith('Legal act: '))).toBe(true);
  });

  it('investigates a listed digital-currency address and website without contacting anything', async () => {
    const entry = await investigate('listing:ofac:59096');
    expect(entry.verdict).toBe('1380079 BC LTD: an entity on the OFAC SDN list under IRAN-EO13902, OFAC gives no listing date.');
    const wallets = entry.pivots.find((g) => g.key === 'wallets')!;
    expect(wallets.total).toBe(3);
    expect(wallets.edges.every((e) => e.detail === 'TRX')).toBe(true);
    expect(entry.pivots.find((g) => g.key === 'websites')!.edges[0]!.node.label).toBe('aminexchange[.]ca');

    expect(recognise('TLyRLCNwBhaXkYak1bTFUYTj72crbgN5Vy')[0]).toMatchObject({ kind: 'wallet', confidence: 'likely' });
    const w = await investigate('TLyRLCNwBhaXkYak1bTFUYTj72crbgN5Vy');
    expect(w.verdict).toBe('OFAC SDN list names this TRX address on the entry for 1380079 BC LTD.');

    const site = await investigate('aminexchange.ca');
    expect(site.verdictLevel).toBe('listed');
    expect(site.verdict).toBe('A sanctions list names it as the website of 1380079 BC LTD.');
    expect(site.guarded).toContain('aminexchange.ca');
    expect(contacted).toEqual([]);
  });

  it('finds listings by name and identifier, and the detail panel keeps no personal data', async () => {
    const byName = await get<ApiSearch>('/api/search?q=AMIN%20EXCHANGE');
    expect(byName.results.some((r) => r.id === 'listing:ofac:59096')).toBe(true);
    const item = await get<ApiItem>(`/api/items/${encodeURIComponent('listing:uk:RUS3811')}`);
    const facts = Object.fromEntries(item.statements[0]!.facts.map((f) => [f.label, f.value]));
    expect(facts['Entry']).toBe('RUS3811');
    expect(facts['IMO ship numbers']).toEqual(['9321304']);
    expect(facts['Listed on']).toBe('2026-11-12');
  });

  it('says plainly when nothing is held, and that absence is not clearance', async () => {
    const d = await investigate('IMO 9999993');
    expect(d.verdictLevel).toBe('unlisted');
    expect(d.notes.join(' ')).toContain('not clearance');
  });
});
