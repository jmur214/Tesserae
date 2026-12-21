# Map audit

21 December 2026. An audit only: no code was changed.

**Which copy I looked at.** I could not reach your running copy at
`http://127.0.0.1:4600/map`: this session runs on its own cloud machine.
So I started my own copy from the stored samples (`pnpm install`,
`pnpm build`, `pnpm start:offline`) on port 4630, with its own data
folder outside the repository. Everything below comes from that copy.
It is real data, captured 11 to 18 December 2026, so it is dated. Your
copy holds live data. Its counts will differ, and layers that need
collecting first (internet outages, for one) may show there. I did not
touch Yours, alerts, rules or cases in either copy.

**How I looked.** Chromium in a container with no graphics chip, at
laptop size (1440 × 900) and as an iPhone 13 and a Pixel 7. Speeds are
for comparing one case with another, not promises about your machine.
Screenshots and scripts stayed outside the repository. The two pictures
in `docs/map-audit/` are mockups, drawn from the sample data by a script
outside the app. They contain no IODA, RIPEstat or UN data.

---

## 1. For you, in one page

### The glance test

**Laptop, five seconds.** I could tell that "2 things on the map are
raised in the brief", but only from the headline text, not from the map.
I could not tell what they were or where. On the map they are two small
amber rings, about 10 px across, among 226 grey marks. There are no place
names, no labels and no dates anywhere on the map. What caught my eye
first were the launch hazard strips in empty ocean.

**Phone, five seconds.** There is no map on the first screen. It starts
630 px down a screen 664 px tall, so 34 px of it shows, under the tab
bar. Scrolled into view, the map is 356 × 174 px. The middle-sized mark
is 3 px across, and what you can tap is 7 px.

**Result: it fails on both.** The map shows that the app holds a lot.
It does not say what is going on, or where.

### What most holds the map back

The app already knows what matters. The brief raises two things that
have a place: a tanker on three sanctions lists that stopped 2.2 hours at
sea in the North Sea, and GNSS interference off Fujairah that a
navigation warning announced and aircraft measured. The Geo screen knows
the busiest regions. The fusion step looked at 20,224 items to find
those two.

The map throws that ranking away. It draws everything it holds at the
same weight. The two raised items are 2 of 228 marks (0.9%), and they are
drawn in the faintest colour on the map: amber on light land is 2.6 to 1
contrast, while the grey marks are 9.8 to 1. Over half the marks (121 of
228) are earthquakes from 16 November to 11 December. None of them is
raised, and only one falls in the last seven days of data. Nothing on the
map says how old anything is.

### The five changes that would add most, in order

1. **Make the raised items the loudest thing on the map.** Numbered pins
   with a dark outline and a short label: what, where, when ("Listed
   tanker stopped 2 h at sea · North Sea · 15 Dec"). The headline names
   them in words. *Size M.*
2. **Add the time window that PLAN promised:** 24 hours, 7 days, 30 days,
   all held. Start at 7 days, and print the window and the newest data
   time on the map. Nothing older than the window is drawn. *Size M.*
3. **Label the busiest activity that is not raised**, in the data colour,
   never the warning colours: "Baltic 104 cells", "Black Sea 98",
   "Spoofing · 10 aircraft, Sheremetyevo". Add quiet country and sea
   names. *Size M.*
4. **On a phone, put the map first.** The raised items go in a sheet
   under it, and the layers go behind a button. Tapping an item moves the
   map to it. *Size M.*
5. **When you pick something, show where it is.** The map moves to it,
   the card lists that item's own sources (today it lists 20 unrelated
   ones), and the address keeps your layers, view and selection, so a
   reload or a link brings you back. *Size S to M.*

None of these needs a new source or breaks a rule. The place names need
one new bundled file of public-domain names (Natural Earth).

---

## 2. The default view I propose

![Proposed default view on a laptop](map-audit/default-view-laptop.png)

*Mockup, laptop (1440 × 900). Drawn from the stored samples, outside the
app. Rough: positions and wording are close, not exact.*

![Proposed default view on a phone](map-audit/default-view-phone.png)

