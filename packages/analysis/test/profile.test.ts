/**
 * Matching the software you run. Records are shaped after real ones held in
 * the samples (CVE-2026-142748, .NET Framework, as the CVE record and CISA's
 * list spell it); the names in the text are there to show they never match.
 */
import { describe, expect, it } from 'vitest';
import type { CveRecord, KevRecord, NvdRecord, OsvRecord } from '@tesserae/sources';
import { alsoSpelled, softwareId, softwareKeys, softwareLabel, softwareSpellings, SoftwareMatcher, type ProfileSoftware } from '../src/profile';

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
      { entry: 'Microsoft .NET Framework 4.8', entryId: softwareId({ kind: 'product', vendor: 'microsoft', product: 'microsoft .net framework 4.8' }), why: ['The CVE record names vendor “Microsoft” and product “Microsoft .NET Framework 4.8”.'] },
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
