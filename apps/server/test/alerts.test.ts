/**
 * The standing rules against a real change: CISA's list of exploited
 * vulnerabilities as fetched on 18 December 2026 (a fixture, served as a
 * live fetch) after the bundled sample of 10 December. Between them CISA
 * added 38 entries, eight of them Mitel's. The bundled samples alone fire
 * nothing. No request leaves the test.
 */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ApiAlerts, ApiFinding, ApiMethods } from '@tesserae/core';
import { EgressGateway, SOURCES, type DefinedSource } from '@tesserae/sources';
import { AlertService, alertService } from '../src/alerts';
import { buildApp } from '../src/app';
import { collectLive, ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { StoreReader } from '../src/reader';
import { reposFor, type Repos } from '../src/repos';

const ALL_SAMPLES = 60_000;
const KEV = SOURCES.find((s) => s.manifest.id === 'cisa-kev') as DefinedSource;
const KEV_18_DEC = gunzipSync(readFileSync(join(import.meta.dirname, 'fixtures/kev-2026-12-18.json.gz')));
const MITEL = ['CVE-2026-146857', 'CVE-2026-146859', 'CVE-2026-146868', 'CVE-2026-146879', 'CVE-2026-146888', 'CVE-2026-155111', 'CVE-2026-155112', 'CVE-2026-155117'];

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

function setup(sources: readonly DefinedSource[] = [KEV]) {
  const stores = memoryStores();
  open.push(stores);
  const repos = reposFor(stores);
  expect(ingestSamples(repos, sources).failed).toEqual([]);
  const alerts = alertService({ repos, sources, gateway: null, offline: false });
  alerts.start();
  return { stores, repos, alerts };
}

/** CISA's catalog of 18 December 2026, answered by a gateway that reaches nothing else. */
async function fetchKevLive(repos: Repos) {
  const gateway = new EgressGateway({
    env: {},
    fetchImpl: (async (url: string) => {
      if (!String(url).startsWith('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json')) throw new Error(`no other request may leave this test: ${String(url)}`);
      return new Response(KEV_18_DEC, { status: 200, headers: { 'content-type': 'application/json', 'last-modified': 'Fri, 18 Dec 2026 19:46:52 GMT' } });
    }) as never,
  });
  gateway.register(KEV.manifest, { 'www.cisa.gov': { minIntervalMs: 0 } });
  const res = await collectLive(gateway, repos, KEV, KEV.endpoints[0]!);
  expect(res).toEqual({ ok: true });
}

describe('alerts from the change journal', () => {
  it('fires nothing from the bundled samples, even reading the whole journal with every rule on', () => {
    const { repos, alerts } = setup(SOURCES);
    expect(repos.fused.counts().journal).toBeGreaterThan(0);
    for (const id of ['watched', 'word', 'exploited', 'space-weather', 'finding'] as const) alerts.setRule(id, true);
    alerts.addWord('Mitel');
    alerts.addWord('Microsoft');
    // Read from the very first change, not from where the rules began.
    repos.user.setSetting('alerts.cursor', JSON.stringify({ id: 0, at: null }), new Date().toISOString());
    expect(alerts.check({ findings: true })).toBe(0);
    const list = alerts.list();
    expect(list.alerts).toEqual([]);
    expect(list.unread).toBe(0);
    expect(list.sampleOnly).toBe(true);
  }, ALL_SAMPLES);

  it('makes one alert with eight entries for a watch on “Mitel” when CISA adds eight of Mitel’s', async () => {
    const { repos, alerts } = setup();
    alerts.addWord('mitel');
    await fetchKevLive(repos);
    expect(alerts.check()).toBe(8);

    const list = alerts.list();
    expect(list.alerts).toHaveLength(1);
    const a = list.alerts[0]!;
    expect(a).toMatchObject({ rule: { id: 'word', version: 1, title: 'A word you watch' }, title: 'mitel', subjectId: null, read: false, level: 'elevated' });
    expect(a.entries.map((e) => e.subjectId).sort()).toEqual(MITEL.map((id) => `cve:${id}`));
    const e = a.entries.find((x) => x.subjectId === 'cve:CVE-2026-146888')!;
    expect(e.summary).toMatch(/^Added to CISA’s exploited list: Mitel /);
    expect(e.basis).toMatchObject({ sourceId: 'cisa-kev', sourceName: KEV.manifest.name, mode: 'live' });
    expect(e.basis.dataTime?.slice(0, 10)).toBe('2026-12-18');
    expect(list.unread).toBe(1);

    // Read once: the same changes never alert again.
    expect(alerts.check()).toBe(0);
    expect(alerts.markRead()).toBe(0);
  });

  it('puts a change under the first rule it meets, so it never shows twice', async () => {
    const { repos, alerts } = setup();
    alerts.addWord('Mitel');
    alerts.setRule('exploited', true);
    repos.user.watch('cve:CVE-2026-146888', 'cve', 'CVE-2026-146888', new Date().toISOString());
    await fetchKevLive(repos);
    expect(alerts.check()).toBe(38);

    const byRule = new Map(alerts.list().alerts.map((a) => [a.rule.id, a]));
    expect(byRule.get('watched')!.entries.map((x) => x.subjectId)).toEqual(['cve:CVE-2026-146888']);
    expect(byRule.get('watched')!.subjectId).toBe('cve:CVE-2026-146888');
    expect(byRule.get('word')!.entries).toHaveLength(7);
    // The other 30 additions, whatever the vendor.
    expect(byRule.get('exploited')!.entries).toHaveLength(30);
    expect(byRule.get('exploited')!.entries.every((x) => x.summary.startsWith('Added to CISA’s exploited list:'))).toBe(true);
  });

  it('fires nothing with the rules off', async () => {
    const { repos, alerts } = setup();
    alerts.addWord('Mitel');
    alerts.setRule('word', false);
    await fetchKevLive(repos);
    expect(alerts.check()).toBe(0);
    expect(alerts.rules().find((r) => r.id === 'word')).toMatchObject({ on: false, idle: null });
  });

  it('starts again from the newest change when the collected data is rebuilt', async () => {
    const { repos, alerts } = setup();
    alerts.addWord('Mitel');
    await fetchKevLive(repos);
    // A cursor that points at a change intel.db no longer holds.
    repos.user.setSetting('alerts.cursor', JSON.stringify({ id: 1, at: '1999-01-01T00:00:00.000Z' }), new Date().toISOString());
    expect(alerts.check()).toBe(0);
  });
});

describe('grouping', () => {
  /** Made-up changes, written straight into the journal: what a live fetch would have recorded. */
  function note(repos: Repos, at: string, cve: string, product: string) {
    repos.fused.db
      .prepare(
        `INSERT INTO journal (at, subject_id, subject_kind, subject_label, domain, source_id, mode, run_id, field, before, after, summary, significance)
         VALUES (?, ?, 'cve', ?, 'cyber', 'cisa-kev', 'live', 0, 'added', NULL, NULL, ?, 'elevated')`,
      )
      .run(at, `cve:${cve}`, `${product} test vulnerability`, `Added to CISA’s exploited list: ${product}.`);
  }

  it('holds what one rule found for one word within six hours, and starts a new alert after', () => {
    const { repos, alerts } = setup([]);
    alerts.addWord('Examplesoft');
    note(repos, '2026-12-18T01:00:00.000Z', 'CVE-2099-0001', 'Examplesoft Widget');
    note(repos, '2026-12-18T03:00:00.000Z', 'CVE-2099-0002', 'Examplesoft Gadget');
    note(repos, '2026-12-18T03:00:00.000Z', 'CVE-2099-0003', 'Examplesofts Gizmo');
    expect(alerts.check()).toBe(2);
    expect(alerts.markRead()).toBe(0);

    // Within six hours of the first: the same alert, unread again.
    note(repos, '2026-12-18T06:59:00.000Z', 'CVE-2099-0004', 'EXAMPLESOFT Sprocket');
    // After six hours: a new one.
    note(repos, '2026-12-18T07:01:00.000Z', 'CVE-2099-0005', 'Examplesoft Cog');
    expect(alerts.check()).toBe(2);
    const list = alerts.list().alerts;
    expect(list.map((a) => [a.firstAt, a.lastAt, a.entries.length, a.read])).toEqual([
      ['2026-12-18T07:01:00.000Z', '2026-12-18T07:01:00.000Z', 1, false],
      ['2026-12-18T01:00:00.000Z', '2026-12-18T06:59:00.000Z', 3, false],
    ]);
  });
});

describe('findings', () => {
  const piece = (mode: 'live' | 'sample', obtainedAt: string) => ({
    role: 'anchor' as const,
    kind: 'signatures' as const,
    counted: true,
    notCounted: null,
    label: 'test anchor',
    detail: null,
    subjectId: null,
    url: null,
    basis: { sourceId: 'usgs-earthquakes', sourceName: 'USGS', mode, dataTime: obtainedAt, obtainedAt, stale: false },
    time: obtainedAt,
    distanceKm: null,
    offsetSeconds: null,
    timing: null,
    baseRate: null,
    location: null,
    examples: [],
  });
  /** A made-up finding: only its shape matters here. */
  const finding = (id: string, mode: 'live' | 'sample', obtainedAt: string): ApiFinding => ({
    id: `finding:test:${id}`,
    corroboration: 'corroborated',
    label: 'Corroborated (2 kinds)',
    kinds: ['signatures', 'network'],
    headline: `Test finding ${id}`,
    says: 'consistent with',
    time: obtainedAt,
    location: { lat: 0, lon: 0 },
    place: null,
    rule: { id: 'test', version: 1, title: 'Test' },
    pieces: [piece(mode, obtainedAt), { ...piece(mode, obtainedAt), role: 'support', kind: 'network' }],
    notes: [],
  });

  it('fires once for a new finding from live data, never for one held before the rules started or one with a sample in it', () => {
    const stores = memoryStores();
    open.push(stores);
    const repos = reposFor(stores);
    let t = new Date('2026-12-18T12:00:00.000Z');
    let held: ApiFinding[] = [finding('before', 'live', '2026-12-18T11:00:00.000Z')];
    const alerts = new AlertService({ repos, reader: (at) => new StoreReader(repos, [], null, at, true), findings: () => held, now: () => t });
    alerts.start();
    expect(alerts.check({ findings: true })).toBe(0);

    t = new Date('2026-12-18T13:00:00.000Z');
    held = [...held, finding('sample', 'sample', '2026-12-18T12:30:00.000Z'), finding('new', 'live', '2026-12-18T12:30:00.000Z')];
    expect(alerts.check({ findings: true })).toBe(1);
    expect(alerts.check({ findings: true })).toBe(0);
    const [a] = alerts.list().alerts;
    expect(a).toMatchObject({ rule: { id: 'finding' }, title: 'Test finding new', subjectId: 'finding:test:new', level: 'elevated' });
    expect(a!.entries[0]!.summary).toBe('Corroborated (2 kinds), from physical signatures and network measurement.');
  });
});

describe('alert routes', () => {
  it('lists, switches rules, keeps words and marks read', async () => {
    const { stores, repos } = setup();
    const config = readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' });
    const app = await buildApp({ config, stores, repos, sources: [KEV], gateway: null });
    const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });

    let list = (await app.inject('/api/alerts')).json<ApiAlerts>();
    expect(list.rules.map((r) => [r.id, r.on, r.idle])).toEqual([
      ['watched', true, 'You watch nothing yet: use Watch on any item.'],
      ['word', true, 'No word is watched yet.'],
      ['exploited', false, null],
      ['space-weather', true, null],
      ['finding', true, null],
    ]);
    expect(list.alerts).toEqual([]);

    expect((await app.inject({ method: 'POST', url: '/api/alerts/words', ...json({ word: ' x ' }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/alerts/words', ...json({ word: '  Mitel  MiCollab ' }) })).json()).toMatchObject({ words: [{ word: 'Mitel MiCollab' }] });
    expect((await app.inject({ method: 'PUT', url: '/api/alerts/rules/exploited', ...json({ on: true }) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/api/alerts/rules/nonsense', ...json({ on: true }) })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: '/api/alerts/rules/word', ...json({ on: 'yes' }) })).statusCode).toBe(400);

    await fetchKevLive(repos);
    // The app made its own service: read through it as the scheduler would.
    alertService({ repos, sources: [KEV], gateway: null, offline: false }).check();
    list = (await app.inject('/api/alerts')).json<ApiAlerts>();
    expect(list.alerts.map((a) => [a.rule.id, a.title, a.entries.length])).toEqual([
      ['word', 'Mitel MiCollab', 8],
      ['exploited', 'Newly exploited vulnerabilities', 30],
    ]);
    expect((await app.inject('/api/alerts/unread')).json()).toEqual({ unread: 2 });
    expect((await app.inject({ method: 'POST', url: '/api/alerts/read', ...json({ ids: [list.alerts[0]!.id] }) })).json()).toEqual({ unread: 1 });
    expect((await app.inject({ method: 'POST', url: '/api/alerts/read', ...json({ ids: ['x'] }) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/alerts/read', ...json({}) })).json()).toEqual({ unread: 0 });
    expect((await app.inject({ method: 'DELETE', url: `/api/alerts/words/${encodeURIComponent('mitel micollab')}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: '/api/alerts/words/absent' })).statusCode).toBe(404);

    const methods = (await app.inject('/api/methods')).json<ApiMethods>();
    expect(methods.alertRules.map((r) => r.id)).toEqual(['watched', 'word', 'exploited', 'space-weather', 'finding']);
    expect(methods.alertMethod[0]).toMatch(/A stored sample never raises an alert/);
    await app.close();
  });
});

describe('the Alerts screen’s browser test', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the server’s own output for a watch on “Mitel” when CISA’s list of 18 December 2026 was fetched', async () => {
    // The time the fixture was fetched, so every time in the output is the real one.
    vi.useFakeTimers({ now: new Date('2026-12-18T20:42:06.000Z'), toFake: ['Date'] });
    const { repos, alerts } = setup();
    alerts.addWord('Mitel');
    await fetchKevLive(repos);
    expect(alerts.check()).toBe(8);
    await expect(`${JSON.stringify(alerts.list(), null, 2)}\n`).toMatchFileSnapshot('../../web/e2e/fixtures/alerts-mitel.json');
  });
});
