/**
 * Matching the software you run. Records are shaped after real ones held in
 * the samples (CVE-2026-142748, .NET Framework, as the CVE record and CISA's
 * list spell it); the names in the text are there to show they never match.
 */
import { describe, expect, it } from 'vitest';
import type { CveRecord, KevRecord, NvdRecord, OsvRecord } from '@tesserae/sources';
import { alsoSpelled, distanceWords, InterestMatcher, interestId, softwareId, softwareKeys, softwareLabel, softwareSpellings, SoftwareMatcher, type ProfileInterest, type ProfileSoftware } from '../src/profile';
import type { GeoLookup } from '../src/fusion/evidence';

const cve = (over: Partial<CveRecord> = {}): CveRecord => ({
  cveId: 'CVE-2026-142748',
  state: 'PUBLISHED',
  assigner: 'microsoft',
  published: '2026-12-09T00:00:00Z',
  updated: '2026-12-09T00:00:00Z',
  title: '.NET Framework Remote Code Execution Vulnerability',
  description: 'Deserialization of untrusted data in .NET Framework allows an attacker to execute code. Apache Tomcat and TeamCity are not affected.',
  affected: [
    { vendor: 'Microsoft', product: 'Microsoft .NET Framework 3.5', repo: null, packageName: null },
    { vendor: 'Microsoft', product: 'Microsoft .NET Framework 4.8', repo: null, packageName: null },
    { vendor: 'n/a', product: 'n/a', repo: null, packageName: null },
  ],
  cvss: [],
  cwes: [],
  references: ['https://msrc.microsoft.com/update-guide/vulnerability/CVE-2026-142748', 'https://github.com/dotnet/runtime/issues/1'],
  ssvc: null,
  kevDateAdded: null,
  ...over,
});
const kev = { cveId: 'CVE-2026-142748', vendor: 'Microsoft', product: '.NET Framework' } as KevRecord;
const nvd = { cveId: 'CVE-2026-142748', cpes: ['microsoft:.net_framework'] } as NvdRecord;
const osv = { repos: ['dotnet/runtime'] } as unknown as OsvRecord;

const entry = (e: Partial<ProfileSoftware> & Pick<ProfileSoftware, 'kind'>): ProfileSoftware => {
  const id = e.kind === 'product' ? softwareId({ kind: 'product', vendor: e.vendor!, product: e.product! }) : softwareId({ kind: 'repo', repo: e.repo! });
  return { id, vendor: null, product: null, repo: null, label: e.label ?? id, addedAt: '2026-12-18T00:00:00Z', ...e };
};

describe('software keys', () => {
  it('reads every affected entry, CISA’s and NVD’s spellings and the repositories, and skips n/a', () => {
    const keys = softwareKeys({ cve: cve(), kev, nvd, osv });
    expect(keys).toEqual([
      { kind: 'product', vendor: 'Microsoft', product: 'Microsoft .NET Framework 3.5', source: 'cve-list' },
      { kind: 'product', vendor: 'Microsoft', product: 'Microsoft .NET Framework 4.8', source: 'cve-list' },
      { kind: 'product', vendor: 'Microsoft', product: '.NET Framework', source: 'cisa-kev' },
      { kind: 'product', vendor: 'microsoft', product: '.net_framework', source: 'nvd' },
      { kind: 'repo', repo: 'dotnet/runtime', how: 'osv' },
      { kind: 'repo', repo: 'dotnet/runtime', how: 'link' },
    ]);
  });
});

