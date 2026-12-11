import { useState } from 'react';
import { useVulnTrending } from '../../api';
import { Basis } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { VulnRow } from '../../components/vuln/VulnRow';
import s from './Cyber.module.css';

const FIRST = 5;

/** What moved: new listings, sharp EPSS rises under one model, and news coverage. */
export function TrendingPanel() {
  const q = useVulnTrending();
  const [all, setAll] = useState(false);
  const items = q.data?.items ?? [];
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <Panel
      title="Moved this week"
      subtitle="Added to CISA’s exploited list, EPSS at least tripled under one model, or reported by two or more news sources."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : items.length ? 'ready' : 'empty'}
      emptyText="Nothing moved in the past 7 days in the data held."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <ol className={s.list}>
        {shown.map((t) => (
          <VulnRow
            key={`${t.vuln.id}-${t.moved}`}
            v={t.vuln}
            compact
            extra={
              <p className={s.moved}>
                {t.moved} <Basis basis={t.basis} badge={false} className={s.movedBasis} />
              </p>
            }
          />
        ))}
      </ol>
      {items.length > FIRST && (
        <button type="button" className={s.more} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? `Show the first ${FIRST}` : `Show all ${items.length}`}
        </button>
      )}
    </Panel>
  );
}
