/**
 * Vulnerabilities pinned as test cases. Their records are always kept in
 * the bundled samples, and their tier and reasons are checked against a
 * manual reading of the primary sources (see packages/analysis/test).
 *
 * Chosen on 2026-12-11 from the real data to cover every tier and the
 * boundaries between them. The reason says what each case tests.
 */
export interface PinnedCve {
  id: string;
  why: string;
}

export const PINNED_CVES: PinnedCve[] = [
  { id: 'CVE-2026-142748', why: 'On CISA’s exploited list with known ransomware use; six-digit sequence.' },
  { id: 'CVE-2026-136858', why: 'Added to CISA’s exploited list on 10 Dec; critical and automatable; six-digit sequence.' },
  { id: 'CVE-2026-0342', why: 'On CISA’s exploited list with a very low EPSS score: the list decides, not the estimate.' },
  { id: 'CVE-2026-105519', why: 'Added to CISA’s exploited list on 10 Dec and reported by two news sources: it shows twice in what moved this week.' },
  { id: 'CVE-2021-44228', why: 'Log4Shell: every kind of evidence, and an EPSS jump on the day the model changed.' },
  { id: 'CVE-2025-14558', why: 'Metasploit exploit module (excellent), not on the exploited list, EPSS above 1%.' },
  { id: 'CVE-2025-66039', why: 'Metasploit exploit module that needs an authenticated session.' },
  { id: 'CVE-2026-41459', why: 'Metasploit exploit module, but EPSS below 1%: not weaponised under the stated rule.' },
  { id: 'CVE-2025-0868', why: 'nuclei template only, EPSS above 1%: weaponised through a maintained index.' },
  { id: 'CVE-2025-24865', why: 'Metasploit auxiliary module only: an auxiliary module is not an exploit.' },
  { id: 'CVE-2025-1044', why: 'EPSS 50% or more with no other evidence: likely.' },
  { id: 'CVE-2026-48318', why: 'EPSS rose from about 1% to 30% in 30 days under one model: likely, rising.' },
  { id: 'CVE-2026-109484', why: 'CVSS 10, network, no privileges, no user action, from a vendor on the exploited list: watch.' },
  { id: 'CVE-2026-107438', why: 'CVSS 9.8 from a vendor with no entry on the exploited list: routine, not watch.' },
  { id: 'CVE-2026-130425', why: 'Medium severity, low EPSS, no exploit evidence: routine.' },
  { id: 'CVE-2026-110538', why: 'Published on 11 Dec; CVSS 8.8, below the Watch threshold of 9.0, and EPSS under 1%: routine.' },
  { id: 'CVE-2026-126930', why: 'Avionics display (Dynon SkyView HDX), CVSS 9.3, published 11 Dec with no EPSS score yet: not assessed.' },
  { id: 'CVE-2025-10184', why: 'Proof-of-concept repositories only: graded lowest, not weaponised.' },
  { id: 'CVE-2026-79954', why: 'NASA CryptoLib telecommand authentication downgrade: space software.' },
  { id: 'CVE-2025-68271', why: 'OpenC3 COSMOS unauthenticated code execution, CVSS 10: space software.' },
  { id: 'CVE-2026-149694', why: 'ION-DTN out-of-bounds read: space software, six-digit sequence.' },
  { id: 'CVE-2023-4886', why: 'Control: Red Hat Satellite is not space software.' },
  { id: 'CVE-2023-40308', why: 'Control: SAP CommonCryptoLib is not NASA CryptoLib.' },
];

export const PINNED_IDS: ReadonlySet<string> = new Set(PINNED_CVES.map((p) => p.id));
