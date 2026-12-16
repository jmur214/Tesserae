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
  const fc = JSON.parse(readFileSync(BASEMAP, 'utf8')) as { features: { properties: { iso2: string; iso3: string; name: string } }[] };
  cached = fc.features
    .map((f) => f.properties)
    .filter((p) => /^[A-Z]{2}$/.test(p.iso2))
    .map((p) => ({ iso2: p.iso2, iso3: p.iso3, name: p.name }));
  return cached;
}

/* ------------------------------------------------------------------ */
/* Which country's land holds a point                                  */
/* ------------------------------------------------------------------ */

type Ring = [number, number][];
interface Shape {
  name: string;
  /** minLon, minLat, maxLon, maxLat */
  box: [number, number, number, number];
  polygons: Ring[][];
}

let shapes: Shape[] | null = null;

function loadShapes(): Shape[] {
  if (shapes) return shapes;
  const fc = JSON.parse(readFileSync(BASEMAP, 'utf8')) as {
    features: { properties: { name: string }; geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } | null }[];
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
    return [{ name: f.properties.name, box, polygons }];
  });
  return shapes;
}

/** Even-odd ray casting in longitude and latitude: Natural Earth cuts its shapes at the antimeridian, so a flat test holds. */
function inRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The basemap's name for the country whose land holds a point, or null over water. At the basemap's 1:50m detail: near a coast it can be either. */
export function countryAt(lat: number, lon: number): string | null {
  for (const s of loadShapes()) {
    if (lon < s.box[0] || lon > s.box[2] || lat < s.box[1] || lat > s.box[3]) continue;
    for (const [outer, ...holes] of s.polygons) {
      if (outer && inRing(outer, lon, lat) && !holes.some((h) => inRing(h, lon, lat))) return s.name;
    }
  }
  return null;
}
