# Bundled assets

Everything the app shows is served from its own origin: no fonts, tiles,
scripts or images load from anywhere else. Each asset is listed here with
where it came from and the terms it is used under.

| Asset | Source | Licence | How it is bundled |
|---|---|---|---|
| Country boundaries, 1:50m | [Natural Earth](https://www.naturalearthdata.com/) admin-0 countries, version 5.2.0-pre | Public domain ([terms](https://www.naturalearthdata.com/about/terms-of-use/)) | `assets/basemap/countries-50m.geojson`, derived by `scripts/build-basemap.mjs`; provenance and hashes in `countries-50m.source.json` |
| Source Sans 3, Source Serif 4, Source Code Pro | Adobe, via the `@fontsource` packages | SIL Open Font License 1.1 | npm dependencies of `apps/web`, emitted as files by the build |
| Interface icons | [Lucide](https://lucide.dev/) via `lucide-react` | ISC | npm dependency, compiled into the bundle |
| Globe imagery | Not bundled yet | | The globe (M3) is planned to be drawn from the Natural Earth vectors above, so it needs no imagery host. NASA Blue Marble remains an option if its host is allowed. |

## Notes on the basemap

- Boundaries are Natural Earth's de facto lines and are not an endorsement
  of any claim.
- Countries are keyed by ISO 3166-1 codes. Natural Earth's `ISO_A2` field
  reads `-99` for France and Norway, so the codes come from `ISO_A2_EH`.
- Northern Cyprus, Somaliland and the Siachen Glacier have no ISO code and
  carry no country ID. Kosovo carries the user-assigned code `XK`.
