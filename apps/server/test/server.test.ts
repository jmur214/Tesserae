import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ApiSourceDetail, ApiSources } from '@tesserae/core';
import { EgressGateway, SOURCES, type DefinedSource } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { collectLive, ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { reposFor } from '../src/repos';

/** Loading every sample takes several seconds, and more under a parallel run: the allowance the other tests that load them all give. */
const ALL_SAMPLES = 60_000;

// Bundled samples only, as in CI and a fresh clone: local-only samples never reach these tests.
const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
beforeAll(() => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
});
afterAll(() => {
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

const open: Stores[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
});

function setup(env: Record<string, string> = {}) {
  const stores = memoryStores();
  open.push(stores);
  const config = { ...readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent', ...env }) };
  const repos = reposFor(stores);
  return { stores, config, repos, intel: repos.intel };
}

describe('configuration', () => {
  it('listens on loopback by default', () => {
    expect(readConfig({}).host).toBe('127.0.0.1');
  });

  it('refuses to listen beyond loopback without a passphrase', () => {
    expect(() => readConfig({ TESSERAE_HOST: '0.0.0.0' })).toThrow(/TESSERAE_PASSPHRASE/);
    expect(readConfig({ TESSERAE_HOST: '0.0.0.0', TESSERAE_PASSPHRASE: 'long enough phrase' }).host).toBe('0.0.0.0');
  });
});

describe('offline start', () => {
  it('loads every sample, and lists every source as sample or not yet captured', async () => {
    const { stores, config, repos } = setup();
    const report = ingestSamples(repos, SOURCES);
    expect(report.failed).toEqual([]);
    expect(report.ingested).toBeGreaterThan(30);

    // A second start loads nothing again.
    expect(ingestSamples(repos, SOURCES).ingested).toBe(0);

    const app = await buildApp({ config, stores, repos, sources: SOURCES, gateway: null });
    const res = await app.inject('/api/sources');
    expect(res.statusCode).toBe(200);
    const body = res.json<ApiSources>();
    expect(body.offline).toBe(true);
    expect(body.sources).toHaveLength(SOURCES.length);
    for (const s of body.sources) {
      if (s.id === 'cloudflare-radar') {
        expect(s.mode).toBe('none');
        expect(s.auth.configured).toBe(false);
        continue;
      }
      if (s.licence.redistribution !== 'bundled') {
        // Its captures may not be shared, so a clone has none until you capture your own.
        expect(s.mode, s.id).toBe('none');
        continue;
      }
      expect(s.mode, s.id).toBe('sample');
      for (const e of s.endpoints) {
        expect(e.sample, `${s.id}/${e.name}`).not.toBeNull();
        expect(e.scheduled).toBe(false);
      }
      expect(s.licence.name.length).toBeGreaterThan(3);
    }
    await app.close();
  }, ALL_SAMPLES);

  it('serves a source in detail with its traps and run ledger', async () => {
    const { stores, config, repos } = setup();
    ingestSamples(repos, SOURCES);
    const app = await buildApp({ config, stores, repos, sources: SOURCES, gateway: null });
    const res = await app.inject('/api/sources/celestrak-gp');
    const d = res.json<ApiSourceDetail>();
    expect(d.traps.some((t) => t.includes('100000'))).toBe(true);
    expect(d.runs.length).toBe(d.endpoints.length);
    expect(d.runs.every((r) => r.mode === 'sample' && r.outcome === 'ok')).toBe(true);
    expect((await app.inject('/api/sources/nope')).statusCode).toBe(404);
    await app.close();
  }, ALL_SAMPLES);
});

describe('security', () => {
  it('sends a policy that allows only the app’s own origin', async () => {
    const { stores, config, repos } = setup();
    const app = await buildApp({ config, stores, repos, sources: SOURCES, gateway: null });
    const res = await app.inject('/api/health');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/https?:/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    // The pass planner may ask this device for its location; no embedded page may, and nothing else is allowed.
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
    await app.close();
  });

  it('requires a passphrase session for the API when one is set', async () => {
    const { stores, config, repos } = setup({ TESSERAE_PASSPHRASE: 'correct horse battery' });
    const app = await buildApp({ config, stores, repos, sources: SOURCES, gateway: null });
    expect((await app.inject('/api/sources')).statusCode).toBe(401);
    expect((await app.inject('/api/health')).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/session', payload: { passphrase: 'wrong' } })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/session', payload: { passphrase: 'correct horse battery' } });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers['set-cookie']).split(';')[0]!;
    expect(String(ok.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await app.inject({ url: '/api/sources', headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/sources', headers: { cookie: cookie.slice(0, -2) + 'xx' } })).statusCode).toBe(401);
    await app.close();
  });
});

describe('failure containment', () => {
  it('records a failed live fetch and keeps the last good state', async () => {
    const { stores, config, repos, intel } = setup();
    ingestSamples(repos, SOURCES);
    const usgs = SOURCES.find((s) => s.manifest.id === 'usgs-earthquakes') as DefinedSource;
    const before = intel.state('usgs-earthquakes', 'm45-week');

    const gateway = new EgressGateway({
      env: {},
      fetchImpl: (async () => new Response('<html>Service Unavailable</html>', { status: 503 })) as never,
    });
    gateway.register(usgs.manifest, { 'earthquake.usgs.gov': { minIntervalMs: 0 } });
    const res = await collectLive(gateway, repos, usgs, usgs.endpoints[0]!);
    expect(res.ok).toBe(false);
    expect(intel.lastRun('usgs-earthquakes', 'm45-week')).toMatchObject({ mode: 'live', outcome: 'failed', http_status: 503 });
    expect(intel.state('usgs-earthquakes', 'm45-week')).toEqual(before);

    const app = await buildApp({ config: { ...config, offline: false }, stores, repos, sources: SOURCES, gateway });
    const s = (await app.inject('/api/sources')).json<ApiSources>().sources.find((x) => x.id === 'usgs-earthquakes')!;
    expect(s.endpoints[0]!.mode).toBe('sample');
    expect(s.endpoints[0]!.lastRun).toMatchObject({ outcome: 'failed' });
    await app.close();
  }, ALL_SAMPLES);

  it('never replaces state with an empty response from an endpoint that should not be empty', async () => {
    const { repos, intel } = setup();
    ingestSamples(repos, SOURCES);
    const usgs = SOURCES.find((s) => s.manifest.id === 'usgs-earthquakes') as DefinedSource;
    const before = intel.state('usgs-earthquakes', 'm45-week');
    const empty = JSON.stringify({ type: 'FeatureCollection', metadata: { generated: Date.now(), count: 0 }, features: [] });
    const gateway = new EgressGateway({ env: {}, fetchImpl: (async () => new Response(empty, { status: 200 })) as never });
    gateway.register(usgs.manifest, { 'earthquake.usgs.gov': { minIntervalMs: 0 } });
    await collectLive(gateway, repos, usgs, usgs.endpoints[0]!);
    expect(intel.lastRun('usgs-earthquakes', 'm45-week')).toMatchObject({ outcome: 'flagged', records: 0 });
    expect(intel.state('usgs-earthquakes', 'm45-week')).toEqual(before);
  }, ALL_SAMPLES);
});
