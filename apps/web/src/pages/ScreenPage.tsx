import { recognise } from '@tesserae/core';
import { useSources } from '../api';
import { ModeBadge } from '../components/ModeBadge';
import { Panel } from '../components/Panel';
import { setParam, useLocation } from '../router';
import type { Screen } from '../screens';
import p from './Page.module.css';
import s from './ScreenPage.module.css';

/**
 * A screen that is not built yet says so plainly, says when it arrives,
 * and shows which sources will feed it and how current they are. It never
 * shows stand-in data.
 */
export function ScreenPage({ screen }: { screen: Screen }) {
  const q = useSources();
  const feeds = q.data?.sources.filter((x) => screen.domains?.some((d) => x.domains.includes(d))) ?? [];
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>{screen.label}</p>
        <h1 className={p.title}>{screen.purpose}</h1>
        <span className={s.arrives}>Arrives in milestone {screen.arrives}</span>
      </header>
      {screen.domains && (
        <Panel
          title="Sources that will feed it"
          subtitle="Already collected or sampled, and listed with their current state."
          state={q.isPending ? 'loading' : q.isError ? 'failed' : feeds.length ? 'ready' : 'empty'}
          error={q.error?.message}
          onRetry={() => void q.refetch()}
        >
          <ul className={p.list}>
            {feeds.map((x) => (
              <li key={x.id} className={s.feed}>
                <button type="button" className={`${s.feedName} linklike`} onClick={() => setParam('open', `source:${x.id}`)}>
                  {x.name}
                </button>
                <ModeBadge mode={x.mode} dataTime={x.dataTime} at={x.endpoints.map((e) => e.sample?.capturedAt).find(Boolean) ?? null} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export function InvestigatePage({ screen }: { screen: Screen }) {
  const { search } = useLocation();
  const query = search.get('q') ?? '';
  const kinds = query ? recognise(query) : [];
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Investigate</p>
        <h1 className={p.title}>{query ? 'What this looks like' : screen.purpose}</h1>
        <span className={s.arrives}>Dossiers arrive in milestone {screen.arrives}</span>
      </header>
      {query && (
        <Panel title={<span className={s.query}>{query}</span>} subtitle="Recognised from its form alone. Nothing has been looked up and nothing was contacted.">
          {kinds.length ? (
            <ul className={`${p.list} ${s.kinds}`}>
              {kinds.map((k) => (
                <li key={k.id}>
                  <strong>{k.label}</strong>
                  {k.confidence === 'likely' ? ' (likely, from its form)' : ''} · <code>{k.id}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className={p.muted}>Not a recognised identifier. Searching names and free text arrives with the dossier.</p>
          )}
        </Panel>
      )}
      <Panel title="How investigation works">
        <p className={p.muted}>
          A dossier gathers what stored sources already say about one thing: an address, domain, URL, file hash, network, CVE, satellite,
          group or country. It is passive only: the thing under investigation is never contacted, probed or resolved, and the app refuses
          any request to its host while it is open.
        </p>
      </Panel>
    </div>
  );
}
