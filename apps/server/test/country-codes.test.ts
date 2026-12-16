/**
 * The tables that turn each source's own country codes into the basemap's
 * ISO codes, checked against the bundled samples.
 *
 * The expected disagreements were found separately, in Python, by placing
 * every located event on the bundled basemap with shapely (GEOS) and
 * mapping codes with the countrycode crosswalk (Arel-Bundock and others):
 * UCDP's sample codes events to 48 states; for all but two, most of the
 * events it places are in that state. Sweden's two are over water at
 * 1:50m, and all 107 of Israel's (666) are in Palestine, as UCDP codes Gaza
 * to Israel. GDELT's located material-conflict events carry 24 FIPS codes;
 * for all but three most are in the coded country: Cuba's 8 fall just
 * offshore, the UAE's two split one on land and one on water (a tie,
 * counted here for the UAE), and 13 of the 21
 * coded to Israel (IS) are in Palestine. countrycode lacks Kosovo's FIPS
 * code KV, which Natural Earth gives (the GDELT file has 7 such events).
 */
import { describe, expect, it } from 'vitest';
import { DISPUTED_PARTIES, FIPS_ADDED, GW_TO_ISO2 } from '@tesserae/analysis';
import { OFAC_COUNTRY, OWNER_COUNTRIES, OWNER_NAMES, OWNER_UNDEFINED, SOURCES, UK_COUNTRY, loadSample, type SatcatRecord, type UcdpEvent } from '@tesserae/sources';
import { countries, countryIsoAt, disputedAreas } from '../src/countries';

const onBasemap = new Set(countries().map((c) => c.iso2));

function records<T>(sourceId: string, endpoint: string): T[] {
  const s = SOURCES.find((x) => x.manifest.id === sourceId)!;
  const sample = loadSample(sourceId, endpoint)!;
  return s.parse(endpoint, sample.body, { obtainedAt: new Date(sample.meta.capturedAt), lastModified: null }).records as T[];
}

/** For each code, the country (or water) holding most of its located records. */
function plurality(rows: { code: string; lat: number; lon: number }[]): Map<string, string> {
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const at = countryIsoAt(r.lat, r.lon) ?? 'water';
    const m = by.get(r.code) ?? new Map<string, number>();
    m.set(at, (m.get(at) ?? 0) + 1);
    by.set(r.code, m);
  }
  return new Map([...by].map(([code, m]) => [code, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]]));
}

describe('country code tables', () => {
  it('maps every Gleditsch and Ward number to a basemap country, and UCDP’s positions agree but where expected', () => {
    for (const [gw, iso] of Object.entries(GW_TO_ISO2)) expect(onBasemap.has(iso), `${gw} ${iso}`).toBe(true);
    const ucdp = records<UcdpEvent>('ucdp-candidate', 'candidate');
    expect(new Set(ucdp.map((e) => e.countryCode)).size).toBe(48);
    expect(ucdp.filter((e) => !GW_TO_ISO2[e.countryCode])).toEqual([]);
    const most = plurality(ucdp.filter((e) => e.wherePrec !== 6).map((e) => ({ code: String(e.countryCode), lat: e.lat, lon: e.lon })));
    const differ = [...most].filter(([code, at]) => GW_TO_ISO2[Number(code)] !== at);
    expect(differ.sort()).toEqual([
      ['380', 'water'],
      ['666', 'PS'],
    ]);
  });

  it('maps GDELT’s FIPS codes through the basemap, and GDELT’s positions agree but where expected', () => {
    const byFips = new Map(countries().flatMap((c) => (c.fips ? [[c.fips, c.iso2] as const] : [])));
    // Natural Earth gives each kept FIPS code to one country only.
    expect(byFips.size).toBe(countries().filter((c) => c.fips).length);
    for (const [f, iso] of Object.entries(FIPS_ADDED)) {
      expect(byFips.has(f), `${f} is added, not on the basemap`).toBe(false);
      expect(onBasemap.has(iso), iso).toBe(true);
    }
    const iso = (f: string) => byFips.get(f) ?? FIPS_ADDED[f] ?? null;
    type Gdelt = { kind: string; quadClass: number | null; geo: { type: number | null; country: string | null; lat: number | null; lon: number | null } };
    const events = records<Gdelt>('gdelt-events', 'export').filter((r) => r.kind === 'event' && r.quadClass === 4 && r.geo.lat !== null && r.geo.lon !== null && !(r.geo.lat === 0 && r.geo.lon === 0));
    expect(events.length).toBe(219);
    expect(events.filter((e) => !e.geo.country || !iso(e.geo.country))).toEqual([]);
    expect(events.filter((e) => e.geo.country === 'KV').length).toBe(7);
    const most = plurality(events.filter((e) => e.geo.type !== 1).map((e) => ({ code: e.geo.country!, lat: e.geo.lat!, lon: e.geo.lon! })));
    expect(most.size).toBe(24);
    const differ = [...most].filter(([code, at]) => iso(code) !== at);
    expect(differ.sort()).toEqual([
      ['CU', 'water'],
      ['IS', 'PS'],
    ]);
  });

  it('gives every sanctions list country word a basemap country, but Gibraltar, too small for the basemap', () => {
    const off = [...Object.entries(OFAC_COUNTRY), ...Object.entries(UK_COUNTRY)].filter(([, iso]) => !onBasemap.has(iso));
    expect(off).toEqual([['Gibraltar', 'GI']]);
  });

  it('places every owner code in the catalogue on a basemap country, or knows it for an organisation', () => {
    for (const [code, isos] of Object.entries(OWNER_COUNTRIES)) for (const iso of isos) expect(onBasemap.has(iso), `${code} ${iso}`).toBe(true);
    for (const code of OWNER_UNDEFINED) {
      expect(OWNER_NAMES[code], code).toBeUndefined();
      expect(OWNER_COUNTRIES[code], code).toBeDefined();
    }
    const owners = new Set(records<SatcatRecord>('celestrak-satcat', 'satcat').flatMap((o) => (o.owner && !o.decayDate ? [o.owner] : [])));
    const none = [...owners].filter((o) => !OWNER_COUNTRIES[o]).sort();
    // Organisations, companies and "to be determined": CelesTrak names each, and none is a country.
    expect(none).toEqual(['AB', 'ABS', 'AC', 'ESA', 'EUME', 'EUTE', 'GLOB', 'IM', 'ISS', 'ITSO', 'NATO', 'NICO', 'O3B', 'ORB', 'RASC', 'SEAL', 'SES', 'TBD']);
    for (const o of none) expect(OWNER_NAMES[o], o).toBeDefined();
  });

  it('names the parties of every disputed area', () => {
    const ids = disputedAreas().map((d) => d.id);
    expect(Object.keys(DISPUTED_PARTIES).sort()).toEqual([...ids].sort());
    for (const [id, isos] of Object.entries(DISPUTED_PARTIES)) for (const iso of isos) expect(onBasemap.has(iso), `${id} ${iso}`).toBe(true);
  });
});
