/**
 * What you follow, on the map: your places and countries for "Go to
 * place", and the words a raised item carries when it concerns one.
 */
import type { ApiProfileInterest } from '@tesserae/core';
import { describe, expect, it } from 'vitest';
import { yourPlaceHits, yourPlaces, yoursBySubject, yoursFound } from '../src/pages/map/yours';

const base = { lat: null, lon: null, radiusKm: null, iso2: null, norad: null, addedAt: '2026-12-20T10:00:00Z', brief: [] };
const place: ApiProfileInterest = { ...base, id: 'p1', kind: 'place', label: 'North Sea watch', lat: 56.1, lon: 6.4, radiusKm: 50, brief: [{ subjectId: 'finding:ship', headline: 'Ship stopped at sea', severity: 'high' }] };
const country: ApiProfileInterest = { ...base, id: 'c1', kind: 'country', label: 'Germany', iso2: 'DE', brief: [{ subjectId: 'finding:ship', headline: 'Ship stopped at sea', severity: 'high' }] };
const sat: ApiProfileInterest = { ...base, id: 's1', kind: 'satellite', label: 'ISS (ZARYA)', norad: 25544 };

describe('yours on the map', () => {
  it('frames a place with room round its circle, and a country by its box', () => {
    const hits = yourPlaceHits([place, country, sat], (iso2) => (iso2 === 'DE' ? [5.9, 47.3, 15, 55.1] : null));
    expect(hits.map((h) => [h.name, h.kind, h.yours])).toEqual([
      ['North Sea watch', 'Your place, 50 km round', true],
      ['Germany', 'Your country', true],
    ]);
    const [w, south, e, n] = hits[0]!.bounds;
    // 65 km either way: 0.58° of latitude, and more of longitude at 56° N.
    expect(n - 56.1).toBeCloseTo(0.585, 2);
    expect(56.1 - south).toBeCloseTo(0.585, 2);
    expect(e - 6.4).toBeCloseTo(1.046, 2);
    expect(6.4 - w).toBeCloseTo(1.046, 2);
  });

  it('finds yours by a word of the name, and lists them all for nothing typed', () => {
    const hits = yourPlaceHits([place, country], () => [5.9, 47.3, 15, 55.1]);
    expect(yoursFound('', hits)).toHaveLength(2);
    expect(yoursFound('sea', hits).map((h) => h.name)).toEqual(['North Sea watch']);
    expect(yoursFound('germ', hits).map((h) => h.name)).toEqual(['Germany']);
    expect(yoursFound('paris', hits)).toEqual([]);
  });

  it('says which of yours a raised item concerns, by its subject', () => {
    expect(yoursBySubject([place, country, sat]).get('finding:ship')).toBe('Yours: near North Sea watch, in Germany');
    expect(yoursBySubject([place]).get('finding:other')).toBeUndefined();
  });

  it('rings only places with a position and a radius', () => {
    expect(yourPlaces([place, country, sat, { ...place, id: 'p2', lat: null }])).toEqual([{ id: 'p1', label: 'North Sea watch', lat: 56.1, lon: 6.4, radiusKm: 50 }]);
  });
});
