/**
 * The Geo screen and country pages on the real bundled samples.
 *
 * Every figure here was worked out separately, in Python, from the raw
 * sample files (not through Tesserae's parsers): points placed with shapely
 * (GEOS) over the bundled basemap, H3 cells with h3-py, codes mapped with
 * the countrycode crosswalk plus the few states it lacks, and the sanctions
 * XML read element by element. A listing is counted once per country it
 * names, by address or nationality and separately by flag.
 *
 * UCDP: 48 countries; most deaths in Ukraine (6,195), Yemen (1,747),
 * Nigeria (993), Sudan (733), Ethiopia (653). Ukraine has 257 events from
 * 30 Sep to 31 Oct 2026, best 6,195, low 6,118, high 6,164 (one event does
 * not nest, so the summed best is above the summed high); one is placed in
 * Russia and one is placed only at the country; four are being checked.
 * Israel (666) has 107 events, best 147, all placed in Palestine; Palestine
 * has none coded to it. Myanmar has 48 events in 3 conflicts, best 132, low
 * 132, high 202; one more event placed in Myanmar is coded to India.
 *
 * GDELT's one 15-minute file: 219 located material-conflict events coded to
 * 33 countries; most in the United States (58), Russia (29), Israel (21),
 * Ukraine (21), the United Kingdom (12). Israel's 21 are at 3 places, 13
 * of them in Palestine by position; Palestine has 4 at 3 places.
 *
 * GDACS: four orange alerts current or ended in the 30 days before capture,
 * coded to Albania, Aruba, Belize and Burundi.
 *
 * Aircraft, 15 Dec 2026: cells at 2% or more in 57 countries; most cells
 * over 10% in Myanmar (32, with 14 at 2 to 10%), Russia (25, 6), Romania
 * (24, 42), Finland (21, 12), Turkey (18, 41). Ukraine: 33 cells heard, 2
 * over 10%, 2 at 2 to 10%. The United States: 4,978 heard, 15 and 96.
 * Spoofing: 11 places; on land, Russia 3 places (14 aircraft), Myanmar 2
 * (8), Jordan 1 (8), Ukraine 1 (5), India 1 (2); the rest over water.
 *
 * Sanctions samples (subsets): Russia is named by 373 OFAC listings by
 * address or nationality and 243 by flag, by UK 41 and 118, by EU 845 and
 * none; then Iran 599 listings in all, Panama 409, China 317, North Korea
 * 173. Ukraine: OFAC 39, EU 3. Palestine: OFAC 10, UK 6. Israel: OFAC 3,
 * UK 2.
 *
 * MISP actors: Russia 84, Palestine 9, Ukraine 8, Israel 5, United States
 * 5. Launch Library: the United States 16 upcoming and 12 recent; Russia
 * 3 recent (its one upcoming launch also flew, so is counted once).
 * CelesTrak, in orbit: CIS 6,683 (1,742 payloads, 1,054 rocket bodies,
 * 3,887 debris), US 18,799, Israel 24, Ukraine 7, Jordan 1 (code JOR,
 * which CelesTrak's list of owners does not define).
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCountryRollup, countryPage } from '@tesserae/analysis';
import type { ApiAttention, ApiCountry, ApiCountryFact, ApiCountryFactId, ApiGeoOverview } from '@tesserae/core';
import { SOURCES } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { COUNTRIES_AS_OF, countries, countryIsoAt, disputedAreas } from '../src/countries';
import { memoryStores } from '../src/db';
import { InfraCache, SanctionsCache } from '../src/investigate';
import { CountryRangeCache } from '../src/map';
import { StoreReader } from '../src/reader';
import { reposFor } from '../src/repos';
import { ThreatCache } from '../src/threat';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
const clock = new Date('2026-12-16T18:30:00Z');
let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
let repos: ReturnType<typeof reposFor>;
let overview: ApiGeoOverview;
const pages = new Map<string, ApiCountry>();

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  app = await buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent', TESSERAE_OFFLINE: '1' }), stores, repos, sources: SOURCES, gateway: null, now: () => clock });
  const res = await app.inject('/api/geo');
  expect(res.statusCode).toBe(200);
  overview = res.json<ApiGeoOverview>();
  for (const c of ['UA', 'RU', 'IL', 'PS', 'MM', 'US', 'JO']) {
    const r = await app.inject(`/api/geo/countries/${c.toLowerCase()}`);
    expect(r.statusCode, c).toBe(200);
    pages.set(c, r.json<ApiCountry>());
  }
}, 60_000);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

const fact = (c: string, id: ApiCountryFactId): ApiCountryFact => pages.get(c)!.facts.find((f) => f.id === id)!;
const figure = (c: string, id: ApiCountryFactId, label: string) => fact(c, id).figures.find((f) => f.label === label)?.value;
const count = (f: ApiCountryFact) => (f.state === 'shown' ? f.items.length + f.more : 0);
const kind = (id: ApiCountryFactId) => overview.kinds.find((k) => k.id === id)!;

describe('the Geo overview', () => {
  it('shows each kind of signal on its own, with its period and where it counts most', () => {
    expect(overview.kinds.map((k) => k.id)).toEqual(['ucdp', 'gdelt', 'hazards', 'outages', 'gnss', 'spoofing']);
    expect(kind('ucdp').countries).toBe(48);
    expect(kind('ucdp').leaders.map((l) => [l.iso2, l.text])).toEqual([
      ['UA', '6,195 deaths in 257 events'],
      ['YE', '1,747 deaths in 262 events'],
      ['NG', '993 deaths in 146 events'],
      ['SD', '733 deaths in 66 events'],
      ['ET', '653 deaths in 231 events'],
    ]);
    expect(kind('ucdp').period).toBe('UCDP release 26.0.10: events from 19 Apr 2026 to 6 Nov 2026');
    expect(kind('gdelt').countries).toBe(33);
    expect(kind('gdelt').leaders.map((l) => [l.iso2, l.value])).toEqual([
      ['US', 58],
      ['RU', 29],
      ['IL', 21],
      ['UA', 21],
      ['GB', 12],
    ]);
    expect(kind('hazards').leaders.map((l) => l.iso2).sort()).toEqual(['AL', 'AW', 'BI', 'BZ']);
    expect(kind('gnss').countries).toBe(57);
    expect(kind('gnss').leaders.map((l) => [l.iso2, l.text])).toEqual([
      ['MM', '32 cells over 10%, 14 at 2 to 10%'],
      ['RU', '25 cells over 10%, 6 at 2 to 10%'],
      ['RO', '24 cells over 10%, 42 at 2 to 10%'],
      ['FI', '21 cells over 10%, 12 at 2 to 10%'],
      ['TR', '18 cells over 10%, 41 at 2 to 10%'],
    ]);
    const chip = (iso2: string, id: string) => overview.countries.find((c) => c.iso2 === iso2)!.signals.find((x) => x.id === id)!.text;
    expect(chip('AL', 'gnss')).toBe('1 cell at 2 to 10%');
    expect(chip('AT', 'gnss')).toBe('2 cells at 2 to 10%');
    expect(kind('spoofing').leaders.map((l) => [l.iso2, l.text])).toEqual([
      ['RU', '3 places, 14 aircraft'],
      ['MM', '2 places, 8 aircraft'],
      ['JO', '1 place, 8 aircraft'],
      ['UA', '1 place, 5 aircraft'],
      ['IN', '1 place, 2 aircraft'],
    ]);
    expect(overview.lead).toBe('UCDP’s researched conflict counts the most deaths in Ukraine, Yemen and Nigeria; aircraft reported the most GNSS interference over Myanmar, Russia and Romania.');
  });

  it('says IODA is not held rather than showing no outages', () => {
    expect(kind('outages').state).toBe('not-held');
    expect(kind('outages').leaders).toEqual([]);
    expect(kind('outages').period).toMatch(/No IODA data is held/);
    expect(fact('UA', 'outages').state).toBe('not-held');
  });

  it('lists countries by name and never ranks the kinds against each other', () => {
    const names = overview.countries.map((c) => c.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(overview.notes.join(' ')).toMatch(/never added up or ranked/);
    expect(overview.countries.find((c) => c.iso2 === 'MM')!.signals.map((s) => s.id)).toEqual(['ucdp', 'gnss', 'spoofing']);
  });

  it('counts sanctions listings by country, overlapping, and says the samples are subsets', () => {
    const s = overview.sanctions;
    expect(s.countries.slice(0, 5).map((c) => [c.iso2, c.named + c.flagged])).toEqual([
      ['RU', 1620],
      ['IR', 599],
      ['PA', 409],
      ['CN', 317],
      ['KP', 173],
    ]);
    expect(s.countries[0]!.byList).toEqual([
      { sourceId: 'ofac-sdn', named: 373, flagged: 243 },
      { sourceId: 'uk-sanctions', named: 41, flagged: 118 },
      { sourceId: 'eu-sanctions', named: 845, flagged: 0 },
    ]);
    // The EU's list of ships is bundled whole; it gives no flag or country, so it places no ship, and its newest ships are its recent listings.
    for (const l of s.lists) expect(l.sampleNote, l.sourceId).toMatch(l.sourceId === 'eu-ships' ? /^The whole list/ : /stored subset/);
    const ships = s.lists.find((l) => l.sourceId === 'eu-ships')!;
    expect([ships.entries, ships.placed, ships.subset, ships.recentCount]).toEqual([735, 0, false, 74]);
    expect(ships.recent[0]).toMatchObject({ detail: 'ship · Regulation (EU) No 833/2014, Article 3s', time: '2026-12-18T00:00:00Z' });
    expect(s.lists.find((l) => l.sourceId === 'ofac-sdn')!.recentCount).toBeNull();
    expect(s.notes.join(' ')).toMatch(/counts overlap/);
  });
});

describe('country pages', () => {
  it('counts UCDP by its own coding and says where its positions disagree', () => {
    expect(figure('UA', 'ucdp', 'Events')).toBe('257');
    expect(figure('UA', 'ucdp', 'Deaths, best estimate')).toBe('6,195');
    expect(figure('UA', 'ucdp', 'Low and high estimates')).toBe('6,118 and 6,164, summed as UCDP gives them');
    const ua = fact('UA', 'ucdp').notes.join(' ');
    expect(ua).toContain('1 of these 257 events is placed, by the position UCDP gives, in Russia');
    expect(ua).toContain('In 1 event UCDP’s low, best and high estimates do not nest');
    expect(ua).toContain('UCDP is still checking 4 events');
    expect(ua).toContain('1 event UCDP places only at the country');
    expect(fact('IL', 'ucdp').notes[0]).toBe('All 107 events are placed, by the position UCDP gives, in Palestine on the basemap’s borders. They are counted here because UCDP codes them to Israel.');
    expect(fact('PS', 'ucdp').state).toBe('none');
    expect(fact('PS', 'ucdp').notes).toEqual(['UCDP places 107 more events in Palestine but codes them to Israel, so they are counted there.']);
    expect(pages.get('PS')!.lead).toMatch(/^UCDP places 107 events here but codes them to Israel;/);
    expect(figure('MM', 'ucdp', 'Low and high estimates')).toBe('132 and 202, summed as UCDP gives them');
    expect(count(fact('MM', 'ucdp'))).toBe(3);
    expect(fact('MM', 'ucdp').notes[0]).toBe('UCDP places one more event in Myanmar but codes it to India, so it is counted there.');
    expect(fact('JO', 'ucdp').summary).toBe('1 event on 23 Oct 2026, with 9 deaths by UCDP’s best estimate.');
  });

  it('counts GDELT by its FIPS codes, as reported and not verified', () => {
    expect(fact('IL', 'gdelt').summary).toMatch(/^21 coded events at 3 places, .* Reported, not verified\.$/);
    expect(fact('IL', 'gdelt').notes).toEqual(['13 of these 21 events are placed, by the position GDELT gives, in Palestine on the basemap’s borders. They are counted here because GDELT codes them to Israel.']);
    expect(fact('PS', 'gdelt').summary).toMatch(/^4 coded events at 3 places/);
    expect(fact('US', 'gdelt').summary).toMatch(/^58 coded events at 31 places/);
    expect(fact('MM', 'gdelt').state).toBe('none');
  });

  it('places earthquakes, GNSS cells and spoofing places by position', () => {
    expect(count(fact('RU', 'quakes'))).toBe(3);
    expect(fact('RU', 'quakes').summary).toContain('the largest M 6.7');
    expect(count(fact('US', 'quakes'))).toBe(7);
    expect(count(fact('MM', 'quakes'))).toBe(1);
    // USGS titles a quake by a nearby place, which can be across a border; it is counted where its epicentre is.
    expect(fact('MM', 'quakes').notes).toEqual(['USGS titles one of these by a place in India, near the epicentre: it is counted where the epicentre is.']);
    expect(fact('US', 'quakes').notes).toEqual([]);
    expect([figure('UA', 'gnss', 'Over 10%'), figure('UA', 'gnss', '2 to 10%'), figure('UA', 'gnss', 'Aircraft heard in')]).toEqual(['2', '2', '33 cells']);
    expect([figure('US', 'gnss', 'Over 10%'), figure('US', 'gnss', '2 to 10%'), figure('US', 'gnss', 'Aircraft heard in')]).toEqual(['15', '96', '4,978 cells']);
    // The share leaves one aircraft out, as GPSJam does, so the page says why it is below the plain fraction.
    expect(fact('RU', 'gnss').notes).toEqual(['Each share leaves one aircraft out, as GPSJam does, so 12 of 13 counts as 85%.']);
    expect(fact('IL', 'gnss').summary).toBe('On 15 Dec 2026 (UTC): aircraft were heard in 7 cells, and none had 2% or more reporting accuracy dropping from good to poor.');
    expect(fact('PS', 'gnss').summary).toBe('On 15 Dec 2026 (UTC): 2 cells where 2 to 10% of aircraft reported accuracy dropping from good to poor, of 4 cells where aircraft were heard.');
    expect(fact('JO', 'spoofing').summary).toBe('On 15 Dec 2026 (UTC), 8 aircraft at cruise height reported barely moving at 1 place, in groups of two or more.');
    expect(fact('RU', 'spoofing').items.map((i) => i.label)).toEqual(['10 aircraft at 55.97° N, 37.41° E', '2 aircraft at 55.28° N, 34.46° E', '2 aircraft at 59.88° N, 30.54° E']);
  });

  it('counts sanctions listings per list, by address or nationality and by flag', () => {
    expect(fact('RU', 'sanctions').figures).toEqual([
      { label: 'OFAC SDN list', value: '373 by address or nationality, 243 ships by flag' },
      { label: 'UK Sanctions List', value: '41 by address or nationality, 118 ships by flag' },
      { label: 'EU financial sanctions list', value: '845 by address or nationality' },
    ]);
    expect(fact('UA', 'sanctions').figures.map((f) => f.value)).toEqual(['39 by address or nationality', '3 by address or nationality']);
    expect(fact('PS', 'sanctions').summary).toBe('16 listings on 2 lists name Palestine: 16 by address or nationality.');
    expect(fact('IL', 'sanctions').summary).toBe('5 listings on 2 lists name Israel: 5 by address or nationality.');
    expect(fact('RU', 'sanctions').notes.join(' ')).toContain('their counts describe the subsets, not the lists');
    expect(fact('UA', 'sanctions').notes[0]).toBe('Programmes most named: UKRAINE-EO13685 (25), ELECTION-EO13848 (5), UKRAINE-EO13660 (4), RUSSIA-EO14024 (4).');
  });

  it('rolls up cyber and space by each source’s own country', () => {
    expect([count(fact('RU', 'actors')), count(fact('PS', 'actors')), count(fact('UA', 'actors')), count(fact('IL', 'actors')), count(fact('US', 'actors'))]).toEqual([84, 9, 8, 5, 5]);
    expect(fact('US', 'launches').summary).toBe('16 launches listed as upcoming and 12 recent launches from pads in United States of America.');
    expect(fact('RU', 'launches').summary).toBe('0 launches listed as upcoming and 3 recent launches from pads in Russia.');
    expect(new Set(fact('RU', 'launches').items.map((i) => i.id)).size).toBe(3);
    // Times only as precisely as Launch Library states them: in the words, never as a bare timestamp.
    expect(fact('US', 'launches').items.map((i) => i.time)).toEqual([null, null, null, null, null]);
    expect(fact('US', 'launches').items[1]!.detail).toBe('listed as upcoming · 14 Dec 2026 17:30 UTC, to the hour · Rocket Lab Launch Complex 2 (Launch Area 0 C)');
    expect(fact('RU', 'objects').figures.slice(0, 3).map((f) => f.value)).toEqual(['1,742', '1,054', '3,887']);
    expect(fact('RU', 'objects').summary).toBe('6,683 objects in orbit registered to Russia.');
    expect(fact('RU', 'objects').notes[0]).toMatch(/CIS stands for the former Soviet Union and Russia together/);
    expect(fact('US', 'objects').summary).toMatch(/^18,799 objects in orbit/);
    expect(fact('JO', 'objects').summary).toBe('1 object in orbit registered to Jordan.');
    expect(fact('JO', 'objects').notes.join(' ')).toContain('JOR, which CelesTrak’s list of owners does not define');
    expect(count(fact('US', 'c2'))).toBeGreaterThan(0);
    expect(fact('US', 'c2').summary).toBe('24 listed addresses placed in United States of America, an estimate of where the servers are.');
  });

  it('names the disputed areas whose notes name the country', () => {
    expect(pages.get('UA')!.disputed.map((d) => d.name)).toEqual(['Crimea', "Donetsk People's Republic", "Luhansk People's Republic"]);
    expect(pages.get('IL')!.disputed).toEqual([{ name: 'Golan Heights', note: 'Admin. By Israel; Claimed by Syria' }]);
  });

  it('answers 404 for a code that is not a country on the basemap', async () => {
    expect((await app.inject('/api/geo/countries/ZZ')).statusCode).toBe(404);
    expect((await app.inject('/api/geo/countries/USA')).statusCode).toBe(404);
  });
});

describe('the rollup', () => {
  function rollup(overrides: { sanctions?: () => never } = {}) {
    const t = clock;
    const r = new StoreReader(repos, SOURCES, null, t, true);
    const infra = new InfraCache(repos);
    const sanctions = new SanctionsCache(repos);
    const threats = new ThreatCache(repos);
    const ranges = new CountryRangeCache(repos);
    return buildCountryRollup({
      r,
      countries: countries(),
      isoAt: countryIsoAt,
      disputed: disputedAreas(),
      basemapAsOf: COUNTRIES_AS_OF,
      infra: () => infra.get(r, t),
      ipCountries: () => ranges.get(r),
      threat: () => threats.get(r, t),
      sanctions: overrides.sanctions ?? (() => sanctions.get(r)),
    });
  }

  it('marks only the failing source as failed and keeps the rest', () => {
    const roll = rollup({
      sanctions: () => {
        throw new Error('the index could not be read');
      },
    });
    const page = countryPage(roll, 'RU', [])!;
    const f = page.facts.find((x) => x.id === 'sanctions')!;
    expect(f.state).toBe('failed');
    expect(f.summary).toBe('It could not be read: the index could not be read');
    expect(page.facts.filter((x) => x.state === 'failed').map((x) => x.id)).toEqual(['sanctions']);
    expect(page.facts.find((x) => x.id === 'ucdp')!.state).toBe('shown');
  });

  it('keeps the brief’s items whose subject it places in the country', () => {
    const item = (subjectId: string): ApiAttention => ({
      key: `quake-impact:${subjectId}`,
      subjectId,
      domain: 'geo',
      severity: 'elevated',
      headline: 'Test item',
      reasons: [],
      evidenceKinds: [],
      time: '2026-11-28T13:15:07Z',
      firstSeen: null,
      isNew: false,
      watched: false,
      rule: 'quake-impact',
      children: [],
      yours: [],
    });
    const roll = rollup();
    // The M6.7 earthquake near Yelizovo, from the USGS sample, has its epicentre in Russia.
    const raised = [item('event:usgs-earthquakes:us6000ue3p'), item('event:usgs-earthquakes:not-held')];
    expect(countryPage(roll, 'RU', raised)!.raised.map((i) => i.subjectId)).toEqual(['event:usgs-earthquakes:us6000ue3p']);
    expect(countryPage(roll, 'RU', raised)!.lead).toMatch(/^The brief raises 1 item here\. /);
    expect(countryPage(roll, 'UA', raised)!.raised).toEqual([]);
  });
});
