#!/usr/bin/env node
/**
 * Derive the bundled disputed-areas layer from Natural Earth's 1:50m
 * breakaway and disputed areas, reproducibly:
 *
 *   node scripts/build-disputed.mjs <path to ne_50m_admin_0_breakaway_disputed_areas.geojson>
 *
 * The country basemap shows de facto control. This layer marks the areas
 * where control and claims differ, with Natural Earth's own note for each
 * ("Admin. by Russia; Claimed by Ukraine"), so the map can draw them as
 * disputed rather than settle them. Keeps geometry, the area's name, its
 * note and the administering country; rounds coordinates to 3 decimal places.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/build-disputed.mjs <ne_50m_admin_0_breakaway_disputed_areas.geojson>');
  process.exit(2);
}
const raw = readFileSync(input);
const src = JSON.parse(raw.toString('utf8'));
const round = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1000) / 1000, Math.round(c[1] * 1000) / 1000] : c.map(round));
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

const features = src.features
  .map((f) => ({
    type: 'Feature',
    properties: {
      id: f.properties.BRK_A3,
      name: text(f.properties.BRK_NAME) ?? text(f.properties.NAME),
      note: text(f.properties.NOTE_BRK),
      sovereign: text(f.properties.SOVEREIGNT),
    },
    geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) },
  }))
  .sort((a, b) => a.properties.name.localeCompare(b.properties.name));

const here = dirname(fileURLToPath(import.meta.url));
const body = JSON.stringify({ type: 'FeatureCollection', features });
writeFileSync(join(here, '../assets/basemap/disputed-50m.geojson'), body + '\n');

const noNote = features.filter((f) => !f.properties.note).map((f) => f.properties.name);
writeFileSync(
  join(here, '../assets/basemap/disputed-50m.source.json'),
  JSON.stringify(
    {
      name: 'Natural Earth 1:50m Cultural Vectors, Admin 0 – Breakaway and disputed areas',
      url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_breakaway_disputed_areas.geojson',
      homepage: 'https://www.naturalearthdata.com/',
      version: '5.2.0-pre (VERSION file in the repository at retrieval)',
      retrieved: process.env.RETRIEVED ?? new Date().toISOString(),
      originalSha256: createHash('sha256').update(raw).digest('hex'),
      originalBytes: raw.byteLength,
      licence: 'Public domain (Natural Earth terms of use)',
      licenceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/',
      derivation:
        'Properties reduced to BRK_A3 (id), BRK_NAME (name), NOTE_BRK (note) and SOVEREIGNT (sovereign); coordinates rounded to 3 decimal places; features sorted by name. ' +
        'Built by scripts/build-disputed.mjs.',
      notes: [
        'The note is Natural Earth’s own wording and is shown as written. Natural Earth records these areas; it does not rule on them, and neither does Tesserae.',
        `Areas with no note: ${noNote.join(', ') || 'none'}.`,
      ],
      features: features.length,
      sha256: createHash('sha256').update(body + '\n').digest('hex'),
    },
    null,
    2,
  ) + '\n',
);
console.log(`${features.length} features, ${(Buffer.byteLength(body) / 1024).toFixed(0)} KB; no note: ${noNote.join(', ') || 'none'}`);
