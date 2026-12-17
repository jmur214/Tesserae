/**
 * Vulnerability urgency on the real bundled samples. Each pinned case's
 * expected tier and evidence come from reading the primary records in the
 * samples by hand (the KEV entry, the CVE record, the EPSS rows, the
 * Metasploit module, the nuclei line, the OSV record), not from running
 * the engine. packages/sources/src/catalog/pinned.ts says why each is here.
 */
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiEvidenceGrade, ApiItem, ApiMethods, ApiSpaceSoftware, ApiTier, ApiVendor, ApiVulnList, ApiVulnTrend } from '@tesserae/core';
import { PINNED_IDS, SOURCES, listSamples } from '@tesserae/sources';
import { VULN_SOURCES } from '@tesserae/analysis';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;

/** Just after the newest vulnerability sample was captured: a newer sample of another kind must not move the week. */
function newestCapture(): Date {
  const t = SOURCES.filter((s) => (VULN_SOURCES as readonly string[]).includes(s.manifest.id)).flatMap((s) => listSamples(s.manifest.id).filter((x) => x.scope === 'bundled').map((x) => x.meta.capturedAt)).sort().at(-1)!;
  return new Date(Date.parse(t) + 10 * 60_000);
}

let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const clock = newestCapture();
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
const vuln = async (id: string) => (await get<ApiItem>(`/api/items/cve:${id}`)).vuln!;

interface Expect {
  tier: ApiTier;
  /** Grades of the reasons that put it in its tier, strongest first. */
  grades?: ApiEvidenceGrade[];
  /** Text that must appear in a reason, the context or a gap. */
  says?: string[];
  space?: string[];
}

/** Read by hand from the bundled samples on 2026-12-11. */
const PINNED: Record<string, Expect> = {
  'CVE-2026-142748': { tier: 'exploited', grades: ['confirmed', 'assessed'], says: ['since 9 Dec 2026, with known ransomware use', 'exploitation active'] },
  'CVE-2026-136858': { tier: 'exploited', grades: ['confirmed', 'assessed'], says: ['since 10 Dec 2026'] },
  'CVE-2026-0342': { tier: 'exploited', grades: ['confirmed', 'assessed'], says: ['at 1.6%'] },
  'CVE-2026-105519': { tier: 'exploited', grades: ['confirmed', 'assessed'] },
  'CVE-2021-44228': { tier: 'exploited', grades: ['confirmed', 'assessed'], says: ['4 exploit modules', 'Log4Shell HTTP Scanner', 'at 99.9%', 'in the top 1%'] },
  'CVE-2025-14558': { tier: 'weaponised', grades: ['framework'], says: ['ranked excellent', 'at 6.6%'] },
  'CVE-2025-66039': { tier: 'weaponised', grades: ['framework'], says: ['needing an authenticated session'] },
  'CVE-2026-41459': { tier: 'routine', says: ['EPSS is below 1%, so it is not counted as weaponised', 'at 0.85%'] },
  'CVE-2025-0868': { tier: 'weaponised', grades: ['scanner'], says: ['DocsGPT - Unauthenticated Remote Code Execution'] },
  'CVE-2025-24865': { tier: 'routine', says: ['auxiliary module (scanning or information gathering, not exploitation)'] },
  'CVE-2025-1044': { tier: 'likely', grades: ['estimate'], says: ['at 76%'] },
  'CVE-2026-48318': { tier: 'likely', grades: ['estimate'], says: ['EPSS rose from 1.1% to 30% in 30 days, under the same model'] },
  'CVE-2026-109484': { tier: 'watch', grades: ['score', 'context'], says: ['CVSS 10.0', 'Microsoft has'] },
  'CVE-2026-107438': { tier: 'routine', says: ['CVSS 9.8'] },
  'CVE-2026-130425': { tier: 'routine', says: ['CVSS 6.3'] },
  'CVE-2026-110538': { tier: 'routine', says: ['CVSS 8.8'] },
  'CVE-2026-126930': { tier: 'not-assessed', says: ['No EPSS score in the data held.', 'CISA has not assessed it'] },
  'CVE-2025-10184': { tier: 'routine', says: ['4 public GitHub repositories say they hold a proof of concept'] },
  'CVE-2026-79954': { tier: 'routine', space: ['NASA CryptoLib'] },
  'CVE-2025-68271': { tier: 'routine', space: ['OpenC3 COSMOS'], says: ['CVSS 10.0'] },
  'CVE-2026-149694': { tier: 'routine', space: ['ION Delay-Tolerant Networking'] },
  'CVE-2023-4886': { tier: 'routine', space: [] },
  'CVE-2023-40308': { tier: 'routine', space: [] },
};

describe('pinned cases', () => {
  it('cover every pinned ID', () => {
    expect(Object.keys(PINNED).sort()).toEqual([...PINNED_IDS].sort());
  });

  for (const [id, want] of Object.entries(PINNED)) {
    it(`${id}: ${want.tier}`, async () => {
      const v = await vuln(id);
      expect(v.tier).toBe(want.tier);
      if (want.grades) expect(v.reasons.map((r) => r.grade)).toEqual(want.grades);
      const text = [...v.reasons, ...v.context].map((r) => r.text).concat(v.gaps).join('\n');
      for (const s of want.says ?? []) expect(text).toContain(s);
      if (want.space) expect([...new Set(v.spaceMatches.map((m) => m.product))]).toEqual(want.space);
      // Every reason names its source and the source's data time or says it has none.
      for (const r of [...v.reasons, ...v.context]) expect(r.basis.sourceName).toBeTruthy();
    });
  }
});

