/**
 * "Go to place": a country, sea or town by name, from the bundled Natural
 * Earth names, or a position in degrees. The map frames it; nothing is
 * asked of any outside service.
 */
import type { ApiMapNames, ApiMapTowns } from '@tesserae/core';
import { geoArea, geoBounds } from 'd3-geo';
import type { GeoPermissibleObjects } from 'd3-geo';
import { useId, useMemo, useState } from 'react';
import { findPlaces, type PlaceHit } from './names';
import { yoursFound } from './yours';
import type { BasemapGeo } from './WorldMap';
import s from './Map.module.css';

/** A country's box: its largest piece, so one reaching across the date line is not the whole world. */
export function boundsOfCountry(basemap: BasemapGeo | null, iso2: string | null, name: string): [number, number, number, number] | null {
  const f = basemap?.features.find((x) => (iso2 ? x.properties.iso2 === iso2 : x.properties.name === name));
  const g = f?.geometry as { type: string; coordinates: unknown } | null | undefined;
  if (!g) return null;
  const piece =
    g.type === 'MultiPolygon'
      ? (g.coordinates as unknown[]).map((c) => ({ type: 'Polygon', coordinates: c }) as GeoPermissibleObjects).reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a))
      : (g as GeoPermissibleObjects);
  const [[w, south], [e, n]] = geoBounds(piece);
  return w <= e ? [w, south, e, n] : null;
}

export function GoToPlace({
  names,
  towns,
  basemap,
  onGo,
  onWantTowns,
  current,
  onClear,
  yours = [],
}: {
  names: ApiMapNames | null;
  towns: ApiMapTowns | null;
  basemap: BasemapGeo | null;
  onGo: (hit: PlaceHit) => void;
  /** Towns are fetched only once someone starts typing. */
  onWantTowns: () => void;
  /** The place last gone to, to say what is shown. */
  current: string | null;
  onClear: () => void;
  /** Your followed places and countries: listed first, and all of them before anything is typed. */
  yours?: PlaceHit[];
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const listId = useId();
  const typed = q.trim().length >= 2;
  const hits = useMemo(
    () => (typed ? [...yoursFound(q, yours).slice(0, 3), ...findPlaces(q, names, towns, (iso2, name) => boundsOfCountry(basemap, iso2, name))] : q.trim() ? [] : yours),
    [typed, q, yours, names, towns, basemap],
  );
  const go = (h: PlaceHit) => {
    onGo(h);
    setQ('');
    setOpen(false);
  };
  return (
    <div
      className={s.goTo}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <form
        role="search"
        aria-label="Go to place"
        onSubmit={(e) => {
          e.preventDefault();
          if (hits[0]) go(hits[0]);
        }}
      >
        <input
          type="search"
          value={q}
          placeholder="Go to place or position"
          aria-label="Go to place: a country, sea or town, or a position such as 25.12, 56.33"
          aria-controls={listId}
          autoComplete="off"
          onFocus={() => {
            onWantTowns();
            if (yours.length) setOpen(true);
          }}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false);
          }}
        />
      </form>
      {open && (typed || (!q.trim() && yours.length > 0)) && (
        <ul id={listId} className={s.goToList} aria-label={typed ? 'Places found' : 'Your places and countries'}>
          {hits.length ? (
            hits.map((h) => (
              <li key={`${h.kind}:${h.name}:${h.bounds.join(',')}`}>
                {/* Pressed without taking the focus from the box, so the list stays open until the click. */}
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
                  {h.name} <span>{h.kind}</span>
                </button>
              </li>
            ))
          ) : (
            <li className={s.muted}>No country, sea or town of that name{towns ? '' : ' yet (towns still loading)'}. A position works too: 25.12, 56.33.</li>
          )}
        </ul>
      )}
      <span role="status" className={s.faint}>
        {current && (
          <>
            Showing {current}.{' '}
            <button type="button" className="linklike" onClick={onClear}>
              Whole world
            </button>
          </>
        )}
      </span>
    </div>
  );
}
