# Himawari-9 band 13, one segment

`HS_H09_20261217_1750_B13_FLDK_R20_S0110.DAT.bz2`: the first of ten segments
(the northernmost tenth of the disk, lines 1 to 550) of the full disk scanned
from 17:50 UTC on 17 December 2026, band 13 (10.4 µm) at 2 km, fetched byte
for byte from the `noaa-himawari9` bucket on AWS that day.

It is bzip2 in several streams, then Himawari Standard Data version 1.3:
eleven header blocks (1,523 bytes) and 5,500 × 550 counts.

The values the tests expect were computed apart from Tesserae's code, by a
Python decoder written from JMA's Himawari Standard Data User's Guide
(version 1.3, 3 July 2017) with numpy: 1,625,803 pixels with data (the
segment's scan reaches past the Earth's edge, so many are space), 69.998 K to
274.005 K, mean 199.462 K; the pixel at line 301, column 2751 reads
246.850 K.

Himawari-9 data from the Japan Meteorological Agency, via NOAA's Open Data
Dissemination Program on AWS.
