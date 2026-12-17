/**
 * Sentinel-2 at a place. The looks stored with three replays are made
 * again, offline, from the bytes captured for them (listings, tile
 * information and classification blocks as received; the pictures as
 * made when captured). The live path is tested by serving the same
 * captured answers through the egress gateway, true colour excepted.
 */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ApiLook, ApiLookStored } from '@tesserae/core';
import { S2_HOST, S2_TEXT_KEY, SOURCES, readPngHeader, type S2ViewMeta } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { createGateway } from '../src/gateway';
import { REPLAYS_DIR } from '../src/replays';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
beforeAll(() => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
});
afterAll(() => {
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

const open: Stores[] = [];
const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
  while (open.length) open.pop()!.close();
});

interface Captured {
  url: string;
  start?: number;
  end?: number;
  total?: number | null;
  body: string;
}
const captured = (replayId: string) => JSON.parse(gunzipSync(readFileSync(join(REPLAYS_DIR, replayId, 'look', 'captured.json.gz'))).toString('utf8')) as Captured[];

async function setup(gateway: ReturnType<typeof createGateway> | null = null) {
  const stores = memoryStores();
  open.push(stores);
  const repos = reposFor(stores);
  const app = await buildApp({ config: readConfig({ ...(gateway ? {} : { TESSERAE_OFFLINE: '1' }), TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => new Date('2026-12-17T12:00:00Z') });
  apps.push(app);
  return app;
}

describe('looks stored with the replays', () => {
  it('lists the three, newest first, each with a picture, and says the archive cannot be asked offline', async () => {
    const app = await setup();
    const body = (await app.inject('/api/imagery/looks')).json<{ stored: ApiLookStored[]; live: string; learns: string }>();
    expect(body.live).toBe('offline');
    expect(body.learns).toMatch(/Amazon/);
    expect(body.stored.map((s) => [s.replayId, s.km])).toEqual([
      ['bandar-abbas-2025', 5],
      ['toropets-2024', 10],
      ['beirut-2020', 5],
    ]);
    for (const s of body.stored) {
      expect(s.thumbnail).toMatch(new RegExp(`^/api/imagery/looks/${s.replayId}/S2[A-D]_\\w+_L2A-${s.km}km\\.png$`));
      expect((await app.inject(s.thumbnail!)).headers['content-type']).toBe('image/png');
    }
  });

  it('shows Shahid Rajaee before, the day after (called 99.9% cloud: the smoke), and the first clear pass after', async () => {
    const app = await setup();
    const look = (await app.inject('/api/imagery/looks/bandar-abbas-2025')).json<ApiLook>();
    expect(look).toMatchObject({ mode: 'sample', tile: '40RDR', km: 5, at: '2025-04-26T22:56:00.000Z', missing: null });
    expect(look.stored?.replayId).toBe('bandar-abbas-2025');
    expect(look.picks.map((p) => [p.role, p.scene, p.clear])).toEqual([
      ['before', 'S2C_40RDR_20250422_0_L2A', true],
      ['after', 'S2B_40RDR_20250427_0_L2A', false],
      ['clear-after', 'S2C_40RDR_20250502_0_L2A', true],
    ]);
    const after = look.scenes.find((s) => s.id === 'S2B_40RDR_20250427_0_L2A')!;
    expect(after.obscured).toBeGreaterThan(0.99);
    expect(after.data).toBe(1);
    expect(look.credit).toBe('Contains modified Copernicus Sentinel data 2025, processed by ESA; read from Element 84’s cloud-optimised archive on AWS.');
    expect(look.notes.join(' ')).toContain('often calls smoke, dust, haze');
    expect(look.widths).toEqual([5]);
    // What the capture read, true colour included, not what replaying it reads.
    expect(look.requests).toBe(25);
    expect(look.bytesRead).toBeGreaterThan(15_000_000);
    for (const p of look.picks) {
      const v = p.view!;
      expect(v).toMatchObject({ scene: p.scene, km: 5, size: 512, pixelM: 10, epsg: 32640 });
      expect(Math.abs(v.placePx.x - 256)).toBeLessThanOrEqual(0.5);
      expect(v.bytesRead).toBeGreaterThan(0);
    }
  });

  it('serves each picture with the record of where it came from, and nothing else from the folder', async () => {
    const app = await setup();
    const look = (await app.inject('/api/imagery/looks/beirut-2020')).json<ApiLook>();
    const res = await app.inject(look.picks[0]!.view!.url);
    expect(res.statusCode).toBe(200);
    const png = readPngHeader(res.rawPayload);
    expect([png.width, png.height, png.channels]).toEqual([512, 512, 4]);
    const meta = JSON.parse(png.text[S2_TEXT_KEY]!) as S2ViewMeta;
    expect(meta.scene).toBe(look.picks[0]!.scene);
    expect(meta.url.startsWith(`https://${S2_HOST}/`) && meta.url.endsWith(`/${meta.scene}/TCI.tif`)).toBe(true);
    expect(meta.ranges.length).toBeGreaterThan(0);
    expect(meta.ranges.every((r) => r.end > r.start && /^[0-9a-f]{64}$/.test(r.sha256))).toBe(true);
    expect(meta.credit).toContain('Copernicus Sentinel data 2020');
    for (const bad of ['/api/imagery/looks/beirut-2020/look.json', '/api/imagery/looks/beirut-2020/captured.json.gz', '/api/imagery/looks/beirut-2020/..%2Freplay.json', '/api/imagery/looks/..%2Fbeirut-2020/x.png', '/api/imagery/looks/nowhere']) {
      expect((await app.inject(bad)).statusCode).toBe(404);
    }
  });

  it('passes over the pass that missed 11% of the view at Toropets, and the one that missed it all', async () => {
    const app = await setup();
    const look = (await app.inject('/api/imagery/looks/toropets-2024')).json<ApiLook>();
    expect(look.picks.map((p) => [p.role, p.scene])).toEqual([
      ['before', 'S2B_36VVH_20240914_0_L2A'],
      ['after', 'S2A_36VVH_20240919_0_L2A'],
    ]);
    const stripe = look.scenes.find((s) => s.id === 'S2A_36VVH_20240916_1_L2A')!;
    expect(stripe.data).toBeCloseTo(0.886, 2);
    expect(stripe.clear).toBe(false);
    expect(look.scenes.find((s) => s.id === 'S2B_36VVH_20240918_0_L2A')!.data).toBe(0);
    expect(look.picks.every((p) => p.view!.noData === 0)).toBe(true);
  });

  it('refuses a live look offline, after checking what was asked', async () => {
    const app = await setup();
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/imagery/look', payload });
    expect((await post({ lat: 91, lon: 0 })).statusCode).toBe(400);
    expect((await post({ lat: 27, lon: 56, km: 7 })).statusCode).toBe(400);
    expect((await post({ lat: 27, lon: 56, at: 'yesterday' })).statusCode).toBe(400);
    const res = await post({ lat: 27.12, lon: 56.07 });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: 'offline' });
    expect((await app.inject({ method: 'POST', url: '/api/imagery/look/view', payload: { lat: 27.12, lon: 56.07, km: 5, scene: 'S2B_40RDR_20250427_0_L2A' } })).statusCode).toBe(503);
  });
});

