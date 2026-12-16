import type { ApiGeoOverview } from '@tesserae/core';
import { Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { navigate } from '../../router';
import s from './Geo.module.css';

export const countryHref = (iso2: string) => `/geo?country=${iso2}`;

/** Find any country on the basemap by name or ISO code. */
export function CountryFinder({ index }: { index: ApiGeoOverview['index'] }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [miss, setMiss] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = q.trim().toLowerCase();
    const hit = index.find((c) => c.name.toLowerCase() === t || c.iso2.toLowerCase() === t) ?? index.find((c) => c.name.toLowerCase().startsWith(t));
    setMiss(!hit);
    if (hit) navigate(countryHref(hit.iso2));
  };
  return (
    <form className={s.finder} onSubmit={submit} role="search">
      <label htmlFor={id} className={s.finderLabel}>
        Open a country
      </label>
      <div className={s.finderRow}>
        <Search size={16} aria-hidden className={s.finderIcon} />
        <input
          id={id}
          list={`${id}-list`}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setMiss(false);
          }}
          placeholder="Name or ISO code"
          autoComplete="off"
          className={s.finderInput}
        />
        <button type="submit" className={s.finderBtn}>
          Open
        </button>
      </div>
      <datalist id={`${id}-list`}>
        {index.map((c) => (
          <option key={c.iso2} value={c.name} />
        ))}
      </datalist>
      {miss && (
        <p className={s.finderMiss} role="status">
          No country on the basemap matches “{q.trim()}”.
        </p>
      )}
    </form>
  );
}
