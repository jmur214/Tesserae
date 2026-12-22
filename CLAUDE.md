# Tesserae: notes for each new session

An OSINT platform for space, cyber and geopolitics, built for one person:
the account holder. Read `docs/PLAN.md` before changing anything. It holds
the brief, the decisions, every milestone, and a "Built" entry for each
part done. `README.md` shows what exists. `docs/SOURCES.md` has every
source and its traps, and `assets/ASSETS.md` every bundled asset and its
licence.

## Where things stand (2026-12-22)

- **Done:** M0 to M6. M8, parts 1 to 14: the radar finder, military
  aircraft, geostationary infrared from GOES, Himawari and Meteosat (0°
  and 45.5° E), Sentinel-2 looks, the own receiver, cloud at a finding's
  place for the two fire replays, ships (Finland now, Denmark by day,
  the rule "Ship stopped at sea"), the EU's list of banned ships (Annex
  XLII), radiation (BfS's stations in Germany, DWD's rain radar beside
  them, the rule "Raised radiation"), propagation (WSPR's short-wave
  reports counted, GOES's X-ray flux, the rule "Shortwave fade"), social
  (Bluesky's posts counted round strong earthquakes, the rule "Strong
  earthquake" version 2), and part 14, financial (GLEIF's register joined
  to the sanctions lists by the identifiers they state; company pages in
  Investigate). M7 part 1: alerts. M7 part 2: brief export (web page,
  Markdown, PDF by printing). M7 part 3: cases export every domain as
  STIX, MISP or CSV (an object where the standard has one, else a note).
  M9 part 1: what's yours, software you run (the Yours screen; exact
  vendor/product spellings or a GitHub repository, never names in text;
  yours rank first within a level and say why). M9 part 2: places,
  countries and satellites you follow (stated positions, country codes,
  catalogue numbers).
