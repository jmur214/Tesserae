import type { ApiVulnDetail, ApiVulnReason } from '@tesserae/core';
import { Package, Satellite } from 'lucide-react';
import { useMethods } from '../../api';
import { Link } from '../../router';
import { Basis } from '../Basis';
import { EpssChart } from '../EpssChart';
import { GRADE_LABEL, TierMark } from '../TierMark';
import s from './Vuln.module.css';

function Reasons({ items }: { items: ApiVulnReason[] }) {
  return (
    <ul className={s.reasons}>
      {items.map((r, i) => (
        <li key={i}>
          <span className={s.grade}>{GRADE_LABEL[r.grade]}</span>
          <span>{r.text}</span>
          <Basis basis={r.basis} badge={false} className={s.basis} />
        </li>
      ))}
    </ul>
  );
}

/** The urgency of one vulnerability: its tier and why, what cannot be told, and everything else graded. */
export function VulnUrgency({ v }: { v: ApiVulnDetail }) {
  const methods = useMethods();
  const rule = methods.data?.tiers.find((t) => t.tier === v.tier)?.rule;
  return (
    <section className={s.urgency} aria-label="Urgency">
      <div className={s.urgencyHead}>
        <TierMark tier={v.tier} />
        {rule && <p className={s.rule}>{rule}</p>}
      </div>
      {v.reasons.length > 0 ? (
        <Reasons items={v.reasons} />
      ) : (
        <p className={s.faint}>{v.tier === 'routine' ? 'No tier above Routine applies in the data held.' : 'No positive evidence in the data held.'}</p>
      )}
      {v.gaps.length > 0 && (
        <div className={s.gaps}>
          <h4 className={s.subTitle}>What the data held cannot tell</h4>
          <ul>
            {v.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      {v.yours.length > 0 && (
        <div>
          <h4 className={s.subTitle}>
            <Package size={14} aria-hidden /> In software you run
          </h4>
          <ul className={s.reasons}>
            {v.yours.map((y) => (
              <li key={y.entryId}>
                <span className={s.grade}>{y.entry}</span>
                <span>{y.why.join(' ')}</span>
              </li>
            ))}
          </ul>
          <p className={s.faint}>
            From your list on the{' '}
            <Link to="/yours" className="linklike">
              Yours
            </Link>{' '}
            screen.
          </p>
        </div>
      )}
      {v.spaceMatches.length > 0 && (
        <div>
          <h4 className={s.subTitle}>
            <Satellite size={14} aria-hidden /> Space software
          </h4>
          <ul className={s.reasons}>
            {v.spaceMatches.map((m) => (
              <li key={m.productId + m.key}>
                <span className={s.grade}>{m.product}</span>
                <span>{m.keyLabel}.</span>
                <Basis basis={m.basis} badge={false} className={s.basis} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {v.review.length > 0 && (
        <p className={s.faint}>
          Its text mentions {v.review.map((r) => r.product).join(', ')} by name, but no repository or product identifier matches. Shown for review, not counted as space
          software.
        </p>
      )}
      {v.epssHistory && <EpssChart history={v.epssHistory} />}
      {v.context.length > 0 && (
        <details className={s.context}>
          <summary>Other evidence ({v.context.length})</summary>
          <Reasons items={v.context} />
        </details>
      )}
    </section>
  );
}
