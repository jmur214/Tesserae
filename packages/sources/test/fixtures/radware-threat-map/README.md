# radware-threat-map: constructed fixtures

`attacks.json.shape` and `top-ports.json.shape` are written by hand. Every
value in them is invented: no event, country pair, time, port or share comes
from Radware.

They follow the structure the API returned on 16 and 17 December 2026: for
`attacks`, an array of one-second batches, each an array of events with
`sourceCountry`, `destinationCountry` (sometimes two spaces), `millisecond`,
`type`, `weight` and `attackTime` (no zone, up to seven decimals); for
`top-ports`, `tcp` and `udp` arrays of `{ "name": port, "value": share }`.

They are not made by `pnpm shapes`, and must not be: Radware's terms forbid
copying its content, so no part of a real capture is committed. Real
captures stay in `local-samples/radware-threat-map/` on the account
holder's machine (`pnpm capture radware-threat-map`).
