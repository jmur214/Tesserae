/**
 * What you follow, on the map (map audit, item 18): your places as quiet
 * rings, your places and countries first in "Go to place", and a raised
 * item that concerns one of them saying so. All of it is drawn in this
 * browser from the profile your own server keeps. None of it shapes a
 * request to a source, and none of it is written into the address.
 */
import type { ApiProfileInterest } from '@tesserae/core';
import { fold, type PlaceHit } from './names';

/** Kilometres in a degree of latitude. */
const KM_PER_DEG = 111.2;

/** Your followed places and countries, as "Go to place" offers them: a place framed with a little room round its circle. */
export function yourPlaceHits(interests: ApiProfileInterest[], countryBounds: (iso2: string | null, name: string) => [number, number, number, number] | null): PlaceHit[] {
  const out: PlaceHit[] = [];
  for (const i of interests) {
    if (i.kind === 'place' && i.lat !== null && i.lon !== null && i.radiusKm) {
      const dLat = (i.radiusKm * 1.3) / KM_PER_DEG;
      const dLon = Math.min(180, dLat / Math.max(0.05, Math.cos((i.lat * Math.PI) / 180)));
      out.push({ name: i.label, kind: `Your place, ${i.radiusKm} km round`, bounds: [i.lon - dLon, Math.max(-90, i.lat - dLat), i.lon + dLon, Math.min(90, i.lat + dLat)], point: null, yours: true });
    } else if (i.kind === 'country' && i.iso2) {
      const b = countryBounds(i.iso2, i.label);
      if (b) out.push({ name: i.label, kind: 'Your country', bounds: b, point: null, yours: true });
    }
  }
  return out;
}

/** Yours whose name starts with what is typed, or has a word that does; all of them when nothing is typed. */
export function yoursFound(q: string, hits: PlaceHit[]): PlaceHit[] {
  const f = fold(q);
  if (!f) return hits;
  return hits.filter((h) => {
    const n = fold(h.name);
    return n.startsWith(f) || n.split(' ').some((w) => w.startsWith(f));
  });
}

/** For each of the brief's subjects, what you follow that it concerns, in words: "Yours: near North Sea watch". */
export function yoursBySubject(interests: ApiProfileInterest[]): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const i of interests) {
    const words = i.kind === 'place' ? `near ${i.label}` : i.kind === 'country' ? `in ${i.label}` : i.label;
    for (const b of i.brief) by.set(b.subjectId, [...(by.get(b.subjectId) ?? []), words]);
  }
  return new Map([...by].map(([k, v]) => [k, `Yours: ${v.join(', ')}`]));
}

/** Your places, for the map's rings. */
export interface YourPlace {
  id: string;
  label: string;
  lat: number;
  lon: number;
  radiusKm: number;
}

export const yourPlaces = (interests: ApiProfileInterest[]): YourPlace[] =>
  interests.flatMap((i) => (i.kind === 'place' && i.lat !== null && i.lon !== null && i.radiusKm ? [{ id: i.id, label: i.label, lat: i.lat, lon: i.lon, radiusKm: i.radiusKm }] : []));