*Mockup, phone (390 × 844). Same data, framed on what is going on.*

### The idea: three levels, never more

Everything on the default map belongs to one of three levels. Each level
has its own look, and the look says how much it matters.

| Level | What goes in it | How it looks | Words on the map |
|---|---|---|---|
| **1. Raised by the brief** | Each item the brief raises that has a place. Today: the tanker and the GNSS finding. | A numbered circle, 24 px across, filled in the severity colour, with a dark outline in a darker shade of that colour and a white number. On a phone the tap area is 44 px. | Yes, always: a white label with a coloured edge, joined by a thin line. Line 1 says what. Line 2 says where, when, and what kinds of evidence. |
| **2. Busiest, not raised** | The strongest activity the app measured, grouped into regions: GNSS cells over 10% within 300 km of each other, the spoofing places with most aircraft, and Geo's leaders for whichever layer is on. At most eight labels. | The data colour (teal), never amber, orange or red. | Yes: name and count with its unit ("Baltic 104 cells"). |
| **3. Context** | Everything else in the window: earthquakes, news-coded conflict, hazards. | Small, grey, faint. | No. Hover or tap for details. The legend gives the counts ("Earthquakes 1 · news-coded conflict 74 places"). |

The rule that severity colour belongs to brief-raised items only (a PLAN
decision) stays. Level 2 is labelled so you can see where the activity
is, but it is never coloured as a warning.

### The parts of the screen

**The headline and the line above it.** The small line above gives the window and the newest
data time: "MAP · WHAT'S GOING ON · 7 DAYS TO THE NEWEST DATA HELD, 18 DEC
17:25 UTC". In sample mode the window ends at the newest data held, not
at now, and says so. The headline names the level 1 items in words: "2
raised: a listed tanker stopped in the North Sea, and GNSS interference
off Fujairah". With none raised: "Nothing raised. Busiest: GNSS
interference over the Baltic and the Black Sea."

**The controls, in one row.** The window (24 h, 7 days, 30 days, all
held), "Go to place", and the layer set ("Layers · What's going on").

**The map.** On a laptop, the whole world in Equal Earth. Cut off the far
south (below 60° S) when nothing shown is there. Country names are quiet
(12 px, grey capitals) and appear only where there is room. Sea names and
towns appear as you zoom in.

**The legend, on the map.** Three rows, one for each level, plus the
counts of what is in level 3. It no longer explains placement (exact,
wider area, country only). That moves into each item's card, where it
belongs.

**Under the map: three columns.**
- *Raised by the brief*: the same numbers as the pins, with the full
  wording, position, time and sources.
- *Busiest, not raised*: the level 2 groups, each with its method in a
  few words ("cells where over 10% of aircraft lost accuracy · 15 Dec").
- *Not on this map*: what you would miss by looking only at the map.
  "Internet outages: not held. Collect them on this computer to see
  them." "5 brief items have no place: 4 cyber, 1 space, on the Brief."
  A layer that failed says so here too.

**On a phone.** A short header ("2 raised on the map") and the window
button. The map fills about half the screen, framed to fit levels 1 and
2, not the whole world. The Layers button sits on the map. A sheet under
the map lists the raised items and the busiest groups. Tap one and the
map moves to it while the sheet shows its card. The full list view stays
for anyone who wants text only.

### What is left out of the default

- **Launch hazards** (36 areas). They catch the eye most and are not
  raised. They move to a "Space" set of layers.
- **The "aircraft seen" tint** for GNSS coverage. It turns land grey at
  world view. It stays in the "Interference" set, where it matters. The
  legend still says that interference is only measured where aircraft
  fly, so a blank place is not read as "no interference".
- **Internet outages** while not held. The slot shows in "Not on this
  map" instead of as an empty layer.

### What it needs to be built

