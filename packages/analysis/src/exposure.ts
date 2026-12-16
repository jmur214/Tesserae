/**
 * Exposure: ransomware groups' claims about their victims, and breaches of
 * services. Both are about victims, never about hostile infrastructure, and
 * both are counted by the stored list's own window, never by today.
 */
import type { ApiBreaches, ApiRansomware, ApiTrend } from '@tesserae/core';
import { defang } from '@tesserae/core';
import { groupId } from '@tesserae/sources';
import { breachFlags, breachNode, claimNode, ransomGroupNode } from './pivot';
import type { ThreatIndex } from './threat';

const DAY_MS = 86_400_000;

export function ransomwareSummary(t: ThreatIndex, trend: ApiTrend | null = null): ApiRansomware {
  const claims = [...t.claimsByUuid.values()].sort((a, b) => b.discovered.localeCompare(a.discovered));
  const groups = [...t.ransomGroups]
    .map(([id, g]) => ({ node: ransomGroupNode(id, g.name), claims: g.claims.length, latest: g.claims[0]!.discovered }))
    .sort((a, b) => b.claims - a.claims || b.latest.localeCompare(a.latest) || a.node.label.localeCompare(b.node.label));
  const notes = [
    'Each claim is a criminal group’s own word on its leak site. RansomLook records it without checking it, and some groups invent or repost victims.',
    'Dates are when RansomLook first saw a post, not when any attack happened. Groups often post weeks after an attack.',
  ];
  if (!t.claimsState) notes.unshift('No ransomware claims are stored.');
  return {
    basis: t.claimsBasis,
    total: claims.length,
    groupCount: groups.length,
    from: claims.at(-1)?.discovered ?? null,
    to: claims[0]?.discovered ?? null,
    groups: groups.slice(0, 6),
    recent: claims.slice(0, 4).map((c) => ({ node: claimNode(c), group: ransomGroupNode(groupId(c.group), c.group), discovered: c.discovered })),
    trend,
    notes,
  };
}

export function breachSummary(t: ThreatIndex, windowDays = 30): ApiBreaches {
  const all = [...t.breaches.values()];
  const to = all.reduce<string | null>((m, b) => (!m || b.addedDate > m ? b.addedDate : m), null);
  const since = to ? Date.parse(to) - windowDays * DAY_MS : 0;
  const recent = all
    .filter((b) => Date.parse(b.addedDate) >= since)
    .sort((a, b) => b.addedDate.localeCompare(a.addedDate))
    .map((b) => ({
      node: breachNode(b),
      domain: b.domain ? defang(b.domain) : null,
      breachDate: b.breachDate,
      addedDate: b.addedDate,
      pwnCount: b.pwnCount,
      dataClasses: b.dataClasses,
      flags: breachFlags(b),
    }));
  const notes = [
    'Counts are unique accounts in Have I Been Pwned’s copy of each breach: not people, and not necessarily everyone affected.',
    'A breach is often added long after it happened. Both dates are shown.',
  ];
  if (!t.breachState) notes.unshift('No breach catalogue is stored.');
  return { basis: t.breachBasis, total: all.length, recent, windowDays, to, notes };
}
