#!/usr/bin/env node
/**
 * Derive the bundled country basemap from Natural Earth's 1:50m admin-0
 * countries, reproducibly:
 *
 *   node scripts/build-basemap.mjs <path to ne_50m_admin_0_countries.geojson>
 *
 * Keeps geometry, ISO codes and the English name; rounds coordinates to 3
 * decimal places (about 110 m, finer than the 1:50m source). Writes the
 * asset and a record of where it came from.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/build-basemap.mjs <ne_50m_admin_0_countries.geojson>');
  process.exit(2);
}
const raw = readFileSync(input);
const src = JSON.parse(raw.toString('utf8'));
const round = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1000) / 1000, Math.round(c[1] * 1000) / 1000] : c.map(round));
// Natural Earth sets ISO_A2 to -99 for France and Norway, among others; the _EH fields carry the codes.
const code = (v) => (typeof v === 'string' && /^[A-Z]{2,3}$/.test(v) ? v : null);

const features = src.features
  .map((f) => ({
    type: 'Feature',
    properties: {
      iso2: code(f.properties.ISO_A2_EH),
      iso3: code(f.properties.ISO_A3_EH),
      adm0: f.properties.ADM0_A3,
      name: f.properties.NAME,
    },
    geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) },
  }))
  .sort((a, b) => a.properties.adm0.localeCompare(b.properties.adm0));

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../assets/basemap/countries-50m.geojson');
const body = JSON.stringify({ type: 'FeatureCollection', features });
writeFileSync(out, body + '\n');

const noCode = features.filter((f) => !f.properties.iso2).map((f) => f.properties.name);
writeFileSync(
  join(here, '../assets/basemap/countries-50m.source.json'),
  JSON.stringify(
    {
      name: 'Natural Earth 1:50m Cultural Vectors, Admin 0 – Countries',
      url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
      homepage: 'https://www.naturalearthdata.com/',
      version: '5.2.0-pre (VERSION file in the repository at retrieval)',
      retrieved: process.env.RETRIEVED ?? new Date().toISOString(),
      originalSha256: createHash('sha256').update(raw).digest('hex'),
      originalBytes: raw.byteLength,
      licence: 'Public domain (Natural Earth terms of use)',
      licenceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      derivation:
        'Properties reduced to ISO_A2_EH, ISO_A3_EH, ADM0_A3 and NAME; coordinates rounded to 3 decimal places; features sorted by ADM0_A3. ' +
        'Built by scripts/build-basemap.mjs.',
      notes: [
        'Natural Earth shows de facto boundaries; they are not an endorsement of any claim.',
        `Features with no ISO code, so no country ID: ${noCode.join(', ')}.`,
        'Kosovo carries XK, a user-assigned code, as Natural Earth gives it.',
      ],
      features: features.length,
      sha256: createHash('sha256').update(body + '\n').digest('hex'),
    },
    null,
    2,
  ) + '\n',
);
console.log(`${features.length} features, ${(Buffer.byteLength(body) / 1024).toFixed(0)} KB; no ISO code: ${noCode.join(', ')}`);
