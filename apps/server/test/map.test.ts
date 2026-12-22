/**
 * M5 map layers on the real bundled samples. The expected counts were
 * worked out separately, in Python, straight from the sample files
 * (scripts are not part of the app): C2IntelFeeds lists 206 distinct IPv4
 * addresses across its two lists, which the server-country subset places
 * in 28 countries, China 79, Singapore 26, United States 24, Hong Kong 24;
 * the GDELT file holds 219 located material-conflict events at 90 places
 * (32 placed only at a country); Launch Library lists 27 upcoming launches
 * with no outcome yet, from 13 pads; GDACS's feed holds 76 alerts, 4 of
 * them current or ended within 30 days of capture. The FAA's TFR map
 * service lists 57 shapes for 47 restrictions: 9 shapes for space
 * operations, 48 for the 38 others (security 28, VIP 5, hazards 5).
 * NGA's warning categories are Tesserae's reading of each warning's words;
 * the shapes were checked against the coordinates written, warning by
 * warning, by a separate script. UCDP's October 2026 Candidate file holds
 * 2,418 events at 1,447 places (by latitude, longitude and how precisely
 * placed) in 48 countries; best estimates sum to 13,420 (low 12,569, high
 * 20,292); 12 are placed only at a country, 112 are totals over several
 * incidents, 311 span more than a day, 695 involve an unidentified group,
 * 1,067 are flagged as still being checked, and 9 have estimates that do
 * not nest. adsb.lol's 15 December 2026 archive, reduced by Tesserae to
 * 31,460 H3 cells with aircraft, gives 30,378 cells under 2% by GPSJam's
 * share, 735 from 2 to 10% and 347 over 10%; 87 of the 1,082 drawn have
 * fewer than 10 aircraft; the highest shares are at 42.56° N 32.28° E (8 of
 * 8, over the Black Sea), in Russia west of St Petersburg (12 of 13), over
 * the Strait of Hormuz (18 of 21), in India at Jammu (12 of 14) and in
 * Myanmar (11 of 13). The same day's spoofing places come from a separate
 * Python implementation of rule 2 over the same archive: 76 stretches at or
 * above 20,000 ft slower than 40 m/s, 53 of them in 11 places of two or
 * more aircraft (10 near Moscow, 9 in the Gulf between Qatar and the UAE, 8 at Amman, then
 * Myanmar, western Ukraine, Smolensk, St Petersburg and Jammu); 343
 * aircraft made 964 moves faster than 650 m/s. Countries were checked by
 * a separate ray-casting script over the bundled basemap.
 *
 * Radar interference: a separate Python reading of the Sentinel-1 bucket
 * for 15 to 17 Nov 2026 found the same products and the same flagged
 * measurements as the bundled days (one measurement in about 18,000
 * differs, where two polarisations' times straddle a rounding step). A
 * separate Python placement of the 30 bundled days (h3's polygon_to_cells
 * over each strip; strips across the antimeridian skipped) gives 116,101
 * cells measured, 5,871 heard on two or more passes and 8,179 on one: the
 * same drawn cells but 13 either way, and 1,107 of the 1,115 heard on half
 * or more. The few that differ lie at the edge of a strip, where the two
 * placements draw the line a little differently. Of the 75 cells measured
 * only here, 68 lie by the antimeridian; 3 are measured only there.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NEAR_PER_LAYER, mapLayer, type IntelReader } from '@tesserae/analysis';
import type { ApiAttentionList, ApiGnssAreas, ApiItem, ApiMapLayer, ApiMapLayers, ApiMapNames, ApiMapNear, ApiMapOverview, ApiMapTowns } from '@tesserae/core';
import { SOURCES, type EgressGateway } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { placeAt, seaAt, townNear } from '../src/places';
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
    expect(info.layers.map((l) => l.id)).toEqual(['findings', 'quakes', 'hazards', 'hazards-year', 'violence', 'conflict', 'hotspots', 'gnss', 'gnss-live', 'spoofing', 'military', 'military-live', 'ships', 'ship-stops', 'radiation', 'rfi', 'clouds', 'sea-hazards', 'launches', 'launch-hazards', 'airspace', 'outages', 'c2']);
    for (const l of info.layers) {
      expect(l.method.length, l.id).toBeGreaterThan(0);
      expect(l.sources.length, l.id).toBeGreaterThan(0);
    }
    expect(info.layers.find((l) => l.id === 'c2')!.sources.map((s) => s.id)).toEqual(['c2intel-feeds', 'ip-country']);
    expect(info.basemap.notes.join(' ')).toMatch(/de facto/);
    expect((await app.inject('/api/map/layers/nope')).statusCode).toBe(404);
  });

  it('counts the newest whole day of thermal hotspots in H3 cells, and says the newer day is not yet whole', async () => {
    const h = await layer('hotspots');
    expect(h.state).toBe('shown');
    expect(h.bases.map((b) => [b.sourceId, b.mode])).toEqual([['firms', 'sample']]);
    expect(h.summary).toBe('15 Dec 2026, UTC day: 109,320 thermal hotspots in 60,358 places of about 1 km, in 2,906 cells; 450 with 50 or more.');
    expect(h.cells.reduce((n, c) => n + Number(/^[\d,]+/.exec(c.facts[0]!.value)![0].replace(/,/g, '')), 0)).toBe(109_320);
    expect(h.cells[0]!.step).toBe(2);
    expect(h.cells.at(-1)!.step).toBe(1);
    expect(h.steps!.map((x) => x.label)).toEqual(['1 to 49 hotspots', '50 or more']);
    expect(h.notes.join(' ')).toMatch(/16 Dec 2026 is held too, but is not yet whole/);
    expect(h.notes.join(' ')).toMatch(/blank is nothing seen, not nothing burning/);
  });

  it('shades cells where Sentinel-1 heard interference on two or more passes in 30 days, and never says what transmitted', async () => {
    const l = await layer('rfi');
    expect(l.state).toBe('shown');
    expect(l.bases.map((b) => [b.sourceId, b.mode])).toEqual([['sentinel1-rfi', 'sample']]);
    expect(l.summary).toBe('16 Nov 2026 to 15 Dec 2026, 30 UTC days: Sentinel-1 heard interference in 5,871 cells on 2 or more passes, 1,115 of them on half or more of 4 or more, of 116,173 cells measured.');
    expect(l.steps!.map((x) => x.label)).toEqual(['Heard on 2 or more passes', 'Half or more, of 4+ passes']);
    expect(l.cells).toHaveLength(5_871);
    expect(l.cells.filter((c) => c.step === 2)).toHaveLength(1_115);
    // Most often heard first: a cell over Donbas heard on every pass.
    const top = l.cells[0]!;
    expect(top.label).toBe('Heard on 15 of 15 passes, centre in Ukraine');
    expect(top.facts).toEqual([
      { label: 'Passes', value: '15 of the 15 passes over the cell heard interference: 100%' },
      { label: 'Last heard', value: '15 Dec 2026, 03:39 UTC, by Sentinel-1D' },
      { label: 'Centre', value: '48.21° N, 37.95° E, in Ukraine' },
      { label: 'Cell', value: 'H3 842d607ffffffff, resolution 4, about 1,670 km²' },
    ]);
    expect(l.cells.slice(1, 3).map((c) => c.label)).toEqual(['Heard on 15 of 15 passes, centre in Turkey', 'Heard on 14 of 14 passes, centre over water']);
    // Too few passes for a share: drawn, said so, never shaded as heard on half or more.
    const few = l.cells.filter((c) => c.facts.some((f) => f.label === 'Caution'));
    expect(few).toHaveLength(420);
    expect(few.every((c) => c.step === 1 && /· few passes$/.test(c.detail ?? ''))).toBe(true);
    expect(few[0]!.facts.at(-1)!.value).toMatch(/^Only [23] passes in the 30 days held: too few to say how often it is heard\.$/);
    const notes = l.notes.join(' ');
    expect(notes).toMatch(/a faint tint marks the 116,173 cells measured, unless deadly fighting shades the land\. 8,179 cells heard on one pass only are not drawn/);
    expect(notes).toMatch(/It does not say what transmitted\./);
    expect(notes).toMatch(/Contains modified Copernicus Sentinel data, processed by ESA\./);
    expect(l.coverage?.type).toBe('MultiPolygon');
    expect(l.coverageLabel).toBe('Tint: measured, heard on fewer than 2 passes. Blank: not measured');
    // Heard, never named: no word for a kind of transmitter anywhere in what the layer says.
    expect(JSON.stringify(l)).not.toMatch(/patriot|s-[34]00|air.?defen[cs]e|missile|military|weapon|jamm/i);
    expect(contacted).toEqual([]);
  }, 60_000);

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
    // A story read by a machine is never drawn as fighting: a newspaper, and only a dot until the map is zoomed in.
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'conflict')).toMatchObject({ symbol: 'news' });
    expect(c.points.every((p) => p.symbol === undefined && p.minor)).toBe(true);
    expect(c.summary).toMatch(/newest 15 minutes/);
    expect(c.notes.join(' ')).toMatch(/not verified/);
  });

  it('draws UCDP’s researched events per place, with its own estimates and flags', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    // On at first: the deadliest fighting is the first thing a map of what is going on should show.
    expect(info.layers.find((l) => l.id === 'violence')).toMatchObject({ plain: 'Deadly fighting', glyph: 'symbol', symbol: 'fighting', defaultOn: true, timing: 'latest' });
    const v = await layer('violence');
    expect(v.state).toBe('shown');
    expect(v.points).toHaveLength(1447);
    expect(v.points.reduce((n, p) => n + Math.max(1, p.members.length), 0)).toBe(2418);
    expect(v.summary).toBe(
      '2,418 events at 1,447 places in 48 countries, from UCDP’s October 2026 release: 13,420 deaths by UCDP’s best estimates (low 12,569, high 20,292).',
    );
    const notes = v.notes.join(' ');
    expect(notes).toMatch(/1,067 events of 2,418 as still being checked/);
    expect(notes).toMatch(/12 events UCDP could place only at a country .* The largest is 5,640 deaths across Ukraine, 1 to 31 Oct 2026\./);
    expect(notes).toMatch(/112 events are totals/);
    expect(notes).toMatch(/311 events are dated only to a range/);
    expect(notes).toMatch(/In 9 events UCDP’s low, best and high estimates do not nest/);
    expect(notes).toMatch(/695 events involve a group UCDP has not identified/);
    // The largest mark is the country-wide total for Ukraine, drawn as a ring, not a location.
    const top = v.points[0]!;
    expect([top.label, top.placed, top.size, top.open]).toEqual(['Ukraine (country only)', 'country', 1, 'event:ucdp-candidate:648947']);
    // UCDP dates are days: no mark claims a time of day.
    expect(v.points.every((p) => p.time === null && p.members.every((m) => m.time === null))).toBe(true);
    expect(v.bases.map((b) => [b.sourceId, b.dataTime, b.day])).toEqual([['ucdp-candidate', '2026-10-31T00:00:00.000Z', true]]);
    expect(v.points.every((p) => p.severity === null)).toBe(true);
    // Each place says what it is, by UCDP's own types; one with fewer than 10 deaths waits as a dot until the map is zoomed in.
    expect([...new Set(v.points.map((p) => p.symbol))].sort()).toEqual(['assault', 'fighting']);
    expect(v.points.filter((p) => !p.minor)).toHaveLength(153);
  });

  it('adds UCDP’s deaths up by country for the release’s month, shades the countries with 100 or more, and gives each one mark', async () => {
    const v = await layer('violence');
    expect(v.steps?.map((x) => [x.step, x.label])).toEqual([
      [1, '100 or more killed'],
      [2, '1,000 or more killed'],
    ]);
    expect(v.countries.map((c) => [c.iso2, c.value, c.step])).toEqual([
      ['UA', 6194, 2],
      ['YE', 1573, 2],
      ['NG', 969, 1],
      ['SD', 730, 1],
      ['PK', 545, 1],
      ['ET', 388, 1],
      ['CD', 345, 1],
      ['CO', 309, 1],
      ['MX', 267, 1],
      ['BF', 174, 1],
      ['ML', 168, 1],
      ['SO', 158, 1],
      ['IL', 147, 1],
      ['MM', 132, 1],
      ['SY', 121, 1],
    ]);
    // Never raised by it: the shade is a count, not a level.
    expect(v.countries.every((c) => c.severity === null)).toBe(true);
    // UCDP codes Gaza and the West Bank to Israel: both are named, shaded alike, and the card says why.
    expect(v.countries.find((c) => c.iso2 === 'IL')).toMatchObject({ name: 'Israel and Palestine', with: ['PS'], detail: expect.stringMatching(/codes events in Gaza and the West Bank to Israel/) });
    // Where UCDP's high estimates add up to twice its best ones or more, one number would hide how little is known.
    expect(v.countries.map((c) => c.mark!.says).slice(0, 6)).toEqual(['~6,200 killed, Oct', '~1,600 killed, Oct', '~970 killed, Oct', '~730 killed, Oct', '~550 killed, Oct', '380 to 4,900 killed, Oct']);
    expect(v.countries.find((c) => c.iso2 === 'ET')!.label).toBe('388 deaths in 219 events of organised violence in October 2026, by UCDP’s best estimates; its low ones add up to 378, its high ones to 4,898');
    const ukraine = v.countries[0]!;
    expect(ukraine.label).toBe('6,194 deaths in 256 events of organised violence in October 2026, by UCDP’s best estimates');
    // Its deadliest events first, and how many more there are: the first is the country-wide total.
    expect(ukraine.members[0]).toMatchObject({ label: 'Ukraine: Russia - Ukraine', detail: expect.stringMatching(/5,640 deaths/) });
    expect(ukraine.members.length + ukraine.more).toBe(256);
    // The mark stands at a place UCDP put closer than the country, and its size is the count's, whatever else is held.
    for (const c of v.countries) {
      const at = [[c.mark!.lon, c.mark!.lat], ...c.mark!.others];
      for (const [lon, lat] of at) expect(v.points.some((p) => p.lon === lon && p.lat === lat && p.placed !== 'country'), c.name).toBe(true);
      expect(c.mark!.size).toBeCloseTo(Math.log10(c.value! / 100) / 2, 5);
    }
    // The countries add up places already counted, so the window neither counts nor drops them.
    const week = (await app.inject('/api/map/layers/violence?window=7d')).json<ApiMapLayer>();
    expect(week.countries).toHaveLength(15);
    expect(week.window!.held).toBe(v.points.length);
  });

  it('shades GNSS interference cells from one day of aircraft reports, with GPSJam’s share and where aircraft were seen at all', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'gnss')).toMatchObject({ kind: 'cells', glyph: 'hex', sources: [{ id: 'adsb-history', name: 'Aircraft archive, by day' }] });
    const g = await layer('gnss');
    expect(g.state).toBe('shown');
    expect(g.summary).toBe(
      '15 Dec 2026, UTC day: 347 cells where over 10% of aircraft reported their position accuracy dropping from good to poor, and 735 where 2 to 10% did, of 31,460 cells with aircraft.',
    );
    expect(g.bases.map((b) => [b.sourceId, b.dataTime, b.day])).toEqual([['adsb-history', '2026-12-15T00:00:00.000Z', true]]);
    expect(g.cells).toHaveLength(1082);
    expect(g.cells.filter((c) => c.step === 2)).toHaveLength(347);
    expect(g.steps!.map((s) => s.label)).toEqual(['2 to 10% of aircraft', 'Over 10%']);
    expect(g.cells.slice(0, 5).map((c) => [c.id, c.label, c.detail])).toEqual([
      ['842d231ffffffff', '88% of aircraft, centre over water', '8 of 8 aircraft reported accuracy dropping from good to poor; the share leaves one out · few aircraft'],
      ['8411317ffffffff', '85% of aircraft, centre in Russia', '12 of 13 aircraft reported accuracy dropping from good to poor; the share leaves one out'],
      ['8443135ffffffff', '81% of aircraft, centre over water', '18 of 21 aircraft reported accuracy dropping from good to poor; the share leaves one out'],
      ['843d363ffffffff', '79% of aircraft, centre in India', '12 of 14 aircraft reported accuracy dropping from good to poor; the share leaves one out'],
      ['84649bbffffffff', '77% of aircraft, centre in Myanmar', '11 of 13 aircraft reported accuracy dropping from good to poor; the share leaves one out'],
    ]);
    expect(g.cells.filter((c) => c.facts.some((f) => f.label === 'Caution'))).toHaveLength(87);
    // 25 of 229, less one, is 10.48%: shown to a decimal, since 10% would read as the lighter band.
    expect(g.cells.find((c) => c.id === '841ee1bffffffff')!.label).toMatch(/^10\.4% of aircraft/);
    const top = g.cells[0]!;
    expect(top.facts.map((f) => [f.label, f.value])).toEqual([
      ['Aircraft seen', '8'],
      ['Good, then poor', '8 reported accuracy dropping from good to poor'],
      ['Share', '88%: 7 of 8, one left out as GPSJam does'],
      ['Centre', '42.56° N, 32.28° E, over water'],
      ['Cell', expect.stringMatching(/^H3 842d231ffffffff, resolution 4, about [\d,]+ km²$/)],
      ['Caution', 'Only 8 aircraft: one more or fewer moves the share a lot.'],
    ]);
    expect(g.cells[1]!.facts.find((f) => f.label === 'Centre')!.value).toBe('59.63° N, 29.13° E, in Russia');
    expect(top.compare).toEqual({ label: 'Same day at GPSJam', url: 'https://gpsjam.org/?lat=42.56&lon=32.28&z=6&date=2026-12-15' });
    expect(top.boundary).toHaveLength(7);
    expect(top.boundary[0]).toEqual(top.boundary[6]);
    // Coverage: every cell with aircraft, merged, so blank reads as no data.
    expect(g.coverage?.type).toBe('MultiPolygon');
    expect(g.notes.join(' ')).toMatch(/Blank is no data, not clear.* 30,378 of the 31,460 were under 2%\./);
    expect(g.notes.join(' ')).toMatch(/19,587,673 reports from 50,640 of 64,426 aircraft were used; left out were 254,682 relayed by ground stations \(ADS-R\), 137,817 from radar \(TIS-B\), 2,886,880 on the ground, 225,589 stale, 617,712 with no accuracy value, 1 outside the day\./);
    expect(g.notes.join(' ')).toMatch(/release v2026\.12\.15-planes-readsb-prod-0 with rule 2\. .* each of its 2 parts/);
    expect(g.points).toEqual([]);
  });

  it('draws the newest sampling run of chosen areas, each circle with what its run found', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'gnss-live')).toMatchObject({ kind: 'cells', defaultOn: false, sources: [{ id: 'adsb-live' }] });
    const g = await layer('gnss-live');
    expect(g.state).toBe('shown');
    // 2 + 22 + 48 + 67 aircraft; the two affected are in different cells, one aircraft each, so neither shades its cell.
    expect(g.summary).toBe('4 areas sampled from 23:30 to 23:36 UTC on 16 Dec 2026: 2 aircraft of 139 reported their position accuracy dropping from good to poor, too few in any one cell to shade it.');
    expect(g.cells).toEqual([]);
    expect(g.coverage?.type).toBe('MultiPolygon');
    expect(g.bases.map((b) => [b.sourceId, b.dataTime])).toEqual([['adsb-live', '2026-12-16T23:36:15.000Z']]);
    expect(g.areas.map((a) => [a.label, a.drawn, a.shape])).toEqual([
      ['Baltic, around Kaliningrad', 'chosen', 'circle'],
      ['Black Sea', 'chosen', 'circle'],
      ['Eastern Mediterranean', 'chosen', 'circle'],
      ['The Gulf', 'chosen', 'circle'],
    ]);
    const gulf = g.areas[3]!;
    expect(gulf.detail).toBe('67 aircraft reported their accuracy; none reported it dropping from good to poor; 16 reported poor accuracy with no good report before it, so are not judged. 1 of 4 snapshots got no answer.');
    expect(Object.fromEntries(gulf.facts.map((f) => [f.label, f.value]))).toMatchObject({
      Snapshots: '23:32 (74 rows), 23:34 (66 rows), 23:36 (63 rows); 1 got no answer',
      'readsb says': '4 aircraft lost GNSS or had it badly degraded within 15 minutes before a snapshot; last good at 25.6° N, 55.4° E (2 aircraft); 25.9° N, 52.5° E; 25.9° N, 53.0° E',
      Circle: '250 nautical miles around 26.00° N, 52.00° E',
    });
    // A circle of 72 sides, closed.
    expect(gulf.geometry.type === 'Polygon' && gulf.geometry.coordinates[0]!.length).toBe(73);
    expect(g.notes.join(' ')).toMatch(/one affected aircraft alone never shades a cell/);
    expect(g.notes.join(' ')).toMatch(/Rows used: 295 of 400; left out were 10 placed by multilateration, 1 of other kinds, 91 on the ground, 3 with no accuracy value\./);
  });

  it('keeps the areas you choose, checked, and costs them in requests', async () => {
    const get = async () => (await app.inject('/api/gnss-areas')).json<ApiGnssAreas>();
    const first = await get();
    expect(first).toMatchObject({ chosen: false, maxAreas: 4, minRadiusNm: 10, maxRadiusNm: 250, requestsPerDay: 192, dailyAllowance: 500, runEverySeconds: 7200, snapshots: 4 });
    expect(first.areas.map((a) => a.name)).toEqual(['Baltic, around Kaliningrad', 'Black Sea', 'Eastern Mediterranean', 'The Gulf']);
    const put = (areas: unknown) => app.inject({ method: 'PUT', url: '/api/gnss-areas', payload: { areas } });
    const ok = await put([{ name: 'Eastern Baltic', lat: 57.5, lon: 24, radiusNm: 150 }]);
    expect(ok.statusCode).toBe(200);
    expect(ok.json<ApiGnssAreas>()).toMatchObject({ chosen: true, requestsPerDay: 48, areas: [{ name: 'Eastern Baltic', lat: 57.5, lon: 24, radiusNm: 150 }] });
    const bad = await put([{ name: 'Too wide', lat: 57.5, lon: 24, radiusNm: 400 }]);
    expect(bad.statusCode).toBe(400);
    expect(bad.json<{ message: string }>().message).toBe('Too wide: the radius must be from 10 to 250 nautical miles');
    expect((await get()).areas.map((a) => a.name)).toEqual(['Eastern Baltic']);
    // None at all is a choice too: nothing is sampled.
    expect((await put([])).json<ApiGnssAreas>()).toMatchObject({ chosen: true, areas: [], requestsPerDay: 0 });
    const reset = await app.inject({ method: 'DELETE', url: '/api/gnss-areas' });
    expect(reset.json<ApiGnssAreas>()).toMatchObject({ chosen: false, requestsPerDay: 192 });
    expect(contacted).toEqual([]);
  });

  it('counts military-flagged aircraft per cell on the newest archive day, beside the 7 days before', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'military')).toMatchObject({ kind: 'cells', defaultOn: false, sources: [{ id: 'adsb-history' }] });
    const m = await layer('military');
    expect(m.state).toBe('shown');
    // A separate Python count over the bundled day: 2,716 kept (2,717 flagged, 1 privacy-flagged left out), in 2,137 cells: 1,382 with 1 to 4, 624 with 5 to 19, 131 with 20 or more.
    expect(m.summary).toBe('15 Dec 2026, UTC day: 2,716 military-flagged aircraft heard in 2,137 cells; 131 with 20 or more. The busiest: 133 flagged aircraft, over United States of America.');
    const cells = m.cells!;
    expect(cells).toHaveLength(2_137);
    expect([1, 2, 3].map((k) => cells.filter((c) => c.step === k).length)).toEqual([1_382, 624, 131]);
    expect(m.steps!.map((x) => x.label)).toEqual(['1 to 4 aircraft', '5 to 19', '20 or more']);
    // Tinted where any aircraft was heard: 5,830 cells that day, merged into one outline.
    expect(m.coverage!.type).toBe('MultiPolygon');
    expect(m.coverageLabel).toBe('Tint: aircraft heard, none flagged. Blank: none heard');
    const top = cells[0]!;
    expect([top.id, top.lat, top.lon]).toEqual(['834452fffffffff', 30.9894, -86.9657]);
    const fact = (label: string) => top.facts.find((f) => f.label === label)?.value;
    expect(fact('By six hours (UTC 00, 06, 12, 18)')).toBe('12 · 0 · 70 · 109');
    expect(fact('All aircraft heard, same hours')).toBe('133 · 27 · 251 · 395');
    expect(fact('Flagged, 7 days before')).toBe('155, 120, 161, 161, 55, 18, 85');
    expect(fact('Types')).toBe('TEX2 71, A119 30, C30J 6, 13 more');
    expect(fact('Registered in')).toBe('United States of America 133');
    expect(fact('Aircraft')).toBe('A93240 PC12 06-0692, ACFBB7 C172 N9358L, ADFDD0 BE20 92-03328, ADFED3 BE20 85-51265, ADFED6 BE20 85-51268, ADFED7 BE20 85-51270, 127 more');
    expect(top.detail).toBe('Most often TEX2 and A119 · at most 161 on the 7 days before');
    expect(m.notes.join(' ')).toContain('1 whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) was left out');
    // No callsign is kept for a day, and nothing is fetched to draw it.
    expect(JSON.stringify(m)).not.toMatch(/callsign/i);
    expect(contacted).toEqual([]);
  });

  it('draws each German radiation station by its newest reading against its own usual level, with the rain round it', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'radiation')).toMatchObject({ kind: 'points', glyph: 'symbol', symbol: 'radiation', defaultOn: false, sources: [{ id: 'bfs-odl' }, { id: 'dwd-rain' }] });
    const m = await layer('radiation');
    expect(m.state).toBe('shown');
    expect(m.summary).toBe('Hour ending 15:00 UTC, 18 Dec 2026: 1,556 stations; none at 1.3 times their usual level or more; none raised as the rule judges it.');
    expect(m.points).toHaveLength(1_556);
    const top = m.points[0]!;
    expect([top.id, top.lat, top.lon, top.label, top.detail]).toEqual(['odl-DEZ0048', 54.52, 8.67, 'Pellworm · 0.105 µSv/h', '1.15 times usual']);
    expect(top.facts.map((f) => [f.label, f.value])).toEqual([
      ['Reading', '0.105 µSv/h, 14:00 to 15:00 UTC on 18 Dec 2026'],
      ['Usual level', '0.091 µSv/h: the median of 56 hours with no rain near, 11 Dec 2026 to 17 Dec 2026'],
      ['Against usual', '1.15 times'],
      ['Rain round it', 'Rain within 30 km in the hour or the 6 before: rain raises readings for a few hours'],
      ['Judged', 'Within its usual range (raised starts at 1.3 times usual and 0.02 µSv/h above it)'],
      ['Station', 'Pellworm, BfS DEZ0048, key 010541031, 1 m above sea level. In operation. ODL-Info (odlinfo.bfs.de) shows BfS’s own graph of it'],
      ['Place', '54.52° N, 8.67° E, rounded by BfS to about 1 km'],
    ]);
    // Sized by how far above usual, from nothing at usual to full at twice it.
    expect(m.points.every((p) => p.size! >= 0 && p.size! <= 1)).toBe(true);
    expect(m.notes.join(' ')).toContain('3 stations with no reading in those hours are not drawn');
    expect(m.notes.join(' ')).toContain('EURDEP');
    expect(m.bases.map((b) => b.sourceId)).toEqual(['bfs-odl', 'dwd-rain']);
    expect(m.bases[0]!.dataTime).toBe('2026-12-18T15:00:00.000Z');
    expect(contacted).toEqual([]);
  });

  it('draws military-flagged aircraft from the live list, each by its address, with the state its address block gives', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'military-live')).toMatchObject({ kind: 'points', glyph: 'symbol', symbol: 'aircraft', defaultOn: false, sources: [{ id: 'adsb-mil', name: 'Military aircraft now' }] });
    const m = await layer('military-live');
    expect(m.state).toBe('shown');
    // 317 rows with a position heard in the last minute, 13 more from lastPosition under half an hour old; 87 with none.
    expect(m.summary).toBe('List of 15:39 UTC, 17 Dec 2026: 330 military-flagged aircraft with a recent position, most often TEX2 (54), T38 (41) and EC45 (25).');
    expect(m.points).toHaveLength(330);
    expect(m.notes.join(' ')).toContain('87 aircraft in the list had no position in the last half hour and are counted, not drawn. 14 marks are a position over a minute old, shown as last heard.');
    const c17 = m.points.find((p) => p.id === 'mil-06a248')!;
    expect(c17).toMatchObject({ lat: 43.803, lon: 11.439, label: 'C17 · A7-MAA', placed: 'point', severity: null });
    const fact = (label: string) => c17.facts.find((f) => f.label === label)?.value;
    expect(fact('Address')).toMatch(/^06A248: the 24-bit ICAO address/);
    expect(fact('Registered in')).toBe('Qatar, from the ICAO block the address falls in');
    expect(fact('Callsign')).toBe('LHOB247, as broadcast: set by the crew, not an identity');
    expect(fact('Position from')).toMatch(/^multilateration/);
    expect(fact('Place')).toBe('43.803° N, 11.439° E, over Italy');
    // Nothing is fetched to draw it.
    expect(contacted).toEqual([]);
  });

  it('marks places where two or more aircraft at cruise height reported barely moving, with how many jumped there', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    expect(info.layers.find((l) => l.id === 'spoofing')).toMatchObject({ kind: 'points', glyph: 'symbol', symbol: 'spoofing', defaultOn: true, sources: [{ id: 'adsb-history', name: 'Aircraft archive, by day' }] });
    const sp = await layer('spoofing');
    expect(sp.state).toBe('shown');
    expect(sp.summary).toBe('15 Dec 2026, UTC day: 11 places where two or more aircraft at cruise height reported barely moving, a sign of GNSS spoofing. The largest: 10 aircraft, in Russia.');
    expect(sp.bases.map((b) => [b.sourceId, b.dataTime, b.day])).toEqual([['adsb-history', '2026-12-15T00:00:00.000Z', true]]);
    expect(sp.points.map((p) => [p.lat, p.lon, p.label.split(' ')[0], p.facts.find((f) => f.label === 'Place')!.value.split(', ').slice(2).join(', ')])).toEqual([
      [55.974, 37.414, '10', 'in Russia'],
      [24.777, 51.976, '9', 'over water'],
      [31.717, 35.999, '8', 'in Jordan'],
      [14.633, 97.902, '5', 'over water'],
      [48.986, 24.526, '5', 'in Ukraine'],
      [19.886, 95.977, '4', 'in Myanmar'],
      [20.952, 95.751, '4', 'in Myanmar'],
      [55.276, 34.458, '2', 'in Russia'],
      [25.133, 52.892, '2', 'over water'],
      [59.885, 30.54, '2', 'in Russia'],
      [32.516, 74.8, '2', 'in India'],
    ]);
    const gulf = sp.points[1]!;
    expect([gulf.label, gulf.detail, gulf.time, gulf.placed, gulf.severity]).toEqual([
      '9 aircraft at cruise height reported barely moving here',
      '01:05 to 01:13 UTC, at 26,025 to 38,550 ft · 8 jumped here faster than any aircraft can fly',
      '2026-12-15T01:05:39.000Z',
      'point',
      null,
    ]);
    expect(gulf.facts.map((f) => [f.label, f.value])).toEqual([
      ['Aircraft', '9 different aircraft'],
      ['Height', '26,025 to 38,550 ft, barometric: not from GNSS'],
      ['Movement', '0.1 to 3 m/s, averaged over each stretch of 5 minutes or more'],
      ['When', '01:05 to 01:13 UTC, 15 Dec 2026'],
      ['Jumped here', '8 of 9, moving more than 650 m/s between two positions; 4 left the same way'],
      ['Before the jump', 'Over water 7, United Arab Emirates 1: where each was reported just before, to 0.1°'],
      ['Spread', 'All within 50 m of this point'],
      ['Place', '24.78° N, 51.98° E, over water'],
    ]);
    // Near Moscow the positions crawled rather than stood, and no aircraft was seen jumping there.
    expect(sp.points[0]!.facts.filter((f) => ['Movement', 'Jumped here', 'Spread'].includes(f.label)).map((f) => f.value)).toEqual([
      '23 to 30 m/s, averaged over each stretch of 5 minutes or more',
      'None seen',
      'All within 0.7 km of this point',
    ]);
    expect(sp.points[2]!.facts.find((f) => f.label === 'Before the jump')!.value).toMatch(/^Over water 5:/);
    // Larger for more aircraft: two is the smallest drawn.
    expect(sp.points.map((p) => p.size)).toEqual([1, 0.875, 0.75, 0.375, 0.375, 0.25, 0.25, 0, 0, 0, 0]);
    expect(sp.notes.join(' ')).toMatch(/76 stretches at cruise height barely moving were found; 53 fell in these places\./);
    expect(sp.notes.join(' ')).toMatch(/343 aircraft made 964 moves between two positions faster than 650 m\/s\./);
    expect(sp.notes.join(' ')).toMatch(/release v2026\.12\.15-planes-readsb-prod-0 with rule 2\. No aircraft is named/);
    expect(sp.cells).toEqual([]);
  });

  it('opens a UCDP event with its range of days, its place as UCDP knows it, and its estimates as published', async () => {
    const res = await app.inject(`/api/items/${encodeURIComponent('event:ucdp-candidate:648947')}`);
    expect(res.statusCode).toBe(200);
    const item = res.json<ApiItem>();
    expect(item.kindLabel).toBe('Conflict event (UCDP)');
    expect(item.label).toBe('State-based conflict in Ukraine (whole country): 5,640 deaths');
    expect([item.when, item.day]).toEqual(['1 to 31 Oct 2026', true]);
    expect(item.location).toEqual({ lat: 49, lon: 32, note: 'a point standing for the whole country' });
    const facts = Object.fromEntries(item.statements[0]!.facts.map((f) => [f.label, f]));
    expect(facts['Between']!.value).toBe('1 to 31 Oct 2026');
    expect(facts['Deaths, best estimate']!.value).toBe(5640);
    expect(facts['Deaths, best estimate']!.note).toBe('UCDP’s low 5,640, high 4,157. These do not nest as UCDP defines them; shown as published.');
    expect(facts['Deaths by side, best estimate']!.value).toEqual(['Government of Russia (Soviet Union): 5,640', 'Government of Ukraine: 0', 'Civilians: 0', 'Unknown: 0']);
    expect(facts['Reporting']!.value).toMatch(/^A total the source gave for several incidents/);
    expect(facts['Release']!.value).toBe('UCDP Candidate 26.0.10 (October 2026)');
    expect(item.statements[0]!.basis).toMatchObject({ sourceId: 'ucdp-candidate', mode: 'sample', day: true });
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

  it('draws launch and re-entry hazard areas, the FAA’s as published and NGA’s as read from the words', async () => {
    const l = await layer('launch-hazards');
    expect(l.state).toBe('shown');
    expect(l.bases.map((b) => b.sourceId)).toEqual(['faa-tfr', 'nga-warnings']);
    expect(l.points).toEqual([]);
    const faa = l.areas.filter((a) => a.drawn === 'published');
    const nga = l.areas.filter((a) => a.drawn === 'read-from-text');
    expect(faa).toHaveLength(9);
    expect(faa.every((a) => a.label.endsWith('· Space operations'))).toBe(true);
    expect(new Set(nga.map((a) => a.open)).size).toBe(17);
    expect(l.summary).toBe('36 hazard areas from 9 FAA space-operations restrictions and 17 NGA warnings for rocket launches and falling stages or debris, as listed when the data was obtained.');
    expect(l.notes.join(' ')).toMatch(/read by Tesserae from the coordinates/);

    // The FAA's own times and limits, from its detail file.
    const cape = l.areas.find((a) => a.open === 'event:faa-tfr:6-3494')!;
    expect([cape.from, cape.until]).toEqual(['2026-12-20T08:22:00.000Z', '2026-12-20T11:49:00.000Z']);
    const facts = Object.fromEntries(cape.facts.map((f) => [f.label, f.value]));
    expect(facts['Issued under']).toBe('14 CFR 91.143');
    expect(facts['Altitudes, Area A']).toBe('the surface to FL180');
    expect(cape.words).toMatch(/^!FDC 6\/3494 /);
    expect(cape.url).toBe('https://tfr.faa.gov/tfr3/?page=detail_6_3494');

    // An NGA warning in three lettered parts, each with its own window as written.
    const parts = nga.filter((a) => a.open === 'event:nga-warnings:NAVAREA-XII-887-26');
    expect(parts.map((a) => a.label).sort()).toEqual(['A', 'B', 'C'].map((p) => `NAVAREA XII 887/26 · Rocket launch, part ${p}`));
    const b = parts.find((a) => a.label.endsWith('part B'))!;
    expect(b.when).toMatch(/^191635Z TO 192059Z DEC, ALTERNATE/);
    expect(b.geometry.type).toBe('Polygon');
    expect(b.words).toContain('30-46.00N 118-15.00W');
    expect(b.detail).toBe('North Pacific, California');
    // Every shape read from text carries the words it was read from, and a closed ring when it is an area.
    for (const a of nga) {
      expect(a.words.length, a.id).toBeGreaterThan(20);
      if (a.geometry.type === 'Polygon') expect(a.geometry.coordinates[0]![0]).toEqual(a.geometry.coordinates[0]!.at(-1));
    }
  });

  it('draws firing, operations and attacks at sea, and counts the routine notices it leaves out', async () => {
    const s = await layer('sea-hazards');
    expect(s.state).toBe('shown');
    expect(s.areas.every((a) => a.drawn === 'read-from-text')).toBe(true);
    expect(s.summary).toMatch(/^108 areas or positions from 77 warnings: hazardous operations 62, security incident 6, .*GNSS interference 1\.$/);
    // Mines reported off Romania: within 5 miles of one position, drawn as that circle.
    const mines = s.areas.find((a) => a.open === 'event:nga-warnings:HYDROLANT-2017-23')!;
    expect(mines.shape).toBe('circle');
    expect(mines.facts.find((f) => f.label === 'Shape')!.value).toBe('Within 5 nautical miles of one position');
    // A position that the words do not say bounds an area stays a position.
    const gnss = s.areas.find((a) => a.open === 'event:nga-warnings:HYDROPAC-627-26')!;
    expect([gnss.shape, gnss.geometry.type]).toEqual(['points', 'MultiPoint']);
    expect(gnss.detail).toContain('U.A.E.');
    expect(s.notes.join(' ')).toMatch(/325 routine notices .* counted, not drawn/);
    expect(s.notes.join(' ')).toMatch(/HYDROLANT 2305\/26/);
  });

  it('draws US airspace restrictions other than space operations, and counts those with no area', async () => {
    const a = await layer('airspace');
    expect(a.state).toBe('shown');
    expect(a.areas).toHaveLength(48);
    expect(new Set(a.areas.map((x) => x.id.split('#')[0])).size).toBe(38);
    expect(a.areas.some((x) => /Space operations/.test(x.label))).toBe(false);
    expect(a.summary).toBe('48 restricted areas from 38 FAA restrictions in force or scheduled when the list was obtained: security 28, VIP movement 5, hazard 5.');
    expect(a.notes.join(' ')).toMatch(/16 restrictions in the FAA’s list have no area/);
    // The map service draws some restrictions as several shapes and names none of them: they are numbered.
    expect(a.areas.filter((x) => x.label.startsWith('TFR 6/2481 ')).map((x) => x.label).sort()).toEqual([1, 2, 3, 4].map((n) => `TFR 6/2481 · Security, shape ${n} of 4`));
    expect(a.areas.every((x) => x.sourceId === 'faa-tfr')).toBe(true);
  });

  it('opens a warning or restriction with its own words and times', async () => {
    const item = async (id: string) => {
      const res = await app.inject(`/api/items/${encodeURIComponent(id)}`);
      expect(res.statusCode, id).toBe(200);
      return res.json<ApiItem>();
    };
    const tfr = await item('event:faa-tfr:6-3494');
    expect(tfr.label).toBe('TFR 6/3494: space operations, Cape Canaveral, FL');
    const t = Object.fromEntries(tfr.statements[0]!.facts.map((f) => [f.label, f.value]));
    expect(t['In force from']).toBe('2026-12-20T08:22:00.000Z');
    expect(t['Altitudes']).toEqual(['Area A: the surface to FL180']);
    expect(tfr.statements[0]!.basis.mode).toBe('sample');

    const nav = await item('event:nga-warnings:NAVAREA-XII-887-26');
    expect(nav.label).toBe('NAVAREA XII 887/26: rocket launch, North Pacific, California');
    const n = Object.fromEntries(nav.statements[0]!.facts.map((f) => [f.label, f.value]));
    expect(n['To be cancelled']).toBe('2026-12-26T01:16:00.000Z');
    expect(n['Replaces']).toEqual(['NAVAREA XII 879/26']);
    expect(n['Shapes read from the text']).toBe(3);
    expect(String(n['Warning text'])).toMatch(/^NAVAREA XII 887\/26\./);

    // A warning first issued in 2023 and still listed is kept while NGA lists it.
    const old = await item('event:nga-warnings:HYDROLANT-2017-23');
    expect(old.time).toBe('2023-09-07T15:40:00.000Z');
    expect(old.label).toBe('HYDROLANT 2017/23: security incident, Black Sea, Romania');
  });

  it('says plainly that outage data is not held on a fresh copy', async () => {
    const o = await layer('outages');
    expect(o.state).toBe('not-held');
    expect(o.countries).toEqual([]);
    expect(o.notes.join(' ')).toMatch(/pnpm capture ioda/);
  });

  it('gives every mark its own id within its layer, so the page never confuses two', async () => {
    const info = (await app.inject('/api/map/layers')).json<ApiMapLayers>();
    for (const { id } of info.layers) {
      const l = await layer(id);
      const ids = [...l.points.map((p) => p.id), ...l.areas.map((a) => a.id), ...l.cells.map((c) => c.id), ...l.countries.map((c) => c.iso2)];
      expect(ids.length - new Set(ids).size, id).toBe(0);
    }
    // GDELT's Saudi Arabia, placed only at the country, shares its centre with a place GDELT names there.
    const c = await layer('conflict');
    expect(c.points.filter((p) => p.lat === 25 && p.lon === 45).map((p) => [p.id, p.placed])).toEqual([
      ['conflict:25,45:country', 'country'],
      ['conflict:25,45', 'point'],
    ]);
  });

  it('lists what is held near a spot, from every layer and all held time, nearest first', async () => {
    // Where the tanker stopped, in the North Sea: the stop and the finding it started, at the spot.
    const res = await app.inject('/api/map/near?lat=56.1436&lon=6.3942');
    expect(res.statusCode).toBe(200);
    const n = res.json<ApiMapNear>();
    expect(n.km).toBe(100);
    expect(n.near?.words).toBe('North Sea');
    expect(n.layers.slice(0, 2).map((l) => [l.layer, l.nearestKm])).toEqual([
      ['ship-stops', 0],
      ['findings', 0],
    ]);
    expect(n.items.find((i) => i.layer === 'findings')).toMatchObject({ kind: 'point', km: 0, severity: 'elevated', label: 'Ship stopped at sea: ANATOLY KOLODKIN' });
    // Each layer's count is whole; only the nearest few are listed, nearest first.
    for (const l of n.layers) {
      const listed = n.items.filter((i) => i.layer === l.layer);
      expect(listed.length).toBe(Math.min(l.n, NEAR_PER_LAYER));
      expect(listed.map((i) => i.km)).toEqual([...listed.map((i) => i.km)].sort((a, b) => a - b));
      expect(listed.every((i) => i.km <= 100)).toBe(true);
      expect(l.sample).toBe(true);
    }
    // A layer that is off at first is read too: ship stops are off until chosen.
    expect(n.layers.some((l) => l.layer === 'ship-stops')).toBe(true);
    expect(n.notRead.map((x) => x.layer)).toEqual(['outages']);

    // In Berlin, inside a shaded country and a cell: both are 0 km away.
    // Beside Ukraine's one mark: the places in it, never the whole country's dead as if they were at the spot.
    const fought = (await layer('violence')).countries.find((c) => c.iso2 === 'UA')!.mark!;
    const beside = (await app.inject(`/api/map/near?lat=${fought.lat}&lon=${fought.lon}`)).json<ApiMapNear>().items.filter((i) => i.layer === 'violence');
    expect(beside.length).toBeGreaterThan(0);
    expect(beside.every((i) => i.kind === 'point')).toBe(true);
    const berlin = (await app.inject('/api/map/near?lat=52.5&lon=13.4')).json<ApiMapNear>();
    expect(berlin.items.find((i) => i.layer === 'c2')).toMatchObject({ kind: 'country', id: 'DE', km: 0 });
    expect(berlin.items.find((i) => i.layer === 'military')).toMatchObject({ kind: 'cell', km: 0 });

    // Mid-Pacific: nothing held, and said so by an empty list, not a guess.
    const pacific = (await app.inject('/api/map/near?lat=0&lon=-140')).json<ApiMapNear>();
    expect([pacific.items, pacific.layers]).toEqual([[], []]);
    expect((await app.inject('/api/map/near?lat=95&lon=0')).statusCode).toBe(400);
    expect((await app.inject('/api/map/near?lat=10')).statusCode).toBe(400);
    expect(contacted).toEqual([]);
  });

  it('pins what the brief raises, in its order, and lists what the map cannot place', async () => {
    const res = await app.inject('/api/map/overview');
    expect(res.statusCode).toBe(200);
    const o = res.json<ApiMapOverview>();
    // The brief's own list, in its order: each raised item is either pinned or listed as not on the map.
    const brief = (await app.inject('/api/brief/attention')).json<ApiAttentionList>().items;
    expect([...o.raised.map((r) => r.subjectId), ...o.offMap.map((x) => x.subjectId)].sort()).toEqual(brief.map((i) => i.subjectId).sort());
    const order = brief.map((i) => i.subjectId);
    expect(o.raised.map((r) => order.indexOf(r.subjectId))).toEqual([...o.raised.map((r) => order.indexOf(r.subjectId))].sort((a, b) => a - b));
    expect(o.raised.map((r) => [r.n, r.layer, r.severity, r.lat, r.lon, r.short, r.where, r.time, r.basis])).toEqual([
      [1, 'findings', 'elevated', 56.1436, 6.3942, 'Ship stopped at sea', '56.14° N, 6.39° E', '2026-12-15T05:10:07.000Z', 'signals + financial'],
      // The finding's own words already say where, so no position is repeated.
      [2, 'findings', 'elevated', 25.1222, 56.3342, 'GNSS warning measured', null, '2026-12-15T00:00:00.000Z', 'published reporting + signals'],
    ]);
    expect(o.raised[0]!.what).toBe('Ship stopped at sea: ANATOLY KOLODKIN');
    // Every source here shows a stored sample, and a sample is never new.
    expect(o.raised.map((r) => r.isNew)).toEqual([false, false]);
    // What each pin's icon and label say: what it is, and where in a few words.
    expect(o.raised.map((r) => [r.kind, r.tag, r.at, r.region, r.lasted])).toEqual([
      ['ship', 'Ship stopped at sea', 'North Sea', 'North Sea', null],
      ['gnss', 'GPS interference', 'near Al Fujayrah', 'United Arab Emirates', null],
    ]);
    // Each pin stands for a mark the layer itself draws, at the same place.
    const findings = await layer('findings');
    for (const r of o.raised) {
      const p = findings.points.find((x) => x.id === r.mark.id);
      expect(p, r.mark.id).toBeDefined();
      expect([p!.lat, p!.lon]).toEqual([r.lat, r.lon]);
    }
    expect(o.offMap.map((x) => x.domain)).toEqual(['cyber', 'cyber', 'cyber', 'cyber', 'space']);
    // Built from what is held: nothing is asked of any outside service.
    expect(contacted).toEqual([]);
  });

  it('gives each finding its own sources and its placed pieces, and each ship its own lists', async () => {
    const findings = await layer('findings');
    const bases = new Set(findings.bases.map((b) => b.sourceId));
    const ship = findings.points.find((p) => p.id.startsWith('finding:ship-stop:'))!;
    const gnss = findings.points.find((p) => p.id.startsWith('finding:gnss-warning:'))!;
    // Only the sources its pieces came from, out of the 20 the layer reads; each is one of the layer's own.
    expect(findings.bases.length).toBe(20);
    expect(ship.sources).toEqual(['ais-denmark', 'ofac-sdn', 'uk-sanctions', 'eu-ships']);
    expect(gnss.sources).toEqual(['nga-warnings', 'adsb-history']);
    for (const p of findings.points) for (const id of p.sources ?? []) expect(bases.has(id), id).toBe(true);
    // Its pieces that have a place, each where its source places it, with its distance from where the finding started. A list names no place.
    expect(ship.evidence!.map((e) => [e.role, e.kind, e.distanceKm])).toEqual([['anchor', 'signals', null]]);
    expect(gnss.evidence!.map((e) => [e.role, e.kind, e.counted, e.distanceKm, e.sourceId])).toEqual([
      ['anchor', 'published', true, null, 'nga-warnings'],
      ['support', 'signals', true, 102, 'adsb-history'],
      ['support', 'signals', true, 113, 'adsb-history'],
      ['support', 'signals', true, 137, 'adsb-history'],
    ]);
    expect([gnss.evidence![0]!.lat, gnss.evidence![0]!.lon]).toEqual([gnss.lat, gnss.lon]);
    // A ship names the ship report it was heard in and only the lists that name it.
    const stops = await layer('ship-stops');
    const kolodkin = stops.points.find((p) => p.label.startsWith('ANATOLY KOLODKIN'))!;
    expect(kolodkin.sources).toEqual(['ais-denmark', 'ofac-sdn', 'uk-sanctions', 'eu-ships']);
    expect(stops.points.filter((p) => p.sources!.length === 1).length).toBeGreaterThan(0);
    for (const p of stops.points) expect(p.sources![0]).toBe('ais-denmark');
  });

  it('shows each layer for a time window, in its own terms, and says what the window left out', async () => {
    // Every source here shows a stored sample, so the window ends at the newest data held by the server's clock (16 Dec 18:30 UTC).
    const o = (await app.inject('/api/map/overview?window=7d')).json<ApiMapOverview>();
    expect(o.window).toMatchObject({ id: '7d', label: '7 days', anchored: 'newest-held' });
    expect(o.window.to <= '2026-12-16T18:30:00Z').toBe(true);
    expect(Date.parse(o.window.to) - Date.parse(o.window.from!)).toBe(7 * 86400_000);
    // The pins are the same whatever the window.
    expect((await app.inject('/api/map/overview?window=24h')).json<ApiMapOverview>().raised.map((r) => r.n)).toEqual(o.raised.map((r) => r.n));
    const at = async (id: string, w: string) => {
      const res = await app.inject(`/api/map/layers/${id}?window=${w}`);
      expect(res.statusCode, `${id} ${w}`).toBe(200);
      return res.json<ApiMapLayer>();
    };
    // By item: the USGS sample's 121 earthquakes run from 16 Nov to 11 Dec.
    const from = o.window.from!;
    const quakes = await layer('quakes');
    const q7 = await at('quakes', '7d');
    expect(q7.points.map((p) => p.id)).toEqual(quakes.points.filter((p) => p.time! >= from).map((p) => p.id));
    expect(q7.window).toMatchObject({ by: 'item', held: 121, older: 121 - q7.points.length, newest: quakes.points.map((p) => p.time!).sort().at(-1) });
    expect(q7.window!.newest!.slice(0, 10)).toBe('2026-12-11');
    expect((await at('quakes', 'all')).points).toHaveLength(121);
    // By period: GDACS's current alerts are kept however long ago they began.
    const h = await at('hazards', '24h');
    expect(h.points.length).toBeGreaterThan(0);
    expect(h.points.every((p) => p.until === null || p.severity)).toBe(true);
    // UCDP publishes a month at a time, some weeks behind: its newest month is drawn, dated, but never as the last 24 hours.
    const v = await at('violence', '7d');
    expect(v.points).toHaveLength(1447);
    expect(v.window).toEqual({
      by: 'latest',
      held: 1447,
      older: 0,
      newest: '2026-10-31T00:00:00.000Z',
      dated: true,
      note: 'Its newest month held, to 31 Oct 2026, is older than the last 7 days. UCDP’s researchers publish a month at a time, some weeks behind, so it is drawn all the same, with its date.',
    });
    const v24 = await at('violence', '24h');
    expect(v24.state).toBe('empty');
    expect(v24.window).toMatchObject({ by: 'latest', held: 1447, older: 1447 });
    expect(v24.window!.note).toBe('Its data, from 31 Oct 2026, is older than the last 24 hours, so nothing is drawn. Choose a longer window to see it.');
    // As a whole: a day of aircraft, by its data time.
    expect((await at('gnss', '7d')).cells).toHaveLength(1082);
    // Upcoming launches are not limited by the window.
    expect((await at('launches', '24h')).points).toHaveLength((await layer('launches')).points.length);
    // Without a window, as before; a window that is not offered is refused.
    expect((await layer('quakes')).window).toBeUndefined();
    expect((await app.inject('/api/map/layers/quakes?window=1y')).statusCode).toBe(400);
    expect((await app.inject('/api/map/overview?window=1y')).statusCode).toBe(400);
    expect(contacted).toEqual([]);
  });

  it('names where each raised item is, from the bundled Natural Earth names', async () => {
    const o = (await app.inject('/api/map/overview')).json<ApiMapOverview>();
    // The tanker stopped in the North Sea, far from any town; the GNSS finding sits on Al Fujayrah, as Natural Earth spells it.
    expect(o.raised.map((r) => r.near)).toEqual([
      { words: 'North Sea', short: 'in the North Sea', area: 'North Sea', areaKind: 'sea', town: null },
      { words: 'near Al Fujayrah, United Arab Emirates', short: 'near Al Fujayrah', area: 'United Arab Emirates', areaKind: 'country', town: { name: 'Al Fujayrah', country: 'United Arab Emirates', km: 0 } },
    ]);
  });

  it('says where a position is: a town within 50 km, else its country or sea', () => {
    // Sheremetyevo, where 10 aircraft reported barely moving: Moscow is 27 km away and outranks the towns nearer.
    expect(placeAt(55.974, 37.414)).toMatchObject({ words: 'near Moscow, Russia', short: 'near Moscow', town: { name: 'Moscow', km: 27 } });
    // Over the Gulf, 72 km from Doha: the sea's name only.
    expect(placeAt(24.777, 51.976)).toMatchObject({ words: 'Persian Gulf', short: 'in the Persian Gulf', town: null });
    // At sea within 50 km of a town: the sea, off the town.
    expect(placeAt(60.1, 24.95)).toMatchObject({ words: 'Gulf of Finland, off Helsinki', short: 'off Helsinki', areaKind: 'sea' });
    // A gulf wins over the sea it opens into, and an ocean names what no sea covers.
    expect(seaAt(60, 26)).toBe('Gulf of Finland');
    expect(seaAt(30, -40)).toBe('North Atlantic Ocean');
    // Land with no town near: the country, with "the" where English needs it.
    expect(placeAt(39, -100)).toMatchObject({ words: 'United States of America', short: 'in the United States of America', areaKind: 'country' });
    expect(placeAt(-25, 130).short).toBe('in Australia');
    // A town only as important as asked for.
    expect(townNear(31.13, 73.92, 100, 4)?.name).toBe('Lahore');
    expect(townNear(29.37, -99.76, 100, 4)).toBeNull();
  });

  it('groups the busiest activity not raised, names each group and counts it, for the window', async () => {
    const o = (await app.inject('/api/map/overview?window=7d')).json<ApiMapOverview>();
    // The deadliest countries by UCDP's best estimates for the month; then GNSS cells over 10% within 300 km of one another: the largest groups, by how many cells each holds; then the spoofing places with most aircraft.
    expect(o.busiest.map((b) => [b.layer, b.rank, b.name, b.amount])).toEqual([
      ['violence', 1, 'Ukraine', '6,194 deaths'],
      ['violence', 2, 'Yemen', '1,573 deaths'],
      ['violence', 3, 'Nigeria', '969 deaths'],
      ['violence', 4, 'Sudan', '730 deaths'],
      ['violence', 5, 'Pakistan', '545 deaths'],
      ['violence', 6, 'Ethiopia', '388 deaths'],
      ['violence', 7, 'Dem. Rep. Congo', '345 deaths'],
      ['violence', 8, 'Colombia', '309 deaths'],
      ['gnss', 1, 'Baltic Sea', '104 cells'],
      ['gnss', 2, 'Black Sea', '98 cells'],
      ['gnss', 3, 'Myanmar', '49 cells'],
      ['gnss', 4, 'around Damascus', '17 cells'],
      ['gnss', 5, 'Caspian Sea', '14 cells'],
      ['gnss', 6, 'around Lahore', '13 cells'],
      ['gnss', 7, 'around Moscow', '13 cells'],
      ['gnss', 8, 'United States of America', '10 cells'],
      ['spoofing', 1, 'near Moscow', '10 aircraft'],
      ['spoofing', 2, 'Persian Gulf', '9 aircraft'],
      ['spoofing', 3, 'near Amman', '8 aircraft'],
    ]);
    // What the map writes beside each: a rounded count with its month, or what is going on there. The count is never called today's.
    expect(o.busiest.filter((b) => b.layer === 'violence').map((b) => b.says).slice(0, 2)).toEqual(['~6,200 killed, Oct', '~1,600 killed, Oct']);
    expect([...new Set(o.busiest.filter((b) => b.layer !== 'violence').map((b) => b.says))]).toEqual(['GPS interference', 'False GPS positions']);
    const ukraine = o.busiest[0]!;
    expect(ukraine.what).toBe('deaths in 256 events of organised violence in October 2026, by UCDP’s best estimates');
    // Its count is the sum of UCDP's best estimates for events within the month, and choosing it chooses its country in the layer, which says the same.
    const fought = await layer('violence');
    expect(ukraine.mark).toEqual({ kind: 'country', id: 'UA' });
    for (const b of o.busiest.filter((x) => x.layer === 'violence')) {
      const c = fought.countries.find((x) => x.iso2 === b.mark.id)!;
      expect([c.name, c.value, c.mark!.says]).toEqual([b.name, b.count, b.says]);
    }
    const baltic = o.busiest.find((b) => b.layer === 'gnss')!;
    expect(baltic.also).toBe('Finland 21, Lithuania 14, Poland 11 and 8 more');
    expect(baltic.what).toBe('cells where over 10% of aircraft reported their position accuracy dropping');
    expect(baltic.time).toBe('2026-12-15T00:00:00.000Z');
    // A group named by a town still says where its cells are, by country and sea.
    expect(o.busiest.find((b) => b.name === 'around Damascus')).toMatchObject({ place: 'around Damascus, Syria', also: 'Syria 8, Mediterranean Sea 7, Jordan 1 and 1 more' });
    // Each group's mark is the strongest of its cells, drawn by its layer; its box holds the whole group.
    const gnss = await layer('gnss');
    const strongest = gnss.cells.find((c) => c.id === baltic.mark.id)!;
    expect(strongest.step).toBe(2);
    const [w, s, e, n] = baltic.bounds;
    expect(strongest.lon >= w && strongest.lon <= e && strongest.lat >= s && strongest.lat <= n).toBe(true);
    expect(o.busiestMethod[0]).toContain('by its best estimates');
    expect(o.busiestMethod[1]).toContain('within 300 km of another');
    // The day of aircraft and UCDP's month are older than the last 24 hours: nothing is grouped then.
    expect((await app.inject('/api/map/overview?window=24h')).json<ApiMapOverview>().busiest).toEqual([]);
    expect(contacted).toEqual([]);
  });

  it('serves the place names, and the towns on their own, compressed', async () => {
    const names = await app.inject({ url: '/api/basemap/names', headers: { 'accept-encoding': 'gzip' } });
    expect(names.statusCode).toBe(200);
    expect(names.headers['content-encoding']).toBe('gzip');
    const body = JSON.parse(gunzipSync(names.rawPayload).toString('utf8')) as ApiMapNames;
    expect(body.countries.find((c) => c[0] === 'Brazil')).toEqual(['Brazil', 'BR', -49.56, -12.1, 1.7, 2]);
    expect(body.seas.find((x) => x[0] === 'Baltic Sea')?.slice(0, 2)).toEqual(['Baltic Sea', 'sea']);
    // A sea cut by the date line is boxed on the side holding more of it, so going to it does not frame a band round the world; only the polar oceans span every longitude.
    expect(body.seas.find((x) => x[0] === 'Bering Sea')?.slice(6)).toEqual([-180, 51.08, -161.44, 66.06]);
    expect(body.seas.filter((x) => x[8] - x[6] > 180).map((x) => x[0]).sort()).toEqual(['Arctic Ocean', 'Southern Ocean']);
    const towns = (await app.inject('/api/basemap/towns')).json<ApiMapTowns>();
    expect(towns.towns).toHaveLength(7342);
    expect(towns.towns.find((t) => t[0] === 'Al Fujayrah')).toEqual(['Al Fujayrah', 25.123, 56.337, 7, 6.7, 'United Arab Emirates', 'Fujairad']);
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
      countryAt: () => null,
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