- **One new server answer**, for example `GET /api/map/overview?window=7d`.
  It returns the level 1 items (the brief's raised items with a place),
  the level 2 groups with their counts and method, the level 3 counts, and
  "Not on this map". It uses held data only and makes no request out. Done
  on the server, it can be tested against the stored samples like every
  other rule.
- **Place words.** Country from position already exists (Yours matches
  countries by a position on land). Sea names need Natural Earth's marine
  areas, and "off Fujairah" needs its populated places. Both are public
  domain and can be bundled, so it still works offline. Use a town's name
  only within a set distance, say 50 km; beyond that, the sea or country
  name. (The GNSS finding's position, 25.12° N 56.33° E, is Fujairah
  itself.) Until those files are in, a label can use the finding's own
  words ("Arabian Sea and Gulf of Oman") or the position in degrees.
- **The time window** filters each layer by its own time. Layers counted
  by day (GNSS cells) or by month (UCDP) say which day or month they show,
  and say so when it falls outside the window.

---

## 3. The full list, ranked by value to you

Each item gives what is wrong and the evidence, why it matters, the
change, its size (S, M or L), the risks, and any rule it touches. File
and line references are to the current branch.

### 1. The raised items are the faintest thing on the map

- **What's wrong.** A mark's radius is `3 + size × 6`, plus 1.5 if raised
  (`WorldMap.tsx:97`). The two raised items are 2 of 228 marks. In the
  light theme, contrast against the map is:

  | Colour | On land | On water |
  |---|---|---|
  | Elevated (amber `#c99700`) | 2.56 | 2.25 |
  | High (orange) | 3.26 | 2.86 |
  | Severe (red) | 5.68 | 4.99 |
  | Plain marks (grey) | 9.84 | 8.64 |
  | Data (teal) | 4.62 | 4.06 |

  So the most important marks are the hardest to see, and amber and
  orange are below the 3 to 1 that the accessibility guideline (WCAG
  1.4.11) asks for. In the dark theme amber is 8.08 on land, so this is
  mostly a light-theme problem. The headline counts the raised items but
  does not name them (`MapPage.tsx:547–552`).
- **Why it matters.** This is the whole glance. If level 1 does not stand
  out, nothing else in this list helps.
- **Change.** Level 1 pins as described in part 2: a dark outline,
  numbered, labelled, and named in the headline. They are drawn last, on
  top of everything, at a fixed size whatever the zoom.
- **Size.** M.
- **Risks.** With many raised items, labels collide. Label up to six;
  after that, show numbers only and list the rest under the map.
- **Rules.** Severity colour stays for brief-raised items only. Colour
  carries meaning, and now it is visible too.

### 2. There is no time window, and old context fills the map

- **What's wrong.** PLAN §5 promises "Layer switcher, time window, detail
  panel". There is no time window. The earthquake layer draws every quake
  held, with no time filter (`packages/analysis/src/map.ts`, the quakes
  builder, about lines 525–560): 121 quakes from 16 November to 11
  December. Only one falls in the seven days up to the newest data. The
  news-coded conflict layer (GDELT) is one 15-minute file, 11 December
  20:00. Nothing on the map says either.
- **Why it matters.** Without a time, you cannot tell "now" from "last
  month". Half the default marks are old, so the map looks busier than
  the world is.
- **Change.** Window chips (24 h, 7 days, 30 days, all held), with 7 days
  first. The server filters by each item's time. Each layer says how many
  it held outside the window ("120 quakes are older"). The line above the headline states
  the window and the newest data time.
- **Size.** M.
- **Risks.** Some layers have no time per item (cells are by UTC day,
  UCDP by month). Those apply the window by their own period and say so.
  Take care not to hide a stale layer: if a whole layer is older than the
  window, say that, don't just draw nothing.
- **Rules.** Honesty: every figure shows how fresh it is. This makes the
  map keep that rule.

### 3. The busiest activity is not labelled or grouped

- **What's wrong.** The GNSS layer draws 1,082 cells, 347 of them over
  10%. Grouped by distance (within 300 km), the strong ones form clear
  regions: Baltic 104, Black Sea 98, Myanmar 49, Eastern Mediterranean 17,
  Caspian 14, Lahore–Amritsar 13, Moscow 13, Texas 10. None is labelled.
  At world view the teal cells are hard to see, and the grey "aircraft
  seen" tint sits under them. The Geo screen counts by country, so its
  lead names Myanmar, Russia and Romania. The two biggest regions, the
  Baltic and the Black Sea, are mostly over water, so country counts hide
  them.
- **Why it matters.** This is the "where" for everything not raised. It
  is also something only the map can show: the Geo screen cannot.
- **Change.** Level 2 in part 2: groups worked out on the server, with
  their method on the method link, and labelled in the data colour with
  counts. Spoofing places by number of aircraft (Sheremetyevo 10, the Gulf
  at 24.78° N 51.98° E 9, Amman 8).
- **Size.** M.
- **Risks.** The 300 km and 10% figures are choices. State them where the
  method is. Naming a region over water needs sea names (item 4).
- **Rules.** Honesty: counts with units, never a severity colour for
  something not raised.

### 4. There are no words on the map: no place names at all

- **What's wrong.** The basemap is Natural Earth 1:50m country outlines
  and 28 disputed areas, with no names. Zoomed in about 13 times on the
  Gulf, I could not tell where Fujairah or Dubai are. The search box does
  not know places either: `/api/investigate?q=Fujairah`, `25.12,56.33`
  and `Oman` all come back "unrecognised".
- **Why it matters.** "Where" needs words. A dot on an unnamed coast
  isn't an answer.
- **Change.** Quiet country names at world view. Sea names, regions and
  towns as you zoom, from Natural Earth (public domain), bundled. The same
  names give the "where" in level 1 labels, and let "Go to place" accept
  a place name or a position.
- **Size.** M.
- **Risks.** Download size: load the town file only once zoomed in. Too
  many names: show them by rank and only where they fit. Disputed areas:
  use Natural Earth's names with the treatment the map already gives
  disputed areas, and keep the wording neutral.
- **Rules.** Works offline (bundled). Public domain, so nothing to
  credit, though `assets/ASSETS.md` should list it.

### 5. On a phone there is no map on the first screen

- **What's wrong.** On an iPhone 13 the map's top is at 630 px of 664.
  The map is 356 × 174 px. The page is 4,901 px tall, and the layers panel
  alone is 3,667 px, starting at 2,253 px. The middle-sized mark is 3.1 px
  across; what you can tap is 6.6 px (7 px on a Pixel 7). Tapping a raised
  item scrolls the page down to its card (`MapPage.tsx:156`), so the map
  leaves the screen and you never see where the item is.
- **Why it matters.** You can't glance at a map you can't see.
- **Change.** The map first, about half the screen, framed to fit levels
  1 and 2. A sheet under it with the raised items. Layers behind a button.
  Tap areas of 44 px for level 1 and 2 items. A tap moves the map and
  opens the card in the sheet, with the map still in view.
- **Size.** M.
- **Risks.** Sheet gestures and map gestures can fight. Keep one finger
  for the page and two for the map, as now at world view
  (`WorldMap.tsx:263–272`). Test on a real phone, not only in emulation.

### 6. Picking an item doesn't show where it is, and the card lists the wrong sources

- **What's wrong.** Selecting a raised item does not move or zoom the
  map: it stays at its starting zoom and position. On a laptop the card covers 380
  of the map's 794 px. The card lists every source of the item's layer
  (`MapPage.tsx:213`), so the tanker's card lists about 20 sources
  (earthquakes, Bluesky, WSPR, space weather and more) and not the three
  lists and the ship report it actually came from.
- **Why it matters.** The card is where you check the claim. Listing
  sources that played no part works against "every figure shows where it
  came from".
- **Change.** On select, the map moves to fit the item (and its evidence,
  item 10). The card sits beside the map on a laptop, not over it. It
  lists the item's own sources: a finding names its pieces, and a mark
  names its own source.
- **Size.** S to M.
- **Risks.** Motion: follow the reduced-motion setting and jump instead
  of gliding.
- **Rules.** Honesty, directly.

### 7. Nothing says what is *not* on the map

- **What's wrong.** Five of the brief's seven raised items have no place
  (four cyber, one space). The internet outage layer is on by default but
  not held in this copy. The map says neither in a place you would look.
- **Why it matters.** A calm map can mean "nothing is happening" or "we
  don't know". You need to tell the two apart at a glance.
- **Change.** "Not on this map" under the map (part 2): layers not held
  or failed, and brief items without a place, with a link to the Brief.
- **Size.** S.
- **Rules.** "Never empty, never fake": say plainly what is missing.

### 8. Every layer is downloaded, on or off, every five minutes

- **What's wrong.** The page asks for all 23 layers when it opens
  (`MapPage.tsx:480`) and again every five minutes while the tab is in
  view (`api.ts:140`). Measured on my copy:

  | | Compressed | As JSON |
  |---|---|---|
  | All 23 layers | 1.75 MB | 12.7 MB |
  | The 8 on by default | 0.23 MB | 1.3 MB |

  So 87% of what is fetched and read is for layers that are off. The
  biggest are radio interference (3.9 MB as JSON), fire hotspots (2.1 MB)
  and military aircraft (2.0 MB). The radiation layer takes the server
  0.64 s to build.
- **Why it matters.** Slower first load on a phone, and a browser that
  re-reads 12.7 MB every five minutes.
- **Change.** Fetch a layer only while it is on. Keep the last copy for a
  while after it is turned off, so turning it back on is instant.
- **Size.** S.
- **Risks.** Turning on a big layer then takes 0.1 to 0.6 s. Show the row
  as loading.
- **Rules.** All requests are to your own server, so the passive rule is
  not touched either way.

### 9. Nothing stays in the address, and nothing links to the map

- **What's wrong.** Only one `?on=` layer is read from the address
  (`MapPage.tsx:491`). Layers, zoom, position and selection live in the
  page only, so a reload loses them (I turned on stopped ships, reloaded,
  and they were gone). Country pages link "On the map" to `/map?on=<layer>`,
  which opens the whole world, not the country. Imagery links to the
  cloud layer the same way. Nothing on the Brief, Fusion or Geo links to
  a place on the map.
- **Why it matters.** "Show me where" from the Brief is the most natural
  way into the map, and it doesn't exist.
- **Change.** Keep the state in the address:
  `/map?layers=…&window=7d&at=lat,lon,zoom&sel=finding:…`. Add "Show on
  map" to brief items, findings, Geo regions and case items that have a
  place. Country pages open framed on the country.
- **Size.** S.
- **Rules.** The Yours profile must never go into the address or an
  export. A followed place can be shown, but not written into a link.

### 10. A finding's evidence isn't shown

- **What's wrong.** The GNSS finding joins a navigation warning
  (HYDROPAC 627/26) to cells 102, 113 and 137 km away. On the map these
  are separate things with no link between them. Zoomed in, you can't see
  which cells the finding counted. The tanker's stop and its three list
  entries are the same.
- **Why it matters.** "Corroborated (2 kinds)" is the strongest claim
  the app makes. The map is the best place to see it.
- **Change.** When a finding is selected, draw its pieces: the warning's
  area, the cells it counted (outlined), the ship's stop, with thin lines
  to the finding. Everything else fades.
- **Size.** M.
- **Risks.** Pieces far apart (more than a few hundred km) make a wide
  frame. Fit them all, and say the distance.

### 11. The legend explains placement, not what a mark is

- **What's wrong.** The legend (`MapPage.tsx:624–680`) explains exact
  point, wider area, country only and disputed. The default view has five
  grey shapes (dots, squares, diamonds, triangles, dashed squares) and no
  key to what each is. With many layers on, the legend runs past eight
  rows.
- **Change.** A legend by level (part 2), and in each layer's own row,
  its shape. Placement moves into the card.
- **Size.** S.

### 12. The hover box is mouse-only and thin, and overlaps pick the wrong mark

- **What's wrong.** The hover box (`WorldMap.tsx:302–319`) shows a label
  and a detail, but no layer, time or source. It needs a mouse. Hovering a
  quake on the US west coast showed a news square on top of it
  ("Hollywood, California … 1 coded event").
- **Change.** Layer · time · source in the box. On touch, a tap shows it.
  Where marks overlap, say how many are there and list them.
- **Size.** S to M.

### 13. Twenty-three layers in one long list

- **What's wrong.** The layers panel is one flat list. The findings row
  alone shows 20 source buttons (`MapPage.tsx:248–332`), which are also
  20 keyboard stops. On a phone the panel is 3,667 px tall.
- **Change.** Ready-made sets: What's going on (the default), Interference,
  Maritime, Conflict, Air, Hazards and space, Cyber (countries). The full
  list stays under "All layers". Sources go behind "Sources (20)".
- **Size.** M.
- **Risks.** Pick sets you'd actually use. See the questions in part 6.

### 14. The keyboard can't reach the map

- **What's wrong.** There is no skip link: 15 navigation links come first.
  The map is one `svg role="img"` (`WorldMap.tsx:474–490`) with no mark
  you can reach by Tab. The arrow keys and + and − do nothing. After "Zoom
  in" there is no way to move the map without a mouse. After Enter on a
  raised item, focus stays on the button and the card is not announced.
- **Change.** With the map in focus, arrows move and + and − zoom. Tab
  steps through level 1 and 2 marks. Selecting announces the card. Add a
  skip link.
- **Size.** M.

### 15. The scroll wheel takes over the page

- **What's wrong.** Over the map, the wheel always zooms
  (`WorldMap.tsx:248–258`), so the page can't scroll past the map with the
  pointer on it. With the map larger (part 2), this gets worse.
- **Change.** Zoom with the wheel only after a click on the map, or with
  Ctrl or ⌘ held. Otherwise scroll the page, and show a short hint.
- **Size.** S.

### 16. Zooming gets slow with many layers on

- **What's wrong.** Every zoom step rebuilds every mark, because mark
  sizes follow the zoom (`WorldMap.tsx:412`). Time the browser is busy per step,
  with real mouse input:

  | Device | Layers on | Move (per step) | Zoom (per step) |
  |---|---|---|---|
  | Laptop | default | 3 ms | 18 ms |
  | Laptop | ten | 9 ms | 64 ms |
  | Laptop | all | 15 ms | 175 ms |
  | 4× slower processor | default | 8 ms | 77 ms |
  | 4× slower processor | ten | 21 ms | 318 ms |
  | 4× slower processor | all | 41 ms | 762 ms |

  The drawing has 2,124 elements by default, 9,662 with ten layers and
  25,426 with all. A 4× slower processor is roughly a mid-range phone.
- **Change.** See part 4. First, stop rebuilding marks on every step:
  draw at the new size once the zoom ends.
- **Size.** S for the first fix, M for the rest.

### 17. "New since yesterday" isn't shown

- **What's wrong.** The journal (`/api/brief/changes`) knows what changed,
  but the map draws new and old alike.
- **Change.** A thin ring on level 1 and 2 items that are new since
  yesterday, with "new" in the label.
- **Size.** M.
- **Rules.** This is a mark, not an alert, so the alert rules don't
  apply. A stored sample still never counts as "new" against live data.

### 18. Your places and countries aren't on the map

- **What's wrong.** The map doesn't use the Yours profile at all.
- **Change.** "Go to place" lists your followed places and countries
  first. Your places can show as quiet outlined circles. A raised item
  inside one of your places says so in its label.
- **Size.** S to M.
- **Rules.** The profile never shapes a request to a source and is never
  exported. Drawing it in your own browser does neither. Keep it out of
  the address (item 9).

### 19. "What do we hold near here?"

- **What's wrong.** You can click a mark, but not a place. To see what
  the app holds near a spot, you must turn layers on one by one.
- **Change.** Click or long-press an empty spot: a list of held items
  within, say, 100 km, across all layers and windows.
- **Size.** M (one new server answer over held data).
- **Rules.** Held data only, never a request out.

### 20. Two layers share one colour

- **What's wrong.** Country layers shade with the data teal
  (`Map.module.css:119`, `.step1`), the same teal as GNSS cells. With the
  C2 countries on, the two blur together.
- **Change.** Give country shading its own neutral scale, or another hue.
- **Size.** S.

### 21. The map isn't dark in the light theme, as PLAN says it should be

- **What's wrong.** PLAN §5 says "Map and globe canvases are dark in
  both" themes. In the light theme the map is light. This is where the
  amber contrast problem (item 1) comes from.
- **Change.** Either follow PLAN (a dark map in both themes), or change
  the PLAN line and fix contrast with outlines (item 1). I lean towards
  changing PLAN: a light map in a light page is calmer and prints better.
  **That changes a PLAN decision.** It is your call (part 6).
- **Size.** S either way.

### 22. The Pacific is split

- **What's wrong.** At world view the map can't move, and at any zoom it
  doesn't wrap at the date line (`WorldMap.tsx:226–229`). Anything across
  the Pacific is cut in two.
- **Change.** Offer a Pacific-centred view (the same projection, turned
  to 150° E) if you need one.
- **Size.** S.

---

## 4. The engine question: keep SVG, or move?

**In plain words.** Today the map is one SVG drawing: each mark is its
own element on the page, and the browser keeps track of every one. That
makes marks easy to click, test and reach by keyboard, but it gets slow
in the tens of thousands. A *canvas* is a picture drawn by code: fast for
many marks, but the marks are no longer things you can click or test one
by one without extra work. *WebGL* is a canvas drawn by the graphics
chip. *MapLibre* is a map library built for web map tiles. *deck.gl* is a
library of WebGL layers.

### What matters here

- **Equal Earth.** The map shows area truly (`WorldMap.tsx` header). Much
  of what you watch is at 55° to 65° N: the Baltic, Finland, Moscow. In
  the Mercator projection, area at 56° N is drawn about 3 times too big,
  and at 62° N about 4.5 times. A GNSS cell over Finland would look nearly
  four times the size of one over the Gulf. That misleads about how much is
  going on. MapLibre draws Mercator, and from version 5 a globe. It has no
  Equal Earth.
- **Offline.** All the options can run offline. MapLibre can show the
  bundled Natural Earth outlines directly, with no tiles. But its labels
  need font files bundled in its own format, and any street-level detail
  means map tiles. Tiles built from OpenStreetMap come under the ODbL
  licence, which has terms to follow. Natural Earth is public domain.
- **The phone.** SVG is fine for the default view (zoom step 77 ms on a
  4× slower processor) and too slow for a busy one (762 ms). Canvas or
  WebGL would both fix the busy case.
- **The cost of moving 23 layers.** The server side doesn't change: the
  layer data doesn't depend on how it is drawn (points, areas, countries, cells,
  an image). The browser side is drawn by kind, so it is five drawing
  paths, not 23. But `WorldMap.tsx` (537 lines), the mark styles in
  `Map.module.css`, the legend glyphs and the cloud picture would all be
  redone. The cloud picture is already shaded on a canvas into Equal Earth
  (`CloudPicture.tsx`, `imagery/raster.ts`). The 12 map tests find marks
  by SVG selectors (for example `path[data-tip*="% of aircraft, centre"]`
  counted to 1,082 in `apps/web/e2e/map.spec.ts:41`), and all would need new ways
  to check what's drawn.

