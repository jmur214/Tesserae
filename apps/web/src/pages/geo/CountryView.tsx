/**
 * One country: what each held source says about it, by the source's own
 * country coding, with what the brief raises there first.
 */
import type { ApiCountry, ApiCountryFact, Domain } from '@tesserae/core';
import { ArrowLeft, ChevronRight, Map as MapIcon } from 'lucide-react';
import { ApiError, useCountry, useGeo } from '../../api';
import { BasisList } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { DOMAIN_LABEL } from '../../domains';
import { Link, setParam } from '../../router';
import { CountryFinder } from './CountryFinder';
import p from '../Page.module.css';
import s from './Geo.module.css';

const DOMAINS: Domain[] = ['geo', 'cyber', 'space'];
const isDay = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);

function Item({ item }: { item: ApiCountryFact['items'][number] }) {
  const label = item.open ? (
    <button type="button" className="linklike" onClick={() => setParam('open', item.open)}>
      {item.label}
    </button>
  ) : item.href ? (
    <Link to={item.href}>{item.label}</Link>
  ) : (
    <span>{item.label}</span>
  );
  return (
    <li className={s.item}>
      <span className={s.itemLabel}>{label}</span>
      {(item.detail || item.time) && (
        <span className={s.itemDetail}>
          {item.detail}
          {item.detail && item.time ? ' · ' : ''}
          {item.time && (isDay(item.time) ? <TimeText iso={item.time} day /> : <TimeText iso={item.time} />)}
        </span>
      )}
    </li>
  );
}

function FactCard({ fact }: { fact: ApiCountryFact }) {
  return (
    <article className={s.fact} aria-labelledby={`fact-${fact.id}`}>
      <header className={s.factHead}>
        <h3 className={s.factTitle} id={`fact-${fact.id}`}>
          {fact.title}
        </h3>
        {fact.link && (
          <Link to={fact.link.to} className={s.factLink}>
            {fact.link.to.startsWith('/map') && <MapIcon size={14} aria-hidden />}
            {fact.link.label}
          </Link>
        )}
      </header>
      <p className={s.factSummary}>{fact.summary}</p>
      {fact.figures.length > 0 && (
        <dl className={s.figures}>
          {fact.figures.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {fact.items.length > 0 && (
        <ul className={s.items}>
          {fact.items.map((i) => (
            <Item key={i.id} item={i} />
          ))}
        </ul>
      )}
      {fact.more > 0 && <p className={s.small}>and {fact.more.toLocaleString('en-GB')} more</p>}
      {fact.notes.length > 0 && (
        <ul className={s.factNotes}>
          {fact.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <details className={s.method}>
        <summary>How this is counted</summary>
        <p>{fact.method}</p>
      </details>
      {fact.bases.length > 0 && (
        <p className={s.factBasis}>
          <BasisList bases={fact.bases} />
        </p>
      )}
    </article>
  );
}

/** Facts with nothing to show, in one quiet list: held and silent, not held, or failed. */
function Quiet({ facts }: { facts: ApiCountryFact[] }) {
  if (!facts.length) return null;
  return (
    <details className={s.quietFacts}>
      <summary>
        Nothing to show from {facts.length} {facts.length === 1 ? 'source' : 'sources'}
        <ChevronRight size={14} aria-hidden className={s.chev} />
      </summary>
      <ul>
        {facts.map((f) => (
          <li key={f.id} className={f.state === 'failed' ? s.failedFact : undefined}>
            <span className={s.quietTitle}>{f.title}</span>
            <span className={s.small}>
              {f.state === 'not-held' ? 'Not held. ' : f.state === 'failed' ? 'Could not be read. ' : ''}
              {f.summary}
            </span>
            {f.notes.map((n) => (
              <span key={n} className={s.small}>
                {' '}
                {n}
              </span>
            ))}
            {f.bases.length > 0 && <BasisList bases={f.bases} badge={false} />}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Body({ c }: { c: ApiCountry }) {
  return (
    <>
      {c.raised.length > 0 && (
        <Panel title="Raised in the brief" subtitle="Items the brief raises that the same attribution places here.">
          <ul className={s.raised}>
            {c.raised.map((a) => (
              <li key={a.key}>
                <SeverityMark level={a.severity} />
                <button type="button" className="linklike" onClick={() => setParam('open', a.subjectId)}>
                  {a.headline}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className={s.domains}>
        {DOMAINS.map((d) => {
          const facts = c.facts.filter((f) => f.domain === d);
          // A held source with nothing counted here can still have something to say: UCDP placing events here that it codes elsewhere.
          const card = (f: ApiCountryFact) => f.state === 'shown' || (f.state === 'none' && f.notes.length > 0);
          const shown = facts.filter(card);
          return (
            <section key={d} className={s.domain} aria-labelledby={`domain-${d}`}>
              <h2 className={s.domainTitle} id={`domain-${d}`}>
                {DOMAIN_LABEL[d]}
              </h2>
              {shown.map((f) => (
                <FactCard key={f.id} fact={f} />
              ))}
              <Quiet facts={facts.filter((f) => !card(f))} />
            </section>
          );
        })}
      </div>
      <footer className={s.countryFoot}>
        {c.disputed.length > 0 && (
          <p>
            Natural Earth notes {c.disputed.length === 1 ? 'a disputed or breakaway area that names' : 'disputed or breakaway areas that name'} {c.name}:{' '}
            {c.disputed.map((d, i) => (
              <span key={d.name}>
                {i > 0 ? '; ' : ''}
                <strong>{d.name}</strong> ({d.note})
              </span>
            ))}
            .
          </p>
        )}
        <p>
          {c.basemap.note} Basemap retrieved <TimeText iso={c.basemap.asOf} day />. Records with a position but no country code are placed on its land at 1:50m, so near a
          coast or border a point can fall on either side.
        </p>
      </footer>
    </>
  );
}

export function CountryView({ iso2 }: { iso2: string }) {
  const q = useCountry(iso2);
  const geo = useGeo();
  const c = q.data;
  const missing = q.error instanceof ApiError && q.error.status === 404;
  return (
    <div className={s.page}>
      <p className={s.back}>
        <Link to="/geo">
          <ArrowLeft size={16} aria-hidden /> All countries
        </Link>
      </p>
      <header className={p.head}>
        <p className={p.kicker}>Country{c ? ` · ${c.iso2} · ${c.iso3}` : ''}</p>
        <h1 className={p.title}>{c ? c.name : missing ? 'No such country' : q.isError ? iso2 : 'Loading…'}</h1>
        {c && <p className={s.countryLead}>{c.lead}</p>}
        {missing && (
          <>
            <p className={p.intro}>“{iso2}” is not a country on the basemap. Pages exist for each country by its two-letter ISO code.</p>
            {geo.data && <CountryFinder index={geo.data.index} />}
          </>
        )}
      </header>
      {q.isPending && <Panel title="Sources" state="loading" />}
      {q.isError && !missing && (
        <Panel title="This country" state="failed" error={q.error.message} onRetry={() => void q.refetch()}>
          {null}
        </Panel>
      )}
      {c && <Body c={c} />}
    </div>
  );
}
