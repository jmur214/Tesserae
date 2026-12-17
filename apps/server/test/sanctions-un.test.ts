/**
 * The UN list, end to end. Its terms allow personal, non-commercial use
 * only, so no copy of it is committed. Here the fixture written by hand
 * (packages/sources/test/fixtures/un-sanctions, every entry invented) is
 * installed as a temporary local copy, with one invented entry given the
 * reference KPe.043: the bundled UK entry DPR0142 and EU entry EU.4128.76
 * both state that reference, so the joins can be tested on real UK and EU
 * data. Nothing of the real UN list is used.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiDossier, ApiGeoOverview } from '@tesserae/core';
import { SHAPE_FIXTURES_DIR, SOURCES, writeSample } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
const localDir = mkdtempSync(join(tmpdir(), 'tesserae-un-'));
let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = localDir;
  const fixture = readFileSync(join(SHAPE_FIXTURES_DIR, 'un-sanctions', 'list.xml.shape'), 'utf8').replace('<REFERENCE_NUMBER>XXe.001 </REFERENCE_NUMBER>', '<REFERENCE_NUMBER>KPe.043 </REFERENCE_NUMBER>');
  writeSample(
    'local',
    {
      sourceId: 'un-sanctions',
      endpoint: 'list',
      url: 'https://scsanctions.un.org/resources/xml/en/consolidated.xml',
      capturedAt: '2026-01-02T01:00:00.000Z',
      serverDate: null,
      httpStatus: 200,
      contentType: 'application/xml',
      lastModified: null,
      route: 'direct',
      truncation: null,
      dataTime: '2026-01-02T00:00:03.694Z',
    },
    'consolidated.xml',
    new TextEncoder().encode(fixture),
  );
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const gateway = createGateway({ fetchImpl: (async () => new Response('{}', { status: 200 })) as never });
  const clock = new Date('2026-12-16T19:00:00Z');
  app = await buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => clock });
}, 120_000);

afterAll(async () => {
  await app.close();
  stores.close();
  rmSync(localDir, { recursive: true, force: true });
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

async function get<T>(url: string): Promise<T> {
  const res = await app.inject(url);
  expect(res.statusCode, url).toBe(200);
  return res.json<T>();
}
const investigate = (q: string) => get<ApiDossier>(`/api/investigate?q=${encodeURIComponent(q)}`);

describe('the UN list held as a local copy', () => {
  it('opens a UN listing with the UK and EU entries that state its reference', async () => {
    const d = await investigate('listing:un:KPe.043');
    expect(d.verdictLevel).toBe('listed');
    expect(d.node).toMatchObject({ kindLabel: 'Entity on the UN Security Council Consolidated List', officialId: 'KPe.043' });
    expect(d.verdict).toBe('EXAMPLE SHIPPING COMPANY: an entity on the UN Security Council Consolidated List under DPRK, listed 22 Dec 2017. 2 entries on other stored lists name the same UN listing.');
    const un = d.pivots.find((g) => g.key === 'un')!;
    expect(un.edges.map((e) => e.node.id).sort()).toEqual(['listing:eu:EU.4128.76', 'listing:uk:DPR0142']);
    expect(un.note).not.toMatch(/not held/);
    expect(d.notes.join(' ')).toMatch(/IMO 7654321 for this company\. .* never joined to a ship/);
    // The UN's own entries are whole lists, not bundled subsets: no subset note.
    expect(d.notes.join(' ')).not.toMatch(/bundled samples keep/);
  });

  it('leads from a UK entry to the UN listing it implements', async () => {
    const d = await investigate('listing:uk:DPR0142');
    const un = d.pivots.find((g) => g.key === 'un')!;
    expect(un.edges[0]).toMatchObject({ node: { id: 'listing:un:KPe.043' }, statement: 'The UN listing itself.' });
    expect(un.edges.map((e) => e.node.id)).toContain('listing:eu:EU.4128.76');
  });

  it('says a reference the UN list held does not have may have been removed', async () => {
    const d = await investigate('listing:un:QDe.999');
    expect(d.verdictLevel).toBe('unlisted');
    expect(d.verdict).toMatch(/^The UN list held does not have this reference\./);
    // A UK entry citing a reference the copy lacks (here, because the copy is invented) says so.
    const uk = await investigate('listing:uk:AFG0001');
    const un = uk.pivots.find((g) => g.key === 'un')!;
    expect(un.title).toBe('UN reference TAe.010');
    expect(un.note).toBe('No other stored list states this UN reference. The UN list held does not have it: it may have been removed from the list since.');
  });

  it('places a ship by the flag the UN gives, and shows the list on the Geo screen as a whole copy', async () => {
    const geo = await get<ApiGeoOverview>('/api/geo');
    const list = geo.sanctions.lists.find((l) => l.sourceId === 'un-sanctions')!;
    expect(list).toMatchObject({ name: 'UN Security Council Consolidated List', subset: false, entries: 4 });
    expect(list.sampleNote).toMatch(/whole list, kept on this machine only/);
    expect(geo.sanctions.notes.join(' ')).not.toMatch(/UN Security Council list is not held/);
    const cm = await get<{ facts: { id: string; figures: { label: string; value: string }[] }[] }>('/api/geo/countries/cm');
    expect(cm.facts.find((f) => f.id === 'sanctions')!.figures).toContainEqual({ label: 'UN Security Council Consolidated List', value: '1 ship by flag' });
  });
});
