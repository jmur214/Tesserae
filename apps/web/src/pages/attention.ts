import type { ApiSource } from '@tesserae/core';
import { ageOf, formatAge } from '../time';

/** Why a source needs a person's attention, in a sentence, or null. Order: most actionable first. */
export function attentionReason(s: ApiSource, offline: boolean): string | null {
  if (s.halted) return `Paused after an error (${s.halted}). Nothing will contact it until you reset it.`;
  // A lookup service holds nothing by design: it is asked on request and its answers are not stored.
  if (s.lookup) return null;
  if (!s.auth.configured) {
    return s.mode === 'none'
      ? `Needs ${s.auth.env.join(' and ')} before it can be collected. No sample yet.`
      : `Needs ${s.auth.env.join(' and ')} for live collection; showing a stored sample until then.`;
  }
  const failed = s.endpoints.filter((e) => e.lastRun?.outcome === 'failed');
  if (failed.length) return `Last attempt failed: ${failed[0]!.lastRun!.error ?? 'no detail recorded'}`;
  const flagged = s.endpoints.filter((e) => e.lastRun?.outcome === 'flagged');
  if (flagged.length) return `Last response was flagged: ${flagged[0]!.lastRun!.checks[0]?.message ?? 'see the run ledger'}`;
  if (s.mode === 'none' && s.licence.redistribution !== 'bundled') {
    return `Its terms do not allow sharing captures, so none comes with Tesserae. Capture your own on this machine: pnpm capture ${s.id}`;
  }
  if (s.mode === 'none') return 'Never collected and no sample stored.';
  if (!offline && s.mode === 'cached' && s.dataTime) return `Out of date: its data is ${formatAge(ageOf(s.dataTime))} old.`;
  return null;
}
