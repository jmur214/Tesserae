/**
 * Map layers. Each layer is built on its own, from stored data only, and
 * says how many of what it draws, over what time, from which sources, and
 * how precisely each mark is placed. A layer that cannot be built says so
 * and leaves the others standing.
 *
 * Colour is kept for meaning: a mark is coloured only when the brief raises
 * it, at the brief's severity. Counts shade countries in one hue.
 */
import type { ApiBasis, ApiMapCountry, ApiMapLayer, ApiMapLayerId, ApiMapLayerInfo, ApiMapMember, ApiMapPoint, ApiMapSymbol, ApiPlaceWords, Severity } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL, defang, entityId, ipv4ToInt } from '@tesserae/core';
import type { CountryRange, LaunchRecord } from '@tesserae/sources';
import type { InfraIndex } from './infra';
import { airspace, launchHazards, seaHazards } from './map-areas';
import type { BuiltLayer } from './map-built';
import { gnss } from './map-gnss';
import { gnssLive } from './map-gnss-live';
import { hotspots } from './map-hotspots';
import { militaryDay, militaryLive } from './map-military';
import { shipStops, shipsNow } from './map-ships';
import { radiationNow } from './map-radiation';
import { RFI_MIN_HEARD, RFI_MIN_PASSES, RFI_WINDOW_DAYS, rfi } from './map-rfi';
import { spoofing } from './map-spoof';
import { violence } from './map-violence';
import { basisOf, type IntelReader, type StoredEvent } from './reader';
import { gdacsAlerts, outages, quakeImpact } from './rules/geo';
import type { RuleContext } from './rules/types';
import { DAY, ageSeconds, date, day, list, plural } from './text';
import { findingSeverity, findings as fusionFindings } from './fusion/findings';

export interface MapContext extends RuleContext {
  /** The basemap's name for a country code, or null when the basemap has no such country. */
  countryName(iso2: string): string | null;
  /** The basemap's name for the country whose land holds a point, or null over water. */
  countryAt(lat: number, lon: number): string | null;
  /** Where a point is, in words, from the bundled Natural Earth names. Absent where no names are loaded. */
  placeAt?(lat: number, lon: number): ApiPlaceWords;
  /** The most important town within a distance of a point, of at most a rank (Natural Earth's scalerank, 0 the most). */
  townNear?(lat: number, lon: number, withinKm: number, maxRank?: number): { name: string; country: string; km: number } | null;
  /** Attacker infrastructure, from the cache the server keeps. */
  infra(): InfraIndex;
  /** IPv4 ranges and their countries, sorted, from the cache the server keeps. */
  countries(): CountryIndex;
}

const src = (r: IntelReader, ids: string[]) => ids.map((id) => ({ id, name: r.source(id)?.name ?? id }));

