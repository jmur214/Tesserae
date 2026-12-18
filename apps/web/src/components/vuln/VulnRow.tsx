import type { ApiVulnSummary } from '@tesserae/core';
import { Package, Satellite } from 'lucide-react';
import type { ReactNode } from 'react';
import { setParam } from '../../router';
import { Basis } from '../Basis';
import { GRADE_LABEL, TierMark } from '../TierMark';
import { factChips } from './format';
import s from './Vuln.module.css';

/** One vulnerability in a list: what it is, why it sits in its tier and who says so, and what is not known. */
export function VulnRow({ v, showTier = false, extra, compact = false }: { v: ApiVulnSummary; showTier?: boolean; extra?: ReactNode; compact?: boolean }) {
  const lead = v.reasons[0];
  const chips = factChips(v);
  const where = [v.vendor, v.product].filter(Boolean).join(' · ');
  // In a list, gaps are shown where they decide the tier; every gap is in the detail.
  const gaps = v.tier === 'not-assessed' ? v.gaps : v.tier === 'weaponised' && v.facts.epss === null ? v.gaps.filter((g) => g.startsWith('EPSS')) : [];
  if (compact) {
    return (
      <li className={s.row}>
        <div className={s.rowHead}>
          <TierMark tier={v.tier} compact />
          <span className={s.cveId}>{v.cveId}</span>
        </div>
        <h3 className={s.rowTitleSmall}>
          <button type="button" className={`linklike ${s.rowLink}`} onClick={() => setParam('open', v.id)}>
            {v.title}
          </button>
        </h3>
        {extra}
      </li>
    );
  }
  return (
    <li className={s.row}>
      <div className={s.rowHead}>
        {showTier && <TierMark tier={v.tier} compact />}
        <span className={s.cveId}>{v.cveId}</span>
        {v.space.length > 0 && (
          <span className={s.space}>
            <Satellite size={13} aria-hidden /> {v.space.map((p) => p.product).join(', ')}
          </span>
        )}
        {v.yours.length > 0 && (
          <span className={s.yours} title={v.yours.flatMap((y) => y.why).join(' ')}>
            <Package size={13} aria-hidden /> Yours: {v.yours.map((y) => y.entry).join(', ')}
          </span>
        )}
      </div>
      <h3 className={s.rowTitle}>
        <button type="button" className={`linklike ${s.rowLink}`} onClick={() => setParam('open', v.id)}>
          {v.title}
        </button>
      </h3>
      {where && <p className={s.where}>{where}</p>}
      {extra}
      {lead && (
        <p className={s.reason}>
          <span className={s.grade}>{GRADE_LABEL[lead.grade]}</span> {lead.text}
          {v.reasons.length > 1 && <span className={s.faint}> And {v.reasons.length - 1} more.</span>}{' '}
          <Basis basis={lead.basis} badge={false} className={s.basis} />
        </p>
      )}
      {chips.length > 0 && (
        <ul className={s.chips} aria-label="Key facts">
          {chips.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && <p className={s.gap}>Not known: {gaps.join(' ')}</p>}
    </li>
  );
}