describe('space software', () => {
  it('matches by repository and exact product, most reliable key first', async () => {
    const v = await vuln('CVE-2026-79954');
    expect(v.spaceMatches.map((m) => m.key)).toEqual(['osv-repo', 'record-repo', 'record-product', 'record-link']);
  });

  it('lists watched products with what affects them', async () => {
    const s = await get<ApiSpaceSoftware>('/api/vulns/space');
    const cryptolib = s.products.find((p) => p.id === 'nasa-cryptolib')!;
    expect(cryptolib.total).toBeGreaterThanOrEqual(28);
    // 25 OSV records name openc3/cosmos; three are PyPI aliases of the same CVEs.
    expect(s.products.find((p) => p.id === 'openc3-cosmos')!.total).toBeGreaterThanOrEqual(22);
  });

  it('opens a watched product with the vulnerabilities linked to it', async () => {
    const p = await get<ApiItem>('/api/items/product:nasa-cryptolib');
    expect(p.kindLabel).toBe('Space software');
    expect(p.links.filter((l) => l.relation === 'affects').length).toBeGreaterThanOrEqual(28);
  });
});

describe('EPSS history', () => {
  it('marks the model change and breaks the line there', async () => {
    const v = await vuln('CVE-2021-44228');
    expect(v.epssHistory!.breaks.map((b) => [b.at.slice(0, 10), b.from, b.to])).toEqual([['2026-06-15', 'v2025.03.14', 'v2026.06.15']]);
    const before = v.epssHistory!.points.find((p) => p.at.startsWith('2026-06-14'))!;
    const after = v.epssHistory!.points.find((p) => p.at.startsWith('2026-06-15'))!;
    expect(before.epss).toBeCloseTo(0.94358, 5);
    expect(after.epss).toBeCloseTo(0.99999, 5);
  });
});

describe('the list', () => {
  it('places every vulnerability in exactly one tier', async () => {
    const l = await get<ApiVulnList>('/api/vulns?tier=exploited&limit=5');
    const all = await get<ApiVulnList>('/api/vulns?tier=routine&limit=1');
    expect(l.tiers.map((t) => t.tier)).toEqual(['exploited', 'weaponised', 'likely', 'watch', 'not-assessed', 'routine']);
    expect(all.tiers).toEqual(l.tiers);
    expect(l.items).toHaveLength(5);
    expect(l.total).toBe(l.tiers[0]!.count);
  });

  it('puts known ransomware use first among the exploited, then the most recent', async () => {
    const items: ApiVulnList['items'] = [];
    for (let offset = 0; ; offset += 200) {
      const page = await get<ApiVulnList>(`/api/vulns?tier=exploited&limit=200&offset=${offset}`);
      items.push(...page.items);
      if (items.length >= page.total) break;
    }
    const firstWithout = items.findIndex((v) => !v.facts.ransomware);
    expect(firstWithout).toBeGreaterThan(0);
    expect(items.slice(firstWithout).some((v) => v.facts.ransomware)).toBe(false);
    const times = items.slice(0, firstWithout).map((v) => v.time ?? '');
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('filters by vendor, text and space software', async () => {
    const ms = await get<ApiVulnList>('/api/vulns?tier=exploited&vendor=microsoft&limit=200');
    expect(ms.total).toBeGreaterThan(100);
    expect(ms.items.every((v) => v.vendor?.toLowerCase() === 'microsoft')).toBe(true);
    const q = await get<ApiVulnList>('/api/vulns?tier=exploited&q=log4j');
    expect(q.items.map((v) => v.cveId)).toContain('CVE-2021-44228');
    const space = await get<ApiVulnList>('/api/vulns?tier=routine&space=1&limit=200');
    expect(space.items.every((v) => v.space.length > 0)).toBe(true);
  });

  it('refuses an unknown tier', async () => {
    const res = await app.inject('/api/vulns?tier=urgent');
    expect(res.statusCode).toBe(400);
  });

  it('shows what moved, each with its source', async () => {
    const t = await get<{ items: ApiVulnTrend[] }>('/api/vulns/trending');
    expect(t.items.some((x) => x.vuln.cveId === 'CVE-2026-136858' && x.moved.startsWith('Added to CISA'))).toBe(true);
    expect(t.items.some((x) => x.vuln.cveId === 'CVE-2026-48318' && x.moved.startsWith('EPSS rose'))).toBe(true);
    for (const x of t.items) expect(x.basis.sourceName).toBeTruthy();
  });

  it('groups vendors without merging spellings and says so', async () => {
    const v = await get<{ vendors: ApiVendor[]; note: string }>('/api/vulns/vendors');
    expect(v.vendors[0]!.name).toBe('Microsoft');
    expect(v.note).toContain('not merged');
  });

  it('publishes the tier rules on the methods page', async () => {
    const m = await get<ApiMethods>('/api/methods');
    expect(m.tiers.map((t) => t.label)).toEqual(['Exploited', 'Weaponised', 'Likely', 'Watch', 'Not assessed', 'Routine']);
    expect(m.vulnMethod.join(' ')).toContain('model change');
  });
});