describe('matching', () => {
  it('matches the exact spelling in any letter case, from any of the record’s affected entries', () => {
    const m = new SoftwareMatcher([entry({ kind: 'product', vendor: 'microsoft', product: 'microsoft .net framework 4.8', label: 'Microsoft .NET Framework 4.8' })]);
    expect(m.match(softwareKeys({ cve: cve() }))).toEqual([
      { kind: 'software', entry: 'Microsoft .NET Framework 4.8', entryId: softwareId({ kind: 'product', vendor: 'microsoft', product: 'microsoft .net framework 4.8' }), why: ['The CVE record names vendor “Microsoft” and product “Microsoft .NET Framework 4.8”.'] },
    ]);
  });

  it('never matches a name in the text, nor a near spelling', () => {
    const m = new SoftwareMatcher([
      entry({ kind: 'product', vendor: 'apache', product: 'tomcat' }),
      entry({ kind: 'product', vendor: 'jetbrains', product: 'teamcity' }),
      entry({ kind: 'product', vendor: 'microsoft', product: '.net' }),
      entry({ kind: 'product', vendor: 'microsoft', product: 'microsoft .net framework' }),
    ]);
    expect(m.match(softwareKeys({ cve: cve(), kev, nvd }))).toEqual([]);
  });

  it('gives each way an entry was named, for a repository too', () => {
    const m = new SoftwareMatcher([entry({ kind: 'repo', repo: 'dotnet/runtime', label: 'dotnet/runtime' })]);
    expect(m.match(softwareKeys({ cve: cve(), osv }))[0]!.why).toEqual(['OSV maps it to the repository dotnet/runtime.', 'The CVE record links into the repository dotnet/runtime.']);
  });
});

describe('spellings', () => {
  it('counts each spelling once per vulnerability, keeps them apart, and shows the others the same records use', () => {
    const list = [{ software: softwareKeys({ cve: cve(), kev, nvd }) }, { software: softwareKeys({ kev }) }, { software: softwareKeys({ cve: cve({ affected: [{ vendor: 'JetBrains', product: 'TeamCity', repo: null, packageName: null }], references: [] }) }) }];
    const sp = softwareSpellings(list);
    const byId = new Map(sp.map((s) => [s.id, s]));
    const kevId = softwareId({ kind: 'product', vendor: 'Microsoft', product: '.NET Framework' });
    expect(byId.get(kevId)).toMatchObject({ label: 'Microsoft .NET Framework', sources: ['CISA’s exploited list'], items: [0, 1] });
    expect(sp[0]!.id).toBe(kevId);
    expect(alsoSpelled(kevId, byId, list).map((x) => [x.spelling.label, x.records])).toEqual([
      ['dotnet/runtime', 1],
      ['Microsoft .NET Framework 3.5', 1],
      ['Microsoft .NET Framework 4.8', 1],
      ['microsoft .net_framework', 1],
    ]);
  });

  it('does not repeat a vendor the product already starts with', () => {
    expect(softwareLabel('Ajax.NET Professional', 'Ajax.NET Professional')).toBe('Ajax.NET Professional');
    expect(softwareLabel('JetBrains', 'TeamCity')).toBe('JetBrains TeamCity');
  });
});

/**
 * Places, countries and satellites (part 2). Positions and codes are made up
 * here; the real samples are tested in apps/server/test/profile.test.ts.
 */
