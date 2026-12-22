# Tesserae

An open-source intelligence platform for cyber, geopolitics and space. It is
two things at once: a **briefing** (what needs attention, and why) and an
**analyst tool** (search, investigate, pivot, watch, export). It is built for
one person, running on their own machine.

![The Brief, offline, built from stored samples of real data](docs/screenshots/m1/brief-desktop.png)

## Limits that never change

- **Receive only.** The radio features listen. Nothing transmits.
- **Passive only.** Investigating an address, domain or file never contacts
  it. The egress gateway refuses any request to a host under investigation.
- **Open sources.** Public and legally available data, or data you collect
  with your own equipment.
- **Honest.** Every figure shows its source, its mode (live, cached or
  sample) and the data's own timestamp. Estimates and samples say so.
- **Never empty, never fake.** With no internet and no keys the app runs from
  stored samples of real data, clearly marked. Nothing is invented.

## Status

Milestones M0 (foundations), M1 (briefing v1), M2 (vulnerability
intelligence), M3 (space), M4 (threat landscape, investigate and pivot) and
M5 (geopolitics and the map) and M6 (fusion) are complete. M5 brought the Map screen, four
sanctions lists, navigational and airspace warnings, researched conflict
events, GNSS interference and spoofing from aircraft, live sampling of areas
you choose for recent interference, and the Geo screen with a page for every
country. M6 brought fusion: four written, versioned rules that link
independent kinds of evidence, thermal hotspots from NASA FIRMS and seismic
events from EMSC as inputs, each rule tested on captured history and on
controls. M8 is under way: its first module, the radar finder, puts on
the map where Sentinel-1 heard radar interference over 30 days, and a fifth
rule, "New radar interference", links interference new to a place with
reported conflict there, tested on the strikes near Jammu in May 2025 and
on a control by Haarlem. Its second, military and government aircraft,
maps aircraft adsb.lol's database flags as military, by their transponder
address, now and over a whole day, and a sixth rule, "Military aircraft
gathering", looks for more of them in one place than in the week before.
It missed the drones over Poland in September 2025, and says why. Its
third, imagery, shows the Earth in infrared now from five weather
satellites: GOES-West, GOES-East and Himawari, read from NOAA's open copies
on AWS, and Meteosat at 0° and over the Indian Ocean, read from EUMETSAT
with your free account. It gives the temperature under the pointer and a
cloud layer on the map. It also shows Sentinel-2's true-colour pictures of
a place before and after a finding, read from ESA's open archive on AWS a
few megabytes at a time.
It also reads the passes your own receiver has decoded with SatDump, places
each on the map from the orbit and the scan, and checks the placing
against the coastlines in the picture. And for a fire finding, it shows
what stood over the place each time a thermal satellite passed in the day
before the first hotspots: a pass that saw nothing under cold cloud is not
evidence that nothing burned. Its fourth, ships, maps the merchant ships
Finland's coastal stations hear now and where ships stopped in Danish
waters each day, joined to the sanctions lists by the IMO number each ship
broadcasts, the EU's list of banned ships among them. A seventh rule, "Ship stopped at sea", looks for a listed ship
stopped where ships seldom stop; it is tested on the tanker Eventin adrift
off Rügen and on Yi Peng 3 at anchor after the Baltic cable cuts, as
controls. Its fifth, radiation, reads Germany's radiation network each hour:
about 1,700 stations of the Federal Office for Radiation Protection (BfS),
each judged against its own usual level, with the weather service's rain
radar beside it, because rain and snow wash natural radon's decay products
to the ground and raise readings up to about three times. An eighth rule,
"Raised radiation", starts only from a station raised for two hours with
no rain within 30 km, or at three times usual whatever the weather; it is
tested on two wet days in December 2026 as controls. Its sixth,
propagation, watches short-wave radio fade when the Sun flares: a flare's
X-rays reach the Earth in 8 minutes and absorb short-wave radio on the
sunlit side for tens of minutes. A ninth rule, "Shortwave fade", starts
from a flare of class M5 or more in NOAA's X-ray flux and counts amateur
WSPR reports, sunlit paths against dark ones, each against the same ten
minutes on the week before. Only counts are read, never a callsign. It
finds the X9.0 flare of 3 October 2024, when sunlit reports fell to 8% of
usual while dark ones held, and makes no finding at the X5.8 flare in the
great storm of May 2024, when dark reports fell too. Its seventh, social,
counts posts on Bluesky round each strong earthquake: how many people
wrote a word for an earthquake, in each language, every five minutes. It
keeps counts only, never a post, a name or an account. The rule "Strong
earthquake" now counts a rise in a language spoken near the earthquake as
a second kind of evidence. After the magnitude 7.1 east of Hokkaido on 18
December 2026, 786 accounts wrote in Japanese in five minutes, where about
3 would be usual. Its last, financial, reads GLEIF's register of Legal
Entity Identifiers for the companies the sanctions lists name by an LEI, a
SWIFT/BIC code or a register number: how the company's home register
records it, the parent it reports or its reason for naming none, and the
companies it consolidates, each marked as listed or not. A list reaches a
company only by an identifier it states, never by name. Two lists' entries
that reach the same company are shown together, and "Ship stopped at sea"
names the company OFAC links a listed ship to (Sovcomflot, for the tanker
ANATOLY KOLODKIN), shown and not counted. A parent in GLEIF consolidates a
company's accounts; GLEIF states no share, so Tesserae never says a
company is owned 50% or more. Every M8 module is now built.

M7 is under way. Its first part, alerts, runs five standing rules over the
changes the sources record from live fetches: something you watch, a word
you watch (a vendor's name, say), newly exploited vulnerabilities (off at
first: about five a day), space weather at level 3 or more, and new fusion
findings. A stored sample never raises an alert. What one rule finds for
one thing within six hours is one alert: when CISA added eight Mitel
vulnerabilities on 18 December 2026, a watch on "Mitel" made one alert
with eight entries, each with its source, data time and fetch time. Alerts
show in the app, with the unread count in the navigation; a message by
webhook or email waits for an address and a sign-in from you.

The brief can be saved as a file from its "Save brief" menu: a web page
that opens with no internet, a PDF through the browser's print dialog, or
Markdown for notes. Each holds the same sections as the screen, names the
source, how it was obtained and the data time of every statement, says
plainly when the sources are stored samples, and ends with a table of
every source it cites, with its licence and credit. The page runs no
script and loads nothing.