const LAYERS: Omit<ApiMapLayerInfo, 'sources'>[] = [
  {
    id: 'findings',
    title: 'Corroborated findings',
    plain: 'Two or more kinds of evidence',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'finding',
    defaultOn: true,
    timing: 'item',
    mark: 'One finding: two or more independent kinds of evidence linked by a fusion rule, drawn where the item that started it is placed.',
    scale: 'Larger is better corroborated: three kinds or more.',
    method: [
      'Each fusion rule starts from one item, such as a navigational warning or a seismic event typed as an explosion, and looks for items of other kinds near it in place and time. A finding needs two independent kinds; one kind alone is never drawn.',
      'A finding says the pieces are consistent with one another, never that one caused another. Open it to see every piece with its distance and time offset, what each was judged against, and the rule that linked them.',
      'Replays of past events are not drawn here: they are on the Fusion page, marked as history.',
    ],
  },
  {
    id: 'quakes',
    title: 'Earthquakes',
    plain: 'Earthquake',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'quake',
    defaultOn: true,
    timing: 'item',
    mark: 'One earthquake, at the epicentre USGS gives.',
    scale: 'Larger is stronger (magnitude).',
    method: [
      'Every earthquake held from USGS: magnitude 4.5 and above from its 7-day feed, and those it marks significant from its 30-day feed.',
      'Drawn at the epicentre USGS gives. USGS revises locations and magnitudes after first publication; the detail panel shows each one’s review status.',
      'Coloured only when the brief raises it (the rule “Earthquakes with expected impact”), which reads USGS’s PAGER estimate of fatalities and losses.',
    ],
  },
  {
    id: 'hazards',
    title: 'Disaster alerts',
    plain: 'Disaster alert',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'hazard',
    defaultOn: true,
    timing: 'period',
    mark: 'One GDACS orange or red alert that is current or ended in the last 30 days.',
    scale: null,
    method: [
      'GDACS alerts graded orange or red, which GDACS gives from the hazard and the population exposed to it. Drawn when GDACS marks the alert current or its event ended in the 30 days before the data was obtained.',
      'Drawn at the point GDACS gives. For an earthquake or volcano that is the event itself; for a cyclone, flood, wildfire or drought it stands for a wider area, and the mark is hollow to say so.',
      'Coloured only when the brief raises it (the rule “Disaster alerts”). Droughts stay current for years, so the brief leaves them out; the map keeps them.',
    ],
  },
  {
    id: 'hazards-year',
    title: 'Earlier disaster alerts',
    plain: 'Earlier disaster alert',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'hazard',
    defaultOn: false,
    timing: 'period',
    mark: 'One GDACS orange or red alert that ended more than 30 days ago and is still in GDACS’s feed.',
    scale: null,
    method: [
      'The rest of GDACS’s feed of orange and red alerts, which reaches back about a year. Context only: nothing here is current.',
      'Placed as for current alerts: hollow where the point stands for a wider area.',
    ],
  },
  {
    id: 'violence',
    title: 'Researched conflict events',
    plain: 'Deadly fighting',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'fighting',
    // On at first, with its month said: without it the map would show a war only as the news of the last day codes it.
    defaultOn: true,
    timing: 'latest',
    mark: 'A place where UCDP’s researchers recorded deadly organised violence, in UCDP’s newest monthly release: one to two months behind, and preliminary.',
    scale: 'Larger means more deaths at that place (UCDP’s best estimates, on a log scale).',
    method: [
      'The Uppsala Conflict Data Program codes each event of organised violence with at least one death from news and local sources, read by researchers: fighting where a government is a side (state-based), fighting between groups (non-state), and attacks on civilians (one-sided). Its Candidate release comes monthly, about a month after the month it covers.',
      'Events UCDP places at the same point are drawn as one mark. UCDP says how precisely it knows each place: an exact place or within about 25 km is drawn solid; a district, province, road or region is drawn hollow at the point UCDP chose for it; a country is drawn as a ring at its centre, which is not a location.',
      'Deaths are UCDP’s best estimate, with its low and high estimates beside it. Candidate events are preliminary: UCDP flags those it is still checking, and the flag is shown. Compare with news-coded conflict: GDELT is minutes old and unverified; UCDP is researched and weeks behind. It is on at first, because it is the best record of where people are being killed, with its month always said. Places with fewer than 10 deaths are small dots until the map is zoomed in. It is not raised in the brief.',
    ],
  },
  {
    id: 'conflict',
    title: 'News-coded conflict',
    plain: 'Conflict in the news',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'fighting',
    defaultOn: true,
    timing: 'item',
    mark: 'A place where news reports were machine-coded as material conflict, in the newest 24 hours GDELT holds: reported, not verified.',
    scale: 'Larger means more coded events at that place.',
    method: [
      'GDELT reads world news every 15 minutes and codes each reported event by machine. The map keeps material conflict (CAMEO classes 15 to 20: shows of force, reduced relations, coercion, assault, fighting, mass violence) from the 24 hours before the newest file held.',
      'Events GDELT places at the same coordinates are drawn as one mark. GDELT places some only at a country (drawn as a ring at the country’s centre) or a region (hollow): those marks are not locations.',
      'This is what was reported, not what happened. One incident reported many times can appear as several events, a place named in a story is not always where the event was, and nothing is verified. It is never raised in the brief.',
    ],
  },
  {
    id: 'hotspots',
    title: 'Thermal hotspots',
    plain: 'Fires and heat',
    domain: 'geo',
    kind: 'cells',
    glyph: 'hex',
    symbol: 'fire',
    // A day of the world's hotspots covers much of Africa and South America in their burning seasons.
    defaultOn: false,
    timing: 'whole',
    mark: 'A cell where NASA’s FIRMS reports thermal hotspots over the newest whole UTC day held: heat seen from orbit, a fire, a flare or a furnace.',
    scale: 'Stronger means 50 hotspots or more in the cell.',
    method: [
      'FIRMS publishes, within about three hours of each pass, every pixel of about 375 m that the VIIRS instruments on NOAA-20 and NOAA-21 saw hotter than its surroundings. Tesserae reads both satellites’ global files, keeps hotspots of nominal or high confidence, and stores them as places of 0.01° per UTC day for 62 days.',
      'Each satellite crosses a place about twice a day, in the early afternoon and after midnight, local time, so a day is two looks, not a watch. A fire that starts and ends between passes is not seen, and cloud and thick smoke hide fires: blank is nothing seen, not nothing burning.',
      'Most hotspots are farm and forest fires, and some are gas flares, volcanoes and industry that show hot day after day. The fusion rule “New fire” finds the ones new to their place and looks for other kinds of evidence; this layer only counts.',
      'Counted in H3 cells of about 12,400 km² (resolution 3). Not raised in the brief.',
    ],
  },
  {
    id: 'gnss',
    title: 'GNSS interference, from aircraft',
    plain: 'GPS interference',
    domain: 'geo',
    kind: 'cells',
    glyph: 'hex',
    symbol: 'gnss',
    defaultOn: true,
    timing: 'latest',
    mark: 'A cell where aircraft reported their position accuracy dropping from good to poor, over one UTC day: a sign of GNSS jamming or spoofing nearby, not proof.',
    scale: 'Stronger means a larger share of the aircraft seen there.',
    method: [
      'Aircraft broadcast their position by ADS-B and, with it, how accurate their satellite navigation says that position is (NACp). Where GNSS signals are jammed or spoofed, many aircraft report poor accuracy at once. Each cell is shaded by the share of aircraft seen in it that reported accuracy dropping from good to poor there.',
      'Tesserae reads one UTC day of adsb.lol’s open archive, fed by volunteer receivers, and keeps only counts per cell. An aircraft counts in a cell when it reports its accuracy there, and as affected when it reports poor accuracy there (NACp 6 or lower: worse than about 185 m) after reporting good accuracy (8 or higher: within about 93 m) earlier that day. Positions relayed by ground stations, from radar or multilateration, on the ground or stale are left out.',
      'Cells are H3 hexagons averaging about 1,770 km² (resolution 4, as GPSJam uses). The share leaves one affected aircraft out, as GPSJam does, so a lone faulty receiver does not colour a cell. 2 to 10% is drawn light and over 10% strong; under 2% is only tinted as seen, and blank means no aircraft were heard.',
      'Checked against GPSJam (gpsjam.org), which reads other receiver networks, for 15 December 2026: of the 30,891 cells both had, 97.2% fell in the same band. Most differences are cells with few aircraft; GPSJam has more cells, from more receivers.',
      'A day behind at best: adsb.lol publishes each day’s archive after the day ends. Not raised in the brief.',
    ],
  },
  {
    id: 'gnss-live',
    title: 'GNSS interference, sampled areas',
    plain: 'GPS interference, sampled now',
    domain: 'geo',
    kind: 'cells',
    glyph: 'hex',
    symbol: 'gnss',
    // Over the daily layer's cells in the same places: on when asked for.
    defaultOn: false,
    timing: 'whole',
    mark: 'A cell in an area you chose where aircraft reported their position accuracy dropping from good to poor within a few minutes: recent, and a sample.',
    scale: 'Stronger means a larger share of the aircraft seen there.',
    method: [
      'The daily layer is a day behind. This one samples adsb.lol’s live API every two hours while collecting, in up to four circles you choose (four hot spots until you do): four snapshots of each circle, two minutes apart. Four circles cost 192 requests a day of the 500 the API allows without a key. Circles may not overlap, so an aircraft is counted once unless it flies from one into another during a run. A snapshot that gets no answer is recorded as missed.',
      'The rule is the daily layer’s, applied within the run: an aircraft counts as affected where it reports poor accuracy (NACp 6 or lower) after reporting good accuracy (8 or higher) in an earlier snapshot. Rows placed by multilateration, relayed by ground stations, from radar, on the ground, or with a position over a minute old are left out. Cells and banding are the daily layer’s, so the two compare cell for cell.',
      'A run is minutes long. An aircraft already reporting poor accuracy when it began has no good report to compare, so it is counted apart as not judged: a run undercounts where interference is widespread, and few aircraft cross a cell in minutes. Each area’s circle opens with what its run found.',
      'readsb, the decoder adsb.lol runs, marks an aircraft whose GNSS it saw work and then fail, on a coarser test (accuracy of 4 nautical miles or worse soon after 1 nautical mile or better). That is readsb’s statement and is shown apart, with where it says GNSS was last good.',
      'Aircraft addresses are held in memory during a run only: what is kept is counts per cell and per area. Not raised in the brief.',
    ],
  },
  {
    id: 'spoofing',
    title: 'GNSS spoofing, from aircraft',
    plain: 'False GPS positions',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'spoofing',
    defaultOn: true,
    timing: 'latest',
    mark: 'A position that two or more aircraft at cruise height reported while barely moving, over one UTC day: a position no aircraft could have flown, the clearest sign of GNSS spoofing.',
    scale: 'Larger means more aircraft.',
    method: [
      'Aircraft broadcast the position their satellite navigation gives, and their barometric altitude, which does not come from GNSS. A spoofer makes receivers nearby compute a false position, often one fixed point, so unrelated aircraft are shown standing at the same place.',
      'Tesserae reads one UTC day of adsb.lol’s open archive. In each aircraft’s own ADS-B positions it looks for stretches of five minutes or more at or above 20,000 ft where the reported position moved slower than 40 m/s (about 78 knots): no aircraft flies that slowly at that height. Stretches within 10 km of each other are one place, drawn where two or more different aircraft reported it, as the ZHAW and SkAI detector looks for aircraft at one place at once.',
      'Each place says how many of its aircraft arrived by a move between two positions faster than 650 m/s, the threshold Stanford’s detector uses, and in which countries they were reported just before. Positions on the ground, stale, relayed by ground stations, from radar or multilateration are left out.',
      'Only the clearest spoofing is found: aircraft moved along a plausible path, below 20,000 ft, or alone are missed. A third sign, GNSS and barometric altitude disagreeing, was tested on 15 December 2026 and dropped: large gaps followed the weather (warm tropical and cold Arctic air), and sudden steps came mostly from ordinary flights over the United States and western Europe.',
      'No aircraft is named and no track is kept: only counts per place. A day behind at best. Not raised in the brief.',
    ],
  },
  {
    id: 'military',
    title: 'Military aircraft, by day',
    plain: 'Military aircraft',
    domain: 'geo',
    kind: 'cells',
    glyph: 'hex',
    symbol: 'aircraft',
    defaultOn: false,
    timing: 'latest',
    mark: 'A cell of about 120 km where aircraft adsb.lol’s database flags as military were heard over one UTC day, shaded by how many: in grey, as a count of what flies, not a measure of anything wrong.',
    scale: 'Darker means more different aircraft.',
    method: [
      'Tesserae reads one UTC day of adsb.lol’s open archive, every aircraft its volunteer receivers heard, and keeps those its database flags as military by their 24-bit ICAO address, with where each flew: placed at most once a minute on H3 cells of resolution 3 (about 120 km across), by any kind of position.',
      'Each cell shows how many different flagged aircraft were heard there, in each six-hour block, and on each of the days before held; their types and registrations from the database; and their states of registry, read from the block of addresses ICAO allots each state. Callsigns are not kept.',
      'Aircraft whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) are left out, even when flagged. The flag is the database’s: a flag, not a verdict. Many military aircraft fly unheard, so a count is a floor; a faint tint marks where any aircraft were heard, and blank is no data.',
      'A cell and block with at least 8 flagged aircraft and three times the most there on any of the 7 days before starts the fusion rule “Military aircraft gathering”. A day behind at best. Not raised in the brief on its own.',
    ],
  },
  {
    id: 'military-live',
    title: 'Military aircraft now',
    plain: 'Military aircraft now',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'aircraft',
    defaultOn: false,
    timing: 'whole',
    mark: 'An aircraft adsb.lol’s database flags as military, where it was heard in the latest list: a flag, not a verdict.',
    scale: null,
    method: [
      'adsb.lol’s live list of aircraft its database flags as military (/v2/mil), read every half hour while collecting: one request, 48 a day of the 500 the API allows without a key, beside the sampled GNSS areas.',
      'Each aircraft is known by its 24-bit ICAO address. Its state of registry is read from the block of addresses ICAO allots each state; its registration and type come from adsb.lol’s database. The callsign is shown as broadcast and never used to identify it.',
      'A position heard in the last minute is drawn as it is; an older one, up to half an hour, as last heard, with its age. Positions from multilateration or ground radar are drawn, and say so.',
      'Aircraft whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) are left out, even when flagged military. Only aircraft heard by adsb.lol’s volunteer receivers, with their transponders on: many military aircraft broadcast no position, or nothing. Not raised in the brief.',
    ],
  },
  {
    id: 'ships',
    title: 'Ships now, Finnish waters',
    plain: 'Ships',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'ship',
    defaultOn: false,
    timing: 'whole',
    mark: 'A cargo ship, tanker, passenger ship or state ship Finland’s coastal stations heard in the last hour, known by the IMO number it broadcasts. Larger: named on a sanctions list held.',
    scale: 'Larger: on a sanctions list held, joined by IMO number.',
    method: [
      'Fintraffic’s open AIS service (Digitraffic) gives the latest position of every ship Finland’s coastal stations heard in the last day, and what each ship broadcasts about itself: name, IMO number, type, destination. Both lists are read every 10 minutes while collecting and joined by the ship’s radio identity (MMSI).',
      'Only merchant and state ships with a valid IMO number are kept by that number. Fishing vessels, pleasure craft, sailing vessels and ships with no valid number are counted, never named: they are often owned by private people.',
      'A ship is marked as on a sanctions list only when a held list states the IMO number it broadcasts. Names never join. A ship can broadcast a false number, and is then not matched.',
      'The stations hear the Gulf of Finland, the Archipelago Sea, the Gulf of Bothnia and the northern Baltic; a faint tint marks the cells where ships were heard in the last hour, and blank is no coverage. Not raised in the brief.',
    ],
  },
  {
    id: 'ship-stops',
    title: 'Ships stopped, Danish waters',
    plain: 'Ships stopped',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'anchor',
    defaultOn: false,
    timing: 'item',
    mark: 'A merchant or state ship known by IMO number that stayed under 1 knot for 2 hours or more outside a port, over the newest UTC day of the Danish archive held.',
    scale: 'Larger: where ships seldom stop, as the rule “Ship stopped at sea” judges it; larger again: named on a sanctions list held.',
    method: [
      'Tesserae reads one UTC day of the Danish Maritime Authority’s AIS archive whole (500 to 650 MB zipped, 14 to 21 million reports from Denmark’s shore stations) and keeps where ships were heard, the merchant and state ships by IMO number with a position each hour, every stop of half an hour or more, and the places ships reported being moored.',
      'A stop is a run of positions under 1 knot with no gap over 30 minutes; one that runs across midnight UTC is joined into one. Stops within about 2 km of a place where some ship reported being moored, on that day or the 7 before, are ports and are not drawn.',
      'Each stop says how the rule judged it: where ships seldom stop (no other ship stopped within 3 km on the 7 days before, nor this one on an earlier visit), a usual place to stop, or not examined, with why. Fishing vessels, pleasure craft, sailing vessels and small craft are never named.',
      'Denmark publishes each day three days later. A faint tint marks the cells where ships were heard that day; blank is no coverage. Not raised in the brief.',
    ],
  },
  {
    id: 'radiation',
    title: 'Radiation now, Germany',
    plain: 'Radiation',
    domain: 'geo',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'radiation',
    defaultOn: false,
    timing: 'whole',
    mark: 'A station of Germany’s radiation network (BfS) by its newest hourly reading of the gamma dose rate, against its own usual level, with whether rain was near.',
    scale: 'Larger: further above the station’s usual level, up to twice it. At or below usual, the smallest.',
    method: [
      'The Federal Office for Radiation Protection (BfS) runs about 1,700 probes a metre above ground across Germany, one per 20 km square and closer round nuclear sites. Each gives the gamma dose rate every hour, published about 35 minutes after the hour ends, partly unchecked. Tesserae reads each UTC day’s readings of BfS’s own stations in one request, and the list of stations once a day. BfS rounds each station’s place to about 1 km.',
      'Natural levels differ from place to place, from 0.05 to 0.25 µSv/h, with the rock beneath and the height. So each station is judged against its own usual level: the median of its readings over the 7 days before, in hours with no rain near. With fewer than 48 such hours it is not judged.',
      'Rain and snow wash radon’s decay products to the ground and raise readings for a few hours, up to about three times. Rain is read from the German weather service’s radar, adjusted to rain gauges (RADOLAN RW), each hour, and kept as 5 km squares. “Rain near” is 0.1 mm or more in an hour within 30 km, in the hour of the reading or the 6 before.',
      'A station at 1.3 times its usual level or more, and 0.02 µSv/h above it, for 2 hours running with no rain near, or at 3 times usual whatever the weather, starts the fusion rule “Raised radiation”. The layer never says what raised a reading. Not raised in the brief.',
    ],
  },
  {
    id: 'rfi',
    title: 'Radar interference, from Sentinel-1',
    plain: 'Radar interference',
    domain: 'geo',
    kind: 'cells',
    glyph: 'hex',
    symbol: 'radar',
    // Over much of the same land as the GNSS cells: on when asked for.
    defaultOn: false,
    timing: 'whole',
    mark: `A cell where Sentinel-1’s radar heard radio interference in its own band, around 5.4 GHz, on ${RFI_MIN_HEARD} or more passes over the newest ${RFI_WINDOW_DAYS} UTC days held: something transmitting there or near, not what.`,
    scale: `Stronger means heard on half or more of at least ${RFI_MIN_PASSES} passes.`,
    method: [
      'Sentinel-1’s radar listens between its pulses to measure the noise it will remove from each image, about every five and a half seconds in each of its three sub-swaths. ESA tests each noise measurement’s statistics for radio interference and records the result, with or without a detection, in an interference report published with every product. Tesserae reads those reports for every Interferometric Wide swath product of a UTC day, from the open copy of the archive on AWS, and keeps each product’s footprint and its measurements, not its image.',
      'Each measurement is placed as a strip: its sub-swath across, about 85 km, and from midway to the measurement before to midway to the next along the track, about 37 km, by the product’s footprint corners (checked against ESA’s geolocation grid, within 2 km). A cell counts as measured by a pass when its centre lies in one of the pass’s strips, and as heard when it lies in a strip ESA flagged.',
      `Over the newest ${RFI_WINDOW_DAYS} days held, each cell is shaded by the passes over it: light where ${RFI_MIN_HEARD} or more heard interference, strong where half or more of at least ${RFI_MIN_PASSES} did. A cell heard on one pass only is counted and not drawn: once is too few to say it recurs. A pass is one satellite’s datatake, joined across midnight. Cells are H3 hexagons averaging about 1,770 km² (resolution 4).`,
      'Something heard in a strip is in it or strong enough to reach it from beside it, through the antenna’s side lobes, so a strip says where something may be, not where it is. The band is allocated to radar (radiolocation) as well as to Earth observation, and lies between two bands used by wireless networks; the layer never says what transmitted. Each place is passed over every few days, for well under a minute: blank is not heard when a satellite passed, or not measured.',
      'A day is read about a day and a half after it ends, when its products have arrived. Not raised in the brief.',
    ],
  },
  {
    id: 'clouds',
    title: 'Clouds now (infrared)',
    plain: 'Clouds',
    domain: 'geo',
    kind: 'image',
    glyph: 'fill',
    symbol: 'cloud',
    // A picture under every mark: on when asked for.
    defaultOn: false,
    timing: 'whole',
    mark: 'Cloud as the weather satellites held see it in infrared: the colder the top, the stronger the shade. Dotted where none of them sees.',
    scale: 'A stronger shade is colder, which usually means a higher cloud top.',
    method: [
      'The newest infrared scan (near 10.4 µm) from each geostationary satellite held: GOES-West and GOES-East (NOAA) and Himawari (JMA, via NOAA), each a full disc scanned in about 10 minutes, fetched every half hour from NOAA’s open buckets on AWS; and Meteosat at 0° and at 45.5° E (EUMETSAT, 10.8 µm), the hourly scan only, cut to that one channel by EUMETSAT’s Data Tailor and fetched with the account holder’s free EUMETSAT sign-in.',
      'Each scan is read from the provider’s own file: GOES’s NetCDF, checked against the statistics the file states, JMA’s Himawari format, calibrated with the coefficients each segment carries, and EUMETSAT’s SEVIRI native format, calibrated as each file states and checked against satpy. Pixels whose line of sight misses the Earth are cleared. GOES and Himawari are stored averaged 2 by 2 (4 km below the satellite), Meteosat at its own 3 km, all coded in steps of 0.67 K.',
      'Meteosat-9, at 45.5° E, is in an inclined orbit and stands up to about 7.5° off the equator. Its image is resampled to a grid centred on the equator, so places are right; its true position comes from the orbit data in each file, and view angles, including the choice below, are measured from there. Pixels it saw more than 85° from straight down are cleared.',
      'Laid on a 0.1° latitude and longitude grid (about 11 km at the equator): each point takes the pixel of the satellite that sees it most directly, within 80° of straight down. The grid is coarser than the images on the Imagery screen.',
      'What is measured is brightness temperature, not cloud: cold usually means a high cloud top. A cold, clear surface, such as snow or a desert at night, can read like low cloud, and thin high cloud reads warmer than its height.',
      'Cloud is drawn shifted away from the satellite by its height times the tangent of the viewing angle: a 10 km top seen at 60° appears about 17 km from where it is.',
      'Beyond about 70° north and south no geostationary satellite sees within 80° of straight down: the polar regions stay blank. Without a EUMETSAT sign-in or its stored sample, Europe, Africa, the Middle East and Central Asia are blank too. Not raised in the brief.',
    ],
  },
  {
    id: 'sea-hazards',
    title: 'Firing, operations and attacks at sea',
    plain: 'Danger at sea',
    domain: 'geo',
    kind: 'areas',
    glyph: 'outline-dashed',
    symbol: 'hazard',
    defaultOn: false,
    timing: 'whole',
    mark: 'An area or position NGA warns shipping about: missile or gunnery firing, military or other hazardous operations, mines and attacks, navigation prohibited, reported GNSS interference.',
    scale: null,
    method: [
      'NGA’s navigational warnings in force for NAVAREA IV and XII and the HYDROLANT, HYDROPAC and HYDROARC series, sorted by what their own words say they are about: missile and gunnery firing, “hazardous operations” (often military exercises, often unexplained), mines, attacks and security incidents, areas where navigation is prohibited, and reported GNSS interference.',
      'NGA publishes these as text. Tesserae reads each shape from the coordinates the warning writes and shows it beside those words. Where the words do not say the positions bound an area, they are drawn as positions only, never guessed into one.',
      'Times inside a warning carry no year and come in many forms; they are shown as written. A warning stays in force until NGA cancels it.',
      'Routine notices (lights, wrecks, cables, surveys, ice, radio services) are counted, not drawn.',
    ],
  },
  {
    id: 'launches',
    title: 'Upcoming launches',
    plain: 'Rocket launches',
    domain: 'space',
    kind: 'points',
    glyph: 'symbol',
    symbol: 'launch',
    defaultOn: false,
    timing: 'upcoming',
    mark: 'A launch pad with launches scheduled, from Launch Library 2.',
    scale: 'Larger means more launches scheduled from that pad.',
    method: [
      'The next launches Launch Library 2 lists, grouped by the pad each is scheduled from, at the coordinates it gives for the pad. Launches with an outcome already are left out.',
      'Launch times are “no earlier than” and often move; each is shown to the precision the source gives.',
    ],
  },
  {
    id: 'launch-hazards',
    title: 'Launch and re-entry hazard areas',
    plain: 'Launch danger areas',
    domain: 'space',
    kind: 'areas',
    glyph: 'outline-solid',
    symbol: 'launch',
    // Off at first: the largest shapes on the map, and none is raised in the brief.
    defaultOn: false,
    timing: 'period',
    mark: 'An area closed or warned for a rocket launch or for falling stages and debris: in the air (FAA) or at sea (NGA).',
    scale: null,
    method: [
      'FAA temporary flight restrictions for space operations (14 CFR 91.143), drawn with the FAA’s own shapes from its TFR map service, with each restriction’s times and altitudes from its XML.',
      'NGA navigational warnings for rocket launching and space debris. NGA publishes these as text: Tesserae reads each shape from the coordinates the warning writes and shows it beside those words.',
      'FAA times are exact, in UTC. Times inside an NGA warning carry no year and are shown as written.',
      'Only what these two US publishers broadcast: a launch elsewhere appears when NGA relays a warning for it.',
    ],
  },
  {
    id: 'airspace',
    title: 'US airspace restrictions',
    plain: 'Restricted airspace',
    domain: 'geo',
    kind: 'areas',
    glyph: 'outline-dotted',
    symbol: 'no-fly',
    defaultOn: false,
    timing: 'period',
    mark: 'An FAA temporary flight restriction other than for space operations: security, VIP movements, hazards such as fires, special events.',
    scale: null,
    method: [
      'Every restriction in the FAA’s TFR list that its map service gives a shape for, drawn with that shape, with times and altitudes from its XML. Space-operations restrictions are on the launch layer.',
      'The NOTAM text is the authority: the map service’s shape can leave out parts the text describes, such as the speed-limit ring round Washington.',
      'Nationwide notices with no area are counted, not drawn. US airspace only.',
    ],
  },
  {
    id: 'outages',
    title: 'Internet outages',
    plain: 'Internet outage',
    domain: 'geo',
    kind: 'countries',
    glyph: 'fill',
    symbol: 'outage',
    defaultOn: true,
    timing: 'whole',
    mark: 'A country the brief raises for an internet outage, shaded at the brief’s severity.',
    scale: null,
    method: [
      'The countries the brief’s rule “Internet outages” raises from IODA’s country-level events: an outage under way for 2 hours or more, or one that ended in the last 24 hours after 6 hours or more. High where a second, independent signal agrees.',
      'The whole country is shaded because IODA measures the country as a whole: the outage may affect only part of it.',
      'Region-level outages are not drawn: they need IODA’s own region boundaries, which Tesserae does not hold.',
    ],
  },
  {
    id: 'c2',
    title: 'Command-and-control servers',
    plain: 'Servers controlling malware',
    domain: 'cyber',
    kind: 'countries',
    glyph: 'fill',
    symbol: 'server',
    defaultOn: false,
    timing: 'whole',
    mark: 'Countries shaded by how many listed command-and-control addresses an estimate places there: where a server is rented, not who runs it.',
    scale: 'A stronger shade means more addresses.',
    method: [
      'Every IPv4 address C2IntelFeeds lists as answering like command-and-control software, and every address its domain list gives, placed in a country by sapics server-country.',
      'server-country is an estimate compiled from the registries’ public statistics, routing data and the geofeeds network operators publish. It gives a country, never a place, and is often wrong for hosting, cloud and VPN addresses.',
      'These servers sit mostly with hosting providers, so a country here says where a server is rented, not who runs it or who it attacks. Nothing contacts the addresses: they are looked up in stored lists.',
    ],
  },
];

