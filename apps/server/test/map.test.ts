/**
 * M5 map layers on the real bundled samples. The expected counts were
 * worked out separately, in Python, straight from the sample files
 * (scripts are not part of the app): C2IntelFeeds lists 206 distinct IPv4
 * addresses across its two lists, which the server-country subset places
 * in 28 countries, China 79, Singapore 26, United States 24, Hong Kong 24;
 * the GDELT file holds 219 located material-conflict events at 90 places
 * (32 placed only at a country); Launch Library lists 27 upcoming launches
 * with no outcome yet, from 13 pads; GDACS's feed holds 76 alerts, 4 of
 * them current or ended within 30 days of capture.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapLayer, type IntelReader } from '@tesserae/analysis';
import type { ApiMapLayer, ApiMapLayers } from '@tesserae/core';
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
  const clock = new Date('2026-12-16T18:30:00Z');
  app = await buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => clock });
}, 60_000);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

async function layer(id: string): Promise<ApiMapLayer> {
  const res = await app.inject(`/api/map/layers/${id}`);
  expect(res.statusCode, id).toBe(200);
  return res.json<ApiMapLayer>();
}

describe('map layers', () => {
  it('lists every layer with its method and sources before any data is read', async () => {
    const res = await app.inject('/api/map/layers');
    const info = res.json<ApiMapLayers>();
    expect(info.layers.map((l) => l.id)).toEqual(['quakes', 'hazards', 'hazards-year', 'conflict', 'launches', 'outages', 'c2']);
    for (const l of info.layers) {
      expect(l.method.length, l.id).toBeGreaterThan(0);
      expect(l.sources.length, l.id).toBeGreaterThan(0);
    }
    expect(info.layers.find((l) => l.id === 'c2')!.sources.map((s) => s.id)).toEqual(['c2intel-feeds', 'ip-country']);
    expect(info.basemap.notes.join(' ')).toMatch(/de facto/);
    expect((await app.inject('/api/map/layers/nope')).statusCode).toBe(404);
  });

  it('places command-and-control addresses by estimated country, from stored lists only', async () => {
    const c2 = await layer('c2');
    expect(c2.state).toBe('shown');
    expect(c2.bases.map((b) => b.sourceId)).toEqual(['c2intel-feeds', 'ip-country']);
    expect(c2.bases.every((b) => b.mode === 'sample')).toBe(true);
    expect(c2.countries).toHaveLength(28);
    expect(c2.countries.reduce((n, c) => n + c.value, 0)).toBe(206);
    expect(c2.countries.slice(0, 4).map((c) => [c.iso2, c.value])).toEqual([
      ['CN', 79],
      ['SG', 26],
      ['US', 24],
      ['HK', 24],
    ]);
    const cn = c2.countries[0]!;
    expect(cn.step).toBe(5);
    expect(cn.members).toHaveLength(25);
    expect(cn.more).toBe(54);
    // Addresses are defanged, and lead to a dossier inside Tesserae, never to the address.
    for (const m of cn.members) {
      expect(m.label).toMatch(/^\d+\[\.\]\d+\[\.\]\d+\[\.\]\d+$/);
      expect(m.href).toMatch(/^\/investigate\?q=ip%3A/);
    }
    expect(c2.notes.join(' ')).toMatch(/estimate/);
    expect(contacted).toEqual([]);
  });

  it('draws news-coded conflict per place and says which marks are only a country', async () => {
    const c = await layer('conflict');
    expect(c.state).toBe('shown');
    expect(c.points).toHaveLength(90);
    expect(c.points.reduce((n, p) => n + Math.max(1, p.members.length), 0)).toBe(219);
    const countryOnly = c.points.filter((p) => p.placed === 'country');
    expect(countryOnly.reduce((n, p) => n + Math.max(1, p.members.length), 0)).toBe(32);
    expect(countryOnly.every((p) => p.label.endsWith('(country only)'))).toBe(true);
    expect(c.points.every((p) => p.severity === null)).toBe(true);
    expect(c.summary).toMatch(/newest 15 minutes/);
    expect(c.notes.join(' ')).toMatch(/not verified/);
  });

  it('groups upcoming launches by pad', async () => {
    const l = await layer('launches');
    expect(l.points).toHaveLength(13);
    expect(l.points.reduce((n, p) => n + Math.max(1, p.members.length), 0)).toBe(27);
    expect(l.summary).toBe('27 upcoming launches from 13 pads, the first no earlier than 12 Dec 2026.');
    // A pad Launch Library does not name is placed at its site, and says so.
    expect(l.points.filter((p) => p.label.endsWith('pad not named')).every((p) => p.placed === 'area')).toBe(true);
  });

  it('splits GDACS alerts into current and earlier, and marks area hazards', async () => {
    const now = await layer('hazards');
    const year = await layer('hazards-year');
    expect(now.points).toHaveLength(4);
    expect(year.points).toHaveLength(72);
    expect(now.notes.join(' ')).toMatch(/72 earlier alerts/);
    // Earthquakes and volcanoes are points; floods, cyclones, fires and droughts stand for an area.
    for (const p of [...now.points, ...year.points]) expect(p.placed).toBe(/event:gdacs:(EQ|VO)-/.test(p.id) ? 'point' : 'area');
    expect([...now.points, ...year.points].some((p) => / , |, ,/.test(p.detail ?? ''))).toBe(false);
  });

  it('draws every earthquake held, at its epicentre', async () => {
    const q = await layer('quakes');
    expect(q.points).toHaveLength(121);
    expect(q.points.every((p) => p.placed === 'point' && p.open === p.id)).toBe(true);
    expect(q.summary).toBe('121 earthquakes from 16 Nov 2026 to 11 Dec 2026.');
  });

  it('says plainly that outage data is not held on a fresh copy', async () => {
    const o = await layer('outages');
    expect(o.state).toBe('not-held');
    expect(o.countries).toEqual([]);
    expect(o.notes.join(' ')).toMatch(/pnpm capture ioda/);
  });

  it('returns a failed layer, with the reason, when building one breaks', () => {
    const broken = new Proxy({} as IntelReader, {
      get: () => () => {
        throw new Error('store unavailable');
      },
    });
    const ctx = {
      r: broken,
      watched: new Set<string>(),
      since: null,
      countryName: () => null,
      infra: () => {
        throw new Error('index unavailable');
      },
      countries: () => {
        throw new Error('index unavailable');
      },
    };
    for (const id of ['quakes', 'c2'] as const) {
      const l = mapLayer(ctx, id);
      expect(l.state).toBe('failed');
      expect(l.points).toEqual([]);
      expect(l.notes.length).toBe(1);
    }
  });
});