A case now exports everything pinned to it, from every domain, as STIX 2.1,
a MISP event or CSV. Where the standard has an object for the thing, it
goes as that object: a country as a location, a company as an organisation
with its LEI, a person or entity on a sanctions list as an identity, a
file hash as a file, a currency address and a ship known by its MMSI as
MISP's own objects. A satellite, a launch or a ship in STIX has no object
of its own, so it goes as a note with its identifier (catalogue number,
Launch Library ID, IMO number) and its sources, and the case says which
items go that way. Every object is checked against the published schemas
and MISP's own templates. A person on a list keeps only their name, other
names and the listing: no date of birth, document or address. The Geo
country list, launches and close approaches gained CSV and JSON export
like the other lists. Webhook and email delivery of alerts wait for you.

M9 has begun with the software you run. On the Yours screen you pick
software by the spellings the stored records use (search finds spellings,
never words in a description), or add a GitHub repository. A
vulnerability is yours only when one of its records names that exact
vendor and product, or that repository; a name in the text never counts.
Sources spell one product in different ways, and these are shown side by
side but never joined for you. Yours then come first within each level of
the brief and each tier on the Cyber screen, after anything you watch, and
each says which record named it. Levels never change. The list stays on
this machine and is never sent to a source.

You can also follow places, countries and satellites. A place is a name, a
position and a radius: an item is near it when the position its source
gives (an epicentre, a disaster alert's point, a fusion finding, a launch
pad) is within the radius, and the brief says how far. A country matches
by the source's own country code, or by a position on its land where no
code is given; never at sea and never by a name. A satellite matches by
its catalogue number only. A saved brief is ranked without any of it.

![The Alerts screen: CISA's eight Mitel additions of 18 December 2026 as one alert for a watch on "Mitel" (the server's own output for that change, from its test; the rest of the screen runs from stored samples)](docs/screenshots/m7/alerts-desktop.png)

![The brief saved as a web page, from the stored samples: each statement with its source and data time](docs/screenshots/m7/brief-export-desktop.png)

![A case across domains, from the stored samples: a satellite, a ship on the EU list, a company and a country, each saying how it exports](docs/screenshots/m7/case-domains-desktop.png)

