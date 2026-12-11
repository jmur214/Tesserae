import { SEVERITY_ORDER, type Severity } from '@tesserae/core';
import s from './SeverityMark.module.css';

export const SEVERITY_LABEL: Record<Severity, string> = { routine: 'Routine', elevated: 'Elevated', high: 'High', severe: 'Severe' };

/** Level shown three ways at once: bar height, colour and word. Never colour alone. */
export function SeverityMark({ level }: { level: Severity }) {
  const n = SEVERITY_ORDER[level] + 1;
  return (
    <span className={`${s.mark} ${s[level]}`}>
      <span className={s.bars} aria-hidden>
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={i <= n ? s.on : undefined} />
        ))}
      </span>
      {SEVERITY_LABEL[level]}
    </span>
  );
}
