import type { ApiVulnSummary } from '@tesserae/core';
import { pct } from '../EpssChart';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9 Dec 2026": for date-only facts such as a listing or publication day (UTC). */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const EXPLOIT: Record<NonNullable<ApiVulnSummary['facts']['exploit']>, string> = {
  framework: 'Metasploit exploit',
  scanner: 'nuclei template',
  public: 'Unverified public code',
};

/** The key facts in a few words each, strongest first. Unknowns are left out here and stated as gaps. */
export function factChips(v: ApiVulnSummary): string[] {
  const f = v.facts;
  return [
    f.ransomware ? 'Known ransomware use' : null,
    f.exploit ? EXPLOIT[f.exploit] : null,
    f.epss !== null ? `EPSS ${pct(f.epss)}` : null,
    f.epssChange !== null && Math.abs(f.epssChange) >= 0.05 ? `${f.epssChange > 0 ? 'up' : 'down'} ${pct(Math.abs(f.epssChange))} in 30 days` : null,
    f.cvss !== null ? `CVSS ${f.cvss.toFixed(1)}` : null,
    f.published ? `Published ${shortDate(f.published)}` : null,
  ].filter((x): x is string => !!x);
}
