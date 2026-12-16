# adsb.lol live API snapshots

`snapshots.json` holds the snapshots of two of the four default areas from the
first sampling run captured, 16 December 2026 between 23:30 and 23:36 UTC:
three of the Eastern Mediterranean (34° N, 34° E, 250 nautical miles) and three
of the Gulf (26° N, 52° E, 250 nautical miles). The fourth of each got no
answer.

It is not byte-exact. From each response only these are kept:

- rows of airline flights: a callsign of an ICAO airline designator and a
  number, and no database flag (military, privacy or other);
- the fields the reduction reads (`type`, `alt_baro`, `lat`, `lon`, `nac_p`,
  `seen_pos`, `gpsOkBefore`, `gpsOkLat`, `gpsOkLon`);
- the aircraft address, replaced by a pseudonym (`x0001` and on) that is the
  same across snapshots, so one aircraft can be followed but not named.

Callsigns, registrations, types and every other field are dropped.

`expected.json` holds what the reduction should find, worked out separately in
Python (h3 4.x) from `snapshots.json` itself: per area, the aircraft used, good
then poor, not judged and marked lost by readsb, with readsb's last good
positions; rows used and left out; and every cell with its counts.

Contains data from adsb.lol, made available under the Open Database License
(ODbL 1.0): https://opendatacommons.org/licenses/odbl/1-0/