![The Yours screen with the Linux kernel added, from the stored samples: CISA's list names it on 33 vulnerabilities](docs/screenshots/m9/yours-desktop.png)

![The brief from the stored samples with the kernel added: its exploited-list addition now leads the elevated items and says why](docs/screenshots/m9/brief-yours-desktop.png)

![The brief from the stored samples with the space station and a place near Fujairah followed: both items lead the elevated level, each saying why](docs/screenshots/m9/brief-following-desktop.png)

**The Brief** answers the main questions from 71 sources across cyber,
geopolitics and space (one, Cloudflare Radar, waits for a token):

- Posture overall and per domain, with the items that drive it.
- A ranked "needs attention" list. Each item gives its reasons, its
  sources and their data times, and the named rule that raised it.
- What changed since your last visit, and what is due in the next 48 hours.
- Trends: additions to CISA's exploited list against a 26-week median,
  ransomware leak-site claims per day, daily earthquakes, the planetary K
  index against the storm threshold, launches and objects catalogued.

**The Cyber screen** places every vulnerability the sources mention in one
urgency tier: Exploited, Weaponised, Likely, Watch, Not assessed or Routine.
A tier is a named rule, not a score, and each vulnerability says which
evidence put it there, how strong that evidence is, and what the data held
cannot tell. It reads CISA's exploited list and assessments, the CVE
records, EPSS, NVD, Metasploit, nuclei, PoC-in-GitHub and OSV.

- What moved this week: new listings, sharp EPSS rises under one model, and
  news coverage.
- Space software (NASA cFS, CryptoLib, F Prime, Yamcs, OpenC3 COSMOS and
  more), matched by source repository or exact product name, never by a
  name in the text.
- A vulnerability's detail shows its EPSS history with the 2026 model change
  marked, so a jump on that day is not read as news.

![The Cyber screen, offline, from stored samples](docs/screenshots/m2/cyber-desktop.png)

**The Orbit screen** is a 3D globe of every object whose elements are held
(16,968 in the samples), propagated with SGP4 in the browser. One clock drives everything: scrub
it, play it fast, or go back to the sample's time. Find any object by
catalogue number, and replay a close approach with the live separation
beside both predictions: CelesTrak's, from its whole-catalogue screening,
and Tesserae's own, from newer elements. The two differ and both are shown.

![A close approach replayed on the Orbit screen](docs/screenshots/m3/orbit-replay-desktop.png)

**The Space screen** leads with what needs attention, then:

- Space weather: NOAA's R, S and G scales now and for three days, with
  NOAA's own words for what each level does and the forecasters' reasons.
- Radio passes for an RTL-SDR over your receiver: rise, peak and set, a sky
  plot, the frequency with its Doppler shift, and the evidence that the
  satellite is actually transmitting there, ranked operator first. Your
  location stays in the browser.
- Close approaches, launches with their stated time precision, re-entries,
  and objects that stay together without being recorded as docked.

![The Space screen, offline, from stored samples](docs/screenshots/m3/space-desktop.png)

**Investigate** builds a dossier for an address, range, network, domain,
URL, hash, vulnerability, actor, piece of software or technique from stored
data only, and pivots from it: an address to its network, the network's
other listed hosts, the malware a list names, the groups ATT&CK says use it,
their techniques and the vulnerabilities ATT&CK names. Every link shows its
source and whether a source stated it or it is weak, such as a shared name.
Nothing contacts the thing being investigated: indicators are defanged and
never links, names are never resolved, and the one lookup service
(RIPEstat) is asked only when you press its button, never while Local only
is on.

Investigate also reads the sanctions lists (OFAC's SDN list, the UK
Sanctions List, the EU's financial sanctions list, the UN Security Council
Consolidated List and the EU's list of banned ships): a listing, a ship by
its IMO number, a digital-currency address or a website a listing names.
Lists are joined only where both state the same IMO number or UN reference,
never by name, so a UK or EU entry leads to the UN listing it implements. People's dates of birth,
document numbers and addresses are not stored, and the bundled samples keep
no individuals at all. The UN's terms allow personal, non-commercial use
only, so its list is fetched into a copy on your machine (`pnpm capture
un-sanctions`) and never bundled; without that copy, the app says it is not
held.

The EU's list of banned ships is Annex XLII of Regulation 833/2014: the
ships closed out of EU ports and services, each with its IMO number, the
grounds and the date its listing applies from. Tesserae reads it from the
EU Publications Office, which serves the law to programs (EUR-Lex's own
site turns programs away). The consolidated text lags new listings by
weeks, so every act since is read too and its changes applied by entry
number. On 18 December 2026 that gave 735 ships: the consolidated text of
27 November, with the act of 17 December applied (11 entries deleted, 74
ships added from 18 December). Two ships are listed twice and shown once.
A change written in a form Tesserae does not read is reported, never
guessed.

![A pivot from a listed address in Investigate](docs/screenshots/m4/investigate-address-desktop.png)

**The threat landscape** on the Cyber screen: attacker infrastructure from
keyless lists and the networks that hold it, the software behind listed
servers, ransomware leak-site claims with a per-day trend, breaches added to
Have I Been Pwned, security headlines that name a vulnerability, group or
actor, internet health, and what ATT&CK restructured this year. Actors and
software are never merged by name; each dossier lists what else shares a
name and says that is not evidence of being the same.

![Headlines that name something Tesserae holds](docs/screenshots/m4/news-desktop.png)

**The Map screen** opens on what the brief raises, on a map that takes the
width of the page. The headline says what is going on and where, by kind:
"Ship stopped at sea in the North Sea and GPS interference near Al
Fujayrah", or, on a busy day, "Internet outages in 7 countries,
earthquakes (Turkey, Japan), …". Each raised item with a place is a pin,
drawn over everything in the brief's level colour, with an icon for what it
is and a short label beside it: what, where, and how long or which day.
Everything else is a picture of what it is, in a quiet colour: crossed
swords for fighting, rings for an earthquake with its strength and day, a
pin struck out for GPS interference, a newspaper for conflict in the news,
ships and aircraft pointing the way they are going. A country where
UCDP's researchers counted 100 deaths or more from organised violence
(fighting, and attacks on civilians) in their newest month is shaded, darker from 1,000, with one mark, its name and the count
("Yemen, ~1,600 killed, Oct"), or a range where their estimates lie far
apart ("Ethiopia, 380 to 4,900 killed, Oct"). Where
there is no room, and for lesser things while the whole world is in view, a
mark is a dot, and becomes its picture as you zoom in.
Under the map, a one-line key, and the same pins listed
in full, and "Not on this map" says what the map cannot show: brief items
with no place, layers that are on but hold no data, and layers with nothing
in the time window. The window is 24 hours, 7 days (at first), 30 days or
everything held; with stored samples it ends at the newest data held, and
the line above the headline says where it ends. Each layer takes it in its
own terms: a quake by its time, a flood by how long it lasted, a day of
aircraft by its day, and upcoming launches not at all. The aircraft days,
fetched only when you ask, stay for up to 30 days, and UCDP's monthly
record of deadly fighting, some weeks behind, for up to 75, each with its
date on the map. Only the layers that are on are fetched; they are chosen from a panel
behind the "Layers" button. Country, sea and ocean names from Natural Earth
show where they fit, and towns once you zoom in; each raised place says
where in words ("near Al Fujayrah, United Arab Emirates"). "Also going
on" names and counts what the brief did not raise, on the map and in a list
under it: the countries with most deaths from organised violence in UCDP's newest
month ("Ukraine: 6,194 deaths", by its best estimates), GPS interference
grouped by area ("Baltic Sea: 104 cells") and the places where most
aircraft reported false positions. "Go to place" finds a
country, sea, town or position in the bundled names and frames it. On a
phone the map comes first, about half the screen, opened on what is going
on rather than the whole world, with the "Layers" button on the map and a
count of what is raised outside the view.
Choosing an item moves the map to it, and its card opens over the side of
the map away from it (under the map on a phone) and names only the sources
it came from. A
finding's pieces are drawn joined to it, with the rest of the map faded.
The layers, the view and what is chosen stay in the address, and the
Brief, Fusion, cases and country pages link to the map ("Show on map").
The dense layers are drawn as one picture under the map, so zooming stays
quick with every layer on, even on a slow phone. The scroll wheel scrolls
the page, and zooms the map with Ctrl (⌘) held or after a click on it.
The keyboard moves and zooms the map and steps through what is raised.
The hover box names each mark's layer, time and source, and where marks
overlap, the card lists them all. Ready-made layer sets sit above the map
(under it on a phone): What's going on, which it opens on, then
Interference, Maritime, Conflict, Air, Hazards and space, Cyber, and last
Everything, which turns on every layer at once. Your followed places show
as quiet rings, drawn in your browser only, and a raised item in one says
so. A raised item first seen in the
last day is ringed and says "New". A click on an empty spot lists what
is held within 100 km, from every layer and all held time. The map can be
centred on the Pacific. The work follows an audit of the screen,
[docs/MAP-AUDIT.md](docs/MAP-AUDIT.md), in seven steps, and three rounds of
redesign on 2026-12-22, after trying it with a day of live data and hearing
what was still hard to read.

![Names on the map and the busiest activity, labelled and counted](docs/screenshots/m5/map-where-desktop.png)

![Gone to Moscow: towns named round it, and spoofing labelled near Moscow](docs/screenshots/m5/map-goto-moscow-desktop.png)

![The GNSS finding chosen: its three measured cells joined to the warning, the rest faded, and its card over the side of the map](docs/screenshots/m5/map-picked-desktop.png)

![Everything: every layer on at once, with what the brief raises on top and the wars next](docs/screenshots/m5/map-set-everything-desktop.png)

<img src="docs/screenshots/m5/map-phone.png" alt="On a phone: the map first, opened on Europe to the Gulf, with both pins labelled" width="300">

Under the pins, the map draws what Tesserae holds by layer: earthquakes,
GDACS hazards, conflict reports from GDELT (machine-coded news, so "reported,
not verified") and UCDP's researched conflict events (weeks
behind, with its own estimates and flags), launch pads with the launches due from each, launch and
re-entry hazard areas (off at first), firing and security warnings at sea, US airspace
restrictions, GNSS interference, and, shaded by country, deadly fighting,
internet outages or command-and-control addresses. GNSS interference is computed by Tesserae from
a day of adsb.lol's open aircraft archive: each grid cell is shaded by the
share of aircraft whose reported position accuracy dropped from good to poor
there, a sign of jamming or spoofing, not proof. Cells where aircraft were
seen are tinted while deadly fighting is off, so blank reads as no data, not
clear; with it on, the land is shaded by the fighting instead and the key says
"not measured everywhere". For 15 December 2026,
97.2% of the cells it shares with GPSJam fall in the same band. Spoofing is
found separately, from movement: places where two or more aircraft at cruise
height, by barometric altitude, reported barely moving at one point for five
minutes or more, with how many jumped there faster than any aircraft can fly.
That day had 11, the largest ten aircraft at Moscow's Sheremetyevo; no
aircraft is named. The archive is a day behind, so a second layer, off at
first, samples adsb.lol's live API every two hours in up to four circles you
choose (four hot spots until you do): four snapshots of each, two minutes
apart, judged by the same rule, with aircraft already poor when the run began
counted apart as not judged, and readsb's own mark of lost GNSS shown apart.
Each circle opens with what its run found and how many snapshots got no
answer; the panel states what the circles cost of the API's 500 requests a
day. NGA publishes its warnings as text only, so each shape is read from
the coordinates written and shown beside those words, marked as read by
Tesserae; the FAA's shapes are its own. Borders are
Natural Earth's de facto lines, with 28 disputed and breakaway areas hatched
and Natural Earth's own note for each. Every layer has a legend, its sources
and data times, its method, and its own state, so one that fails or is not
held says so while the rest still draw. Severity colour is kept for what the
brief raises. A list view gives the same marks as text.

![The Map screen, offline, from stored samples](docs/screenshots/m5/map-desktop.png)

![A launch hazard area beside the words it was read from](docs/screenshots/m5/map-warning-desktop.png)

![A UCDP event placed only at a country, with its estimates as published](docs/screenshots/m5/map-ucdp-desktop.png)

![GNSS interference over the Black Sea and the eastern Mediterranean, from one day of aircraft reports](docs/screenshots/m5/map-gnss-zoomed-desktop.png)

![Eight aircraft at cruise height reported standing at Amman, five after a jump from the eastern Mediterranean](docs/screenshots/m5/map-spoofing-desktop.png)

![The areas sampled for recent interference, what they cost, and what one run over the Gulf found](docs/screenshots/m5/map-gnss-live-desktop.png)

**Radar interference** (off at first) comes from the reports ESA puts
inside every Sentinel-1 radar product: while it listens between pulses, the
radar flags radio energy in its own band, around 5.4 GHz. Tesserae reads
only those small reports and the product footprints from the open bucket on
AWS, never the images, and places each flagged measurement on the ground as
the strip it covers, about 85 by 37 km. Each place is passed over every few
days, so the layer counts passes over 30 days: for 16 November to
15 December 2026, 5,871 cells heard on two or more passes, 1,115 of them on
half or more, of 116,173 measured, led by Donbas, south-east Turkey and the
Gulf. It says something transmitted there or near, never what.

![Radar interference heard by Sentinel-1 over 30 days, beside GNSS interference](docs/screenshots/m8/map-rfi-desktop.png)

![A cell over Donbas heard on all 15 passes in 30 days](docs/screenshots/m8/map-rfi-card-desktop.png)

**Military aircraft** (two layers, off at first) are the aircraft
adsb.lol's database flags as military: a flag its maintainers keep from
public registers and reports, not a verdict. Each is known by its 24-bit
ICAO address, and its state of registry is read from the ICAO block the
address falls in, never from a callsign, which the crew sets and is shown
only as broadcast. Aircraft whose owners joined the FAA's LADD or PIA
privacy programmes are left out, even when flagged. "Military aircraft now"
marks each flagged aircraft with a recent position in adsb.lol's live list
(330 in the bundled list of 15:39 UTC on 17 December 2026; 87 more had no
position and are counted, not drawn). "Military aircraft, by day" counts
them per cell of about 120 km over a whole UTC day of the archive, in grey:
a count of what flies, not a measure of anything wrong. On 15 December
2026, 2,716 flagged aircraft in 2,137 cells; the busiest, 133 over the
Florida panhandle, were mostly T-6 trainers (71) and AW119 helicopters (30),
by the database's types. Each cell gives its
six-hour counts, all aircraft heard there in the same hours, and the 7 days
before. Blank is no data: with deadly fighting off, a faint tint shows where
volunteer receivers heard aircraft. Many military aircraft fly unheard, so
every count is a floor.

![Military-flagged aircraft per cell on 15 December 2026, in grey](docs/screenshots/m8/map-military-desktop.png)

**Ships** (two layers, off at first) are known by the IMO number they
broadcast, the one thing joined to the sanctions lists; names never join.
Only cargo ships, tankers, passenger ships and state ships with a valid
number are named. Fishing vessels, pleasure craft, sailing vessels and
small craft are counted, never named: they are often privately owned, and
the Danish terms forbid using the data to identify people. "Ships now,
Finnish waters" marks each ship Fintraffic's coastal stations heard in the
last hour, larger when a held list names it: in the bundled list of 02:51
UTC on 18 December 2026, 480 ships, 22 of them listed: 14 tankers, and 17
that broadcast a Russian port as their destination. Four of the 22 are on
the EU's list of banned ships alone. "Ships stopped,
Danish waters" reads a whole day of the Danish Maritime Authority's archive
(500 to 650 MB, 14 to 21 million reports, published three days later) and
marks each stop of two hours or more outside a port, saying how the rule
judged it. On 15 December 2026, 95 such stops; 4 where ships seldom stop;
1 by a listed ship. Only what shore stations hear is held: Finland's reach the northern
Baltic, Denmark's the North Sea to about 3° E and the Baltic to east of
Bornholm. A ship beyond them, or one that switches off, falls silent, so a
silence is never read as anything.

![Ships stopped in Danish waters on 15 December 2026, the unusual ones larger](docs/screenshots/m8/map-ship-stops-desktop.png)

![A listed tanker stopped in the North Sea, with how the rule judged the stop](docs/screenshots/m8/map-ship-stops-card-desktop.png)

"Radiation now, Germany" marks each BfS station by its newest hourly
reading against its own usual level: the median of its readings over the
seven days before, in hours with no rain near. Natural levels differ from
place to place, from 0.05 to 0.25 µSv/h, with the rock beneath and the
height, so a station is never compared with its neighbours. Each station's
card gives its reading, its usual level and over how many hours it was
taken, whether rain was near, how the rule judged it, and its BfS key, by
which BfS's ODL-Info shows its own graph of the station. In the bundled readings of 9 to 18 December
2026, 71 station-hours on the 17th and 18th reached 1.3 times usual or
more, every one with rain within 30 km; the highest with no rain near was
1.29 times. Readings from the European exchange (EURDEP), which BfS serves
beside its own, are never asked for: its terms forbid other use without
each provider's agreement.

![Germany's radiation stations at 15:00 UTC on 18 December 2026, each against its usual level](docs/screenshots/m8/map-radiation-desktop.png)

**The Imagery screen** shows the Earth in infrared as each geostationary
weather satellite held sees it: GOES-West and GOES-East (NOAA) and Himawari
(JMA, through NOAA), each a full disc scanned in about ten minutes, and
Meteosat-10 at 0° and Meteosat-9 at 45.5° E (EUMETSAT), each scanned in
about twelve, day and night alike. The newest GOES and Himawari scans are
fetched every half hour from NOAA's open buckets on AWS, read in full
(24 MB for GOES, ten compressed segments for Himawari), and stored
averaged 2 by 2 in 8 bits: 4 km below the satellite, in steps of 0.67 K. The bundled samples, from 18:10 to
18:19 UTC on 17 December 2026, are halved again. The decoding was checked
against independent Python readers (the same stored codes for all 5.8
million GOES-East pixels) and against the files' own statistics, and the
navigation against PROJ. Point at the image, or tap it, for the brightness
temperature there, the place, how steeply the satellite looks at it and how
far that shifts a cloud top. The screen says plainly that brightness
temperature is not air temperature, and that a cold clear surface can read
like cloud. The newest twelve scans of each satellite play as a loop: six
hours for GOES and Himawari, twelve for Meteosat.

Meteosat needs your EUMETSAT account (`EUMETSAT_USERNAME` and
`EUMETSAT_PASSWORD`; see [.env.example](.env.example)). With them the app
signs in by itself, through EUMETSAT's own login page, as EUMETSAT's own
download tool does; the password goes nowhere else. Only the hourly scan is read, once an hour:
it is free to share under CC BY 4.0, while the other three each hour are
held under a personal licence. EUMETSAT's Data Tailor cuts each scan down to the one
10.8 µm channel (18 MB of 271 MB, in about a minute), which is stored at
its own 3 km. The decoder agrees with satpy, an independent reader, on
every one of about 10.2 million pixels in each of the two scans (within
0.0001 K). Meteosat-9 is in a tilted orbit, 7.5° north of the equator on
17 December 2026, so view angles are measured from where it really stands,
and pixels it sees more than 85° from straight down are cleared: they read
as cold as 138 K. The bundled samples are the 22:00 UTC scans of
17 December 2026, taken once they were over an hour old, halved to 6 km.

**Clouds now (infrared)** (off at first) lays the five newest scans on
the map: each point takes the satellite that sees it most directly, within
80° of straight down, on a 0.1° grid. Together they see 94% of the Earth's
surface; only the polar regions, beyond about 70° north and south, are
dotted as seen by none. Without the EUMETSAT account, Europe, Africa, the
Middle East and Central Asia are dotted and labelled instead. Each
satellite's part is labelled with its scan time, and hovering gives the
temperature and the satellite it came from.

**Up close, from Sentinel-2.** A place before and after a time, in true
colour, 5 to 20 km across at 10 to 40 m a pixel, side by side (stacked on a
phone). The tile over the place is worked out on the UTM grid and confirmed
by listing ESA's open archive; each pass's scene classification is read
over the view to find how much of it the pass saw and how much was cloud or
shadow; and only the blocks of the 200 to 320 MB picture that the view
needs are read, 2 to 6 MB a picture. Shown: the newest clear pass before, the first
pass after that saw the place, whatever the classification says, because
it calls smoke cloud (99.9% of the view at Shahid Rajaee the morning after
the explosion, with the port visible under the plume), and the first clear
pass after. The place is marked, the pointer reads latitude and longitude
on every picture at once, and the passes read are listed with what the
classification says of each. Looking is a lookup: asked only when you press
Look, never while local-only is on, and Amazon Web Services, which hosts
the archive, learns roughly which place. Offline, the Beirut, Toropets and
Shahid Rajaee replays carry stored looks, made by the same code from the
captured bytes. Reading the files was checked against tifffile, and the
grid against pyproj and the `mgrs` library.

**Cloud at a finding's place.** FIRMS lists hotspots, not passes, so it
cannot say whether a satellite passed over a place and saw nothing. For a
fire finding, NASA's catalogue of the fire product's granules gives every
NOAA-20 pass over the place in the 24 hours before the first hotspots; the
replay's own hotspots say whether each pass saw any within 3 km (and, if
not, any within 25 km); and Meteosat's hourly infrared scan nearest each
pass, cut to about 300 km around the place, shows what stood over it. The
reading allows for parallax: cloud over a place is drawn shifted away from
the satellite, so the coldest pixel along that line, up to a 12 km top, is
read as over the place. Each pass gets a small picture with the place
ringed and a sentence: thick high cloud, cold cloud, cloud likely, or no
cold cloud (clear, or low or thin cloud, which this channel cannot tell
apart). Both fire replays carry these readings. At Shahid Rajaee, NOAA-20
passed 18 minutes after the explosion and saw one hotspot 5.6 km from the
marked place, not at it; Meteosat's scan 19 minutes after the pass read
13 °C over the port, far colder than the ground around it (up to 51 °C):
no cold cloud, but thin cloud or the smoke cannot be ruled out. At
Toropets, NOAA-20 passed four times in the day before and saw nothing
there, with no cold cloud over it any time, so cold cloud does not explain
the absence. Open it
from the finding's panel ("Cloud when the satellites passed") or from the
Imagery screen.

**From a receiver.** If you receive weather satellites yourself, with an
RTL-SDR and SatDump, set `TESSERAE_RECEIVER_DIR` to the folder SatDump
writes its passes into. Tesserae reads that folder and nothing else: it
never tunes, starts or drives the radio, and never transmits. Each pass of
Meteor-M's MSU-MR is placed pixel by pixel from the satellite's orbit
elements and the scanner's geometry, with the timing SatDump recorded for
every block of lines, and then checked: the coastlines in the picture are
matched against the map's, and if both halves of the pass agree, the
picture is moved by what they show. On the two passes tested the settings
alone left the picture 7 and 9 km off; the check found it, and after the
shift places read right to within a few km. If the check does not settle
(open sea, cloud, night), the picture is still drawn, placed by the
settings alone, and the page says so in amber. Point at any spot to read
its latitude and longitude and the second it was scanned, or switch to the
picture as received, row by row. Blocks that carry no time are left out,
not guessed, and are counted. With no folder set, the page shows a sample:
one real pass of Meteor-M N2-3 received in Bengaluru and published by
carbform under the GNU GPL 3.0, bundled unchanged in
[assets/receiver-sample](assets/receiver-sample) and marked on screen as
not yours. The screenshot below is made from that sample.

![The Earth in infrared from GOES-West, with the temperature and place under the pointer](docs/screenshots/m8/imagery-desktop.png)

![Meteosat-9 over the Indian Ocean: its tilted orbit, channel, scan direction and EUMETSAT credit](docs/screenshots/m8/imagery-meteosat-desktop.png)

![Shahid Rajaee port from Sentinel-2: before, the morning after under smoke, and the first clear pass after](docs/screenshots/m8/look-desktop.png)

![Cloud at Shahid Rajaee port: each NOAA-20 pass in the day before the first hotspots, with Meteosat-9's infrared of what stood over the place](docs/screenshots/m8/cloud-bandar-abbas-desktop.png)

![A Meteor-M pass over western India, placed and checked against the coastlines, with the place and scan time under the pointer (made from carbform's GPL-3.0 sample)](docs/screenshots/m8/receiver-desktop.png)

![Clouds now on the map: five satellites, each part's scan time, and the polar gap](docs/screenshots/m8/map-clouds-desktop.png)

![The busiest cell: its six-hour counts, the week before, types and addresses](docs/screenshots/m8/map-military-card-desktop.png)

![One aircraft in the live list: its address, the state its address block gives, and its callsign as broadcast](docs/screenshots/m8/map-military-live-desktop.png)

**The Geo screen** shows, for each kind of signal, where it counts most:
deaths in UCDP's researched conflict, GDELT's news-coded conflict, disaster
alerts, internet outages as the brief raises them, and GNSS interference and
spoofing. Each kind is measured its own way over its own period, so the kinds
are never added up or ranked against each other. Beside them, the sanctions
lists held, their newest listings, and the countries they name most, per list.

**Every country has a page**, found by name or ISO code. It rolls up conflict,
disasters, earthquakes, outages, GNSS, sanctions, command-and-control servers,
threat actors, launches and objects in orbit, each counted under the country
its source codes it to (a UCDP Gleditsch-Ward number, a GDELT FIPS code, an
owner code in CelesTrak's catalogue), never by matching names. Sources with no
country code, such as earthquakes and aircraft, are placed by position on the
basemap. Where the source's own positions disagree with its coding, the page
says so: UCDP codes all 107 of its Gaza events to Israel, so Israel's page
counts them and Palestine's says they are placed there. Sources with nothing
for a country are listed quietly, apart from those with something to say.

![The Geo screen, offline, from stored samples](docs/screenshots/m5/geo-desktop.png)

![Ukraine's page: conflict, GNSS, sanctions, threat actors and objects in orbit, each with its source](docs/screenshots/m5/country-ua-desktop.png)

![Palestine's page, with the events UCDP places there but codes to Israel](docs/screenshots/m5/country-ps-desktop.png)

**The Fusion screen** shows where two or more independent kinds of evidence
agree, by written, versioned rules: a navigational warning of GNSS
interference and aircraft measuring it, a seismic event typed as an
explosion and a surge of news-coded conflict or thermal hotspots nearby, a
fire new to its place seen from orbit with news, researched conflict or a
seismic event beside it, a strong earthquake with an internet outage
close by or people posting about it within minutes in a language spoken
there, radar interference new to a place with a surge of news-coded
conflict or researched conflict there, more military-flagged aircraft
in one place than in the week before with the same, a listed ship stopped
where ships seldom stop, a radiation station raised with no rain near and
news or fire beside it, and a solar flare with short-wave reports falling
on the sunlit side only. A finding lists every piece with its distance,
its time from the first, and what it was judged against, and says the
pieces are consistent, never that one caused another. Kinds are counted
once: GDACS computes its earthquake alert from the seismic reading, so the
alert is shown and not counted. News counts only as a surge against the
week before, an explosion where blasting recurs counts as routine, and so
does heat at a place that shows hot on more than one day in ten, such as a
gas flare. For
every item that made no finding, the screen says why. The bundled samples
hold one finding: NGA's HYDROPAC 627/26 off Fujairah, measured by aircraft
102 to 137 km away on 15 December 2026.

The rules are tested on captured history, shown on the same screen and
marked as history: the Beirut port explosion of 4 August 2020 yields a
finding from USGS's explosion-typed reading and 725 news-coded events within
25 km in the next 24 hours, against at most 41 in any day of the week
before. The fire at Shahid Rajaee port, Bandar Abbas, on 26 April 2025
yields a new fire with 70 news-coded events nearby against at most one a day
before; the Toropets arsenal on 18 September 2024 yields 147 hotspots, 52
news-coded events against none, and three seismic events EMSC typed as
suspected explosions, 0 to 6 km away: well corroborated, 3 kinds. Three
controls yield none: a seismic event USGS typed as an explosion near Sparks,
Nevada, with no surge of news after it; a magnitude 6.3 earthquake off
Vanuatu whose only other evidence is its own GDACS alert; and crop burning
near Ferozepur, Punjab, whose fires are new to their fields but have nothing
of another kind beside them.

The radar rule is tested the same way. When Indian strikes on Pakistan began
in the early hours of 7 May 2025, Sentinel-1A passed over Jammu about five
hours later and heard interference in 4 cells where at least 5 passes in the
30 days before had heard none; within 50 km, 488 news-coded conflict events
in the 24 hours from 12 hours before the pass, against at most 96 a day in
the week before. The finding says "New radar interference, India" and never
what transmitted. Its control, new interference on the Dutch coast by
Haarlem on 14 December 2026, had 3 news-coded events within 50 km, and makes
no finding.

The gathering rule starts from a cell and six-hour block where at least 8
flagged aircraft were heard, and at least 3 times the most in the same cell
and hours on any of the 7 days before; when other aircraft heard there rose
as well, it is put down to a new receiver. Weekends carry about a third of
weekday traffic, so the week before always holds both. Over 8 ordinary days
of December 2026 the anchor started 9 times worldwide, about once a day:
trainers at Del Rio, Pilatus PC-21s off south-east Spain and over the Gulf,
and airliner and transport types off Florida and over the Ionian Sea. Its
replay is the night Russian drones crossed into Poland, 9 to 10 September
2025: by a separate count, news surged near Lublin (120 events against at
most 9 a day), but the fighters that met the drones were not heard, and no
cell within 300 km held more than 5 flagged aircraft in any six hours. The rule makes no finding, the card says
"Not as expected" and why, and the thresholds were not changed to catch it.
Its control, twelve trainers over Del Rio, Texas, on 8 December 2026
against at most one before, starts the rule and makes no finding: 1
news-coded event nearby against up to 11 a day before.

The ship rule starts from a cargo ship, tanker or passenger ship under 1
knot for two hours or more, away from any place a ship reported being
moored, and where no other ship stopped within 3 km on the 7 days before
(nor this one on an earlier visit: a ferry's own berth is a usual place).
Its support is a held sanctions list naming the IMO number, counted only
when the list dates the listing before the stop; OFAC's list gives no
dates, so its listing counts only when the list held is from within 7 days
of the stop. On the two newest bundled days, 812 stops of two hours or more
by named ships: 729 by a port, 51 where ships had stopped before, 3 by
working ships, 21 not judged for want of the week before, and 8 where ships
seldom stop. One of the 8 makes a finding: ANATOLY KOLODKIN, a tanker on
the UK's list since 25 November 2024, the EU's list of banned ships since
25 February 2025, and OFAC's, 2.2 hours under 1 knot
in the North Sea on 15 December with no stop within 50 km on the week
before. Both controls start the rule and make no finding. Eventin drifted
without power north of Rügen on the night of 9 to 10 January 2025; the EU
listed it from 25 February 2025 and the UK in July 2025, both after, and
OFAC gives no date, so the lists held cannot show it was listed then. Yi Peng 3 anchored in the Kattegat at
19:33 UTC on 19 November 2024, after two Baltic cables were cut, and is on
no list held. The finding says the pieces are consistent with a listed
ship stopping where ships seldom stop, never why it stopped.

The shortwave fade rule starts from a flare at M5 or more (NOAA's R2 radio
blackout) and looks at the ten-minute slots from just before the flux
reached M5 to half an hour after. A fade is two slots running in which
reports on sunlit paths on 3.5 to 10 MHz are at most half their usual level
and at most half of the half hour before, while reports on dark paths stay
at three quarters of theirs or more: the night side is the rule's own
control. The half hour before keeps sunrise out, when sunlit reports fall
slowly every morning. Judging every ten minutes from 1 September to 10
October 2024 as if a flare had begun there, it found a fade three times,
each at one of the three largest flares (X4.5, X7.1 and X9.0); of the five
smaller X flares, it says why each made none. Most WSPR stations are in
Europe and North America, so from about 01:00 to 06:00 UTC, with the Sun
over East Asia and the western Pacific, it cannot judge at all. The
finding is placed under the Sun at the flare's peak, and never says what
the fade did to anyone's radio.

The strong earthquake rule looks at posts on Bluesky in the languages of
the countries with land within reach of the shaking: 100 km at magnitude
5, twice as far for each magnitude more. Bluesky's public stream can be
read again for 36 hours, so posts are read from two hours before each
strong earthquake to half an hour after, and only for earthquakes of the
last 36 hours. A rise is at least 10 accounts in a five-minute slot, and
five times the usual share of posts in that language, in the slot it
struck in or the two after. Accounts are counted, not posts, because bots
post about every earthquake and one account sent over 900 posts in a
minute. A language with few posts on Bluesky, Indonesian or Russian, says
nothing by silence, and the rule says so. Tried on all 19 earthquakes of
magnitude 4.5 and above in those 36 hours on 17 and 18 December 2026,
posts rose only after the magnitude 7.1 east of Hokkaido. Each finding
links to Bluesky's own search for that word, language and time, for a
person to read; Tesserae never searches.

![The magnitude 7.1 east of Hokkaido: the reading from USGS and the posts in Japanese on Bluesky](docs/screenshots/m8/fusion-quake-replay-desktop.png)

![The X9.0 flare of 3 October 2024, replayed beside the earlier replays](docs/screenshots/m8/fusion-fade-replays-desktop.png)

Companies on the sanctions lists are looked up in GLEIF's register of
Legal Entity Identifiers, but only by an identifier a list states: an LEI,
a SWIFT/BIC code, or a register number in the country the list gives,
where one company there has it. Investigate shows how the company's home
register records it, the changes it reported (marking those after its
listing), the parent it reports or its reason for naming none, and the
companies it consolidates, those on a list first. Typing an LEI opens its
company. Many listed companies stopped renewing their LEI: their record
stands as last checked, and the page says when that was.

![VTB Bank by its LEI: on OFAC's list, no parent named, eight companies it consolidates](docs/screenshots/m8/investigate-company-desktop.png)

![The fade at the X9.0 flare: the X-rays from GOES-16 and the sunlit reports falling while dark ones held](docs/screenshots/m8/fusion-fade-replay-desktop.png)

![The radar rule's replay near Jammu and its control, beside the earlier replays](docs/screenshots/m8/fusion-radar-replays-desktop.png)

![The drones over Poland, missed and said why, beside the Del Rio control](docs/screenshots/m8/fusion-military-replays-desktop.png)

![New radar interference near Jammu: the cells new to Sentinel-1A, and the surge of news round them](docs/screenshots/m8/fusion-radar-replay-desktop.png)

![The Fusion screen, offline, from stored samples and captured replays](docs/screenshots/m6/fusion-desktop.png)

![A finding's pieces, each with its distance, timing and base rate](docs/screenshots/m6/fusion-finding-desktop.png)

![The Toropets fire replayed: hotspots, news and three seismic readings](docs/screenshots/m6/fusion-fire-replay-desktop.png)

![Thermal hotspots on the map, in their own hue beside GNSS interference](docs/screenshots/m6/map-hotspots-desktop.png)

**Cases** keep what you pin, frozen as each source stated it with its data
time and a hash of the raw response, with your notes. A case exports as
STIX 2.1, a MISP event or CSV, checked against the official schemas.

**The analyst tool** so far:

- Search from anywhere (press `/`). It finds what the sources hold and
  recognises identifiers without contacting them.
- A detail panel for any item, with each source's statement side by side.
  A satellite's panel adds its orbit, raw elements to copy, its downlinks
  and its close approaches.
- A watchlist: a watched item is ranked up.
- What's yours: software you run, by the exact spellings the records use
  or a GitHub repository, and places, countries and satellites you follow.
  Items about them are ranked up and say why.
- CSV and JSON export of any list.
- Every source has a health page, and every rule its method on the Methods
  page.

**What the rules leave out.** When a rule leaves something out on purpose,
the brief says so. For example, IODA sometimes reports dozens of countries
starting an outage in the same five minutes. Those are left out unless a
second signal agrees.

**Built in M0, underneath all of this:**

- Real samples for every source except Cloudflare Radar, which needs a
  token. Each records when, how and from where it was captured.
- A run ledger, a polite scheduler, and an egress gateway that allows only
  the source hosts.
- Tests: unit tests, a contract test over every sample, and an offline
  browser run on desktop and phone that fails on any request to anything
  but the app itself.

The full plan, with milestones M0 to M9, is in [docs/PLAN.md](docs/PLAN.md).
Every source, what it returns by default and its traps are in
[docs/SOURCES.md](docs/SOURCES.md).

## Running it

Needs Node 22.12 or later and pnpm 10.

```bash
pnpm install
```

```bash
pnpm build
```

```bash
pnpm start:offline
```

Then open http://127.0.0.1:4600. `pnpm start` does the same and collects
live from each source on its own schedule. `pnpm dev` runs the server and
the web app with live reload.

The app listens on 127.0.0.1 only. To reach it from another device, set
`TESSERAE_HOST` and a `TESSERAE_PASSPHRASE`; it refuses to listen beyond
loopback without one. Other settings and optional keys are listed in
[.env.example](.env.example).

To read passes from your own receiver, set `TESSERAE_RECEIVER_DIR` to the
folder SatDump writes into. Passes are found up to two folders below it;
hidden folders and links are not followed, and nothing in it is changed.

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Unit and contract tests |
| `pnpm e2e` | Build, then the offline browser run at 1440×900 and 390×844 |
| `pnpm typecheck`, `pnpm lint` | Types and lint across the workspace |
| `pnpm sources` | Every source, its status and its samples |
| `pnpm capture <source\|all> [endpoint]` | Fetch live and store as a sample |
| `pnpm capture <source> --keep-previous` | The same, keeping the sample it replaces in `history/`, so changes between captures can be tested |
| `pnpm verify-live [source …]` | Fetch live, parse and check; stores nothing |
| `pnpm check-samples` | Parse and check every stored sample |

## How it is built

TypeScript end to end in one Node process: collectors, scheduler and API
(Fastify), with SQLite in two files: `intel.db`, which can be rebuilt from
the sources at any time, and `user.db`, which holds what only you can make.
The web app is React with CSS modules, bundled fonts and no third-party
requests. The server sends a content policy that allows its own origin only,
with a per-response nonce for the one style element the dialogs need, and it
refuses writes from other sites.
Every request out of the process goes through one gateway whose allowlist is
built from the source manifests.

Samples a source's terms allow are committed in `packages/sources/samples`.
The rest are captured into a git-ignored `local-samples/` folder and tested
in CI from structure-only fixtures.

## Licence

Apache 2.0. Data from each source stays under that source's own terms, which
the Sources page shows for every source. Bundled assets and their licences
are listed in [assets/ASSETS.md](assets/ASSETS.md).

Satellite imagery: GOES-R series data from NOAA, and Himawari-9 data from
the Japan Meteorological Agency, both through the NOAA Open Data
Dissemination Program. Tesserae averages and recodes them: what it shows is
not the original data, and is not endorsed by NOAA or JMA. Contains
modified EUMETSAT Meteosat data 2026: the hourly scans of Meteosat-10 and
Meteosat-9, Core data under CC BY 4.0
([licence](https://creativecommons.org/licenses/by/4.0/)), cut to one
channel and recoded by Tesserae; not the original data, and not endorsed by
EUMETSAT. Scans under an hour old are never passed on. The cloud readings
stored with the fire replays contain modified EUMETSAT Meteosat data 2024
and 2025, from the hourly scans, cut to about 300 km around each place;
the passes come from NASA's Common Metadata Repository. Pictures from
Sentinel-2 contain modified Copernicus Sentinel data (2020 to 2025 in the
stored looks), processed by ESA, read from Element 84's cloud-optimised
archive on AWS.

Ships: Source: Fintraffic / digitraffic.fi, licence CC 4.0 BY
([licence](https://creativecommons.org/licenses/by/4.0/)); Tesserae keeps
only the ships it names and changes nothing in them. Contains AIS data from
the Danish Maritime Authority, reduced by Tesserae; the Authority gives no
guarantee of its correctness.

The EU's list of banned ships: © European Union, https://eur-lex.europa.eu/,
1998–2026, reused under Decision 2011/833/EU. Tesserae keeps only Annex XLII
of each text, unchanged. Only the Official Journal is authentic.

Radiation: © Bundesamt für Strahlenschutz (BfS), dl-de/by-2-0
([licence](https://www.govdata.de/dl-de/by-2-0)), BfS's own stations only,
reduced to hourly values by station. Rain: Source: Deutscher Wetterdienst,
CC BY 4.0 ([terms](https://opendata.dwd.de/climate_environment/CDC/Terms_of_use.txt)),
reduced by Tesserae to the most rain in each 5 km square: not the original
data.

Short-wave reports: WSPR data: wspr.live, from the reports sent to WSPRnet
(wsprnet.org), counted by Tesserae per ten minutes, band and side of the
Earth; no callsign is read or kept. wspr.live's terms allow use for one's
own research and projects with the results free of charge for everyone,
and nothing commercial. X-ray flux: NOAA's Space Weather Prediction Center
and NOAA's GOES-R instrument files on AWS (NOAA Open Data Dissemination
Program), US government works, reduced by Tesserae to 1-minute means.

Posts: counts made by Tesserae from public posts on Bluesky, read through
Bluesky's Jetstream under Bluesky's Terms of Service and Developer
Guidelines. Only counts per five minutes and language are kept; no post,
text, account or name. Which languages are spoken in each country comes
from Unicode CLDR (`cldr-core`, © Unicode, Inc., Unicode License v3),
reduced by `scripts/languages.py` to `packages/analysis/src/gazetteer/languages.json`.

Companies: Source: Global Legal Entity Identifier Foundation (GLEIF), LEI
data under CC0 1.0 ([terms](https://www.gleif.org/en/meta/lei-data-terms-of-use)),
reduced by Tesserae to the companies the held lists reach and their
parents and children, with no street lines.

The receiver sample in `assets/receiver-sample` is a separate work, not
under Apache 2.0: one pass decoded with SatDump by carbform, from
[carbform/noaa_meteor_images](https://github.com/carbform/noaa_meteor_images),
under the GNU GPL 3.0, whose text is beside it. Its files are unchanged;
their hashes are in its README. The receiver screenshots are made from it.

Two libraries read the imagery files. [h5wasm](https://github.com/usnistgov/h5wasm)
reads GOES's HDF5 files; it is software developed at the National Institute
of Standards and Technology (NIST), used unmodified, with its notice kept
whole in the package, and built on the HDF5 library of The HDF Group.
[seek-bzip](https://github.com/cscott/seek-bzip) (MIT; C. Scott Ananian,
Eli Skeggs and Kevin Kwok) decompresses Himawari's segments.
