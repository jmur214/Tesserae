/** Display preferences, kept in this browser only. */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type TimeZoneMode = 'utc' | 'local';
export type Theme = 'light' | 'dark';

interface Prefs {
  zone: TimeZoneMode;
  setZone(z: TimeZoneMode): void;
  theme: Theme;
  setTheme(t: Theme): void;
}

const PrefsContext = createContext<Prefs | null>(null);

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [zone, setZoneState] = useState<TimeZoneMode>(() => stored('tesserae.zone', ['utc', 'local'] as const, 'utc'));
  const [theme, setThemeState] = useState<Theme>(() =>
    stored('tesserae.theme', ['light', 'dark'] as const, matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const value = useMemo<Prefs>(
    () => ({
      zone,
      theme,
      setZone(z) {
        setZoneState(z);
        localStorage.setItem('tesserae.zone', z);
      },
      setTheme(t) {
        setThemeState(t);
        localStorage.setItem('tesserae.theme', t);
      },
    }),
    [zone, theme],
  );
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Prefs {
  const p = useContext(PrefsContext);
  if (!p) throw new Error('usePrefs outside PrefsProvider');
  return p;
}
