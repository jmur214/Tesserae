import type { ApiTier, ApiTierInfo, ApiVulnSummary } from '@tesserae/core';
import { Package, Satellite, X } from 'lucide-react';
import { useState } from 'react';
import { useMethods, useProfile, useVulns, useVulnTrending } from '../../api';
import { BasisList } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { Panel } from '../../components/Panel';
import { TIER_LABEL, TIER_ORDER, TierBars } from '../../components/TierMark';
import { VulnRow } from '../../components/vuln/VulnRow';
import type { Row } from '../../export';
import { setParam, useLocation } from '../../router';
import { SpacePanel } from './SpacePanel';
import { ThreatLandscape } from './ThreatLandscape';
import { TrendingPanel } from './TrendingPanel';
import { VendorsPanel } from './VendorsPanel';
import p from '../Page.module.css';
import s from './Cyber.module.css';

const PAGE = 25;
const num = (n: number) => n.toLocaleString('en-GB');

function rowsFor(items: ApiVulnSummary[]): Row[] {
  return items.map((v) => ({
    cve: v.cveId,
    tier: v.tier,
    title: v.title,
    vendor: v.vendor,
    product: v.product,
    reasons: v.reasons.map((r) => r.text).join(' | '),
    grades: v.reasons.map((r) => r.grade).join(' | '),
    sources: [...new Set(v.reasons.map((r) => r.basis.sourceName))].join(' | '),
    modes: [...new Set(v.reasons.map((r) => r.basis.mode))].join(' | '),
    data_times: [...new Set(v.reasons.map((r) => r.basis.dataTime ?? 'not stated'))].join(' | '),
    not_known: v.gaps.join(' | '),
    kev_added: v.facts.kevAdded,
    ransomware_known: v.facts.ransomware,
    epss: v.facts.epss,
    epss_change_30d: v.facts.epssChange,
    cvss: v.facts.cvss,
    exploit_evidence: v.facts.exploit,
    published: v.facts.published,
    space_software: v.space.map((x) => x.product).join(' | '),
  }));
}

