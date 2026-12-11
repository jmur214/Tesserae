/**
 * The vulnerability sources' edges: record paths for six-digit IDs, the
 * space-software matching keys and their negative controls, and parsers on
 * inputs shaped after real records. Whole samples are checked by the
 * contract tests.
 */
import { describe, expect, it } from 'vitest';
import {
  SPACE_SOFTWARE,
  cveRecordPath,
  formatProbability,
  githubRepo,
  keywordHits,
  nvdRecordPath,
  parseMsfModule,
  parseNucleiLine,
  productByName,
  productByRepo,
} from '../src';

describe('per-record paths', () => {
  it('put six-digit sequence numbers in their thousand folder in the CVE List', () => {
    expect(cveRecordPath('CVE-2026-149694')).toBe('cves/2026/149xxx/CVE-2026-149694.json');
    expect(cveRecordPath('CVE-2021-44228')).toBe('cves/2021/44xxx/CVE-2021-44228.json');
    expect(cveRecordPath('CVE-2026-0342')).toBe('cves/2026/0xxx/CVE-2026-0342.json');
  });

  it('drop the last two digits for the NVD mirror folder', () => {
    expect(nvdRecordPath('CVE-2026-149694')).toBe('CVE-2026/CVE-2026-1496xx/CVE-2026-149694.json');
    expect(nvdRecordPath('CVE-2026-0342')).toBe('CVE-2026/CVE-2026-03xx/CVE-2026-0342.json');
  });
});

describe('space-software matching', () => {
  it('reads a repository from the URL forms real records use', () => {
    expect(githubRepo('https://github.com/nasa/CryptoLib/security/advisories/GHSA-abcd')).toBe('nasa/cryptolib');
    expect(githubRepo('git+https://github.com/OpenC3/cosmos.git')).toBe('openc3/cosmos');
    expect(githubRepo('https://gitlab.com/nasa/cryptolib')).toBeNull();
    expect(productByRepo('https://github.com/nasa-jpl/ION-DTN/commit/1a2b')?.id).toBe('ion-dtn');
  });

  it('matches the exact vendor and product spellings real records use', () => {
    expect(productByName('NASA', 'CryptoLib')?.id).toBe('nasa-cryptolib');
    expect(productByName('OpenC3', 'cosmos')?.id).toBe('openc3-cosmos');
    expect(productByName('nasa-jpl', 'ION-DTN')?.id).toBe('ion-dtn');
    expect(productByName('n/a', 'n/a')).toBeNull();
  });

  it('does not take Red Hat Satellite for space software (CVE-2023-4886)', () => {
    expect(productByName('Red Hat', 'Red Hat Satellite 6.13 for RHEL 8')).toBeNull();
    expect(keywordHits('Foreman: world readable file containing secrets. Red Hat Satellite 6.13')).toEqual([]);
  });

  it('does not take SAP CommonCryptoLib for NASA CryptoLib (CVE-2023-40308)', () => {
    expect(productByName('SAP_SE', 'SAP CommonCryptoLib')).toBeNull();
    expect(keywordHits('Memory Corruption vulnerability in SAP CommonCryptoLib')).toEqual([]);
  });

  it('uses keywords only to flag text for review', () => {
    expect(keywordHits('NASA CryptoLib 1.5.0 - TC receive path').map((p) => p.id)).toEqual(['nasa-cryptolib']);
  });

  it('keeps repositories lower case and unique across products', () => {
    const repos = SPACE_SOFTWARE.flatMap((p) => p.repos);
    expect(repos.every((r) => r === r.toLowerCase() && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(r))).toBe(true);
    expect(new Set(repos).size).toBe(repos.length);
  });
});

describe('exploit evidence parsers', () => {
  it('reads a Metasploit module, its rank and CVEs', () => {
    const m = parseMsfModule('exploit_multi/http/log4shell_header_injection', {
      name: 'Log4Shell HTTP Header Injection',
      fullname: 'exploit/multi/http/log4shell_header_injection',
      type: 'exploit',
      rank: 600,
      disclosure_date: '2021-12-09',
      mod_time: '2026-12-08 15:40:12 +0000',
      references: ['CVE-2021-44228', 'URL-https://logging.apache.org/log4j/2.x/security.html'],
      post_auth: false,
      check: true,
    });
    expect(m).toMatchObject({ type: 'exploit', rankLabel: 'excellent', cves: ['CVE-2021-44228'], modTime: '2026-12-08T15:40:12.000Z', postAuth: false });
  });

  it('reads a nuclei index line', () => {
    const t = parseNucleiLine({ ID: 'CVE-2025-0868', Info: { Name: 'DocsGPT - Unauthenticated Remote Code Execution', Severity: 'critical', Classification: { CVSSScore: '9.3' } }, file_path: 'http/cves/2025/CVE-2025-0868.yaml' });
    expect(t?.cveId).toBe('CVE-2025-0868');
  });
});

describe('probabilities', () => {
  it('never round an estimate up to certainty', () => {
    expect(formatProbability(0.99999)).toBe('99.9%');
    expect(formatProbability(0.5)).toBe('50%');
    expect(formatProbability(0.0085)).toBe('0.85%');
  });
});
