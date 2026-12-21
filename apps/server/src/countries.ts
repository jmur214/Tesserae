/**
 * Countries from the bundled Natural Earth basemap: the one reference list
 * of country IDs (ISO 3166-1 alpha-2) and names. Boundaries are de facto.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '@tesserae/sources';

export interface Country {
  iso2: string;
  iso3: string;
  /** FIPS 10-4, as Natural Earth gives it, where only one country has the code. */
  fips: string | null;
  name: string;
}

/** When the basemap was retrieved (assets/basemap/countries-50m.source.json). */
export const COUNTRIES_AS_OF = '2026-12-11T19:16:06Z';

export const BASEMAP = join(REPO_ROOT, 'assets/basemap/countries-50m.geojson');
/** Breakaway and disputed areas, with Natural Earth's note for each (assets/basemap/disputed-50m.source.json). */
export const DISPUTED = join(REPO_ROOT, 'assets/basemap/disputed-50m.geojson');

let cached: Country[] | null = null;

export function countries(): Country[] {
  if (cached) return cached;
  const fc = JSON.parse(readFileSync(BASEMAP, 'utf8')) as { features: { properties: { iso2: string; iso3: string; fips: string | null; name: string } }[] };
  cached = fc.features
    .map((f) => f.properties)
    .filter((p) => /^[A-Z]{2}$/.test(p.iso2))
    .map((p) => ({ iso2: p.iso2, iso3: p.iso3, fips: p.fips, name: p.name }));
  return cached;
}

/* ------------------------------------------------------------------ */
/* Which country's land holds a point                                  */
/* ------------------------------------------------------------------ */

export type Ring = [number, number][];
/** A ring with its edges bucketed by latitude band, so a ray only meets the edges that can cross it. */
export interface IndexedRing {
  ring: Ring;
  bands: Map<number, number[]>;
}
interface Shape {
  name: string;
  iso2: string | null;
  /** minLon, minLat, maxLon, maxLat */
  box: [number, number, number, number];
  polygons: IndexedRing[][];
}

/** Degrees of latitude per band. */
const BAND = 0.5;

export function indexRing(ring: Ring): IndexedRing {
  const bands = new Map<number, number[]>();
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]![1];
    const b = ring[j]![1];
    for (let k = Math.floor(Math.min(a, b) / BAND); k <= Math.floor(Math.max(a, b) / BAND); k++) {
      const edges = bands.get(k);
      if (edges) edges.push(i);
      else bands.set(k, [i]);
    }
  }
  return { ring, bands };
}

let shapes: Shape[] | null = null;

function loadShapes(): Shape[] {
  if (shapes) return shapes;
  const fc = JSON.parse(readFileSync(BASEMAP, 'utf8')) as {
    features: { properties: { name: string; iso2: string | null }; geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } | null }[];
  };
  shapes = fc.features.flatMap((f): Shape[] => {
    if (!f.geometry) return [];
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const box: Shape['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of polygons)
      for (const [x, y] of poly[0] ?? []) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    return [{ name: f.properties.name, iso2: f.properties.iso2, box, polygons: polygons.map((p) => p.map(indexRing)) }];
  });
  return shapes;
}

/**
 * Even-odd ray casting in longitude and latitude: Natural Earth cuts its shapes at the antimeridian, so a flat test holds.
 * Only the edges in the point's latitude band are tested: any edge the ray crosses spans that latitude, so it is in the band.
 */
export function inRing({ ring, bands }: IndexedRing, lon: number, lat: number): boolean {
  let inside = false;
  for (const i of bands.get(Math.floor(lat / BAND)) ?? []) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[i === 0 ? ring.length - 1 : i - 1]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The basemap's name for the country whose land holds a point, or null over water. At the basemap's 1:50m detail: near a coast it can be either. */
export function countryAt(lat: number, lon: number): string | null {
  return shapeAt(lat, lon)?.name ?? null;
}

/** The ISO code of the country whose land holds a point: null over water, or where the basemap gives the land no code (N. Cyprus, Somaliland, Siachen). */
export function countryIsoAt(lat: number, lon: number): string | null {
  return shapeAt(lat, lon)?.iso2 ?? null;
}

function shapeAt(lat: number, lon: number): Shape | null {
  for (const s of loadShapes()) {
    if (lon < s.box[0] || lon > s.box[2] || lat < s.box[1] || lat > s.box[3]) continue;
    for (const [outer, ...holes] of s.polygons) {
      if (outer && inRing(outer, lon, lat) && !holes.some((h) => inRing(h, lon, lat))) return s;
    }
  }
  return null;
}

export interface DisputedArea {
  id: string;
  name: string;
  note: string | null;
}

let disputed: DisputedArea[] | null = null;

/** Natural Earth's breakaway and disputed areas, with its own note for each. */
export function disputedAreas(): DisputedArea[] {
  if (disputed) return disputed;
  const fc = JSON.parse(readFileSync(DISPUTED, 'utf8')) as { features: { properties: { id: string; name: string; note: string | null } }[] };
  disputed = fc.features.map((f) => ({ id: f.properties.id, name: f.properties.name, note: f.properties.note || null }));
  return disputed;
}
