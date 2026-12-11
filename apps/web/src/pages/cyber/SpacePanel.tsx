import type { ApiSpaceProduct, ApiTier } from '@tesserae/core';
import { useState } from 'react';
import { useSpaceSoftware } from '../../api';
import { Panel } from '../../components/Panel';
import { TIER_ORDER, TierMark } from '../../components/TierMark';
import { shortDate } from '../../components/vuln/format';
import { setParam } from '../../router';
import s from './Cyber.module.css';

const highest = (p: ApiSpaceProduct): ApiTier | null => TIER_ORDER.find((t) => (p.counts[t] ?? 0) > 0) ?? null;

/** Flight, ground and link software watched for vulnerabilities, matched by repository or exact product name. */
const FIRST = 8;

export function SpacePanel() {
  const q = useSpaceSoftware();
  const [all, setAll] = useState(false);
  const products = (q.data?.products ?? []).filter((p) => p.total > 0);
  const quiet = (q.data?.products ?? []).filter((p) => p.total === 0);
  return (
    <Panel
      title="Space software"
      subtitle="Matched by source repository or the exact vendor and product a record names. A name alone is never a match."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : products.length ? 'ready' : 'empty'}
      emptyText="No vulnerability in the data held affects the watched space software."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={
        q.data && (quiet.length > 0 || q.data.review.length > 0) ? (
          <div className={s.footNotes}>
            {quiet.length > 0 && <p>Watched with nothing held: {quiet.map((p) => p.name).join(', ')}.</p>}
            {q.data.review.length > 0 && (
              <details>
                <summary>
                  {q.data.review.length} {q.data.review.length === 1 ? 'record names' : 'records name'} a watched product without a matching identifier
                </summary>
                <ul>
                  {q.data.review.map((r) => (
                    <li key={r.cveId}>
                      <button type="button" className="linklike" onClick={() => setParam('open', `cve:${r.cveId}`)}>
                        {r.cveId}
                      </button>{' '}
                      mentions {r.products.join(', ')}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : undefined
      }
    >
      <ul className={s.products}>
        {(all ? products : products.slice(0, FIRST)).map((p) => {
          const top = highest(p);
          return (
            <li key={p.id}>
              <div className={s.productHead}>
                <button type="button" className={`linklike ${s.productName}`} onClick={() => setParam('open', `product:${p.id}`)}>
                  {p.name}
                </button>
                {top && top !== 'routine' && <TierMark tier={top} compact />}
              </div>
              <p className={s.productMeta}>
                {p.segmentLabel} · {p.owner} · {p.total} {p.total === 1 ? 'vulnerability' : 'vulnerabilities'}
                {p.newest ? `, newest published ${shortDate(p.newest)}` : ''}
              </p>
            </li>
          );
        })}
      </ul>
      {products.length > FIRST && (
        <button type="button" className={`linklike ${s.small}`} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? `Show the first ${FIRST}` : `Show all ${products.length} with vulnerabilities`}
        </button>
      )}
      <button type="button" className={s.more} onClick={() => setParam('space', '1', { replace: true })}>
        Show only space software in the list
      </button>
    </Panel>
  );
}
