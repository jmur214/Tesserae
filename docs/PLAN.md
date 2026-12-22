# Tesserae — project plan

*Plan v1 · 2026-12-11 · Status (2026-12-22): M0 to M6 complete; every M8 module built (cloud at a live finding waits for 30 days of collected hotspots); M7 built except webhook and email delivery, which wait for the account holder; M9 parts 1 and 2 (software you run; places, countries and satellites) built; the analyst summary and the public demo wait for the account holder; M10 (the map, at a glance) built: all seven steps of the audit, the page redesigned round the map, every mark a picture of what it is, and deadly fighting shown by country*

**Tesserae** is an open-source intelligence platform for cyber, geopolitics and
space, built for one analyst. A tessera is a single tile of a mosaic. The
product's job is to assemble many small, individually sourced observations into
a picture that can be trusted.

This is the plan for the whole project: what gets built, in what order, how it
fits together, and how each part is judged done. Its companion,
[SOURCES.md](SOURCES.md), lists every data source considered, what was verified
about it on 2026-12-11, and what its terms allow.

1. [The product](#1-the-product)
2. [Decisions](#2-decisions)
3. [How it works](#3-how-it-works)
4. [Honesty, as mechanisms](#4-honesty-as-mechanisms)
5. [Experience](#5-experience)
6. [Milestones](#6-milestones)
7. [Quality bar](#7-quality-bar)
8. [Lessons already paid for](#8-lessons-already-paid-for)
9. [Risks](#9-risks)
10. [What I need from you](#10-what-i-need-from-you)

---

## 1. The product

Two jobs, equal weight:

- **A briefing.** Open it and see what matters now across all three domains:
  the overall posture, what changed, what needs attention and why, with sources.
- **An analyst's tool.** Search anything, investigate an indicator, pivot to
  related things, watch what matters, get alerted, export findings.

Five rules that every feature is tested against:

| # | Rule | Meaning |
|---|---|---|
| 1 | **Sourced and dated** | Every figure shows where it came from and the data's own timestamp. |
| 2 | **Real or absent** | The app is complete offline, from captured samples of real data, clearly marked. Nothing is invented. |
| 3 | **Lead first** | The most important thing on a screen is obvious within two seconds. |
| 4 | **Usable for work** | Anything shown can be searched, opened, pivoted from, watched and exported. |
| 5 | **Passive, receive-only** | Never contacts or probes a thing under investigation. Never transmits. |

"OSINT" here describes how data is obtained, not what kind it is. The platform
is all-source within that limit: signals, communications, imagery, physical
signatures, financial, social and movement data, fused so that one event can be
seen through several of them at once.

---

## 2. Decisions

| Area | Choice | Why | Rejected |
|---|---|---|---|
| Language | TypeScript end to end, Node 22+ | Orbital maths must run in the browser (live view, replay) and on the server (screening, alerts). One implementation, tested once against reference vectors, beats two. The same schemas validate source data, the API and the UI. | Python backend: stronger science libraries, but two languages and duplicated orbital code. Go/Rust: no gain for an I/O-bound single-user app. |
| Shape | One Node process: collectors, scheduler, API and worker threads. React single-page UI served by the same process. | One thing to start, one port. Runs on a laptop or a small always-on box. | Next.js or serverless (a long-running scheduler does not fit), microservices. |
| Storage | SQLite, two files. `intel.db` holds everything collected and can be rebuilt. `user.db` holds watchlists, rules, cases, notes and profile: small, precious, one file to back up. Raw responses are kept verbatim on disk, addressed by hash. | No administration, works offline, full-text search and spatial indexing built in. | Postgres/PostGIS: operational weight with no single-user benefit. |
| API | JSON over HTTP plus server-sent events. Schemas in Zod, OpenAPI generated from them. | Plain, inspectable, typed at both ends. | GraphQL, tRPC. |
| UI | React 19 + Vite. One query and one error boundary per panel (TanStack Query). Radix primitives, design tokens as CSS variables. | Per-panel isolation makes "one failing source must never blank the app" structural instead of a habit. | A component kit with its own look. |
| Flat map | SVG drawn with d3-geo on the Equal Earth projection, with a canvas picture under it for the dense layers. Natural Earth outlines and names bundled in the app. (Changed from MapLibre GL JS on 2026-12-22, after the map audit, part 4.) | Equal Earth shows area truly. Much of what is watched is at 55° to 65° N, where Mercator draws area 3 to 4.5 times too big. No token, no tile server, no graphics chip needed, works offline. The few marks you click, focus and test stay SVG; the thousands of cells and context marks are one picture. | MapLibre GL (Mercator or a globe, no Equal Earth; its labels need its own font files, and close-ups need tiles), deck.gl (a large library; labels and the keyboard are harder), Leaflet (slow with many features), Mapbox/Google (token and network). MapLibre stays an option for a separate street-level close-up. |
| Orbit view | three.js globe, bundled NASA Blue Marble and Black Marble textures, a sun-position day/night shader, satellites as GPU points, SGP4 in a web worker (satellite.js). | The needs are small and well defined, and nothing depends on a third party being reachable. | CesiumJS: capable, but heavy, and its defaults lean on a hosted token service, which is the failure the prototype hit. |
| Spatial binning | H3 hexagons for jamming, hotspots and event clustering. | The same cells on every layer turn fusion into a join. | Ad hoc grids. |
| Tests | Vitest for unit and contract tests against captured samples. Playwright for offline end-to-end runs and screenshots. | See [section 7](#7-quality-bar). | |
| Packaging | pnpm workspace. Docker image and compose file, with optional profiles for radio decoders. | Same artefact on a laptop and an always-on box. | |

Python stays available as an optional sidecar for heavy raster or radar
processing if JavaScript proves too slow there. It is designed for, not built
until needed.

### Repository layout

```
apps/
  server/      API, scheduler, worker threads
  web/         React UI
packages/
  core/        IDs, schemas, clock, provenance types
  sources/     one folder per source: manifest, fetch, parse, sample/, tests
  astro/       SGP4 wrapper, frames, passes, close-approach screening
  analysis/    urgency, posture, detectors, fusion rules
  export/      STIX 2.1, MISP, CSV, brief renderer
assets/        basemap, globe textures, fonts (bundled, licences recorded)
docs/          PLAN.md, SOURCES.md, METHODS.md
```

---

## 3. How it works

```
 public sources ─┐
 own receivers ──┤   collectors (one module per source)
 (decoder JSON)  │
                 ▼
          ┌────────────┐  validate   ┌──────────────┐
          │ raw store  │ ──────────▶ │  intel.db    │
          │ verbatim   │  normalise  │  entities    │──┐
          │ bytes+hash │             │  claims      │  │ detectors
          └────────────┘             │  links       │  │ fusion
                 ▲                   │  events      │  │ ranking
          samples/ (real,            └──────────────┘  ▼
          captured, labelled)                    findings · attention list · alerts
                                                       │
          user.db: watchlists · rules · cases · notes  │
                                                       ▼
                    API (same origin only) ──▶ Brief · Map · Orbit · Workspaces
                                               Investigate · Cases · Sources
```

### 3.1 Sources and collection

Every source is one module with the same parts:

- **Manifest.** ID, evidence kind, domains, expected cadence, staleness
  threshold, the hosts it may contact, key requirement, licence, attribution
  text, whether samples may be redistributed, storage class.
- **Fetch.** Raw bytes stored verbatim with a SHA-256, the request made (secrets
  removed) and the fetch time.
- **Parse.** Records validated against a schema. The data's own timestamp is
  read from the payload. Records that fail validation are quarantined and
  counted, never silently dropped.
- **Normalise.** Records become entities, claims, links and events.
- **Sample.** A real captured response plus capture metadata: URL, capture
  time, data time, hash, route (direct, mirror or intermediary), any truncation.
- **Contract test.** Parsing the sample must succeed. A format change in the
  wild then fails loudly in one place.

Each source runs in one of three modes, shown on every panel it feeds:
**live**, **cached** (last good live fetch, with its age) or **sample** (with its
capture date).

All outbound traffic goes through one **egress gateway**: an allowlist built
from the manifests, a rate budget per host, conditional requests, backoff, and
respect for each source's stated limits. Nothing else in the codebase may open
a connection. This one choke point is also what enforces the passive-only rule
([3.5](#35-search-investigate-pivot)).

A **run ledger** records records in, out and rejected for every run and
reconciles the count with the source's own total where it publishes one.

Two commands support the "real data first" rule: `capture <source>` writes a
sample from the live source, and `verify-live` runs every collector once
against the real endpoints and prints a pass/fail table. Both are meant for
your machine, because this build environment can reach only a few hosts
([section 9](#9-risks)).

**Samples and licences.** The repo will be public, so a sample is committed
only when the source's terms allow redistribution. The source check found that
several of the best sources forbid it (ransomware.live, the abuse.ch feeds
since October 2026, IODA, OpenPhish), and others carry personal names. Three
rules follow:

- **Bundled sample.** Committed, real, redistributable, attributed as the
  licence requires.
- **Local sample.** For sources that forbid redistribution or contain personal
  data. Captured on your machine into a git-ignored folder.
- **Every panel is covered.** Each panel must be fed by at least one source
  with a bundled sample, so a fresh clone with no network and no keys is
  complete. Where the best live source is local-only, a second, redistributable
  source backs the offline view (for example Cloudflare Radar behind IODA for
  outages, C2IntelFeeds behind ThreatFox for attacker infrastructure).

Parsers for local-only sources are still tested in CI, against a **shape
fixture**: a real capture passed through a redaction tool that keeps every
key, type and structure and replaces the values. Shape fixtures are test-only
and cannot be loaded into the app.

SOURCES.md records the position for each source.

### 3.2 Data model

| Record | What it is | Identity |
|---|---|---|
| **Entity** | A durable thing: a CVE, satellite, actor, IP, country, vessel. | Its official ID, never its name. |
| **Claim** | What one source says about one entity, with the data's timestamp. | One per (entity, source). The latest is kept and changes are journaled. |
| **Link** | A typed relation between two entities, attributed to a source. | (from, relation, to, source). |
| **Event** | Something that happened: a time, usually a place, one source, one evidence kind. | The source's own event ID. |
| **Finding** | A judgement Tesserae assembled from events and claims, listing its evidence. | Generated, with the rule and inputs that produced it. |
| **Change** | A journal entry: what changed, old value, new value, when first seen. | |

Identity rules:

- IDs look like `cve:CVE-2024-3400`, `sat:25544`, `attack:G0016`, `country:UA`,
  `asn:AS13335`, `ip:…`, `hash:sha256:…`, `aircraft:icao24:…`, `vessel:imo:…`.
- Entities merge only on an explicit shared ID. Names are for search and for
  suggestions labelled "possibly the same", never for merging.
- Claims stay per source. Where sources disagree (two CVSS scores, two launch
  times) both are shown side by side instead of being averaged.

### 3.3 Storage classes

Different data is kept differently, so fast data can never push slow data out.

| Class | Examples | Rule |
|---|---|---|
| Reference | CVE corpus, satellite catalog, ATT&CK, sanctions lists | Upsert the latest state by ID. Journal meaningful changes. |
| Event | Earthquakes, ransomware victims, outages, launches | Append, de-duplicate on the source's event ID, retention per type. |
| Stream | Aircraft and vessel positions, receiver output | Memory only. Persist periodic aggregates (for example hexagon statistics), not points. |
| History ring | Orbital element sets per object | A bounded number of past states per entity, for manoeuvre detection. |
| Derived | Close approaches, jamming cells, findings | Recomputed. Stored with the method version and input hashes. |

Satellite positions are never stored. They are computed from elements in the
browser.

### 3.4 From data to "what matters"

**Detectors** turn records into attention candidates. Each candidate carries a
plain-language headline, reason codes with the evidence behind each, a severity
on a four-step scale, the evidence kinds supporting it, and its sources and
data times.

**Ranking** orders by severity, then novelty since your last visit, then
relevance, then recency. The three domains are interleaved so fifty exploited
vulnerabilities cannot bury a severe geomagnetic storm. Relevance is a neutral
hook until the "what's mine" profile exists (M9), so nothing needs rebuilding
when it arrives.

**Posture** per domain is one of *Routine, Elevated, High, Severe*. It is the
output of named, documented rules, and the drivers are listed next to the
level ("Elevated: G3 storm in progress; two vulnerabilities newly exploited").
There is no opaque index. Overall posture is the highest domain posture, with
its driver stated.

**Vulnerability urgency** is a tier with reasons, not a score:

| Tier | Entry condition (any) |
|---|---|
| Exploited | On an exploited-in-the-wild list, or a government assessment of active exploitation |
| Weaponised | Public exploit code in a maintained framework or index, with a non-trivial exploitation probability |
| Likely | High or sharply rising exploitation probability (EPSS) |
| Watch | Critical, remotely reachable, no authentication, in widely deployed software |
| Routine | Everything else |

Within a tier, items sort by ransomware use, recency, exploitation probability
and (later) relevance to you. Severity score alone never decides rank.

Three facts from the source check shape this pipeline:

- **The record backbone is the CVE Program's own list, not NVD.** Since April
  2026 NIST enriches only a subset, and 60% of 2026 records carry no product
  identifiers. The CVE list already includes CISA's exploitation assessment
  for each record. NVD is used where it has something to add.
- **Products are matched on several keys**, in order: source repository,
  vendor and product named in the record, package ecosystem, NVD identifier.
  Relying on NVD identifiers alone would miss most recent vulnerabilities.
- **Exploit evidence is graded.** A module in a maintained framework counts
  for more than a listed proof-of-concept repository, which is a noisy
  category that includes fakes. Each reason on a vulnerability names its
  grade.

**Since you last looked** reads the change journal after your last-visit
cursor and filters it through significance rules, so a probability moving in
the third decimal place is not news.

**Trends** are daily rollups shown against a stated baseline with the window
and the count ("14 victims posted in 24 h; 30-day median 9").

Briefing sentences are produced by deterministic templates from the data.
Every sentence opens its evidence.

### 3.5 Search, investigate, pivot

**Search** is one box, reachable with `⌘K`/`Ctrl-K` and `/`. Recognisers detect
exact identifiers (CVE, IP, network, domain, URL, MD5/SHA-1/SHA-256, catalog
number, international designator, ATT&CK ID, ASN, ICAO hex, MMSI/IMO, country
code) and jump straight to the entity. Everything else goes to full-text
search across entities, events and news.

**Investigate** builds a dossier for an indicator from the local corpus first,
then from public lookup services.

**Passive-only is enforced, not promised:**

- The egress gateway refuses any request whose host is not a registered
  service, and any request whose host matches the indicator under
  investigation.
- The UI is served with a content security policy that allows connections and
  images from its own origin only. The browser cannot load a favicon,
  screenshot or link preview from a suspect host.
- Indicators are displayed defanged and are never live links.
- Live DNS resolution of a suspect domain reaches name servers the suspect may
  control, so it is classed as indirect contact and is off by default.
- Looking something up tells that lookup service what you are interested in.
  Each service is labelled, and a local-only switch disables all of them.
- Tests assert each of these.

**Pivot** walks the link graph: an IP to its network, to other listed hosts
there, to the malware family, to the actor, to its techniques, to the
vulnerabilities it uses, to affected products (and, in M9, to your stack). A
pivot view shows one hop at a time with the source of every link, plus a
compact graph for orientation.

### 3.6 Fusion

Each event carries one of eight **evidence kinds**:

| Kind | Examples |
|---|---|
| Signals | Transponders (ADS-B, AIS), spectrum, interference-derived products |
| Communications | Openly broadcast, unencrypted message content (ACARS, APRS, maritime safety) |
| Imagery | Optical and radar imagery, thermal hotspots, night lights |
| Signatures | Seismic, radiation, space-weather sensors |
| Financial | Sanctions, registries, ownership, public ledgers |
| Social | Public posts and channels |
| Published | News media, official statements, advisories |
| Network | Internet measurement, routing, attacker-infrastructure telemetry |

The correlator links events that are close in time and space (shared or
neighbouring H3 cells) and compatible under an explicit rule table. A cluster
becomes a **finding** that shows:

- how many **independent kinds** of evidence support it, and which;
- each piece of evidence with its distance and time offset from the others;
- the rule that linked them.

Guards against fooling ourselves:

- Kinds are counted, not sources. Two outlets repeating one wire report are
  one piece of evidence.
- A **base rate** is shown where it matters ("thermal hotspots occur in this
  cell on 14% of days this month"), because agricultural fires corroborate
  nothing.
- Wording is fixed: *single-source*, *corroborated (2 kinds)*, *well
  corroborated (3+)*. Findings say "consistent with", never "caused by".
- Rules are data, versioned, and listed on the Methods page.

### 3.7 Watch, alert, cases, export

- **Watchlist.** Any entity or keyword. A watched satellite matches on either
  side of a close approach.
- **Rules.** Conditions over the change journal and event stream, with
  templates for the common cases ("a vulnerability in my stack becomes
  exploited", "a new ransomware victim in my sector", "a storm warning").
  De-duplication and cool-down are built in. Delivery is in-app, with optional
  webhook and email.
- **Sample data never raises an alert** and never appears under "what changed".
- **Cases.** Pin any finding, entity or event. The pin freezes a snapshot with
  its provenance and the hash of the raw response it came from, so evidence
  survives a cache rebuild. Notes are Markdown.
- **Export.** A brief as a self-contained web page, Markdown, or PDF. STIX 2.1
  bundles and MISP events for machine exchange, validated against the published
  schemas in CI. CSV for any list.

### 3.8 Orbital engine

One package, used by the browser worker and the server.

- **Elements.** The modern record format (OMM) is the canonical input. This is
  no longer optional: five-digit catalogue numbers ran out on 2026-07-11, and
  objects numbered 100000 and above do not exist in the classic two-line
  format. Two-line elements are still accepted (pasted by hand, or for older
  objects), stored byte-exact, never whitespace-normalised, with checksums
  verified on ingest.
- **Fetching.** Only the server fetches elements, once per published update,
  and the browser reads them from the server. CelesTrak enforces one download
  per update and blocks addresses that repeat errors, so any non-200 response
  stops that collector and raises a source alert instead of retrying.
- **Propagation.** SGP4 via satellite.js, verified against the published
  reference vectors.
- **Close approaches.** For chosen primaries against the catalog: discard pairs
  whose altitude bands cannot meet, sieve on a coarse time grid, then refine
  each candidate to the moment of closest approach. Times are kept unrounded,
  because objects close at up to about 15 km/s and a rounded second moves them
  kilometres. Output is miss distance, closing speed, altitude and the miss
  split into radial, along-track and cross-track parts.
- **Honest limits.** Every close-approach view states that public elements are
  good to roughly a kilometre and degrade by kilometres per day, that this is
  screening-grade, and that no collision probability is shown because it needs
  data only operators hold. Docked or co-flying objects are labelled as
  co-located, not as conjunctions.
- **Scope.** Our own screening runs chosen primaries (watched objects, crewed
  stations, selected classes) against the whole catalog. The catalog-wide list
  comes from CelesTrak's published screening (SOCRATES), labelled as theirs.
- **Cross-check.** For any pair in both, our miss distance and time are shown
  beside CelesTrak's, with the difference. Any pair can be replayed, because
  replay recomputes from current elements.
- **Replay.** Both orbits, live separation, countdown, "replay from five
  minutes before" and "freeze at closest approach".
- **Behaviour.** Manoeuvres from changes between successive element sets, using
  published window-fit methods with a stated noise threshold. Re-entries from
  published predictions and decay trends. Proximity from sustained small
  separation: no standard published method was found for this, so it ships
  labelled as an unvalidated heuristic. All of it reads as estimates.
- **Passes.** Rise, peak and set with direction and elevation, a sky plot,
  duration, downlink frequency, expected Doppler shift and an antenna
  suggestion.
- **Is it actually transmitting?** Frequencies are ranked by evidence: the
  operator's own status page first, then recent successful receptions on a
  public receiver network, then the crowd-edited database. Each frequency shows
  which of these supports it and when. The check found the database still
  listing an ISS frequency as active months after the station moved off it.
- **Your location** is used only in local computation and never leaves the
  machine.

**One clock.** The whole app reads time from a single clock. Live mode uses
real time. Sample mode anchors the clock to the capture time, so "last 24
hours" panels are populated and old elements are not propagated to today
without a warning that shows their age.

### 3.9 Maps

- **World map.** Layers toggle independently: jamming, outages, conflict,
  hazards, launches and hazard areas, attacker infrastructure. Each layer has a
  legend, a data time, a link to its method, and its own failure state.
- **Globe.** Time control with scrub, variable-speed play and return-to-live.
  Click an object for its orbit and a detail panel: owner, launch, size, orbit
  parameters, raw elements with a copy button, links to original sources.
- IP geolocation is shown as approximate, at country or city level only, with
  the database and its date.

### 3.10 Your own receiver

The platform does not drive the radio. It consumes the output of standard
decoders that already do this well, each over the interface it exposes
(aircraft, ships, aircraft data messages, packet radio, weather-satellite
images, spectrum sweeps). Adapters are ordinary source modules, so their data
is fused, watched and exported like everything else.

Receive-only is absolute: no code path keys a transmitter, network logins to
radio services are read-only, and nothing collected is shared upstream unless
you turn that on. SOURCES.md carries a short note on the legal position of
reception by jurisdiction, for the docs.

### 3.11 Optional analyst summary

Off by default. When enabled it receives the ranked items and their evidence
and must cite item IDs. A validator rejects any sentence whose citations do not
resolve. Output is labelled as machine-written, never feeds ranking or alerts,
and works with a hosted model through your own key or a local model for offline
use.

### 3.12 Security and privacy of the tool itself

A security tool that ingests hostile data has to be careful with it.

- All ingested text is treated as untrusted and rendered as text. Feed entries,
  vessel names and radio comments are attacker-controllable.
- The egress allowlist doubles as protection against server-side request
  forgery.
- The server binds to localhost by default. Exposing it requires setting an
  access passphrase.
- Keys live in a git-ignored environment file. They are stripped from stored
  requests, logs and exports.
- No telemetry. Dependencies are pinned and scanned in CI.

---

## 4. Honesty, as mechanisms

| Promise | How it is enforced |
|---|---|
| Every figure shows its source | Figures reach the UI only through a component that requires a provenance record. API responses cannot be built without one. |
| Freshness is the data's, not the fetch's | Data time and fetch time are stored separately. The UI shows data time. Each source has a staleness threshold, and stale data is visibly marked. |
| Live, cached or sample is always clear | A mode badge on every panel. A banner whenever anything on screen is sample data. |
| No precision the data cannot support | Each computed value has a precision class that drives formatting. Estimates read as estimates ("≈", "est.") and link to their method. |
| Samples are real | Captured responses only, with capture metadata and any truncation recorded. Test fixtures that are synthetic cannot be loaded into the app. |
| Nothing is silently lost | Run ledger with in/out/rejected counts. Quarantined records are visible on the Sources page. |
| Disagreement is shown | Claims are kept per source and displayed side by side. |
| Unknown is a value | "Not assessed" and "unknown" are shown as such, never as zero or blank. |
| Methods are inspectable | A Methods page documents every computed product and its limits. Each computed figure links to its entry. |

---

## 5. Experience

### Structure

| Screen | Lead element | Then |
|---|---|---|
| **Brief** (home) | One sentence of overall posture and its driver | Three domain posture cards, ranked "needs attention" list, "since you last looked", next 48 hours, trends |
| **Map** | The map | Layer switcher, time window, detail panel |
| **Orbit** | The globe | Time control, filters, close approaches and replay, passes |
| **Cyber** | Top urgent vulnerability or active campaign | Vulnerabilities, actors, ransomware, infrastructure, internet health, news |
| **Geo** | Top instability or interference finding | Countries, conflict, interference, hazards, sanctions, warnings |
| **Space** | Top space-weather or close-approach item | Catalog, behaviour, launches, space weather, passes, space-software vulnerabilities |
| **Investigate** | The indicator's verdict line | Dossier by source, pivots |
| **Cases** | Open cases | Evidence, notes, export |
| **Sources / Methods** | Sources needing attention | Health, mode, data time, licence per source; method notes |

Everywhere: the search box, a detail panel for every kind of thing with links
to the original source, a UTC/local time toggle, and watch and add-to-case
actions.

### Design language

- **Tone.** An intelligence brief, not a console. Light theme by default with a
  dark theme available. The globe is dark in both. The map follows the
  theme: light in the light theme, which is calmer in a light page and
  prints better, with outlined marks so they keep their contrast. (Changed
  on 2026-12-22, map audit item 21; the map had been built light.)
- **Type.** A humanist sans for the interface, a serif for briefing headlines,
  monospace only for literal machine strings (hashes, elements). Body text
  15–16 px, nothing below 12 px. Fonts are bundled.
- **Colour.** Neutral surfaces. One brand accent, used for interaction only. A
  separate four-step severity scale, checked for colour-blind safety and always
  paired with a label or icon.
- **Density.** Ranked lists and cards with a sentence and a reason first.
  Tables exist as a secondary "all items" view, never as the default.
- **Phone.** Single column in priority order. The detail panel becomes a
  bottom sheet. Map and globe are touch-usable.
- **States.** Every panel has designed loading, empty, stale, sample and
  failed states.

**The two-second check.** Each milestone ends with screenshots at 1440×900 and
390×844. The lead item must be the first and largest thing on screen and
nameable without scrolling.

---

## 6. Milestones

Each milestone ends with a usable app. Sizes are relative (S < M < L < XL). I
am not giving calendar dates, because they would be invented.

| # | Milestone | Size | You can then… |
|---|---|---|---|
| M0 | Foundations | S–M | Start the app offline and see every planned source, its mode and its licence |
| M1 | Briefing v1: thin slice of all three domains | M | Open a real briefing, search, open any item, see what changed |
| M2 | Vulnerability intelligence | M | Triage vulnerabilities by real-world urgency, including space software |
| M3 | Space | L | Watch orbit live, replay close approaches, plan radio passes |
| M4 | Threat landscape, investigate and pivot | L | Investigate any indicator passively and pivot across actors, malware and infrastructure |
| M5 | Geopolitics and the map | L | See conflict, interference, hazards and outages by layer and by country |
| M6 | Fusion | M | See one event through several kinds of evidence, with the count |
| M7 | Watch, alert, cases, export: complete | M | Run standing rules, keep cases, export briefs and machine formats |
| M8 | All-source modules | XL, modular | Add your receiver, ships, imagery, ownership and social monitoring |
| M9 | What's mine, analyst summary, public demo | M | Rank everything by relevance to you |
| M10 | The map, at a glance | M–L | Look at the map and know at once what is going on, and where |

M3 and M4 can swap. Space goes first here because it is self-contained and
retires the hardest front-end risks (WebGL, workers, the shared clock) early.

**Order from here, as you set it on 2026-12-16:** finish M5, then M6, then
M8, and only then M7 and M9. M8's modules come before the complete
watch-and-export work, so fusion gains its extra kinds of evidence first.

**On 2026-12-21 you put the map first.** M10 follows the audit in
[MAP-AUDIT.md](MAP-AUDIT.md), step by step.

### M0 · Foundations

**Build**
- Workspace, CI (types, lint, unit, contract, offline end-to-end), licence, README.
- Source framework: manifest, egress gateway, raw store, scheduler, three modes, run ledger.
- `capture` and `verify-live` commands.
- Schema v1 (entity, claim, link, event, change, run) and the shared clock.
- Design system: tokens, type and severity scales, the sourced-figure
  component, mode badge, panel with all its states, detail panel.
- App shell, Sources page, Methods page skeleton.
- Bundled assets with licences recorded: basemap, globe textures, fonts.
- Real samples captured for every M1 source.

**Done when**
- With networking disabled the app starts and the Sources page lists each M1
  source as "Sample · captured <date>" with its licence.
- A browser run with all non-local traffic blocked passes and records zero
  attempted third-party requests.
- Every sample has a passing contract test.

### M1 · Briefing v1

A thin slice through the whole architecture, a few high-value sources per domain.

**Source set**

| Domain | Source | Fetched directly from the build environment | Bundled sample |
|---|---|---|---|
| Cyber | CISA exploited list (KEV) | Yes | Yes |
| Cyber | CVE records with CISA assessments | Yes | Yes |
| Cyber | Exploitation probability (EPSS) | Yes | Small extract; licence to settle |
| Cyber | CISA advisories (GitHub repository; the RSS feed blocks automated clients) | Yes | Yes |
| Cyber | Security news feeds | Yes, ten feeds | Headline and link only |
| Space | CelesTrak elements and catalogue | Yes, with intermittent connection drops | Yes |
| Space | NOAA space weather | Yes | Yes |
| Space | Launch Library | Yes | Yes, text only |
| Geo | USGS earthquakes | Yes | Yes |
| Geo | GDACS hazard alerts | Yes | Yes |
| Geo | GDELT event files | Yes | Yes |
| Geo | Internet outages (IODA live; Cloudflare Radar bundled) | IODA yes; Radar needs your token | Radar only, once the token is set |

**Build**
- Collectors for the source set above.
- Posture per domain and overall, with drivers. Attention list with reasons
  and sources. "Since you last looked". Next 48 hours. First trends.
- Detail panel for each kind of thing in the slice.
- Search with identifier recognisers.
- Watchlist v0 (pin anything; watched items are highlighted and ranked up).
  CSV/JSON export of any list.

**Done when**
- Two-second check passes on desktop and phone.
- Every figure on the Brief shows a source and a data time.
- Disabling any one source degrades only its own panel.
- In sample mode the Brief is fully populated and visibly marked.

**Outcome (2026-12-11)**

All four checks pass in the offline browser run, at 1440×900 and 390×844.
Building the rules against real captured data turned up two traps, now
handled and written into Methods:

- IODA's outage feed sometimes reports dozens of countries starting an
  outage in the same five-minute interval from one signal (62 countries at
  04:50 UTC on 10 December). Unrelated networks do not fail in step, so
  such a cluster is left out unless a second signal agrees, and the brief
  says what it left out.
- GDACS re-processes old events in batches, which moves their "modified"
  date. Recency is judged on the event's own end date, so a two-month-old
  earthquake is not raised as new.

Two security fixes also came out of this milestone. Writes now refuse
cross-site requests, which blocks request forgery against the loopback
server. The content policy now issues a per-response nonce, so the dialog
library's one style element is allowed and nothing else inline is.

### M2 · Vulnerability intelligence

**Build**
- Full vulnerability pipeline: records, exploited-in-the-wild lists,
  exploitation probability and its movement, government assessments, graded
  exploit evidence, and advisories through one generic client for the common
  advisory format.
- Urgency tiers with reasons. Trending view. Vendor and product pages.
- Vulnerability dossier with every source's claim side by side.
- Space-software watchlist, linking cyber to space. Keyed on source
  repository first, then vendor and product, with keywords only as a net for
  manual review. Seeded with the 150-plus real CVEs the source check found
  across NASA cFS, CryptoLib, F Prime, Yamcs, OpenC3 COSMOS, Open MCT, AIT,
  libcsp and ION-DTN.

**Done when**
- For 20 hand-picked vulnerabilities, tier and reasons match a manual reading
  of the primary sources, recorded as test fixtures.
- "Not assessed" is shown as such. With NVD enriching only a subset, this is
  now the common case, not the exception.
- Identifier handling passes with six-digit CVE numbers, which exist since
  2026.
- Probability trends mark the day the scoring model changed, instead of
  showing it as a real jump.
- The space-software list is built from identifiers, not name matching, and
  does not pick up Red Hat Satellite or SAP CommonCryptoLib.

**Outcome (2026-12-11)**

All five checks pass. 23 vulnerabilities are pinned as test cases, chosen
from the real data to sit on every tier and every boundary between them;
their expected tier and evidence were read by hand from the bundled records
and are checked on every run. From the bundled samples the tiers hold
4,474 vulnerabilities: Exploited 1,825, Weaponised 118, Likely 1,967,
Watch 33, Not assessed 225 and Routine 306. Most of the Likely tier is
scored by EPSS alone; the 100 highest of those have their CVE and NVD records
bundled, the rest show "No description in the data held".

New sources: Metasploit module metadata, the nuclei template index,
PoC-in-GitHub, the NVD mirror (one record at a time) and OSV's git records.
EPSS gained the file from 30 days earlier and a sampled history.

What building against real data changed:

- **EPSS alone fills the Likely tier with bare numbers.** Most of the 1,967
  Likely vulnerabilities are known only by their EPSS score, and most are
  old: 56% carry a CVE year before 2020. Records are now fetched one by one
  for the Weaponised and Watch tiers and the 100 highest Likely scores. The
  rest say "No description in the data held" instead of looking complete.
- **Not every exploit is an exploit.** A Metasploit `auxiliary` module is a
  scanner or credential harvester; only `exploit` modules count. One
  Metasploit exploit has an EPSS of 0.85%, so the "1% or more" condition
  keeps it out of Weaponised, and the list says why.
- **Undated sources exist.** The nuclei index and the PoC-in-GitHub README
  carry no dates at all. They now declare that, and their data time shows
  as "not stated" rather than the fetch time.
- **Percentiles and probabilities round the wrong way.** A percentile of 1.0
  read as "higher than 100%" and 0.99999 as "100%". Both are now worded so
  an estimate is never shown as certain.
- **"Widely deployed" has no source.** The Watch tier uses "the vendor has
  entries on CISA's exploited list" as a stated stand-in, compared on the
  exact vendor name. Methods says so.
- **One vulnerability, two titles.** CISA's name and the CVE record's title
  often differ (Log4Shell's record title is a whole sentence). The list and
  the detail panel showed different ones. Every screen now uses one rule:
  CISA's name, then the record's title, then its first sentence. The
  browser tests pick a vulnerability by its CVE ID, never by its title.

Deferred, with the reason:

- Vendor advisories in CSAF (Red Hat, SUSE): their hosts are not reachable
  from the build environment yet.
- ExploitDB (historical only), the GitHub Advisory Database (it lacks the
  C and C++ projects that matter here) and VulnCheck (terms forbid
  redistribution; run time only, with your token).
- Each watched repository's own advisories: needs a GitHub token.
- Vendors are a filter on the list and a panel, not yet pages of their own.

### M3 · Space

**Build**
- Catalog with owner, purpose, launch details. Globe, clock and time control.
- Detail panel with raw elements and copy.
- Close-approach screening, cross-check and replay.
- Behaviour: manoeuvres, proximity, re-entries.
- Launches. Space weather with stated effects on satellites, GNSS and radio,
  quoted from the issuing agency.
- Pass planner for satellites the RTL-SDR can hear, with recent-reception
  evidence.

**Done when**
- Propagation matches the reference vectors.
- Closest-approach times are held to sub-millisecond resolution, with a
  regression test for the rounding bug.
- Ten predicted passes agree with an independent tool within stated tolerance.
- The full active catalog renders smoothly on a laptop (frame rate measured
  and recorded, not assumed).
- Every frequency in the planner has a source and a check date.

**Outcome (2026-12-11)**

Four of the five checks pass as written; the frame rate is measured, but not
on a laptop.

- **Reference vectors.** All 710 published states in the SGP4 verification
  set match to within 1 mm in position and 10 µm/s in velocity; the worst
  position error is 0.117 mm.
- **Closest-approach time.** Times keep their fraction of a second to the
  microsecond. A regression test checks the refined time against a 1 µs scan
  and shows that rounding it to the second would move the objects more than
  5 km relative to each other.
- **Passes.** Skyfield, an independent tool, predicted 55 complete passes of
  7 radio satellites over Greenwich in the 24 hours from 19:00 UTC on
  11 December. Tesserae finds the same 55. Worst differences are 0.15 s for
  rise and set, 0.11 s for the peak, 0.0025° in elevation and 0.019° in
  azimuth. The stated tolerance is 1 s and 0.05°.
- **Frame rate.** The globe draws all 16,968 element sets held. Measured at
  19 to 24 frames a second in headless Chromium with software rendering
  (SwiftShader), which is a worst case. It has not been measured on a laptop
  with a graphics chip, so "smooth on a laptop" is not yet shown. The screen
  shows its own frame rate, so you can read it on yours.
- **Frequencies.** Every downlink shows its evidence, each with a date: the
  operator's statement and the day it was checked, SatNOGS receptions, or the
  database entry's own edit date. A test fails if any downlink lacks one.

What building against real data changed:

- **CelesTrak's figure and ours differ, and both are shown.** For the ISS and
  an old SL-3 rocket body on 15 December, CelesTrak predicts 0.303 km at
  15:30:51.166; Tesserae, from element sets 15 to 22 hours newer, finds 0.842 km at
  15:30:50.272947. For RS-44 and a debris object they agree closely (0.685
  and 0.675 km). For the ISS and STARLINK-5490 Tesserae finds no approach
  within 100 km at CelesTrak's time; Starlink satellites manoeuvre on their
  own, so the elements may simply differ. The screen says the figures come
  from different element sets and that neither is a collision probability.
- **The catalogue does not record every docking.** The screening found
  Progress MS-36 within 0.3 km of the ISS over a whole orbit, which a docked
  vehicle does, but the catalogue does not record it as docked. It is shown
  as "stays together, not recorded as docked", not as an approach.
- **Most of CelesTrak's close approaches involve objects not in the active
  file.** Debris and rocket bodies are fetched one at a time (up to 8), so
  Tesserae can put its own figure beside CelesTrak's.
- **The ISS's packet downlink moved.** The operator (ARISS) says 437.825 MHz;
  the crowd-edited database still marks 145.825 MHz active. The planner ranks
  the operator first and shows the older frequency as not in use.
- **Launch Library's upcoming list keeps launches that have flown.** Three
  already-successful launches were in it; they are now dropped from "next".
- **Geolocation was blocked by Tesserae's own security header.** The browser
  test of "Use this device's location" failed because the permissions policy
  denied geolocation to every page. It is now allowed for the app's own pages
  only, and the location still never leaves the browser: the test checks
  every request for it.

Deviations and what is not done, with the reason:

- **No Blue Marble imagery.** The globe paints the bundled Natural Earth
  countries into a texture instead, because NASA's imagery host is not
  reachable from the build environment.
- **NOAA's scale descriptions were read through a web-fetch service**,
  because www.swpc.noaa.gov is not reachable here (the data host is). The
  text is quoted word for word and matches NOAA's own alert messages where
  they overlap.
- **Manoeuvres are not detected.** That needs each object's element history.
  Tesserae keeps only what it has collected itself, and Space-Track's history
  needs an account (key 3 in section 10).
- **Purpose is not shown.** The public catalogue has owner, type and launch,
  but no purpose field; a source for it has not been chosen.
- **Launch sites and hazard areas** wait for the map in M5. Launch sites
  are on the map since M5 part 1; hazard areas wait for the warnings reader.

### M4 · Threat landscape, investigate and pivot

**Build**
- Actors, software and techniques, including the space attack framework.
  Revoked techniques are followed to their successors, since the framework
  was restructured twice in the past year.
- Ransomware victims, groups and trends by sector and country.
- Malware and attacker infrastructure, blocklists, with volume checks. This
  panel is richest with the free abuse.ch key. Keyless lists back the offline
  view.
- Internet health: outages, shutdowns, routing incidents.
- Breaches. News with extracted entities (IDs by pattern, names by gazetteer).
- Investigate with passive lookups and offline network/geolocation data.
- Pivot view. Cases v0 with STIX and MISP export for cyber objects.

**Done when**
- The pivot chain IP → network → other listed hosts → malware → actor →
  techniques → vulnerabilities works on real sample data.
- Passive-only tests pass (section 3.5).
- No two actors or malware families are merged by name.

**Outcome (2026-12-16)**

All three checks pass on the bundled samples, in the server tests and in the
browser on desktop and phone.

- **The pivot chain.** 1.117.74.144 is the first address on the stored
  command-and-control list ("Possible Cobaltstrike C2 IP"). The offline
  network table places it in AS45090; that network holds 35 other listed
  hosts; the list names Cobalt Strike (S0154); ATT&CK 20.1 says APT29
  (G0016) uses it; APT29 uses Exploit Public-Facing Application (T1190); and
  ATT&CK's text for that link names CVE-2019-19781, which opens with its
  urgency tier. Every step shows its source and how the link was made.
- **Passive only.** The gateway refuses any request to the host being
  investigated, whichever source asks, and pinned hosts stay guarded across
  restarts. Indicators are defanged and never links, names are never resolved,
  and the dossier is served under a policy that allows its own origin only.
  The one lookup service, RIPEstat, is asked only when you press its button,
  never while Local only is on (the default), never about a domain, and the
  panel says what RIPE NCC learns before anything is sent.
- **No merging by name.** ATT&CK's APT29 and MISP's APT29 stay two entries
  with MISP's stated link between them; a group and a piece of malware that
  share an other name stay apart; a MISP actor linked to several ATT&CK groups
  shows each link as MISP's statement. Leak-site groups and names found in
  news headlines are weak links: where a name belongs to several entries, all
  are listed and none is chosen.

Also built: Cases v0 with STIX 2.1 and MISP export (each object checked
against the official OASIS schemas), Tor exits, Spamhaus DROP and ASN-DROP,
Have I Been Pwned's breach catalogue, RansomLook's leak-site claims with a
per-day trend, names and identifiers extracted from security headlines, and an
internet-health panel.

What building against real data changed:

- **RansomLook writes Luxembourg time with no zone.** Converted with the
  zone's own rules, 16 December holds 68 claims in UTC, not the 69 its own
  dates suggest. RansomLook gives no sector or country for a victim, so the
  trend is per day and per group only, and the panel says so.
- **Everyday words are threat names.** Matched naively, "Play" (a ransomware
  group) hit "Universal Plug and Play" in Microsoft's notices, "Castle" hit
  Google's "PLUME CASTLE", and a story about Chaos ransomware hit ATT&CK's
  Chaos, a different, Linux backdoor. One-word names are now looked for only
  if they are rare in English (838 kept, 208 left out), and the longer of two
  overlapping names wins, so "Cobalt Strike" is not also the group "Cobalt".
- **A range changes hands.** RIPEstat shows 45.9.168.0/24, on Spamhaus DROP,
  first announced by AS64487 in July 2020 and by AS211619 now; the lookup
  says so rather than showing only the current network.
- **ATT&CK was restructured twice in the year.** T1150 was revoked by
  T1547.011, itself revoked by T1647; MISP's Charming Kitten still names
  G0058, which ATT&CK revoked into G0059. Links follow every hop and say so.
- **A breach is added long after it happens.** HIBP's DoorDash (2026) breach
  dates to 22 October and was added on 7 December; both dates are shown, and
  the window counts additions, not breaches.
- **A browser test was flaky on the phone** because a row scrolled into view
  ended up under the fixed bottom bar. Content now stops clear of the sticky
  header and the bottom bar, which also helps keyboard users.

Deviations and what is not done, with the reason:

- **No abuse.ch data in the bundle.** ThreatFox, URLhaus and MalwareBazaar
  now need a key and do not allow redistribution, so the offline view uses
  the keyless lists (C2IntelFeeds, IPsum, Spamhaus DROP, Tor exits).
- **Routing hijacks and leaks are not shown.** Cloudflare Radar needs a
  token (key 4), and its reader waits for a real captured response. GRIP is
  for academic and educational use only. The panel says both.
- **Outages are not in the offline view.** IODA's terms do not allow sharing
  captures, so a fresh copy says how to collect them; shutdowns are not told
  apart from other outages.
- **News is matched on headlines only**, since article text is not stored, so
  a story whose headline does not use the name is missed. Names that are
  everyday words are missed on purpose.

### M5 · Geopolitics and the map

**Build**
- Map with bundled basemap and layers: conflict, hazards, outages, launches and
  hazard areas, attacker infrastructure. Disputed boundaries are drawn as
  disputed.
- Conflict from two sources with different characters, labelled as such: UCDP
  (researched, georeferenced, about a month behind) and GDELT (machine-coded
  news, minutes behind, noisy). ACLED is out: it no longer offers an
  individual an API.
- GNSS interference computed by us from aircraft navigation-integrity data, in
  two modes. *Daily global*: from the public adsb.lol archive, reproducible,
  opt-in because it is about 3 GB a day. *Live areas*: sampled from the live
  API for regions you choose, within its daily request allowance. Each cell
  shows its aircraft count. Positions from multilateration or ground relays
  are excluded, because they report zero integrity and would paint false
  jamming.
- Spoofing as a separate, movement-based detector (see SOURCES.md).
- Sanctions and listed entities from the primary lists, matched on list IDs.
- Navigational and airspace warnings with hazard areas parsed from the
  free-text coordinates, and the original text always shown beside the shape.
- Country page rolling up all three domains.

**Done when**
- Each layer has a legend, data time, method link and independent failure state.
- The daily interference layer is compared with GPSJam for the same days and
  matches in known hot spots, with differences explained.
- A parsed hazard area is checked against its source text for 20 real warnings.
- Five country pages reviewed end to end.

**Progress (2026-12-16): part 1, the map**

The Map screen is built on data Tesserae already holds. It runs offline from
the bundled samples on desktop and phone, and a list view gives the same marks
as text.

- **Basemap.** Natural Earth's de facto borders on an Equal Earth projection,
  with 28 breakaway and disputed areas hatched over them, each with Natural
  Earth's own note ("Admin. by Russia; Claimed by Ukraine"). The map records
  these areas; it does not rule on them.
- **Point layers.** Earthquakes (USGS), hazards current or ended within 30
  days and, off by default, the past year (GDACS), conflict reports from the
  24 hours before GDELT's newest event, grouped by place, and launch pads with
  the launches due from each (Launch Library 2).
- **Country layers.** Internet outages (IODA) and, off by default,
  command-and-control addresses by country, shaded in five fixed steps.
- **Each layer** has a legend, its sources with data times, its method, and
  its own state: shown, none, not held or failed. A layer that throws shows
  "Failed" with the message and the others still draw; a server test forces
  this.
- **Severity colour is kept for what the brief raises.** A mark is coloured
  only when a brief rule raised it, and the header says how many such things
  are on the map.
- **IP to country** is a new source: sapics' server-country table (PDDL),
  which places 206 listed addresses in 28 countries. It estimates where a
  server is, not who registered it, and the layer says so.

What building against real data changed:

- **The planned country table is gone.** sapics' registry-based
  `geo-whois-asn-country` returns 404; `server-country` is what remains under
  a redistributable licence, and it is an estimate, so it is labelled one.
- **GDELT places some events only at country level.** 32 of 219 conflict
  events in the sample carry a country centroid, not a place. They are drawn
  and listed as "placed at country level", not as if the centroid were where
  it happened.
- **Launch times come with stated precision down to a quarter.** "Quarter 4"
  means only the quarter is known; it is shown as "Q4 2026, quarter only",
  and the Space screen now says the same.
- **GDACS country lists hold empty entries.** They are cleaned before
  display instead of showing ", ,".
- **IODA reports region-level outages** (1,006 in one capture) whose
  boundaries Tesserae does not hold. They are counted and not drawn; the
  brief's rule and the health panel now say so in the same words.

Not done in part 1, with the reason (the hosts were allowed after it, and
parts 2 and 3 below use some of them):

- **UCDP, sanctions, navigational and airspace warnings, GNSS interference
  and spoofing** needed hosts this environment did not reach yet. Each is
  captured before its reader is written.
- **The country page and the Geo screen** follow once those layers exist.
- **Outages are not in the offline view**, as in M4: IODA's terms do not
  allow its data to be shared, so the layer says how to collect it.

**Progress (2026-12-16): part 2, sanctions**

- **Three primary lists**: OFAC's SDN list, the UK Sanctions List and the EU
  consolidated list, each read from the publisher's own XML and keyed by
  its own entry ID. They are joined only on stated official identifiers:
  IMO ship numbers with the check digit enforced, and UN references written
  in the UN's own form. Never by name.
- **Investigate** opens a listing, a ship by IMO number, a digital-currency
  address and the websites a listing names. Absence from the lists held is
  said to be absence, not clearance.
- **Personal data is not kept**: dates of birth, document numbers and street
  addresses of individuals are not stored, and the bundled samples hold
  entities, ships and aircraft only (the UK's licence does not cover
  personal data).
- **The UN list waited** for its host and was added in part 9: its terms
  allow personal, non-commercial use only, so it is held locally and never
  bundled. Until then, the UK and EU lists' UN references were linked to
  each other.

**Progress (2026-12-16): part 3, navigational and airspace warnings**

- **Two sources.** NGA's in-force navigational warnings (five areas, 420
  warnings in the sample) and the FAA's temporary flight restrictions (63,
  47 with a shape). NGA's portal API was down for maintenance; its daily
  in-force files are used instead, and the source is marked Degraded.
- **Three map layers.** Launch and re-entry hazard areas (FAA space
  operations and NGA rocket-launch and space-debris warnings, on by
  default), firing, operations and attacks at sea, and US airspace
  restrictions. Routine notices (lights, wrecks, cables, surveys) are
  counted and not drawn.
- **The words travel with the shape.** NGA publishes text only, so each
  shape is read from the coordinates a warning writes and is shown beside
  those words, marked "read by Tesserae". FAA shapes come from its own map
  service and are marked as such; its NOTAM text is still shown, because it
  can say more than the shape. Times written without a year stay as
  written.
- **Checked against the text.** A separate script re-read every coordinate
  in the bundled samples and compared it with the shapes: 95 NGA warnings in
  drawn categories and 47 FAA restrictions, with no unexplained difference.
  20 warnings were also read by eye against their shapes, including lettered
  parts with their own windows, a radius written in words, one in metres,
  a corridor along a trackline, and positions that bound no area. The one
  FAA difference is explained: Washington's 60-mile speed-limit ring is in
  the text and not in the map service. This meets the "20 real warnings"
  check above.
- **Kept while listed.** A warning NGA still lists from 2022 is kept as long
  as the file lists it; stored events that a full list no longer holds are
  closed at the time of that list.

What building against real data changed:

- **No year in NGA's dates.** "IN FORCE AS OF 151445Z DEC" takes its year
  from the file's Last-Modified time, rolled back across New Year.
- **The FAA's detail times are UTC** whatever the file's time-zone field
  says; the "created" attribute is US Central local time and is not used.
- **Shapes without names.** The FAA draws some restrictions as several
  shapes and names none of them, so they are numbered ("shape 2 of 4"), not
  matched to the text's areas by guess.
- **Launches seen twice.** NGA NAVAREA IV 2016/26's window off Florida
  matches FAA restrictions 6/3489 and 6/3491 to the minute. This is a
  natural first correlation for M6, not drawn as one yet.

**Progress (2026-12-16): part 4, researched conflict events**

- **UCDP's monthly Candidate release** (October 2026 in the sample: 2,418
  events at 1,447 places in 48 countries) is a new map layer beside GDELT's
  news-coded conflict. The two are labelled by what they are: GDELT is
  minutes old and unverified; UCDP is researched and weeks behind.
- **Deaths are UCDP's own estimates**: best, with low and high beside it.
  Nine events whose estimates do not nest are shown as published, and the
  layer says so.
- **UCDP's flags travel with each event.** Events it is still checking say
  what is being checked (which sides, the number of deaths, the place, and
  so on); a total over several incidents says so; an event placed only at a
  country is drawn as a ring at the country's centre, "not a location".
- **Days, not times.** A source can now say its data time is a calendar
  day, and the app then shows "31 October 2026", not "31 Oct 00:00 UTC".
  An event spanning days shows its range ("1 to 31 Oct 2026").
- **Off at first on the map.** A month's events cover much of Africa and
  the Middle East and would hide the newer layers; switching it on adds
  1,447 marks. It is not raised in the brief.

What building against real data changed:

- **The planned API is not needed.** The monthly CSV is keyless; the API
  needs a token requested by email. The file's name changes each month, so
  the newest is found on the download page.
- **A field can span lines** (219 events), so the CSV is read as quoted CSV,
  never line by line, and the record count is checked against UCDP's IDs.
- **Coordinates can claim too much.** A country-only event carries the
  country's centre to six decimals; the event card now says "a point
  standing for the whole country" beside the coordinates.

**Progress (2026-12-16): part 5, GNSS interference from aircraft**

- **A new map layer, on at first.** It shades H3 cells where aircraft
  reported their position accuracy dropping from good to poor over one UTC
  day: light for 2 to 10% of the aircraft seen there, strong for over 10%,
  as GPSJam bands its map, in the data hue rather than severity colours.
  Cells where aircraft were seen but under 2% are tinted, so blank reads as
  no aircraft heard, not clear, and the legend says so. Each cell opens with
  its counts, its share, its centre and the country holding it (from the
  bundled basemap, or "over water"), a caution under ten aircraft, and a
  link to the same place and day on GPSJam. It is a sign of jamming or
  spoofing, not proof, and it is not raised in the brief.
- **Computed by Tesserae, the archive never stored.** `pnpm capture
  adsb-history` streams the newest day of adsb.lol's open archive (3.4 GB in
  two parts), hashes each part, reads the tar as it arrives and keeps only
  counts per cell (784 KB), with each part's SHA-256 and the rule's version.
  The bundled day is 15 December 2026: 64,426 aircraft, 94.8 million
  positions, 19.6 million accuracy reports used, 31,460 cells. The gateway
  gained a streamed fetch under the same host rules, budget and redirect
  checks, and the sources package a tar reader.
- **Rule 1, stored with the counts.** Only reports that carry the aircraft's
  own accuracy (NACp) count, from ADS-B itself: positions relayed by ground
  stations, from radar or multilateration, on the ground or stale are left
  out, and every exclusion is counted on the layer. An aircraft is affected
  in a cell when it reports NACp 6 or lower there (worse than about 185 m)
  after reporting 8 or higher (within about 93 m) earlier that day. The
  share leaves one affected aircraft out, as GPSJam does.
- **Checked twice.** A separate Python reduction of the same archive gives
  the same counts in all 31,460 cells, and the parts' hashes match a
  separate download. The server test's expected values come from another
  Python script over the bundled file and a separate point-in-polygon check.
- **Responses are compressed** (Brotli or gzip): the layer is 989 KB as
  JSON and 174 KB as sent, which matters on a phone. Request bodies are
  never decompressed, so the body limit holds.

Compared with GPSJam, as "Done when" asks. GPSJam reads other receiver
networks (airplanes.live and ADS-B Exchange) and does not publish its
accuracy cut-off; its daily files were used on this computer only, since no
licence is stated.

- **15 December 2026: 97.2% of shared cells in the same band** (30,029 of
  30,891). Of GPSJam's 285 cells over 10%, 227 are shaded here.
- **Known hot spots match**, as GPSJam's cells over 10% that are shaded
  here: the Baltic 52 of 65, the Black Sea 51 of 63, the eastern
  Mediterranean 13 of 15, the Gulf 6 of 8, Myanmar 14 of 14, Lahore and
  Amritsar 19 of 23.
- **Differences, explained.** The 58 of GPSJam's strongest cells left clear
  here have a median of 3 aircraft here against 11 in GPSJam: adsb.lol
  hears fewer aircraft there, and one aircraft moves the share a lot.
  Of the 527 cells shaded here that GPSJam shows clear, 291 lie within two
  cells of ones it shades: the edges of the same areas. GPSJam has 17,740
  cells this archive lacks (264 of them shaded) and a median of 35 aircraft
  per shared cell against 24 here. Not yet explained: 31 cells over Texas
  and New Mexico, where GPSJam shades 3.
- **14 December 2026, a second day: also 97.2%** (30,712 of 31,610 shared
  cells, from 56,724 aircraft; that day's release came from adsb.lol's
  staging feed). Of GPSJam's 292 cells over 10%, 218 are shaded here: the
  Baltic 62 of 80, the Black Sea 42 of 50, the eastern Mediterranean 10 of
  11, Lahore and Amritsar 18 of 27. The Gulf (3 of 8) and Myanmar (6 of 11)
  match less well that day; across all of GPSJam's strongest cells left
  clear here, the median is 3 aircraft here against 11.5 in GPSJam. Japan
  shows 4 cells GPSJam leaves clear. This day was reduced on this computer
  with the same code to check the method, and is not bundled.

What building against real data changed:

- **GPSJam's published method is thinner than recorded.** Its FAQ states
  the share and the bands, not the "good first, then poor" rule SOURCES.md
  had. Tesserae's rule is its own, chosen against the comparison: counting
  any report under 8 agreed in 93.0% of cells and shaded 330 cells over
  Japan that GPSJam shows clear, because many Japanese-registered aircraft
  report NACp 6 or 7 all day; good first, then under 8, 95.0% and 306; the
  rule kept, 97.2% and 1.
- **Accuracy is not carried forward.** Only about one position in four
  carries an accuracy report, and only those are counted, rather than
  assuming a value holds until the next one.
- **Relayed and radar positions carry someone else's accuracy.** ADS-R and
  TIS-B points report the ground station's or the radar's figures, so the
  point type is read before the accuracy.
- **No private aircraft's track is bundled.** The test fixtures are two
  airline aircraft; the other cases are constructed traces, labelled so.

Not done in part 5: the **movement-based spoofing detector** and **live
sampling of chosen areas** through the adsb.lol API (reachable, 500 requests
a day keyless) come next.

**Progress (2026-12-16): part 6, GNSS spoofing from movement**

- **A new map layer, on at first.** A downward triangle (since 2026-12-22, a
  pin with a cross beside it) marks each place
  where two or more aircraft at cruise height reported barely moving at the
  same point; larger means more aircraft. Each opens with its facts: how many
  aircraft, their height (barometric, so not from GNSS), how fast they
  reported moving, when, how many jumped there faster than any aircraft can
  fly and where each was just before (to 0.1°, by country), how far apart
  they were, and the place. No aircraft is named: the bundled day keeps
  counts and places only, no address, registration or track.
- **Rule 2, stored with the day.** Airborne ADS-B positions only, as rule
  1 takes them. A stretch is five minutes or more at 20,000 ft or higher,
  averaging under 40 m/s, with no gap over two minutes. Stretches within
  10 km of each other are joined, and a place needs two or more aircraft. A
  jump is a move of over 10 km at over 650 m/s within 30 minutes: counted on
  each place as evidence, not drawn alone. Rule 1's cells and counts are
  unchanged.
- **15 December 2026: 11 places**, from 76 stretches (53 of them in places)
  and 964 jumps by 343 aircraft. Ten aircraft at Moscow's Sheremetyevo
  between 05:36 and 19:45 UTC, none of them jumping there; nine within 50 m
  of one point in the Gulf between Qatar and the UAE, eight after a jump;
  eight at Amman's airport, five after a jump from over the eastern
  Mediterranean. The rest: three in and off Myanmar, one in western Ukraine,
  near Vyazma and in St Petersburg in Russia, one more in the Gulf, and one
  south of Jammu in India.
- **Checked twice.** A separate Python reading of the same archive gives the
  same places, stretches and jumps. The unit test reads two real airliners
  (a Qatar Airways 787-9 and an AeroLogic 777F) that reported standing at
  Amman, with values worked out in Python from the same bytes.
- **The capture takes up a dropped download again.** The 3.4 GB transfer was
  cut off twice in one evening. The capture now asks for the rest from the
  byte reached, up to four times, and accepts only exactly that range of the
  same length; anything else fails the capture as before.

What building against real data changed:

- **Altitude divergence was dropped** as a sign. Gaps over 2,000 ft between
  GNSS and barometric altitude were the weather's doing in tropical and
  Alaskan cells; steps of 1,000 ft or more came from 440 ordinary flights.
- **40 m/s, not 60.** At 60 m/s two US Army King Airs flying slowly into a
  headwind together made a place.
- **One aircraft is not enough.** Alone, slow stretches at cruise height
  were mostly high-altitude balloons.
- **Jumps are not drawn alone.** readsb has already dropped the positions it
  could not believe, and many jumps left are a position decoded about 6° (one
  latitude zone) out, which faults and shared addresses also cause.

Not done in part 6: **live sampling of chosen areas** through the adsb.lol
API, the **Geo screen** with its sanctions panel, and **country pages**.

**Progress (2026-12-16): part 7, the Geo screen and country pages**

- **Counted by each source's own coding, never by name.** UCDP's
  Gleditsch-Ward numbers through a table checked against the basemap (all 48
  in the release held map); GDELT's FIPS codes through the FIPS code the
  basemap now keeps, plus five it lacks (IS, NO, OD, GZ, WE); GDACS's ISO3;
  IODA's, Launch Library's and MISP's ISO2; CelesTrak's owner codes, with
  shared owners counted apart; the sanctions lists' own place words through
  per-list tables. Sources with no country code (earthquakes, GNSS cells,
  spoofing places) are placed by position on the 1:50m land borders, and
  command-and-control addresses by the ip-country estimate, said as such.
- **Where a source's positions disagree with its coding, the page says so.**
  UCDP codes all 107 of its Gaza events to Israel: Israel's page counts them
  and says where they are placed; Palestine's says UCDP places 107 events
  there but codes them to Israel, and links to the map. GDELT does the same
  with 13 of its 21 Israel events.
- **The Geo screen** leads with where each kind counts most, in a sentence,
  then shows the top five countries for each kind with its period, its
  sources and its own measure. The kinds are never added up or ranked
  against each other: an early draft that ranked countries by how many kinds
  they had put Canada above Nigeria. 96 of the 237 basemap countries have a
  signal; every country has a page, found by name or ISO code.
- **Outages follow the brief's rule**, not IODA's raw events, so instrument
  artefacts do not light up a country. IODA's data may not be shared, so
  nothing is bundled and the screen says so.
- **The sanctions panel** gives each list's size, its newest listings (in
  the 90 days before the list's own date; OFAC's list has no dates) and the
  countries named most, per list, by address or nationality and by flag. The
  stored samples are subsets chosen at capture, and the counts say so.
- **A country page** gives a lead sentence, anything the brief raises there,
  then cards in three columns (geopolitics, cyber, space), each with its
  summary, figures, items, notes, method and sources. Sources with nothing
  for the country sit in one quiet list. Investigate's country dossiers link
  to the page.
- **Checked twice.** A separate Python reading of the raw samples, placing
  points with shapely and mapping codes with the countrycode project's
  tables, gives the same figures for Ukraine, Russia, Israel, Palestine,
  Myanmar, the United States and Jordan and for the overview: 122
  comparisons, no differences.
- **Point-in-polygon 16 times faster.** Ring edges are bucketed into 0.5°
  latitude bands; on 250,128 points the answers are identical to the full
  scan. The first load of the Geo screen went from 6 s to under 1 s.

Five country pages reviewed end to end (Ukraine, Russia, Israel, Palestine,
Myanmar and the United States), on desktop and phone. What the review
changed:

- **A GNSS share beside its plain fraction read as an error** ("85% of
  aircraft" next to "12 of 13"). The share leaves one aircraft out, as
  GPSJam does, and the card now says so with its own numbers.
- **Launch times were shown twice**, once as Launch Library states them
  ("to the hour") and once as a bare timestamp that claimed the minute. Only
  the first is kept.
- **An earthquake in Myanmar is titled by a town in India.** USGS names a
  quake after a nearby place; the card now says when that place is in
  another country, and that the quake is counted where its epicentre is.
- **UCDP's "counted there" note was hidden** in the quiet list on
  Palestine's page, though the lead names it. A source with nothing counted
  but something to say now gets its card.
- **CelesTrak uses four owner codes its own list does not define** (JOR,
  KWT, SVK, UGA). Their satellites are Jordan's, Kuwait's, Slovakia's and
  Uganda's, so they are read as ISO alpha-3 and the page says so.

Not done in part 7: **live sampling of chosen areas** through the adsb.lol
API; the **UN sanctions list**, whose terms allow personal, non-commercial
use only (held locally, never bundled, still to do).

**Progress (2026-12-16): part 8, live sampling of chosen areas.** The daily
archive is a day behind; this samples adsb.lol's live API.

- **A run** is four snapshots of each circle, two minutes apart, every two
  hours while collecting, in up to four circles you choose on the map (four
  hot spots until you do: the Baltic around Kaliningrad, the Black Sea, the
  eastern Mediterranean and the Gulf). The daily rule applies within the run,
  and cells and bands are the daily layer's, so the two compare cell for
  cell. Only counts are kept: addresses live in memory for the run.
- **What a run of minutes cannot judge is counted apart.** An aircraft
  already reporting poor accuracy when the run began has no good report to
  compare. The first run found 16 of 67 in the Gulf that way, and 2 of 48
  over the eastern Mediterranean going from good to poor. Neither shaded a
  cell, since one affected aircraft alone never does, and the summary says so.
- **readsb's own mark** (`gpsOkBefore`, experimental) is shown apart as its
  statement, with where it says GNSS was last good, to 0.1°.
- **The API's allowance is per address and shared**: 500 a day. Hourly runs
  over four circles would spend 384 of it, so runs are every two hours (192),
  and the panel states the cost of the circles chosen. Circles may not
  overlap, so no aircraft is counted twice.
- **The API drops requests**: 6 of the first run's 16 got no answer, and a
  burst got HTTP 429 with 465 of 500 left. Requests are 5 seconds apart, a
  dropped one is asked once more (at most 4 a run), a snapshot still missing
  is recorded and shown, and any HTTP error ends the run.
- **The scheduler ran one job at a time**, so a six-minute run would have held
  up every other source. An endpoint that takes minutes by design now runs
  alongside the rest, never twice at once, and waits a whole cadence after a
  run however it ends. Testing this found that `tick()` stopped after one job
  whenever the scheduler had not been started; stopped and never started are
  now told apart.
- **`capture --keep-raw <dir>`** writes the responses an assembled endpoint
  read, for building test fixtures. The fixture for this layer keeps airline
  flights only, with addresses replaced; its expected figures were worked out
  separately in Python and match the reduction cell for cell (113 cells).

**Progress (2026-12-17): part 9, the UN list. M5 is complete.**

- **`un-sanctions`, local-only.** The UN's terms allow downloading for
  personal, non-commercial use, without a right to redistribute, so the list
  is fetched into a copy on your machine and never bundled. Without that
  copy the app says the UN list is not held and why. The first copy holds
  1,008 entries (733 individuals, 275 entities) from 17 December 2026.
- **A UN listing is identified by its own reference**, in the UN's form, so
  the UK and EU entries that state it lead to it, and it leads back to them.
  All 272 UK and 23 EU entries in the bundled samples that state a UN
  reference resolve to a listing in the real list.
- **Ships hide among entities.** The UN has no ship subject type. Two Libya
  listings give "IMO: nnnnnnn" and a flag state; 16 DPRK shipping companies
  give "IMO number:", which numbers the company. Only the first form, with a
  valid check digit, makes a ship; a company's number is never joined to a
  ship. One company number passes the ship check digit by chance, which is
  why the check digit alone could not decide.
- **"GB" is Guinea-Bissau.** The list abbreviates its regimes, and Tesserae
  writes them out. A few references carry a trailing space and a few dates a
  zone suffix; both are handled.
- **Personal data**: an individual's remarks, dates and places of birth,
  documents and addresses are never read. Only a person's nationality is
  kept, as for the other lists.
- **Tests without the real list.** Shaping a sample would keep dates and
  short codes, which here are dates of birth and document numbers, so the
  shape command refuses this source. Its fixture is written by hand with
  invented entries in the real structure; a server test installs it as a
  temporary local copy to check the joins against the real UK and EU
  samples. Checks on the real list run only where a local copy exists.
- **Found on the way:** the Geo screen's "listings held" counted only
  listings that name a country, and its recent listings left out the rest.
  It now gives both figures, and recent listings come from every entry.

### M6 · Fusion

**Build**
- Evidence kinds on every event. Correlation rules. Findings with
  corroboration count, offsets and base rates.
- Thermal hotspots and extra seismic coverage as inputs. Hotspots now come
  from afternoon and night passes only, because the morning satellite stopped
  observing on 2026-12-01. The layer and its method note say so.
- Findings feed the Brief and the map.

**Done when**
- Three documented historical events, replayed from captured data, each yield a
  finding with the expected evidence kinds.
- Three negative controls yield none.

**Design (2026-12-17)**

What the data held allows, and the guards of 3.6 made concrete:

- **Rules start from an anchor.** Each rule names one kind of item that can
  start a finding (an anchor) and, for each other kind it accepts, how far
  away and how long before or after the anchor a supporting item may be.
  Rules are data with a version, and the Methods page lists them. A finding
  lists every piece with its distance and time offset from the anchor, and
  the rule that linked it.
- **Kinds are counted once, and derived evidence counts as its origin.** A
  supporting item of the anchor's own kind adds nothing to the count. A
  GDACS earthquake alert is computed from the seismic reading, so it is
  shown and not counted: without this guard every strong earthquake would be
  "corroborated" by its own alert.
- **Base rates decide, not only inform.** News is always being coded
  somewhere, so news counts as evidence only as a surge: the news-coded
  conflict events within 25 km in the 24 hours after the anchor must be at
  least 20 and three times the most in any 24 hours of the 7 days before.
  Thermal hotspots count only where the place had hotspots on at most one
  day in ten of the 60 days before, so a gas flare or a plant that shows hot
  most days corroborates nothing. (This does not exclude farmland burning,
  as first written here: each field burns once a season, so crop fires are
  new to their place. What keeps them out is the second kind; see part 2.)
  An anchor that recurs is routine and starts nothing: an
  explosion-typed seismic event where such events came on more than one day
  in ten of the 30 days before is blasting at a mine. Where the data before
  is missing (the bundled samples hold one 15-minute news file), the base
  rate is unknown and the support does not count; the finding list says so.
- **Wording is fixed.** Two independent kinds make *corroborated (2 kinds)*,
  three or more *well corroborated (3+ kinds)*. One kind alone is not a
  finding. A finding says "consistent with", never "caused by".
- **Inputs not stored as events** are read the same way: GNSS interference
  cells per UTC day (from archive days and live samples) and spoofing
  places, as signals. News-coded events are now kept 9 days, not 3, so the
  7 days before a surge are held.

Rule set (version 1; the explosion rule is version 2 from part 2):

| Rule | Anchor | Supports |
|---|---|---|
| GNSS warning measured | A navigational warning of GNSS interference (published) | Cells where over 10% of at least 10 aircraft reported poor accuracy, and spoofing places, on a day the warning was in force: inside its area or within 25 km of the edge, within a circle's radius and 25 km, or within 150 km of a point it gives with no radius (signals) |
| Explosion | A seismic event its catalogue types as an explosion, not routine (signatures) | A news surge within 25 km in the 24 hours after (published); thermal hotspots within 5 km from 12 hours before to 36 hours after, where hotspots are rare (imagery) |
| New fire | A cluster of 3 or more hotspots on one UTC day, none within 3 km the day before, and hotspots within 3 km on at most one day in ten of the 60 days before (imagery) | A news surge within 25 km in the 24 hours from 12 hours before the first hotspot (published); an event UCDP places exactly within 10 km, dated the day of the first hotspot or the next (published); an EMSC seismic event within 30 km from 36 hours before to 12 hours after, where such events are rare (signatures) |
| Strong earthquake | Magnitude 6 or more, or a PAGER alert (signatures) | An internet outage in a country within 300 km in the 12 hours after, where outages are not routine (network); the GDACS alert, shown and not counted |
| New radar interference (M8) | Touching cells a Sentinel-1 pass heard interference near 5.4 GHz in, where at least 4 passes in the 30 days before measured each cell and heard none, on the 3 newest days (signals) | A news surge within 50 km in the 24 hours from 12 hours before the pass (published); an event UCDP places exactly within 50 km, dated the day of the pass or the day before, where such events are not routine (published) |

Replays and controls, from captured data and kept as test fixtures and as a
"Replays" view in the app, marked as history:

| | Case | Rule | Expected |
|---|---|---|---|
| Replay | Beirut port explosion, 4 Aug 2020 | Explosion | Signatures and published |
| Replay | Shahid Rajaee port explosion, Bandar Abbas, 26 Apr 2025 | New fire | Imagery and published |
| Replay | Toropets arsenal fire, 18 Sep 2024 | New fire | Imagery, published and signatures |
| Control | A strong earthquake with a GDACS alert and nothing else | Strong earthquake | None: the alert is derived |
| Control | An explosion-typed event near a city with its usual news | Explosion | None: routine, no surge |
| Control | Crop burning near Ferozepur, Punjab, 8 to 10 Nov 2025 | New fire | None: new fires, with nothing of another kind |
| Replay (M8) | Strikes and fire across the India–Pakistan border near Jammu, 7 May 2025 | New radar interference | Signals and published |
| Control (M8) | New radar interference on the Dutch coast by Haarlem, 14 Dec 2026 | New radar interference | None: new interference, with nothing of another kind |

The bundled data also holds a current case: HYDROPAC 627/26 warns of GNSS
interference near Fujairah, and the 15 Dec 2026 archive day measures it in
cells 100 to 140 km away. Interference measured where no warning is held
(the Baltic, whose NAVAREA I warnings NGA does not broadcast) stays
single-source.

Parts: first the correlator, the GNSS, explosion and strong-earthquake rules,
the replays and controls that need no new site, and findings in the Brief,
the map and the detail panel. Then thermal hotspots (NASA FIRMS) and
European seismic coverage (EMSC), which need two more sites allowed, with
the fire rule and its replays and control.

**Progress (2026-12-17): part 1 done.**

- The correlator and three rules, version 1, in `packages/analysis/src/fusion`:
  GNSS warning measured, explosion, strong earthquake. A Fusion screen lists
  the findings, what each rule examined and why every item that made no
  finding made none, the replays and controls with their verdicts, and the
  rules. Findings also reach the Brief's attention list, a map layer and the
  detail panel, which shows every piece with its distance, timing, base rate
  and whether it counts.
- On the bundled samples: one finding, HYDROPAC 627/26 and three measured
  cells at 102, 113 and 137 km (corroborated, 2 kinds). The explosion rule
  examined 59 items: 20 routine, 19 with under 7 days of catalogue before
  them, 20 whose news surge cannot be judged from one news file. The
  strong-earthquake rule examined 11, with no outage data bundled.
- Replays (`packages/sources/replays`, captured through the gateway, each
  file with its SHA-256, parsed by the live source modules): Beirut 2020
  yields corroborated (2 kinds), signatures and published, from 725 events
  within 25 km in the 24 hours after against at most 41 in any 24 hours of
  the week before; a separate script over the raw GDELT files gave the same
  counts. The Vanuatu control yields none (its GDACS alert is derived), and
  so does the Sparks control.
- Done-when so far: 1 of 3 replays and 2 of 3 controls. The Bandar Abbas and
  Toropets replays and the Punjab control need thermal hotspots (part 2).
- Learned: USGS types almost no event outside North America as an explosion,
  so the explosion rule will seldom fire beyond it, and the fire rule
  carries the rest. NGA's warning API with all statuses returns 503 and the
  broadcast lists hold no history, so the GNSS rule cannot be replayed on
  past warnings; its current case and the unit tests are its test.

**Progress (2026-12-17): part 2 done. M6 is complete.**

- Two sources: NASA FIRMS thermal hotspots (NOAA-20 and NOAA-21 VIIRS,
  global 24-hour files, reduced to places of 0.01° per UTC day and kept 62
  days, one record per day) and EMSC's seismic catalogue (the last 12 hours
  each fetch). Both have real samples: two days of hotspots, 109,320 on
  15 Dec 2026 in 60,358 places, and 192 EMSC events.
- The rule "New fire", version 1: clusters of 3 or more hotspots on the
  3 newest days, examined only on a fire's first day, judged new against
  the 60 days before (30 must be held), supported by a news surge whose
  window opens 12 hours before the first hotspot, by UCDP events placed
  exactly within 10 km, and by EMSC events within 30 km where those are
  rare. The explosion rule, now version 2, counts hotspots within 5 km from
  12 hours before to 36 hours after where hotspots are rare, and judges
  routine blasting from USGS's catalogue alone. Findings are cached by the
  data version: a day of the world is about 10,000 clusters.
- Why 12 hours: NOAA-20 and NOAA-21 cross a place about 50 minutes apart,
  twice a day, so a fire may have begun up to 12 hours before it was first
  seen. Why 3 km: Bandar Abbas's refinery flares, about 5 km from the port,
  show on 56 of 60 days; the port itself had hotspots within 3 km on 2.
- Replays (yearly FIRMS files per country, only rows within 50 km kept,
  NOAA-20 because NOAA-21's yearly files are not published):
  - Bandar Abbas, 26 Apr 2025: corroborated (2 kinds). 6 hotspots first
    seen 22:56 UTC (NOAA-20's pass at 08:50 UTC, about 20 minutes after
    the blast, recorded only the refinery flare 5 km north); 70 news-coded events
    within 25 km in the 24 hours from 12 hours before, against at most 1.
  - Toropets, 18 Sep 2024: well corroborated (3 kinds). 147 hotspots in 26
    places first seen 01:14 UTC; 52 news-coded events against none; three
    EMSC events typed suspected explosion (GFZ, ML 3.6 to 3.7) at 00:56,
    01:23 and 01:29 UTC, 0 to 6 km away, with none within 30 km in the 30
    days before.
  - Ferozepur, 8 to 10 Nov 2025 (control): no finding. Of 11 clusters, one
    continued a fire of the day before and ten had nothing of another kind
    near them: at most 4 news-coded events within 25 km in a day, no
    seismic event and no UCDP event held.
  - A separate Python script over the raw yearly files and the kept news
    rows gave the same clusters, first times, rarity counts and news counts.
- The map gains a thermal hotspot layer: the newest whole UTC day counted
  in H3 cells of resolution 3, in its own violet so it never reads as GNSS
  interference, off at first.
- Learned: crop burning is not routine at the scale of a fire. Each field
  burns once a season, so around Ferozepur 9 of the 11 clusters of 8 to
  10 Nov 2025 were new to their place (one continued, one was routine). The place test excludes flares and industry;
  what keeps crop fires from being findings is the second kind. NOAA-20's
  file for Lebanon holds no hotspot within 5 km of Beirut port from 3 to
  6 Aug 2020: the fires were out between passes, so the explosion rule
  would have gained no imagery there. EMSC's FDSN service answers 204 with
  no body when nothing matches, and its JSON event types are ISF codes that
  its QuakeML can contradict.

### M7 · Watch, alert, cases, export: complete

**Build**
- Rule engine, templates, de-duplication, in-app, webhook and email delivery.
- Case evidence snapshots, timeline, notes.
- Brief export (web page, Markdown, PDF). STIX, MISP and CSV across all domains.

**Done when**
- A replayed real change fires an alert end to end.
- STIX and MISP output validates against the published schemas.
- An exported brief is readable offline and carries every source and data time.

**Watch and alert: design (2026-12-18)**

Every M8 module is built, so M7 comes next, as agreed. Its first part is
standing rules and alerts inside the app; nothing in it needs a sign-in.

- **What already exists.** Watching an item, "since you last looked" from
  the change journal, cases with STIX and MISP export, CSV for lists.
- **Rules read the change journal.** Every change a source makes worth
  noting is already journaled, with its source, its significance and
  whether it came from a sample. A rule reads only changes from live or
  cached fetches: **a sample never raises an alert**. Rules are data, have
  versions, and are listed on the Methods page. Five to start:
  1. **Something I watch** (on): a change to a watched item, or one naming
     it (a leak-site claim naming a watched domain).
  2. **A word I watch** (on once a word is added): a change whose subject or
     summary holds the word, as a whole word in any case: "Mitel",
     "Tomcat", a company's name.
  3. **Newly exploited** (off): every addition to CISA's exploited list and
     every CVE record whose exploitation turns active. From 10 to 18
     December 2026 CISA added 38: about five a day, too many to be on by
     default. Watching a vendor's name with rule 2 is the narrow form.
  4. **Space weather warning** (on): a NOAA scale rising to level 3 or more
     (G3, S3, R3), or a NOAA alert at that level.
  5. **A finding** (on): a new fusion finding from live data, with the
     kinds of evidence it was made from.
- **Grouped, not repeated.** An alert holds what one rule found for one
  thing (the watched item, the word, the finding) within six hours. When
  CISA added eight Mitel vulnerabilities on 18 December 2026, a watch on
  "Mitel" makes one alert with eight entries, not eight alerts. A match
  after six hours starts a new alert.
- **Each entry says where it came from.** Its summary as journaled, its
  source, its data time and when it was fetched, and a link to the item.
- **In the app.** An Alerts screen, newest first, unread marked, with the
  rules and their switches beside them. The count of unread alerts shows
  in the navigation.
- **Beyond the app, later.** A webhook needs an address you choose and
  that host allowed; email needs a mail account's sign-in in the
  environment settings. Both wait for you.
- **Tested on a real change.** CISA's list as bundled is of 10 December;
  its copy of 18 December 2026 is kept as a test fixture and served as a
  live fetch. Between them: 38 additions, 2 entries removed and 2 changed.
  A watch on "Mitel" fires one alert with eight entries; the bundled
  samples alone fire nothing.

**Built, part 1 (2026-12-18): alerts**

- **Rules.** `packages/analysis/src/alerts.ts` holds the five rules as data,
  each with a version, what it fires on, how it works and why it is on or
  off at first; the Methods page and the Alerts screen show that text.
  Matching is pure: a change from a sample matches nothing, and a change
  goes to the first rule it meets, so it never shows twice. A word matches
  as a whole word or phrase in any case ("Mitel" is not "Mitelco"), and
  never joins records.
- **Reading.** `apps/server/src/alerts.ts` reads the journal after every
  collection run, from a cursor kept in user.db (the change's ID and time,
  so a rebuilt intel.db is noticed and the rules start again from its
  newest change). It reads the fusion findings at most every ten minutes;
  each finding alerts once, and one whose newest evidence was obtained
  before the rules first started is taken as known. A finding with a
  sample among its counted evidence never alerts.
- **Keeping.** user.db v4: the rules' switches, the watched words, the
  alerts and their entries, and the findings already seen. An entry keeps
  its summary, source, data time (the run's) and fetch time, so it
  survives a rebuild of intel.db. An alert holds one rule's matches for one
  thing within six hours of its first entry; a new entry marks it unread.
- **Screen.** Alerts, after the Brief in the navigation, with the unread
  count beside it (a dot on the phone's More). Each alert shows its level,
  its rule, its entries with the CVE number or name that tells them apart,
  and each entry's source, data time and fetch time. The words and the
  rules' switches sit beside the alerts.
- **Tested on a real change.** CISA's catalog as fetched at 20:42 UTC on
  18 December 2026 is kept as a test fixture (213 KB gzipped, its hash and
  headers beside it) and served as a live fetch after the bundled sample of
  10 December: a watch on "Mitel" makes one alert with exactly the eight
  Mitel CVEs; with "Newly exploited" on and one of them watched, the 38
  additions split 1, 7 and 30 across the three rules; every rule on over
  the whole journal of the bundled samples fires nothing. The browser test
  shows the server's own output for that change, kept by the server test
  as a file snapshot, so the two cannot drift.
- **Not yet.** Webhook and email delivery wait for the account holder: a
  webhook needs an address and its host allowed, email a mail account's
  sign-in in the environment settings. Exports of the brief (web page,
  Markdown, PDF) and STIX, MISP and CSV across all domains are next.

**Built, part 2 (2026-12-18): brief export**

- **One document, two forms.** `apps/server/src/brief-export.ts` builds the
  brief once from the same functions as the screen (posture, unread alerts,
  needs attention, since you last looked, next 48 hours, trends) and writes
  it as Markdown or as a web page. Every statement carries its source, how
  it was obtained (stored sample, live, collected earlier) and its data
  time; a stale one says so. The page opens by saying when every source is
  a stored sample. It ends with a table of every source it cites: provider,
  how and when it was obtained, licence and credit, from the sources' own
  manifests.
- **Readable offline, safe to open.** The web page holds its own style and
  runs no script, has no images and loads nothing; its policy forbids
  anything else, both as a header and inside the file, so a saved copy is
  held to it too. The sources' words are escaped in both forms: a title
  cannot become a link or a heading.
- **PDF by printing.** The "Save brief" menu prints the web page from a
  hidden frame, so the browser's print dialog offers "Save as PDF" (A4,
  entries kept whole across pages). No PDF library is added. The web page
  and Markdown are downloads, named with the time they were made.
- **Tested.** The server test makes the brief from every bundled sample and
  checks each section, that every "Sources" line names how and when, that
  every source named is in the table with its licence, and the page's
  policy and its nonce. The browser test downloads both files from the
  menu, checks that PDF opens the print dialog on the brief and not on the
  screen, and prints the page to A4. Making the brief records no visit, so
  "since you last looked" is not reset by it.

**Built, part 3 (2026-12-18): STIX, MISP and CSV across all domains**

- **Everything pinned goes out.** Before, a case exported its cyber objects
  and listed the rest as skipped. Now every item goes, in one of two ways,
  and the case says which for each ("goes to STIX and MISP as a note").
- **As an object, where the standard has one.**
  - STIX 2.1: a country as a `location`; a company as an organisation
    `identity` with its LEI as an external reference; an individual or
    entity on a sanctions list as an `identity`; a file hash as a `file`
    observable, its ID made from the hash so two exports agree.
  - MISP: `geolocation`, `legal-entity`, `organization`, `person`,
    `coin-address` and `ais` objects, from MISP's own templates (CC0); a
    file hash as an md5, sha1 or sha256 attribute, never marked for
    detection.
  - A person on a list keeps only the name, other names and the listing:
    no date of birth, document number or address, as agreed.
- **As a note, where it has none.** A satellite, a launch, an advisory, a
  space-weather scale, a breach, a leak-site group and a ship in STIX go as
  a STIX `note` on the case, or a MISP `annotation` object. Each carries
  its identifier as the register gives it (catalogue number or COSPAR ID,
  Launch Library ID, CISA ID, IMO number, the list and entry) and its
  sources, and says it is a note because the standard has no object for
  it. A ship goes to MISP's `ais` object only when it was pinned by its
  MMSI, which the template needs; one pinned by IMO number is an annotation.
- **CSV.** One row per item: kind, ID, label, register ID, summary, note,
  pin time, sources, how each was obtained, data times, fetch time, raw
  hash, and how it goes to STIX and MISP. A cell that a spreadsheet would
  run as a formula is quoted.
- **Lists.** The Geo country list (one row per country and signal), the
  launches and the close approaches gained the CSV and JSON menu the other
  lists have. The sanctions panel's recent listings did not: it holds only
  the newest three per list, too few to be worth a file.
- **Tested.** The server test pins one item of every kind and checks every
  STIX object against the OASIS schemas (`location` added to the held
  copy), every MISP object against its template and every attribute's type
  and category against MISP's own table (from PyMISP, BSD-2), and the CSV
  row by row. The browser test pins a satellite, a ship on the EU list, a
  company and a country, reads each item's export line and the note count,
  and downloads the CSV; it and the Geo and Space tests download the new
  list files.
- **Not yet.** Webhook and email delivery of alerts wait for the account
  holder. M7 is otherwise built; M9 comes next.

### M8 · All-source modules

Independent modules on a stable core. Order by your interest.

| Module | Contents |
|---|---|
| Radar finder | Radar locations from the interference reports inside Sentinel-1 products. Cheap: each report is a small file from an open bucket, with no image processing. A good first module. |
| Own receiver | Adapters for aircraft, ships, aircraft data messages, packet radio, weather-satellite images, spectrum sweeps |
| Military and government aircraft | Identification by transponder address from maintained registries, not names |
| Ships | Regional live AIS (Baltic, Norway), historical archives, vessels that go dark. No free global live feed exists, and the map will say where coverage ends. Ownership lookups link out, because the registries forbid automation. |
| Imagery | Before/after change detection on free optical imagery, night lights, daily global imagery |
| Signatures | Radiation monitoring networks, additional seismic catalogues with event types |
| Financial | Legal-entity and ownership registries, sanctions pivots, public ledgers |
| Social | Keyword monitors on open networks (Bluesky, Mastodon), used for detection and corroboration. Telegram is manual only: its terms prohibit automated reading. |
| Propagation | Others' measurements of HF propagation as independent evidence of space-weather effects |

Each module is done when it has real samples, contract tests, a Sources entry,
a Methods entry and at least one fusion rule that uses it.

**Order (2026-12-17).** You left the order open, so it follows what this
environment's network reaches today, then what fusion gains most:

1. **Radar finder.** The Sentinel-1 bucket on AWS answers anonymous
   requests, and it is reachable now.
2. **Military and government aircraft.** adsb.lol, already used for GNSS,
   lists aircraft its database flags as military; registries are on GitHub.
3. **Imagery.** Sentinel-2 images on AWS, also reachable, for before and
   after views of a finding's place. Night lights need a NASA login.
   You asked (2026-12-17) for imagery as current as free sources allow,
   working without a receiver, and on a desktop install also from your own
   RTL-SDR. Measured that day: GOES-East, GOES-West and Himawari-9 full-disk
   images every 10 minutes on AWS (24 MB for one infrared band; 368 MB for
   all sixteen), and
   Sentinel-2 true-colour tiles (200 to 320 MB each, cloud-optimised, so
   a crop reads only its part: 2 to 6 MB) are reachable; NASA's daily global imagery (GIBS)
   and the Sentinel-2 search service are not yet allowed. Meteosat, for
   Europe, Africa and the Middle East, needs the EUMETSAT account you have
   made. How it signs in changed on 2 December 2026, so the key pair first
   planned here is not used: see "Meteosat: access" at the end of M8. From your own
   receiver: images a decoder such as SatDump saves from Meteor-M passes,
   read from its folder, so Tesserae never drives the radio.
4. **Ships, signatures (radiation), social, propagation, financial.** Each
   needs a host allowed first, asked for when its module starts, with the
   refused request as evidence.
5. **Own receiver.** Adapters for formats the modules above already read
   (readsb's aircraft JSON is the adsb.lol format), with samples from public
   feeds in the same formats.

**Radar finder: design (2026-12-17)**

What the data is, measured before building:

- Each Sentinel-1 GRD product on the bucket `sentinel-s1-l1c` is stored
  unpacked, so its interference report (`annotation/rfi/rfi-*.xml`, 14 to
  42 KB per polarisation) and its footprint (`preview/map-overlay.kml`,
  1 KB) can be read without the image (about 1 GB). On 15 Dec 2026 there
  were 897 IW products; reading them took 140 s and reduced to 190 KB.
  The reports exist from early 2022 (none in Sept 2021, present from
  Jan 2022).
- **What counts as heard:** ESA's processor's own flag, `rfiDetected`, in
  each noise measurement (per sub-swath, every 5.5 s, about 37 km along
  track). No threshold is invented here. The two polarisations are merged.
  On 15 Dec 2026, 638 of 16,724 measurements were flagged.
- **Where:** a measurement stands for its sub-swath (about 85 km across)
  from midway to the previous measurement to midway to the next. It is
  placed by interpolating the footprint's corners by time and sub-swath:
  checked against ESA's geolocation grid, within 2 km at 9 points. A strong
  transmitter can also be heard from outside the strip, through the
  antenna's side lobes. So a strip says where something may be, not where
  it is; strips from other passes narrow it.
- **Kept:** per UTC day, every product's footprint and its noise
  measurements (swath, time, which polarisations flagged it, ESA's power
  to three figures), about 100 KB a day gzipped, for 62 days. Placement on
  H3 cells of resolution 4 (about 45 km across, near the precision the
  strips allow) is done when read, versioned apart from the reduction, so
  a better placement needs no new capture.
- **Never named:** the band near 5.405 GHz is allocated to radar as well
  as Earth observation, and lies between two bands of wireless networks.
  The layer says "radar interference heard by Sentinel-1", never what made
  it.
- **Base rate:** for each cell, the passes that measured it and the passes
  that heard something, over the 30 days before. A cell heard on most
  passes holds a fixed transmitter; a cell heard now that was quiet on many
  passes before is new.
- **Checked on a documented case:** German Patriot units deployed near
  Zamość, Poland, from late January 2023. Sentinel-1A measured within 15 km
  of the town on 13 passes from 4 Dec 2022 to 21 Jan 2023 and heard
  interference on 2 of them. From 24 Jan to 19 Feb it heard interference on
  4 of 9, the first on 26 Jan, over the town itself. GDELT placed no news
  event within 50 km of Zamość from 15 to 27 Jan 2023 (Warsaw had 316 on
  23 Jan alone), so news cannot corroborate a deployment like this one.

**Built, part 1 (2026-12-17): the source and the map layer.**

- `sentinel1-rfi` reads one UTC day: the bucket's listing for the day, then
  each IW product's footprint and interference reports, six at a time,
  about 2,600 small files in a minute or two. The egress gateway now
  reserves each request's slot before it waits, so requests made together
  still keep their host's interval.
- Past days are captured with `pnpm capture sentinel1-rfi reports --day
  YYYY-MM-DD` (from 1 Jan 2022). Such a capture records the day it asked
  for, and its recency is judged at the end of that day, not when it was
  fetched. `--keep-history N` keeps N earlier captures.
- Bundled: 31 UTC days, 15 Nov to 15 Dec 2026, 3.4 MB. A footprint across
  the antimeridian is written with longitudes past 180 (181.27 seen on
  18 Nov); it is wrapped when read.
- Checked against a separate Python reading of the bucket for 15 to
  17 Nov: the same products and flagged measurements, one measurement in
  about 18,000 apart at a rounding step. A separate Python placement of the
  30 bundled days agrees on 5,858 of the 5,871 cells drawn (13 differ
  either way, at a strip's edge) and on 1,107 of the 1,115 heard on half or
  more of their passes.
- The layer, off at first, covers the newest 30 days held: 116,173 cells
  measured, 5,871 heard on two or more passes, 1,115 of them on half or
  more of four or more. The 8,179 heard once are counted in its notes, not
  drawn. A faint tint marks every cell measured, so blank reads as not
  measured. The cells heard most are over Donbas, south-east Turkey and the
  Gulf off Bahrain, each heard on every pass.
- Cost: placing 30 days takes about 3 s, the outline of the cells measured
  about 1 s. Both are made in slices of at most a quarter of a second,
  between requests, once the Map screen opens, so the server never stops
  answering; the response is about 3.9 MB, 0.4 MB compressed.

**What the data say about a rule.** Over the bundled month, on each day
with 25 or more days held before it, a pass heard about 120 to 140 groups of
touching cells a day worldwide (124 to 139 from 10 to 15 December 2026)
where each cell had been measured on four or more passes in the 30 days
before and heard on none. New interference alone is common: a pass listens
over a place for well under a minute every few days, so a transmitter that
is on only sometimes looks new whenever a pass catches it. The rule needs a
second, independent kind of evidence near it.

**Built, part 2 (2026-12-17): the rule "New radar interference", version 1.**

- Anchor (signals): on the 3 newest UTC days held, the cells a pass heard
  where at least 4 passes held in the 30 days before measured each cell and
  heard none there, grouped where they touch. Its timing says it may have
  begun any time after the last quiet pass; its base rate says how many
  passes were quiet, and whether later passes held heard it again.
- Supports, both published, so a finding has two kinds at most:
  - a news surge within 50 km of the group's centre in the 24 hours from
    12 hours before the pass, by the explosion rule's test (at least 20,
    and 3 times the most in any 24 hours of the 7 days before);
  - an event UCDP places exactly within 50 km, dated the day of the pass or
    the day before, unless UCDP placed events within 50 km on more than one
    day in ten of the 30 days before: near a front, fighting is routine.
- 50 km, not the 25 km of explosions: cells are about 45 km across, a
  strong transmitter is heard through the antenna's side lobes from beyond
  its strip, and GDELT places events at towns.
- A finding reads "New radar interference, India", never what transmitted.
- A replay keeps only the products near its place: those that started
  within two hours either side of when Sentinel-1 passes over its longitude
  (06:00 and 18:00 local solar time; on every product of the bundled month,
  within 1.3 hours up to 60° of latitude) and whose footprint comes within
  the distance. A cell further out was measured by passes that were not
  kept, so it is not judged. The SHA-256 of every file kept is listed.
- Cost: finding the groups on 3 days takes about 0.3 s once the days are
  placed, and placing (about 3.5 s for the bundled month) is shared with
  the map layer.

**Results on captured history.**

- Strikes and fire across the India–Pakistan border near Jammu, 7 May 2025
  (replay `india-pakistan-2025`): Sentinel-1A passed at 00:59 UTC, about
  five hours after the strikes began, and heard interference in 4 touching
  cells (about 7,900 km², centred at 32.9° N, 75.1° E) where each had been
  measured on at least 5 passes in the 30 days before and heard none. Within
  50 km of that centre, 488 news-coded conflict events in the 24 hours from
  12 hours before the pass, against at most 96 (typically 78) in any 24 hours
  of the 7 days before: a finding of two kinds, signals and published. A
  separate Python script over GDELT rows fetched apart from the capture gave
  the same counts. A wider read, 200 km round, found the same pass heard
  3 new cells by Bandipora, about 170 km north, with 53 events against at
  most 25: no surge there, so no finding. The replay holds no UCDP events,
  so the second support is not tried. Three of GDELT's 1,057 files for those days are not published
  (HTTP 404): one in the 24 hours judged, which can only lower its count,
  and two in the days before, each 1 of 96 in its day.
- Control: new radar interference on the Dutch coast by Haarlem, 14 Dec 2026
  (`control-haarlem-2026`): Sentinel-1D at 17:24 UTC heard interference in
  2 cells where at least 19 passes before heard none, and in one more cell
  just south. Within 50 km, 3 news-coded conflict events (Amsterdam is
  35 km away) and none for the other cell, against the 20 a surge needs: no
  finding, as expected. The separate script counted 3 as well, against 4 to
  15 a day in the week before.
- What it takes: the rule reads a month of radar interference placed on the
  ground. The server places it from start, a day at a time between
  requests (it answered a health check within 26 ms throughout), so the
  first brief does not wait about 5 s for it. A day held in a new store is
  known by what it holds, so it is not placed again.

**Military and government aircraft: design (2026-12-17)**

What the data is, measured before building:

- adsb.lol's database flags an aircraft as military by its 24-bit ICAO
  address (`dbFlags` bit 1), from its maintainers' own lists. The flag is
  theirs: a flag, not a verdict. Some military aircraft are not flagged,
  and some flown for an air force by contractors are.
- **Two sources, one identity.** The live list (`/v2/mil`, about 420
  aircraft) says what is heard now; the daily archive, already read for
  GNSS, says where every flagged aircraft flew over a whole UTC day. Both
  name an aircraft by its address. The state of registry is read from the
  address's ICAO block (Annex 10, Volume III; 205 blocks, the smallest that
  holds it), never from a callsign, a registration or a name. A callsign is
  what the crew set: shown as broadcast, never used to identify.
- **Left out:** any aircraft whose owner joined the FAA's LADD or PIA
  programme (`dbFlags` 8 or 4), even when flagged military, and traffic
  known only by a non-ICAO address (the archive's `~`), which cannot be
  flagged. No aircraft that is not flagged military is kept by address.
- **Kept from the archive:** each flagged aircraft's address, registration,
  type and the database's description of it, and its visits: the H3 cells
  of resolution 3 (about 120 km across) it was airborne in, with the
  seconds it entered and left each, placed at most once a minute by any
  kind of position. Multilateration counts: many military aircraft carry
  no ADS-B accuracy at all. A visit ends when the aircraft lands or goes
  unheard for 10 minutes, so it is never counted in hours it spent on the
  ground: the first reduction let a trainer's day of sorties from one base
  run as one visit from 01:24 to 23:13 UTC. Airborne trace points are at
  most about 35 s apart in 99 of 100. Beside them, every aircraft heard airborne,
  counted per cell and six-hour block, so a change in coverage can be told
  from a change in what flies.
- **A count is a floor.** Many military aircraft fly with transponders
  silent, or where no volunteer receiver hears them.

**The rule "Military aircraft gathering", version 1.**

- Anchor (signals): on the 2 newest UTC days held, a cell and six-hour
  block where at least 8 flagged aircraft were heard, and at least 3 times
  the most heard in that cell and block on any of the 7 days before, grouped
  where cells touch in the same block. Not judged without 7 days before.
- **Coverage, not aircraft:** when the other aircraft heard in the cell
  rose too (more than 1.5 times their median over the 7 days before, and by
  more than 10), a new receiver is the likelier cause: counted as a change
  of coverage, not a gathering.
- Supports, both published: a news surge within 150 km of the gathering's
  centre, from 6 hours before its first aircraft, by the explosion rule's
  test; and an event UCDP places within 150 km on the day or the day
  before, unless fighting there is routine (more than one day in ten of
  the 30 before). 150 km: cells are about 120 km across, and aircraft on
  watch orbit away from what they watch.
- A finding reads "Military aircraft gathering, Poland": the place by
  country, the aircraft by count, type and state of registry; never a
  mission or a purpose.

**Built, part 3 (2026-12-17): military aircraft by address, two map layers
and the rule "Military aircraft gathering", version 1.**

- The archive day's reduction (military rule version 2) keeps the flagged
  aircraft with their visits, beside its GNSS counts; the same capture
  reads both. A new source, `adsb-mil`, reads adsb.lol's live list.
- Map: "Military aircraft now" (rings, one per aircraft with a recent
  position) and "Military aircraft, by day" (grey cells in 3 steps: 1 to
  4, 5 to 19, 20 or more; tinted where any aircraft was heard). Both off at
  first, neither raised in the brief on its own.
- A rule that had nothing to examine says why, on the Fusion screen and on
  a replay's card: for this rule, the most flagged aircraft any cell held
  in six hours on the days examined, and where.
- The archive source is now called "Aircraft archive, by day": it feeds
  GNSS and military aircraft alike.

**Results on captured history.**

- **A weekly cycle.** Flagged aircraft kept per day, 1 to 15 December
  2026: 2,751, 2,945, 2,646, 2,189, 872 (Saturday), 751, 2,199, 2,773,
  2,889, 2,917, 2,487, 789 (Saturday), 672, 2,009, 2,716. Weekends carry
  about a third of weekday traffic. Comparing with the most on any of the 7
  days before, never the mean, keeps a Monday from looking like a gathering
  after a quiet Sunday. 0 to 3 a day were left out for privacy.
- **Thresholds set by how often the anchor starts on ordinary days**, over
  8 to 15 December, before any replay was run: at least 5 aircraft and 3
  times, about 6 a day; **at least 8 and 3 times, 10 cell-blocks in 8
  days, in 9 groups**: trainers at Del Rio (12 against 1), four groups of
  Pilatus PC-21s off south-east Spain and over the Gulf (9 to 11 against
  1 to 3), mixed types over South Carolina, a group over Oklahoma, airliner types
  flagged military off Florida (two touching cells, 8 and 13 against 2 and
  3) and transports over the Ionian Sea (8 against 2); at least 10, 5; at
  least 15 or 20, none. 8 and 3 it is: about one a day worldwide, enough to
  look at, and none of them a coverage change. A separate Python script
  and Tesserae agree on every count: 2,771 cell-blocks judged, 2,761 usual,
  none put down to coverage. The scan over 15 days takes 41 ms.
- **Bundled:** 9 days, 7 to 15 December (3.2 MB), so the 2 newest days
  have their 7 days before. On 14 and 15 December, 796 cell-blocks held 8
  or more flagged aircraft, 795 usual; the one left, over the Ionian Sea,
  is examined, and no news surge can be judged: one 15-minute file of news
  is bundled.
- **The daily layer, 15 December**, checked by a separate script: 2,716
  aircraft kept of 2,717 flagged, in 2,137 cells (1,382 with 1 to 4, 624
  with 5 to 19, 131 with 20 or more), 5,830 cells with any aircraft heard.
  The busiest, 133 over the Florida panhandle: T-6 trainers 71, AW119
  helicopters 30, by the database's types.
- **Replay, Russian drones over Poland, 9 to 10 September 2025: missed.**
  Within 300 km of Lublin, 31, 24, 21, 18, 12, 9, 24, 21 and 17 flagged
  aircraft a day from 2 to 10 September; that night only six were heard, by
  their address blocks: an A330 registered in the Netherlands, a Saab 340
  and a W-3 helicopter in Poland, a Gulfstream in Turkey (before the
  incursion), an H-60 in the United States, and an A319 in Hungary on the
  10th. The fighters that met
  the drones were not heard. No cell held more than 5 in any six hours:
  even at 3 aircraft the rule finds nothing unusual. News did surge, by a
  separate count of GDELT rows within 150 km and 24 hours from 6 hours
  before: Lublin 120 against at most 9 a day before, Warsaw 386 against at
  most 63; Rzeszów 88 against 35, short of 3 times. A gathering seen in
  aircraft that announce themselves is not how an air defence response
  shows. Kept as a miss; the thresholds were not changed for it.
- **Control, Del Rio, 8 December 2026: as expected.** Twelve trainers
  (T-38 8, T-6 4) between 00:00 and 06:00 UTC against at most 1 before
  start the rule; 1 news-coded event within 150 km against at most 11 a day
  before, and no UCDP event held: no finding.
- **What the rule can and cannot see.** It sees training surges, exercises
  and deployments flown with transponders on, where volunteer receivers
  listen. It cannot see what flies silent, and much of what matters does.
  Its anchor is a signal to look at; a finding needs reported conflict
  beside it.

**Imagery: design (2026-12-17)**

What the data is, measured before building:

- **Three geostationary satellites on AWS, anonymous and reachable now.**
  GOES-East (GOES-19, 75.2° W) and GOES-West (GOES-18, 137.2° W) on
  `noaa-goes19` and `noaa-goes18`; Himawari-9 (140.7° E) on
  `noaa-himawari9`. Each scans the whole disk it sees every 10 minutes.
- **One band: clean infrared, 10.3 µm (GOES band 13) and 10.4 µm
  (Himawari band 13).** It shows cloud by night as by day, colder meaning
  higher, and it is the band the three satellites share. Each full disk
  is 24 MB at 2 km: one NetCDF-4 file for GOES (5,424 square, brightness
  temperature as 12-bit counts with a scale and offset), ten bzip2
  segments in JMA's Himawari Standard Data format for Himawari (5,500
  square, counts calibrated to radiance, then by Planck's law and JMA's
  correction to brightness temperature). True colour is not fetched
  continuously: the GOES red band alone is 425 MB a scan.
- **How fresh.** The GOES file for a scan starting at 17:50 UTC was on AWS
  at 18:00:21, about 25 seconds after the scan ended; Himawari's last
  segment for 17:50 arrived at 18:04:39. A scan takes about 9.5 minutes,
  north to south, so each image has a time range, not one time.
- **Reading them here.** The GOES file decodes with h5wasm (HDF5 built
  for WebAssembly) in 0.4 s; jsfive read the pixels but not the
  attributes, which GOES stores densely. Himawari's segments decode with
  seek-bzip in 5.6 s for all ten. Both run in Node, with no native code.
- **Checked independently.** pyproj (PROJ 9.8) reproduces the GOES
  product guide's worked example exactly (x −0.024052, y 0.095340 rad:
  33.846162° N, 84.690932° W); Tesserae's own projection code is tested
  against it and against pyproj for Himawari's grid. The GOES file states
  its own minimum and maximum brightness temperature (186.9 K and
  330.4 K for 17:50 UTC), which the decoder must reproduce. Himawari's
  navigation correction block was zero in the file read.
- **Space is not cloud.** Himawari's scan reaches past the Earth's edge,
  and those pixels read 70 to 170 K, colder than any cloud. They are
  removed by geometry: a pixel is kept only if its line of sight meets the
  Earth.
- **Coverage.** Within 80° of looking straight down, the three together
  see the equator from about 69° E eastward to about 4° W, and less of it
  further north and south. Europe, Africa, the Middle East and Central
  Asia are not covered: that needs Meteosat (0° and
  45.5° E), for which EUMETSAT's hourly images are free under CC BY 4.0
  and need your EUMETSAT sign-in (see "Meteosat: access" at the end of M8).

**What is stored.** One image per scan per satellite: brightness
temperature in 8 bits, 170 to 340 K in steps of 0.67 K (0 means no data),
averaged 2 by 2 to 4 km, as a greyscale PNG (2.7 MB) whose text chunk
carries the satellite, band, scan start and end, the source file names,
the navigation (scan angle of the first pixel and the step, the
satellite's longitude and height, the Earth's radii, and which axis
sweeps) and counts of pixels kept and clamped. The PNG opens in any viewer
and is the whole record. Bundled samples are reduced again to 8 km (about
0.8 MB each).

**How often, and how much.** Every 30 minutes by default: about 1.2 GB a
day downloaded per satellite, 3.5 GB for all three; every 10 minutes is a
setting and triples that. The newest 12 images of each are kept (6 hours,
for a loop), about 100 MB; older images are deleted and their runs stay in
the ledger.

**What the app shows.**

1. **Imagery screen, "Earth now".** One disc per satellite, the newest
   scan, grey with cold cloud white, coastlines and a graticule drawn over
   it in the satellite's own view; its scan time and age above it; the
   temperature under the pointer (for example "−52 °C at the cloud top"),
   with the 0.67 K step stated. A loop of the held scans.
2. **Map layer, "Clouds now (infrared)".** One mosaic of the three,
   built by the server on a 0.1° latitude and longitude grid: each point
   takes the satellite that sees it most directly, within 80° of straight
   down. The browser draws it in the map's projection. Where each
   satellite's part begins is marked with its scan time, and the gap over
   Europe, Africa and the Middle East is labelled as a gap, not left blank.
3. **At a finding's place.** The infrared at the place at the finding's
   time, from the AWS archives (GOES from 2017, Himawari-9 from 2022),
   and, where thermal satellites saw no fire, whether cold cloud stood over
   the place when they passed: a reason absence was not evidence. The
   replays with fires (Bandar Abbas, Toropets) are in the Meteosat gap, so
   this waits for Meteosat.
4. **Sentinel-2 latest look.** Designed 2026-12-17, after reading the
   open archive (the `sentinel-cogs` bucket on AWS, Element 84's
   cloud-optimised copy of ESA's level-2A products):
   - **Tiles.** Sentinel-2 cuts the Earth into tiles of 109.8 km square on
     the UTM grid, named by the military grid (MGRS): `40RDR` holds
     Shahid Rajaee port. A place's tile is computed, then confirmed by
     listing the bucket's folder for it; the tile's own file gives its
     exact corner, which is not always a round number.
   - **Scenes.** Folders are listed by month (`…/40/R/DR/2025/4/`). Each
     scene's `tileinfo_metadata.json` (1 KB) gives the crossing time and
     the share of the tile with data. Its cloud figure read 0.0 for every
     scene tried, cloudy ones included, so it is not used. Instead, ESA's
     scene classification (`SCL.tif`, 20 m, about 10 KB a block) is read
     over the view itself: the share of the view with data, and the share
     under cloud, thin cirrus or cloud shadow. Two products of the same
     pass (a reprocessing, or a pass split in two) are shown once: the one
     with more data over the view, then the newer processing.
   - **Picture.** The true-colour file (`TCI.tif`, 200 to 320 MB a tile)
     is tiled in 1,024-pixel blocks with overviews at 20, 40 and 80 m. A
     view reads the file's header (64 KB) and the one to four blocks it
     needs: 2 to 6 MB at 10 m (a busy port compresses poorly), about
     1.7 MB at 20 m. Views are 5.12 km across at 10 m, 10.24 km
     at 20 m and 20.48 km at 40 m, all 512 pixels square, centred on the
     place, kept north-up on the UTM grid (the angle to true north is
     stated). Colours are ESA's; a "brighten" switch changes only the
     display, and says so. Where a scene has no data the view is hatched.
   - **Choosing.** A scene is clear over the view when it has data for at
     least 98% of it and cloud or shadow over at most 5%. At a time (a
     finding's): the newest clear scene before it; the first scene after
     it that saw the view, whatever the classification says, since it
     calls smoke cloud; and the first clear scene after, if later.
     Without a time: the newest clear scene and the clear one before it.
     If none is clear, the least obscured, saying so.
   - **Privacy.** Reading the bucket tells Amazon Web Services which tile,
     and which blocks of it, are read: roughly which place is looked at.
     It is a lookup service: asked only when a person asks, never while
     local-only is on, and shown, not stored (kept in memory for the
     session).
   - **Without the internet.** The replays with a visible event (Beirut
     2020, Toropets 2024, Bandar Abbas 2025) carry a stored look, before
     and after, made by the same code from the bucket and marked as
     stored. The listings, tile information and classification blocks are
     kept as captured; the pictures are kept as the 512-pixel crops the
     code made from them, with the SHA-256 of every block read.
   - **Checked independently.** UTM and grid letters against pyproj and
     the `mgrs` library; block decoding against tifffile, from the same
     bytes.
   - **Credit.** "Contains modified Copernicus Sentinel data [year]",
     processed by ESA, read from the open archive on AWS.

**Honesty, specifically.**

- Brightness temperature is what the satellite measures, not the air
  temperature. Cold means high cloud top, usually; thin cirrus reads
  warmer than its height.
- Cloud appears shifted away from the satellite by its height times the
  tangent of the viewing angle: a 10 km cloud top seen at 60° is drawn
  about 17 km from where it is. Shown wherever a place is read.
- Each image says which satellite, which scan, and that it was reduced
  (averaged 2 by 2 and coded in 0.67 K steps), with the credit each
  provider asks for: NOAA for GOES, NOAA and JMA for Himawari, marked as
  modified, with no claim of endorsement.

**From your own receiver (desktop).** SatDump, or any decoder you run,
saves images from Meteor-M passes (LRPT, 137 MHz, an RTL-SDR and a V
dipole are enough) into a folder. Tesserae reads that folder: the image,
the satellite, the pass time, and SatDump's projection where it writes
one. It never drives the radio. The pass planner already predicts the
passes.

**Order.** (1) the three geostationary sources, decoders and samples;
(2) the Imagery screen and the map layer; (3) Sentinel-2 latest look;
(4) ask for the GIBS, Sentinel-2 search and EUMETSAT hosts, with the
refused requests as evidence, then Meteosat with your key in the
environment settings, then the receiver folder; (5) cloud at a finding's
place, with the Bandar Abbas and Toropets replays.

**Built, part 4 (2026-12-17): geostationary infrared, the Imagery screen
and the cloud layer.** Steps (1) and (2).

- Sources `goes-west-ir`, `goes-east-ir` and `himawari-ir`, fetched every
  30 minutes. An endpoint can now keep the bodies of only its newest
  fetches (`keepBodies`: 12 here); older bodies are deleted from the raw
  store unless something else refers to them, and their runs stay in the
  ledger.
- Checked against independent readers written in Python from the format
  documents: GOES-East's stored codes are the same for all 5,764,197
  pixels; for Himawari, the same 2,381,244 pixels cleared and 5,787,288
  stored, 24 codes one step apart and none further. Over 18,328 places
  both Himawari and GOES-West see within 60°, Himawari minus GOES-West is
  0.06 K at the median (−0.21 K mean, the scans 3 minutes apart in places).
  GOES's own statistics agree within one count; the navigation agrees
  with pyproj.
- The server makes the mosaic (1.5 s) when it starts and when a newer scan
  arrives. It covers 71.7% of the Earth's surface; an independent Monte
  Carlo estimate gave 71.8%.
- The Imagery screen as designed, with two changes: the circle at 80° from
  straight down is drawn instead of a graticule, since it marks where the
  map stops using that satellite; and the loop fills only while collecting,
  since the samples hold one scan each. Readings under the pointer are
  checked in the browser tests against the same stored image decoded in
  Node, which checks the browser's own image decoding.
- The map layer as designed. The browser inverts Equal Earth row by row
  (tested against d3 to 10⁻⁹ degrees), draws the whole map at twice its
  size, and redraws the part in view at the screen's resolution when
  zoomed. Cloud is one slate ink, stronger as it gets colder; where no
  satellite sees is dotted and labelled, distinct from the hatch of
  disputed areas.
- Next: (3), then (4).

**Built, part 5 (2026-12-17): Sentinel-2 at a place.** Step (3).

- Source `sentinel2-look`, a lookup service. A TIFF reader for the
  archive's files (classic and BigTIFF, Deflate, horizontal differencing,
  tiled, with their GeoTIFF position) and UTM with the military grid in
  `core`. Checked against tifffile from the same bytes (every decoded
  block identical) and against pyproj and `mgrs` at 400 places (under a
  micrometre).
- The read is cut short: before a time, passes are read newest first until
  a clear one; after, oldest first until a clear one; at most six each
  side. Within a day the later product is read first. Bandar Abbas read 25
  requests and 18 MB for three pictures; Toropets, at 20 m, 27 requests
  and 4 MB.
- Two traps found in testing changed the rule. The classification called
  the smoke over Shahid Rajaee 99.9% cloud, so the first pass after is
  shown whatever it says. At Toropets on 16 September 2024 it called an
  11% stripe seen that is black in the picture (class 1, defective), so
  defective pixels count as not seen and that pass is passed over.
- The look page, as designed: pictures side by side (stacked on a phone),
  the place ringed, a 1, 2 or 4 km scale bar, the angle to true north, the
  pointer read on every picture at once (kept in view on a phone), the
  passes read in time order with the finding among them, and the notes.
  Offline it shows the three stored looks; live, another pass can be shown
  beside the chosen ones, and the width changed. A finding's detail panel
  links to its look.
- Next: (4).

**Own receiver: design (2026-12-17)**

What the data is, measured before building:

- A SatDump output folder holds `dataset.json` (satellite, rough time,
  products) and one folder per instrument. For Meteor-M over LRPT that is
  `MSU-MR/`: `product.cbor` and one 16-bit grey PNG per channel, 1568
  pixels across, eight lines per block. `product.cbor` carries the
  orbital elements, the time of every block (−1 where the signal dropped)
  and the projection settings SatDump used.
- Real folders: two Meteor-M2-3 passes over India (8 and 16 November 2023),
  published by carbform on GitHub under GPL-3.0, read field by field (a
  CBOR reader written here, identical to the `cbor2` library on both). 42%
  of the 16 November blocks have no time: the signal dropped twice.
- SatDump 1.2.2 (November 2024) is the stable release; 2.0 alphas, from
  mid-2026, change the product layout (per-channel depth and transform).
  No real 2.0 folder was found, so 2.0 products are recognised and their
  pictures shown, but not placed.
- SatDump cannot be run in the build environment. Its placement model
  (`normal_single_line`: SGP4, geodetic nadir, the inertial velocity as
  along-track, roll across the scan, the ray to the WGS-84 ellipsoid) and
  its time filter and line spreading are rewritten from its 1.2.2 source.
  SatDump's own projected picture of the 16 November pass, on its 9.8 km
  world grid, agrees with ours to within one grid cell.
- Against the coastline (the near-infrared channel, where sea is dark,
  correlated with land from the bundled 1:50m basemap, within 15 km of the
  coast, brightest 15% left out as cloud): with the settings stored in
  the products, coastlines in the pictures sit 7.1 km north and 2.5 km
  east (16 November) and 8.9 km north and 0.4 km east (8 November) of
  Natural Earth's. Each pass's two halves agree within 2.4 and 3.9 km.
  Natural Earth's 1:10m land gives the same within 0.4 km. SatDump has
  since changed this satellite's time offset from −0.8 s to 0 s; with its
  current settings the same passes sit 2.1 and 3.8 km off.

Design:

1. **Folder.** `TESSERAE_RECEIVER_DIR`, read only, files under it only
   (no link leaves it), two levels deep. Tesserae never drives the radio.
   Without the setting, the bundled sample alone is shown, marked.
2. **Placement.** As SatDump placed it, with the settings stored in the
   product; then the coastline check above on every pass with a visible
   or near-infrared channel. Where the check settles (enough clear coast,
   both halves within 4 km of each other, the best shift inside the
   search), the picture is moved by the measured amount and the page says
   so with the numbers; otherwise it says the placement is unchecked and
   that passes tested were up to 9 km off. Terrain is ignored.
3. **The pass page.** The picture north-up on a local grid (about 1.5 km
   a pixel), country lines drawn over it, the pointer giving the place
   and the time that place was seen; the footprint on a small map; the
   channels and the composite SatDump would make, aligned by time the way
   SatDump aligns them; the picture as received beside it; the lines
   received and missed; the satellite, its elements' age and the credit.
   Brightness is as decoded, not calibrated: no temperatures.
4. **Sample.** The 16 November pass, SatDump's files unchanged (3.5 MB),
   with the GPL-3.0 text and where it came from, marked as a sample.
5. **Later.** The pass on the main map, a finding's place seen by your
   receiver, SatDump 2.0 placement once a real 2.0 folder is available.

**Built, part 6 (2026-12-17): your own receiver.** Step (4), as designed
above, with these measured results and choices.

- Readers in `sources`: CBOR (every major type; checked against RFC 8949's
  examples and against `cbor2` on the real files), 16-bit PNG, SatDump's
  `dataset.json` and image products, its time filter and line spreading,
  and channel alignment (by time, never by a missing time). The pointing
  model is in `orbit` (`scan.ts`). Placing every pixel takes 2.7 s, so
  points are placed every 8 pixels on the first and last line of each
  block and the picture is warped between them (mean 29 m from placing
  each pixel, worst 350 m).
- The coastline check runs on the near-infrared channel (else channel 1
  or 3; never the thermal channels, whose land-and-sea contrast turns
  round at night) over the middle 70% of the swath, on 1.1 km cells, within
  about 11 km of a coast, searching 16 km each way. On the sample it reads
  7.0 km north and 2.0 km east, the two halves within 2.0 km of each other,
  and moves the picture back by that; correlation 0.61 as SatDump placed
  it, 0.73 after. The same pass moved 10 km south and 5 km west reads that
  much less, within a cell. Open sea does not settle.
- Blocks without a time on every channel are left out: on the sample they
  hold no picture (checked), and 141 of 254 blocks remain, in five
  stretches. A pixel missing on any channel of a composite is left out
  rather than shown in a false colour.
- The folder: read two levels deep; links are not followed (a linked pass
  folder, instrument folder or picture is refused, tested); only the
  folder's own name is shown, never its path; a pass is asked for by an id
  matched against the list, never by a path. Tesserae never writes there.
- Screens: a section "From a receiver" on Imagery, and a pass page at
  `/imagery/receiver`: the picture north-up on 1.5 km cells with country
  lines, the place and the second a point was seen under the pointer, the
  composites 2-2-1 and 3-2-1 and each channel, the pass as received, how
  it was placed with the numbers, what was received and lost, the
  elements' age, the ground seen on a small globe, notes and credit. On a
  phone the reading sits straight under the picture.
- Not yet: the pass on the main map and beside a finding, a thermal-only
  night pass checked another way, and SatDump 2.0 placement.

**Meteosat: access, checked 2026-12-17.** This replaces the key pair
planned in item 3 and step (4).

- **Sign-in changed on 2 December 2026.** EUMETSAT's data APIs moved to
  version 2: base URLs end `/2.0.0/`, and access is by a sign-in token
  sent as `Authorization: Bearer`. The access token lasts 8 hours, and the
  refresh token 30 days. They are renewed together at
  `https://user.eumetsat.int/cas/oauth2.0/accessToken` with
  `client_id=api-public-auth-code`. The first sign-in is in a browser
  (authorisation code with PKCE, redirect `https://api.eumetsat.int/cli`).
  The old consumer key and secret stop working at the end of January 2027.
  For your account, their page answers "Unable to get or create
  subscriptions for user".
- **So Tesserae will sign in the new way.** On your own computer, a
  "Connect EUMETSAT" step: you sign in at EUMETSAT, then paste the code it
  shows into Tesserae, never into a chat. Tesserae keeps the refresh token
  in `user.db` and renews it before it lapses. For a cloud session,
  `EUMETSAT_REFRESH_TOKEN` in the environment settings is the starting
  point. `user.eumetsat.int` is not yet an allowed host. Ask for it only
  once a renewal is refused.
- **Licences** (EUMETSAT Data Policy, amended 25 November 2025):
  - The hourly Level 1 SEVIRI and FCI scans are Core data: free to
    everyone under CC BY 4.0, at any time. Which scan of the hour counts
    is still to be confirmed.
  - Other scans at least an hour old need the free "Meteosat > 1 hr latency
    & Metop" licence. It allows any use, but not passing on the original
    numerical data.
  - Scans under an hour old need the "Meteosat < 1 hr latency" licence. For
    personal, educational or research use it is free and is accepted
    online. It rules out commercial and operational use, and passing on the
    original data.
  - So: live every 15 minutes only for someone who holds that licence, and
    otherwise the newest hourly scan. Bundled samples come only from Core
    hourly scans.
- **Pictures with no sign-in.** EUMETView (`view.eumetsat.int`) serves map
  pictures without a sign-in:
  - Layers: `msg_fes:ir108` and `msg_iodc:ir108` every 15 minutes, and
    `mtg_fd:ir105_hrfi` every 10. When checked at 21:49 UTC, the newest
    was from 21:00.
  - They are pictures, not measurements. Asking for a point returns grey
    levels (RGB 81, 81, 81 for MSG; `GRAY_INDEX` 0 to 255 for MTG), with no
    published scale to temperature. Its coverage service (WCS) offers no
    Meteosat layer.
  - So they serve as a picture, not for the temperature under the pointer.
    Their terms are not yet read.
- **Sizes**, from the open search API (no sign-in needed):
  - MSG at 0° (MSG3, `EO:EUM:DAT:MSG:HRSEVIRI`) and over the Indian Ocean
    (MSG2 at 45.5° E, `…-IODC`): one native `.nat` file of 122 to 127 MB per
    15-minute scan. It holds all channels, with their lines interleaved.
  - MTG FCI at 0° (MTI1, `EO:EUM:DAT:0662`, FDHSI): 535 to 552 MB per
    10-minute scan, in 41 NetCDF-4 chunks. Each chunk holds all 16
    channels. HRFI (`EO:EUM:DAT:0665`) is 623 to 638 MB.
  - For comparison, GOES band 13 is 24 MB. Whole `.nat` files every hour
    come to about 3 GB a day per satellite.
  - Still to measure: reading only the IR channel's HDF5 chunks from the
    FCI files by HTTP ranges, and EUMETSAT's Data Tailor, which cuts out
    one channel and area as a job. (Measured: see "Built, part 7" below.)
- **What you do:**
  1. Request both licences, choosing personal use for the second.
  2. Sign out and in again. A licence can take an hour to take effect.
  3. For a cloud session, run EUMETSAT's sign-in script (Data Store guide,
     Authentication, Option 1). Put the refresh token it prints into the
     environment settings as `EUMETSAT_REFRESH_TOKEN`.

**Built, part 7 (2026-12-17): Meteosat.** Step (4)'s Meteosat, with your
refresh token in the environment settings and both licences active.

- **Measured first.** One MSG scan is a 120 MB zip holding a 271 MB native
  file, all 12 channels interleaved line by line. Byte ranges work, but only
  one range per request: several in one request returned the whole file, an
  error, or took a minute for 50. The Data Tailor cut the 22:00 scan to
  channel 9 alone, in the same native format: 18.3 MB, in 49 to 74 s.
  For MTG FCI it came out larger (124 to 158 MB), so it saves nothing
  there; reading FCI's 10.5 µm channel by byte ranges would touch about
  53 KB of HDF5 index and a 0.84 MB block in each chunk file, of about 40
  a scan. So: MSG through the Data Tailor now; FCI by byte ranges is the
  way to add MTG later.
- **Sources** `meteosat-0-ir` (Meteosat-10) and `meteosat-iodc-ir`
  (Meteosat-9, 45.5° E), hourly: search the last three hours, take the
  newest hourly scan, ask the Data Tailor for channel 9, poll every 10 s
  up to 10 minutes, fetch it, then delete the job. A FAILED job is asked
  once more; only its last error line is kept, with paths, long numbers
  and addresses removed, since the log names your user id and the worker.
- **Sign-in.** The access token is renewed from the refresh token and kept
  in memory until 10 minutes before it lapses; one renewal at a time. Each
  renewal returns a new refresh token, which is kept at once in `user.db`
  (settings, under `secret:eumetsat-refresh-token`; exports leave settings
  out). The environment's token is used only while none is kept, or when
  the kept one is refused. No token appears in an error, a log or a sample.
  The gateway now sends POST and PATCH, and never follows a redirect for
  them.
- **Licence, enforced.** Only the scan whose repeat cycle starts on the
  hour is read. A capture for the repository takes the newest hourly scan
  over an hour old, and refuses one under an hour old or not hourly.
  Credit: "Contains modified EUMETSAT Meteosat data 2026", modified by
  Tesserae, not endorsed by EUMETSAT.
- **Decoder.** SEVIRI native, read from the format guide and satpy's
  reader: text headers, the 15Header (calibration, grid, orbit), line
  records of 4,705 bytes with 10-bit counts, and satpy's rule for unusable
  lines. Against satpy 0.60 on both 22:00 scans: the same pixels kept
  (10,213,533 and 10,175,100) and every value within 0.0001 K; navigation
  within 0.00001°. Tests run on each scan's real header and some of its
  real line records (six and four), against satpy's values.
- **Meteosat-9 is in an inclined orbit.** The first Indian Ocean scan read
  a coldest pixel of 138 K, colder than any cloud; satpy reads the same.
  The file's orbit polynomials put the satellite at 45.38° E, 7.50° N, while
  its image is resampled to the equatorial grid, so the grid's far south
  lies past the satellite's true edge: every pixel under 170 K was seen
  more than 86° from straight down. So the true position is read from each
  file (it matches satpy to the metre), all view angles are measured from
  it (the 80° ring, the mosaic, the pointer reading), and pixels seen more
  than 85° from straight down are cleared: 92,028 for Meteosat-9, 20,720
  for Meteosat-10. The coldest left is 185 K. The Imagery screen says
  "7.5° N (an inclined orbit)".
- **Stored at 3 km**, its own resolution, hourly: about 4 MB a scan, 18 MB
  downloaded an hour per satellite. Bundled samples are halved to 6 km
  (1.2 MB each).
- **Screens.** Five tabs on Imagery; Meteosat's facts say "Channel 9" and
  "south to north". The cloud layer covers 93.6% of the Earth's surface
  (a separate estimate with pyproj, 400,000 random points: 93.9%); the
  gap is now only the polar regions. Without the EUMETSAT account, the
  screen names Europe, Africa, the Middle East and Central Asia as unseen
  and says what is needed.
- Not yet: scans every 15 minutes for the under-an-hour licence, and MTG.
  (The "Connect EUMETSAT" step is no longer needed: see the next entry.)
- Next: step (5), cloud at a finding's place.

**Signing in by itself (2026-12-18).** You asked not to keep saving new
tokens. A token saved in the environment works for one session only: its
first renewal replaces it, and the new one is kept in `user.db`, which a
new cloud session does not have. The one used on 2026-12-17 was refused
the next time (HTTP 401).

- **Now with username and password**, saved once in the environment
  settings as `EUMETSAT_USERNAME` and `EUMETSAT_PASSWORD`. The app signs
  in through EUMETSAT's own login page, the way EUMETSAT's own download
  tool (EUMDAC 4) does: it opens the login page, fills in the form, follows
  the redirects on `user.eumetsat.int` until one carries a one-time code,
  and swaps the code for tokens. About six requests, at most once per
  session; in between, the kept refresh token is used.
- **The password goes only to the login form on `user.eumetsat.int`.** Any
  step that leads elsewhere stops the sign-in. The password appears in no
  error, log or record. A refused password is not sent again until it
  changes, so the app cannot lock the account by retrying every hour.
- **The trade-off:** the password opens your whole EUMETSAT account, where
  a token opened only the data. So use a password you use nowhere else.
- **Checked** against the real login page as far as the form (with no
  account sent): one redirect, two cookies, a form with its one-time
  value, exactly as the code expects. The page is kept as a test fixture,
  its one-time values removed. The steps after the form are tested on a
  model of EUMETSAT's site; the first real sign-in is in the next session
  with the account saved.
- **The gateway** can now carry cookies for one sign-in and hand back a
  redirect without following it, for this sign-in only.
- A token in `EUMETSAT_REFRESH_TOKEN` still works, once; with the account
  saved it is no longer needed and can be removed.

**Built, part 8 (2026-12-18): cloud at a finding's place.** Step (5), for
the two fire replays, now inside Meteosat's view.

- **The passes.** FIRMS lists hotspots, not passes, so it cannot say a
  satellite passed and saw nothing. NASA's catalogue (the Common Metadata
  Repository, keyless; `cmr.earthdata.nasa.gov` allowed on 2026-12-18)
  lists the granules of the VIIRS 375 m fire product whose footprint holds
  a point: six minutes of scanning each. New source `viirs-passes`, a
  lookup service, with a sample of 5 granules over Shahid Rajaee on 25 and
  26 April 2025. FIRMS's acquisition time is when the hotspot's pixel was
  scanned, within its granule (08:50 in the granule of 08:48 to 08:54).
  Checked on both replays: every NOAA-20 hotspot within 3 km of the place
  in the day examined lies in a listed granule.
- **The scans.** For each pass, Meteosat's hourly scan that saw the place
  nearest it, from the Data Store's archive, cut by the Data Tailor to
  channel 9 (18.3 MB, 53 to 74 s each; 8 scans), then cut here to 101 by
  101 pixels at 3 km, about 300 km around the place: 4 to 7 KB each; the
  two folders hold 88 KB. Only hourly scans, which may be shared. Each piece
  records where it was cut and when the satellite scanned the place's
  line, which SEVIRI's files state line by line: 9 to 12 minutes into the
  scan, within 2 minutes of the estimate used to choose the hour. The scan
  came 21 minutes before to 27 minutes after the pass. The kept refresh
  token served all of it: no new sign-in was needed.
- **Which Meteosat.** The one that sees the place more directly: Meteosat-9
  at 45.5° E for both (Bandar Abbas 34° from straight down against 68° from
  0°; Toropets 66° against 70°). Its inclined orbit shows: on 26 April 2025
  it stood from 3.2° S to 3.2° N, so its view of the port ranged from 30° to
  37°. Each piece keeps the file's own position.
- **The reading.** Cloud over a place is drawn shifted away from the
  satellite by its height times the tangent of the view angle, so the
  coldest pixel along that line, up to a 12 km top, is read as over the
  place. Below −40 °C: thick high cloud; below −20 °C: cold cloud, which
  hides a fire; below 0 °C: cloud likely, or ground that cold; warmer: no
  cold cloud (clear, or low or thin cloud: this channel cannot tell). Also
  the coldest and warmest within 25 km.
- **What it found.** Shahid Rajaee: NOAA-20 passed at 08:48, 18 minutes
  after the explosion, and saw no hotspot within 3 km but one 5.6 km north
  of the marked place (too few for the fire rule, which needs 3 together);
  Meteosat's scan 19 minutes later read 13 °C over the port, against up to
  51 °C on the ground around it: no cold cloud, but thin cloud or the
  smoke cannot be ruled out. At 21:12 it saw nothing, under −16 °C (cloud
  likely). Its 22:54 pass saw the first 6 hotspots. Toropets: four passes
  in the day before saw nothing there, with no cold cloud over it any
  time; the 01:12 pass saw 60. Seen 59° to 70° from straight down there, a
  10 km cloud top is drawn 17 to 27 km from where it stands.
- **Screens.** The finding's panel has "Cloud when the satellites passed"
  with the one-line answer; the Imagery screen lists the replays that
  have it. The page leads with that line, then each pass: when, whether it
  saw hotspots, a small picture with the place ringed, the reading in
  words, when Meteosat saw the place, the range within 25 km, and how far
  the view angle shifts a cloud top. Then how it is read, and the credit.
- **Tested** on the stored files: the words; the reading along the line of
  sight; the cut and its record; the passes against the replays' own
  hotspots; a changed catalogue answer is refused; only the pictures are
  served from the folders; and in the browser on desktop and phone.
- **Not yet: a live finding.** Measured for one (1.10° N, 30.20° E, first
  hotspots 16 December 2026 10:47 UTC, from the bundled hotspots): NASA's
  near-real-time and standard catalogues both listed the same five passes a
  day later (NOAA-20 and NOAA-21 together), so either can be asked. But the
  passes before a finding fall 12 to 24 hours earlier, and the app keeps
  only 12 hours of Meteosat (hourly, about 4 MB a scan) and 6 of GOES and
  Himawari. So most would have no scan held. Two ways, your choice:
  1. **Keep scans longer**, about 30 hours: for Meteosat alone, about
     240 MB more on disk (two satellites), and GOES and Himawari in
     proportion. Answers at once, but only for the last day or so.
  2. **Read the archive when asked**: about a minute and 18 MB per
     Meteosat scan (Data Tailor), 24 MB per GOES or Himawari scan from AWS,
     four to six scans per finding, so a few minutes' wait, shown filling in
     pass by pass. Works for any time, and keeps the disk as it is.
- Also not yet: NOAA-21's passes for the replays, whose yearly FIRMS files
  are not published.
- Next: the live finding, once you choose 1 or 2; or the M8 modules that
  need a host allowed first (ships, radiation, social, propagation,
  financial). Your order.

**Ships: design (2026-12-18)**

You left the next step to me (18 December). The live cloud check waits: a
live fire finding needs at least 30 of 60 days of collected hotspots
first. Ships started instead. `meri.digitraffic.fi` was allowed on
18 December; the Danish archive was reachable already, through
`s3.eu-central-1.amazonaws.com`.

- **Two sources.**
  - **Finland, now.** Fintraffic's Digitraffic (CC BY 4.0, no key): the
    latest position of every ship heard in the last day (894 at 01:50 UTC
    on 18 December) and what each broadcasts about itself (837). Two
    requests of about 40 KB compressed, every 10 minutes. Heard from
    57.7° to 65.8° N and 17.1° to 32.5° E. Its history query gives only the
    newest position, not a track, so it serves "now" only.
  - **Denmark, by day.** The Danish Maritime Authority's archive: one zip
    per UTC day, 500 to 650 MB (about 3 GB of text, 14 to 21 million reports),
    published three days later at about 00:17 UTC. It is read as it
    arrives and never stored; the reduction is kept with the file's size
    and SHA-256. 15 December 2026: 17.8 million reports read in 49 s;
    2,402 class A and 683 class B ships; 1,245 kept by IMO number; 3,195
    stops of half an hour or more. Coverage 53° to 59° N, 3° to 16° E.
- **Who is kept by identity.** Only class A ships with a valid IMO number
  (its check digit holds), and not fishing vessels, pleasure craft or
  sailing vessels, which are often privately owned. The Danish terms
  forbid combining the data to identify people. The rest are counted per
  cell; their stops are kept with no identity and their place to 0.01°.
  Class B transponders (small craft) are never kept by identity.
- **What joins a ship to a list.** The IMO number it broadcasts, against
  the IMO numbers the sanctions lists state. Names never join. At 01:50 UTC
  on 18 December, 34 of the 621 ships Finland heard with a valid IMO number
  were named on a held list: nearly all tankers to or from Ust-Luga,
  Primorsk and St Petersburg. A ship can broadcast a false number. Tavian
  (January 2026) broadcast 1095337, which passes the check digit but
  belongs to no ship; its real number, 9147447, has been on OFAC's list
  since 2021. Such a ship is not joined, and the app says so.
- **No "going dark".** On 13 to 15 December there were 193 silences of
  three hours or more at sea, with at least five other ships heard nearby.
  Nearly all were ships leaving coverage and coming back. With shore
  stations only, switching off cannot be told from leaving range, so no
  rule claims it.

**The rule "Ship stopped at sea", version 1.**

- **Anchor (signals):** a cargo ship, tanker or passenger ship kept by IMO
  number, under 1 knot for at least 2 hours (gaps of up to 30 minutes; a
  stop across midnight is one stop). Not where any ship reported being
  moored within about 2 km (0.02° cells and their neighbours) that day or
  on the 7 days before. Not saying "restricted in its ability to
  manoeuvre" (working: dredging, laying cable). And no class A ship
  stopped for half an hour or more within 3 km on any of the 7 days
  before. Each of those 7 days must be held, or it is not judged.
- **Support (financial):** a held sanctions list names its IMO number. A
  listing dated before the stop ends counts. OFAC gives no listing date:
  its listing counts only when the list held is from no more than 7 days
  after the stop. Otherwise it is shown, not counted: the ship may have
  been listed after.
- **News is not a support.** The store keeps only news-coded material
  conflict, and incidents at sea are coded otherwise: the 8 rows GDELT
  placed at Arkona for Eventin were coded as cooperation and statements.
- **Says:** consistent with a ship on a sanctions list stopping at sea where
  ships seldom stop. Not why: ships anchor to wait for orders, a berth or
  the weather, and they break down.
- **How often it starts**, on real days. 8 to 15 December 2026: 4, 4, 0, 4,
  5, 5, 4, 5 a day. Two were listed: MAIA-1 (OFAC), 7.3 hours at anchor in
  the Kattegat on 9 December, and ANATOLY KOLODKIN (UK, 25 November 2024;
  and OFAC), 2.2 hours in the North Sea on 15 December. 22 to 25 September
  2025: 4, 3, 5, 3. 10 to 12 January 2026: 15, 9, 3 (winter storms: ships
  shelter). None listed in those.
- **Checked on documented cases:**
  - **Eventin** (IMO 9308065), 9 to 10 January 2025. At 21:45 UTC it
    switched to "not under command" north of Rügen and drifted. Stopped
    22:08 to 23:53, then 00:02 to 04:38, so the anchor starts on
    10 January. The UK listed it on 21 July 2025, after; OFAC's listing has
    no date. So no finding, by design: the lists held now cannot show it
    was listed then.
  - **Yi Peng 3** (IMO 9224984), 18 to 19 November 2024, the Baltic cable
    cuts. Stopped 1.1 hours east of Bornholm on 18 November (under 2
    hours), then anchored 4.4 hours in the Kattegat on 19 November: the
    anchor starts. On no held list, and no news placed within 60 km. No
    finding.
  - **Boracay** (IMO 9332810), 22 to 25 September 2025: passed through at
    9 to 11 knots with no stop, so nothing starts. It is on the EU's
    vessel list only (Annex XLII of Regulation 833/2014, as Kiwala), which
    is not held: its site is not yet allowed.
  - **Tavian**, 10 to 12 January 2026: turned back south of the Great Belt
    at 8 knots. No stop, and a false IMO number.
- **What it cannot see:** ships out of range (east of Bornholm, the open
  North Sea), a ship that switches off, a false number, and stops under
  two hours. A stop at a usual anchorage is never unusual, even for a
  listed ship: transfers between ships off Skagen are not found.
- **Map:** "Ships now" (Finland: every ship kept, those on a held list
  larger and named; and the cells where ships were heard in the last
  hour). "Ships stopped, by day" (Denmark: stops of two hours or more
  outside ports by ships kept, judged as the rule judges them).
- **Not yet:** the EU's vessel list (needs `eur-lex.europa.eu`); Norway's
  live AIS (needs an account).

**Built, part 9 (2026-12-18): ships.** As designed above, with two changes
found on the bundled days.

- **Two sources.** `ais-finland`, "Ships now, Finnish waters": both lists
  every 10 minutes, joined by MMSI. Its sample is the list of 02:52 UTC on
  18 December, cut to the 605 of 904 ships it names, each row unchanged
  (57 KB). `ais-denmark`, "Ships in Danish waters, by day": the newest day
  once a day, read as it arrives and reduced; 15 days kept. Its sample is
  9 days, 7 to 15 December 2026, about 300 KB each (2.6 MB).
- **Reading 600 MB without keeping it.** A small zip reader (deflated
  entries only) fed by the download, a line splitter, and CSV fields with
  quotes. A day takes about a minute. The zip's size and SHA-256 are kept
  with the reduction, so anyone can check it against the archive.
- **What a day keeps.** Cells of about 40 km where ships were heard; the
  places ships reported being moored (0.02° cells); every stop of half an
  hour or more (named ships to 5 decimals, about 1 m; others with no
  identity, to 0.01°); and each named ship with its first position in each
  hour and its last. Everything else is counted.
- **Two changes from the design.**
  1. A ship's own earlier stops now make a place usual, as the design said
     ("no class A ship stopped"). The first build left them out, and 14 of
     the 22 stops it judged unusual on 14 and 15 December were small Danish
     ferries resting overnight at their own berths. Now 8.
  2. Except its own stop that ended under 6 hours before: Eventin's drift
     was split into two stops 9 minutes apart. Had the halves lain within
     3 km, the first would have hidden the second.
- **The rule on the sample.** On 14 and 15 December, 812 stops of two hours
  or more by named ships: 729 by a port, 51 where ships had stopped on the
  days before, 3 by ships saying they were working, 21 not judged (they
  began before 14 December, so their week before is not all held), and 8
  where ships seldom stop (the design's script counted 9). One finding:
  ANATOLY KOLODKIN (IMO 9610808), a tanker, 2.2 hours under 1 knot from
  05:10 UTC on 15 December at 56.14° N, 6.39° E in the North Sea, with no
  stop within 50 km on the week before. Supports: the UK's list (25 November
  2024) and OFAC's (no date; the list held is from a day after). The other
  7 are on no list held.
- **Controls.** Eventin: 4.8 hours from 00:02 UTC on 10 January 2025; on
  both lists, but the UK's is dated July 2025 and OFAC's has no date, so
  neither counts: no finding. Yi Peng 3: from 19:33 UTC on 19 November 2024,
  still stopped at the end of the days held (28.4 hours); on no list held:
  no finding. Each replay keeps its 9 days within 60 km (440 and 408 KB).
- **Map.** Both layers off at first. "Ships now": 480 ships heard in the
  last hour of the sample list, 18 listed (10 tankers; 13 broadcast a
  Russian port as destination). "Ships stopped": on 15 December, 95 stops
  outside ports, 4 where ships seldom stop, 1 by a listed ship. Each mark
  opens to the ship's IMO number, which investigates it.
- **Investigate.** An IMO number's page now says where Tesserae heard the
  ship: Finland's list, and the Danish days with its stops.
- **Fixed on the way.** A speed of 102.2 knots ("102.2 or more") is read as
  no value, like 102.3: a tanker at anchor sent it. The stored rule said a
  track kept a position every 600 s; it was always hourly. The figure is
  corrected in the sample and replay files (their hashes recomputed), and
  the reducer now takes it from the rule.
- **Cost.** The first findings run on the bundled samples takes about a
  second more (5.4 s alone): the sanctions lists are read once a stop
  starts the rule.
- **Tested** on the real samples and replays: the zip reader in any split,
  the reducer, privacy (no unnamed ship placed finer than 0.01°), the rule
  thresholds one at a time, joining across midnight, the sanctions timing,
  the sample finding, both controls, the map layers, and in the browser.
- **Not yet:** the EU's vessel list (`eur-lex.europa.eu` not allowed);
  Norway's live AIS (needs an account); and cloud at a live finding's place
  (part 8, deferred).

**Built, part 10 (2026-12-18): the EU's list of banned ships.** Annex XLII
of Regulation 833/2014: the ships Article 3s closes EU ports, anchorages
and locks to, and bars from being bought, crewed, flagged, insured or
served. Each entry gives a name, an IMO number, the grounds (a point of
Article 3s(2), (a) to (i)) and the date the listing applies from.

- **Where it is read.** `eur-lex.europa.eu` was allowed, but it answers any
  program with an AWS challenge (HTTP 202, no body): it serves browsers
  only, and passing the challenge would mean posing as one. The
  Publications Office serves the same law to programs from its repository,
  CELLAR, at `publications.europa.eu` (allowed the same day): a query finds
  the newest consolidated text (under a second), and each document comes by
  CELEX number. Its redirect points to plain http; the same address is
  asked for over https.
- **Why the acts too.** The consolidated text lags. On 18 December the
  newest was of 27 November (10.4 MB), and Regulation 2026/2846 of
  17 December, in force on the 18th, deleted 11 entries and added 74 ships.
  So every act amending the regulation from 14 days before the consolidated
  text is read, and its changes to Annex XLII applied in date order by
  entry number. A deleted number is never reused, so reading an act the
  consolidated text already holds changes nothing. The three forms acts
  use (deleted; replaced by the following; the following entries are
  added) were checked on Regulations 2025/2033, 2026/1848 and 2026/2846.
  Any other form is reported and not applied.
- **What is kept.** Annex XLII of each text, bytes unchanged (0.7 MB and
  0.1 MB), with each whole document's size and SHA-256 and the two
  catalogue answers: 24 KB zipped. The whole list, not a subset.
- **The list on 18 December 2026.** 737 entries, 735 ships: MIKHAIL
  ULYANOV and SANRAYZ are each listed twice, and are shown once, from the
  earlier date. Every IMO number passes its check digit. Entry 648 is
  written without its full stop; the first reading by script missed it.
- **What it changes.** ANATOLY KOLODKIN's finding gains a third support,
  dated: on the list from 25 February 2025. Eventin is listed from the same
  day, after its stop in January 2025, so its control still makes no
  finding. Kiwala (Boracay) is listed, but made no stop. In the Finnish
  list, 22 of the 480 ships are now on a list held, 4 of them on this one
  alone. The Geo screen shows its 74 newest ships; it names no flag or
  country, so it places none.
- **Tested** on the captured texts (counts, deletions, the act's ships, a
  ship listed twice, former names) and on each form of change in the acts'
  own markup, including a table with no header row and a form not read.
- **Not yet:** Norway's live AIS (needs an account); cloud at a live
  finding's place (part 8, deferred). Next M8 modules: radiation, social,
  propagation and financial, each needing a host allowed.

**Radiation: design (2026-12-18)**

You left the order to me. Radiation came next. Two hosts were allowed on
18 December: `www.imis.bfs.de` for the readings (the bare `imis.bfs.de`
that BfS's page still names answers 404 to every request; the page's
English version gives the `www.` address) and `opendata.dwd.de` for rain.

- **Germany's network, BfS's stations only.** The Federal Office for
  Radiation Protection (BfS) runs about 1,700 gamma dose-rate probes, one
  per 20 km square and closer round nuclear sites. Its open interface
  (a WFS) gives the latest hour of every station in one request
  (`odlinfo_odl_1h_latest`: 1,678 stations, 0.9 MB, 2 s; 1,560 with a
  reading, 76 defective, 42 in test). Readings arrive about 35 minutes
  after the hour. Places are rounded by BfS to 0.01° (about 1 km) to
  protect the landowners. Licence: Datenlizenz Deutschland, Namensnennung
  2.0 (like CC BY). Natural levels are 0.05 to 0.23 µSv/h.
- **History by the hour.** `odl_brutto_1h`, asked with a time filter,
  gives every station's hourly values for any hours back to at least
  August 2022. One day of BfS's stations is 3.1 MB as CSV (0.26 MB
  compressed) in one request of 2 to 3 s. The layer also carries other
  networks: EURDEP's European exchange (about 3,300 stations in older
  hours, 256 in the newest), German state networks round nuclear sites
  (105) and about 20 stations at German missions abroad (Kyiv, Minsk,
  Moscow, Tokyo, Baghdad). **EURDEP's notice forbids any other use
  without each provider's written agreement**, the state networks give no
  licence, and the stations abroad have no stated owner. So the request
  asks for `source = BfS` only, and nothing else is read.
- **Traps measured.** The CSV drops the "Z" from times (they are UTC). The
  per-station rain layer (`odlinfo_timeseries_precipitation_15min`)
  exists and is empty for every station. `odl_brutto_1h_timeseries` stops
  in 2020 and takes a minute. The service lists no capabilities at the old
  address. BfS changed how readings are computed on 1 July 2025: values
  rose slightly, so a usual level never spans that day. `validated` is 1
  even for the hour just measured.
- **Rain is the trap.** Rain and snow wash radon's decay products out of
  the air: readings rise up to about three times for a few hours (BfS).
  BfS's own pre-alarm (two neighbouring stations 0.1 µSv/h over normal in
  an hour) is "usually caused by precipitation". Rain comes from the
  German weather service's radar, calibrated to rain gauges (RADOLAN RW):
  hourly rain on a 1 km grid over Germany since 2005, CC BY 4.0. From 2025
  one file per 10 minutes (35 to 40 KB compressed) about 25 minutes after
  each hour, named by time so no listing is read (the listing is 15 MB);
  2021 to 2024 in monthly archives. A 2-byte little-endian value per cell,
  12 bits of tenths of a millimetre and flags (0x2000: no data) after a
  text header; the grid is polar stereographic, true at 60° N, centred on
  10° E, and the published corners fall within 3 m of where they should.
- **Measured on a real week**, 10 to 18 December 2026 (1,560 stations, 208
  hours of rain): readings in hours with no rain at the station (that hour
  and the three before) still rose up to 1.8 times their usual level;
  13 station-hours at 1.5 times or more, none at 2. Every one of the 82
  station-hours at 1.3 times or more (and 0.02 µSv/h or more above usual)
  had rain within 25 km in the six hours before. The Bavarian Forest
  station at Neuschönau read 1.6 to 1.8 times its usual level for nine
  hours on 10 December with no rain at its own cell; rain fell within
  25 km. With rain looked for within 25 km and six hours, 37% of
  station-hours could be judged that week, and nothing was left raised.
- **Rain as stored, measured again.** The app keeps rain by 5 km squares
  (the most rain in any 1 km cell of the square), and a square with any
  cell missing counts as unknown. On that form, looking 25 km round a
  station still left one dry hour at 1.30 times; looking 30 km round
  (squares whose centre is within 30 km) left nothing above 1.26 times.
  35% of station-hours could be judged and 1,397 stations had a usual
  level. Version 1 uses 30 km. A day of rain stored this way is about
  0.14 MB.

**The rule "Raised radiation", version 1.**

- **Usual level:** the median of a station's hourly readings over the
  7 days before, hours with rain within 30 km in the 6 hours before left
  out, and hours when rain is unknown left out too. At least 48 such hours, or the station is not judged.
- **Anchor (signatures):** a station reading at least 1.3 times its usual
  level and at least 0.02 µSv/h above it for 2 hours running, with no rain
  (0.1 mm in an hour) within 30 km in the 6 hours before each; or at least
  3 times its usual level whatever the weather, beyond what rain does.
  Raised stations within 30 km of each other in the same hours are one
  anchor, placed at the highest. Readings BfS later removes as faulty
  are not seen again; a live anchor says its readings are not yet
  checked.
- **Supports:** a surge of news-coded conflict within 50 km in the
  24 hours after (published), as the other rules count it; satellite
  hotspots within 10 km from 12 hours before (imagery). An earthquake is
  the same kind as the anchor (signatures) and is shown, not counted.
- **Says:** consistent with radioactive material near the station. Not
  what or why: a source used to test welds, a probe fault and a passing
  transport also raise one station.
- **Replays:** two controls on real days, both rain: north-west Germany
  on 17 December 2026 (many stations up to 1.7 times, with rain near), and
  Neuschönau on 10 December 2026 (the hill station with rain beside it).
  No documented rise beyond weather was found in the data examined, so no
  replay shows a finding, and the docs say so.
- **Map:** "Radiation now (Germany)": every station by its latest reading
  against its usual level; raised stations marked, saying when rain was
  near. A station's card links to its page on ODL-Info.
- **Samples:** the latest hour as received; 7 days of hourly values
  reformatted losslessly (each station's 168 values as given), with each
  received file's size and SHA-256; one rain file as received; and rain
  by hour in 5 km squares, with each received file's size and SHA-256.
- **Not yet:** the stations abroad (owner to confirm); EURDEP (needs each
  provider's agreement).

**Built, part 11 (2026-12-18): radiation.** As designed above, version 1
of the rule at 30 km, with these results and corrections.

- **Two sources.** `bfs-odl`: BfS's station list, and one UTC day of every
  station's hourly readings in one request, kept by station for 10 days.
  `dwd-rain`: each hour's RADOLAN RW file, reduced to 5 km squares and kept
  for 10 days, with each file's name, size and SHA-256. A live fetch reads
  the day's hours again each hour (up to 30 files, about 1 MB). The
  weather service's budget is 300 requests an hour: a replay reads ten
  days, 240 files, and the connection sometimes drops.
- **On the bundled readings** (9 to 18 December 2026, the 17th and 18th
  examined): 1,384 of 1,560 stations had a usual level; 26,949 of 60,598
  station-hours (44%) had no rain near and could be judged. 71
  station-hours reached 1.3 times usual or more, every one with rain
  within 30 km in the hour or the 6 before. The highest with no rain near
  was 1.29 times, at Bad Salzuflen at 12:00 UTC on 17 December. No anchor.
- **Replays, both controls, both pass.** The days were chosen again on the
  stored form of rain and the rule's own usual level:
  - `control-emsland-2026`, not Soltau as planned: on 17 December the
    rises were in the Emsland and Münsterland, up to 1.54 times at
    Lingen-Baccum, 1.50 at Gronau-Epe and 1.49 at Bielefeld. All 70
    station-hours at 1.3 times or more within 90 km had rain near. The
    design's "up to 1.7 times" was measured against a different usual
    level and does not hold here.
  - `control-neuschonau-2026`: against its usual 0.138 µSv/h (3 to 9
    December), the station rose to 0.184, 1.33 times, at 21:00 to 23:00
    UTC on 10 December: two hours running, enough to start the rule but
    for the rain, which the radar put over the station's own 5 km square
    from 15:00, up to 5 mm an hour. The design's "1.6 to 1.8 times with
    no rain at its own cell" was measured on 1 km cells against the week
    after, and does not hold on the stored form.
  No documented rise beyond weather was found to replay as an event, so
  no replay shows a finding.
- **Map:** "Radiation now, Germany", off at first. A station's card gives
  its reading, usual level, the rain round it, how it was judged, and its
  BfS key, by which ODL-Info shows BfS's graph; map cards never link out.
  A finding's anchor links to the station's page on ODL-Info.
- **Samples:** the station list (1,672 stations; six placed impossibly are
  left out), 10 days of readings (2.5 MB) and of rain (1.5 MB), and one
  hour's rain file as received.
- **Speed:** on the bundled samples the rule adds about 1.6 s to the
  findings and the map layer takes about 1.7 s; inflated rain is kept
  between requests.
- **Tested:** the day's CSV rule by rule, the rain file's header, decoder,
  corners and squares on the captured file, the rule on made-up days (rain
  near, rain unknown, one hour, beyond rain, midnight, grouping, too few
  dry hours, BfS's change of method), the bundled samples through fusion
  and the map, the two replays, and the browser.
- **Not yet:** the stations abroad; EURDEP (needs each provider's
  agreement); an event to replay. Next M8 modules: social, propagation and
  financial, each needing a host allowed.

**Propagation: design (2026-12-18)**

You left the order to me. Propagation came next, because Tesserae already
measures the Sun: NOAA's X-ray flux from GOES is on the Space screen. One
host was allowed on 18 December: `db1.wspr.live`.

- **What is measured.** A flare's X-rays reach the Earth in 8 minutes and
  thicken the lowest layer of the ionosphere on the sunlit side. Short-wave
  radio there is absorbed for tens of minutes: a "shortwave fade". NOAA's
  scale calls a flare of M5 or more an R2 radio blackout ("limited blackout
  of HF radio communication on the sunlit side"). The night side is not
  touched, which gives the rule its own control.
- **Who measures the ground.** WSPR is an amateur radio mode: thousands of
  low-power beacons and receivers report every two minutes which signals
  were heard. Every report goes to WSPRnet, and wspr.live keeps all of them
  (since 2008) in a public database that answers SQL with no sign-in. One
  day is about 6.4 million reports. Terms: use for your own research and
  projects "as long as the results are accessible free of charge for
  everyone", nothing commercial; about 20 requests a minute at most.
  Reports name the stations by callsign, which identifies a person: Tesserae
  never asks for a callsign. Each request returns counts only.
- **What is kept.** For each UTC day, the reports in each 10-minute slot on
  each band from 3.5 to 28 MHz, split three ways by the Sun's height at both
  ends of the path: **sunlit** (the Sun at least 11.5° up at both ends),
  **dark** (at least 5.7° below the horizon at both ends) and **mixed**. The
  Sun's place is worked out in the request from the date and time (within
  about 1° of its true place; the equation of time is left out, up to 4°
  of longitude). About 120 KB a day; one request of 1 to 5 s.
- **Measured on 3 October 2024**, the X9.0 flare peaking at 12:18 UTC:
  sunlit reports on 3.5 to 10 MHz fell to 40%, 8% and 28% of their usual
  level in the slots from 12:10, and on 14 to 28 MHz to 48%, 26% and 69%,
  while dark paths held at 95 to 105%. They were back by 13:00. The usual
  level is the median of the same slot on the 7 days before.
- **The traps.** Measured over September 2024, sunlit reports also fall
  below half of usual on most mornings near 06:00 UTC, as the Sun rises over
  Europe and the season moves on. Such a fall is slow, and a flare's is
  sudden, so the rule also compares each slot with the half hour before the
  flare. Network faults (17 September 2024, 08:00 to 11:00) cut both sides
  at once; the dark side tells them apart. In 2024 the first seven minutes
  of every hour held about 5% of the usual reports (gone by December 2026),
  so a fade must last two slots running. In the great storm of 10 and 11
  May 2024 the dark side had itself fallen to 17%: no fade can be told
  from the storm then, and the rule says so.
- **Three fades in September and early October 2024** passed the test with
  the dark side steady, and each matches an X flare: 14 September (X4.5),
  1 October (X7.1, over the Pacific) and 3 October (X9.0). Checked again
  once built, with the rule's own code judging every 10-minute slot from 1
  September to 10 October 2024 as if a flare had begun there: a fade at
  those three times only. Of the five smaller X flares then, two came while
  dark reports fell too (12 September X1.3, 7 October X2.1), two left
  sunlit reports above the line for two slots running (7 October X1.0, 9
  October X1.4), and one (9 October X1.8, 01:56 UTC) came when too few
  reports could be judged. From about 01:00 to 06:00 UTC, with the Sun over
  East Asia and the western Pacific, no slot could be judged at all: most
  stations are in Europe and North America.
- **The flare, measured from space.** Live: NOAA's 1-minute X-ray flux from
  the primary GOES, 7 days (`xrays-7-day.json`, 4.6 MB, 0.7 MB compressed,
  on a host already allowed). For a replay: NOAA's own instrument files
  from GOES-16 on AWS (`EXIS-L1b-SFXR`, a host already read for imagery),
  120 files an hour of 170 KB, reduced to 1-minute means of the channel the
  file marks as primary. On 3 October 2024 they give 9.05 × 10⁻⁴ W/m² at
  12:18, NOAA's X9.0 (NOAA cuts a class to one decimal, not rounds it).
- **The rule "Shortwave fade", version 1.** It starts from a flare: NOAA's
  long-wave X-ray flux (0.1 to 0.8 nm) at 5 × 10⁻⁵ W/m² (M5) or more. It
  looks at the 10-minute slots from 10 minutes before the flux first
  reached M5 to 30 minutes after it last did. A fade is measured when, in
  two slots running, sunlit reports on 3.5 to 10 MHz are at most half
  their usual level and at most half what they were in the half hour
  before, while dark reports are at least three quarters of theirs. A
  usual level needs 5 of the 7 days before, at least 500 sunlit and 200
  dark reports. Two kinds of evidence: the X-rays (physical signatures)
  and the radio reports (signals). The finding is placed under the Sun at
  the flare's peak: the middle of the side affected, not a point. It never
  says what the fade did to anyone's radio.
- **Replays:** the X9.0 flare of 3 October 2024 (a fade), and as control
  the X5.8 flare of 11 May 2024 at 01:23 UTC, in the great storm, when the
  dark side had fallen too.
- **Not used:** GIRO's ionosondes (`lgdc.uml.edu`): their data may be
  passed only to people with a GIRO account, so no sample could be
  bundled. PSK Reporter asks programs not to read it automatically.

**Built, part 12 (2026-12-18): propagation.** As designed above, version 1
of the rule "Shortwave fade", with these results and corrections.

- **Three sources.** `wspr`: one request a UTC day to `db1.wspr.live`,
  counts only, every 30 minutes for the day so far (and the day before in
  its first two hours), kept for 16 days with each request and the size
  and SHA-256 of its answer. `swpc` gains `xray-week`, NOAA's 7 days of
  1-minute X-ray flux. `goes-xrs`: GOES's own instrument files on AWS,
  for replays only (never fetched on a schedule).
- **On the bundled samples** (WSPR 3 to 18 December 2026, X-ray flux 11 to
  18 December from GOES-18): a quiet week, the highest minute C9.7 at
  00:35 UTC on 12 December. No anchor; the Fusion screen says so.
- **Replays, both pass.** `fade-x9-2024`: the X9.0 flare of 3 October
  2024, read from GOES-16's files at 9.05 × 10⁻⁴ W/m², at M5 or more for
  29 minutes; sunlit reports on 3.5 to 10 MHz fell to 8% of usual at 12:20
  UTC while dark ones held at 112%. A finding, 2 kinds.
  `control-gannon-2024`: the X5.8 flare at 01:23 UTC on 11 May 2024 starts
  the rule, but dark reports were at 17% of usual: no finding. WSPR's
  reports had fallen to about a third of the day before from the evening
  of 10 May, as the storm began.
- **Tested again with the rule's own code** over 1 September to 10 October
  2024, as written in the design above: a fade at the three largest X
  flares only, and the five smaller ones each with its reason. From about
  01:00 to 06:00 UTC nothing can be judged. The method on the Fusion
  screen says so.
- **Two corrections found by the tests.** A flare's class is cut to one
  decimal, as NOAA does, and floating point turned 3.0 into 2.9: a small
  margin fixes it, and the flux beside the class is cut the same way. The
  brief's "next 48 hours" measured SWPC's forecast from the newest fetch of
  any SWPC file, so a newer X-ray file pushed the forecast out: it now
  measures from the forecast's own fetch.
- **Held only in part.** Live, WSPR counts a slot once it ended 20 minutes
  before, so a flare in the newest hour is judged on the slots held so
  far: a fade or a fall of the dark side is said at once, and otherwise
  the rule says the counts are held only in part and judges again later.
- **Which flux.** Of GOES's files, NOAA's week and NOAA's day, the one
  covering the most minutes is read, so the bundled hour of instrument
  files never hides the week.
- **Tested:** the query (counts only: a test fails if it names a callsign,
  locator, power, SNR or frequency), the reduction and its refusals, the
  16 bundled days, the week of flux, the instrument file and hour; the
  rule on made-up days (a sudden fall, one slot, the dark side falling,
  sunrise, too few days, too few reports, not held, held in part,
  midnight); the bundled samples through fusion; the two replays; the
  browser.
- **Not yet:** a WSPR view of its own (the counts show only in a finding);
  ionosondes (GIRO's terms). Next M8 modules: social and financial, each
  needing a host allowed.

**Social: design (2026-12-18)**

You left the order to me. Social came next. One host was allowed on 18
December: `jetstream.us-east.bsky.network`.

- **Which network.** Bluesky publishes every public post as it is made,
  through a stream anyone may read without signing in (Jetstream), and lets
  a reader start up to 36 hours back. Its search refuses programs that are
  not signed in (since January 2025), and Bluesky asks that search be used
  only for what a person types, so search is not used. Mastodon has no
  single stream, and some servers need a token. Telegram's terms forbid
  automated reading.
- **What it can corroborate.** People write within minutes when they feel
  an earthquake. That is a second kind of evidence beside the seismic
  reading, from people, not instruments. Measured on 18 December 2026 round
  the magnitude 7.1 east of Hokkaido (12:54:45 UTC): accounts writing a
  word for an earthquake in Japanese ran at 0 to 6 per five minutes for two
  hours (one slot of 16), then 11 in the five minutes it struck in, 744 and
  786 in the next two, 293 after. English rose from about 3 to 20 or 30.
  Japanese posts of any kind rose from about 2,100 to 3,458 per five
  minutes.
- **The traps.** Old posts imported from elsewhere stream past as new: from
  18:29 to 18:34 UTC that day, 160,000 of 177,000 came from three accounts
  and were written over 30 days before. A post counts only if made within
  10 minutes of when the stream saw it. With them, an hour of stream is
  about 1 GB: 10 to 25 GB a day if read nonstop. A spam account sent about
  900 posts a minute with earthquake words: so accounts are counted, not
  posts. Bots post about every catalogued earthquake. The live stream
  offers no compression, and the connection drops every few minutes when
  reading fast. Few write in Indonesian: the magnitude 5.9 near Ende
  brought no post with "gempa" at all.
- **What is kept.** Counts only, per five-minute slot (by the time the
  stream saw the post): new posts in all, posts in each declared language,
  and for each language the posts using a word for an earthquake and the
  accounts that sent them, each account once per slot. The accounts are
  held in memory while a slot is read and then forgotten: no post, text,
  account or name is stored, so there is nothing for anyone to ask to have
  deleted.
- **When it is read.** Only round strong earthquakes, from two hours
  before (the usual level) to half an hour after, and only those of the
  last 36 hours. A read catches up at about 50 times real time: two and a
  half hours of stream in about a minute. An earthquake older than 36 hours
  when first seen stays unread.
- **Which languages.** Unicode CLDR's figures for each country: the most
  spoken language, and official ones spoken by at least 10%. Reduced by
  `scripts/languages.py` to a 5 KB table. The countries are those with land
  within reach of the shaking: 100 km at magnitude 5, twice as far for each
  magnitude more, at most 1,000 km.
- **The rule "Strong earthquake", version 2.** Posts count as a second
  kind (social) when, in the slot it struck in or the two after, at least
  10 accounts used a word for an earthquake in a language spoken near it,
  and five times the usual share of posts in that language. The usual
  share is from the two hours before, with the two busiest slots set aside.
  Not counted: a rise already under way in the slot before (it was about
  something earlier). A language with fewer than 1,000 posts in the two
  hours before says nothing by silence. The finding links to Bluesky's own
  search for the word, language and times, for a person to read.

**Built, part 13 (2026-12-18): social.** As designed above.

- **The source `bluesky`.** The egress gateway gains WebSockets, with the
  same host checks and budget as requests; nothing is ever sent on one. The
  collector reads round the strong earthquakes of the last 36 hours in the
  catalogue held, every five minutes, only the slots not yet held. The
  capture tool takes `--at <time>` to read round a moment by hand. Days are
  kept 16 days.
- **The sample and the replay.** Both are the 30 slots round the magnitude
  7.1 east of Hokkaido, 10:50 to 13:20 UTC on 18 December 2026: 337,390
  new posts counted, 189,212 old ones passed over, 532 million characters
  received. `quake-hokkaido-2026` passes: 786 accounts in Japanese in the
  five minutes to 13:05 UTC, where about 3 would be usual. Russian, also
  spoken within reach, had 869 posts in the two hours before: too few.
- **Tested on all 19 earthquakes** of magnitude 4.5 and above from 08:18
  UTC on 17 December to 18:03 UTC on 18 December 2026, read round each as
  if it were strong (27 hours of stream in 8.5 minutes): a rise only after
  the magnitude 7.1. Nine had no land within reach, six were in languages
  with too few posts (Indonesian, Russian), and in three posts did not rise
  (English near the Solomon Islands and Papua New Guinea, Spanish near
  Chile). Papua New Guinea's came half an hour after Hokkaido's, with
  English posts still raised; the usual level, from the two hours before,
  held them below the line. The counts are kept as a test fixture.
- **One correction.** A read reported posts from slots it read only in
  part and then dropped; it now reports only the posts it kept.
- **Tested:** the words (and words inside other words), declared
  languages, counting each account once per slot, dropping partial slots,
  midnight, laying a read over a day held, the day's checks, a read taken
  up again after a drop, a start the server moved up, the spans wanted, the
  gateway's WebSocket (stop, close, never opened, host refused), the
  sample; the judge on the real counts (a rise, already risen, too few, no
  rise, read in part), the rule through fusion with its reasons; the 19
  earthquakes; the replay; the browser.
- **Not yet:** other networks (Mastodon needs a token per server);
  anything but earthquakes; a view of the counts of its own. Next M8
  module: financial (`api.gleif.org` allowed on 18 December).

**Financial: design (2026-12-18)**

You left the order to me. Financial came last of the M8 modules. One host
was allowed on 18 December: `api.gleif.org`.

- **What GLEIF is.** The Global Legal Entity Identifier Foundation keeps
  the register of Legal Entity Identifiers (LEIs): for each company, its
  legal name in its own script, its home register and number there, its
  legal form and status, the changes it reported (mergers, absorptions,
  new addresses), and the parent and children it reports. The API needs no
  key and the data is CC0. A filter takes a comma-separated list, 200
  records a page. GLEIF asks programs to keep to about 60 requests a
  minute.
- **How the lists reach it.** Only by identifiers the lists state, never by
  name. On 18 December 2026 OFAC's full list stated 188 LEIs (8 malformed:
  the wrong length, or a character missing), 227 SWIFT/BIC codes and about
  10,000 register and tax numbers. GLEIF found 179 of the 180 well-formed
  LEIs in one request. BICs are looked up in their 11-character form
  (GLEIF's filter ignores 8-character codes).
- **Register numbers, with the country.** The same digits are used by
  registers in different countries, so a number joins only a company
  registered in the country the list gives for it, and only where exactly
  one company there has it. Measured on OFAC's list: 282 entries reached
  one company that way. 125 of those also state an LEI, and 124 agree; the
  125th is OFAC's mistyped LEI, which GLEIF's record corrects. 114 numbers
  matched only companies in other countries, and 5 matched two companies
  in the same country: both are refused. Tax numbers are not joined (in
  Russia GLEIF records the OGRN, not the INN). In all, 346 companies on
  OFAC's list are in GLEIF.
- **Many listed companies stopped renewing.** Of the 179 found by LEI, 89
  were active and kept up to date, 80 active but lapsed (not renewed, so
  the record stands as last checked), and 10 no longer active.
- **Parents are about accounts, not shares.** A parent in GLEIF is the
  company whose accounts consolidate this one, as the company reports it.
  That usually means control and often majority ownership, but GLEIF states
  no share. OFAC blocks any company owned 50% or more by listed ones even
  when it is not listed itself; GLEIF cannot show that, and Tesserae never
  says it. A company may also decline to name a parent, with a reason:
  VTB Bank says no person or company controls it.
- **The EU's list stopped answering programs.** Since 17 December 2026 its
  download sends programs to an EU Login page (other projects report the
  same). Tesserae keeps the copy it holds and shows it as stale. The EU
  figures here are from the bundled sample.
- **No new kind.** Registers and sanctions lists are both financial
  evidence. A finding needs two kinds, so GLEIF can neither start one nor
  count in one. It is used where it changes what you see:
  1. **Investigate.** A listing that states an LEI, BIC or register number
     leads to its company: how its home register records it, the changes
     it reported (and which came after the listing date), its parent or
     its reason for naming none, and the companies it consolidates, each
     marked as listed or not. A company has a page of its own
     (`company:<LEI>`), and typing an LEI finds it.
  2. **Lists joined through it.** Entries on two lists that reach the same
     company are shown together, as one company, and never merged.
  3. **"Ship stopped at sea".** Where OFAC links a listed ship to a company
     on its own list ("Linked To", followed only where one entry has that
     name), the finding names the company and how GLEIF records it. Shown,
     not counted; the rule's counting is unchanged.
- **Kept, and not kept.** Names, country, city, register entries, status,
  events, parents and children. Never street lines. A sole proprietor is a
  person: no name or city is kept for one.
- **Not this step.** Public ledgers (the digital-currency addresses on
  OFAC's list) need a ledger host, and a company's own filings need a
  register's host.

**Built, part 14 (2026-12-18): financial.** As designed above.

- **Identifiers on listings.** Each listed entity now carries the company
  identifiers its list states: OFAC's "Legal Entity Number", "SWIFT/BIC"
  and register numbers (registration, company, commercial registry and
  similar numbers, never tax numbers), each with the country OFAC gives for
  it or the entity's only address country; the UK's business registration
  numbers ("1027700070518 (Russia)", "OGRN: …", "USCC: …"); the EU's
  register numbers and SWIFT/BIC codes. A number with no country is kept
  but never joined. OFAC's "Linked To: …" names are kept for ships and
  entities, and followed only to one entry of that exact name on the same
  list. In the bundled samples: OFAC 829 entities with identifiers, the
  EU 844, the UK 5.
- **The source `gleif`.** It asks GLEIF for every identifier the held
  lists state, in batches (200 LEIs, 100 BICs or 80 register numbers a
  request), then for each company found its direct and ultimate parent, or
  its reason for naming none, and the companies it consolidates (up to 200;
  the rest are counted), then those relatives' own records. Weekly, at
  about one request a second. The sample, from the bundled lists on 18
  December 2026: 336 requests, 154 companies reached (102 by LEI, 82 by
  BIC, 129 by register number; a company may be reached more than one way)
  and 48 of their parents and children; 31 register numbers found only in
  other countries and 1 held by two companies, refused.
- **Investigate.** An LEI, typed bare or after "LEI", opens the company
  (`company:<LEI>`), only when its check digits hold. A listing that
  reaches a company shows it, the parent it reports (or its reason for
  naming none), the companies it consolidates with the listed ones first,
  its record and the changes it reported, marking those after the listing
  date. An LEI the list states is preferred to a register number. A parent
  or child on no list shows its links to the companies the lists reach.
  VTB Bank: 8 companies report it as their direct parent, 4 of them on
  OFAC's list. Cases now offer Investigate, not Open, for listings, ships,
  wallets and companies, which have no item of their own.
- **"Ship stopped at sea".** The OFAC piece of the tanker ANATOLY KOLODKIN
  now says OFAC links it to Sovcomflot and how GLEIF records Sovcomflot
  (PAO SCF, its LEI not renewed since 2021), with the date of GLEIF's copy.
  Shown, not counted: the rule stays version 1 and its findings are
  unchanged.
- **Measured, not shown.** No company in the bundled samples is reached
  from two lists: the EU's sample reaches one company, and none of 60 of
  its Russian register numbers tried by hand has an LEI. The join of two
  lists is tested on made-up listings. The EU's download has answered
  programs with a sign-in page since 17 December, so the full EU list
  could not be measured.
- **Tested:** the LEI check, BICs in 11 characters, the identifiers of
  each list's entries, the reading of GLEIF's records (no street lines, a
  sole proprietor's name withheld), the batched read with a refused
  other-country number, a shared number, an invalid LEI and an error that
  is not a 404; on the real samples, VTB Bank's page, a listing reached by
  its BIC, a parent and a child on no list, the ship-stop line; the join
  of two lists and the words for countries on made-up data.
- **Not yet:** public ledgers and company filings (see above); a cross-list
  figure for the full lists until the EU's download answers again.

### M9 · What's mine, analyst summary, public demo

**Build**
- Profile: software stack as product identifiers, location, sectors,
  countries, satellites and organisations of interest. Relevance flows into
  ranking and rule templates.
- Optional analyst summary with enforced citations.
- A public read-only demo built from the sample set, plus documentation and an
  architecture write-up for the portfolio.

**Done when**
- The same data ranks differently, and explicably, with a profile set.
- The summary is off by default and the app loses nothing without it.

**What's yours, part 1: design (2026-12-18)**

M7 is built apart from delivery, which waits for you, so M9 starts. Its
first part is the software you run, because vulnerabilities are most of
what the brief ranks. Places, countries, satellites and organisations come
in a second part. The analyst summary needs a model and its key, and the
public demo needs a host: both wait for you.

- **Software you run, by identifier only.** An entry is a vendor and
  product exactly as a source spells them (the CVE record's affected
  list, CISA's exploited list, NVD's product identifiers), or a GitHub
  repository. You pick spellings from the ones the stored records use,
  with how many records use each; you never type a name that is then
  searched for. A vulnerability is yours when one of its records names
  the pair (any of the record's affected entries, not only the first),
  or OSV or the record names the repository, or the record links into
  it. A product's name in the text never matches: the same rule as the
  space-software list.
- **Spellings differ, and are not merged.** "Microsoft / .NET Framework"
  in CISA's list is "microsoft:.net_framework" in NVD's. The screen shows,
  for a spelling you added, the other spellings the same records use, so
  you can add them too. Nothing joins two spellings for you.
- **Effect.** Within each severity in the brief, and within each urgency
  tier on the Cyber screen, yours come first, after anything you watch.
  Severity and tier never change. An exploited-list addition that is
  yours is listed on its own, never folded into the group. Each such item
  says why it is yours, naming the record and the words it used. The
  Cyber screen gains a "Your software" filter, and a vulnerability's
  panel says which of your entries it names.
- **Stays here.** The profile is kept in user.db. No request to a source
  is ever shaped by it, and it is never exported or sent anywhere.

**Built, part 1 (2026-12-18): what's yours (software you run)**

- **A Yours screen** (in Work). Search finds the spellings the stored
  records use, never words in a description, and lists each with the
  record that uses it and how many vulnerabilities do; with nothing typed,
  the most used come first. A GitHub repository can be added by its
  address. Each entry says how it matches, how many stored
  vulnerabilities it reaches by urgency tier, and links to them.
- **Other spellings, shown and never joined.** An entry lists up to six
  other spellings found on the same records, each with an Add button.
  On the samples, CISA's "Microsoft / .NET Framework" sits on four
  records whose CVE records spell it six other ways, such as "Microsoft
  .NET Framework 3.5".
- **The brief.** Within a level, watched items come first, then yours,
  then new ones. Yours carry the tag "In software you run" and a line
  that names the record and its words, such as "Yours: Linux Kernel.
  CISA's exploited list names vendor ‘Linux’ and product ‘Kernel’." An
  exploited-list addition that is yours is listed on its own with
  "in software you run" at the end of its title; the rest stay grouped.
- **Cyber.** Within each tier, yours come first and say so. A "Your
  software only" box filters to them, and a vulnerability's panel names
  the entries it matched.
- **Methods** has a "What's yours" entry: what is matched, what never
  is, and that no request to a source is shaped by the profile.
- **Stored** in user.db (version 5, `profile_software`), vendor and
  product kept in lower case. The profile is in no export: not a case,
  a saved brief or a list's CSV, so a file you pass on never says what
  you run. A saved brief is ranked without it and says so.
- **Tested.** On made-up records: every affected entry and CISA's and
  NVD's spellings are read and "n/a" is skipped; a name in the text and
  a near spelling never match; counts and other spellings. On the real
  samples: CISA's list names the Linux kernel on 33 entries and .NET
  Framework on 4. Adding both reorders the brief's high items (the .NET
  one moves from third to first), takes the kernel addition out of the
  group of eight to lead the elevated items, and leaves every level as it
  was; the saved brief, which is ranked without it; the Cyber list, its
  filter, the panel, a repository entry, bad input and the Methods text. The browser test adds the kernel from a
  search, reads the brief and the filtered Cyber list, and removes it.
- **Next.** Part 2: places, countries, satellites and organisations. The
  analyst summary waits for a model key, and the public demo for a host.

**What's yours, part 2: design (2026-12-18)**

Measured on the samples: besides vulnerabilities, the brief raises fusion
findings (a ship stopped at sea at 56.14° N, 6.39° E; GNSS interference
off Fujairah), and a close approach to the space station, catalogue
number 25544. With live data it also raises earthquakes (USGS gives the
epicentre), disaster alerts (GDACS gives one point and an ISO country
code), internet outages (IODA gives an ISO country code) and launch
failures (Launch Library gives the pad's position and country code). So
part 2 adds places, countries and satellites.

- **A place** is a name, a position kept to two decimals (about 1 km) and
  a radius of 25, 50, 100, 250 or 500 km. An item is near it when the
  position its source gives lies within the radius, measured on the
  sphere: an epicentre, a disaster alert's point, a finding's position, a
  launch pad. The item says how far: "The finding's position is 40 km
  from Home." GDACS gives one point for an event that may cover a wide
  area, and the item says so. A place is never sent anywhere: it does not
  choose the areas sampled for GNSS interference.
- **A country** is chosen from the basemap's list. An item is in it when
  its source codes it there (GDACS's ISO code through the basemap's own
  table, IODA's and Launch Library's codes), or, where the source gives a
  position and no code, when the position is on that country's land by
  the basemap's borders, as on the Geo screen. At sea, no country matches.
  A name in the text never does.
- **A satellite** is a catalogue number, found by searching the held
  catalogue. An item names it when its subject or a grouped item is that
  number. A name never matches: "ISS (ZARYA)" and "International Space
  Station" are both 25544.
- **Effect,** as for software: within each level, after anything you
  watch, and each says why. The tag says which: "Near Home", "In a country
  you follow", "A satellite you follow". Levels never change.
- **Not in part 2.** Organisations: no rule in the brief raises one, and a
  company can already be watched, which alerts on its changes. Sectors: no
  held source codes a sector. Both wait for a source or a rule that needs
  them.

**Built, part 2 (2026-12-18): places, countries and satellites**

- **On the Yours screen,** a second panel lists what you follow, each
  with the brief's items that concern it now (each opens its panel), and
  three small forms: a place (a name, "latitude, longitude" and a radius),
  a country (from the basemap's list) and a satellite (searched by name
  or number in the held catalogue, added by its catalogue number).
- **Matching** is in the rules' own terms. Each rule passes the position
  its source gives (USGS's epicentre, GDACS's point, the finding's
  position, the launch pad) and any country code it states (GDACS, IODA,
  Launch Library). The brief's tag says which: "Near Fujairah", "In a
  country you follow", "A satellite you follow", and the "Yours:" line
  says how far, which code, or which catalogue number.
- **Stored** in user.db (version 6, `profile_interest`). A saved brief is
  ranked without any of it and says so.
- **Tested.** On made-up positions and codes: a place inside and outside
  its radius, a point that stands for a wide area, a country by code
  first and by land position only where no code is given, none at sea,
  none without the basemap, a satellite by number as subject or grouped
  item and never by name. On the real samples: following 25544 puts the
  space station's close approach first among the elevated items; a place
  about 20 km from the GNSS finding off Fujairah and the United Arab
  Emirates (its position is on land there by the basemap) both match it;
  Denmark does not match the ship stopped in the North Sea, which is at
  sea; every level stays as it was; the saved brief names none of it;
  bad positions, radii, countries and catalogue numbers are refused. The
  browser test adds the station and the place on the screen and reads
  both reasons in the brief.
- **Next.** The analyst summary waits for a model key, and the public
  demo for a host. Organisations and sectors wait for a rule or a source
  that needs them.

### M10 · The map, at a glance

You asked for the map to tell you, at a glance, what is going on and where.
An audit of the Map screen ([MAP-AUDIT.md](MAP-AUDIT.md), with two mockups)
found that the brief's raised items were the faintest marks on it, that
nothing said when or where, and that every layer was downloaded whether on
or off. It sets out seven steps, each useful on its own:

1. **The glance fix.** Numbered pins for what the brief raises, named in
   the headline; a legend by level; launch hazards off at first; only the
   layers that are on are fetched.
2. **Time.** A window (24 hours, 7 days, 30 days), filtered on the server,
   with the newest data time above the headline.
3. **Where.** Place names from Natural Earth, the busiest activity grouped
   and labelled, and "Go to place".
4. **The phone.** The map first, with a sheet under it.
5. **Selecting.** The map moves to what you pick, a finding's evidence is
   drawn, the view is kept in the address, and other screens link to it.
6. **Speed and reach.** No rebuild on every zoom step, a canvas under the
   SVG for dense layers, the keyboard and the scroll wheel.
7. **Extras.** Layer sets, your places, "near here", "new since yesterday".

The audit's questions to you are answered with its own suggestions until
you say otherwise; each step's entry says which it took.

**Done when**
- The two-second test passes on the stored samples, on a laptop and a
  phone: the most important thing on the map is obvious, says what it is,
  and says where.
- Each step adds browser tests against the stored samples.

**Built, step 1 (2026-12-21): the glance fix**

- **Pins.** Each thing the brief raises that has a place is a numbered
  circle, drawn last, over everything, at one size whatever the zoom, in
  the brief's level colour with a darker outline. The numbers follow the
  brief's order. The mark under a pin is not drawn again.
- **Labels.** On a map 600 px wide or more, each pin carries a label:
  what it is, then where, the UTC day, and the kinds of evidence. A label
  goes near its pin, inside the map, clear of the zoom buttons, the other
  labels and every pin, and where it covers least land and fewest other
  marks. Six at most; the rest keep their numbers. On a phone, the numbers
  alone. Where comes from what is already held: the finding's own words
  when they name a place, otherwise the position in degrees.
- **The headline names them:** "2 raised on the map: ship stopped at sea
  and GNSS warning measured". Four or more are counted, not named.
- **Under the map,** "Raised by the brief" lists the same numbers in full,
  and "Not on this map" says what the map cannot show: the 5 brief items
  with no place (4 cyber, 1 space), with a link to the Brief, and any layer
  that is on but holds no data, such as internet outages.
- **A legend by level.** First the pins and the three level colours, with
  a box to hide the pins and see the marks under them; then what is under
  them, counted, with each layer's own shape; then the cells; placement
  last.
- **One new server answer,** `GET /api/map/overview`, built from the same
  layers that draw the marks, so a number always sits on its mark. Held
  data only: it asks nothing of any outside service.
- **Only the layers that are on are fetched.** A layer turned off keeps
  its last copy for 30 minutes, so turning it back on is instant. On the
  samples this is 7 layers of 23 at first.
- **Launch hazards are off at first:** 36 areas, the largest shapes on the
  map, and none raised. (Audit question 3, taken as suggested.)
- **Tested.** On the samples, the server test checks the pins against the
  brief's own list and order and against the findings layer's own marks.
  A unit test checks where labels go and the headline's words. The browser
  test checks the headline, both pins, their labels on a laptop and none
  on a phone, the list under the map, "Not on this map", which layers are
  fetched, and that a pin opens its finding.

**Built, step 2 (2026-12-21): time**

- **A window: 24 hours, 7 days, 30 days or all held, 7 days at first**
  (audit question 1, taken as suggested). The buttons sit beside Map and
  List, and the window is kept in the address (`?window=24h`).
- **Where it ends.** When every source shows a stored sample, the window
  ends at the newest data held, so a sample is not shown as weeks old;
  otherwise it ends now. The line above the headline says which: "Map · 7
  days to the newest data held, 18 Dec 17:25 UTC", or "Map · the last 7
  days, to …".
- **Each layer takes the window in its own terms,** worked out on the
  server and stated in its method:
  - *by item*, each mark by its own time: findings, earthquakes, news-coded
    conflict, ship stops;
  - *by period*, each by the time it lasted, so a drought that began in
    2022 and still goes on is kept: disaster alerts, launch hazard areas,
    airspace restrictions;
  - *whole*, a layer that is one day, hour, scan or list, kept or left out
    by its data time: the aircraft days (GNSS, spoofing, military), fire
    hotspots, radar interference, radiation, cloud, ships now, warnings in
    force, UCDP's monthly release, command-and-control lists, outages;
  - *upcoming*, not limited: launches.
- **Nothing goes quietly.** A layer's row says what the window left out
  ("In the last 7 days: 1 of the 121 held; 120 are older and not drawn").
  A layer the window empties says so in its row, and under the map in one
  line with its newest time ("Nothing from the last 24 hours, so not
  drawn: Earthquakes (newest 11 Dec UTC), …"), with a button for the next
  longer window. A layer that failed is listed there too.
- **The brief's pins stay whatever the window.** They are what the brief
  raises now; one older than the window says so in the list ("before this
  window, still raised"), and its mark is kept in its layer.
- **Links from country pages** open the map on everything held, so the map
  shows what the page counted.
- **On the samples,** the 7-day default draws 104 marks where all held
  drew 226: 1 earthquake of 121 and 2 disaster alerts of 4.
- **Tested.** The window's end and each kind of layer on made-up data; the
  server on the samples (earthquakes by time, GDACS's current alerts kept
  at 24 hours, UCDP's October release left out at 30 days, launches not
  limited, a window not offered refused); the browser test switches 7
  days, 24 hours and all held and reads the counts, the line above the
  headline and "Not on this map".

**Built, step 3 (2026-12-21): where**

- **Names on the map,** from Natural Earth (public domain), bundled: 242
  countries, 288 seas and oceans, and 7,342 towns. Each shows from the zoom
  Natural Earth gives it, only where it fits: after the pins, their
  labels, the busiest labels and the zoom buttons, most important first,
  60 at most. Countries and oceans are in small capitals, seas in italics,
  all in a quiet grey under the marks. Towns are fetched only once you
  zoom in or start typing a place (127 KB), so the first screen costs
  nothing more than 12 KB of country and sea names. (Audit question 6,
  taken as suggested.)
- **Every raised place says where in words.** On land, the most important
  town within 50 km and the country ("near Al Fujayrah, United Arab
  Emirates"), else the country alone; at sea, the sea ("North Sea"), and
  "off" a town if one is within 50 km ("Gulf of Finland, off Helsinki"). The headline
  uses the short form when it names one or two: "2 raised on the map: ship
  stopped at sea in the North Sea and GNSS warning measured near Al
  Fujayrah". The words come from the server, from the bundled outlines, so
  they work offline. Natural Earth's sea outlines are drawn for labels and
  are approximate; the map's notes say so.
- **"Busiest, not raised."** The busiest activity the brief did not raise,
  named and counted, so the map says where things are going on even when
  nothing is raised there:
  - *GNSS interference:* cells where over 10% of aircraft reported their
    accuracy dropping, grouped where each lies within 300 km of another; a
    group needs 3 cells, and the 8 largest are named.
  - *GNSS spoofing:* the 3 places with most aircraft at cruise height
    reporting barely moving, of 3 aircraft or more.
  - *Named* by the country or sea holding most of a group's cells. A group
    on land no wider than 400 km is named "around" the most important town
    within 100 km of its middle (Natural Earth's rank 4 or better), where
    there is one. Each also says what else it reaches ("also: Finland 21,
    Lithuania 14, Poland 11 and 8 more").
  - *Shown* as labels in the data colour, with a count, beside the group
    on the map (on a map 600 px wide or more, as the pin labels), and as
    a list under the map beside "Raised by the brief", with how they are
    found. Spoofing keeps its three places; interference fills the rest,
    8 at most, and only for layers that are on. (Audit question 2, taken
    as suggested.) The method says plainly that this shows where activity
    is, not that anything is wrong.
  - *On the samples,* at 7 days: Baltic Sea 104 cells, Black Sea 98,
    Myanmar 49, around Damascus 17, Caspian Sea 14, around Lahore 13,
    around Moscow 13, the United States 10; spoofing near Moscow 10
    aircraft, Persian Gulf 9, near Amman 8. At 24 hours, none: the
    aircraft day is older.
  - Picking one frames it and opens its strongest cell.
- **"Go to place."** A box above the map finds countries, seas and towns
  by name (whole words first, accents ignored) or a position in degrees
  ("25.12, 56.33"), frames it, and says what it shows: "Showing Moscow,
  Russia. Whole world". Nothing is sent anywhere: it searches the bundled
  names. The map is centred on 0°, so a sea cut by the date line (the
  Bering Sea, say) is framed on the side holding more of it.
- **Fixed on the way:** a layer that is off no longer says "Loading…" in
  the layer list. It was never being fetched.
- **Tested.** The server on the samples: the place words for the raised
  items, sea and town lookups at known places, the busiest groups at 7
  days (exact names and counts) and none at 24 hours, and the names and
  towns served. A unit test for where names fit, the zoom they show at,
  and the place search. The browser test reads country and ocean names on
  the whole world, the 8 busiest and their method, a label on a laptop and
  none on a phone's whole world, that towns are not fetched until wanted,
  then goes to Moscow (towns named round it), to a position, back to the
  whole world, and picks the Baltic group.

**Built, step 4 (2026-12-21): the phone**

- **The map comes first.** On a screen 700 px wide or less, the headline
  gives only its count ("2 raised on the map"), since the labels and the
  list under the map name each item. The window buttons fill one row;
  "Go to place" and Map/List share the next. The map is about half the
  screen tall (46% of it, 300 to 460 px). On an iPhone 13's screen in the
  browser (390 × 664) the map's top is at 357 px, where it was at 630, and
  all of it is on the first screen. The page is about 2,300 px tall, where
  it was 4,901.
- **It opens on what is going on, not the whole world** (audit question
  7, taken as suggested). The view takes the raised pins and the busiest
  groups, with 3° round them. A wide box on a tall map would leave most
  of the map empty, so the view zooms in until the box fills the map's
  height, as far as every pin stays clear of the edges, and 6 times at
  most. It frames only once both the brief's items and the list of
  layers have come, so the view does not depend on which answer arrives
  first. On the samples it opens on Europe to the Gulf, about 4 times
  closer than the whole world. "Show the whole world" goes back.
- **Pin labels on a phone too,** where they fit, kept off the map's own
  buttons. A label is two thirds of a phone map's width, so above or below
  its pin it slides sideways to stay in the map; before, a pin near the
  middle had room on neither side and lost its label.
- **Large tap areas.** Pins, the busiest labels, the zoom buttons, the
  Layers button and the window buttons are 44 px.
- **Layers behind a button.** "Layers · 7 on" sits on the map. Under the
  list, one line says which are on ("7 of 23 on: Corroborated findings,
  Earthquakes, …") with "Choose layers". "Back to the map" closes the
  list and brings the map back.
- **The sheet is the page under the map:** the raised items, then the
  busiest, four at first with "Show 4 more". It is not a sliding panel.
  The audit warns that a sheet's gestures and the map's fight, so one
  finger always scrolls the page and two fingers move and zoom the map. A
  finger dragged sideways across the map shows "Use two fingers to move
  the map" for two seconds.
- **Picking an item from the list moves the map to it,** 4° round it,
  and opens its card. This was planned for step 5 and is done now, on
  every screen size. On a phone the map comes back to the top of the
  screen, with the card under it.
- **Fixed on the way:**
  - On a laptop the layers list scrolls on its own beside the map. Before,
    turning on a layer far down the list scrolled the whole page and took
    the map half out of view.
  - The scroll wheel over a busiest label on the map now zooms the map.
    Before, it scrolled the page.
  - Place names are fitted again once the page's own type has loaded.
    Before, a name could be fitted by the width of a stand-in type and
    left out.
- **Not yet done:** it has been tried only in the browser's phone
  emulation, not on a real phone, as the audit asks.
- **Tested.** Unit tests for keeping a view on the world (centred when
  the map is taller than the world), the box a phone opens on, the view
  it opens at, and pin labels kept off the phone's buttons. The browser
  test, on a phone: the headline's count, the whole map on the first
  screen and about half its height, both pins labelled, 44 px pins and
  labels, the same opening view when the list of layers comes late (the
  test fails without the fix), the layers behind the button and back, a sideways drag that
  leaves the map in place and says how to move it, and picking the GNSS
  finding from the list (the map moves to it, its card opens, both in
  view). On a laptop: no Layers button on the map, the same pick, and the
  wheel over a label zooming the map without scrolling the page.

**Built, step 5 (2026-12-21): selecting**

- **The card sits beside the map, never over it.** On a laptop it is at
  the top of the column beside the map, above the layers, and that column
  scrolls on its own. On narrower screens and phones it is under the map.
  Before, it covered 380 of the map's 794 px.
- **The card names the item's own sources.** A finding names the sources
  of its pieces: the GNSS finding names the navigational warnings and the
  aircraft archive, where the card listed all 20 sources the findings
  layer reads. A ship names its ship report and only the sanctions lists
  that name it: the stopped tanker names the Danish ship report, OFAC's
  list, the UK's list and the EU's list of banned ships, and not the EU's
  financial list. An area names its own source, as before. Where every
  source of a layer applies to each mark (radiation: BfS's reading, with
  DWD's rain round it), all are named.
- **The map moves to what is chosen.** Picking from the list under the
  map, following a link, or choosing a finding anywhere (its pin too)
  moves the map to it. A finding is framed with all its pieces that have
  a place, however far apart, with a third of their spread round them. A
  mark clicked on the map does not move it: it is already in view. With
  the reduced-motion setting, the page jumps instead of gliding; the map
  always jumps.
- **A finding's evidence is drawn.** A dashed line joins the finding to
  each piece that has a place, with a ring at the piece (a dashed ring
  for a piece shown but not counted); everything else on the map fades.
  The card lists the pieces with their distances, and says how far the
  farthest is ("up to 137 km from where it started"). A finding whose
  other pieces have no place draws nothing extra: the tanker's sanctions
  lists name no place, and its card lists them. **Not done:** the
  warning's own area and the outlines of the counted cells. A piece
  carries a position only, so the rings stand at the cells' middles;
  drawing the area would need each piece to name its mark on the map.
- **Deeper zoom.** The map now zooms to 32 times, from 16, so the GNSS
  finding's three cells (about 40 km apart) stay apart even on a phone.
  "Go to place" still stops at 16 times. The 1:50m outlines are coarse
  that close, but readable.
- **State in the address,** so a reload or a link keeps it:
  - `layers=`: the layers that are on, when they are not the defaults.
  - `at=`: the middle of the view and its zoom, to two decimals of a
    degree (about a kilometre).
  - `sel=`: what is chosen, as layer/kind/id.
  - `window=`: as before.
  On a laptop the whole world, where the map opens, leaves `at` out. A
  phone opens on what is going on, so there the whole world is kept as a
  view of its own. Nothing from Yours ever goes into the address.
- **"Show on map" links.** Brief items, Fusion findings and case items
  that the map places link to `/map?item=<subject>`. The map picks the item
  as if from its list, and the address then names the chosen mark. Only
  items the map places get a link: they come from the map's own list of
  raised items, one request of about 0.1 s that the map makes anyway. An
  item the map cannot place says so. A country page's "On the map" links
  open the map framed on the country (`country=UA`), with the layer on.
  Geo's lists link to the country pages, which link on to the map.
- **Audit questions:** none new in this step.
- **Tested.** Unit tests for the address (what is chosen, the view, the
  layers, and anything else refused), for the box round a finding's
  pieces, and for the box round an area, either way its rings wind. The
  server test checks each finding's own sources and placed pieces with
  their distances (102, 113 and 137 km), and each ship's own lists. The
  browser test, on a laptop and a phone:
  - Choosing the GNSS finding draws its three pieces and fades the rest.
  - The card names its two sources and not Bluesky, and does not cover
    the map.
  - The tanker's card names its four sources and none of the others.
  - A reload keeps the layer turned on, the card and the view.
  - Closing the card takes it out of the address.
  - The Brief has two "Show on map" links, and following one opens the
    finding on the map.
  - A vulnerability says it is not on the map.
  - Fusion and a case link the finding, and not the vulnerability.
  - Ukraine's page opens the map on Ukraine.

**Built, step 6 (2026-12-22): speed and reach**

- **Zooming no longer rebuilds every mark.** Marks keep their size on
  the screen through a zoom by a scale on the group that holds them.
  Their sizes are worked out again 0.16 s after the zoom stops.
- **A picture under the map for the dense layers.** The map is now three
  layers, one on top of the other:
  - At the bottom, as SVG: water, land, borders, the cloud picture,
    disputed areas and where a source can see.
  - In the middle, a canvas picture: every cell (GNSS interference,
    fire hotspots, radio interference, military aircraft) and every mark
    with no level of its own, such as earthquakes below the brief's level,
    news reports and stations.
  - On top, as SVG: areas, marks with a level, the chosen item, names,
    pins and their labels. These are the marks you click, reach by
    keyboard and test, a few hundred at most.

  While the map moves, the picture is moved and scaled as it is. It is
  drawn sharp again 0.14 s after the map stops, with a quarter of the
  view spare on each side, so a short move shows no blank edge. Its
  colours are read from the same style sheet as the SVG marks, so both
  themes match. Cells of one shade are drawn together, one fill per shade.
- **What is under the pointer** in the picture is found from the list it
  was drawn from:
  - a point within its drawn size, plus 4 px (14 px for a finger);
  - a cell inside its outline, or within 3 px (8 for a finger) if it is
    only a few pixels wide.

  Hovering, clicking and tapping work as on the SVG marks. The picture
  says what it drew, by layer and count (`data-drawn`), so the tests
  still count cells.
- **Measured** on a laptop-sized window, as the time the browser is busy
  for one step (the middle of three). "4× slower" is the processor slowed
  four times, roughly a mid-range phone.

  | Layers on | SVG elements, before → now | Zoom step, before → now | Zoom step, 4× slower, before → now | Drag step now, normal / 4× slower |
  |---|---|---|---|---|
  | default | 2,084 → 325 | 17 → 13 ms | 71 → 23 ms | 13 / 30 ms |
  | ten | 11,380 → 326 | 74 → 13 ms | 347 → 45 ms | 13 / 37 ms |
  | all | 25,460 → 802 | 126 → 13 ms | 605 → 37 ms | 9 / 23 ms |

  The audit's goal was a zoom step under 50 ms with every layer on and
  the processor 4× slower. The first step of a run is often slower (up to
  64 ms), and runs vary by about a third. Before, the moment after a zoom
  ended could hold the browser for up to 2.2 s; now nothing over 50 ms
  was seen. Two more fixes: a pin's label now looks only at the marks
  near it, not all 16,000, and the view is written to the address without
  updating the rest of the page. Together they took a drag step's script
  time, with every layer on and 4× slower, from 33 ms to 7 ms.
- **The scroll wheel scrolls the page.** It zooms the map when Ctrl (⌘
  on a Mac) is held, or after a click on the map, until the pointer
  leaves it. A plain wheel over the map shows a short hint: "To zoom,
  hold Ctrl as you scroll, or click the map first". Pinching on a phone
  is as before. The line above the map says so.
- **The keyboard.**
  - Every screen now starts with a "Skip to the page" link, past the
    navigation's links.
  - The map is one stop. Arrows move it, + and − zoom, 0 shows the whole
    world, and Escape closes the card. A screen reader reads these
    instructions with it.
  - Tab then steps through the pins (by their labels, where they have
    one) and the marks with a level. Enter or Space chooses.
  - When something is chosen, a hidden line tells a screen reader what
    and where its card is: "Chosen: Ship stopped at sea: ANATOLY
    KOLODKIN. Its card is beside the map."
  - The picture's thousands of marks are not Tab stops. The List view
    holds them all as text.
- **The hover box says more.** Under what the mark says, a line gives its
  layer, its time and its source, for example "GNSS spoofing, from
  aircraft · 15 Dec 11:40 UTC · from Aircraft archive, by day". Where
  marks overlap, it says how many more are there and names the first.
  Near the map's bottom edge it slides up beside the pointer, so the edge
  never cuts it.
- **Overlapping marks.** A click chooses the top mark. Its card lists the
  others at that place ("One more mark is at this place:"), each a
  button that chooses it. The top mark is the most important one: a
  pin, then a mark with a level, then the picture's marks, the last
  drawn first.
- **On touch,** a tap chooses the mark and opens its card, with the
  others at that place, rather than showing a hover box. A box that
  vanishes when the finger lifts is hard to read; the card stays.
- **Audit questions:** question 5, the engine, is answered with the
  audit's suggestion: keep SVG on Equal Earth, add a canvas underneath,
  and record it in §2 in place of MapLibre. Done.
- **Not done.** Not yet tried on a real phone, only emulated.
- **Tested.** Unit tests for what is under the pointer: the top mark
  first, points over cells, the room round a point, a finger's larger
  room, and a cell a pixel wide at the whole-world view. Also the
  glyphs' shapes. The browser tests, on a laptop and a phone:
  - Each layer's count, from what the picture drew (1,082 GNSS cells,
    11 spoofing places and so on), for each window.
  - The wheel scrolls the page and shows the hint; with Ctrl it zooms;
    after a click it zooms.
  - The keyboard, on a laptop: the skip link, + and − and the arrows, 0,
    Tab to a pin's label, Enter, the line read out, Escape, and Tab to a
    finding's mark.
  - Hovering a GNSS cell names its layer and source; a click (a tap on a
    phone) opens its card.
  - A spoofing place over a cell says "1 more here"; its card lists the
    cell, and choosing the cell lists the place in turn.
  - The radiation test zooms with Ctrl held.
  - A fix to an older test: on a phone, the map's cloud picture test now
    expects the sharper picture of the part in view over the whole one.
    The phone opens zoomed in, so both are drawn; the test had counted
    one, and failed about one run in ten.

**Built, step 7, part 1 (2026-12-22): sets, yours, new, colour**

- **Layer sets** (audit item 13). Above the layer list, a row of
  ready-made sets: What’s going on (the layers on at first),
  Interference, Maritime, Conflict, Air, Hazards and space, and Cyber.
  Each keeps the corroborated findings on, so what the brief raises stays
  in view. A set is written into the address as its layers, so a link
  still opens the same map. Change any one layer and the row says "Your
  own choice of layers". The full list stays under "All layers". A layer
  with more than three sources shows them behind "Sources (20)", so the
  findings row is no longer 20 buttons and 20 keyboard stops. On a phone
  the sets show even with the list shut.
- **Yours on the map** (item 18). Your followed places are drawn as quiet
  dashed rings, their true size on the ground, under every mark, with a
  "Show them" box in the legend. "Go to place" lists your places and
  countries first, and all of them as soon as the box is chosen, before
  anything is typed. A raised item that concerns something you follow
  says so first: "Yours: near North Sea watch · North Sea · …". All of it
  is drawn in your own browser from your own server's profile. None of it
  shapes a request to a source, and none of it goes into the address:
  going to one of your places stops the view being written there, until
  you go elsewhere by another way.
- **New since yesterday** (item 17). A raised item first seen by
  Tesserae in the 24 hours before now gets a thin ring round its pin and
  "New:" before its name, on the map and in the list, and the legend
  explains the ring. A stored sample is never new, nor anything that has
  a sample among its reasons, nor anything that came with the first load.
  The busiest groups (level 2) are not marked: they are counts over the
  window, and a count has no first-seen time.
- **Country colour** (item 20). Countries are shaded in their own slate
  blue scale (`--map-country`), not the data teal, so the C2 countries
  and the GNSS cells no longer blur together.
- **The map follows the theme** (item 21). PLAN §5 now says the map is
  light in the light theme, with outlined marks; the globe stays dark.
- **Audit questions**, each taken as the audit suggested:
  - 4, the map in the light theme: keep it light and change PLAN. Done.
  - 9, your places: shown as quiet rings by default.
  - 10, "new": new since yesterday, not since your last visit, so
    nothing about your visits is kept for it.
  - 12, layer sets: the audit's own guess of seven sets.
  - 8, outages, has no suggestion in the audit. My call: keep it as it
    is, on at first, and listed under "Not on this map" while none is
    held. Say if you want it otherwise.
- **Still to come in step 7:** "What do we hold near here?" (item 19)
  and a view centred on the Pacific (item 22, question 11).
- **Tested.** Unit tests for the sets (each set's layers, the default
  set, a matching set found again from the address), for yours (a
  place's frame, finding yours by a word, the words a raised item
  carries, rings only with a position and radius) and for "new" (24
  hours, no first-seen time, a time after now, a sample alone or beside
  live data). The server's map test checks the samples are never new.
  The browser tests, on a laptop and a phone:
  - Sets: their names, 44 px buttons on a phone, Interference written
    into the address and drawing GNSS, spoofing and radio interference
    only, "Your own choice" after a change, Cyber with C2 shading 28
    countries and its sources behind "Sources (20)", and back to What’s
    going on.
  - Yours: a place and a country added through the server, the ring
    drawn, the raised ship saying "Yours: near North Sea watch", Go to
    place listing yours before anything is typed and first when typed,
    no view in the address after going there, and the rings hidden by
    their box. The profile is cleared after.
  - New: the real answer marks nothing new; with the first item changed
    in the browser to new, its ring, its hover words, the legend and the
    list.

**Built, step 7, part 2 (2026-12-22): near here, and the Pacific**

- **What is held near here** (item 19). With nothing chosen, a click or
  a tap on an empty spot opens a card: "Near here: near Berlin,
  Germany", and what is held within 100 km. It looks in every layer,
  whether it is on or off, and in all the time held. Each layer with
  anything near gets a group:
  - its name and how many of its marks are near;
  - its nearest five, each with how far away it is and when;
  - how many more are further off, its sources, and whether it is a
    stored sample.

  Choosing one turns its layer on, moves the window to "All held" if it
  is older than the window, and opens its card. Distances are to a mark,
  to a cell's middle, or to an area's nearest corner. Inside a cell, an
  area or a shaded country it says "Here, inside it". Marks placed only
  at a country's middle are left out, and the card says how many: their
  position is not where they happened. Layers with nothing held are
  named. Where nothing is held, it says so: "That is what this computer
  holds, not proof that nothing happened there". The spot and its 100 km
  circle are drawn on the map. With a card open, a click on an empty spot
  closes it instead, so clicking the map to zoom with the wheel never
  piles up cards; Escape closes it too. The spot is not written into the
  address. It needs a pointer or a finger; with the keyboard, Go to place
  and the List view do the same work.
- **One new server answer,** `/api/map/near?lat=&lon=`, over held data
  only. It reads every layer once into a small index of positions, kept
  until the stored data changes or ten minutes pass (some layers count
  back from now). Measured here: the first look about 3 s (6.5 s on a
  server just started), then about 5 ms.
- **A chosen mark outside the window** now says so, with a "Show all
  held" button, where its card used to show nothing.
- **Centred on the Pacific** (item 22, question 11). A line under the
  map says where the map's edge runs, with a button: "Centre on the
  Pacific" turns the same Equal Earth projection to 150° E, so the edge
  runs down the Atlantic at 30° W; "Centre on 0°" turns it back. It is
  in the address (`centre=pacific`), so a link keeps it, and the map
  opens afresh on the whole world when turned. The cloud picture's own
  arithmetic takes the centre too. A cell cut by the new edge is drawn
  in two pieces, as before at 180°, but is not found under the pointer;
  the List view and "near here" still list it.
- **Audit question 11,** the Pacific: taken as the audit suggested, an
  option, off at first.
- **M10 is built:** all seven steps of the audit's part 5. Not yet tried
  on a real phone, only emulated.
- **Tested.** The server: near the stopped tanker, its stop and its
  finding at 0 km, layers nearest first, each count whole and each list
  nearest first, a layer that is off read too, outages named as not
  held; in Berlin, Germany's C2 shading and a military cell at 0 km; mid-
  Pacific, nothing; a bad position refused; nothing asked of any outside
  service. Unit tests: the turned arithmetic agrees with d3's turned
  projection, finds each point again, and draws each pixel of the cloud
  picture from the grid point under it, across the date line. The
  browser tests, on a laptop and a phone:
  - Near here: a click on Berlin, its card with radiation, military
    aircraft and C2 groups (all off at first), its sources and "a stored
    sample", the spot drawn, Germany chosen from the C2 group turning that
    layer on and opening its card; mid-Pacific, "Nothing held"; a second
    click closes the card.
  - The Pacific: the line under the map, the GNSS finding at 56° E moving
    from east of the middle to west of it, every GNSS cell still drawn,
    the hover at the middle reading 150° E from Himawari, a reload
    keeping it, and back to 0°.

**Built, the page redesigned (2026-12-22): what and where, at a glance**

You tried the finished seven steps and said the map still looked pretty
much the same. You were right. The steps had put new things on the old
page, and they had been judged on the stored samples, which raise two
items. With a day of live data the page raised twelve, and it failed the
glance test: the headline said only "12 raised on the map", ten of the
twelve pins were bare numbers, the interference was gone because its one
day had just left the 7-day window, and the map was still the same small
box beside a column of layers. The page is now built round the map:

- **The map takes the width of the page** and fills the first screen: at
  1440 by 900 it covers a little over twice the area it did. Where the
  window is short, the far south is cut first. On wide screens the page may be up to
  1,800 px wide. The layers wait behind "Layers · 7 on"; they open beside
  the map and scroll by themselves, so what a change does is seen.
- **A pin says what it is.** An icon for the kind of thing (outage,
  earthquake, ship, interference and so on) in the brief's level colour
  takes the place of a number, with a two-line label: "Internet outage /
  Tunisia · 13 days". Every pin with room gets one, up to 16, not six.
  Where there is no room near a pin its place alone is shown, and no
  label's line crosses another label or pin. Pins at one spot share a
  label ("+1 here").
- **The headline names what is going on, however much there is,** by kind
  and place: "Internet outages in 7 countries, earthquakes (Turkey,
  Japan), ship stopped at sea in the North Sea and GNSS interference near
  Al Fujayrah". Two items in one place are not called two events: USGS and
  GDACS can report the same earthquake, and Tesserae never joins them by
  a name.
- **An older aircraft day stays, with its date.** GNSS interference,
  spoofing and military aircraft come from one day of the aircraft
  archive, fetched only when you ask (3 to 4 GB). Its newest day is now
  drawn for up to 30 days, and the map says so: "GNSS interference and
  GNSS spoofing: from 15 Dec UTC, the newest day held". With 24 hours
  chosen it is still left out. This is a fifth way for a layer to take the
  window, *latest*, beside the four in step 2.
- **Colours that let the raised items stand out:** quieter grey for the
  marks nothing raises, in both themes, and deeper water in the light one.
- **A chosen item's card lies over the map,** on the side away from the
  item, and the map frames the item in the part left clear. When many
  other marks are under the same click, they wait in a fold below the
  card's own words.
- **A one-line key under the map,** which also says what blank means
  ("blank: none heard"). The full key, the switches for the pins and your
  places, and the help are in a fold below it.
- **On a phone** the page keeps its order, with the new pins, labels and
  headline.
- **Tested.** Checked by eye on both a day of live data and the stored
  samples, at laptop, wide and phone sizes, light and dark. Unit tests
  cover the labels (none overlapping, no line crossed, none for a pin
  under a card), the headline on a day like 22 December and the 30-day
  rule. The browser tests check that the map takes the page's width and
  fits the first screen, that a card covers none of its item's pieces,
  and the layers panel. The live day holds IODA's data, which may not be
  shared, so no picture of it is kept here.
- **The lesson:** judge a screen on a day of live data, not only on the
  samples.

**Built, marks that are pictures (2026-12-22): readable without the key**

You said the redesign was better, but the squares and triangles still
needed the key: "even if the map didn't have a key we should generally be
able to pick up what's going on". Each layer had been given an abstract
shape. Now every mark is a picture of the thing itself:

- **One picture for each kind of thing.** Crossed swords for fighting, a
  person for an attack on civilians, a wave for a flood, a flame for a
  fire, a pin struck out for GPS interference, an anchor for a ship
  stopped, a rocket for a launch, and so on: 32 in all, in
  `apps/web/src/pages/map/symbol-paths.ts`. All but the radiation sign are
  Google's Material Symbols (Apache 2.0); that sign, and the hull a moving
  ship is drawn as, are our own.
- **The source chooses the picture, never a word in the text.** GDELT's own
  action code, UCDP's own type of violence, GDACS's own hazard type, and
  the kind Tesserae already reads from a sea warning.
- **Ships and aircraft on the move point the way they are going,** seen
  from above, where the source gives a direction. An earthquake is rings,
  wider the stronger it is, with its magnitude beside it from 5.5.
- **A picture where there is room, a dot where there is not.** The
  weightiest come first and no two lie over one another. Zoom in, and
  more dots become pictures. A shaded field of cells carries a few
  pictures that say what the shading is.
- **A hollow picture is not at a point:** it stands for a wider area, and
  a broken ring stands for a whole country.
- **Quiet colours by family,** one for conflict, one for GPS, one for the
  sea and so on. Amber, orange and red still belong only to what the brief
  raises.
- **Deadly fighting is on at first.** UCDP's researched events were off,
  so the map of what is going on left out the wars. They come a month at a
  time, some weeks behind, so the newest month is drawn for up to 75 days
  after it ends, and the map says so: "Newest held · Deadly fighting: to
  31 Oct". With 24 hours chosen it is left out. A place with fewer than 10
  deaths is a dot until you zoom in. Conflict coded by machine from the
  news is grey beside it, so the two are not taken for one another.
- **Labels say what, not only how many.** "Ukraine / ~6,200 killed, Oct",
  "Baltic Sea / GPS interference". The count is the sum of UCDP's best
  estimates for the month, rounded to two figures because they are
  estimates; the list under the map gives it in full. That list is now
  called "Also going on". UCDP codes Gaza and the West Bank to Israel, so
  that label reads "Israel and Palestine".
- **Plain words.** The map says "GPS interference" and "False GPS
  positions". The full key says that GPS stands for every satellite
  navigation system (GNSS). The layers keep their exact titles in the
  layers panel, and findings keep their full names on their cards.
- **A place you go to is always named on the map,** even where a mark
  would have taken the room.
- **Tested.** Unit tests: every kind of mark has a picture, a word and a
  colour; the weightiest gets its picture first and none overlap; a dot is
  found under the pointer only where the dot is; cells' pictures keep
  their distance. The server's tests check each layer's picture, UCDP's
  month under each window, and the deaths by country. The browser tests
  read which pictures the map drew (`data-pictured`).

**Built, wars seen from across the room (2026-12-22): one mark for each country**

You pointed to defconlevel.com's conflict map: cheesy, but the right idea,
and one to improve on. What it does well: whole countries are tinted, the
pictures are bold, and each mark carries its age. What it does badly:
bubbles with a number and no word for what it counts, tints that show US
military commands rather than fighting, and a year of events all in alarm
colours. Tesserae's map had the opposite fault: hundreds of small swords,
with no sense of where the wars are.

- **A country where many were killed is shaded,** by the deaths from
  organised violence, attacks on civilians included, that UCDP's
  researchers counted in their newest month: one shade from 100, a darker one from 1,000. On
  the stored samples that is 15 countries, and Palestine with Israel. The shade is a muted plum, not
  red: it is a count, and red still means "raised by the brief".
- **One mark for each of those countries,** larger with more deaths, with
  its name and its count beside it: "Yemen / ~1,600 killed, Oct". The
  places themselves are faint dots under it. Zoom in, and each place has
  its own mark.
- **A range where one number would mislead.** UCDP's best estimates for
  Ethiopia add up to 388 deaths, its low ones to 378 and its high ones to
  4,898. Where the high ones add up to at least twice the best, the label
  runs from low to high: "380 to 4,900 killed, Oct". The shade and the
  order follow the best estimates.
- **A mark gives way to a pin, and is seldom lost.** Where its deadliest
  place is covered, the mark stands at another deadly place in the same
  country. Where none is clear, it may be partly covered. Where too little
  of it would show it is left out: the country stays shaded, and choosing
  its land opens its card.
- **A country opens its own card,** from its mark, its label, its shaded
  land or the list: its count, then its deadliest events,
  and how many more there are. The list view has the countries first.
- **Israel and Palestine** are counted together, because UCDP codes them
  so. Both are shaded, and the card says why.
- **News is no longer drawn as fighting.** GDELT's events are read from
  the news by a machine, 15 minutes at a time, and nobody checks them. They
  were small swords, police badges and shields beside UCDP's. They are now newspapers,
  and only small dots until you zoom in.
- **Every earthquake says its strength and day** beside its rings, where
  there is room: "M5.7 · 19 Dec". One under 5.5 is a dot until you zoom
  in.
- **Labels keep out of each other's way:** no line crosses a label, a
  country's line crosses no other line, and a country's label is not put
  nearer to another country's mark unless a line joins it to its own.
- **One shade over the world at a time.** With fighting shaded, the pale
  tints that showed where aircraft were heard, or where the radar passed,
  are not drawn, and the key says "not measured everywhere" instead. Small
  ones, such as the sea where ships were heard, stay. Turn deadly fighting
  off and the others are back.
- **What it cannot show.** UCDP publishes some weeks behind, so on 22
  December the shading is October's, and the map says so. Where there is
  no room, a country may be shaded and marked with no name beside it;
  hovering, choosing it or the list view names it.
- **Four reviews before it was finished,** each by a separate agent that had
  not built it: the code, the docs, a laptop's screen and a phone's. They
  found what the tests had missed, and these are fixed:
  - Clicking a country's mark opened a place under it, not the country.
  - A tight label lost its month, so October's dead could read as this
    week's. Now it keeps the month, or gives the name alone.
  - With a short window the headline named older items as if they were from
    it. Now it says "Still raised:" before them. An outage under way counts
    as current, however long ago it began.
  - A short pin label said only where ("Turkey"). Now it says what, as the
    map already shows where. The strong earthquake off Hokkaido gives its
    strength, "M7.1".
  - A label for a wider area could cover another place's picture. Now it
    does not, except for the gravest wars.
  - "+" zoomed into empty sea. From the whole world it now goes to what is
    raised nearest the middle.
  - A phone opens on part of the world: a button now counts what is raised
    outside it, and shows the whole world.
  - The list view put raised items after 1,082 GPS cells. Now they are first.
  - The cloud picture's labels gave a time without its day. Now an older one
    is dated, on a phone too.
  - A drought looked like GPS interference: a drop and an upside-down drop,
    both struck out. It is now the sun over cracked ground, named where
    there is room and dated as what lasts: "Drought, since 21 Apr".
  - In dark mode the fires' colour was close to the orange for "High". It is
    now a quieter brown.
  - "Centre on 0°" now says "Centre on Europe and Africa".
- **Tested.** Unit tests: the 15 countries, their counts, shades and
  ranges against the captured release; the mark's places; which marks may
  be partly covered; the words beside a mark; lines that cross; what a
  click finds; the headline for a short window. The browser tests check
  the shading, the marks at each zoom, and a country's card, from the list
  and from its land.
- **A switch that sprang back, on the Alerts screen.** Found while running
  the tests: a rule just switched showed its old state for a moment, and a
  second click in that moment was lost. Now it waits for the list.
- **The browser suite cleans up after itself.** Each run left a 340 MB data
  folder in the machine's temporary folder; after enough runs the disk was
  full. The folder is now deleted when the run ends.

**Built, one view with everything (2026-12-22)**

The account holder liked the redesign and asked for "one view with
everything at the end", with "What's going on" kept as it is.

- **"Everything", the last of the sets.** It turns on every layer the
  server lists, so a new layer is in it without being named. The map still
  opens on What's going on. As with any set, the address keeps its layers.
- **Nothing is left out quietly.** Only one of the two country layers could
  be on at a time, so one was always missing. Now both can be. Two
  shades on one country can't both be read, so the servers controlling
  malware shade countries only when nothing else does, as in Cyber.
  Otherwise each country has a mark at its middle, dashed as for "country
  only", with its number of addresses. The highest numbers have room first.
- **The wars still show through.** At full strength the cloud picture hid
  the shade of the countries at war. Over shaded countries it is now drawn
  at under half strength, and its swatch in the key with it. With more than
  twelve layers drawn, the satellites' names give up their room on the map:
  the scans' times are then in the key, and an old scan's day in the note
  in the map's corner. With fewer, as from the Imagery screen's link, each
  satellite's part keeps its name and time.
- **It says when it is not finished.** Every layer together takes about 3
  to 4 seconds to load on the build machine, against about 1 for the opening
  view. Until then the map's corner says "Loading 14 more layers…". Once
  drawn, zooming and moving stay as smooth as before.
- **What it cannot show.** Most marks are dots at the whole-world view, as
  there is no room for thousands of pictures. Layers that hold nothing for
  the time window are on but draw nothing, and are named under the map.
- **Tested.** Unit tests: the last set is every layer, a new one too, and
  one layer short of it is a choice of one's own. A browser test presses
  the button on both sizes and checks every layer is on, the pins are all
  still there, the fighting and the servers have their pictures, and a
  reload keeps it.

---

## 7. Quality bar

**Definition of done, for every feature**

1. Built and tested against real captured data.
2. Source, data time and mode visible wherever its data appears.
3. Works with networking disabled.
4. Fails alone: its panel has its own loading, empty, stale and error states.
5. Passes the two-second check on desktop and phone.
6. Reachable from the keyboard and from search.
7. Has a detail panel with links to the original source.
8. Any computation has a Methods entry stating its limits.

**Tests**

| Layer | What it proves |
|---|---|
| Contract | Each parser handles the real captured response. A format change fails here first. |
| Reference | Propagation against published vectors. Passes against an independent tool. Closest-approach timing precision. |
| Property | Element lines keep fixed columns and valid checksums through every code path. |
| Analysis | Urgency tiers, posture rules and fusion rules against recorded real cases, including negative controls. |
| Passive-only | No request can reach an investigated host. The page makes no third-party request. |
| Offline end-to-end | With the network blocked, every screen renders from samples with no console errors. |
| Isolation | Killing any one source leaves every other panel intact. |
| Visual and accessibility | Screenshots at two sizes per screen, automated accessibility checks, colour-blind check of the severity scale. |
| Performance | Stated budgets are measured: brief response time, globe frame rate at full catalog, screening time. |

---

## 8. Lessons already paid for

| Lesson from the prototype | Mechanism here |
|---|---|
| Capture a real sample before writing code | A source module is not accepted without a captured sample and a contract test. |
| Identify by official ID, never by name | Entity identity is an ID. Merging by name is not possible in the model. Run ledger reconciles counts. |
| Store latest state, not a rolling window | Storage classes (3.3). Streams never enter the durable store. |
| Check what a source returns by default | Every manifest states sort order and pagination explicitly, and the contract test asserts the newest record is recent. |
| Famous feeds can be nearly empty | Volume recorded in SOURCES.md and checked on every run. A view is not built on a source below a minimum volume. |
| Cached copies can be old | Data time comes from the payload. The capture route is recorded. Staleness is judged on data time. |
| Small rounding matters | Times are never rounded in computation. Regression test for the 15 km case. |
| Element lines have fixed columns and checksums | Byte-exact storage, checksum verification on ingest, property tests. |
| Placeholder data causes false alarms | No synthetic objects in the app. Samples cannot raise alerts. Co-located objects are labelled. |
| One failing source must not blank the app | One query and error boundary per panel. Query keys include the view, so a view never receives another view's data. |
| The environment may block sources | Mirrors and the capture commands (3.1). Live verification on your machine. |
| Rejected looks | Design language (section 5) and the two-second check. |
| A source can report an artefact of its own measurement (found in M1) | Rules look for patterns no real event produces, such as many countries failing in the same five minutes, and leave them out with a stated note. |
| A "modified" date can move when nothing happened (found in M1) | Recency is judged on the event's own time, never on when the record was last touched. |
| A model change looks like a world change (found in M2) | Every EPSS chart breaks its line at a model change, and no movement is computed across one. |
| A score without a record looks complete (found in M2) | A list item states what is not held ("No description in the data held") instead of filling the gap with an ID. |

---

## 9. Risks

| Risk | Response |
|---|---|
| **The build environment reaches only the hosts it is allowed.** The M1 sources were allowed on 2026-12-11. | Each milestone lists the hosts it needs when it starts. `verify-live` also runs on your machine. |
| Sources change format, terms or disappear. This is the normal state, not an edge case: the one-day check found abuse.ch locked down, ACLED and aisstream.io gone for individuals, two NASA instruments ended, catalogue numbering overflowed, and four services moved host. | Contract tests, run ledger, Sources page, and one module per source so damage is contained. A source that still answers but has stopped updating is caught by judging staleness on the data's own dates. |
| Terms forbid redistributing some data | Sample policy (3.1). Those panels explain themselves instead of showing invented data. |
| Scope is very large | Thin slice first. Modules are independent. The definition of done is not relaxed to go faster. |
| Fusion produces convincing false positives | Kinds not sources, base rates, fixed wording, negative controls. |
| Full-catalog rendering or screening is too slow | Worker threads, typed arrays, staged screening, primaries-versus-catalog instead of all-versus-all, measured budgets. |
| Catalog numbering outgrows the classic element format | The modern record format is canonical from day one. |
| Legal position of radio reception and social monitoring varies | Documented caveats, user-configured sources, respect for each service's terms. |
| The tool itself is attacked through its data | Section 3.12. |

---

## 10. What I need from you

None of these block M0.

1. **Repo visibility and licence.** I am assuming public, with Apache-2.0 for
   code and each source's own licence for data. Say if you want otherwise.
2. **Where it will run.** Laptop only, or an always-on box. Alerts and
   receivers are far more useful always-on. The design supports both.
3. **Free keys.** SOURCES.md ranks the ones worth registering for. None is
   required. The first five are abuse.ch, ransomware.live, Space-Track,
   Cloudflare Radar and a read-only GitHub token.
4. **Access to the sources.** Done for M1 on 2026-12-11, through a separate
   "Tesserae" environment so your other repositories are unaffected. Later
   milestones will ask for more hosts as they start.
5. **Receiver location.** No longer needed from you: set it in the pass
   planner on the Space screen, or let the browser ask your device. It is kept
   in that browser only and never sent to the server.
