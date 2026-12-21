#!/usr/bin/env node
/**
 * Derive the map's place names from Natural Earth, reproducibly:
 *
 *   node scripts/build-names.mjs <folder holding the three files below>
 *
 *   ne_50m_admin_0_countries.geojson      where each country's name goes
 *   ne_10m_geography_marine_polys.geojson oceans, seas, gulfs, bays and straits
 *   ne_10m_populated_places_simple.geojson towns and cities
 *
 * Writes, in assets/basemap:
 *   names.json      country and sea names with where each goes and from what zoom (the world map)
 *   seas-10m.geojson the marine areas' outlines, to say which sea holds a point (the server)
 *   towns-10m.json   towns, by importance (the map once zoomed in, "Go to place", "near …")
 *   names.source.json where they came from
 *
 * Natural Earth is public domain. Its marine areas are drawn to carry a
 * label, not as legal or exact boundaries, and they do not cover every sea.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/build-names.mjs <folder with the Natural Earth geojson files>');
  process.exit(2);
}
const FILES = {
  countries: 'ne_50m_admin_0_countries.geojson',
  seas: 'ne_10m_geography_marine_polys.geojson',
  towns: 'ne_10m_populated_places_simple.geojson',
};
const raw = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(join(dir, f))]));
const src = Object.fromEntries(Object.entries(raw).map(([k, b]) => [k, JSON.parse(b.toString('utf8'))]));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const code = (v) => (typeof v === 'string' && /^[A-Z]{2}$/.test(v) ? v : null);

/* Countries: Natural Earth's own label point, and the zoom from which a map should show the name. */
const countries = src.countries.features
  .map((f) => {
    const p = f.properties;
    return [p.NAME, code(p.ISO_A2_EH), r2(p.LABEL_X), r2(p.LABEL_Y), p.MIN_LABEL, p.LABELRANK];
  })
  .sort((a, b) => a[4] - b[4] || a[5] - b[5] || a[0].localeCompare(b[0]));

/* Marine areas: English names, with the oceans keeping north and south. */
const KEEP = new Set(['ocean', 'sea', 'gulf', 'bay', 'strait', 'sound', 'channel', 'lagoon', 'fjord', 'inlet']);
const title = (t) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t);
const seaName = (p) => (p.featurecla === 'ocean' ? title(p.name) : (p.name_en ?? p.name)).replace('Prince ALbert', 'Prince Albert');
const polysOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const roundRing = (ring) => {
  const out = [];
  for (const [x, y] of ring) {
    const c = [r2(x), r2(y)];
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1]) out.push(c);
  }
  return out;
};
const ringArea = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(a) / 2;
};
const inRing = (ring, x, y) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** Distance from a point to a ring's nearest edge, in degrees with longitude shrunk by latitude. */
const edgeDistance = (rings, x, y) => {
  const c = Math.cos((y * Math.PI) / 180);
  let best = Infinity;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = ring[j][0] * c, ay = ring[j][1], bx = ring[i][0] * c, by = ring[i][1];
      const px = x * c, py = y;
      const dx = bx - ax, dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
  return best;
};
/** Where a name goes: the point of the largest piece furthest from its edges, found on a grid refined three times. */
function labelPoint(poly) {
  const [outer, ...holes] = poly;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of outer) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  let best = null;
  let span = [e - w, n - s];
  let centre = [(w + e) / 2, (s + n) / 2];
  for (let round = 0; round < 4; round++) {
    const G = 24;
    for (let i = 0; i <= G; i++)
      for (let j = 0; j <= G; j++) {
        const x = centre[0] - span[0] / 2 + (span[0] * i) / G;
        const y = centre[1] - span[1] / 2 + (span[1] * j) / G;
        if (!inRing(outer, x, y) || holes.some((h) => inRing(h, x, y))) continue;
        const d = edgeDistance(poly, x, y);
        if (!best || d > best.d) best = { x, y, d };
      }
    if (!best) break;
    centre = [best.x, best.y];
    span = [span[0] / 4, span[1] / 4];
  }
  return best ? [r2(best.x), r2(best.y)] : [r2((w + e) / 2), r2((s + n) / 2)];
}