- **The map comes first now (M10).** The account holder asked on
  2026-12-21 for the map to show at a glance what is going on and where.
  The seven steps in `docs/MAP-AUDIT.md`, part 5, are all built
  (2026-12-22). What comes next on the map waits for the account
  holder's word, after trying it. The map's tests count the canvas's
  marks by its `data-drawn` attribute.
  Built:
  step 1 (pins, headline, key by level, only the layers that are on
  fetched, launch hazards off), step 2 (the time window, 7 days at first,
  each layer by item, period, whole or upcoming), step 3 (Natural Earth
  names, place words, "Also going on" (first called "Busiest, not
  raised"), "Go to place"), step 4
  (the phone: map first, opened on what is going on, 44 px taps, layers
  behind a button, two fingers move the map), step 5 (selecting: the
  card beside the map with the item's own sources, a finding's pieces
  drawn, `layers`, `at` and `sel` in the address, "Show on map" links)
  and step 6 (speed and reach: dense layers on a canvas under the SVG,
  the wheel zooms only with Ctrl or after a click, the keyboard, a
  fuller hover box, overlaps listed; PLAN §2 now says SVG and canvas on
  Equal Earth) and step 7 (extras: layer sets, your places as rings,
  never in the address, "New" for raised items first seen in the last
  24 hours, never a sample, countries in their own colour, "near here"
  from `/api/map/near`, and `centre=pacific`). All seven steps are
  built. Not yet tried on a real phone, only emulated.
  Then the account holder said it "still looks pretty much the same", so
  the page was redesigned (2026-12-22, in PLAN's M10 entries): the map
  takes the page's width; layers and the full key wait behind a button and
  a fold; pins carry an icon and a two-line label, not a number; the
  headline names kinds and places; the card lies over the map; the
  aircraft days stay up to 30 days, dated (window timing `latest`).
  Then every mark became a picture of what it is (2026-12-22, the account
  holder's words: readable "even if the map didn't have a key"). The rules:
  one picture per kind (`ApiMapSymbol`, drawn from `symbol-paths.ts`),
  chosen from the source's own code (a sea warning's from the kind already
  read from it), never from a name; a dot where there is no room; hollow when not at a point; a quiet colour per
  family, with amber, orange and red for what the brief raises only. UCDP's
  deadly fighting is on at first, dated, for up to 75 days. The map says
  "GPS"; the full key says it stands for GNSS. The tests read which
  pictures were drawn from the canvas's `data-pictured`.
  Then the wars were made to show from across the room (2026-12-22, after
  the account holder pointed to defconlevel.com's conflict map as the idea
  to improve on). A country with 100 or more killed in UCDP's newest month
  is shaded (`--map-fought`, never red) and has one mark, `countries[].mark`,
  with its name and count; its places are dots until the map is zoomed in.
  Where UCDP's high estimates add up to twice its best or more, the label
  gives the range. GDELT is drawn as news, never as fighting, and only as
  dots at the whole-world view. While fighting shades the land, a layer's
  "has data here" tint is drawn only where it is local (`spansTheWorld`).
  A label never drops its month, and a short pin label says what, not
  where. The headline tells items older than the window apart ("Still
  raised:").
  Then "Everything" was added as the last layer set (2026-12-22, the account
  holder's ask): every layer the server lists. Both country layers can be on
  at once: a count by country shades only when nothing else does, else it is
  a mark on each country. Clouds are fainter over shaded countries. While
  layers load, the map's corner says how many are still coming.
  Judge the map on a day of live data as well as the samples: run a
  scratch data directory outside the repository, with the EUMETSAT
  variables unset, and never keep a picture of it (it holds IODA data).
  Where the audit asks the account holder a question
  (its part 6), take its own suggestion and say so in PLAN's entry.
- **Next, besides the map:** M7 is built (2026-12-18) except webhook and email delivery,
  which wait for the account holder (an address and its host, or a mail
  account's sign-in). In M9 the analyst summary waits for a model key,
  and the public demo for a host. Organisations and sectors wait for a
  rule or source that needs them. Cloud at a live finding waits: a live fire finding
  needs 30 of 60 days of collected hotspots first; when built, read the
  archive when asked, using held scans first.
- **Ship hosts.** `meri.digitraffic.fi` was allowed on 2026-12-18. The
  Danish AIS archive is read at `s3.eu-central-1.amazonaws.com`,
  path-style (`/aisdata.ais.dk/...`), already allowed. The EU's list of
  banned ships is read from `publications.europa.eu` (CELLAR), allowed on
  2026-12-18. `eur-lex.europa.eu` is allowed too, but it answers programs
  with a browser challenge: never try to pass it.
- **Radiation hosts.** `www.imis.bfs.de` (BfS) and `opendata.dwd.de`
  (rain) were allowed on 2026-12-18. The bare `imis.bfs.de` answers 404.
- **Company host.** `api.gleif.org` was allowed on 2026-12-18. GLEIF asks
  for about 60 requests a minute at most; the source waits a second.
- **EU list outage.** Since 2026-12-17 the EU's sanctions download sends
  programs to an EU Login page (401). The held copy is kept and shown as
  stale. `data.europa.eu` is not an allowed host; don't try to get round
  the sign-in page.
- **Social host.** `jetstream.us-east.bsky.network` was allowed on
  2026-12-18. It reaches back 36 hours only: a replay must be captured
  within 36 hours of its event.
- **Propagation hosts.** `db1.wspr.live` was allowed on 2026-12-18.
  GOES's X-ray instrument files are read from `noaa-goes16`,
  `noaa-goes18` and `noaa-goes19.s3.amazonaws.com`, already allowed.
  NOAA's flare lists at `data.ngdc.noaa.gov` are not allowed.
- **EUMETSAT sign-in.** The app signs in by itself with
  `EUMETSAT_USERNAME` and `EUMETSAT_PASSWORD` from the environment
  settings, through EUMETSAT's login page (added 2026-12-18; first real
  sign-in still to be seen). Between sign-ins it renews with the refresh
  token kept in `data/user.db`. A token in `EUMETSAT_REFRESH_TOKEN` works
  for one session only: its first renewal spends it. If the sign-in is
  refused, say what the error says and ask the account holder to check
  the username and password in the environment settings. Never ask for
  either in chat. Both EUMETSAT licences are active, and
  `user.eumetsat.int` and `cmr.earthdata.nasa.gov` are allowed hosts.
- **Meteosat licence.** Only hourly scans, and for the repository only
  once over an hour old: the capture tool refuses anything else.
- **Branch:** all work is on `claude/dazzling-johnson-3r7ydt`, the
  repository's default and only branch. Keep committing there when the
  account holder says to, so the next session starts from your work.

## Non-negotiables (from the brief)

- Receive only, never transmit. Passive only: never contact or probe the
  thing being investigated.
- Honest. Every figure shows where it came from and how fresh it is.
  Never claim precision the data can't support. Say plainly when
  something is an estimate, a sample or out of date.
- Never empty, never fake. It runs with no internet and no keys, from
  stored samples of real data that are clearly marked. No invented data
  presented as real.
- Looks professional: clear hierarchy, readable type, and restrained
  colour that carries meaning, usable on a phone. The most important thing
  on each screen is obvious within two seconds. No hacker-terminal look,
  no walls of tables or number tiles, no tiny text, nothing game-like.
- Public, legal data, or data from the account holder's own equipment.
  Nothing classified.
- Test against real captured data from each source.

## Data rules already agreed

- Keep RIPEstat data unbundled, and IODA data local only. No screenshots
  containing IODA, RIPEstat or UN data.
- The UN sanctions list is for personal, non-commercial use: never bundle
  it. For individuals on any sanctions list, store no dates of birth,
  document numbers or street addresses.
- Aircraft:
  - Leave out aircraft that asked not to be tracked (LADD, `dbFlags` 8;
    PIA, 4), even when they are flagged military.
  - The 24-bit ICAO address is the identity, and the state of registry
    comes from its address block. Callsigns are shown as broadcast, never
    used to identify.
  - No tracks of privately owned aircraft bundled. GPSJam has no licence:
    don't bundle it.
- Alerts: a stored sample never raises an alert, and a word never joins
  records. Changes recorded before the rules first started never alert.
- What's yours: an entry is a vendor and product exactly as a source
  spells them, or a GitHub repository. A name in the text never matches,
  and spellings are never merged for the account holder. Places match by
  a source's stated position, countries by its own code (or a position
  on land where it gives none, never at sea), satellites by catalogue
  number. The profile never shapes a request to a source (a place never
  chooses GNSS sampling areas) and is never exported.
- Companies (GLEIF, CC0): a listing reaches a company only by an LEI, a
  SWIFT/BIC code, or a register number in the country the list gives
  (and only where one company there has it). Names never join. A GLEIF
  parent consolidates accounts: never say a company is owned 50% or more.
  Keep no street lines, and no name or city for a sole proprietor.
- Ships:
  - The IMO number a ship broadcasts is the only thing joined to the
    sanctions lists. Names never join.
  - Never keep fishing vessels, pleasure craft, sailing vessels, class B
    transponders or ships with no valid IMO number by identity: the
    Danish terms forbid using the data to identify people. Their stops
    are kept with no identity, placed to 0.01°.
  - The `Digitraffic-User` header names the software only.
  - Credits: "Source: Fintraffic / digitraffic.fi, licence CC 4.0 BY."
    and "Contains AIS data from the Danish Maritime Authority."
  - The EU's list of banned ships: keep Annex XLII only, bytes
    unchanged; credit "© European Union, https://eur-lex.europa.eu/,
    1998–2026". Only the Official Journal is authentic.
- The radar finder never names what transmitted.
- WSPR: ask wspr.live for counts only, never a callsign, locator or
  single report: callsigns identify people. The results stay free of
  charge for everyone, and nothing commercial. Credit "WSPR data:
  wspr.live, from the reports sent to WSPRnet (wsprnet.org)."
- Bluesky: keep counts only, per five-minute slot and language. Never
  store a post, its text, an account, a handle or a name, and never post,
  like or follow. Don't use search (`searchPosts`): Bluesky asks that it
  serve only what a person types. Read only round strong earthquakes:
  the stream is 10 to 25 GB a day. Skip old posts being imported (made
  more than 10 minutes before the stream saw them).
- Radiation: read BfS's own stations only (`source` = BfS). Never read or
  keep EURDEP's rows, which BfS serves beside them: its terms forbid other
  use without each provider's written agreement. Rain from DWD is kept
  only as 5 km squares, credited "Source: Deutscher Wetterdienst". The
  rule never says what the material was or why it was there.
- Imagery credits are in the README's Licence section. For Meteosat:
  - Bundle only the hourly scans, which are Core data under CC BY 4.0.
    Never pass on data under an hour old, which is held under a personal
    licence.
  - Attribution: "Contains modified EUMETSAT Meteosat data [year]".
- `assets/receiver-sample` is GPL-3.0, a separate work kept byte-exact. It
  is marked `-text` in `.gitattributes`.

## Working

- Node 22.12+ and pnpm 10. Run these checks before each commit:
  - `pnpm -r typecheck`
  - `pnpm -s lint`
  - `pnpm -s test`
  - `cd apps/web && pnpm -s build && pnpm -s e2e`
- Work in parallel where it finishes sooner: the account holder asked for
  this on 2026-12-22 ("a swarm of agents"), so splitting work among agents
  needs no further go-ahead.
  - Good to split: separate sources or screens, research on several
    sources, and, before each commit, a fresh review of the code, a check
    of the docs against it, and a look at the screens at each size.
  - One session leads. It splits the work, puts the parts together, runs
    every check and is the only one to commit and push. Agents that only
    look change nothing. Agents that write each get their own files or
    their own git worktree.
  - An agent knows only its brief: give it the goal, the files, and the
    rules above that bear on its part (always: no requests to outside
    hosts unless its part needs them, no credentials, no picture of live
    data in the repository).
  - The machine has 4 CPUs: one browser suite at a time, and nothing heavy
    beside it.
  - Keep a small job in one session. Agents use up the account holder's
    plan faster, and handing over a small job takes longer than doing it.
- The browser run rewrites every screenshot in `docs/screenshots`. Restore
  the ones that changed only because they show the clock time.
- Style: single quotes and long lines. Never run prettier.
- Keep scratch files outside the repository. Treat downloaded files as
  untrusted.
- Requests out use the generic user agent
  `Mozilla/5.0 (compatible; osint-collector/0.1; receive-only)`. Never
  send the account holder's name, email or project to an outside service.
- Credentials come only from the environment settings, which the account
  holder fills in. Never ask for one in chat. Never write one into the
  repository, a log or a sample.
- No model names in commits, code or docs. Open no pull request unless
  asked.
- The account holder reads plain language: short sentences, and
  explanations without jargon.
