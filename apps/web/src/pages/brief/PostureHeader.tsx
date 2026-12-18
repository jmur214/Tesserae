import { usePosture } from '../../api';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { usePrefs } from '../../prefs';
import { formatDate } from '../../time';
import { BriefExport } from './BriefExport';
import p from '../Page.module.css';
import s from './Brief.module.css';

/** The one sentence the page leads with: overall posture and what drives it. */
export function PostureHeader() {
  const q = usePosture();
  const { zone } = usePrefs();
  const d = q.data;
  const o = d?.overall;
  return (
    <header className={`${p.head} ${s.lead}`}>
      <p className={p.kicker}>Brief · {formatDate(new Date().toISOString(), zone)}</p>
      {q.isPending && <h1 className={p.lead}>Reading the sources…</h1>}
      {q.isError && (
        <>
          <h1 className={p.lead}>Posture could not be worked out.</h1>
          <p className={p.intro} role="alert">
            {(q.error as Error).message}. The panels below load on their own.
          </p>
        </>
      )}
      {d && o && (
        <>
          <div className={s.leadRow}>
            {o.level ? <SeverityMark level={o.level} /> : <span className={s.notAssessed}>Not assessed</span>}
            <span className={s.leadTools}>
              <BriefExport />
            </span>
          </div>
          <h1 className={p.lead}>{o.sentence}</h1>
          {o.detail && <p className={p.intro}>{o.detail}</p>}
          <p className={s.asOf}>
            {d.asOf ? (
              <>
                Worked out from data obtained up to <TimeText iso={d.asOf} />
                {d.sampleOnly ? ', all of it stored samples.' : '.'}
              </>
            ) : (
              'No source has data yet.'
            )}{' '}
            Levels follow named rules: see Methods.
          </p>
        </>
      )}
    </header>
  );
}
