import type { ApiEvidenceGrade, ApiTier } from '@tesserae/core';
import s from './TierMark.module.css';

export const TIER_LABEL: Record<ApiTier, string> = {
  exploited: 'Exploited',
  weaponised: 'Weaponised',
  likely: 'Likely',
  watch: 'Watch',
  'not-assessed': 'Not assessed',
  routine: 'Routine',
};

export const TIER_ORDER: ApiTier[] = ['exploited', 'weaponised', 'likely', 'watch', 'not-assessed', 'routine'];

/** Bars filled per tier, on the same scale and colours as severity. */
const BARS: Record<ApiTier, number> = { exploited: 4, weaponised: 3, likely: 2, watch: 1, 'not-assessed': 0, routine: 0 };

export const GRADE_LABEL: Record<ApiEvidenceGrade, string> = {
  confirmed: 'Confirmed',
  assessed: 'CISA assessment',
  framework: 'Exploit framework',
  scanner: 'Scanner template',
  public: 'Unverified code',
  estimate: 'Model estimate',
  score: 'Severity score',
  context: 'Context',
};

/** Just the bars, for a place that shows the word separately. */
export function TierBars({ tier }: { tier: ApiTier }) {
  const n = BARS[tier];
  return (
    <span className={`${s.bars} ${s[tier] ?? ''}`} aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={i <= n ? s.on : undefined} />
      ))}
    </span>
  );
}

/** A tier shown as bars, colour and word together; "Not assessed" is an outline, never a level. */
export function TierMark({ tier, compact = false }: { tier: ApiTier; compact?: boolean }) {
  if (tier === 'not-assessed') return <span className={`${s.mark} ${s.unknown}`}>{TIER_LABEL[tier]}</span>;
  const n = BARS[tier];
  return (
    <span className={`${s.mark} ${s[tier]} ${compact ? s.compact : ''}`}>
      <span className={s.bars} aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= n ? s.on : undefined} />
        ))}
      </span>
      {TIER_LABEL[tier]}
    </span>
  );
}
