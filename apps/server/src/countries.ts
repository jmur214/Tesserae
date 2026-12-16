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
