/**
 * Where your receiver is. Kept in this browser's storage and used only for
 * computation on this machine: it is never sent to the Tesserae server or
 * anywhere else. There is no default: until you set one, no passes are shown
 * except for a clearly labelled example.
 */
import { useSyncExternalStore } from 'react';

export interface Place {
  latDeg: number;
  lonDeg: number;
  heightM: number;
  /** How it was set, shown beside it. */
  how: 'typed' | 'device' | 'example';
  label: string | null;
}

const KEY = 'tesserae.receiver';

/** The example offered when none is set: the Royal Observatory, Greenwich. Always labelled as an example. */
export const EXAMPLE: Place = { latDeg: 51.4769, lonDeg: -0.0005, heightM: 46, how: 'example', label: 'Example: Royal Observatory, Greenwich' };

const listeners = new Set<() => void>();
let cache: { raw: string | null; place: Place | null } = { raw: null, place: null };

function read(): Place | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === cache.raw) return cache.place;
  let place: Place | null = null;
  try {
    const p = raw ? (JSON.parse(raw) as Partial<Place>) : null;
    if (p && validLat(p.latDeg) && validLon(p.lonDeg)) {
      place = { latDeg: p.latDeg!, lonDeg: p.lonDeg!, heightM: Number.isFinite(p.heightM) ? p.heightM! : 0, how: p.how ?? 'typed', label: p.label ?? null };
    }
  } catch {
    place = null;
  }
  cache = { raw, place };
  return place;
}

export const validLat = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
export const validLon = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;

export function savePlace(p: Place | null): void {
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p));
    else localStorage.removeItem(KEY);
  } catch {
    /* Private browsing: the place lasts for this page only. */
  }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => e.key === KEY && fn();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
};

export const usePlace = (): Place | null => useSyncExternalStore(subscribe, read, () => null);

/** Three decimals of a degree is about 100 m: far finer than pass prediction needs. */
export const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function placeText(p: Place): string {
  const lat = `${Math.abs(p.latDeg).toFixed(3)}°${p.latDeg >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(p.lonDeg).toFixed(3)}°${p.lonDeg >= 0 ? 'E' : 'W'}`;
  return `${lat} ${lon}`;
}
