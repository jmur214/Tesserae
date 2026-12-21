/**
 * M4 on the real bundled samples: the pivot chain, revoked techniques,
 * no merging by name, and the passive-only rules of PLAN.md section 3.5.
 *
 * The expected links were read by hand from the samples: 1.117.74.144 is
 * the first row of the C2IntelFeeds address list ("Possible Cobaltstrike C2
 * IP"); origin-asn places it in 1.116.0.0–1.117.255.255, AS45090; ATT&CK
 * 20.1 has APT29 (G0016) use Cobalt Strike (S0154) and Exploit
 * Public-Facing Application (T1190), with the text "APT29 has exploited
 * CVE-2019-19781 for Citrix, …"; T1150 was revoked by T1547.011, itself
 * revoked by T1647; MISP's Charming Kitten names G0058, which ATT&CK revoked
 * into G0059.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiBreaches, ApiDossier, ApiInfraSummary, ApiInternetHealth, ApiItem, ApiNews, ApiRansomware, ApiSearch, ApiThreatLandscape } from '@tesserae/core';
import { defang } from '@tesserae/core';
import { REPO_ROOT, SOURCES, listSamples, type EgressGateway } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;

function newestCapture(): Date {
  const t = SOURCES.flatMap((s) => listSamples(s.manifest.id).filter((x) => x.scope === 'bundled').map((x) => x.meta.capturedAt)).sort().at(-1)!;
  return new Date(Date.parse(t) + 10 * 60_000);
}

let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
let gateway: EgressGateway;
const contacted: string[] = [];

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const clock = newestCapture();
  // A real gateway whose network is a recorder: any request that got past the rules would be listed here.
  gateway = createGateway({
    fetchImpl: (async (url: string | URL) => {
      contacted.push(String(url));
      return new Response('{}', { status: 200 });
    }) as never,
  });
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

const investigate = (q: string, from?: string) => get<ApiDossier>(`/api/investigate?q=${encodeURIComponent(q)}${from ? `&from=${encodeURIComponent(from)}` : ''}`);
const groupOf = (d: ApiDossier, key: string) => d.pivots.find((g) => g.key === key);

describe('the pivot chain on real sample data', () => {
  it('walks IP → network → other listed hosts → malware → actor → techniques → vulnerabilities', async () => {
    // IP: listed as a Cobalt Strike server, in AS45090.
    const ip = await investigate('1.117.74.144');
    expect(ip.verdictLevel).toBe('listed');
    expect(ip.verdict).toContain('“Possible Cobaltstrike C2 IP”');
    const network = groupOf(ip, 'network')!;
    expect(network.edges[0]!.node.id).toBe('asn:AS45090');
    expect(network.edges[0]!.statement).toContain('1.116.0.0–1.117.255.255');
    expect(network.edges[0]!.basis.sourceId).toBe('ip-asn');

    // Network: other listed hosts, each a weak link, with the network's size stated.
    const asn = await investigate('AS45090', ip.node.id);
    const others = groupOf(asn, 'c2')!;
    expect(others.strength).toBe('weak');
    expect(others.total).toBeGreaterThan(10);
    expect(others.edges.map((e) => e.node.id)).not.toContain('ip:1.117.74.144');
    expect(others.note).toMatch(/announces .* million addresses/);
    expect(others.note).toContain('not evidence of a link');
    expect(groupOf(asn, 'listed')!.edges[0]!.detail).toMatch(/^on \d+ lists?$/);

    // Malware: the feed's label, mapped by Tesserae's own table, and marked as mapped.
    const software = groupOf(ip, 'software')!;
    expect(software.strength).toBe('mapped');
    expect(software.edges[0]!.node.id).toBe('attack:S0154');

    // Actor: ATT&CK's own link from the group to the software.
    const cs = await investigate('S0154', ip.node.id);
    const users = groupOf(cs, 'users')!;
    expect(users.edges.map((e) => e.node.id)).toContain('attack:G0016');
    expect(groupOf(cs, 'hosts')!.total).toBeGreaterThan(200);

    // Techniques, with the ones naming a vulnerability first.
    const apt29 = await investigate('G0016', 'attack:S0154');
    const techniques = groupOf(apt29, 'techniques')!;
    expect(techniques.edges.map((e) => e.node.id)).toContain('attack:T1190');
    expect(techniques.edges[0]!.detail).toMatch(/names \d+ vulnerabilit/);

    // Vulnerabilities: named in ATT&CK's text for that use, with its citation, and joined to the urgency tiers.
    const t1190 = await investigate('T1190', 'attack:G0016');
    const vulns = groupOf(t1190, 'vulnerabilities')!;
    const citrix = vulns.edges.find((e) => e.node.id === 'cve:CVE-2019-19781')!;
    expect(vulns.edges[0]!.via?.officialId).toBe('G0016');
    expect(citrix.statement).toContain('APT29 has exploited CVE-2019-19781');
    expect(citrix.refs.length).toBeGreaterThan(0);
    expect(citrix.tier).toBe('exploited');
    expect(citrix.basis.sourceId).toBe('mitre-attack');
  });

  it('gives every link its source and how it was made', async () => {
    for (const q of ['1.117.74.144', 'AS45090', 'S0154', 'G0016', 'T1190', 'CVE-2019-19781', '45.9.168.192', '27.124.0.0/18', 'AS245']) {
      const d = await investigate(q);
      for (const g of d.pivots) {
        for (const e of g.edges) {
          expect(['stated', 'mapped', 'weak']).toContain(e.strength);
          expect(e.basis.sourceId, `${q} ${g.key}`).toBeTruthy();
        }
      }
    }
  });

  it('says plainly when nothing stored names an address, and that this is not a clean bill', async () => {
    const d = await investigate('8.8.8.8');
    expect(d.verdictLevel).toBe('unlisted');
    expect(d.notes.join(' ')).toContain('not evidence of being safe');
    const priv = await investigate('192.168.1.10');
    expect(priv.verdictLevel).toBe('special');
    expect(priv.pivots).toEqual([]);
  });
});

/*
 * Read by hand from the samples: 171.25.193.25 is the first line of the Tor
 * exit list; 45.9.168.192 is also a Tor exit, inside 45.9.168.0/24, which DROP
 * lists as SBL655464; 27.124.0.0/18 (SBL668364) holds 27.124.17.0/24
 * (SBL613430); ASN-DROP lists AS245 as PRC-AS, which announces 130.222.0.0/16
 * (SBL101196); IPsum lists 93.123.109.181, inside 93.123.109.0/24 on DROP.
 */
