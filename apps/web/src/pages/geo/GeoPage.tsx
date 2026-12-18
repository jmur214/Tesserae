/**
 * The Geo screen: each kind of signal on its own, with the countries where
 * it counts most, the sanctions lists, and a page for every country.
 * Kinds are never added up or ranked against each other.
 */
import type { ApiGeoKind, ApiGeoOverview } from '@tesserae/core';
import { useState } from 'react';
import { useGeo } from '../../api';
import { BasisList } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { Panel } from '../../components/Panel';
import type { Row } from '../../export';
import { Link, useLocation } from '../../router';
import { CountryFinder, countryHref } from './CountryFinder';
import { CountryView } from './CountryView';
import { SanctionsPanel } from './SanctionsPanel';
import p from '../Page.module.css';
import s from './Geo.module.css';

const num = (n: number) => n.toLocaleString('en-GB');
/** Kinds whose order follows one number worth drawing. */
const DRAWN = new Set(['ucdp', 'gdelt', 'gnss', 'spoofing']);
const SHOWN = 24;

function KindCard({ kind }: { kind: ApiGeoKind }) {
  const max = Math.max(1, ...kind.leaders.map((l) => l.measure));
  const drawn = DRAWN.has(kind.id);
  return (
    <article className={s.kind} aria-labelledby={`kind-${kind.id}`}>
      <h3 className={s.kindTitle} id={`kind-${kind.id}`}>
        {kind.label}
      </h3>
      {kind.state === 'shown' ? (
        <>
          <p className={s.kindPeriod}>{kind.period}</p>
          {kind.leaders.length ? (
            <ol className={s.leaders}>
              {kind.leaders.map((l) => (
                <li key={l.iso2} className={s.leader}>
                  <Link to={countryHref(l.iso2)} className={s.leaderName}>
                    {l.name}
                  </Link>
                  <span className={s.leaderText}>{l.text}</span>
                  {drawn && (
                    <span className={s.bar} aria-hidden>
                      <span style={{ width: `${Math.max(2, (l.measure / max) * 100)}%` }} />
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className={s.quiet}>No country has anything to show.</p>
          )}
          <p className={s.kindFoot}>
            {kind.countries > kind.leaders.length ? `${num(kind.countries)} countries in all; ` : ''}ordered by {kind.orderedBy}.
          </p>
        </>
      ) : (
        <p className={s.quiet}>{kind.period}</p>
      )}
      {kind.bases.length > 0 && (
        <p className={s.kindBasis}>
          <BasisList bases={kind.bases} />
        </p>
      )}
    </article>
  );
}

/** One row per country and signal, with the signal's period and its sources beside it. */
const countryRows = (countries: ApiGeoOverview['countries'], kinds: ApiGeoKind[]): Row[] =>
  countries.flatMap((c) =>
    c.signals.map((x) => {
      const k = kinds.find((kk) => kk.id === x.id);
      return {
        iso2: c.iso2,
        country: c.name,
        signal: x.label,
        value: x.value,
        text: x.text,
        unit: k?.unit,
        period: k?.period,
        sources: k?.bases.map((b) => b.sourceName).join('; '),
        modes: k?.bases.map((b) => b.mode).join('; '),
        data_times: k?.bases.map((b) => b.dataTime ?? '').join('; '),
      };
    }),
  );

function CountryList({ data }: { data: ApiGeoOverview }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const t = q.trim().toLowerCase();
  const matched = t ? data.countries.filter((c) => c.name.toLowerCase().includes(t) || c.iso2.toLowerCase() === t) : data.countries;
  const shown = all || t ? matched : matched.slice(0, SHOWN);
  return (
    <Panel
      title="Countries with a signal"
      subtitle={`${num(data.countries.length)} countries, by name. Each kind’s period is given above.`}
      actions={
        <span className={s.actions}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" aria-label="Filter countries" className={s.filter} />
          {matched.length > 0 && <ExportMenu name="countries" rows={() => countryRows(matched, data.kinds)} meta={{ filter: q.trim() || null, countries: matched.length }} />}
        </span>
      }
      state={matched.length ? 'ready' : 'empty'}
      emptyText={`No country with a signal matches “${q.trim()}”. Every country still has a page: open it above.`}
    >
      <ul className={s.countries}>
        {shown.map((c) => (
          <li key={c.iso2} className={s.countryRow}>
            <Link to={countryHref(c.iso2)} className={s.countryName}>
              {c.name}
            </Link>
            <span className={s.chips}>
              {c.signals.map((x) => (
                <span key={x.id} className={s.chip} title={`${x.label}: ${x.text}`}>
                  <span className={s.chipLabel}>{x.label}</span> {x.text}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {!all && !t && matched.length > SHOWN && (
        <button type="button" className={s.more} onClick={() => setAll(true)}>
          Show all {num(matched.length)}
        </button>
      )}
    </Panel>
  );
}

function Overview() {
  const geo = useGeo();
  const data = geo.data;
  return (
    <div className={s.page}>
      <header className={p.head}>
        <p className={p.kicker}>Geo</p>
        <h1 className={p.lead}>{data ? data.lead : geo.isError ? 'Geo' : 'Reading the sources…'}</h1>
        {data && <CountryFinder index={data.index} />}
      </header>
      {geo.isError && (
        <Panel title="Countries" state="failed" error={geo.error.message} onRetry={() => void geo.refetch()}>
          {null}
        </Panel>
      )}
      {(geo.isPending || data) && (
        <div className={s.columns}>
          <div className={s.main}>
            <Panel
              title="Where each signal counts most"
              subtitle="Each kind is measured its own way, over its own period: they are never added up or ranked against each other."
              state={geo.isPending ? 'loading' : 'ready'}
            >
              {data && (
                <div className={s.kinds}>
                  {data.kinds.map((k) => (
                    <KindCard key={k.id} kind={k} />
                  ))}
                </div>
              )}
            </Panel>
            {data ? <CountryList data={data} /> : <Panel title="Countries with a signal" state="loading" />}
            {data && (
              <ul className={s.notes}>
                {data.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </div>
          <aside className={s.side} aria-label="Sanctions lists">
            <SanctionsPanel panel={data?.sanctions} loading={geo.isPending} />
          </aside>
        </div>
      )}
    </div>
  );
}

export default function GeoPage() {
  const { search } = useLocation();
  const country = search.get('country');
  return country ? <CountryView iso2={country.toUpperCase()} /> : <Overview />;
}
