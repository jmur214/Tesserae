import type { ApiMode } from '@tesserae/core';
import { ModeBadge } from './ModeBadge';
import { TimeText } from './TimeText';
import s from './Provenance.module.css';
import { ageOf, formatAge } from '../time';

export interface ProvenanceProps {
  source: string;
  mode: ApiMode;
  /** The data's own time. */
  dataTime: string | null;
  /** Fetch or capture time. */
  obtainedAt: string | null;
  stale?: boolean;
  onOpenSource?: () => void;
}

/** Where a figure came from and how old it is, in one line under it. */
export function Provenance({ source, mode, dataTime, obtainedAt, stale, onOpenSource }: ProvenanceProps) {
  return (
    <p className={s.line}>
      {onOpenSource ? (
        <button type="button" className={`${s.source} linklike`} onClick={onOpenSource}>
          {source}
        </button>
      ) : (
        <span className={s.source}>{source}</span>
      )}
      <ModeBadge mode={mode} at={obtainedAt} dataTime={dataTime} />
      {dataTime ? (
        <span>
          data <TimeText iso={dataTime} />
        </span>
      ) : (
        <span>the source states no time for this data</span>
      )}
      {stale && dataTime && <span className={s.stale}>Out of date: {formatAge(ageOf(dataTime))} old</span>}
    </p>
  );
}