describe('Spamhaus DROP and Tor exits', () => {
  it('calls a Tor exit known, not listed, and says what an exit means', async () => {
    const d = await investigate('171.25.193.25');
    expect(d.verdictLevel).toBe('known');
    expect(d.verdict).toMatch(/^A Tor exit/);
    expect(d.notes.join(' ')).toContain('many unrelated Tor users');
  });

  it('names the narrowest DROP range that holds an address, with Spamhaus’s own record', async () => {
    const d = await investigate('45.9.168.192');
    expect(d.verdictLevel).toBe('listed');
    expect(d.verdict).toContain('45.9.168.0/24 (SBL655464)');
    expect(d.verdict).toContain('also a Tor exit');
    const drop = groupOf(d, 'drop')!.edges[0]!;
    expect(drop.node).toMatchObject({ id: 'cidr:45.9.168.0/24', officialId: 'SBL655464', indicator: false });
    expect(drop.refs[0]!.url).toBe('https://check.spamhaus.org/sbl/query/SBL655464');
    expect(drop.basis.sourceId).toBe('spamhaus-drop');
    expect(drop.strength).toBe('stated');

    const nested = await investigate('27.124.17.5');
    expect(nested.verdict).toContain('27.124.17.0/24 (SBL613430)');
  });

  it('investigates a range, in canonical form, with the ranges nested in it', async () => {
    const outer = await investigate('27.124.0.0/18');
    expect(outer.node.id).toBe('cidr:27.124.0.0/18');
    expect(outer.verdictLevel).toBe('listed');
    expect(outer.verdict).toContain('16 thousand addresses');
    expect(outer.verdict).toContain('SBL668364');
    expect(groupOf(outer, 'drop')!.edges.map((e) => e.node.officialId)).toEqual(expect.arrayContaining(['SBL613430', 'SBL613196']));

    const loose = await investigate('27.124.17.9/24');
    expect(loose.node.id).toBe('cidr:27.124.17.0/24');
    expect(loose.verdict).toContain('It lies inside 27.124.0.0/18');
    expect((await app.inject(`/api/investigate?q=${encodeURIComponent('300.1.1.1/24')}`)).statusCode).toBe(404);
  });

  it('marks a network on ASN-DROP as listed and shows the DROP ranges it announces', async () => {
    const d = await investigate('AS245');
    expect(d.verdictLevel).toBe('listed');
    expect(d.verdict).toContain('Spamhaus ASN-DROP lists it as PRC-AS');
    expect(groupOf(d, 'drop')!.edges.map((e) => e.node.id)).toContain('cidr:130.222.0.0/16');
  });

  it('joins a blocklisted address to the DROP range around it', async () => {
    const d = await investigate('93.123.109.181');
    expect(d.verdict).toContain('93.123.109.0/24');
    expect(d.verdict).toMatch(/blocklists IPsum counts/);
  });
});

