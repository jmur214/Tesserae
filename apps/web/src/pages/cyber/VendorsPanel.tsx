import type { ApiVendor } from '@tesserae/core';
import { useVendors } from '../../api';
import { Panel } from '../../components/Panel';
import { TIER_LABEL } from '../../components/TierMark';
import { setParam } from '../../router';
import s from './Cyber.module.css';

const SHOWN = ['exploited', 'weaponised', 'likely'] as const;

function line(v: ApiVendor): string {
  const parts = SHOWN.filter((t) => (v.counts[t] ?? 0) > 0).map((t) => `${(v.counts[t] ?? 0).toLocaleString('en-GB')} ${TIER_LABEL[t].toLowerCase()}`);
  return parts.length ? parts.join(' · ') : `${v.total.toLocaleString('en-GB')} held, none urgent`;
}

/** Vendors with the most urgent vulnerabilities. Choosing one filters the list. */
export function VendorsPanel() {
  const q = useVendors();
  const items = q.data?.vendors ?? [];
  return (
    <Panel
      title="Vendors"
      subtitle="Most exploited first. Choose one to filter the list."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : items.length ? 'ready' : 'empty'}
      emptyText="No vendor is named in the data held."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={q.data ? <p className={s.footNotes}>{q.data.note}</p> : undefined}
    >
      <ul className={s.vendors}>
        {items.map((v) => (
          <li key={v.key}>
            <button type="button" className={`linklike ${s.vendorName}`} onClick={() => setParam('vendor', v.key, { replace: true })}>
              {v.name}
            </button>
            <span className={s.vendorLine}>{line(v)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
