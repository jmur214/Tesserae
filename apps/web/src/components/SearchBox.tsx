import { recognise } from '@tesserae/core';
import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSearch } from '../api';
import { navigate, setParam } from '../router';
import { displayId } from './Indicator';
import s from './SearchBox.module.css';

/**
 * One box for everything, reachable with "/". It recognises what was typed
 * (a CVE, an address, a hash, a satellite number…), then searches what the
 * sources have already said. It never contacts the thing itself.
 */
const NARROW = '(max-width: 720px)';
const subscribeNarrow = (fn: () => void) => {
  const m = matchMedia(NARROW);
  m.addEventListener('change', fn);
  return () => m.removeEventListener('change', fn);
};

interface Option {
  key: string;
  kind: 'result' | 'recognised';
  id: string;
  primary: string;
  secondary: string;
}

function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function SearchBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const narrow = useSyncExternalStore(subscribeNarrow, () => matchMedia(NARROW).matches);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const query = useDebounced(q.trim(), 180);
  const server = useSearch(query);
  const candidates = useMemo(() => (q.trim() ? recognise(q).slice(0, 5) : []), [q]);
  const current = server.data && server.data.query === query ? server.data : null;

  const options: Option[] = useMemo(() => {
    const results: Option[] = (current?.results ?? []).slice(0, 8).map((r) => ({
      key: `r:${r.id}`,
      kind: 'result',
      id: r.id,
      primary: r.label,
      secondary: `${r.kindLabel} · ${r.id.slice(r.id.indexOf(':') + 1)} · ${r.sources} ${r.sources === 1 ? 'source' : 'sources'}`,
    }));
    const found = new Set(results.map((r) => r.id));
    const kinds: Option[] = candidates
      .filter((c) => !found.has(c.id))
      .map((c) => ({ key: `k:${c.id}`, kind: 'recognised', id: c.id, primary: displayId(c.id), secondary: `${c.label}${c.confidence === 'likely' ? ' (likely, from its form)' : ''}` }));
    return [...results, ...kinds];
  }, [current, candidates]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const choose = (o?: Option) => {
    const text = q.trim();
    if (!text) return;
    setOpen(false);
    input.current?.blur();
    if (o?.kind === 'result') {
      setParam('open', o.id);
      return;
    }
    const params = new URLSearchParams({ q: text });
    if (o) params.set('id', o.id);
    navigate(`/investigate?${params}`);
  };

  const results = options.filter((o) => o.kind === 'result');
  const kinds = options.filter((o) => o.kind === 'recognised');
  const showMenu = open && q.trim().length > 0;
  const searching = query.length >= 2 && !current && server.isFetching;

  const renderOption = (o: Option) => {
    const i = options.indexOf(o);
    return (
      <li
        key={o.key}
        id={`${listId}-${i}`}
        role="option"
        aria-selected={i === active}
        className={s.option}
        onMouseDown={(e) => {
          e.preventDefault();
          choose(o);
        }}
        onMouseEnter={() => setActive(i)}
      >
        <span className={s.optionValue}>{o.primary}</span>
        <span className={s.optionKind}>{o.secondary}</span>
      </li>
    );
  };

  return (
    <div className={s.wrap} role="search">
      <label className={s.field}>
        <Search size={16} aria-hidden />
        <span className="visually-hidden">Search or investigate</span>
        <input
          ref={input}
          className={s.input}
          value={q}
          autoFocus={autoFocus}
          placeholder={narrow ? 'CVE, product, country, satellite…' : 'Search a CVE, product, country, satellite, IP or domain'}
          role="combobox"
          aria-expanded={showMenu}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showMenu && options[active] ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, options.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              // Without this the same Enter reaches the panel's close button once focus moves there, and shuts it.
              e.preventDefault();
              choose(options[active]);
            } else if (e.key === 'Escape') {
              setOpen(false);
              input.current?.blur();
            }
          }}
        />
        <kbd className={s.key} aria-hidden>
          /
        </kbd>
      </label>
      {showMenu && (
        <ul className={s.menu} id={listId} role="listbox" aria-label="Search results">
          {results.length > 0 && (
            <li className={s.hint} role="presentation">
              In the sources
            </li>
          )}
          {results.map(renderOption)}
          {kinds.length > 0 && (
            <li className={s.hint} role="presentation">
              Recognised as
            </li>
          )}
          {kinds.map(renderOption)}
          {current?.unknownId && (
            <li className={s.empty} role="presentation">
              No source has said anything about this yet. Nothing was looked up.
            </li>
          )}
          {!options.length && !current?.unknownId && (
            <li className={s.empty} role="presentation">
              {q.trim().length < 2 ? 'Keep typing…' : searching ? 'Searching the stored sources…' : current ? 'Nothing in the stored sources matches.' : 'Searching…'}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
