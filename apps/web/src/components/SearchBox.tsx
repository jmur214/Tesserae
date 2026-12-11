import { recognise } from '@tesserae/core';
import { Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { navigate } from '../router';
import s from './SearchBox.module.css';

/**
 * One box for everything, reachable with "/". It recognises what was typed
 * (a CVE, an address, a hash, a satellite number…) before anything is
 * looked up, and never contacts the thing itself.
 */
const NARROW = '(max-width: 720px)';
const subscribeNarrow = (fn: () => void) => {
  const m = matchMedia(NARROW);
  m.addEventListener('change', fn);
  return () => m.removeEventListener('change', fn);
};

export function SearchBox({ autoFocus = false }: { autoFocus?: boolean }) {
  const narrow = useSyncExternalStore(subscribeNarrow, () => matchMedia(NARROW).matches);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const candidates = useMemo(() => (q.trim() ? recognise(q).slice(0, 5) : []), [q]);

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

  const go = (id?: string) => {
    const query = q.trim();
    if (!query) return;
    const params = new URLSearchParams({ q: query });
    if (id) params.set('id', id);
    setOpen(false);
    input.current?.blur();
    navigate(`/investigate?${params}`);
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
          placeholder={narrow ? 'CVE, IP, domain, satellite…' : 'Search a CVE, IP, domain, hash, satellite or country'}
          role="combobox"
          aria-expanded={open && candidates.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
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
              setActive((a) => Math.min(a + 1, candidates.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              go(candidates[active]?.id);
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
      {open && candidates.length > 0 && (
        <ul className={s.menu} id={listId} role="listbox">
          <li className={s.hint} role="presentation">
            Recognised as
          </li>
          {candidates.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              className={s.option}
              onMouseDown={(e) => {
                e.preventDefault();
                go(c.id);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className={s.optionKind}>
                {c.label}
                {c.confidence === 'likely' ? ' (likely)' : ''}
              </span>
              <span className={s.optionValue}>{c.id}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
