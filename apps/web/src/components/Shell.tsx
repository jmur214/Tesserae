import { Ellipsis, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUnreadAlerts } from '../api';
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

/** Unread alerts, for the navigation. Zero when they cannot be read: the screen itself says why. */
function useUnread(): number {
  return useUnreadAlerts().data?.unread ?? 0;
}

function NavItem({ screen, current, onNavigate, unread = 0 }: { screen: Screen; current: boolean; onNavigate?: () => void; unread?: number }) {
  const Icon = screen.icon;
  const badge = screen.path === '/alerts' && unread > 0;
  return (
    <Link to={screen.path} className={s.navLink} aria-current={current ? 'page' : undefined} onClick={onNavigate}>
      <Icon size={18} aria-hidden />
      {screen.label}
      {screen.arrives && <span className={s.soon}>{screen.arrives}</span>}
      {badge && (
        <span className={s.count}>
          {unread > 99 ? '99+' : unread}
          <span className={s.visuallyHidden}> unread</span>
        </span>
      )}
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
  const unread = useUnread();
  const isCurrent = (p: string) => (p === '/' ? path === '/' : path.startsWith(p));
  const groups = (['overview', 'domains', 'work', 'reference'] as const).map((g) => ({ g, items: SCREENS.filter((x) => x.group === g) }));
  const top = useRef<HTMLElement>(null);
  const bottom = useRef<HTMLElement>(null);

  // The header grows with the sample banner and the bottom bar shows only on narrow screens: measure both,
  // so whatever is scrolled into view stops clear of them (see scroll-padding in base.css).
  useEffect(() => {
    const root = document.documentElement.style;
    const measure = () => {
      root.setProperty('--shell-top', `${Math.round(top.current?.getBoundingClientRect().height ?? 0)}px`);
      root.setProperty('--shell-bottom', `${Math.round(bottom.current?.getBoundingClientRect().height ?? 0)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (top.current) ro.observe(top.current);
    if (bottom.current) ro.observe(bottom.current);
    return () => ro.disconnect();
  }, []);

  return (
    <div className={s.app}>
      {/* The first stop for the keyboard: past the navigation's links, to the page itself. */}
      <a
        href="#main"
        className={s.skip}
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main');
          main?.focus({ preventScroll: true });
          window.scrollTo({ top: 0 });
        }}
      >
        Skip to the page
      </a>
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
                <NavItem key={x.path} screen={x} current={isCurrent(x.path)} unread={unread} />
              ))}
            </div>
          ))}
        </nav>
        <p className={s.sideFoot}>Receive-only. Passive only. Public sources and your own equipment.</p>
      </aside>

      <header className={s.top} ref={top}>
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

      <main className={s.main} id="main" tabIndex={-1}>
        <div className={s.content}>{children}</div>
      </main>

      <nav className={s.bottomNav} aria-label="Screens" ref={bottom}>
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
        <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog" aria-label={unread > 0 ? `More, ${unread} unread ${unread === 1 ? 'alert' : 'alerts'}` : undefined}>
          <span className={s.moreIcon}>
            <Ellipsis size={20} aria-hidden />
            {unread > 0 && <span className={s.dot} aria-hidden />}
          </span>
          More
        </button>
      </nav>

      <DetailPanel open={moreOpen} onClose={() => setMoreOpen(false)} kicker="Tesserae" title="All screens">
        <ul className={s.moreList}>
          {SCREENS.map((x) => (
            <li key={x.path}>
              <NavItem screen={x} current={isCurrent(x.path)} onNavigate={() => setMoreOpen(false)} unread={unread} />
            </li>
          ))}
        </ul>
        <p className={s.groupLabel}>Time zone</p>
        <ZoneToggle />
      </DetailPanel>
    </div>
  );
}
