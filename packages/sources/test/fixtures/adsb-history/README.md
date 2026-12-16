# adsb.lol trace files

Four aircraft trace files, byte-exact, from adsb.lol's archive release
`v2026.12.15-planes-readsb-prod-0` (globe_history_2026, 15 December 2026 UTC).
They are gzip despite the `.json` name, as in the archive.

| File | Aircraft | Why it is here | SHA-256 |
|---|---|---|---|
| `trace_full_461f55.json` | Finnair A350-900 OH-LWN | Reports NACp 0 after good accuracy near Helsinki and over eastern Poland | `86d098ac571a2469dfbe5104c3eb77577880bcbb981b9980cd5cfffd1452ef75` |
| `trace_full_868042.json` | Skymark Boeing 737-800 JA737Y | Reports NACp 7 in half its reports, routinely: the reason NACp 7 is not counted as poor | `9d541d3b2e4682cd4421d9d643efacec6e96a0ba358a211ac4c6f00dfefa4ce2` |
| `trace_full_06a2fe.json` | Qatar Airways Boeing 787-9 A7-BIA | Reported standing at Amman's airport at cruise height, after a jump from the eastern Mediterranean | `ece416c54064cd32372628508d84d27a169b3a14a7131d87481bc64a58ce259c` |
| `trace_full_3c4582.json` | AeroLogic Boeing 777F D-AALB | The same, at the same point and the same minutes: two aircraft together make a spoofing place | `103f5532ab89bb4cbcac428725e19125c86951b47e5845a6a7296f182c086f42` |

Only airline aircraft are kept: tracks of privately owned aircraft can
identify their owners' movements.

Contains data from adsb.lol's globe_history archive, made available under the
Open Database License (ODbL 1.0): https://opendatacommons.org/licenses/odbl/1-0/
