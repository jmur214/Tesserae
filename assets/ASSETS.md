# Bundled assets

Everything the app shows is served from its own origin: no fonts, tiles,
scripts or images load from anywhere else. Each asset is listed here with
where it came from and the terms it is used under.

| Asset | Source | Licence | How it is bundled |
|---|---|---|---|
| Country boundaries, 1:50m | [Natural Earth](https://www.naturalearthdata.com/) admin-0 countries, version 5.2.0-pre | Public domain ([terms](https://www.naturalearthdata.com/about/terms-of-use/)) | `assets/basemap/countries-50m.geojson`, derived by `scripts/build-basemap.mjs`; provenance and hashes in `countries-50m.source.json` |
| Breakaway and disputed areas, 1:50m | [Natural Earth](https://www.naturalearthdata.com/) admin-0 breakaway and disputed areas, version 5.2.0-pre | Public domain ([terms](https://www.naturalearthdata.com/about/terms-of-use/)) | `assets/basemap/disputed-50m.geojson`, derived by `scripts/build-disputed.mjs`; 28 areas, each with Natural Earth's own note ("Admin. by Russia; Claimed by Ukraine"), drawn as disputed over the de facto countries. Provenance and hashes in `disputed-50m.source.json` |
| Place names: countries (1:50m), seas (1:10m), towns (1:10m) | [Natural Earth](https://www.naturalearthdata.com/) admin-0 countries, marine areas and populated places, version 5.2.0-pre | Public domain ([terms](https://www.naturalearthdata.com/about/terms-of-use/)) | `assets/basemap/names.json` (242 country and 288 sea and ocean labels, each with Natural Earth's own label point and the zoom it first shows at), `seas-10m.geojson` (the 288 sea and ocean outlines, to 0.01°, used only to say which sea a place is in) and `towns-10m.json` (7,342 towns with Natural Earth's own rank and zoom, fetched by the map only when zoomed in). Derived by `scripts/build-names.mjs`; provenance, hashes and how each was derived in `names.source.json` |
| Source Sans 3, Source Serif 4, Source Code Pro | Adobe, via the `@fontsource` packages | SIL Open Font License 1.1 | npm dependencies of `apps/web`, emitted as files by the build |
| Pictures on the map | [Material Symbols](https://fonts.google.com/icons) by Google, from the npm package `@material-symbols/svg-600` 0.51.0, read 2026-12-22 | Apache License 2.0 (the same text as this repository's `LICENSE`) | `apps/web/src/pages/map/symbol-paths.ts`: the path of each picture, outlined and filled, copied unchanged, with its name there in a comment. The drought sign, the radiation sign and the ship's hull in the same file are Tesserae's own |
| Interface icons | [Lucide](https://lucide.dev/) via `lucide-react` | ISC | npm dependency, compiled into the bundle |
| Globe | The Natural Earth countries above | Public domain | No imagery is bundled. The Orbit screen paints the same `countries-50m.geojson` into a texture in the browser, with a 30° graticule, and shades night from the Sun's position at the clock time. NASA Blue Marble was planned, but its host is not reachable from the build environment; it remains an option. |
| Space weather effects | [NOAA Space Weather Scales](https://www.swpc.noaa.gov/noaa-scales-explanation), read 2026-12-11 | US government work (public domain) | Quoted word for word in `packages/sources/src/catalog/noaa-scale-effects.ts`. The page was read through a web-fetch service because www.swpc.noaa.gov is not reachable from the build environment; where NOAA's alert messages repeat a line, the words match. |
| Owner codes | [CelesTrak SATCAT sources](https://celestrak.org/satcat/sources.php), read 2026-12-11 and again 2026-12-16 | CelesTrak's terms | `packages/sources/src/catalog/satcat-codes.ts`, the code-to-name table only, with the countries behind each code. Four codes in the catalogue (JOR, KWT, SVK, UGA) are not on CelesTrak's list; they are read as ISO alpha-3 and marked so |
| One-word threat names, sorted rare or common | Names from the bundled ATT&CK, MISP galaxy and RansomLook samples, sorted with the [wordfreq](https://github.com/rspeer/wordfreq) word lists (version 3.1.1) | The names follow their samples' terms; wordfreq is Apache 2.0 and its data CC BY-SA 4.0 | `packages/analysis/src/gazetteer/plain-names.json`, written by `scripts/plain-names.py`. Only the names and the verdict are kept; no wordfreq data is bundled, and wordfreq is needed only to run the script again |
| Languages spoken in each country | [Unicode CLDR](https://cldr.unicode.org/) 49.0.0, `supplemental/territoryInfo.json`, from the npm package `cldr-core` 49.0.0, read 2026-12-18 | [Unicode License v3](https://www.unicode.org/license.txt), © 1991–2025 Unicode, Inc. | `packages/analysis/src/gazetteer/languages.json`, written by `scripts/languages.py`: per country, the most spoken language and official ones spoken by at least 10%, as base codes (5 KB, 257 countries). The notice is kept in the file. Used to choose the languages of Bluesky's counts near an earthquake; nothing else from CLDR is bundled |
| Receiver sample: one Meteor-M N2-3 pass | [carbform/noaa_meteor_images](https://github.com/carbform/noaa_meteor_images), `2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz`, copied 2026-12-17 | GNU GPL 3.0, a separate work beside Tesserae's Apache 2.0 | `assets/receiver-sample`: `dataset.json`, `MSU-MR/product.cbor` and channels 1 to 3, unchanged, with the GPL text and a README giving the source, hashes and what was left out. Shown only when no receiver folder is set, marked as a sample. The receiver screenshots are made from it |
| STIX 2.1 JSON schemas (tests only) | [OASIS Open](https://github.com/oasis-open/cti-stix2-json-schemas), copied 2026-12-12 (location added 2026-12-18) | BSD 3-Clause | `apps/server/test/fixtures/stix-2.1-schemas`, with its licence; used to check every exported object, never served |
| MISP object templates (tests only) | [MISP project](https://github.com/MISP/misp-objects), copied 2026-12-18 | CC0 1.0 | `apps/server/test/fixtures/misp/objects`; used to check every exported MISP object, never served |
| MISP attribute types (tests only) | [PyMISP](https://github.com/MISP/PyMISP) `describeTypes.json`, copied 2026-12-18 | BSD 2-Clause | `apps/server/test/fixtures/misp`, with its licence; used to check every exported attribute's type and category, never served |

## Notes on the basemap

- Boundaries are Natural Earth's de facto lines and are not an endorsement
  of any claim.
- Countries are keyed by ISO 3166-1 codes. Natural Earth's `ISO_A2` field
  reads `-99` for France and Norway, so the codes come from `ISO_A2_EH`.
- Northern Cyprus, Somaliland and the Siachen Glacier have no ISO code and
  carry no country ID. Kosovo carries the user-assigned code `XK`.
- Each country also keeps Natural Earth's `FIPS_10` code, so that GDELT's
  FIPS country codes map to ISO through the basemap rather than through names.
  A code is kept only where one feature carries it (`NT` is dropped). Israel,
  Norway, Palestine and South Sudan have none in Natural Earth: their FIPS
  codes (`IS`, `NO`, `GZ` and `WE`, `OD`) are added in
  `packages/analysis/src/gazetteer/gleditsch-ward.ts`, checked by
  `apps/server/test/country-codes.test.ts`.
- UCDP's Gleditsch-Ward country numbers map to ISO through a table in the
  same file, checked against the basemap and against the positions UCDP
  gives (the only differences: its Gaza events, coded to Israel, and
  Sweden's two events, placed at sea).
- Place names are Natural Earth's English names as it spells them. Sea
  outlines are drawn for labels and are approximate: a place near a
  coast may be named for the sea or the country beside it.

## Credits for bundled data

Samples of each source's data are listed in [docs/SOURCES.md](../docs/SOURCES.md)
with their terms, and each source's page in the app shows its licence. Where a
licence asks for visible credit, the panel that shows the data carries it with
a link: Have I Been Pwned (CC BY 4.0), RansomLook (CC BY 4.0) and Spamhaus
(DROP lists, free with credit; its copyright line is kept in the sample).
