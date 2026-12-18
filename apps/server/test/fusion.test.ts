/**
 * M6 fusion on the real bundled samples, and the replays of documented
 * events from their captured files. The first of the two findings the
 * samples hold was worked out by hand: NGA's HYDROPAC 627/26 warns of GNSS interference in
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
 *
 * The Jammu replay was checked by a separate Python script over GDELT
 * rows captured apart from the replay: within 50 km of the group's centre
 * (32.89° N, 75.07° E), 488 located material-conflict events were added in
 * the 24 hours from 12 hours before Sentinel-1A's pass at 00:59 UTC on
 * 7 May 2025, against 55, 86, 78, 79, 75, 64 and 96 in the 24-hour spans
 * before it: a surge. The other new group of that pass, 3 cells by
 * Bandipora (34.44° N, 74.82° E), had 53 against at most 25: no surge, as
 * 53 is less than 3 times 25. For the Haarlem control, the same script
 * over its kept rows gives 3 within 50 km of 52.36° N, 4.38° E in the 24
 * hours from 12 hours before Sentinel-1D's pass at 17:24 UTC on
 * 14 December 2026, against 5, 9, 4, 8, 15, 10 and 5 before: no surge.
 *
 * The gathering rule was checked by a separate Python script over the
 * bundled archive days: on 14 and 15 December, 796 cell-blocks held 8 or
 * more military-flagged aircraft, 795 of them under three times the most
 * in the same cell and hours of the 7 days before. The one left is 8 in a
 * cell over the Ionian Sea between 06:00 and 12:00 UTC on 15 December,
 * against at most 2 before. For the Poland replay, the same script finds
 * no cell-block within 300 km of Lublin with 8 or more on 9 or 10
 * September 2025: the most is 5, between 06:00 and 12:00 UTC on 9
 * September, in a cell centred at 51.42° N, 20.90° E. The fighters that
 * met the drones were not heard. For the Del Rio control, 12 flagged
 * aircraft, all trainers, were heard in one cell between 00:00 and 06:00
 * UTC on 8 December 2026, against at most 1 before; a separate count of
 * GDELT rows fetched apart from the replay gives 1 news-coded conflict
 * event within 150 km in the 24 hours from 6 hours before the first,
 * against 11, 3, 0, 7, 11, 7 and 3 before: no surge.
 *
 * The second finding was found first by a separate Python script over the
 * Danish archive's whole days of 8 to 15 December 2026: ANATOLY KOLODKIN
 * (IMO 9610808) under 1 knot for 2.2 hours from 05:10 UTC on 15 December
 * at 56.144° N, 6.394° E, in the North Sea, with no stop by any ship
 * within 50 km on the 7 days before; the UK listed it on 25 November 2024,
 * and OFAC's list names it with no date. For the Eventin control, the same
 * script has it stopped from 00:02 UTC on 10 January 2025, after its
 * blackout north of Rügen; Yi Peng 3, at anchor in the Kattegat from the
 * evening of 19 November 2024, as reported at the time.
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
const SHIP = 'finding:ship-stop:ship-stop:9610808:1797311407';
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
  it('finds the warned interference off Fujairah and a listed tanker stopped in the North Sea, and only those', async () => {
    const out = await get<ApiFindings>('/api/findings');
    expect(out.findings.map((f) => f.id)).toEqual([SHIP, FINDING]);
    const f = out.findings[1]!;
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
      ['radar', 405, 0],
      ['military-gathering', 1, 0],
      ['ship-stop', 8, 1],
      ['radiation', 0, 0],
      ['shortwave-fade', 0, 0],
    ]);
    expect(out.examined[2]!.reasons).toEqual([{ text: 'No internet outage data is held.', count: 11 }]);
    // Two days of hotspots are bundled: too few to tell a new fire from one that recurs.
    expect(out.examined[3]!.reasons).toEqual([{ text: 'Whether hotspots recur here is unknown: fewer than 30 of the 60 days before are held.', count: 19_739 }]);
    expect(out.notes.join(' ')).toMatch(/one 15-minute file only/);
    expect(out.notes.join(' ')).toMatch(/Thermal hotspots are held for 2 days \(15 Dec 2026 to 16 Dec 2026\)/);
    // Radar interference: 31 days bundled, so groups new to their cells are found, but no news surge can be judged.
    const radar = out.examined[4]!;
    expect(radar.reasons).toEqual([{ text: 'A news surge cannot be judged: fewer than 7 days of news-coded events are held before it.', count: 405 }]);
    expect(radar.without[0]!.label).toBe('Sentinel-1C heard interference in one cell (about 2,100 km²) where at least 7 passes before heard none');
    expect(radar.without[0]!.reasons[1]).toBe('UCDP’s events are held only to 31 Oct 2026, before the day of the pass: UCDP publishes a month or more after.');
    expect(out.notes).toContain(
      'Radar interference is held for 31 days (15 Nov 2026 to 15 Dec 2026). On the 3 newest days, passes heard interference in 691 cells where it was new, 1,862 where it had been heard before, and 147 measured on fewer than 4 passes before, too few to say (a cell counted once for each pass).',
    );
    expect(JSON.stringify(radar)).not.toMatch(/patriot|s-300|s-400|missile|air.?defen[cs]e|jammer/i);
    // Military aircraft: one gathering over the Ionian Sea on 15 December, with too little news held to judge a surge.
    const gathered = out.examined[5]!;
    expect(gathered.reasons).toEqual([{ text: 'A news surge cannot be judged: fewer than 7 days of news-coded events are held before it.', count: 1 }]);
    expect(gathered.idle).toBeNull();
    expect(gathered.without.map((w) => [w.label, w.time])).toEqual([
      ['8 military-flagged aircraft heard in one cell of about 120 km between 06:00 and 12:00 UTC, at least 3 times the most there in the same hours of the 7 days before', '2026-12-15T06:00:00.000Z'],
    ]);
    expect(gathered.without[0]!.reasons).toEqual([
      'A news surge cannot be judged: it is judged against the 7 days before, and news-coded events are held only from 11 Dec 2026 20:00 UTC.',
      'UCDP’s events are held only to 31 Oct 2026, before the day of the gathering: UCDP publishes a month or more after.',
    ]);
    expect(out.notes).toContain(
      'Military-flagged aircraft are held for 9 days (7 Dec 2026 to 15 Dec 2026). On the 2 newest days, 8 or more were heard in a cell within one six-hour block 796 times: 795 usual for the place and hours, 0 put down to a change of coverage, 0 not judged for want of the 7 days before, and 1 unusual.',
    );
    // Ships: 9 Danish days bundled; of the stops on the 2 newest, 8 were where ships seldom stop, and one tanker is on three lists.
    const ship = out.findings[0]!;
    expect([ship.headline, ship.kinds, ship.place]).toEqual(['Ship stopped at sea: ANATOLY KOLODKIN', ['signals', 'financial'], '56.14° N, 6.39° E']);
    expect(ship.pieces[0]!.label).toBe('ANATOLY KOLODKIN (IMO 9610808, tanker) under 1 knot for 2.2 hours from 05:10 UTC, where no ship had stopped within 3 km on the 7 days before');
    expect(ship.pieces.slice(1).map((p) => [p.label, p.counted, p.timing])).toEqual([
      ['ANATOLY KOLODKIN, IMO 9610808: a ship on the OFAC SDN list (RUSSIA-EO14024)', true, 'OFAC SDN list gives no listing date; the list held is from 16 Dec 2026, 1 day after the stop: listed by then'],
      ['ANATOLY KOLODKIN, IMO 9610808: a ship on the UK Sanctions List (The Russia (Sanctions) (EU Exit) Regulations 2019)', true, 'Listed 25 Nov 2024, as the list dates it'],
      ['Anatoly Kolodkin, IMO 9610808: a ship on the EU list of banned ships', true, 'Listed 25 Feb 2025, as the list dates it'],
    ]);
    expect(out.examined[6]!.reasons).toEqual([{ text: 'On no sanctions list held.', count: 7 }]);
    expect(out.notes).toContain(
      'Ships in Danish waters are held for 9 days (7 Dec 2026 to 15 Dec 2026). On the 2 newest days, 812 stops of 2 hours or more by merchant ships known by IMO number ended: 729 in or by a port, 51 where ships stopped on the days before, 3 saying they were working, 21 not judged for want of the 7 days before, and 8 elsewhere.',
    );
    // Radiation: 10 days of German readings and rain bundled; every hour at 1.3 times usual or more had rain near.
    const rad = out.examined[7]!;
    expect(rad.idle).toBe(
      'On the days examined (17 Dec 2026 to 18 Dec 2026), 1,384 of 1,560 stations had a usual level. 71 station-hours read 1.3 times usual or more: 71 with rain within 30 km in the hour or the 6 before, 0 with rain unknown and 0 with no rain near; none read 3 times usual. The highest reading with no rain near was 1.29 times usual, at Bad Salzuflen (17 Dec 2026 12:00 UTC).',
    );
    expect(out.notes).toContain(
      'Radiation readings from Germany are held for 10 days (9 Dec 2026 to 18 Dec 2026), and rain for 10 days. On the 2 newest days, 1,384 of 1,560 stations had a usual level, and 26,949 of 60,598 station-hours (44%) had no rain near and could be judged below 3 times usual.',
    );
    // Shortwave fades: a quiet week of X-ray flux bundled, and 16 days of WSPR's counts.
    expect(out.examined[8]!.idle).toBe('No flare reached M5 (NOAA’s R2) in the X-ray flux held, 11 Dec 2026 17:28 UTC to 18 Dec 2026 17:25 UTC from GOES-18. The highest minute was C9.7 (9.7 × 10⁻⁶ W/m²) at 12 Dec 2026 00:35 UTC.');
    expect(out.notes.filter((t) => t.includes('WSPR'))).toEqual([
      'Short-wave radio reports (WSPR) are counted for 16 days (3 Dec 2026 to 18 Dec 2026), to 18 Dec 2026 17:00 UTC. A flare can be judged from 8 Dec 2026: each slot needs 5 of the 7 days before. X-ray flux from GOES-18 is held from 11 Dec 2026 17:28 UTC to 18 Dec 2026 17:25 UTC.',
    ]);
    // Posts round strong earthquakes: the bundled counts round the magnitude 7.1 east of Hokkaido.
    expect(out.notes.filter((t) => t.includes('Bluesky'))).toEqual(['Bluesky’s posts are counted round strong earthquakes in 1 span (18 Dec 2026 10:50 UTC to 13:20 UTC), 30 five-minute slots in all. An earthquake is judged on posts only where they were read round it.']);
    expect(out.rules.map((r) => `${r.id} v${r.version}`)).toEqual(['gnss-warning v1', 'explosion v2', 'strong-earthquake v2', 'fire v1', 'radar v1', 'military-gathering v1', 'ship-stop v1', 'radiation v1', 'shortwave-fade v1']);
    expect(out.bases.every((b) => b.mode === 'sample')).toBe(true);
    expect(out.bases.filter((b) => b.sourceId === 'bfs-odl' || b.sourceId === 'dwd-rain').map((b) => b.sourceId)).toEqual(['bfs-odl', 'dwd-rain']);
    expect(out.bases.filter((b) => ['swpc', 'goes-xrs', 'wspr'].includes(b.sourceId)).map((b) => b.sourceId)).toEqual(['wspr', 'swpc']);
  });

  it('opens a finding as an item, and puts the findings on the brief and the map', async () => {
    const item = await get<ApiItem>(`/api/items/${encodeURIComponent(FINDING)}`);
    expect(item.kind).toBe('finding');
    expect(item.finding!.id).toBe(FINDING);
    expect(item.severity).toBe('elevated');
    expect((await app.inject(`/api/items/${encodeURIComponent('finding:gnss-warning:nope')}`)).statusCode).toBe(404);

    const brief = await get<ApiAttentionList>('/api/brief/attention');
    const raised = brief.items.filter((i) => i.rule === 'fusion');
    expect(raised.map((i) => [i.headline, i.evidenceKinds])).toEqual([
      ['Ship stopped at sea: ANATOLY KOLODKIN: corroborated (2 kinds)', ['signals', 'financial']],
      ['GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured: corroborated (2 kinds)', ['published', 'signals']],
    ]);

    const layer = await get<ApiMapLayer>('/api/map/layers/findings');
    expect(layer.state).toBe('shown');
    expect(layer.points.map((p) => p.open)).toEqual([SHIP, FINDING]);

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
      ['fade-x9-2024', true],
      ['bandar-abbas-2025', true],
      ['india-pakistan-2025', true],
      ['poland-drones-2025', false],
      ['quake-hokkaido-2026', true],
      ['control-gannon-2024', true],
      ['control-yipeng3-2024', true],
      ['control-eventin-2025', true],
      ['control-punjab-2025', true],
      ['control-vanuatu-2026', true],
      ['control-delrio-2026', true],
      ['control-neuschonau-2026', true],
      ['control-haarlem-2026', true],
      ['control-sparks-2026', true],
      ['control-emsland-2026', true],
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

    // Radar interference new to 4 cells by Jammu, heard about five hours after the strikes began, with a surge of news.
    const jammu = out.replays.find((r) => r.id === 'india-pakistan-2025')!;
    expect(jammu.findings.map((x) => [x.headline, x.kinds, x.time])).toEqual([['New radar interference, India', ['signals', 'published'], '2025-05-07T00:59:40.773Z']]);
    const radar = jammu.findings[0]!;
    expect(radar.pieces[0]!.label).toBe('Sentinel-1A heard interference in 4 cells (about 7,900 km²) where at least 5 passes before heard none');
    expect(radar.pieces[0]!.baseRate).toBe('Each of its cells was measured on at least 5 passes held in the 30 days before, and none heard anything there. No later pass held has measured these cells yet.');
    const news = radar.pieces.find((p) => p.kind === 'published')!;
    expect(news.label).toBe('488 news-coded conflict events within 50 km in the 24 hours from 12 hours before the pass');
    expect(news.baseRate).toBe('At most 96 in any 24 hours of the 7 days before; 78 in a typical 24 hours.');
    expect(JSON.stringify(radar)).not.toMatch(/\b(Patriot|S-400|HQ-9|battery|jammer|military radar)\b/i);
    expect(jammu.provenance.map((p) => p.sourceId).sort()).toEqual(['gdelt-events', 'sentinel1-rfi']);

    // New interference by Haarlem, with no more news near it than usual: no finding.
    const haarlem = out.replays.find((r) => r.id === 'control-haarlem-2026')!;
    expect(haarlem.findings).toEqual([]);
    const heard = haarlem.examined.find((e) => e.rule === 'radar')!;
    expect(heard.anchors).toBe(2);
    expect(heard.without.map((w) => [w.label, w.reasons[0]])).toEqual([
      ['Sentinel-1D heard interference in 2 cells (about 3,000 km²) where at least 19 passes before heard none', 'No news surge: 3 news-coded conflict events within 50 km in the 24 hours from 12 hours before the pass, fewer than the 20 a surge needs.'],
      ['Sentinel-1D heard interference in one cell (about 1,500 km²) where at least 19 passes before heard none', 'No news surge: no news-coded conflict event within 50 km in the 24 hours from 12 hours before the pass.'],
    ]);

    const vanuatu = out.replays.find((r) => r.id === 'control-vanuatu-2026')!;
    expect(vanuatu.examined.flatMap((e) => e.reasons.map((x) => x.text))).toContain('Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.');
  });

  it('misses the drones over Poland, says why, and finds nothing at Del Rio', async () => {
    const out = await get<ApiReplays>('/api/replays');
    // The fighters were not heard: no cell came near the 8 the rule starts from. Reported, not tuned away.
    const poland = out.replays.find((r) => r.id === 'poland-drones-2025')!;
    expect([poland.passed, poland.findings]).toEqual([false, []]);
    const idle = poland.examined.find((e) => e.rule === 'military-gathering')!;
    expect([idle.anchors, idle.reasons, idle.without]).toEqual([0, [], []]);
    expect(idle.idle).toBe('No cell held 8 or more military-flagged aircraft within one six-hour block on the days examined (9 Sep 2025 to 10 Sep 2025): the most was 5, over Poland between 06:00 and 12:00 UTC on 9 Sep 2025. Many military aircraft fly unheard.');
    expect(poland.provenance.map((p) => p.sourceId).sort()).toEqual(['adsb-history', 'gdelt-events']);

    // Twelve trainers over Laughlin Air Force Base: unusual for the place and hours, with nothing reported near it.
    const delrio = out.replays.find((r) => r.id === 'control-delrio-2026')!;
    expect(delrio.findings).toEqual([]);
    const ex = delrio.examined.find((e) => e.rule === 'military-gathering')!;
    expect([ex.anchors, ex.idle]).toEqual([1, null]);
    expect(ex.without.map((w) => [w.label, w.time])).toEqual([
      ['12 military-flagged aircraft heard in one cell of about 120 km between 00:00 and 06:00 UTC, at least 3 times the most there in the same hours of the 7 days before', '2026-12-08T00:12:50.000Z'],
    ]);
    expect(ex.without[0]!.reasons).toEqual([
      'No news surge: 1 news-coded conflict event within 150 km in the 24 hours from 6 hours before the first aircraft, against at most 11 in any 24 hours of the 7 days before.',
      'No researched conflict from UCDP is held.',
    ]);
    expect(JSON.stringify(delrio)).not.toMatch(/\b(fighter|bomber|exercise|operation|deploy)/i);
  });

  it('starts from Eventin adrift and Yi Peng 3 at anchor, and finds nothing: one listed only later, the other on no list', async () => {
    const out = await get<ApiReplays>('/api/replays');
    // Eventin: the stop after its blackout starts the rule; the EU listed it in February 2025, the UK in July 2025, and OFAC gives no date, so no listing counts.
    const eventin = out.replays.find((r) => r.id === 'control-eventin-2025')!;
    expect([eventin.passed, eventin.findings]).toEqual([true, []]);
    const ev = eventin.examined.find((e) => e.rule === 'ship-stop')!;
    expect([ev.anchors, ev.reasons]).toEqual([1, [{ text: 'Listed, but not shown to be listed before the stop.', count: 1 }]]);
    expect(ev.without.map((w) => [w.label, w.time, w.reasons])).toEqual([
      ['EVENTIN (IMO 9308065, tanker) under 1 knot for 4.8 hours from 00:02 UTC, where no ship had stopped within 3 km on the 7 days before', '2025-01-10T00:02:10.000Z', ['The listings of IMO 9308065 cannot be shown to come before the stop.']],
    ]);
    expect(eventin.provenance.map((p) => p.sourceId).sort()).toEqual(['ais-denmark', 'eu-sanctions', 'eu-ships', 'ofac-sdn', 'uk-sanctions']);

    // Yi Peng 3: at anchor in the Kattegat from the evening of 19 November 2024, to the end of the days held; on no list held.
    const yipeng = out.replays.find((r) => r.id === 'control-yipeng3-2024')!;
    expect([yipeng.passed, yipeng.findings]).toEqual([true, []]);
    const yp = yipeng.examined.find((e) => e.rule === 'ship-stop')!;
    expect([yp.anchors, yp.reasons]).toEqual([2, [{ text: 'On no sanctions list held.', count: 2 }]]);
    expect(yp.without.find((w) => w.label.startsWith('YI PENG 3'))!.label).toBe('YI PENG 3 (IMO 9224984, cargo ship) under 1 knot for 28.4 hours from 19:33 UTC, to the end of the newest day held, where no ship had stopped within 3 km on the 7 days before');
  });

  it('starts from nothing on two wet days: every hour at 1.3 times usual or more had rain near', async () => {
    const out = await get<ApiReplays>('/api/replays');
    const emsland = out.replays.find((r) => r.id === 'control-emsland-2026')!;
    expect([emsland.passed, emsland.findings]).toEqual([true, []]);
    const ems = emsland.examined.find((e) => e.rule === 'radiation')!;
    expect([ems.anchors, ems.idle]).toEqual([
      0,
      'On the days examined (16 Dec 2026 to 17 Dec 2026), 75 of 96 stations had a usual level. 70 station-hours read 1.3 times usual or more: 70 with rain within 30 km in the hour or the 6 before, 0 with rain unknown and 0 with no rain near; none read 3 times usual. The highest reading with no rain near was 1.29 times usual, at Bad Salzuflen (17 Dec 2026 12:00 UTC).',
    ]);
    expect(emsland.provenance.map((p) => p.sourceId)).toEqual(['bfs-odl', 'dwd-rain']);
    expect(emsland.provenance[0]!.text).toContain('20,492 hourly readings of the 101 stations within 90 km are kept, of 334,682 over the whole days');
    // Neuschönau: two hours running at 1.33 times usual, under rain; the rule's threshold case.
    const neu = out.replays.find((r) => r.id === 'control-neuschonau-2026')!;
    expect([neu.passed, neu.findings]).toEqual([true, []]);
    const ex = neu.examined.find((e) => e.rule === 'radiation')!;
    expect([ex.anchors, ex.idle]).toEqual([
      0,
      'On the days examined (9 Dec 2026 to 10 Dec 2026), 12 of 15 stations had a usual level. 7 station-hours read 1.3 times usual or more: 7 with rain within 30 km in the hour or the 6 before, 0 with rain unknown and 0 with no rain near; none read 3 times usual. The highest reading with no rain near was 1.03 times usual, at Lam (9 Dec 2026 01:00 UTC).',
    ]);
  });

  it('finds the fade at the X9.0 flare, and none at the flare in the great storm, when dark reports fell too', async () => {
    const out = await get<ApiReplays>('/api/replays');
    const x9 = out.replays.find((r) => r.id === 'fade-x9-2024')!;
    expect(x9.findings.map((x) => [x.headline, x.kinds, x.place])).toEqual([['Shortwave fade on the sunlit side, X9.0 flare', ['signatures', 'signals'], 'The sunlit side, centred under the Sun at 5.3° S, 4.5° W']]);
    const pieces = x9.findings[0]!.pieces;
    expect(pieces[0]!.label).toBe('X-ray flare X9.0 measured by GOES-16, peaking at 12:18 UTC (9.0 × 10⁻⁴ W/m²), at M5 or more for 29 minutes');
    expect(pieces[1]!.label).toBe('Short-wave reports on sunlit paths fell to 8% of their usual level on 3.5 to 10 MHz (12:20 UTC), while reports on dark paths held at 112%');
    expect(pieces[1]!.counted).toBe(true);
    expect(x9.provenance.map((p) => p.sourceId)).toEqual(['wspr', 'goes-xrs']);
    // Counts only: no callsign, no station's place.
    expect(JSON.stringify(x9)).not.toMatch(/callsign:|rx_sign|tx_sign|tx_loc/);

    const storm = out.replays.find((r) => r.id === 'control-gannon-2024')!;
    expect([storm.passed, storm.findings]).toEqual([true, []]);
    const ex = storm.examined.find((e) => e.rule === 'shortwave-fade')!;
    expect([ex.anchors, ex.reasons]).toEqual([1, [{ text: 'Dark reports fell too', count: 1 }]]);
    expect(ex.without[0]!.reasons[0]).toBe('Sunlit reports fell, but dark ones fell too (17% of usual at 01:20 UTC): a storm or part of the network going quiet does that, so no fade can be told.');
  });

  it('contacts nothing', () => {
    expect(contacted).toEqual([]);
  });
});