### The options

| Option | Equal Earth | Offline | Busy view on a phone | Cost | Notes |
|---|---|---|---|---|---|
| Keep SVG, fix the zoom rebuild | Yes | Yes | Better, still slow when busy | S | First step whatever else is chosen. |
| **SVG on top, canvas underneath for dense layers** | Yes (d3-geo draws to canvas too) | Yes | Good | M | Keeps clickable, testable SVG for the few marks that matter. Same pattern as the cloud picture. |
| deck.gl on positions already projected | Yes, if we project first | Yes | Good, needs WebGL | L | A large new library to carry. Labels and keyboard are harder. |
| MapLibre GL | No | Yes, with bundled fonts (and tiles for close-ups) | Good | L | Area drawn wrongly where much of your data is. Cloud picture redone. |

### What I recommend

1. **Keep Equal Earth and d3-geo.** The true-area argument is real for
   this data.
2. **Fix the zoom rebuild first** (size S). Draw marks at their new size
   once a zoom ends, not on every step.
3. **Move the dense layers to a canvas under the SVG** (size M): GNSS
   cells, fire hotspots, radio interference, military aircraft cells,
   radiation stations, and level 3 context points. Keep in SVG the
   basemap, levels 1 and 2, labels and the selected item: a few dozen
   elements you click, focus and test. Hover and click on the canvas use a
   simple index of what is where to find what is under the pointer. Have
   the map report, for the tests, what each layer drew, so the tests can still
   count cells. On a phone, during a pinch, move the canvas picture as is,
   then redraw it sharp when the pinch ends.