describe('exposure: leak-site claims and breaches', () => {
  it('counts claims by group over the stored list’s own window, in UTC', async () => {
    const r = await get<ApiRansomware>('/api/threats/ransomware');
    expect(r.basis).toMatchObject({ sourceId: 'ransomlook', mode: 'sample' });
    expect([r.total, r.groupCount]).toEqual([476, 66]);
    expect(r.groups[0]).toMatchObject({ node: { id: 'actor:ransomlook:n0n', kind: 'actor', officialId: null }, claims: 67 });
    // RansomLook writes Luxembourg time with no zone: 17:15:16.598779 there is 16:15:16.599 UTC, the list's data time.
    expect(r.to).toBe('2026-12-16T16:15:16.599Z');
    expect(r.recent[0]!.discovered).toBe(r.to);
    expect(r.recent.map((c) => c.discovered)).toEqual([...r.recent.map((c) => c.discovered)].sort().reverse());
    // A victim named by its domain is shown defanged, never as a link.
    expect(r.recent.map((c) => c.node.label)).toContain('IPHOST[.]GR');
    expect(r.notes.join(' ')).toContain('without checking it');
    // Per UTC day, checked against Python's zoneinfo: RansomLook's dates are Luxembourg time, so a post just after
    // midnight there falls on the day before in UTC (16 Dec holds 68 in UTC, 69 by RansomLook's own dates).
    const t = r.trend!;
    expect(t.series.map((p) => [p.start.slice(0, 10), p.value, p.partial])).toEqual([
      ['2026-12-09', 56, true],
      ['2026-12-10', 103, false],
      ['2026-12-11', 46, false],
      ['2026-12-12', 51, false],
      ['2026-12-13', 27, false],
      ['2026-12-14', 43, false],
      ['2026-12-15', 82, false],
      ['2026-12-16', 68, true],
    ]);
    expect(t.series.reduce((n, p) => n + p.value, 0)).toBe(r.total);
    expect(t.baseline).toBeNull();
    expect(t.note).toContain('no sector or country');
  });

  it('shows a group’s claims as RansomLook states them, and a shared name only as a weak link', async () => {
    const d = await investigate('actor:ransomlook:qilin');
    expect(d.verdict).toMatch(/^qilin: a group that posts claims on a leak site, as RansomLook tracks it\. RansomLook first saw 21 claims/);
    const claims = groupOf(d, 'claims')!.edges;
    expect(claims).toHaveLength(21);
    expect(claims.every((e) => e.strength === 'stated' && e.basis.sourceId === 'ransomlook')).toBe(true);
    expect(claims[0]!.refs[0]!.url).toBe('https://www.ransomlook.io/group/qilin');
    expect(groupOf(d, 'same-name')!.edges.map((e) => [e.node.id, e.strength])).toEqual([['attack:S1242', 'weak']]);
  });

  it('lists breaches added in the 30 days to the newest addition, with HIBP’s own flags', async () => {
    const b = await get<ApiBreaches>('/api/threats/breaches');
    expect(b.basis).toMatchObject({ sourceId: 'hibp-breaches', mode: 'sample' });
    expect([b.total, b.windowDays, b.to]).toEqual([1062, 30, '2026-12-12T15:59:56.000Z']);
    expect(b.recent).toHaveLength(11);
    expect(b.recent[0]).toMatchObject({ node: { id: 'breach:hibp:Fnatic', officialId: 'Fnatic' }, domain: 'fnatic[.]com', pwnCount: 269_727, breachDate: '2026-12-11' });
    expect(b.recent.find((r) => r.node.officialId === 'LifeStance')!.flags.join(' ')).toContain('sensitive');
    expect(b.recent.find((r) => r.node.officialId === 'CastleRAT')).toMatchObject({ domain: null, flags: ['The data comes from malware.'] });
    expect(b.notes.join(' ')).toContain('not people');
  });

  it('calls a domain named as a victim known, never listed, and says why', async () => {
    const dd = await investigate('doordash.com');
    expect(dd.verdictLevel).toBe('known');
    expect(groupOf(dd, 'breaches')!.edges.map((e) => e.node.id)).toEqual(['breach:hibp:DoorDash2026', 'breach:hibp:DoorDash']);
    expect(dd.notes).toContain('Being named as a victim says nothing against the domain itself.');

    const victim = await investigate('farrer.co.uk');
    expect(victim.verdictLevel).toBe('known');
    expect(victim.verdict).toContain('the latest by 2027 dataleaks');
    const claim = groupOf(victim, 'claims')!.edges[0]!;
    const detail = await investigate(claim.node.id);
    expect(detail.verdict).toMatch(/^2027 dataleaks claims “farrer\[\.\]co\[\.\]uk” on its leak site/);
  });
});