describe('a live look', () => {
  it('asks nothing while local-only is on; then reads only the archive, by range, and chooses as the stored look did', async () => {
    const answers = captured('bandar-abbas-2025');
    const asked: { url: string; range: string | null }[] = [];
    const gateway = createGateway({
      fetchImpl: (async (url: string | URL, init?: { headers?: Record<string, string> }) => {
        const u = String(url);
        const range = init?.headers?.range ?? null;
        asked.push({ url: u, range });
        // True colour is not captured (200 to 320 MB a file): here the archive refuses it.
        if (u.endsWith('/TCI.tif')) return new Response('', { status: 404 });
        const m = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
        const a = answers.find((x) => x.url === u && (m ? x.start === Number(m[1]) && x.end === Number(m[2]) + 1 : x.start === undefined));
        if (!a) return new Response('', { status: 404 });
        const body = Buffer.from(a.body, 'base64');
        return m
          ? new Response(body, { status: 206, headers: { 'content-range': `bytes ${m[1]}-${m[2]}/${a.total ?? '*'}` } })
          : new Response(body, { status: 200, headers: { 'content-type': u.includes('list-type') ? 'application/xml' : 'application/json' } });
      }) as never,
    });
    const app = await setup(gateway);
    const post = () => app.inject({ method: 'POST', url: '/api/imagery/look', payload: { lat: 27.12, lon: 56.07, at: '2025-04-26T22:56:00Z', km: 5, title: 'Shahid Rajaee' } });

    expect((await app.inject('/api/imagery/looks')).json<{ live: string }>().live).toBe('local-only');
    const refused = await post();
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'local-only' });
    expect(asked).toEqual([]);

    await app.inject({ method: 'PUT', url: '/api/privacy/local-only', payload: { localOnly: false } });
    const res = await post();
    expect(res.statusCode).toBe(200);
    const look = res.json<ApiLook>();
    expect(look).toMatchObject({ mode: 'live', stored: null, title: 'Shahid Rajaee', tile: '40RDR', widths: [5, 10, 20] });
    expect(look.picks.map((p) => [p.role, p.scene, p.clear])).toEqual([
      ['before', 'S2C_40RDR_20250422_0_L2A', true],
      ['after', 'S2B_40RDR_20250427_0_L2A', false],
      ['clear-after', 'S2C_40RDR_20250502_0_L2A', true],
    ]);
    // A picture that could not be read is said so, not made up.
    expect(look.picks.every((p) => p.view === null)).toBe(true);
    expect(look.notes.filter((n) => n.includes('could not be made'))).toHaveLength(3);
    expect(asked.every((a) => new URL(a.url).host === S2_HOST)).toBe(true);
    expect(asked.filter((a) => a.url.endsWith('.tif')).every((a) => a.range !== null)).toBe(true);
    expect(look.requests).toBe(asked.length);

    // Asked again within ten minutes, the same look is given without reading again.
    const before = asked.length;
    expect((await post()).json<ApiLook>().obtainedAt).toBe(look.obtainedAt);
    expect(asked.length).toBe(before);
  });
});
