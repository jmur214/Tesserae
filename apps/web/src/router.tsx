/**
 * A deliberately small router: the app has a fixed set of screens and one
 * kind of deep link (an item open in the detail panel, as ?open=…).
 */
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener('popstate', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('popstate', fn);
  };
};
const notify = () => listeners.forEach((fn) => fn());

/** Go to a path. With quiet, the address changes but no screen is told: for a value nothing reads after it opens, such as the map's view. */
export function navigate(to: string, opts: { replace?: boolean; quiet?: boolean } = {}): void {
  if (to === location.pathname + location.search) return;
  if (opts.replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  if (!opts.quiet) notify();
}

export function useLocation(): { path: string; search: URLSearchParams } {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  const url = new URL(href, 'http://local');
  return { path: url.pathname, search: url.searchParams };
}

/** Set or clear one query parameter, keeping the path. */
export function setParam(name: string, value: string | null, opts: { replace?: boolean; quiet?: boolean } = {}): void {
  const params = new URLSearchParams(location.search);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const q = params.toString();
  navigate(location.pathname + (q ? `?${q}` : ''), opts);
}

/** Set or clear several query parameters at once, keeping the path: one entry in the history, or none with replace. */
export function setParams(changes: Record<string, string | null>, opts: { replace?: boolean } = {}): void {
  const params = new URLSearchParams(location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) params.delete(name);
    else params.set(name, value);
  }
  const q = params.toString();
  navigate(location.pathname + (q ? `?${q}` : ''), opts);
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handle} {...rest} />;
}