describe('news: what headlines name', () => {
  it('lists headlines in the week to the newest stored one that name something held, by ID or by name', async () => {
    const n = await get<ApiNews>('/api/threats/news');
    expect([n.from, n.to, n.headlines, n.naming]).toEqual(['2026-12-04T19:44:00.000Z', '2026-12-11T19:44:00.000Z', 96, 8]);
    expect(n.basis.map((b) => b.sourceId)).not.toContain('msrc-update-guide');
    const by = (title: string) => n.items.find((i) => i.title.startsWith(title))!;
    expect(by('Fortra Revokes').mentions).toEqual([{ text: 'Cobalt Strike', how: 'name', refs: [expect.objectContaining({ id: 'attack:S0154', kind: 'Malware (ATT&CK)' })] }]);
    // Two entries carry the name; both are listed and neither is chosen.
    expect(by('ShinyHunters FBI breach').mentions[0]!.refs.map((r) => r.id)).toEqual(['attack:G1057', 'actor:misp:d4fd0a30-15d4-4dfd-bf98-beff5fe34c33']);
    // "Patchwork" is an everyday word, so only the malware is found.
    expect(by('Patchwork Hackers').mentions.map((m) => m.text)).toEqual(['BADNEWS']);
    expect(by('CVE-2026-142748 (NemesIIS)').mentions.map((m) => [m.text, m.how])).toEqual([
      ['CVE-2026-142748', 'identifier'],
      ['CVE-2026-145705', 'identifier'],
    ]);
    expect(n.notes.join(' ')).toMatch(/names that are everyday words.*are not looked for/);
  });

  it('shows the headlines that use an entry’s name in its dossier, and how many others carry the name', async () => {
    const qilin = await get<ApiItem>(`/api/items/${encodeURIComponent('attack:S1242')}`);
    expect(qilin.threat!.news).toEqual([
      expect.objectContaining({ sourceId: 'krebsonsecurity', title: 'Who Runs the Ransomware Group Qilin?', matched: 'Qilin', how: 'name', sharedWith: 1, dated: true }),
    ]);
    const cobalt = await get<ApiItem>(`/api/items/${encodeURIComponent('attack:S0154')}`);
    expect(cobalt.threat!.news.map((h) => h.matched)).toEqual(['Cobalt Strike']);
    // APT29 is not named in any stored headline.
    const apt29 = await get<ApiItem>(`/api/items/${encodeURIComponent('attack:G0016')}`);
    expect([apt29.threat!.news, apt29.threat!.newsTotal]).toEqual([[], 0]);
  });
});

