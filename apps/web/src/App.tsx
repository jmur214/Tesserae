import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ApiError, signIn, useSources } from './api';
import { DetailPanel } from './components/DetailPanel';
import { Shell } from './components/Shell';
import { BriefPage } from './pages/BriefPage';
import { MethodsPage } from './pages/MethodsPage';
import { InvestigatePage, ScreenPage } from './pages/ScreenPage';
import { SourceDetail } from './pages/SourceDetail';
import { SourcesPage } from './pages/SourcesPage';
import { setParam, useLocation } from './router';
import { SCREENS, screenFor } from './screens';
import p from './pages/Page.module.css';

function Route({ path }: { path: string }) {
  if (path === '/') return <BriefPage />;
  if (path === '/sources') return <SourcesPage />;
  if (path === '/methods') return <MethodsPage />;
  const screen = screenFor(path);
  if (screen?.path === '/investigate') return <InvestigatePage screen={screen} />;
  if (screen) return <ScreenPage screen={screen} />;
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <h1 className={p.title}>No such page</h1>
        <p className={p.intro}>
          {path} is not a page in this app. The screens are: {SCREENS.map((x) => x.label).join(', ')}.
        </p>
      </header>
    </div>
  );
}

/** Whatever is open in the detail panel, from ?open=<kind>:<id>. */
function OpenItem() {
  const { search } = useLocation();
  const open = search.get('open');
  const [kind, ...rest] = (open ?? '').split(':');
  const id = rest.join(':');
  const { data } = useSources();
  const name = kind === 'source' ? data?.sources.find((x) => x.id === id)?.name : undefined;
  return (
    <DetailPanel open={!!open} onClose={() => setParam('open', null)} kicker={kind === 'source' ? 'Source' : 'Item'} title={name ?? id}>
      {kind === 'source' && id ? <SourceDetail id={id} /> : <p>Nothing to show for “{open}”.</p>}
    </DetailPanel>
  );
}

function PassphraseScreen() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await signIn(value)) await qc.invalidateQueries();
    else setError('That passphrase is not right.');
  };
  return (
    <main className={p.gate}>
      <form onSubmit={submit} className={p.form}>
        <h1 className={p.title}>Passphrase</h1>
        <p className={p.muted}>This copy of Tesserae is reachable from the network, so it asks for its passphrase.</p>
        <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoFocus aria-label="Passphrase" autoComplete="current-password" />
        {error && (
          <p role="alert" className={p.error}>
            {error}
          </p>
        )}
        <button type="submit">Continue</button>
      </form>
    </main>
  );
}

export function App() {
  const { path } = useLocation();
  const sources = useSources();
  if (sources.error instanceof ApiError && sources.error.status === 401) return <PassphraseScreen />;
  return (
    <Shell>
      <Route path={path} />
      <OpenItem />
    </Shell>
  );
}
