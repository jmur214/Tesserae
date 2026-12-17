# Sentinel-1 interference reports

Two Interferometric Wide swath products, fetched byte for byte from the
`sentinel-s1-l1c` bucket on AWS (eu-central-1) on 17 December 2026, each with
its quick-look footprint (`preview/map-overlay.kml`) and its two interference
reports (`annotation/rfi/rfi-iw-vv.xml`, `rfi-iw-vh.xml`):

- `S1C_IW_GRDH_1SDV_20261115T001940_20261115T002005_010340_014A6F_D61F`, over
  southern Siberia on 15 November 2026: 20 noise measurements, of which ESA
  flagged two in VV and one of the same two in VH, with time-frequency
  mitigation applied.
- `S1C_IW_GRDH_1SDV_20261118T184613_20261118T184642_010395_014C62_7582`, over
  the Chukchi Sea on 18 November 2026: a footprint across the antimeridian,
  written with a longitude of 181.27°; nothing flagged.

Contains modified Copernicus Sentinel data (2026), processed by ESA.