describe('internet health', () => {
  it('says plainly that a fresh copy holds no outage data, how to collect it, and why routing incidents are missing', async () => {
    const h = await get<ApiInternetHealth>('/api/internet-health');
    expect(h.outages).toMatchObject({ state: 'not-held', basis: null, items: [], countryEvents: 0 });
    expect(h.outages.notes.join(' ')).toContain('pnpm capture ioda');
    expect(h.routing.state).toBe('not-collected');
    expect(h.routing.text).toMatch(/CLOUDFLARE_RADAR_TOKEN.*GRIP.*academic and educational use only/);
  });
});

describe('actors, software and techniques', () => {
  it('follows a revoked technique through every hop to its successor', async () => {
    const item = await get<ApiItem>('/api/items/attack:T1150');
    expect(item.threat!.status).toBe('revoked');
    expect(item.threat!.successor?.officialId).toBe('T1647');
    expect(item.summary).toContain('replaced by T1647');
  });

  it('shows what a group replaced', async () => {
    const item = await get<ApiItem>('/api/items/attack:G0059');
    expect(item.threat!.replaces.map((r) => r.officialId)).toContain('G0058');
    expect(item.kindLabel).toBe('Group (ATT&CK)');
  });

  it('groups a group’s techniques by tactic in ATT&CK’s order', async () => {
    const t = (await get<ApiItem>('/api/items/attack:G0016')).threat!;
    const order = t.techniques.map((g) => g.tactic?.officialId).filter(Boolean);
    expect(order[0]).toBe('TA0043');
    expect(order.indexOf('TA0001')).toBeLessThan(order.indexOf('TA0040') === -1 ? 99 : order.indexOf('TA0040'));
    expect(t.techniqueCount).toBeGreaterThan(50);
  });

  it('lists the campaigns ATT&CK last saw most recently, and software on the stored infrastructure lists', async () => {
    const l = await get<ApiThreatLandscape>('/api/threats');
    expect(l.release).toBe('20.1');
    expect(l.basis?.mode).toBe('sample');
    const seen = l.recentCampaigns.map((c) => c.lastSeen!);
    expect([...seen].sort().reverse()).toEqual(seen);
    expect(l.onInfrastructure[0]!.software.officialId).toBe('S0154');
    expect(l.changed.length).toBeGreaterThan(0);
    expect(l.changed.every((c) => c.status === 'deprecated' || c.successor)).toBe(true);
  });
});

/*
 * Read by hand from DShield's daily sources file of 20 December 2026:
 * 176.121.48.1, on the stored C2 list, was reported on 12 ports, protocol 0,
 * once each; 82.38.116.60 is on no stored list and 194 sensors reported it on
 * port 8006 (844 reports).
 */
