/**
 * What's yours (M9) on the real bundled samples: the same data ranks
 * differently, and says why, once you say what software you run. Expected
 * matches are read from the raw sample files here, not from the engine:
 * CISA's list names Microsoft ".NET Framework" on 4 entries and the Linux
 * kernel on 33.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiAttentionList, ApiItem, ApiMethods, ApiProfile, ApiSoftwareSpelling, ApiVulnList } from '@tesserae/core';
import { SOURCES } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { reposFor } from '../src/repos';

const KEV_FILE = join(import.meta.dirname, '../../../packages/sources/samples/cisa-kev/known_exploited_vulnerabilities.json.gz');
const kevRows = (JSON.parse(gunzipSync(readFileSync(KEV_FILE)).toString('utf8')) as { vulnerabilities: { cveID: string; vendorProject: string; product: string }[] }).vulnerabilities;
const kevNaming = (vendor: string, product: string) => kevRows.filter((v) => v.vendorProject.toLowerCase() === vendor && v.product.toLowerCase() === product).map((v) => v.cveID).sort();

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const clock = new Date('2026-12-18T12:00:00Z');
  app = await buildApp({ config: readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway: null, now: () => clock });
}, 60_000);
afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

async function call<T>(method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, status = 200): Promise<T> {
  const res = await app.inject({ method, url, ...(body === undefined ? {} : { payload: body as object }) });
  expect(res.statusCode, `${method} ${url}: ${res.body.slice(0, 200)}`).toBe(status);
  return res.json<T>();
}
const attention = () => call<ApiAttentionList>('GET', '/api/brief/attention');

describe('what’s yours', () => {
  it('ranks the same brief differently once you say what you run, says why, and never changes a level', async () => {
    const before = await attention();
    expect(before.items.every((i) => i.yours.length === 0)).toBe(true);
    const high = before.items.filter((i) => i.severity === 'high').map((i) => i.subjectId);
    expect(high).toEqual(['cve:CVE-2026-136858', 'cve:CVE-2026-147577', 'cve:CVE-2026-142748']);
    const group = before.items.find((i) => i.key === 'kev-additions:group')!;
    expect(group.children.map((c) => c.subjectId)).toContain('cve:CVE-2026-52910');

    // Picked from the spellings the records use: CISA's own spelling, with its count.
    const found = await call<{ spellings: ApiSoftwareSpelling[] }>('GET', `/api/profile/spellings?q=${encodeURIComponent('.net framework')}`);
    const dotnet = found.spellings.find((s) => s.vendor === 'Microsoft' && s.product === '.NET Framework')!;
    expect(dotnet).toMatchObject({ product: '.NET Framework', label: 'Microsoft .NET Framework', sources: ['CISA’s exploited list'], records: kevNaming('microsoft', '.net framework').length, added: false });
    // The CVE record for one of them spells it otherwise; nothing joins the two.
    expect(found.spellings.some((s) => s.product === 'Microsoft .NET Framework 3.5' && s.sources.includes('CVE record'))).toBe(true);

    await call<ApiProfile>('POST', '/api/profile/software', { kind: 'product', vendor: 'Microsoft', product: '.NET Framework' });
    const profile = await call<ApiProfile>('POST', '/api/profile/software', { kind: 'product', vendor: 'Linux', product: 'Kernel' });
    expect(profile.software.map((e) => [e.label, e.total])).toEqual([
      ['Microsoft .NET Framework', kevNaming('microsoft', '.net framework').length],
      ['Linux Kernel', kevNaming('linux', 'kernel').length],
    ]);
    expect(profile.software[0]!.alsoSpelled.map((s) => s.label)).toContain('Microsoft .NET Framework 3.5');
    expect(profile.software[0]!.alsoSpelled.every((s) => !s.added && s.records >= 1)).toBe(true);

    const after = await attention();
    // .NET leads the high items; the levels are as before.
    expect(after.items.filter((i) => i.severity === 'high').map((i) => i.subjectId)).toEqual(['cve:CVE-2026-142748', 'cve:CVE-2026-136858', 'cve:CVE-2026-147577']);
    const net = after.items.find((i) => i.subjectId === 'cve:CVE-2026-142748')!;
    expect(net.yours).toEqual([{ kind: 'software', entry: 'Microsoft .NET Framework', entryId: profile.software[0]!.id, why: ['CISA’s exploited list names vendor “Microsoft” and product “.NET Framework”.'] }]);
    // The kernel addition leaves the group and is listed on its own, still elevated, first among the elevated items.
    const elevated = after.items.filter((i) => i.severity === 'elevated');
    expect(elevated[0]!.subjectId).toBe('cve:CVE-2026-52910');
    expect(elevated[0]!.headline).toMatch(/in software you run$/);
    expect(after.items.find((i) => i.key === 'kev-additions:group')!.children.map((c) => c.subjectId)).not.toContain('cve:CVE-2026-52910');
    expect(after.items.length).toBe(before.items.length + 1);
    for (const i of after.items) {
      const was = before.items.find((b) => b.subjectId === i.subjectId);
      if (was) expect(i.severity).toBe(was.severity);
    }

    // A saved brief is ranked without the profile and says so: a file passed on never says what you run.
    const saved = (await app.inject('/api/brief/export?format=md')).body;
    expect(saved).toContain('Ranked without what you told Tesserae is yours (software, places, countries, satellites), which is never written to a file.');
    expect(saved).not.toMatch(/software you run$|Yours:|Linux Kernel: CVE-2026-52910/m);
    expect(saved).toContain(group.headline);
  });

  it('puts yours first within a tier on the Cyber list, filters to them, and says so in the panel', async () => {
    const list = await call<ApiVulnList>('GET', '/api/vulns?tier=exploited&limit=200');
    const mine = new Set([...kevNaming('microsoft', '.net framework'), ...kevNaming('linux', 'kernel')]);
    const first = list.items.slice(0, mine.size);
    expect(first.every((v) => v.yours.length > 0)).toBe(true);
    expect(new Set(first.map((v) => v.cveId))).toEqual(mine);
    expect(list.items.slice(mine.size).every((v) => v.yours.length === 0)).toBe(true);

    const only = await call<ApiVulnList>('GET', '/api/vulns?tier=exploited&mine=1&limit=200');
    expect(only.total).toBe(mine.size);
    expect(only.tiers.find((t) => t.tier === 'exploited')!.count).toBe(mine.size);

    const item = await call<ApiItem>('GET', '/api/items/cve:CVE-2026-142748');
    expect(item.vuln!.yours.map((y) => y.entry)).toEqual(['Microsoft .NET Framework']);
    expect(item.vuln!.tier).toBe('exploited');
  });

  it('matches a repository by identifier, refuses what is not one, and forgets an entry when removed', async () => {
    await call('POST', '/api/profile/software', { kind: 'repo', repo: 'not a repository' }, 400);
    await call('POST', '/api/profile/software', { kind: 'product', vendor: '', product: 'x' }, 400);
    await call('POST', '/api/profile/software', { kind: 'word', vendor: 'Microsoft' }, 400);

    // A repository from a GitHub address, matched where OSV or the CVE record names it.
    const repos = (await call<{ spellings: ApiSoftwareSpelling[] }>('GET', '/api/profile/spellings?q=%2F')).spellings.filter((s) => s.kind === 'repo');
    expect(repos.length).toBeGreaterThan(0);
    const repo = repos[0]!;
    const profile = await call<ApiProfile>('POST', '/api/profile/software', { kind: 'repo', repo: `https://github.com/${repo.repo}/issues/1` });
    const entry = profile.software.find((e) => e.kind === 'repo')!;
    expect(entry).toMatchObject({ repo: repo.repo, label: repo.repo, total: repo.records });

    for (const e of profile.software) await call('DELETE', `/api/profile/software?${new URLSearchParams({ id: e.id })}`);
    await call('DELETE', `/api/profile/software?${new URLSearchParams({ id: entry.id })}`, undefined, 404);
    expect((await call<ApiProfile>('GET', '/api/profile')).software).toEqual([]);
    expect((await attention()).items.every((i) => i.yours.length === 0)).toBe(true);
  });

  it('follows a satellite, a place and countries on the samples: the brief ranks differently, says why, and keeps every level', async () => {
    const iss = 'sat:25544';
    // Positions as the samples give them: the GNSS finding at 25.12° N, 56.33° E (on land in the UAE by the basemap), the ship stop at 56.14° N, 6.39° E (at sea).
    const gnss = 'finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26';
    const ship = 'finding:ship-stop:ship-stop:9610808:1797311407';
    const elevated = (l: ApiAttentionList) => l.items.filter((i) => i.severity === 'elevated').map((i) => i.subjectId);
    const before = await attention();
    expect(elevated(before)).toEqual(expect.arrayContaining([iss, gnss, ship]));

    // The space station's catalogue number: its close approach leads the elevated items.
    let profile = await call<ApiProfile>('POST', '/api/profile/satellites', { norad: 25544 });
    expect(profile.interests).toMatchObject([{ id: 'satellite:25544', kind: 'satellite', label: 'ISS (ZARYA)', norad: 25544, brief: [{ subjectId: iss, severity: 'elevated' }] }]);
    let after = await attention();
    expect(elevated(after)[0]).toBe(iss);
    expect(after.items.find((i) => i.subjectId === iss)!.yours).toEqual([{ kind: 'satellite', entry: 'ISS (ZARYA)', entryId: 'satellite:25544', why: ['Its subject is catalogue number 25544.'] }]);

    // A place about 20 km from the GNSS finding, and the two countries.
    await call('POST', '/api/profile/places', { label: 'Fujairah', lat: 25.3, lon: 56.35, radiusKm: 50 });
    await call('POST', '/api/profile/countries', { iso2: 'ae' });
    profile = await call<ApiProfile>('POST', '/api/profile/countries', { iso2: 'DK' });
    const uae = profile.interests.find((e) => e.iso2 === 'AE')!;
    after = await attention();
    expect(elevated(after).slice(0, 2).sort()).toEqual([gnss, iss].sort());
    const g = after.items.find((i) => i.subjectId === gnss)!;
    expect(g.yours.map((y) => y.kind)).toEqual(['place', 'country']);
    expect(g.yours[0]!.why[0]).toMatch(/^The finding’s position is about (19|20|21) km from Fujairah, within the 50 km you chose\.$/);
    expect(g.yours[1]!.why).toEqual([`The finding’s position is on land in ${uae.label}, by the basemap’s borders.`]);
    // At sea, no country matches, even the nearest.
    expect(after.items.find((i) => i.subjectId === ship)!.yours).toEqual([]);
    expect(profile.interests.find((e) => e.iso2 === 'DK')!.brief).toEqual([]);
    for (const i of after.items) expect(i.severity).toBe(before.items.find((b) => b.key === i.key)!.severity);

    // The saved brief is ranked without any of it.
    const saved = (await app.inject('/api/brief/export?format=md')).body;
    expect(saved).not.toMatch(/Fujairah|ISS \(ZARYA\)|Yours:/);

    // What is not a place, a country or a held satellite is refused.
    await call('POST', '/api/profile/places', { label: 'Nowhere', lat: 91, lon: 0, radiusKm: 50 }, 400);
    await call('POST', '/api/profile/places', { label: 'Home', lat: 1, lon: 1, radiusKm: 30 }, 400);
    await call('POST', '/api/profile/places', { label: '', lat: 1, lon: 1, radiusKm: 25 }, 400);
    await call('POST', '/api/profile/countries', { iso2: 'XX' }, 400);
    await call('POST', '/api/profile/satellites', { norad: 999_999_998 }, 400);
    await call('POST', '/api/profile/satellites', { norad: 'ISS' }, 400);

    for (const e of profile.interests) await call('DELETE', `/api/profile/interests?${new URLSearchParams({ id: e.id })}`);
    await call('DELETE', `/api/profile/interests?id=satellite%3A25544`, undefined, 404);
    expect((await attention()).items.every((i) => i.yours.length === 0)).toBe(true);
  });

  it('states the method on the Methods page', async () => {
    const m = await call<ApiMethods>('GET', '/api/methods');
    expect(m.profileMethod.join(' ')).toMatch(/never matches/);
    expect(m.profileMethod.join(' ')).toMatch(/No request to a source is shaped by it/);
  });
});
