# Replays and controls

Each folder here is one test of the fusion rules on real data captured from
the past: a documented event, where a rule should make a finding, or a
control, where it should make none. The Fusion page shows each with its
result, and `apps/server/test/fusion.test.ts` fails if any stops passing.

| Folder | What | Rule | Expected |
|---|---|---|---|
| `beirut-2020` | The Beirut port explosion, 4 August 2020 | explosion | a finding counting a seismic signature and published reporting |
| `bandar-abbas-2025` | The explosion and fire at Shahid Rajaee port, Bandar Abbas, 26 April 2025 | fire | a finding counting imagery and published reporting |
| `toropets-2024` | The explosions and fire at the Toropets arsenal, 18 September 2024 | fire | a finding counting imagery, published reporting and a seismic signature |
| `control-punjab-2025` | Crop burning near Ferozepur, Punjab, 8 to 10 November 2025 | fire | no finding: the fires are new to their fields, and nothing of another kind is near them |
| `control-sparks-2026` | A seismic event USGS typed as an explosion near Sparks, Nevada, 14 December 2026, with nothing unusual reported | explosion | no finding |
| `control-vanuatu-2026` | A magnitude 6.3 earthquake at sea off Vanuatu, 8 October 2026, with a GDACS orange alert computed from it | strong-earthquake | no finding: the alert is not an independent kind |
| `india-pakistan-2025` | Strikes and fire across the India–Pakistan border near Jammu, 7 May 2025, heard by Sentinel-1A about five hours after | radar | a finding counting signals and published reporting |
| `control-haarlem-2026` | New radar interference on the Dutch coast by Haarlem, 14 December 2026, with nothing unusual reported | radar | no finding: the interference is new to its cells, and nothing of another kind is near it |
| `poland-drones-2025` | Russian drones over Poland, and the aircraft scrambled against them, night of 9 to 10 September 2025 | military-gathering | a finding counting signals and published reporting. **Not met:** the fighters were not heard, and no cell within 300 km held more than 5 flagged aircraft in any six hours, short of the 8 the rule starts from. Kept as a miss, not tuned away. |
| `control-delrio-2026` | Twelve military trainers over Del Rio, Texas, by Laughlin Air Force Base, 8 December 2026 00:00 to 06:00 UTC, against at most one in the same hours of the 7 days before | military-gathering | no finding: busier than usual, with no surge of news near it |
| `control-eventin-2025` | The tanker Eventin adrift without power north of Rügen, night of 9 to 10 January 2025 | ship-stop | no finding: the stop starts the rule, but the lists held cannot show the ship was listed then (the EU listed it from 25 February 2025 and the UK on 21 July 2025; OFAC's list gives no date) |
| `control-yipeng3-2024` | The bulk carrier Yi Peng 3 at anchor in the Kattegat on 19 November 2024, after the Baltic cable cuts | ship-stop | no finding: the stop starts the rule, and no list held names the ship |
| `control-emsland-2026` | Rain over the Emsland and Münsterland, morning of 17 December 2026: stations from Gronau to Lingen and Bielefeld up to 1.54 times their usual level | radiation | no finding, and nothing to start from: all 70 station-hours at 1.3 times usual or more had rain within 30 km in the hour or the 6 before |
| `control-neuschonau-2026` | Rain at Neuschönau in the Bavarian Forest, 10 December 2026: the station at 1.33 times its usual level for two hours running, with up to 5 mm an hour over it | radiation | no finding, and nothing to start from: without the rain check those two hours would start the rule; all 7 station-hours at 1.3 times usual or more within 50 km had rain within 30 km |
| `quake-hokkaido-2026` | The magnitude 7.1 earthquake east of Hokkaido, 12:54 UTC on 18 December 2026 (USGS PAGER yellow) | strong-earthquake | a finding counting a seismic signature and social media: 786 accounts wrote a word for an earthquake in Japanese on Bluesky in the five minutes to 13:05 UTC, where about 3 would be usual |
| `fade-x9-2024` | The X9.0 flare of 3 October 2024, peaking at 12:18 UTC, the strongest of the solar cycle | shortwave-fade | a finding counting an X-ray signature and signals: on 3.5 to 10 MHz, short-wave reports on sunlit paths fell to 8% of usual at 12:20 UTC while those on dark paths held |
| `control-gannon-2024` | An X5.8 flare at 01:23 UTC on 11 May 2024, during the G5 storm | shortwave-fade | no finding: the flare starts the rule, but reports on dark paths fell to 17% of usual too, so the storm can't be told from the flare |

## What a folder holds

- `replay.json`: what happened, the reference, the rule, what is expected,
  and for each input the exact query that fetched it.
- The captured files, unchanged, as the sources returned them, except news:
  GDELT publishes a file every 15 minutes for the whole world, so for each
  file only the rows placed within the stated distance are kept, in
  `gdelt-near.tsv.gz`, and `gdelt-files.json` records how many rows each
  whole file held, how many were located material conflict, and any file
  that could not be read, with why. A surge is judged against those
  whole-file counts, so a gap in GDELT's files reads as a gap, not as a
  quiet place.
- Thermal hotspots likewise: FIRMS publishes its archive as one file per
  satellite, country and year (99 MB for Russia in 2024), so only the rows
  within the stated distance and days are kept, in `firms-near.csv.gz`, and
  `capture.json` records the whole file's size, rows and SHA-256. The
  yearly file holds every day, so a day with no row kept is a day held with
  no hotspot near the place, not a missing day. NOAA-21's yearly files are
  not published (404), so the replays read NOAA-20's.
- Radar interference likewise: ESA publishes each Sentinel-1 product's
  interference reports, about 900 products a day, so only the products near
  the place are read: those that started in the two hours either side of
  when Sentinel-1 passes over its longitude, and whose footprint comes
  within the stated distance. They are kept, as the source module reads
  them, in `s1-near.json.gz`, and `s1-files.json` records for each day how
  many products were listed, read, outside the place or unreadable, and
  each file kept (footprint and reports) with its size and SHA-256.
- Aircraft likewise: adsb.lol's archive is about 3.4 GB a day, so each day
  is read whole, reduced as the store reduces it, and only the
  military-flagged aircraft with a visit within the stated distance are
  kept, with every aircraft heard there counted per cell, in
  `adsb-near.json.gz`. `adsb-files.json` records for each day its release,
  how many aircraft and flagged aircraft the whole day held, how many were
  left out for privacy, and each archive part read with its size and
  SHA-256.
- Ships likewise: the Danish Maritime Authority publishes one zip of about
  500 to 650 MB a day, so each day is read whole, reduced as the store
  reduces it, and only what lies within the stated distance is kept: the
  cells where ships were heard, the places ships reported being moored,
  every stop, and the ships kept by IMO number that stopped or were heard
  there, each with its hourly track, in `dk-near.json.gz`. `dk-files.json`
  records for each day the zip's size and SHA-256, its reports, ships and
  stops, and how many were near. The sanctions lists are the bundled
  samples as they stand now: a listing they date after the stop, or one
  they cannot date, is shown and not counted.
- Radiation likewise: BfS gives one UTC day of every station's hourly
  readings in one request, and the weather service one rain file of all
  Germany per hour, so each day is read whole and only what lies near the
  place is kept, in `radiation-near.json.gz`: the readings of the stations
  within the stated distance, and rain in 5 km squares within that
  distance and 40 km more (the rule's 30 km and a margin), the rest set to
  unknown. Rain is read from the day before the first, for the 6 hours
  the rule looks back. The stations' places are BfS's list as it stood at
  capture. `radiation-files.json` records for each day the size and
  SHA-256 of BfS's file, how many stations and readings it held and how
  many were kept, and each rain file's name, size and SHA-256.
- Flares likewise: wspr.live counts each UTC day of WSPR's reports in one
  request (about 5 million reports a day), per 10-minute slot, band and
  side of the Earth, never a callsign; GOES's X-ray instrument writes a
  file every 30 seconds, so the hours round the flare are read file by
  file and kept as 1-minute means. Both are in `fade.json.gz`, and
  `fade-files.json` records each day's reports and the size and SHA-256 of
  wspr.live's answer, and each hour's files and minutes. The size and
  SHA-256 of every GOES file read are inside `fade.json.gz`.
- Posts likewise: Bluesky's stream carries every new public post, about 50
  a second, so the two and a half hours round the earthquake are read as
  the collector reads them and kept as counts only, per five-minute slot
  and declared language, in `bluesky-counts.json.gz`, which records the
  span read, the new posts counted and the old ones passed over. No post,
  text or account is kept. The stream reaches back only 36 hours, so such
  a replay must be captured within 36 hours of its event and cannot be
  captured again later.
- `capture.json`: when each file was fetched, from where, its size and its
  SHA-256. A replay whose files no longer match refuses to run.
- `look/` (Beirut, Shahid Rajaee, Toropets): Sentinel-2 before and after
  the finding. `captured.json.gz` holds every listing, tile information and
  classification block read, as received; the pictures are the 512-pixel
  crops made from them, each recording the byte ranges it was read from.
- `cloud/` (the two fire replays): cloud at the finding's place.
  `passes-noaa-20.json.gz` is NASA's catalogue answer for NOAA-20's passes
  over the place in the 24 hours before the first hotspots, as received;
  each PNG is Meteosat's hourly infrared scan nearest a pass, channel 9 at
  3 km, cut to 101 by 101 pixels (about 300 km) around the place, recording
  where it was cut and when the satellite scanned the place's line.
  `cloud.json` lists them with the size and SHA-256 of the catalogue answer
  and of each scan as the Data Tailor returned it (18.3 MB, not kept). The
  readings are made from these files when served; nothing is fetched.

Every file is parsed by the same source module as live data, so a replay
tests the parser and the rule together.

## Capturing again

```bash
pnpm --filter @tesserae/server cli replay-capture beirut-2020
```

`all` captures every folder. A file that fails is tried once more at the
end; `--refill` fetches again only the files still marked missing. A capture
goes through the egress gateway at one request a second; the news for one
replay is about 770 files and takes about 15 minutes.

```bash
pnpm --filter @tesserae/server cli look-capture bandar-abbas-2025
```

```bash
pnpm --filter @tesserae/server cli cloud-capture all
```

The cloud capture needs the EUMETSAT account and takes about a minute and
a half for each scan; it fetches only hourly scans, which may be shared.

## Licences

USGS data is in the public domain. Sentinel-1 data is free, full and open
under the Copernicus licence: the radar replays contain modified Copernicus
Sentinel data. GDACS and GDELT allow reuse with attribution. FIRMS data is
NASA open data, used with the acknowledgement LANCE asks for. EMSC's events
are CC BY 4.0, credited to EMSC; its terms forbid mirroring the catalogue,
so a replay keeps only the events within 0.5° of its place over about five
weeks. The rows kept here are GDELT's machine coding of news reports, each
with the report's link, not the reports themselves. The `look/` pictures
contain modified Copernicus Sentinel data, processed by ESA. The `cloud/`
pictures contain modified EUMETSAT Meteosat data (2024 and 2025): hourly
scans, Core data under CC BY 4.0, cut and recoded by Tesserae, not the
original data and not endorsed by EUMETSAT. The catalogue answers are NASA
open data from the Common Metadata Repository. Radiation readings: © Bundesamt für Strahlenschutz (BfS), dl-de/by-2-0,
BfS's own stations only. Rain: Source: Deutscher Wetterdienst, CC BY 4.0,
reduced by Tesserae to 5 km squares. WSPR data: wspr.live, from the reports sent to WSPRnet (wsprnet.org),
counted by Tesserae; free for non-commercial use, results free for everyone. GOES X-ray data: NOAA, public domain, from NOAA's
Open Data Dissemination programme on AWS.