export const MAP_LAYER_IDS = LAYERS.map((l) => l.id);

export function mapLayers(r: IntelReader): ApiMapLayerInfo[] {
  const ids: Record<ApiMapLayerId, string[]> = {
    findings: ['nga-warnings', 'adsb-history', 'usgs-earthquakes', 'gdelt-events', 'gdacs', 'ioda', 'firms', 'emsc', 'ucdp-candidate', 'sentinel1-rfi', 'ais-denmark', 'bfs-odl', 'dwd-rain'],
    quakes: ['usgs-earthquakes'],
    hazards: ['gdacs'],
    'hazards-year': ['gdacs'],
    violence: ['ucdp-candidate'],
    conflict: ['gdelt-events'],
    hotspots: ['firms'],
    gnss: ['adsb-history'],
    'gnss-live': ['adsb-live'],
    military: ['adsb-history'],
    'military-live': ['adsb-mil'],
    ships: ['ais-finland', 'ofac-sdn', 'uk-sanctions', 'eu-sanctions', 'un-sanctions', 'eu-ships'],
    'ship-stops': ['ais-denmark', 'ofac-sdn', 'uk-sanctions', 'eu-sanctions', 'un-sanctions', 'eu-ships'],
    radiation: ['bfs-odl', 'dwd-rain'],
    spoofing: ['adsb-history'],
    rfi: ['sentinel1-rfi'],
    clouds: ['goes-west-ir', 'goes-east-ir', 'meteosat-0-ir', 'meteosat-iodc-ir', 'himawari-ir'],
    launches: ['launch-library'],
    'launch-hazards': ['faa-tfr', 'nga-warnings'],
    'sea-hazards': ['nga-warnings'],
    airspace: ['faa-tfr'],
    outages: ['ioda'],
    c2: ['c2intel-feeds', 'ip-country'],
  };
  return LAYERS.map((l) => ({ ...l, sources: src(r, ids[l.id]) }));
}

