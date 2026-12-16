import type { ApiBasis } from '@tesserae/core';
import { setParam } from '../router';
import { ageOf, formatAge } from '../time';
import { ModeBadge } from './ModeBadge';
import { TimeText } from './TimeText';
import s from './Basis.module.css';

/**
 * Which source said it and how old its data is, in one short line. A
 * sample's age is carried by its Sample mark, so only collected data is
 * called out of date.
 */
export function Basis({ basis, badge = true, className }: { basis: ApiBasis; badge?: boolean; className?: string }) {
  return (
    <span className={`${s.basis} ${className ?? ''}`}>
      <button type="button" className={`${s.source} linklike`} onClick={() => setParam('open', `source:${basis.sourceId}`)}>
        {basis.sourceName}
      </button>
      {badge && <ModeBadge mode={basis.mode} />}
      {basis.dataTime ? (
        <span>
          data <TimeText iso={basis.dataTime} day={basis.day} />
        </span>
      ) : (
        <span>no data time stated</span>
      )}
      {basis.stale && basis.mode !== 'sample' && basis.dataTime && <span className={s.stale}>out of date, {formatAge(ageOf(basis.dataTime))} old</span>}
    </span>
  );
}

/** Several sources behind one thing, each named once. */
export function BasisList({ bases, badge = true }: { bases: ApiBasis[]; badge?: boolean }) {
  const unique = [...new Map(bases.map((b) => [b.sourceId, b])).values()];
  return (
    <span className={s.list}>
      {unique.map((b) => (
        <Basis key={b.sourceId} basis={b} badge={badge} />
      ))}
    </span>
  );
}