function TierPicker({ tiers, value }: { tiers: ApiTierInfo[]; value: ApiTier }) {
  return (
    <div className={s.tiers} role="radiogroup" aria-label="Urgency tier">
      {TIER_ORDER.map((t) => {
        const info = tiers.find((x) => x.tier === t);
        const on = t === value;
        return (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={on}
            className={`${s.tier} ${on ? s.tierOn : ''}`}
            onClick={() => setParam('tier', t === 'exploited' ? null : t, { replace: true })}
          >
            <span className={`${s.tierWord} ${s[`w-${t}`] ?? ''}`}>{TIER_LABEL[t]}</span>
            <span className={s.tierRow}>
              <TierBars tier={t} />
              <span className={s.tierCount}>{info ? num(info.count) : '–'}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function CyberPage() {
  const { search } = useLocation();
  const tierParam = search.get('tier') as ApiTier | null;
  const tier: ApiTier = tierParam && TIER_ORDER.includes(tierParam) ? tierParam : 'exploited';
  const vendor = search.get('vendor') ?? undefined;
  const space = search.get('space') === '1';
  const mine = search.get('mine') === '1';
  const profile = useProfile();
  const hasSoftware = (profile.data?.software.length ?? 0) > 0;
  const [q, setQ] = useState('');
  const [days, setDays] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const list = useVulns({ tier, q: q.trim() || undefined, vendor, space, mine, days: days || undefined, limit });
  const methods = useMethods();
  const trending = useVulnTrending();
  const data = list.data;
  const info = data?.tiers.find((t) => t.tier === tier);
  const added = trending.data?.items.filter((x) => x.moved.startsWith('Added to CISA')).length ?? null;
  const exploited = data?.tiers.find((t) => t.tier === 'exploited')?.count;
  const filtered = !!(q.trim() || vendor || space || mine || days);
  const reset = () => setLimit(PAGE);

  return (
    <div className={s.page}>
      <header className={p.head}>
        <p className={p.kicker}>Cyber</p>
        <h1 className={p.lead}>
          {added === null
            ? 'Vulnerabilities by urgency'
            : added > 0
              ? `${num(added)} ${added === 1 ? 'vulnerability' : 'vulnerabilities'} added to CISA’s exploited list in the past week`
              : 'Nothing added to CISA’s exploited list in the past week'}
        </h1>
        <p className={s.intro}>
          Every vulnerability the sources mention sits in one tier: the highest whose rule it meets. A tier is a named rule with its evidence, not a score.
          {exploited !== undefined && !filtered && ` ${num(exploited)} are confirmed exploited in the data held.`}
        </p>
        {data && (
          <details className={s.sources}>
            <summary>Read from {data.sources.length} sources</summary>
            <BasisList bases={data.sources} />
          </details>
        )}
      </header>

      <div className={s.columns}>
        <div className={s.main}>
          <Panel
            title="By urgency"
            subtitle={info ? info.rule : undefined}
            state={list.isPending ? 'loading' : list.isError ? 'failed' : 'ready'}
            error={list.error?.message}
            onRetry={() => void list.refetch()}
            actions={
              data && data.items.length > 0 ? (
                <ExportMenu
                  name={`vulnerabilities-${tier}`}
                  rows={() => rowsFor(data.items)}
                  meta={{ tier, rule: info?.rule, filters: { q, vendor, space, mine, days }, shown: data.items.length, total: data.total, method: methods.data?.vulnMethod }}
                />
              ) : null
            }
          >
            {data && <TierPicker tiers={data.tiers} value={tier} />}
            <div className={s.filters}>
              <label className={s.search}>
                <span className="visually-hidden">Filter by ID, title, vendor or product</span>
                <input
                  type="search"
                  value={q}
                  placeholder="Filter by ID, title, vendor or product"
                  onChange={(e) => {
                    setQ(e.target.value);
                    reset();
                  }}
                />
              </label>
              <label className={s.select}>
                <span className="visually-hidden">Time</span>
                <select
                  value={days}
                  onChange={(e) => {
                    setDays(Number(e.target.value));
                    reset();
                  }}
                >
                  <option value={0}>Any time</option>
                  <option value={7}>Listed or published in the past 7 days</option>
                  <option value={30}>Listed or published in the past 30 days</option>
                </select>
              </label>
              <label className={s.check}>
                <input
                  type="checkbox"
                  checked={space}
                  onChange={(e) => {
                    setParam('space', e.target.checked ? '1' : null, { replace: true });
                    reset();
                  }}
                />
                <Satellite size={14} aria-hidden /> Space software only
              </label>
              {(hasSoftware || mine) && (
                <label className={s.check}>
                  <input
                    type="checkbox"
                    checked={mine}
                    onChange={(e) => {
                      setParam('mine', e.target.checked ? '1' : null, { replace: true });
                      reset();
                    }}
                  />
                  <Package size={14} aria-hidden /> Your software only
                </label>
              )}
              {vendor && (
                <button type="button" className={s.chip} onClick={() => setParam('vendor', null, { replace: true })}>
                  Vendor: {vendor} <X size={14} aria-label="Clear vendor filter" />
                </button>
              )}
            </div>
            {data && data.items.length === 0 ? (
              <p className={s.empty}>
                {filtered
                  ? `No ${info?.label.toLowerCase() ?? ''} vulnerabilities match these filters in the data held.`
                  : `No vulnerability in the data held meets the ${info?.label ?? ''} rule. That is a statement about these sources, not a guarantee.`}
              </p>
            ) : (
              <>
                <p className={s.count} aria-live="polite">
                  {data ? `Showing ${num(data.items.length)} of ${num(data.total)}` : ''}
                  {hasSoftware && !mine ? ', your software first' : ''}
                  {tier !== 'routine' && tier !== 'not-assessed' ? ', most recent first' : ''}
                  {tier === 'exploited' ? ', known ransomware use before the rest' : ''}.
                </p>
                <ol className={s.list}>
                  {data?.items.map((v) => (
                    <VulnRow key={v.id} v={v} />
                  ))}
                </ol>
                {data && data.total > data.items.length && (
                  <button type="button" className={s.more} onClick={() => setLimit(limit + PAGE)} disabled={list.isFetching}>
                    {list.isFetching ? 'Loading…' : `Show ${Math.min(PAGE, data.total - data.items.length)} more`}
                  </button>
                )}
              </>
            )}
          </Panel>
        </div>
        <aside className={s.side} aria-label="Movement, space software and vendors">
          <TrendingPanel />
          <SpacePanel />
          <VendorsPanel />
        </aside>
      </div>
      <ThreatLandscape />
    </div>
  );
}
