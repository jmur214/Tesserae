/**
 * Where a position is, in words, from the bundled Natural Earth names
 * (assets/basemap/names.source.json): the most important town within 50 km,
 * and the country whose land holds the point or the sea around it. Stored
 * data only: nothing here makes a request out.
 */
import type { ApiPlaceWords } from '@tesserae/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '@tesserae/sources';
import { countryAt, indexRing, inRing, type IndexedRing, type Ring } from './countries';

export const NAMES = join(REPO_ROOT, 'assets/basemap/names.json');
export const SEAS = join(REPO_ROOT, 'assets/basemap/seas-10m.geojson');
export const TOWNS = join(REPO_ROOT, 'assets/basemap/towns-10m.json');
/** When the names were retrieved (assets/basemap/names.source.json). */
export const NAMES_AS_OF = '2026-12-21T20:10:59Z';

/** A town counts as near within this distance. */
export const NEAR_KM = 50;

interface Sea {
  name: string;
  box: [number, number, number, number];
  /** Area in square degrees of each piece's outer ring: the smallest holding a point names it, so a gulf wins over its ocean. */
  pieces: { area: number; rings: IndexedRing[] }[];
}

let seas: Sea[] | null = null;

const ringArea = (r: Ring) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]![0] * r[i]![1] - r[i]![0] * r[j]![1];
  return Math.abs(a) / 2;
};

function loadSeas(): Sea[] {
  if (seas) return seas;
  const fc = JSON.parse(readFileSync(SEAS, 'utf8')) as {
    features: { properties: { name: string }; geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } }[];
  };
  seas = fc.features.map((f) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const box: Sea['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of polys)
      for (const [x, y] of p[0] ?? []) {
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    return { name: f.properties.name, box, pieces: polys.map((p) => ({ area: ringArea(p[0] ?? []), rings: p.map(indexRing) })) };
  });
  return seas;
}

/** The Natural Earth marine area holding a point, the smallest where they overlap; null on land or over water none of them covers. */
export function seaAt(lat: number, lon: number): string | null {
  let best: { name: string; area: number } | null = null;
  for (const s of loadSeas()) {
    if (lon < s.box[0] || lon > s.box[2] || lat < s.box[1] || lat > s.box[3]) continue;
    for (const { area, rings } of s.pieces) {
      const [outer, ...holes] = rings;
      if (outer && inRing(outer, lon, lat) && !holes.some((h) => inRing(h, lon, lat)) && (!best || area < best.area)) best = { name: s.name, area };
    }
  }
  return best?.name ?? null;
}

type Town = [name: string, lat: number, lon: number, rank: number, minZoom: number, country: string, alt: string | null];
let towns: { all: Town[]; grid: Map<string, Town[]> } | null = null;

function loadTowns() {
  if (towns) return towns;
  const all = (JSON.parse(readFileSync(TOWNS, 'utf8')) as { towns: Town[] }).towns;
  const grid = new Map<string, Town[]>();
  for (const t of all) {
    const k = `${Math.floor(t[1])}:${Math.floor(t[2])}`;
    const list = grid.get(k);
    if (list) list.push(t);
    else grid.set(k, [t]);
  }
  towns = { all, grid };
  return towns;
}

/** Great-circle distance in km. */
export function km(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The most important town within a distance (Natural Earth's scalerank, 0 the most), the nearer where two rank alike. */
export function townNear(lat: number, lon: number, within = NEAR_KM, maxRank = 10): { name: string; country: string; km: number } | null {
  const { grid } = loadTowns();
  // One degree of latitude is 111 km; longitude shrinks towards the poles.
  const dLat = Math.ceil(within / 111);
  const dLon = Math.min(180, Math.ceil(within / (111 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)))));
  let best: { t: Town; d: number } | null = null;
  for (let a = Math.floor(lat) - dLat; a <= Math.floor(lat) + dLat; a++)
    for (let b = Math.floor(lon) - dLon; b <= Math.floor(lon) + dLon; b++) {
      const bb = ((((b + 180) % 360) + 360) % 360) - 180;
      for (const t of grid.get(`${a}:${bb}`) ?? []) {
        if (t[3] > maxRank) continue;
        const d = km(lat, lon, t[1], t[2]);
        if (d <= within && (!best || t[3] < best.t[3] || (t[3] === best.t[3] && d < best.d))) best = { t, d };
      }
    }
  return best ? { name: best.t[0], country: best.t[5], km: Math.round(best.d) } : null;
}

/** "the United States of America", "the Netherlands", "the Solomon Is.": Natural Earth's short names that take "the" in a sentence. */
const THE = /^(United |Central African|Dem\. Rep|Dominican Rep|Netherlands|Philippines|Bahamas|Maldives|Comoros|Seychelles|Gambia|Vatican|Br\. |Fr\. S\.|S\. Geo)|Is\.$/;
export const inCountry = (name: string) => `in ${THE.test(name) ? 'the ' : ''}${name}`;

/** Where a position is, in words. Near a coast at 1:50m the land and the sea can be either. */
export function placeAt(lat: number, lon: number): ApiPlaceWords {
  const country = countryAt(lat, lon);
  const sea = country ? null : seaAt(lat, lon);
  const town = townNear(lat, lon);
  if (country) {
    return town
      ? { words: `near ${town.name}, ${country}`, short: `near ${town.name}`, area: country, areaKind: 'country', town }
      : { words: country, short: inCountry(country), area: country, areaKind: 'country', town: null };
  }
  if (town) return { words: `${sea ?? 'At sea'}, off ${town.name}`, short: `off ${town.name}`, area: sea, areaKind: sea ? 'sea' : null, town };
  return sea ? { words: sea, short: `in the ${sea}`, area: sea, areaKind: 'sea', town: null } : { words: 'At sea', short: 'at sea', area: null, areaKind: null, town: null };
}
