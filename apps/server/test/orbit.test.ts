/**
 * Orbits on the real bundled samples. Expected values are read by hand from
 * the sample files: the SOCRATES row for the ISS and SL-3 R/B
 * (packages/sources/samples/celestrak-socrates/sort-minRange.csv, line 402),
 * the catalogue rows for docked vehicles (ORBIT_TYPE DOC), and the radio list.
 */
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiApproaches, ApiAttentionList, ApiItem, ApiOrbitCatalog, ApiRadio, ApiReentries } from '@tesserae/core';
import { SOURCES } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const clock = new Date('2026-12-11T23:00:00Z');
  app = await buildApp({ config: readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway: null, now: () => clock });
}, 60_000);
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

/** Screening runs in the background; poll until it settles. */
async function settled(): Promise<ApiApproaches> {
  for (let i = 0; i < 300; i++) {
    const a = await get<ApiApproaches>('/api/orbit/approaches');
    if (a.screening.status !== 'running') return a;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('screening did not finish');
}

describe('orbit API on the bundled samples', () => {
  it('sends the whole held catalogue compactly, gzipped when asked', async () => {
    const res = await app.inject({ url: '/api/orbit/catalog', headers: { 'accept-encoding': 'gzip' } });
    expect(res.headers['content-encoding']).toBe('gzip');
    const cat = JSON.parse(gunzipSync(res.rawPayload).toString('utf8')) as ApiOrbitCatalog;
    expect(cat.count).toBe(cat.rows.length);
    expect(cat.count).toBeGreaterThan(16_000);
    expect(cat.crewed).toEqual([25544, 48274]);
    const iss = cat.rows.find((r) => r[0] === 25544)!;
    const f = (k: string) => iss[cat.fields.indexOf(k)];
    // The newest epoch of the groups that carry the ISS, with its microseconds.
    expect(f('epoch')).toBe('2026-12-11T10:52:33.963168');
    expect(f('type')).toBe('PAY');
    expect(f('owner')).toBe('ISS');
    // Debris fetched singly for the close-approach cross-check is held too.
    expect(cat.rows.some((r) => r[0] === 12465 && r[cat.fields.indexOf('group')] === 'conjunction-objects')).toBe(true);
  });

  it('reads CelesTrak’s list against its own figure, without merging them', async () => {
    const a = await get<ApiApproaches>('/api/orbit/approaches');
    const first = a.socrates!.items[0]!;
    expect(first.why).toBe('crewed');
    expect([first.a.noradId, first.b.noradId]).toEqual([25544, 12465]);
    expect(first.tca).toBe('2026-12-15T15:30:51.166Z');
    expect(first.rangeKm).toBe(0.303);
    expect(first.speedKmS).toBe(14.008);
    // Elements 4.9 and 5.1 days old at that moment, by SOCRATES's own DSE columns.
    expect(first.a.elementsEpoch).toBe(new Date(Date.parse('2026-12-15T15:30:51.166Z') - 5.096 * 86_400_000).toISOString());
    // Ours starts from newer elements, so it differs; a few km and seconds is SGP4's reach over four days.
    expect(first.ours).not.toBeNull();
    expect(Math.abs(Date.parse(first.ours!.tca) - Date.parse(first.tca))).toBeLessThan(5_000);
    expect(first.ours!.missKm).toBeLessThan(5);
    expect(first.ours!.speedKmS).toBeCloseTo(14.0, 1);
    // Held to the microsecond, not rounded to the second.
    expect(first.ours!.tca).toMatch(/\.\d{6}Z$/);
  });

  it('screens the crewed stations and tells docked vehicles from approaches', async () => {
    const a = await settled();
    const s = a.screening;
    expect(s.status).toBe('ready');
    expect(s.window).toEqual({ from: '2026-12-11T18:31:23.000Z', to: '2026-12-14T18:31:23.000Z' });
    const co = new Map(s.coLocated.map((c) => [c.secondary.noradId, c]));
    // Docked by the catalogue's own ORBIT_TYPE DOC rows.
    for (const id of [100057, 68837, 100712, 100882, 101527, 36086, 69049, 101512]) {
      expect(co.get(id), String(id)).toBeDefined();
      expect(co.get(id)!.catalogueDocked, String(id)).toBe(true);
    }
    // Progress MS-36 rides with the ISS by its elements, but the catalogue still records it as free-flying.
    expect(co.get(101457)?.catalogueDocked).toBe(false);
    expect(s.approaches.some((x) => co.has(x.secondary.noradId))).toBe(false);
    expect(s.gaps.join(' ')).toMatch(/Manoeuvres are not detected/);
  }, 120_000);

  it('lists recent re-entries from the catalogue and low orbits without inventing dates', async () => {
    const re = await get<ApiReentries>('/api/orbit/reentries');
    const cz = re.recent.find((x) => x.noradId === 101513)!;
    expect(cz).toMatchObject({ name: 'CZ-2F R/B', type: 'R/B', decayDate: '2026-12-10', owner: { code: 'PRC', name: "People's Republic of China" } });
    expect(re.low.every((x) => x.perigeeKm < 250)).toBe(true);
    expect(re.lowNote).toMatch(/no re-entry date is estimated/);
  });

  it('ranks each frequency by its strongest evidence', async () => {
    const r = await get<ApiRadio>('/api/orbit/radio');
    const iss = r.targets.find((t) => t.noradId === 25544)!;
    const old = iss.downlinks.find((d) => d.hz === 145_825_000)!;
    // ARISS's dated status (APRS moved to 437.825) outranks the undated page and the database entry.
    expect(old.rank).toBe('operator');
    expect(old.inUse).toBe(false);
    expect(old.evidence[0]!.date).toBe('2026-11-24');
    const aprs = iss.downlinks.find((d) => d.hz === 437_825_000)!;
    expect(aprs.evidence.some((e) => e.kind === 'heard')).toBe(true);
    for (const t of r.targets) for (const d of t.downlinks) for (const e of d.evidence) expect(e.date ?? e.checkedOn, `${t.name} ${d.hz}`).toBeTruthy();
  });

  it('gives a satellite’s detail its elements, owner and approaches', async () => {
    const it = await get<ApiItem>('/api/items/sat:25544');
    const o = it.orbit!;
    expect(o.elements!.epochText).toBe('2026-12-11T10:52:33.963168');
    expect(o.elements!.omm.find(([k]) => k === 'EPOCH')![1]).toBe('2026-12-11T10:52:33.963168');
    expect(o.elements!.tle![0]).toMatch(/^1 25544U/);
    expect(o.elements!.perigeeKm).toBeGreaterThan(400);
    expect(o.owner).toEqual({ code: 'ISS', name: 'International Space Station' });
    expect(o.approaches.some((x) => x.b.noradId === 12465)).toBe(true);
    const gone = await get<ApiItem>('/api/items/sat:101513');
    expect(gone.orbit!.elements).toBeNull();
    expect(gone.orbit!.noElements).toMatch(/Re-entered on 2026-12-10/);
  });

  it('raises the ISS approach on the brief with both figures', async () => {
    const att = await get<ApiAttentionList>('/api/brief/attention');
    const item = att.items.find((x) => x.rule === 'crewed-approaches' && x.children.some((c) => c.subjectId === 'sat:12465'))!;
    expect(item.severity).toBe('elevated');
    expect(item.headline).toBe('International Space Station: SL-3 R/B (12465) predicted to pass 0.3 km away on 15 Dec');
    expect(item.reasons).toHaveLength(2);
    expect(item.reasons[0]!.basis.sourceId).toBe('celestrak-socrates');
    expect(item.reasons[1]!.basis.sourceId).toBe('celestrak-gp');
  });
});