describe('DShield’s sensors', () => {
  it('adds what the sensors saw to a listed address, naming the day', async () => {
    const d = await investigate('176.121.48.1');
    expect(d.verdictLevel).toBe('listed');
    expect(d.verdict).toMatch(/DShield’s sensors received \d+ reports from it on 2026-12-20 \(UTC\), to \d+ ports, most to port \d+;/);
    expect(d.verdict).not.toMatch(/port \d+\/(TCP|UDP)/);
    expect(d.notes.join(' ')).toContain('research scanners');
  });

  it('calls an address only the sensors saw known, not listed', async () => {
    const d = await investigate('82.38.116.60');
    expect(d.verdictLevel).toBe('known');
    expect(d.verdict).toMatch(/^DShield’s sensors received [\d,]+ reports from it on 2026-12-20 \(UTC\), to [\w,]+ ports?, most to port 8006\/TCP; up to 194 sensors reported it on one port\. No stored list names it\./);
  });

  it('lists the day on the infrastructure panel as context, with what the sample keeps', async () => {
    const s = await get<ApiInfraSummary>('/api/infrastructure');
    const l = s.lists.find((x) => x.sourceId === 'dshield')!;
    expect(l.what).toContain('2026-12-20');
    expect(l.what).toContain('context, not a finding');
    expect(l.count).toBeGreaterThan(500);
    expect(l.sampleNote).toContain('at least 20 sensors');
    expect(l.basis.mode).toBe('sample');
  });
});

describe('no two actors or malware families are merged by name', () => {
  it('keeps ATT&CK’s APT29 and MISP’s APT29 apart, and shows the link MISP states', async () => {
    const s = await get<ApiSearch>('/api/search?q=APT29');
    const ids = s.results.map((r) => r.id);
    expect(ids).toContain('attack:G0016');
    expect(ids).toContain('actor:misp:b2056ff0-00b9-482e-b11c-c771daa5f28a');
    const g = (await get<ApiItem>('/api/items/attack:G0016')).threat!;
    expect(g.misp.map((m) => m.id)).toContain('actor:misp:b2056ff0-00b9-482e-b11c-c771daa5f28a');
    expect(g.misp[0]!.statement).toMatch(/^MISP /);
    expect(g.sameName.map((x) => x.id)).toContain('actor:misp:b2056ff0-00b9-482e-b11c-c771daa5f28a');
  });

  it('keeps a group and malware that share an other name apart', async () => {
    // ATT&CK gives both APT29 (G0016) and CozyCar (S0046) the name "CozyDuke".
    const g = (await get<ApiItem>('/api/items/attack:G0016')).threat!;
    expect(g.sameName.map((x) => x.id)).toContain('attack:S0046');
    const sw = (await get<ApiItem>('/api/items/attack:S0046')).threat!;
    expect(sw.type).toBe('malware');
    expect(sw.usedBy.map((u) => u.id)).toContain('attack:G0016');
  });

  it('shows a MISP actor linked to several ATT&CK groups as MISP’s statements, picking none', async () => {
    const t = (await get<ApiItem>('/api/items/actor:misp:f98bac6b-12fd-4cad-be84-c84666932232')).threat!;
    const linked = t.misp.map((m) => m.officialId).sort();
    expect(linked).toEqual(['G0003', 'G0059']);
    expect(t.misp.find((m) => m.officialId === 'G0059')!.statement).toContain('ATT&CK has since replaced G0058 with G0059');
    expect(t.notes.join(' ')).toContain('does not merge them or pick one');
  });

  it('identifies every actor and ATT&CK object by its official ID, never by a name', () => {
    const rows = stores.intel.prepare("SELECT id, kind FROM entities WHERE kind IN ('actor', 'attack', 'sparta')").all() as { id: string; kind: string }[];
    expect(rows.length).toBeGreaterThan(2000);
    for (const r of rows) {
      // RansomLook keys a group by its lower-case name (its page is /group/<key>) and has no other ID. The key stays in
      // RansomLook's own namespace, so it is never merged with an ATT&CK or MISP actor of the same name.
      if (r.kind === 'actor') expect(r.id).toMatch(/^actor:(misp:[0-9a-f-]{36}|ransomlook:[^:A-Z]+)$/);
      if (r.kind === 'attack') expect(r.id).toMatch(/^attack:(T\d{4}(\.\d{3})?|TA\d{4}|G\d{4}|S\d{4}|C\d{4})$/);
    }
    // Names repeat across entities; identities do not.
    const dupes = stores.intel.prepare("SELECT label, COUNT(*) AS n FROM entities WHERE kind IN ('actor', 'attack') GROUP BY label HAVING n > 1").all();
    expect(dupes.length).toBeGreaterThan(10);
  });
});