/* ------------------------------------------------------------------ */

/** A layer as a builder returns it: what it does not draw may be left out. */
type Built = BuiltLayer;

function empty(id: ApiMapLayerId, bases: ApiBasis[], summary: string, notes: string[] = [], state: ApiMapLayer['state'] = 'empty'): Built {
  return { id, state, bases, summary, points: [], countries: [], steps: null, notes };
}

function raised(items: { subjectId: string; severity: Severity }[]): Map<string, Severity> {
  return new Map(items.map((i) => [i.subjectId, i.severity]));
}

const BUILDERS: Record<ApiMapLayerId, (ctx: MapContext) => Built> = {
  findings(ctx) {
    const out = fusionFindings(ctx);
    const anchors = out.examined.reduce((n, e) => n + e.anchors, 0);
    if (!out.findings.length) return empty('findings', out.bases, `No corroborated findings: ${plural(anchors, 'item')} examined, none with a second kind of evidence.`, out.notes);
    const points = out.findings.map(
      (f): ApiMapPoint => ({
        id: f.id,
        lat: f.location.lat,
        lon: f.location.lon,
        label: f.headline,
        detail: `${f.label}: ${f.kinds.map((k) => EVIDENCE_KIND_LABEL[k].toLowerCase()).join(' and ')}`,
        time: f.time,
        size: f.kinds.length >= 3 ? 1 : 0.5,
        placed: 'point',
        severity: findingSeverity(f),
        open: f.id,
        members: [],
        facts: [
          { label: 'Rule', value: `${f.rule.title}, version ${f.rule.version}` },
          { label: 'Pieces', value: `${f.pieces.length}, of which ${f.pieces.filter((p) => p.counted).length} counted` },
        ],
        sources: [...new Set(f.pieces.map((p) => p.basis.sourceId))],
        evidence: f.pieces.flatMap((p) =>
          p.location ? [{ role: p.role, kind: p.kind, counted: p.counted, label: p.label, lat: p.location.lat, lon: p.location.lon, distanceKm: p.distanceKm, sourceId: p.basis.sourceId }] : [],
        ),
      }),
    );
    const well = out.findings.filter((f) => f.corroboration === 'well-corroborated').length;
    return {
      id: 'findings',
      state: 'shown',
      bases: out.bases,
      summary: `${plural(points.length, 'finding')}${well ? `, ${well} well corroborated` : ''}, from ${plural(anchors, 'item')} examined.`,
      points,
      countries: [],
      steps: null,
      notes: out.notes,
    };
  },
  'launch-hazards': (ctx) => launchHazards(ctx.r),
  'sea-hazards': (ctx) => seaHazards(ctx.r),
  violence: (ctx) => violence(ctx.r),
  gnss: (ctx) => gnss(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  hotspots: (ctx) => hotspots(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  rfi: (ctx) => rfi(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  // Made by the server, which holds the images: here only when there is no server to make it.
  clouds: () => empty('clouds', [], 'The cloud picture is made by the server from the images it holds.', [], 'not-held'),
  'gnss-live': (ctx) => gnssLive(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  spoofing: (ctx) => spoofing(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  military: (ctx) => militaryDay(ctx.r, (iso2) => ctx.countryName(iso2), (lat, lon) => ctx.countryAt(lat, lon)),
  'military-live': (ctx) => militaryLive(ctx.r, (iso2) => ctx.countryName(iso2), (lat, lon) => ctx.countryAt(lat, lon)),
  ships: (ctx) => shipsNow(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  'ship-stops': (ctx) => shipStops(ctx.r, (lat, lon) => ctx.countryAt(lat, lon)),
  radiation: (ctx) => radiationNow(ctx.r),
  airspace: (ctx) => airspace(ctx.r),
  quakes(ctx) {
    const s = ctx.r.source('usgs-earthquakes');
    if (!s?.obtainedAt) return empty('quakes', [], 'No earthquake data is held.', [], 'not-held');
    const bases = [basisOf(s)];
    const quakes = ctx.r.events<{ magnitude: number | null; magnitudeType: string | null; depthKm: number | null; pagerAlert: string | null; place: string | null; reviewStatus: string | null }>(
      'usgs-earthquakes',
      { type: 'earthquake' },
    );
    if (!quakes.length) return empty('quakes', bases, 'USGS lists no earthquakes in its feeds held.');
    const sev = raised(quakeImpact.run(ctx));
    const points = quakes
      .filter((q) => q.location)
      .map((q): ApiMapPoint => {
        const m = q.body.magnitude;
        return {
          id: q.id,
          lat: q.location!.lat,
          lon: q.location!.lon,
          label: q.title,
          detail: [
            m !== null ? `M ${m.toFixed(1)}${q.body.magnitudeType ? ` (${q.body.magnitudeType})` : ''}` : 'No magnitude',
            q.body.depthKm !== null ? `depth ${Math.round(q.body.depthKm)} km` : null,
            q.body.pagerAlert ? `PAGER ${q.body.pagerAlert}` : null,
            q.body.reviewStatus === 'automatic' ? 'not yet reviewed' : null,
          ]
            .filter(Boolean)
            .join(' · '),
          time: q.time,
          // Magnitude 4 to 8 across the range; anything outside is clamped.
          size: Math.min(1, Math.max(0, ((m ?? 4) - 4) / 4)),
          ...(m !== null && m >= QUAKE_TAGGED ? { tag: `M${m.toFixed(1)}` } : {}),
          placed: 'point',
          severity: sev.get(q.id) ?? null,
          open: q.id,
          members: [],
          facts: [],
        };
      })
      .sort((a, b) => a.size - b.size);
    const times = quakes.map((q) => q.time).sort();
    return {
      id: 'quakes',
      state: 'shown',
      bases,
      summary: `${plural(points.length, 'earthquake')} from ${date(times[0]!)} to ${date(times.at(-1)!)}.`,
      points,
      countries: [],
      steps: null,
      notes: sev.size ? [] : ['None is raised in the brief: no earthquake in the last 72 hours carries a PAGER alert above green.'],
    };
  },

  hazards: (ctx) => hazards(ctx, false),
  'hazards-year': (ctx) => hazards(ctx, true),

  conflict(ctx) {
    const s = ctx.r.source('gdelt-events');
    if (!s?.obtainedAt) return empty('conflict', [], 'No GDELT data is held.', [], 'not-held');
    const bases = [basisOf(s)];
    type Body = { action: string | null; actor1: string | null; actor2: string | null; place: string | null; geoPrecision: string | null; sources: number | null; articles: number | null; eventDate: string | null };
    const all = ctx.r.events<Body>('gdelt-events', { type: 'conflict' }).filter((e) => e.location);
    if (!all.length) return empty('conflict', bases, 'GDELT coded no material conflict in the files held.');
    const newest = all.map((e) => e.time).sort().at(-1)!;
    const recent = all.filter((e) => ageSeconds(e.time, newest) < DAY);
    const placed = (p: string | null): ApiMapPoint['placed'] => (p === 'country' ? 'country' : p === 'region' || p === 'US state' ? 'area' : 'point');
    const groups = new Map<string, StoredEvent<Body>[]>();
    for (const e of recent) {
      const k = `${e.location!.lat},${e.location!.lon},${placed(e.body.geoPrecision)}`;
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    const max = Math.max(...[...groups.values()].map((g) => g.length));
    const member = (e: StoredEvent<Body>): ApiMapMember => ({
      id: e.id,
      label: `${e.body.action ?? 'Conflict'}${e.body.actor1 || e.body.actor2 ? `: ${[e.body.actor1, e.body.actor2].filter(Boolean).join(' and ')}` : ''}`,
      detail: [
        e.body.sources !== null ? plural(e.body.sources, 'source') : null,
        e.body.articles !== null ? plural(e.body.articles, 'article') : null,
        e.body.eventDate ? `said to have happened ${date(e.body.eventDate)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      time: e.time,
      open: e.id,
      href: null,
    });
    const points = [...groups.values()]
      .map((g): ApiMapPoint => {
        const first = g[0]!;
        const p = placed(first.body.geoPrecision);
        const byAction = new Map<string, number>();
        for (const e of g) byAction.set(e.body.action ?? 'Other', (byAction.get(e.body.action ?? 'Other') ?? 0) + 1);
        const sorted = [...g].sort((a, b) => (b.body.sources ?? 0) - (a.body.sources ?? 0) || b.time.localeCompare(a.time));
        return {
          // A place GDELT gives only as a country can share its centre with an exact place there: the id keeps them apart.
          id: `conflict:${first.location!.lat},${first.location!.lon}${p === 'point' ? '' : `:${p}`}`,
          lat: first.location!.lat,
          lon: first.location!.lon,
          label: `${first.body.place ?? 'Unnamed place'}${p === 'country' ? ' (country only)' : ''}`,
          detail: `${plural(g.length, 'coded event')}: ${[...byAction.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([a, n]) => `${a.toLowerCase()} ${n}`)
            .join(', ')}`,
          time: g.map((e) => e.time).sort().at(-1)!,
          size: Math.sqrt(g.length / max),
          symbol: leading(byAction),
          // Machine-coded and unverified: a single report, or words and arrests rather than force, is a dot until the map is zoomed in.
          minor: g.length < NEWS_SHOWN || !FORCE.has(leading(byAction)),
          placed: p,
          severity: null,
          open: g.length === 1 ? first.id : null,
          members: g.length === 1 ? [] : sorted.map(member),
          facts: [],
        };
      })
      .sort((a, b) => b.size - a.size);
    const files = new Set(recent.map((e) => e.time));
    const from = recent.map((e) => e.time).sort()[0]!;
    const countryOnly = recent.filter((e) => placed(e.body.geoPrecision) === 'country').length;
    const notes = [
      'Coded by machine from news reports and not verified: one incident reported many times can appear as several events.',
      countryOnly ? `${plural(countryOnly, 'event')} GDELT placed only at a country ${countryOnly === 1 ? 'is' : 'are'} drawn as a ring at the country’s centre: not a location.` : null,
      files.size === 1
        ? `All from one GDELT file, processed at ${newest.slice(11, 16)} UTC on ${date(newest)}: a 15-minute slice of the news, not a day.`
        : null,
    ].filter((x): x is string => !!x);
    return {
      id: 'conflict',
      state: 'shown',
      bases,
      summary:
        files.size === 1
          ? `${plural(recent.length, 'coded event')} at ${plural(points.length, 'place')}, from the newest 15 minutes of news held.`
          : `${plural(recent.length, 'coded event')} at ${plural(points.length, 'place')}, from news processed ${date(from)} ${from.slice(11, 16)} to ${date(newest)} ${newest.slice(11, 16)} UTC.`,
      points,
      countries: [],
      steps: null,
      notes,
    };
  },

  launches(ctx) {
    const s = ctx.r.source('launch-library');
    const up = ctx.r.endpoint<LaunchRecord>('launch-library', 'upcoming');
    if (!s || !up) return empty('launches', [], 'No launch data is held.', [], 'not-held');
    const bases = [basisOf(s, { dataTime: up.dataTime, obtainedAt: up.obtainedAt, stale: up.stale })];
    const flown = new Set(['Success', 'Failure', 'Partial Failure']);
    const next = up.records.filter((l) => !flown.has(l.status.abbrev)).sort((a, b) => a.net.localeCompare(b.net));
    const located = next.filter((l) => l.pad.lat !== null && l.pad.lon !== null);
    if (!located.length) return empty('launches', bases, 'Launch Library 2 lists no upcoming launch with a pad location.');
    const pads = new Map<string, LaunchRecord[]>();
    for (const l of located) {
      const k = `${l.pad.lat},${l.pad.lon}`;
      pads.set(k, [...(pads.get(k) ?? []), l]);
    }
    const max = Math.max(...[...pads.values()].map((p) => p.length));
    const net = (l: LaunchRecord) => netText(l.net, l.netPrecision);
    const member = (l: LaunchRecord): ApiMapMember => ({
      id: entityId('launch', l.id),
      label: l.name,
      detail: `No earlier than ${net(l)} · ${l.status.name}`,
      // The detail states the time to the precision the source gives; a bare timestamp would overstate it.
      time: null,
      open: entityId('launch', l.id),
      href: null,
    });
    const points = [...pads.values()].map((ls): ApiMapPoint => {
      const first = ls[0]!;
      // Launch Library names a pad "Unknown Pad" when only the site is known; its coordinates are then the site's.
      const unnamed = !first.pad.name || /^unknown/i.test(first.pad.name);
      return {
        id: `pad:${first.pad.lat},${first.pad.lon}`,
        lat: first.pad.lat!,
        lon: first.pad.lon!,
        label: unnamed ? `${first.pad.location ?? 'Unnamed site'}, pad not named` : [first.pad.name, first.pad.location].filter(Boolean).join(', '),
        detail: `${plural(ls.length, 'launch', 'launches')} scheduled; next ${first.name}, no earlier than ${net(first)}`,
        time: null,
        size: Math.sqrt(ls.length / max),
        placed: unnamed ? 'area' : 'point',
        severity: null,
        open: ls.length === 1 ? entityId('launch', first.id) : null,
        members: ls.length === 1 ? [] : ls.map(member),
        facts: [],
      };
    });
    const unplaced = next.length - located.length;
    return {
      id: 'launches',
      state: 'shown',
      bases,
      summary: `${plural(located.length, 'upcoming launch', 'upcoming launches')} from ${plural(points.length, 'pad')}, the first no earlier than ${date(located[0]!.net)}.`,
      points,
      countries: [],
      steps: null,
      notes: [
        'Launch Library 2 is a community-maintained database, not the launch providers’ own statements.',
        unplaced ? `${plural(unplaced, 'launch', 'launches')} with no pad coordinates ${unplaced === 1 ? 'is' : 'are'} not drawn.` : null,
      ].filter((x): x is string => !!x),
    };
  },

  outages(ctx) {
    const s = ctx.r.source('ioda');
    if (!s?.obtainedAt) {
      return empty(
        'outages',
        [],
        'No outage data is held on this computer.',
        [
          'IODA’s terms do not allow its data to be shared, so a fresh copy of Tesserae holds none. Run Tesserae online, or collect it on this computer with “pnpm capture ioda”; the copy stays on this computer.',
        ],
        'not-held',
      );
    }
    const bases = [basisOf(s)];
    const notes: string[] = [];
    const items = outages.run({ ...ctx, note: (t) => notes.push(t) });
    const events = ctx.r.events<{ entityType: string }>('ioda', { type: 'outage' });
    const title = new Map(events.map((e) => [e.id, e.title]));
    const regionEvents = events.filter((e) => e.body.entityType === 'region').length;
    if (regionEvents) notes.push(`${plural(regionEvents, 'region-level outage event')} ${regionEvents === 1 ? 'is' : 'are'} not drawn: ${regionEvents === 1 ? 'it needs' : 'they need'} IODA’s own region boundaries.`);
    const missing: string[] = [];
    const countries = items.flatMap((i): ApiMapCountry[] => {
      const code = i.key.split(':')[1] ?? '';
      const name = ctx.countryName(code);
      if (!name) {
        missing.push(code);
        return [];
      }
      return [
        {
          iso2: code,
          name,
          value: 1 + i.children.length,
          step: null,
          severity: i.severity,
          label: i.headline,
          detail: i.reasons[0]?.text ?? null,
          members: [
            { id: i.subjectId, label: title.get(i.subjectId) ?? i.headline, detail: 'The outage the brief leads with', time: i.time, open: i.subjectId, href: null },
            ...i.children.map((c) => ({ id: c.subjectId, label: c.label, detail: c.detail ?? null, time: c.time ?? null, open: c.subjectId, href: null })),
          ],
          more: 0,
        },
      ];
    });
    if (missing.length) notes.push(`Raised but not on the basemap, so not drawn: ${list(missing)}.`);
    if (!items.length) return empty('outages', bases, 'The brief raises no country for an internet outage.', notes);
    return {
      id: 'outages',
      state: 'shown',
      bases,
      summary: `${plural(countries.length, 'country', 'countries')} raised for an internet outage.`,
      points: [],
      countries,
      steps: null,
      notes,
    };
  },

  c2(ctx) {
    const idx = ctx.infra();
    const cs = ctx.countries();
    const bases = [idx.c2Basis, cs.basis].filter((b): b is ApiBasis => !!b);
    if (!idx.c2Basis) return empty('c2', bases, 'No command-and-control list is held.', [], 'not-held');
    if (!cs.basis) return empty('c2', bases, 'No IP-to-country data is held, so the addresses cannot be placed.', [], 'not-held');
    // Every address, with the labels the lists give it.
    const addresses = new Map<string, Set<string>>();
    for (const listings of idx.c2.values()) {
      for (const l of listings) {
        const ip = l.host.kind === 'ip' ? l.host.host : l.host.ip;
        if (!ip) continue;
        const labels = addresses.get(ip) ?? new Set<string>();
        labels.add(l.host.familyName ?? l.host.label);
        if (l.host.kind === 'domain') labels.add(`answers for ${defang(l.host.host)}`);
        addresses.set(ip, labels);
      }
    }
    const by = new Map<string, string[]>();
    let unplaced = 0;
    for (const ip of addresses.keys()) {
      const cc = countryOf(cs, ip);
      if (!cc) unplaced++;
      else by.set(cc, [...(by.get(cc) ?? []), ip]);
    }
    const missing: string[] = [];
    const steps = C2_STEPS;
    const countries = [...by.entries()]
      .flatMap(([cc, ips]): ApiMapCountry[] => {
        const name = ctx.countryName(cc);
        if (!name) {
          missing.push(`${cc} (${ips.length})`);
          return [];
        }
        const sorted = [...ips].sort((a, b) => (ipv4ToInt(a) ?? 0) - (ipv4ToInt(b) ?? 0));
        return [
          {
            iso2: cc,
            name,
            value: ips.length,
            step: steps.find((s) => ips.length >= s.from && (s.to === null || ips.length <= s.to))!.step,
            severity: null,
            label: `${plural(ips.length, 'command-and-control address', 'command-and-control addresses')} placed in ${name}`,
            detail: null,
            members: sorted.slice(0, C2_LISTED).map((ip) => ({
              id: entityId('ip', ip),
              label: defang(ip),
              detail: [...addresses.get(ip)!].join(' · '),
              time: null,
              open: null,
              href: `/investigate?q=${encodeURIComponent(entityId('ip', ip))}`,
            })),
            more: Math.max(0, sorted.length - C2_LISTED),
          },
        ];
      })
      .sort((a, b) => b.value - a.value);
    const notes = [
      'A country is where sapics server-country places the address block: an estimate, and often not where the people behind it are.',
      unplaced ? `${plural(unplaced, 'address', 'addresses')} fall in no range the country data places, so ${unplaced === 1 ? 'it is' : 'they are'} not counted.` : null,
      missing.length ? `Placed in codes the basemap does not draw: ${list(missing)}.` : null,
    ].filter((x): x is string => !!x);
    const top = countries.slice(0, 3).map((c) => `${c.name} ${c.value}`);
    return {
      id: 'c2',
      state: countries.length ? 'shown' : 'empty',
      bases,
      summary: `${plural(addresses.size - unplaced, 'listed address', 'listed addresses')} placed in ${plural(countries.length, 'country', 'countries')}${top.length ? `; most in ${list(top)}` : ''}.`,
      points: [],
      countries,
      steps,
      notes,
    };
  },
};

/** A launch time to the precision Launch Library gives, and no finer, in UTC (as the Space screen words it). */
export function netText(net: string, precision: string | null): string {
  const p = (precision ?? '').toLowerCase();
  const at = `${date(net)} ${net.slice(11, 16)} UTC`;
  if (p === 'second' || p === 'minute') return at;
  if (p === 'hour') return `${at}, to the hour`;
  if (p === 'day' || p.startsWith('24')) return date(net);
  if (p === 'month') return `${date(net).replace(/^\d+ /, '')}, month only`;
  const q = /^quarter (\d)$/.exec(p)?.[1];
  if (q) return `Q${q} ${net.slice(0, 4)}, quarter only`;
  if (p === 'year') return `${net.slice(0, 4)}, year only`;
  if (p) return `${date(net)} (${precision})`;
  return `${at}, precision not stated`;
}

/** Earthquakes of this magnitude or more have it written beside them. */
const QUAKE_TAGGED = 5.5;

/** GDELT's own actions (CAMEO root codes 15 to 20), as pictures; the first listed wins a tie, the gravest first. */
const ACTION_SYMBOL: [string, ApiMapSymbol][] = [
  ['Mass violence', 'mass-violence'],
  ['Fighting', 'fighting'],
  ['Assault', 'assault'],
  ['Coercion', 'arrest'],
  ['Show of force', 'force'],
  ['Reduced relations', 'relations'],
];
const FORCE = new Set<ApiMapSymbol>(['mass-violence', 'fighting', 'assault']);
/** A place in the news needs this many coded events to have its picture before the map is zoomed in. */
const NEWS_SHOWN = 2;

/** The picture of the action coded most often at a place. */
function leading(byAction: ReadonlyMap<string, number>): ApiMapSymbol {
  let best: { symbol: ApiMapSymbol; count: number } = { symbol: 'fighting', count: 0 };
  for (const [action, symbol] of ACTION_SYMBOL) {
    const count = byAction.get(action) ?? 0;
    if (count > best.count) best = { symbol, count };
  }
  return best.symbol;
}

const C2_LISTED = 25;
const C2_STEPS = [
  { step: 1, from: 1, to: 1 },
  { step: 2, from: 2, to: 4 },
  { step: 3, from: 5, to: 9 },
  { step: 4, from: 10, to: 24 },
  { step: 5, from: 25, to: null },
];

/** GDACS lists countries comma-separated, sometimes with empty entries: "Aruba, Brazil, , Guyana". */
const listed = (countries: string) =>
  countries
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .join(', ');

type HazardBody = { eventType: string; hazard: string; alertLevel: string; countries: string | null; severity: string | null; isCurrent: boolean };
const POINT_HAZARDS = new Set(['EQ', 'VO']);
/** GDACS's own event types, as pictures. */
const GDACS_SYMBOL: Record<string, ApiMapSymbol> = { EQ: 'quake', TS: 'flood', FL: 'flood', TC: 'storm', VO: 'volcano', DR: 'drought', WF: 'fire' };

function hazards(ctx: MapContext, older: boolean): Built {
  const id: ApiMapLayerId = older ? 'hazards-year' : 'hazards';
  const s = ctx.r.source('gdacs');
  if (!s?.obtainedAt) return empty(id, [], 'No GDACS data is held.', [], 'not-held');
  const bases = [basisOf(s)];
  const ref = s.obtainedAt;
  const all = ctx.r.events<HazardBody>('gdacs', { type: 'hazard' });
  const recent = (e: StoredEvent<HazardBody>) => e.body.isCurrent || ageSeconds(e.endTime ?? e.time, ref) <= 30 * DAY;
  const chosen = all.filter((e) => e.location && recent(e) !== older);
  const sev = older ? new Map<string, Severity>() : raised(gdacsAlerts.run(ctx));
  const points = chosen.map(
    (e): ApiMapPoint => ({
      id: e.id,
      lat: e.location!.lat,
      lon: e.location!.lon,
      label: e.title,
      detail: [
        `${e.body.alertLevel} alert`,
        e.body.hazard,
        e.body.isCurrent ? 'current' : e.endTime ? `ended ${date(e.endTime)}` : null,
        e.body.countries ? `affects ${listed(e.body.countries)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      time: e.time,
      until: e.body.isCurrent ? null : (e.endTime ?? e.time),
      size: e.body.alertLevel.toLowerCase() === 'red' ? 1 : 0.5,
      symbol: GDACS_SYMBOL[e.body.eventType] ?? 'hazard',
      placed: POINT_HAZARDS.has(e.body.eventType) ? 'point' : 'area',
      severity: sev.get(e.id) ?? null,
      open: e.id,
      members: [],
      facts: [],
    }),
  );
  const unplaced = all.filter((e) => !e.location && recent(e) !== older).length;
  const other = all.filter((e) => recent(e) === older).length;
  const notes = [
    older ? null : `${plural(other, 'earlier alert')} in GDACS’s feed ${other === 1 ? 'is' : 'are'} on the layer “Earlier disaster alerts”, off by default.`,
    unplaced ? `${plural(unplaced, 'alert')} with no coordinates ${unplaced === 1 ? 'is' : 'are'} not drawn.` : null,
  ].filter((x): x is string => !!x);
  if (!points.length) return empty(id, bases, older ? 'GDACS’s feed holds no earlier alerts.' : 'No orange or red alert is current or ended in the last 30 days.', notes);
  const ends = chosen.map((e) => e.endTime ?? e.time).sort();
  const current = chosen.filter((e) => e.body.isCurrent).length;
  return {
    id,
    state: 'shown',
    bases,
    summary: older
      ? `${plural(points.length, 'alert')} that ended between ${date(ends[0]!)} and ${date(ends.at(-1)!)}.`
      : `${plural(points.length, 'alert')}: ${current} current, ${points.length - current} ended since ${day(new Date(Date.parse(ref) - 30 * DAY * 1000).toISOString())}.`,
    points,
    countries: [],
    steps: null,
    notes,
  };
}

/** Build one layer. A layer that throws comes back failed, with the reason, and the others are unaffected. */
export function mapLayer(ctx: MapContext, id: ApiMapLayerId): ApiMapLayer {
  try {
    const b = BUILDERS[id](ctx);
    return { ...b, areas: b.areas ?? [], cells: b.cells ?? [], coverage: b.coverage ?? null, coverageLabel: b.coverage ? (b.coverageLabel ?? null) : null, image: b.image ?? null };
  } catch (e) {
    return { ...empty(id, [], 'This layer could not be built.', [`${(e as Error).message}`], 'failed'), areas: [], cells: [], coverage: null, coverageLabel: null, image: null };
  }
}

/* ------------------------------------------------------------------ */
/* IPv4 to country                                                     */
/* ------------------------------------------------------------------ */

export interface CountryIndex {
  starts: Float64Array;
  ends: Float64Array;
  codes: string[];
  basis: ApiBasis | null;
}

export function buildCountryIndex(r: IntelReader): CountryIndex {
  const st = r.endpoint<CountryRange>('ip-country', 'ranges');
  const s = r.source('ip-country');
  const rows = [...(st?.records ?? [])].sort((a, b) => a[0] - b[0]);
  return {
    starts: Float64Array.from(rows.map((x) => x[0])),
    ends: Float64Array.from(rows.map((x) => x[1])),
    codes: rows.map((x) => x[2]),
    basis: s && st ? basisOf(s, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale }) : null,
  };
}

/** The country the data places an IPv4 address in, or null when no range holds it. */
export function countryOf(idx: CountryIndex, ip: string): string | null {
  const n = ipv4ToInt(ip);
  if (n === null) return null;
  let lo = 0;
  let hi = idx.starts.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx.starts[mid]! <= n) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at >= 0 && idx.ends[at]! >= n ? idx.codes[at]! : null;
}