4. **Don't move to MapLibre now.** Revisit it only if you want a
   street-level close-up (a port, an airfield). Even then, make it a
   separate close-up view, not a replacement for the world map.
5. **Record the decision.** PLAN §2 still says "MapLibre GL JS with a
   basemap bundled in the app". The build chose SVG with d3 and Equal
   Earth, and the only reason given is a code comment ("so area is shown
   true and nothing needs a GPU"). **I suggest changing that PLAN row** to
   say SVG and canvas on Equal Earth, and why.

The goal to aim for: a zoom step under 50 ms with every layer on, on a 4×
slower processor (762 ms today).

---

## 5. A suggested order of work

Each step works on its own and leaves the map better than before. The
glance fix is first.

1. **The glance fix.** Level 1 pins with outlines, numbers and labels.
   The headline names them. A legend by level. Launch hazards off by
   default. Fetch only the layers that are on. Labels say where using what
   the app already has (country from position, the finding's own words,
   or degrees). *Items 1, 8, 11. About S + M.*
2. **Time.** The window chips, server-side filtering, the line above the headline with the
   window and newest data time, and "Not on this map". *Items 2, 7. M.*
3. **Where.** Bundle Natural Earth names (countries, seas, towns). Level
   2 groups with labels. "Go to place" by name or position. *Items 3, 4.
   M.*
4. **The phone.** Map first, the sheet, fit to what's going on, large tap
   areas, layers behind a button. *Item 5. M.*
5. **Selecting.** Move to the item, card beside the map with its own
   sources, a finding's evidence drawn, state in the address, and "Show on
   map" links from the Brief, Fusion, Geo and cases. *Items 6, 9, 10. M.*
6. **Speed and reach.** Stop the zoom rebuild, the canvas underneath,
   keyboard, the wheel, a fuller hover box. Record the engine decision in
   PLAN. *Items 12, 14, 15, 16. M.*
7. **Extras.** Layer sets, your places, "near here", "new since
   yesterday", colour fixes, the Pacific view. *Items 13, 17 to 22. S to M
   each.*

Each step adds browser tests against the stored samples, as now, and
updates the map screenshots in `docs/screenshots`.

---

## 6. Questions only you can answer

1. **Default window.** 24 hours, 7 days or 30 days? I suggest 7 days.
2. **Busiest, not raised.** May the map label activity that the brief
   didn't raise, in the data colour with counts? Or should only raised
   items carry words?
3. **Launch hazards.** Fine to turn them off by default and move them to
   a "Space" set?
4. **Light or dark map.** PLAN says the map is dark in both themes. The
   build made it light in the light theme. Keep light (and change PLAN),
   or go back to dark?
5. **The engine.** Are you happy to keep SVG with Equal Earth, add a
   canvas underneath, and record that in PLAN §2 in place of MapLibre?
6. **Place names.** Fine to bundle Natural Earth's seas and towns? The
   town file adds download size, loaded only once you zoom in.
7. **Phone framing.** Should the phone always fit to what's going on, or
   open on a region you choose (for example Europe to the Gulf)?
8. **Internet outages.** While outages aren't held, should that slot stay
   on by default, or show only under "Not on this map"?
9. **Your places on the map.** Show your followed places as quiet circles
   by default, or only in "Go to place"?
10. **"New".** New since yesterday, or new since you last opened the map?
    The second would keep the time of your last visit, in this browser
    only.
11. **The Pacific.** Do you ever need a view centred on the Pacific?
12. **Layer sets.** Which sets would you use? My guess: What's going on,
    Interference, Maritime, Conflict, Air, Hazards and space, Cyber.