describe('passive only (PLAN.md section 3.5)', () => {
  it('refuses any request to the host under investigation, whichever source asks', async () => {
    await investigate('hxxps://update[.]evil-example[.]net/payload');
    expect(() => gateway.check('mitre-attack', 'https://update.evil-example.net/x')).toThrow(/under investigation/);
    // Even a host a source is registered for: investigating it stops that source contacting it.
    await investigate('raw.githubusercontent.com');
    await expect(gateway.fetch('mitre-attack', 'https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/index.json')).rejects.toMatchObject({
      code: 'investigated-host',
    });
    expect(contacted).toEqual([]);
  });

  it('says which hosts are guarded', async () => {
    const d = await investigate('203.0.113.7');
    expect(d.guarded).toContain('203.0.113.7');
  });

  it('serves the dossier under a policy that allows its own origin only', async () => {
    const res = await app.inject('/api/investigate?q=1.117.74.144');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).not.toMatch(/https?:/);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  it('defangs every indicator it returns, and marks it as one', async () => {
    for (const q of ['1.117.74.144', 'AS45090', 'S0154', 'evil-example.org', 'hxxp://198.51.100.9/x']) {
      const d = await investigate(q);
      const nodes = [d.node, ...d.pivots.flatMap((g) => g.edges.map((e) => e.node))];
      for (const n of nodes.filter((x) => ['ip', 'domain', 'url'].includes(x.kind))) {
        expect(n.indicator).toBe(true);
        expect(n.label).toBe(defang(n.id.slice(n.id.indexOf(':') + 1)));
        expect(n.label).not.toMatch(/[a-z0-9]\.[a-z0-9]/i);
        expect(n.label.replace('[://]', '')).not.toContain('://');
      }
    }
  });

  it('keeps live name resolution off, and nothing in the code resolves names', async () => {
    const d = await investigate('evil-example.org');
    expect(d.liveDns).toBe(false);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(f)) files.push(p);
      }
    };
    for (const dir of ['apps/server/src', 'apps/web/src', 'packages/analysis/src', 'packages/sources/src', 'packages/core/src']) walk(join(REPO_ROOT, dir));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/from ['"](node:)?dns(\/promises)?['"]|require\(['"](node:)?dns/);
    }
  });

  it('labels lookup services and starts with local-only on', async () => {
    const before = await get<{ localOnly: boolean; liveDns: boolean; lookups: unknown[] }>('/api/privacy');
    expect(before.localOnly).toBe(true);
    expect(before.liveDns).toBe(false);
    expect(gateway.isLocalOnly()).toBe(true);
    const off = await app.inject({ method: 'PUT', url: '/api/privacy/local-only', payload: { localOnly: false } });
    expect(off.statusCode).toBe(200);
    expect(gateway.isLocalOnly()).toBe(false);
    const on = await app.inject({ method: 'PUT', url: '/api/privacy/local-only', payload: { localOnly: true } });
    expect(on.json()).toEqual({ localOnly: true });
    expect(gateway.isLocalOnly()).toBe(true);
    const bad = await app.inject({ method: 'PUT', url: '/api/privacy/local-only', payload: { localOnly: 'no' } });
    expect(bad.statusCode).toBe(400);
  });
});
