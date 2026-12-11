import { Star } from 'lucide-react';
import { useWatches } from '../../api';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { setParam } from '../../router';
import s from './Brief.module.css';

/** What you chose to follow, with the newest recorded change to each. */
export function WatchingPanel() {
  const q = useWatches();
  const list = q.data?.watches ?? [];
  return (
    <Panel
      title="Watching"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : list.length ? 'ready' : 'empty'}
      emptyText={
        <>
          Nothing yet. Open any item and choose <Star size={13} aria-label="Watch" /> Watch: its changes are listed here, and it leads the attention list
          at its level.
        </>
      }
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <ul className={s.watchList}>
        {list.map((w) => (
          <li key={w.subjectId}>
            <button type="button" className="linklike" onClick={() => setParam('open', w.subjectId)}>
              {w.label}
            </button>
            <p className={s.faint}>
              {w.latest ? (
                <>
                  {w.latest.summary} · <TimeText iso={w.latest.at} />
                </>
              ) : (
                <>
                  No notable change recorded. Watching since <TimeText iso={w.addedAt} />.
                </>
              )}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
