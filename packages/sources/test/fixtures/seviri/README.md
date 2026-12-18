# Meteosat SEVIRI channel 9, two hourly scans

Two real files from EUMETSAT's Data Tailor, each one channel (9, 10.8 µm)
of a full-disk SEVIRI level 1.5 scan in EUMETSAT's native format, fetched
on 17 December 2026. Both are hourly scans, Core data under CC BY 4.0.

- `msg3-20261217-2200`: Meteosat-10 (MSG3) at 0°, the scan from 22:00 UTC,
  `MSG3-SEVI-MSG15-0100-NA-20261217221243.019000000Z-NA`.
- `msg2-iodc-20261217-2200`: Meteosat-9 (MSG2) at 45.5° E, the scan from
  22:00 UTC, `MSG2-SEVI-MSG15-0100-NA-20261217221239.088000000Z-NA`.

A whole file is 18 MB, so only parts are kept, byte for byte:

- `*.header.gz`: the first 450,400 bytes, gzipped: the two text headers and
  the binary header (calibration, grid, Earth model, orbit).
- `*.lines.gz`: whole line records (65-byte line header and 4,640 bytes of
  10-bit counts each), gzipped, for the lines listed in `*.satpy.json`
  (lines count from the south, from 1).

The tests put the kept lines back at their places and fill the rest with
empty lines (no data) and an empty trailer. That filling is constructed;
the kept bytes are as received.

`*.satpy.json` holds the values the tests expect, computed apart from
Tesserae's code by satpy 0.60.0 (`seviri_l1b_native`) from the whole files:
brightness temperature at every 53rd column of each kept line (columns
count from the east, from 0), the whole disk's statistics, eight points
with their longitude and latitude, and the satellite's true position.

`search-hrseviri-20261217.json` is the Data Store's open search, as
received at about 22:37 UTC that day: the five newest products of the 0°
collection, newest first, one of them the 22:00 hourly scan.

Contains modified EUMETSAT Meteosat data 2026.
