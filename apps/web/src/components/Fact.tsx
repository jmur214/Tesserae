import type { ApiFact } from '@tesserae/core';
import { usePrefs } from '../prefs';
import { formatDate } from '../time';
import { TimeText } from './TimeText';
import s from './Fact.module.css';

const PRECISION: Record<string, string> = { estimate: 'Estimate', approximate: 'Approximate' };

function Value({ fact }: { fact: ApiFact }) {
  usePrefs();
  const v = fact.value;
  if (v === null || (Array.isArray(v) && v.length === 0)) return <span className={s.missing}>{fact.missing ?? 'Not stated'}</span>;
  switch (fact.format) {
    case 'time':
      return <TimeText iso={String(v)} />;
    case 'date':
      // A date has no time of day: shown as the source's own calendar date, never shifted by zone.
      return <span>{formatDate(String(v), 'utc')}</span>;
    case 'number': {
      const n = Number(v);
      const text = Number.isFinite(n)
        ? n.toLocaleString('en-GB', fact.digits !== undefined ? { minimumFractionDigits: fact.digits, maximumFractionDigits: fact.digits } : { maximumFractionDigits: 6 })
        : String(v);
      return (
        <span>
          {text}
          {fact.unit && <span className={s.unit}> {fact.unit}</span>}
        </span>
      );
    }
    case 'percent':
      return <span>{(Number(v) * 100).toLocaleString('en-GB', { maximumSignificantDigits: 2 })}%</span>;
    case 'url':
      return (
        <a href={String(v)} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className={s.url}>
          {String(v)}
        </a>
      );
    case 'mono':
      return <code>{String(v)}</code>;
    case 'list':
      return Array.isArray(v) ? (
        <ul className={s.list}>
          {v.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <span>{String(v)}</span>
      );
    case 'paragraph':
      return <p className={s.paragraph}>{String(v)}</p>;
    case 'verbatim':
      return <pre className={s.verbatim}>{String(v)}</pre>;
    default:
      return <span>{String(v)}</span>;
  }
}

/** Labelled facts as one source states them. Unknown is shown as unknown. */
export function Facts({ facts }: { facts: ApiFact[] }) {
  return (
    <dl className={s.facts}>
      {facts.map((f, i) => (
        <div key={`${f.label}-${i}`} className={`${s.row} ${f.format === 'paragraph' || f.format === 'verbatim' || f.format === 'list' ? s.wide : ''}`}>
          <dt>{f.label}</dt>
          <dd>
            <Value fact={f} />
            {(f.precision && PRECISION[f.precision]) || f.note ? (
              <span className={s.note}>{[f.precision ? PRECISION[f.precision] : null, f.note].filter(Boolean).join(' · ')}</span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
