import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { ApiError, signIn, useItem, useSources } from './api';
import { DetailPanel } from './components/DetailPanel';
import { ItemDetail } from './components/ItemDetail';
import { Shell } from './components/Shell';
import { AlertsPage } from './pages/alerts/AlertsPage';
import { BriefPage } from './pages/BriefPage';
import { CasesPage } from './pages/cases/CasesPage';
import { YoursPage } from './pages/yours/YoursPage';
import { CyberPage } from './pages/cyber/CyberPage';
import { MethodsPage } from './pages/MethodsPage';
import { FusionPage } from './pages/fusion/FusionPage';
import { InvestigatePage } from './pages/investigate/InvestigatePage';
import { ScreenPage } from './pages/ScreenPage';
import { displayId } from './components/Indicator';
import { SourceDetail } from './pages/SourceDetail';
import { SourcesPage } from './pages/SourcesPage';
import { setParam, useLocation } from './router';
import { SCREENS, screenFor } from './screens';
import p from './pages/Page.module.css';

// The globe pulls in three.js: loaded only when the Orbit screen opens.
const OrbitPage = lazy(() => import('./pages/orbit/OrbitPage'));
// The pass planner pulls in SGP4: loaded only when the Space screen opens.
const SpacePage = lazy(() => import('./pages/space/SpacePage'));
// The map pulls in its projection and the 1:50m basemap: loaded only when the Map screen opens.
const MapPage = lazy(() => import('./pages/map/MapPage'));
const GeoPage = lazy(() => import('./pages/geo/GeoPage'));
const ImageryPage = lazy(() => import('./pages/imagery/ImageryPage'));
const LookPage = lazy(() => import('./pages/imagery/LookPage'));
const CloudPage = lazy(() => import('./pages/imagery/CloudPage'));
const ReceiverPage = lazy(() => import('./pages/imagery/ReceiverPage'));

function Route({ path }: { path: string }) {
  if (path === '/') return <BriefPage />;
  if (path === '/orbit')
    return (
      <Suspense fallback={<p className={p.muted}>Loading the globe…</p>}>
        <OrbitPage />
      </Suspense>
    );
  if (path === '/sources') return <SourcesPage />;
  if (path === '/methods') return <MethodsPage />;
  if (path === '/cyber') return <CyberPage />;
  if (path === '/space')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <SpacePage />
      </Suspense>
    );
  if (path === '/map')
    return (
      <Suspense fallback={<p className={p.muted}>Loading the map…</p>}>
        <MapPage />
      </Suspense>
    );
  if (path === '/geo')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <GeoPage />
      </Suspense>
    );
  if (path === '/imagery')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <ImageryPage />
      </Suspense>
    );
  if (path === '/imagery/place')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <LookPage />
      </Suspense>
    );
  if (path === '/imagery/cloud')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <CloudPage />
      </Suspense>
    );
  if (path === '/imagery/receiver')
    return (
      <Suspense fallback={<p className={p.muted}>Loading…</p>}>
        <ReceiverPage />
      </Suspense>
    );
  if (path === '/fusion') return <FusionPage />;
  if (path === '/investigate') return <InvestigatePage />;
  if (path === '/cases') return <CasesPage />;
  if (path === '/yours') return <YoursPage />;
  if (path === '/alerts') return <AlertsPage />;
  const screen = screenFor(path);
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

/** Whatever is open in the detail panel, from ?open=<id>: a source, or any item a list points to. */
function OpenItem() {
  const { search } = useLocation();
  const open = search.get('open');
  const isSource = !!open?.startsWith('source:');
  const sourceId = isSource ? open!.slice('source:'.length) : null;
  const { data } = useSources();
  const item = useItem(open && !isSource ? open : null);
  const title = isSource ? (data?.sources.find((x) => x.id === sourceId)?.name ?? sourceId) : (item.data?.label ?? (open ? displayId(open) : open));
  const kicker = isSource ? 'Source' : (item.data?.kindLabel ?? 'Item');
  return (
    <DetailPanel open={!!open} onClose={() => setParam('open', null)} kicker={kicker} title={title ?? ''}>
      {isSource && sourceId ? <SourceDetail id={sourceId} /> : open ? <ItemDetail id={open} /> : null}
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
