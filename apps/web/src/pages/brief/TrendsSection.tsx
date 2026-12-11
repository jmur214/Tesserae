import { useTrends } from '../../api';
import { Panel } from '../../components/Panel';
import { TrendChart } from '../../components/TrendChart';
import { DOMAIN_LABEL } from '../../domains';
import s from './Brief.module.css';

/** Counts over time, each from one source, each with its window and, where the data allows, a baseline. */
export function TrendsSection() {
  const q = useTrends();
  const trends = q.data?.trends ?? [];
  return (
    <section aria-labelledby="trends-title" className={s.trends}>
      <div className={s.sectionHead}>
        <h2 id="trends-title" className={s.sectionTitle}>
          Trends
        </h2>
        <p className={s.faint}>Each counts one thing from one source. A baseline is shown only where the source holds enough history for one.</p>
      </div>
      {!q.data ? (
        <Panel title="Trends" state={q.isPending ? 'loading' : 'failed'} error={q.error?.message} onRetry={() => void q.refetch()} />
      ) : (
        <div className={s.trendGrid}>
          {trends.map((t) => (
            <div key={t.key} className={s.trendCard}>
              <p className={s.trendDomain}>{DOMAIN_LABEL[t.domain]}</p>
              <TrendChart trend={t} />
            </div>
          ))}
          {q.data.failed.map((f) => (
            <div key={f.key} className={s.trendCard} role="alert">
              <p className={s.failedNote}>This trend could not be worked out: {f.error}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
