import type { ApiChange } from '@tesserae/core';
import { useState } from 'react';
import { useChanges } from '../../api';
import { ExportMenu } from '../../components/ExportMenu';
import { displayId } from '../../components/Indicator';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import type { Row } from '../../export';
import { setParam } from '../../router';
import s from './Brief.module.css';

const rows = (list: ApiChange[]): Row[] =>
  list.map((c) => ({
    at: c.at,
    significance: c.significance,
    domain: c.domain,
    summary: c.summary,
    subject_id: c.subjectId,
    subject: c.subjectLabel,
    source: c.basis.sourceName,
    mode: c.basis.mode,
    data_time: c.basis.dataTime,
    watched: c.watched,
    names_watched: c.via,
  }));

function Change({ c }: { c: ApiChange }) {
  return (
    <li className={s.change}>
      <SeverityMark level={c.significance} />
      <div>
        <button type="button" className="linklike" onClick={() => setParam('open', c.subjectId)}>
          {c.summary}
        </button>
        <p className={s.faint}>
          {c.basis.sourceName} · recorded from data obtained <TimeText iso={c.at} />
        </p>
        {c.via && <p className={s.faint}>It names {displayId(c.via).replace(/^[a-z]+:/, '')}, which you watch.</p>}
      </div>
    </li>
  );
}

/** What changed between two readings of a source since your previous visit. First readings are the baseline and never count as change. */
export function ChangesPanel() {
  const [all, setAll] = useState(false);
  const q = useChanges(all);
  const d = q.data;
  const subtitle = !d ? undefined : d.since ? (
    <>
      Since your last visit, which ended <TimeText iso={d.since} />.
    </>
  ) : d.journalStart ? (
    <>
      Everything recorded since changes began to be kept, <TimeText iso={d.journalStart} />.
    </>
  ) : (
    'Changes are kept from the second reading of each source.'
  );
  const everything = d ? [...d.notable, ...d.routine.flatMap((r) => r.examples)] : [];
  return (
    <Panel
      title="Since you last looked"
      subtitle={subtitle}
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      actions={d && d.total > 0 ? <ExportMenu name="changes" rows={() => rows(everything)} meta={{ since: d.since, journalStart: d.journalStart, total: d.total }} /> : null}
    >
      {d && d.total === 0 && (
        <div className={s.quiet}>
          <p>{d.since ? 'Nothing has changed in the sources since you last looked.' : 'No change has been recorded yet.'}</p>
          <p className={s.faint}>
            {d.sampleOnly
              ? 'Stored samples change only when new captures are added, so between visits there is usually nothing new.'
              : 'A change is recorded when a newer reading of a source differs from the one before it.'}
          </p>
        </div>
      )}
      {d && d.notable.length > 0 && (
        <ul className={s.changes}>
          {d.notable.slice(0, 12).map((c) => (
            <Change key={c.id} c={c} />
          ))}
        </ul>
      )}
      {d && d.notable.length > 12 && <p className={s.faint}>And {d.notable.length - 12} more notable changes: export the list to see them all.</p>}
      {d && d.routine.length > 0 && (
        <details className={s.routine}>
          <summary>
            {d.routine.reduce((n, r) => n + r.count, 0)} routine changes in {d.routine.length} {d.routine.length === 1 ? 'source' : 'sources'}
          </summary>
          {d.routine.map((r) => (
            <div key={r.sourceId} className={s.routineGroup}>
              <p className={s.routineHead}>
                {r.sourceName} <span className={s.faint}>{r.count}</span>
              </p>
              <ul>
                {r.examples.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="linklike" onClick={() => setParam('open', c.subjectId)}>
                      {c.summary}
                    </button>
                  </li>
                ))}
              </ul>
              {r.count > r.examples.length && <p className={s.faint}>and {r.count - r.examples.length} more like these</p>}
            </div>
          ))}
        </details>
      )}
      {d?.since && (
        <button type="button" className={`linklike ${s.small}`} onClick={() => setAll(!all)}>
          {all ? 'Only since my last visit' : 'Show every recorded change'}
        </button>
      )}
    </Panel>
  );
}
