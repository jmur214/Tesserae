# Replays and controls

Each folder here is one test of the fusion rules on real data captured from
the past: a documented event, where a rule should make a finding, or a
control, where it should make none. The Fusion page shows each with its
result, and `apps/server/test/fusion.test.ts` fails if any stops passing.

| Folder | What | Rule | Expected |
|---|---|---|---|
| `beirut-2020` | The Beirut port explosion, 4 August 2020 | explosion | a finding counting a seismic signature and published reporting |
| `control-sparks-2026` | A seismic event USGS typed as an explosion near Sparks, Nevada, 14 December 2026, with nothing unusual reported | explosion | no finding |
| `control-vanuatu-2026` | A magnitude 6.3 earthquake at sea off Vanuatu, 8 October 2026, with a GDACS orange alert computed from it | strong-earthquake | no finding: the alert is not an independent kind |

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
- `capture.json`: when each file was fetched, from where, its size and its
  SHA-256. A replay whose files no longer match refuses to run.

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

## Licences

USGS data is in the public domain. GDACS and GDELT allow reuse with
attribution. The rows kept here are GDELT's machine coding of news reports,
each with the report's link, not the reports themselves.
