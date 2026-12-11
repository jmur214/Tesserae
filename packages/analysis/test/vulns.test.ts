/**
 * Small pure parts of the tier engine. The tiers themselves are tested on
 * the real bundled samples in apps/server/test/vulns.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  TIER_ORDER,
  TIER_RULE,
  VULN_METHOD,
  buildVulnIndex,
  openToTheNetwork,
  percentileText,
  type Claim,
  type EndpointState,
  type IntelReader,
  type SourceInfo,
} from '../src';

describe('network exposure from a CVSS vector', () => {
  it('needs network access, no privileges and no user action (CVSS 3 and 4)', () => {
    expect(openToTheNetwork('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(true);
    expect(openToTheNetwork('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N')).toBe(true);
    expect(openToTheNetwork('CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H')).toBe(false);
    expect(openToTheNetwork('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H')).toBe(false);
    expect(openToTheNetwork('CVSS:3.1/AV:L/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H')).toBe(false);
  });

  it('reads CVSS 2, which has no user-interaction metric', () => {
    expect(openToTheNetwork('AV:N/AC:L/Au:N/C:P/I:P/A:P')).toBe(true);
    expect(openToTheNetwork('AV:N/AC:L/Au:S/C:P/I:P/A:P')).toBe(false);
  });

  it('treats a missing vector as not shown to be exposed', () => {
    expect(openToTheNetwork(null)).toBe(false);
  });
});

describe('EPSS percentile in words', () => {
  it('never says higher than 100%', () => {
    expect(percentileText(1)).toBe('in the top 1% of scored vulnerabilities');
    expect(percentileText(0.947)).toBe('higher than 94% of scored vulnerabilities');
  });
});

describe('tier method text', () => {
  it('states a rule for every tier and does not repeat them', () => {
    for (const t of TIER_ORDER) expect(TIER_RULE[t].length).toBeGreaterThan(20);
    expect(VULN_METHOD.some((m) => m.startsWith('Exploited:'))).toBe(false);
  });
});

/* A reader over hand-made claims, shaped after the real EPSS files. */

const OBTAINED = '2026-12-11T18:00:00.000Z';
const info = (id: string): SourceInfo => ({ id, name: id, provider: id, domains: ['cyber'], evidenceKind: 'published', licence: 'test', mode: 'sample', dataTime: OBTAINED, obtainedAt: OBTAINED, stale: false });

function reader(opts: { scoreDate: string; monthAgoDate: string; now: number; then: number }): IntelReader {
  const epss: Claim<{ epss: number; percentile: number; scoreDate: string }> = {
    entityId: 'cve:CVE-2026-1000',
    label: 'CVE-2026-1000',
    sourceId: 'epss',
    dataTime: opts.scoreDate,
    obtainedAt: OBTAINED,
    mode: 'sample',
    body: { epss: opts.now, percentile: 0.97, scoreDate: opts.scoreDate },
  };
  const monthAgo: EndpointState<{ cveId: string; epss: number; percentile: number }> = {
    records: [{ cveId: 'CVE-2026-1000', epss: opts.then, percentile: 0.5 }],
    mode: 'sample',
    dataTime: opts.monthAgoDate,
    obtainedAt: OBTAINED,
    stale: false,
  };
  return {
    sources: () => ['epss', 'cve-list'].map(info),
    source: (id) => info(id),
    endpoint: <R,>(s: string, e: string) => (s === 'epss' && e === 'month-ago' ? (monthAgo as unknown as EndpointState<R>) : null),
    claims: <T,>(s: string) => (s === 'epss' ? [epss as unknown as Claim<T>] : []),
    claim: () => null,
    events: () => [],
    linksTo: () => [],
    journalStart: () => null,
    journal: () => [],
    firstNoted: () => null,
  };
}

describe('EPSS movement and the model change of 2026-06-15', () => {
  it('counts a sharp rise under one model as likely', () => {
    const idx = buildVulnIndex(reader({ scoreDate: '2026-12-11T00:00:00Z', monthAgoDate: '2026-11-11T00:00:00Z', now: 0.3, then: 0.011 }));
    const v = idx.byId.get('cve:CVE-2026-1000')!.summary;
    expect(v.tier).toBe('likely');
    expect(v.facts.epssChange).toBeCloseTo(0.289, 3);
  });

  it('does not count the same rise across the model change', () => {
    const idx = buildVulnIndex(reader({ scoreDate: '2026-06-20T00:00:00Z', monthAgoDate: '2026-05-21T00:00:00Z', now: 0.3, then: 0.011 }));
    const v = idx.byId.get('cve:CVE-2026-1000')!.summary;
    expect(v.tier).not.toBe('likely');
    expect(v.facts.epssChange).toBeNull();
    expect(v.gaps.some((g) => g.includes('changed model'))).toBe(true);
  });

  it('says what is missing rather than calling it routine', () => {
    const idx = buildVulnIndex(reader({ scoreDate: '2026-12-11T00:00:00Z', monthAgoDate: '2026-11-11T00:00:00Z', now: 0.12, then: 0.11 }));
    const v = idx.byId.get('cve:CVE-2026-1000')!.summary;
    expect(v.tier).toBe('not-assessed');
    expect(v.gaps).toContain('No CVE record in the data held.');
    expect(v.title).toBe('No description in the data held');
  });
});