describe('places, countries and satellites you follow', () => {
  const at = '2026-12-18T00:00:00Z';
  const home: ProfileInterest = { id: interestId({ kind: 'place', lat: 25.3, lon: 56.1, radiusKm: 50 }), kind: 'place', label: 'Home', lat: 25.3, lon: 56.1, radiusKm: 50, addedAt: at };
  const japan: ProfileInterest = { id: 'country:JP', kind: 'country', label: 'Japan', iso2: 'JP', iso3: 'JPN', addedAt: at };
  const iss: ProfileInterest = { id: 'satellite:25544', kind: 'satellite', label: 'ISS (ZARYA)', norad: 25544, addedAt: at };
  // A made-up basemap: land is Japan between 30° and 46° N and 128° and 146° E; everything else is sea.
  const geo: GeoLookup = { countryIsoAt: (lat, lon) => (lat > 30 && lat < 46 && lon > 128 && lon < 146 ? 'JP' : null), countryName: () => null };
  const m = new InterestMatcher([home, japan, iss]);

  it('finds a place by the position a source gives, within the radius, and says how far', () => {
    // 0.2° of latitude is about 22 km.
    const near = m.match({ subjectId: 'finding:x', children: [], where: { lat: 25.1, lon: 56.1, what: 'The finding’s position' } }, geo);
    expect(near).toEqual([{ kind: 'place', entry: 'Home', entryId: home.id, why: ['The finding’s position is about 22 km from Home, within the 50 km you chose.'] }]);
    expect(m.match({ subjectId: 'finding:y', children: [], where: { lat: 26, lon: 56.1, what: 'The finding’s position' } }, geo)).toEqual([]);
    // A point that stands for a wide area says so.
    const wide = m.match({ subjectId: 'event:gdacs:1', children: [], where: { lat: 25.3, lon: 56.2, what: 'GDACS’s point for the event', caveat: 'GDACS gives one point for an event that may cover a wide area.' } }, geo);
    expect(wide[0]!.why).toEqual(['GDACS’s point for the event is about 10 km from Home, within the 50 km you chose.', 'GDACS gives one point for an event that may cover a wide area.']);
    expect(distanceWords(0.4)).toBe('under 1 km');
    expect(distanceWords(1234.4)).toBe('about 1,234 km');
  });

  it('finds a country by the source’s own code first, and by land position only where no code is given', () => {
    expect(m.match({ subjectId: 'event:gdacs:2', children: [], coded: [{ iso3: 'JPN', by: 'GDACS' }] }, geo)[0]!.why).toEqual(['GDACS codes it to Japan.']);
    expect(m.match({ subjectId: 'event:ioda:1', children: [], coded: [{ iso2: 'jp', by: 'IODA' }] }, geo)[0]!.why).toEqual(['IODA codes it to Japan.']);
    expect(m.match({ subjectId: 'event:usgs:1', children: [], where: { lat: 35.7, lon: 139.7, what: 'USGS’s epicentre' } }, geo)[0]!.why).toEqual(['USGS’s epicentre is on land in Japan, by the basemap’s borders.']);
    // A code for another country wins over a position on Japan's land; at sea no country matches.
    expect(m.match({ subjectId: 'event:gdacs:3', children: [], where: { lat: 35.7, lon: 139.7, what: 'GDACS’s point for the event' }, coded: [{ iso3: 'KOR', by: 'GDACS' }] }, geo)).toEqual([]);
    expect(m.match({ subjectId: 'event:usgs:2', children: [], where: { lat: 38, lon: 150, what: 'USGS’s epicentre' } }, geo)).toEqual([]);
    // Without the basemap, no position places anything.
    expect(m.match({ subjectId: 'event:usgs:1', children: [], where: { lat: 35.7, lon: 139.7, what: 'USGS’s epicentre' } })).toEqual([]);
  });

  it('finds a satellite by catalogue number only, as the subject or a grouped item, never by name', () => {
    expect(m.match({ subjectId: 'sat:25544', children: [{ subjectId: 'sat:12465' }] })[0]!.why).toEqual(['Its subject is catalogue number 25544.']);
    expect(m.match({ subjectId: 'sat:48274', children: [{ subjectId: 'sat:25544' }] })[0]!.why).toEqual(['It includes catalogue number 25544.']);
    expect(m.match({ subjectId: 'sat:255440', children: [{ subjectId: 'event:iss-zarya' }] })).toEqual([]);
  });

  it('keeps a place to two decimals in its ID, so the same place is not added twice', () => {
    expect(interestId({ kind: 'place', lat: 25.30449, lon: 56.1, radiusKm: 50 })).toBe('place:25.30,56.10,50');
    expect(interestId({ kind: 'country', iso2: 'jp' })).toBe('country:JP');
    expect(new InterestMatcher([]).empty).toBe(true);
  });
});
