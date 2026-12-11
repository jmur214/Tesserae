/**
 * Orbits on the real bundled samples. Expected values are read by hand from
 * the sample files: the SOCRATES row for the ISS and SL-3 R/B
 * (packages/sources/samples/celestrak-socrates/sort-minRange.csv, line 402),
 * the catalogue rows for docked vehicles (ORBIT_TYPE DOC), and the radio list.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiApproaches, ApiAttentionList, ApiItem, ApiLaunches, ApiOrbitCatalog, ApiRadio, ApiReentries, ApiSpaceWeather } from '@tesserae/core';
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

/*
 * The Space screen. Expected values are read from the SWPC and Launch
 * Library samples: noaa-scales.json, 3-day-forecast.txt, alerts.json,
 * the real-time solar wind and GOES files, upcoming.json and previous.json.
 */
describe('space screen API on the bundled samples', () => {
  it('gives NOAA’s scales, forecast and the forecasters’ own reasoning', async () => {
    const w = await get<ApiSpaceWeather>('/api/space/weather');
    expect(w.observedAt).toBe('2026-12-11T20:02:00.000Z');
    expect(w.scales.map((x) => `${x.scale}${x.level}`)).toEqual(['R0', 'S0', 'G0']);
    // Level 0 states no effects: none are invented for it.
    expect(w.scales.every((x) => x.effect === null)).toBe(true);
    expect(w.scales.find((x) => x.scale === 'G')!.rationale).toBe(
      'No G1 (Minor) or greater geomagnetic storms are expected. No significant transient or recurrent solar wind features are forecast.',
    );
    expect(w.scales.find((x) => x.scale === 'R')!.rationale).toBe('There is a slight chance for R1-R2 (Minor-Moderate) radio blackouts through 13 Dec.');
    expect(w.forecast.map((f) => f.rMinorPct)).toEqual([20, 15, 15]);
    expect(w.forecast.map((f) => f.sPct)).toEqual([1, 1, 1]);
    expect(w.forecastIssued).toBe('2026-12-11T12:30:00.000Z');
    expect(w.basis?.mode).toBe('sample');
  });

  it('quotes NOAA’s stated effects word for word, for every level of every scale', async () => {
    const w = await get<ApiSpaceWeather>('/api/space/weather');
    expect(w.effects.levels).toHaveLength(15);
    const g1 = w.effects.levels.find((e) => e.scale === 'G' && e.level === 1)!;
    expect(g1.effects.find((x) => x.area === 'Spacecraft operations')!.text).toBe('Minor impact on satellite operations possible.');
    // The same words NOAA put in its own alert of 1 December (WATA20, serial 1141).
    const watch = JSON.parse(readFileSync(join(import.meta.dirname, '../../../packages/sources/samples/swpc/alerts.json'), 'utf8')) as { message: string }[];
    expect(watch.some((a) => a.message.includes('Spacecraft - Minor impact on satellite operations possible.'))).toBe(true);
    const r3 = w.effects.levels.find((e) => e.scale === 'R' && e.level === 3)!;
    expect(r3.measure).toBe('X1 (10⁻⁴)');
    expect(w.effects.source.url).toBe('https://www.swpc.noaa.gov/noaa-scales-explanation');
  });

  it('gives the conditions behind the scales with their own times, and NOAA’s messages with stated impacts', async () => {
    const w = await get<ApiSpaceWeather>('/api/space/weather');
    expect(w.conditions.map((c) => [c.key, c.value])).toEqual([
      ['wind', '437 km/s'],
      ['bz', '+3.2 nT'],
      ['xray', 'B3.9'],
      // 0.2198 pfu at 19:55 in the sample, to two significant figures.
      ['protons', '0.22 pfu'],
    ]);
    for (const c of w.conditions) expect(c.time).toBeTruthy();
    expect(w.alerts).toHaveLength(9);
    expect(w.alerts[0]!.issued).toBe('2026-12-11T09:48:23.803Z');
    const warn = w.alerts.find((a) => a.code === 'WARK04')!;
    expect(warn.impacts).toEqual([
      'Area of impact primarily poleward of 65 degrees Geomagnetic Latitude.',
      'Induced Currents - Weak power grid fluctuations can occur.',
      'Aurora - Aurora may be visible at high latitudes such as Canada and Alaska.',
    ]);
    expect(w.kp?.series.length).toBeGreaterThan(50);
  });

  it('lists launches to come without the ones that have already flown, and recent ones newest first', async () => {
    const l = await get<ApiLaunches>('/api/space/launches');
    expect(l.upcoming.some((x) => ['Success', 'Failure', 'Partial Failure'].includes(x.status.abbrev))).toBe(false);
    expect(l.upcoming[0]!.name).toBe('Electron | BlackSky Gen-3 6');
    expect(l.upcoming[0]!.netPrecision).toBe('Hour');
    expect(l.recent[0]!.name).toBe('Falcon 9 Block 5 | NROL-53');
    const nets = l.recent.map((x) => x.net);
    expect(nets).toEqual([...nets].sort().reverse());
    expect(l.upcoming[0]!.subjectId).toMatch(/^launch:/);
  });

  it('gives the pass planner the held elements and the time they were obtained', async () => {
    const r = await get<ApiRadio>('/api/orbit/radio');
    expect(r.elementsObtained).toBe('2026-12-11T18:31:23.000Z');
    const iss = r.targets.find((t) => t.noradId === 25544)!;
    expect(iss.mean?.epochText).toBe('2026-12-11T10:52:33.963168');
    expect(r.targets.filter((t) => t.mean === null).map((t) => t.name)).toEqual([]);
  });
});
