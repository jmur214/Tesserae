import { Ellipsis, Moon, Sun } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { usePrefs } from '../prefs';
import { Link, useLocation } from '../router';
import { SCREENS, type Screen } from '../screens';
import { BrandMark } from './Brand';
import { DetailPanel } from './DetailPanel';
import { SampleBanner } from './SampleBanner';
import { SearchBox } from './SearchBox';
import s from './Shell.module.css';

const GROUP_LABEL: Record<Screen['group'], string> = { overview: 'Overview', domains: 'Domains', work: 'Work', reference: 'Reference' };
const PHONE_TABS = ['/', '/map', '/orbit', '/sources'];

function NavItem({ screen, current, onNavigate }: { screen: Screen; current: boolean; onNavigate?: () => void }) {
  const Icon = screen.icon;
  return (
    <Link to={screen.path} className={s.navLink} aria-current={current ? 'page' : undefined} onClick={onNavigate}>
      <Icon size={18} aria-hidden />
      {screen.label}
      {screen.arrives && <span className={s.soon}>{screen.arrives}</span>}
    </Link>
  );
}

function ZoneToggle() {
  const { zone, setZone } = usePrefs();
  return (
    <div className={s.segmented} role="group" aria-label="Time zone">
      <button type="button" aria-pressed={zone === 'utc'} onClick={() => setZone('utc')}>
        UTC
      </button>
      <button type="button" aria-pressed={zone === 'local'} onClick={() => setZone('local')}>
        Local
      </button>
    </div>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = usePrefs();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className={s.iconButton} onClick={() => setTheme(next)} aria-label={`Switch to ${next} theme`}>
      {theme === 'dark' ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
    </button>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { path } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const isCurrent = (p: string) => (p === '/' ? path === '/' : path.startsWith(p));
  const groups = (['overview', 'domains', 'work', 'reference'] as const).map((g) => ({ g, items: SCREENS.filter((x) => x.group === g) }));

  return (
    <div className={s.app}>
      <aside className={s.sidebar} aria-label="Main navigation">
        <Link to="/" className={s.brand}>
          <BrandMark />
          Tesserae
        </Link>
        <nav className={s.group} aria-label="Screens">
          {groups.map(({ g, items }) => (
            <div key={g} className={s.group}>
              <p className={s.groupLabel}>{GROUP_LABEL[g]}</p>
              {items.map((x) => (
                <NavItem key={x.path} screen={x} current={isCurrent(x.path)} />
              ))}
            </div>
          ))}
        </nav>
        <p className={s.sideFoot}>Receive-only. Passive only. Public sources and your own equipment.</p>
      </aside>

      <header className={s.top}>
        <div className={s.topRow}>
          <Link to="/" className={`${s.brand} ${s.topBrand}`} aria-label="Tesserae, home">
            <BrandMark />
          </Link>
          <SearchBox />
          <div className={s.tools}>
            <span className={s.hideNarrow}>
              <ZoneToggle />
            </span>
            <ThemeToggle />
          </div>
        </div>
        <SampleBanner />
      </header>

      <main className={s.main} id="main">
        <div className={s.content}>{children}</div>
      </main>

      <nav className={s.bottomNav} aria-label="Screens">
        {PHONE_TABS.map((p) => {
          const x = SCREENS.find((y) => y.path === p)!;
          const Icon = x.icon;
          return (
            <Link key={p} to={p} aria-current={isCurrent(p) ? 'page' : undefined}>
              <Icon size={20} aria-hidden />
              {x.label}
            </Link>
          );
        })}
        <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog">
          <Ellipsis size={20} aria-hidden />
          More
        </button>
      </nav>

      <DetailPanel open={moreOpen} onClose={() => setMoreOpen(false)} kicker="Tesserae" title="All screens">
        <ul className={s.moreList}>
          {SCREENS.map((x) => (
            <li key={x.path}>
              <NavItem screen={x} current={isCurrent(x.path)} onNavigate={() => setMoreOpen(false)} />
            </li>
          ))}
        </ul>
        <p className={s.groupLabel}>Time zone</p>
        <ZoneToggle />
      </DetailPanel>
    </div>
  );
}