const seaFeatures = [];
const seaLabels = [];
for (const f of src.seas.features) {
  const p = f.properties;
  if (!p.name || !KEEP.has(p.featurecla)) continue;
  const name = seaName(p);
  const polys = polysOf(f.geometry)
    .map((poly) => poly.map(roundRing).filter((r) => r.length >= 4))
    .filter((poly) => poly.length && ringArea(poly[0]) > 0);
  if (!polys.length) continue;
  const boxOf = (ps) => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of ps) for (const [x, y] of poly[0]) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    return [w, s, e, n];
  };
  let [w, s, e, n] = boxOf(polys);
  // An area cut by the date line: the map is centred on 0°, so its box is the side holding more of it, not a band round the world.
  if (e - w > 180) {
    const mid = (poly) => poly[0].reduce((t, [x]) => t + x, 0) / poly[0].length;
    const east = polys.filter((poly) => mid(poly) > 0);
    const west = polys.filter((poly) => mid(poly) <= 0);
    const area = (ps) => ps.reduce((t, poly) => t + ringArea(poly[0]), 0);
    if (east.length && west.length) [w, s, e, n] = boxOf(area(east) >= area(west) ? east : west);
  }
  const largest = polys.reduce((a, b) => (ringArea(b[0]) > ringArea(a[0]) ? b : a));
  const [lx, ly] = labelPoint(largest);
  seaLabels.push([name, p.featurecla, lx, ly, p.min_label, p.scalerank, r2(w), r2(s), r2(e), r2(n)]);
  seaFeatures.push({
    type: 'Feature',
    properties: { name, kind: p.featurecla, rank: p.scalerank },
    geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys },
  });
}
seaLabels.sort((a, b) => a[5] - b[5] || a[4] - b[4] || a[0].localeCompare(b[0]));
seaFeatures.sort((a, b) => a.properties.rank - b.properties.rank || a.properties.name.localeCompare(b.properties.name));

/* Towns: name, position to about 100 m, importance (0 is most), the zoom from which to show it, its country, and other spellings to find it by. */
const towns = src.towns.features
  .map((f) => {
    const p = f.properties;
    const alt = [...new Set([p.nameascii, p.namealt, p.namepar, p.ls_name].filter((x) => typeof x === 'string' && x.trim() && x !== p.name))].join('|');
    return [p.name, r3(p.latitude), r3(p.longitude), p.scalerank, p.min_zoom, p.adm0name, alt || null];
  })
  .sort((a, b) => a[3] - b[3] || a[0].localeCompare(b[0]) || a[1] - b[1]);

const here = dirname(fileURLToPath(import.meta.url));
const out = (f) => join(here, '../assets/basemap', f);
const bodies = {
  'names.json': JSON.stringify({
    note: 'Natural Earth names (public domain). countries: [name, iso2, lon, lat, minZoom, rank]. seas: [name, kind, lon, lat, minZoom, rank, west, south, east, north].',
    countries,
    seas: seaLabels,
  }),
  'seas-10m.geojson': JSON.stringify({ type: 'FeatureCollection', features: seaFeatures }),
  'towns-10m.json': JSON.stringify({ note: 'Natural Earth populated places (public domain): [name, lat, lon, rank, minZoom, country, other spellings].', towns }),
};
for (const [f, body] of Object.entries(bodies)) writeFileSync(out(f), body + '\n');

writeFileSync(
  out('names.source.json'),
  JSON.stringify(
    {
      name: 'Natural Earth place names: countries (1:50m), marine areas (1:10m) and populated places (1:10m)',
      homepage: 'https://www.naturalearthdata.com/',
      version: '5.2.0-pre (VERSION file in the repository at retrieval)',
      retrieved: process.env.RETRIEVED ?? null,
      licence: 'Public domain (Natural Earth terms of use)',
      licenceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      originals: Object.fromEntries(
        Object.entries(FILES).map(([k, f]) => [k, { url: `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${f}`, sha256: sha(raw[k]), bytes: raw[k].length }]),
      ),
      derivation: [
        'names.json: each country’s NAME with Natural Earth’s LABEL_X, LABEL_Y, MIN_LABEL and LABELRANK; each marine area’s English name (name_en; for the oceans the name, so North and South stay), kind, a label point (the point of its largest piece furthest from its edges, found on a grid), min_label, scalerank and bounding box (for an area cut by the date line, the box of the side holding more of it).',
        'seas-10m.geojson: the marine areas’ outlines, coordinates rounded to 2 decimal places (about 1 km); rivers, reefs and unnamed areas left out.',
        'towns-10m.json: each populated place’s name, position to 3 decimal places, scalerank, min_zoom, country (adm0name) and other spellings (nameascii, namealt, namepar, ls_name).',
        'Built by scripts/build-names.mjs.',
      ],
      notes: [
        'Marine areas are drawn to carry a label: their edges are approximate and they do not cover all water. Over water outside them the map says “at sea”.',
        'Names are Natural Earth’s, in English where it gives one, and are not an endorsement of any claim.',
      ],
      counts: { countries: countries.length, seas: seaFeatures.length, towns: towns.length },
      sha256: Object.fromEntries(Object.entries(bodies).map(([f, b]) => [f, sha(b + '\n')])),
    },
    null,
    2,
  ) + '\n',
);
console.log(`countries ${countries.length}, seas ${seaFeatures.length}, towns ${towns.length}`);
for (const [f, b] of Object.entries(bodies)) console.log(f, b.length);
