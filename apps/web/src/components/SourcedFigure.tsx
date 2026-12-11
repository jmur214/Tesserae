import type { Precision } from '@tesserae/core';
import { Provenance, type ProvenanceProps } from './Provenance';
import s from './SourcedFigure.module.css';

const PRECISION_NOTE: Partial<Record<Precision, string>> = {
  estimate: 'Estimate',
  approximate: 'Approximate',
};

/**
 * A number never appears without its source, its mode and its data time.
 * Estimates say so.
 */
export function SourcedFigure({
  value,
  unit,
  label,
  precision = 'exact',
  note,
  provenance,
}: {
  value: string;
  unit?: string;
  label: string;
  precision?: Precision;
  note?: string;
  provenance: ProvenanceProps;
}) {
  const p = PRECISION_NOTE[precision];
  return (
    <figure className={s.figure}>
      <div className={s.value}>
        {value}
        {unit && <span className={s.unit}>{unit}</span>}
      </div>
      <figcaption className={s.label}>{label}</figcaption>
      {(p || note) && <p className={s.precision}>{[p, note].filter(Boolean).join(' · ')}</p>}
      <Provenance {...provenance} />
    </figure>
  );
}
