/**
 * M6 fusion on the real bundled samples, and the replays of documented
 * events from their captured files. The one finding the samples hold was
 * worked out by hand: NGA's HYDROPAC 627/26 warns of GNSS interference in
 * the Arabian Sea and Gulf of Oman, in force from 3 March 2026 and still
 * listed on 15 December; adsb.lol's archive for 15 December has three
 * cells over 10% of at least 10 aircraft within 25 km of its area's edge
 * (78 of 649 at 102 km from the warning's own position, 3 of 18 at 113 km,
 * 17 of 21 at 137 km), distances measured from the warning's first
 * coordinate, as a separate script did. No other rule has what it needs:
 * the bundled news is one 15-minute file, and no outage data is bundled.
 *
 * The Beirut replay was checked the same way, by a separate script over
 * the 769 raw GDELT files fetched apart from the capture: 725 located
 * material-conflict events within 25 km were added in the 24 hours from
 * 15:08:18 UTC on 4 August 2020, against 38, 41, 14, 8, 23, 19 and 21 in
 * the 24-hour spans before it (most 41, median 21). For the Sparks control,
 * the same count over its kept rows gives 3 in the 24 hours after the
 * explosion-typed event of 14 December 2026, against 0, 0, 0, 0, 0, 3 and
 * 0 before: no surge.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiAttentionList, ApiFindings, ApiItem, ApiMapLayer, ApiMethods, ApiReplays } from '@tesserae/core';
import { SOURCES, type EgressGateway } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const FINDING = 'finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26';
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

describe('findings from the bundled samples', () => {
  it('finds the warned interference off Fujairah, and only that', async () => {
    const out = await get<ApiFindings>('/api/findings');
    expect(out.findings.map((f) => f.id)).toEqual([FINDING]);
    const f = out.findings[0]!;
    expect(f.label).toBe('Corroborated (2 kinds)');
    expect(f.kinds).toEqual(['published', 'signals']);
    expect(f.says).toMatch(/consistent with/);
    const supports = f.pieces.filter((p) => p.role === 'support');
    expect(supports.map((p) => p.distanceKm)).toEqual([102, 113, 137]);
    expect(supports.map((p) => p.label)).toEqual([
      '12% of 649 aircraft reported position accuracy dropping from good to poor',
      '17% of 18 aircraft reported position accuracy dropping from good to poor',
      '81% of 21 aircraft reported position accuracy dropping from good to poor',
    ]);
    expect(supports.every((p) => p.counted && p.timing === 'on 15 Dec 2026 (UTC day), while the warning was in force')).toBe(true);
    expect(f.pieces[0]!.baseRate).toMatch(/cannot be told from what is held: 1 archive day/);
    expect(out.examined.map((e) => [e.rule, e.anchors, e.findings])).toEqual([
      ['gnss-warning', 1, 1],
      ['explosion', 59, 0],
      ['strong-earthquake', 11, 0],
      ['fire', 19_739, 0],
    ]);
    expect(out.examined[2]!.reasons).toEqual([{ text: 'No internet outage data is held.', count: 11 }]);
    // Two days of hotspots are bundled: too few to tell a new fire from one that recurs.
    expect(out.examined[3]!.reasons).toEqual([{ text: 'Whether hotspots recur here is unknown: fewer than 30 of the 60 days before are held.', count: 19_739 }]);
    expect(out.notes.join(' ')).toMatch(/one 15-minute file only/);
    expect(out.notes.join(' ')).toMatch(/Thermal hotspots are held for 2 days \(15 Dec 2026 to 16 Dec 2026\)/);
    expect(out.rules.map((r) => `${r.id} v${r.version}`)).toEqual(['gnss-warning v1', 'explosion v2', 'strong-earthquake v1', 'fire v1']);
    expect(out.bases.every((b) => b.mode === 'sample')).toBe(true);
  });

  it('opens the finding as an item, and puts it on the brief and the map', async () => {
    const item = await get<ApiItem>(`/api/items/${encodeURIComponent(FINDING)}`);
    expect(item.kind).toBe('finding');
    expect(item.finding!.id).toBe(FINDING);
    expect(item.severity).toBe('elevated');
    expect((await app.inject(`/api/items/${encodeURIComponent('finding:gnss-warning:nope')}`)).statusCode).toBe(404);

    const brief = await get<ApiAttentionList>('/api/brief/attention');
    const raised = brief.items.find((i) => i.rule === 'fusion')!;
    expect(raised.headline).toBe('GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured: corroborated (2 kinds)');
    expect(raised.evidenceKinds).toEqual(['published', 'signals']);

    const layer = await get<ApiMapLayer>('/api/map/layers/findings');
    expect(layer.state).toBe('shown');
    expect(layer.points.map((p) => p.open)).toEqual([FINDING]);

    const methods = await get<ApiMethods>('/api/methods');
    expect(methods.rules.some((r) => r.id === 'fusion')).toBe(true);
  });
});

describe('replays of documented events and controls', () => {
  it('finds what happened at Beirut, and nothing at the controls', async () => {
    const out = await get<ApiReplays>('/api/replays');
    expect(out.notes).toEqual([]);
    expect(out.replays.map((r) => [r.id, r.passed])).toEqual([
      ['beirut-2020', true],
      ['toropets-2024', true],
      ['bandar-abbas-2025', true],
      ['control-punjab-2025', true],
      ['control-vanuatu-2026', true],
      ['control-sparks-2026', true],
    ]);
    const beirut = out.replays[0]!;
    expect(beirut.findings).toHaveLength(1);
    const f = beirut.findings[0]!;
    expect(f.id).toBe('replay:beirut-2020:finding:explosion:event:usgs-earthquakes:us6000b9bx');
    expect(f.kinds).toEqual(['signatures', 'published']);
    expect(f.pieces.every((p) => p.subjectId === null)).toBe(true);
    const surge = f.pieces.find((p) => p.kind === 'published')!;
    expect(surge.label).toBe('725 news-coded conflict events within 25 km in the 24 hours after');
    expect(surge.baseRate).toBe('At most 41 in any 24 hours of the 7 days before; 21 in a typical 24 hours.');
    expect(f.pieces[0]!.baseRate).toBe('Explosion-typed events within 10 km on 0 days of the 30 days before.');
    expect(beirut.provenance.map((p) => p.sourceId)).toEqual(['usgs-earthquakes', 'gdelt-events']);

    const item = await get<ApiItem>(`/api/items/${encodeURIComponent(f.id)}`);
    expect(item.kindLabel).toBe('Finding, replayed from history');

    const sparks = out.replays.find((r) => r.id === 'control-sparks-2026')!;
    expect(sparks.findings).toEqual([]);
    expect(sparks.examined[0]!.without[0]!.reasons).toEqual(['No news surge: 3 news-coded conflict events within 25 km in the 24 hours after, against at most 3 in any 24 hours of the 7 days before.', 'No thermal hotspot data is held.']);

    const toropets = out.replays.find((r) => r.id === 'toropets-2024')!;
    expect(toropets.findings.map((x) => [x.headline, x.kinds])).toEqual([['New fire, Russia', ['imagery', 'published', 'signatures']]]);
    const fire = toropets.findings[0]!;
    expect(fire.pieces[0]!.label).toBe('147 thermal hotspots in 26 places of about 1 km, at 56.51° N, 31.70° E');
    expect(fire.pieces[0]!.baseRate).toBe('Hotspots within 3 km on 0 of the 60 days before. None within 3 km the day before.');
    expect(fire.pieces.filter((p) => p.kind === 'signatures')).toHaveLength(3);
    expect(toropets.provenance.map((p) => p.sourceId).sort()).toEqual(['emsc', 'firms', 'gdelt-events']);

    const bandar = out.replays.find((r) => r.id === 'bandar-abbas-2025')!;
    expect(bandar.findings.map((x) => [x.headline, x.kinds])).toEqual([['New fire, Iran', ['imagery', 'published']]]);
    expect(bandar.findings[0]!.pieces.find((p) => p.kind === 'published')!.label).toBe('70 news-coded conflict events within 25 km in the 24 hours from 12 hours before the first hotspot');

    // Stubble fires every day, near a border whose news is often coded as conflict: none is new, and none has company.
    const punjab = out.replays.find((r) => r.id === 'control-punjab-2025')!;
    expect(punjab.findings).toEqual([]);
    expect(punjab.examined.find((e) => e.rule === 'fire')!.anchors).toBeGreaterThan(0);

    const vanuatu = out.replays.find((r) => r.id === 'control-vanuatu-2026')!;
    expect(vanuatu.examined.flatMap((e) => e.reasons.map((x) => x.text))).toContain('Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.');
  });

  it('contacts nothing', () => {
    expect(contacted).toEqual([]);
  });
});
