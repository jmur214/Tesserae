/**
 * The correlator. Each rule starts from one item (its anchor) and looks for
 * items of other kinds within a distance and a time window measured from
 * it. A finding needs two independent kinds of evidence; one kind alone is
 * not a finding. Base rates decide whether a support counts: news is
 * always being coded somewhere, so it counts only as a surge against the
 * days before. Rules are data with a version, listed on the Methods page.
 */
import type { ApiBasis, ApiCorroboration, ApiFinding, ApiFindings, ApiFusionExamined, ApiFusionPiece, ApiFusionRule, EvidenceKind } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL } from '@tesserae/core';
import { EARTHQUAKE_WORDS, JETSTREAM_LOOKBACK_MS, NAV_STATUS, type PostMoment, type SanctionRecord, SANCTION_LIST_NAME, SHIP_GROUP_LABEL, SHIP_RULE, notEarthquake, regionName, stateOfAddress } from '@tesserae/sources';
import type { IntelReader } from '../reader';
import { linkedEntries, SANCTION_SOURCES, shipName } from '../sanctions';
import { companyName, inCountry } from '../companies';
import { date, list, plural } from '../text';
import { FIRE_EXAMINE_DAYS, FIRE_MIN_DETECTIONS, GATHERING, GATHERING_EXAMINE_DAYS, isExplosion, MEASURED, missionOf, RADAR_EXAMINE_DAYS, RADAR_QUIET, type AlertItem, type CellItem, type ConflictItem, type Evidence, type FusionData, type HotspotItem, type MilitaryItem, type NewsItem, type OutageItem, type RadarItem, type FlareItem, type RadiationItem, type SeismicItem, type ShipStopItem, type SpoofItem, type WarningItem } from './evidence';
import { fluxText } from './evidence';
import { FADE, flareClass, type SlotView } from './propagation';
import { km, outside, type Place } from './geo';
import { addDay, cellPlace, dayOf, type HotspotHistory } from './hotspots';
import { SHIP_EXAMINE_DAYS, SHIP_STOP } from './ships';
import { RADIATION, RADIATION_EXAMINE_DAYS } from './radiation';
import { POSTS, earthquakeWord, languageName, languagesNear, type LanguageJudgement } from './social';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ */
/* The rules, as data                                                  */
/* ------------------------------------------------------------------ */

export const GNSS_RULE = {
  id: 'gnss-warning',
  version: 1,
  title: 'GNSS warning measured',
  /** A position given with no radius ("in the vicinity of"): how far round it counts. */
  vicinityKm: 150,
  /** Beyond an area's edge or a circle's radius: about half a measurement cell. */
  edgeKm: 25,
};

export const EXPLOSION_RULE = {
  id: 'explosion',
  /** 2: thermal hotspots counted, from 12 hours before; only USGS's catalogue judges routine blasting. */
  version: 2,
  title: 'Explosion',
  /** Explosion-typed events within this distance on more than this share of the days before are routine blasting. */
  routine: { withinKm: 10, days: 30, minDays: 7, maxShare: 0.1 },
  news: { withinKm: 25, hours: 24, daysBefore: 7, factor: 3, min: 20 },
  /** A fire may come before the blast, and the satellites pass about every 12 hours. */
  hotspots: { withinKm: 5, fromHours: -12, toHours: 36 },
};

export const FIRE_RULE = {
  id: 'fire',
  version: 1,
  title: 'New fire',
  minDetections: FIRE_MIN_DETECTIONS,
  examineDays: FIRE_EXAMINE_DAYS,
  /** Hotspots this near on the day before: a fire already burning. */
  continuesKm: 3,
  /** Hotspots this near on more than this share of the days held before: a flare, a plant, a volcano. */
  routine: { withinKm: 3, days: 60, minDays: 30, maxShare: 0.1 },
  /** The news window opens this long before the first hotspot: the satellites pass about every 12 hours. */
  newsLeadHours: 12,
  conflict: { withinKm: 10, days: 30 },
  seismic: { withinKm: 30, beforeHours: 36, afterHours: 12, days: 30, minDays: 7, maxShare: 0.1 },
};

export const QUAKE_RULE = {
  id: 'strong-earthquake',
  /** 2: posts about an earthquake on Bluesky, in a language spoken near it, count as a second kind. */
  version: 2,
  title: 'Strong earthquake',
  minMagnitude: 6,
  pager: ['yellow', 'orange', 'red'],
  outage: { withinKm: 300, hours: 12, days: 30, minDays: 7, maxShare: 0.1 },
  alert: { withinKm: 100, hours: 3 },
  posts: POSTS,
};

export const RADAR_RULE = {
  id: 'radar',
  version: 1,
  title: 'New radar interference',
  examineDays: RADAR_EXAMINE_DAYS,
  quiet: RADAR_QUIET,
  /**
   * From a group's centre: cells are about 45 km across, and a strong
   * transmitter is heard through the antenna's side lobes from beyond the
   * strip it is placed on.
   */
  newsKm: 50,
  /** A pass is a snapshot: the transmitter may have been switched on any time since the last quiet pass. */
  newsLeadHours: 12,
  conflict: { withinKm: 50, days: 30, minDays: 7, maxShare: 0.1 },
};

export const GATHERING_RULE = {
  id: 'military-gathering',
  version: 1,
  title: 'Military aircraft gathering',
  examineDays: GATHERING_EXAMINE_DAYS,
  gathering: GATHERING,
  /** From the gathering's centre: its cells are about 120 km across, and aircraft on watch orbit away from what they watch. */
  newsKm: 150,
  /** The window opens a block before the first aircraft: aircraft are sent after something begins. */
  newsLeadHours: 6,
  conflict: { withinKm: 150, days: 30, minDays: 7, maxShare: 0.1 },
};

export const SHIP_STOP_RULE = {
  id: 'ship-stop',
  version: 1,
  title: 'Ship stopped at sea',
  examineDays: SHIP_EXAMINE_DAYS,
  stop: SHIP_STOP,
  /** A list that gives no listing date counts only when the list held is from no later than this after the stop: the ship was listed by then. */
  undatedDays: 7,
};

export const RADIATION_RULE = {
  id: 'radiation',
  version: 1,
  title: 'Raised radiation',
  examineDays: RADIATION_EXAMINE_DAYS,
  raised: RADIATION,
  /** From the highest station: probes are about 20 km apart, and news is placed by town. */
  newsKm: 50,
  /** A fire may come before material is carried to a probe, and the satellites pass about every 12 hours. */
  hotspots: { withinKm: 10, fromHours: -12, toHours: 24 },
};

export const FADE_RULE = {
  id: 'shortwave-fade',
  version: 1,
  title: 'Shortwave fade',
  examineDays: FADE.examineDays,
  fade: FADE,
};

const N = EXPLOSION_RULE.news;
const RT = EXPLOSION_RULE.routine;
const HS = EXPLOSION_RULE.hotspots;
const O = QUAKE_RULE.outage;
const F = FIRE_RULE;
const FR = FIRE_RULE.routine;
const FS = FIRE_RULE.seismic;
const FC = FIRE_RULE.conflict;
const R = RADAR_RULE;
const RC = RADAR_RULE.conflict;
const G = GATHERING_RULE;
const GG = GATHERING_RULE.gathering;
const GC = GATHERING_RULE.conflict;
const SS = SHIP_STOP_RULE;
const SP = SHIP_STOP_RULE.stop;
const RD = RADIATION_RULE;
const RR = RADIATION_RULE.raised;
const FA = FADE_RULE.fade;
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** English is matched as whole words; the rest from the list. */
const WORD_LANGUAGES = new Set(['en', ...EARTHQUAKE_WORDS.map((w) => w.lang)]).size;

export const FUSION_RULES: ApiFusionRule[] = [
  {
    id: GNSS_RULE.id,
    version: GNSS_RULE.version,
    title: GNSS_RULE.title,
    anchor: 'A navigational warning of GNSS interference (published).',
    supports: [
      {
        kind: 'signals',
        text: `Cells where over ${MEASURED.minShare * 100}% of at least ${MEASURED.minAircraft} aircraft reported position accuracy dropping from good to poor, and places where aircraft reported spoofed positions, on a day the warning was in force: inside its area or within ${GNSS_RULE.edgeKm} km of the edge, within a circle's radius and ${GNSS_RULE.edgeKm} km, or within ${GNSS_RULE.vicinityKm} km of a position it gives with no radius.`,
      },
    ],
    says: 'The aircraft measurements are consistent with the interference the warning describes.',
    method: [
      'Starts from each warning NGA broadcasts that Tesserae reads as being about GNSS interference, and looks for aircraft measurements inside the area it describes while it was in force.',
      `A warning that gives only a position and says "in the vicinity" is read as ${GNSS_RULE.vicinityKm} km round it. This is a choice, not a physical bound: an aircraft at cruise height can receive a ground transmitter several hundred kilometres away.`,
      'Interference is measured where aircraft fly and adsb.lol’s receivers hear them, not where a transmitter is; blank is no data. NGA broadcasts only some sea areas: no warning held for a sea is not no warning.',
    ],
  },
  {
    id: EXPLOSION_RULE.id,
    version: EXPLOSION_RULE.version,
    title: EXPLOSION_RULE.title,
    anchor: `A seismic event its catalogue types as an explosion, where explosion-typed events did not come on more than ${RT.maxShare * 100}% of the ${RT.days} days before within ${RT.withinKm} km (signatures).`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${N.withinKm} km in the ${N.hours} hours after: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'imagery',
        text: `Thermal hotspots within ${HS.withinKm} km, from ${-HS.fromHours} hours before to ${HS.toHours} hours after, at a place where hotspots within ${FR.withinKm} km did not come on more than ${FR.maxShare * 100}% of the ${FR.days} days before.`,
      },
    ],
    says: 'The pieces are consistent with one explosion at this place.',
    method: [
      'Starts from each seismic event USGS types as an explosion. Most are blasting at a few mines and quarries, recorded day after day, so an explosion at a place where they came on more than one day in ten of the 30 days before is routine and starts nothing. With fewer than 7 days of the catalogue held before it, whether it recurs is unknown, and it starts nothing either.',
      `News is always being coded somewhere, so it counts only as a surge: the news-coded conflict events GDELT places within ${N.withinKm} km in the ${N.hours} hours after must be at least ${N.min} and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before. With any of those days missing or thin in the news held, the base rate is unknown and news does not count.`,
      'GDELT codes news by machine: a surge says the place was in the news for conflict, not what happened there.',
      `Hotspots are looked for from ${-HS.fromHours} hours before, as a fire may come first and the satellites pass about every 12 hours. A gas flare or a plant that shows hot on many days corroborates nothing; with fewer than ${FR.minDays} of the ${FR.days} days before held, whether hotspots recur there is unknown and they do not count.`,
    ],
  },
  {
    id: QUAKE_RULE.id,
    version: QUAKE_RULE.version,
    title: QUAKE_RULE.title,
    anchor: `An earthquake of magnitude ${QUAKE_RULE.minMagnitude} or more, or with a USGS PAGER alert of yellow or above (signatures).`,
    supports: [
      {
        kind: 'network',
        text: `An internet outage in a country with land within ${O.withinKm} km, starting in the ${O.hours} hours after, where outages in that country did not come on more than ${O.maxShare * 100}% of the ${O.days} days before.`,
      },
      {
        kind: 'social',
        text: `Posts on Bluesky using a word for an earthquake, in a language spoken in a country with land within ${POSTS.feltKm(5)} km (at magnitude 5, twice as far for each magnitude more, up to ${POSTS.feltKm(10)} km): in the five-minute slot it struck in or the ${POSTS.windowSlots - 1} after, at least ${POSTS.minAccounts} accounts, and ${POSTS.factor} times the usual share of posts in that language.`,
      },
    ],
    says: 'Consistent with an earthquake felt or noticed nearby: internet outages there, or people writing about an earthquake within minutes in a language spoken there.',
    method: [
      'Starts from strong earthquakes and looks for internet outages in the countries round them, and for posts about an earthquake in their languages.',
      'GDACS’s earthquake alert is computed from the same seismic reading and the population near it, so it is shown and not counted: without this guard every strong earthquake would look corroborated by its own alert.',
      'An outage is one country-wide signal from IODA or Cloudflare. A country where outages are routine corroborates nothing.',
      `Bluesky’s public posts are read only round strong earthquakes of the last 36 hours, from ${POSTS.usualSlots / 12} hours before to half an hour after, and only counts are kept: posts per five-minute slot by the language each post’s app declared, and how many accounts used a word for an earthquake (words in ${WORD_LANGUAGES} languages). No post, text or account is kept.`,
      `The usual level is the share of posts in the language that came from accounts using an earthquake word in the ${POSTS.usualSlots / 12} hours before, with the ${POSTS.setAside} busiest slots set aside, so that an earlier small earthquake does not raise it. At least ${POSTS.minUsualSlots} of the ${POSTS.usualSlots} slots must be read.`,
      'Accounts are counted, not posts: bots post about every catalogued earthquake within a minute, and one account sent over 900 posts in a minute on 18 December 2026. A rise needs many people.',
      'Languages come from Unicode CLDR: for each country, the most spoken, and official ones spoken by at least 10%. A language is what the post’s app declared, usually the phone’s, so it points to people, not to a place. English, spoken in many countries, rises only for an earthquake felt where many write in it.',
      `A rise already under way in the slot before it struck is not counted: the posts were about something earlier. Where a language has fewer than ${POSTS.minPosts.toLocaleString('en-GB')} posts in the ${POSTS.usualSlots / 12} hours before, silence says nothing: few people write in Indonesian on Bluesky, for one.`,
      'Tested on all 19 earthquakes of magnitude 4.5 and above from 08:18 UTC on 17 December to 18:03 UTC on 18 December 2026, posts read round each as if it were strong: posts rose only after the magnitude 7.1 east of Hokkaido. Nine struck with no land within reach, six where too few write on Bluesky in the language (Indonesian, Russian), and in three posts did not rise (English near the Solomon Islands and Papua New Guinea, Spanish near Chile).',
    ],
  },
  {
    id: FIRE_RULE.id,
    version: FIRE_RULE.version,
    title: FIRE_RULE.title,
    anchor: `A cluster of at least ${F.minDetections} thermal hotspots on one UTC day, where there were none within ${F.continuesKm} km the day before, and hotspots within ${FR.withinKm} km did not come on more than ${FR.maxShare * 100}% of the ${FR.days} days before (imagery).`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${N.withinKm} km in the ${N.hours} hours from ${F.newsLeadHours} hours before the first hotspot: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'published',
        text: `An event of deadly organised violence that UCDP places exactly, within ${FC.withinKm} km, dated to the UTC day of the first hotspot or the day after, or the day before when the first hotspot came in the first ${F.newsLeadHours} hours of its day.`,
      },
      {
        kind: 'signatures',
        text: `A seismic event in EMSC’s catalogue within ${FS.withinKm} km, from ${FS.beforeHours} hours before the first hotspot to ${FS.afterHours} hours after, where EMSC’s events within ${FS.withinKm} km did not come on more than ${FS.maxShare * 100}% of the ${FS.days} days before.`,
      },
    ],
    says: 'The pieces are consistent with one event at this place: a fire new to it, seen from orbit, and reported or recorded by other means.',
    method: [
      `Starts from each cluster of at least ${F.minDetections} hotspots in places of 0.01° that touch, on the ${F.examineDays} newest UTC days held. A hotspot is a pixel of about 375 m that NASA’s FIRMS finds hotter than its surroundings: a fire, a gas flare, a volcano or a furnace, not always a fire. Only hotspots of nominal or high confidence are kept.`,
      `A cluster with hotspots within ${F.continuesKm} km the day before continues a fire already burning, so only its first day is examined. A place with hotspots within ${FR.withinKm} km on more than one day in ten of the ${FR.days} days before is routine: gas flares and industry recur. With fewer than ${FR.minDays} of those days held, whether hotspots recur there is unknown, and it starts nothing.`,
      'Crop burning is not routine at this scale, as each field burns once a season, so thousands of new fires pass the place test in the burning seasons. What keeps them from being findings is the second kind: a field burning is not news-coded conflict, fighting or a seismic event.',
      `News counts only as a surge, as for explosions. Its window opens ${F.newsLeadHours} hours before the first hotspot: the satellites pass about every 12 hours, so a fire may have begun that long before it was seen.`,
      'UCDP’s events are researched and dated to the day, so they count without a base rate; how often UCDP recorded fighting near the place is shown with each.',
      'The VIIRS satellites cross in the early afternoon and after midnight, local time. A fire that starts and ends between passes is not seen, and cloud and thick smoke hide fires.',
    ],
  },
  {
    id: R.id,
    version: R.version,
    title: R.title,
    anchor: `Cells about 45 km across, touching each other, where a Sentinel-1 pass heard interference near 5.4 GHz and at least ${R.quiet.minPasses} passes held in the ${R.quiet.days} days before had measured each cell and heard none there (signals).`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${R.newsKm} km of the cells’ centre in the ${N.hours} hours from ${R.newsLeadHours} hours before the pass: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'published',
        text: `An event of deadly organised violence that UCDP places exactly, within ${RC.withinKm} km, dated to the UTC day of the pass or the day before, where UCDP placed events within ${RC.withinKm} km on no more than ${RC.maxShare * 100}% of the ${RC.days} days before.`,
      },
    ],
    says: 'The pieces are consistent with something newly transmitting near 5.4 GHz at a place and time of reported conflict. They do not say what transmitted.',
    method: [
      'Starts from the interference reports in Sentinel-1’s radar products. While the satellite measures its receiver’s noise, ESA’s processor flags whether something on the ground transmitted near 5.405 GHz. Each measurement is placed on the H3 cells of resolution 4 (about 45 km across) whose centres lie under the strip of ground it covers. A pass is one continuous acquisition.',
      `Only what is new to a place is examined: on the ${R.examineDays} newest UTC days held, the cells a pass heard where at least ${R.quiet.minPasses} passes held in the ${R.quiet.days} days before measured the cell and none heard anything there, grouped where they touch. A cell heard before is a transmitter that recurs; one measured on fewer passes cannot be judged new.`,
      'New interference alone is common. Across the world about 120 to 140 groups a day passed this test on the days with 25 or more days held before them (10 to 15 December 2026). A satellite passes over a place every few days and listens for well under a minute, so a transmitter that is on only sometimes looks new whenever a pass catches it. What keeps such groups from being findings is the second kind.',
      `News counts only as a surge, as for explosions, within ${R.newsKm} km of the cells’ centre: cells are about 45 km across, and a strong transmitter is heard through the antenna’s side lobes from beyond the strip. The window opens ${R.newsLeadHours} hours before the pass.`,
      `UCDP’s events count unless fighting within ${RC.withinKm} km is routine: on more than one day in ten of the ${RC.days} days before. UCDP publishes a month or more after, so recent passes are judged on news alone.`,
      'It never says what transmitted. Air-defence, coastal and weather radars and radio links all use frequencies near 5.4 GHz. Only ESA’s flag is used: its power values have no stated scale for comparing products.',
    ],
  },
  {
    id: G.id,
    version: G.version,
    title: G.title,
    anchor: `At least ${GG.min} different aircraft flagged as military heard in an H3 cell of about 120 km in one six-hour block of the UTC day, and at least ${GG.factor} times the most heard in that cell and block on any of the ${GG.daysBefore} days before (signals). Touching cells are one gathering.`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${G.newsKm} km of the gathering’s centre in the ${N.hours} hours from ${G.newsLeadHours} hours before the first aircraft: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'published',
        text: `An event of deadly organised violence that UCDP places exactly, within ${GC.withinKm} km, dated to the UTC day of the gathering or the day before, where UCDP placed events within ${GC.withinKm} km on no more than ${GC.maxShare * 100}% of the ${GC.days} days before.`,
      },
    ],
    says: 'The pieces are consistent with military aircraft sent where conflict was reported. They do not say what the aircraft were doing.',
    method: [
      'Starts from adsb.lol’s daily archive, read whole: every aircraft heard that day, each known by its 24-bit ICAO address. Aircraft the archive’s database flags as military are kept by address with where they flew, placed at most once a minute on H3 cells of resolution 3 (about 120 km across). Aircraft whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) are left out, even when flagged.',
      `Only what is unusual for a place and time of day is examined: on the ${G.examineDays} newest UTC days held, the cells and six-hour blocks with at least ${GG.min} different flagged aircraft and at least ${GG.factor} times the most in the same cell and block on any of the ${GG.daysBefore} days before (or ${GG.min}, where there were none), grouped where they touch. With any of those days not held, it is not judged.`,
      `A new receiver can make a place look busier: where other aircraft heard in the cell and block were more than ${GG.coverageFactor} times their median on the days before, and more than ${GG.coverageSlack} above it, the change is put down to coverage and starts nothing.`,
      'Many military aircraft fly unheard, with no position broadcast or none at all, and the flag is the database’s, kept by its maintainers: a count is a floor, not the number flying. The callsign is never used.',
      `News counts only as a surge, as for explosions, within ${G.newsKm} km of the gathering’s centre, from ${G.newsLeadHours} hours before its first aircraft. UCDP’s events count unless fighting within ${GC.withinKm} km is routine.`,
    ],
  },
  {
    id: SS.id,
    version: SS.version,
    title: SS.title,
    anchor: `A cargo ship, tanker or passenger ship known by a valid IMO number, heard by Denmark’s shore stations under ${SHIP_RULE.stop.maxKnots} knot for at least ${SP.minSeconds / 3600} hours, with no gap over ${SHIP_RULE.stop.maxGapSeconds / 60} minutes; not where a ship reported being moored within about 2 km on that day or the ${SP.daysBefore} days before; not saying it was restricted in its ability to manoeuvre; and where no ship stopped for half an hour or more within ${SP.usualKm} km on any of the ${SP.daysBefore} days before, itself included when that stop ended ${SP.ownApartSeconds / 3600} hours or more before this one began (signals).`,
    supports: [
      {
        kind: 'financial',
        text: `A sanctions list held names the IMO number the ship broadcast: counted when the list dates the listing before the stop ended, or, for a list that gives no date (OFAC’s), when the list held is from no more than ${SS.undatedDays} days after the stop.`,
      },
    ],
    says: 'The pieces are consistent with a ship on a sanctions list stopping at sea where ships seldom stop. They do not say why it stopped: ships wait at sea for orders, a berth or the weather, and they break down.',
    method: [
      'Starts from the Danish Maritime Authority’s AIS archive, one UTC day at a time, read whole (500 to 650 MB zipped, 14 to 21 million reports) and reduced: where ships were heard, the merchant and state ships kept by their IMO number with a position each hour, every ship’s stops of half an hour or more, and the places ships reported being moored. Fishing vessels, pleasure craft, sailing vessels, small craft and ships with no valid IMO number are never kept by identity.',
      `A stop is a run of positions under ${SHIP_RULE.stop.maxKnots} knot with no gap over ${SHIP_RULE.stop.maxGapSeconds / 60} minutes; one that runs across midnight UTC is joined into one. Stops ending on the ${SS.examineDays} newest days held are examined. Ports, anchorages and waiting areas are where ships stop every day, so a stop near a moored ship or any ship’s stop on the ${SP.daysBefore} days before, its own included, starts nothing: a ferry resting each night at its own berth is not unusual. The ship’s own stop counts only when it ended ${SP.ownApartSeconds / 3600} hours or more before: a shorter break is the same wait, split by a drift or a gap in reception. With any of the ${SP.daysBefore} days before not held, a stop is not judged.`,
      'The IMO number is what the ship broadcasts, and the only thing joined to the lists: names never join. A ship can broadcast a false number, and is then not joined. Shore stations hear only so far out to sea (the map’s “Ships stopped” layer tints where ships were heard): a ship beyond them, or one that switches off, is not heard, and a silence is not read as anything.',
      'News is not a support: Tesserae keeps only news-coded material conflict, and incidents at sea are coded otherwise. Denmark publishes each day three days later: a stop is found three days after at best.',
      'Where OFAC links a listed ship to a company on its own list (its “Linked To” note, followed only where one entry has that name), the finding names the company and, where the list states its LEI, SWIFT/BIC code or register number, how GLEIF’s register records it. That is shown, not counted: the lists and the register are both financial evidence.',
    ],
  },
  {
    id: RD.id,
    version: RD.version,
    title: RD.title,
    anchor: `A station of Germany’s radiation network (BfS) reading at least ${RR.factor} times its usual level, and at least ${RR.aboveUsv} µSv/h above it, for ${RR.hoursRunning} hours running, with no rain of ${RR.rainTenths / 10} mm in an hour within ${RR.rainKm} km in the hour of each reading or the ${RR.rainHoursBefore} before; or at least ${RR.beyondRain} times its usual level, whatever the weather. The usual level is the median of its readings over the ${RR.usualDays} days before, in hours with no rain near; with fewer than ${RR.minUsualHours} such hours the station is not judged. Raised stations within ${RR.groupKm} km of each other in overlapping hours are one (signatures).`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${RD.newsKm} km of the highest station in the ${N.hours} hours from the first raised hour: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'imagery',
        text: `Thermal hotspots within ${RD.hotspots.withinKm} km, from ${-RD.hotspots.fromHours} hours before the first raised hour to ${RD.hotspots.toHours} hours after, at a place where hotspots within ${FR.withinKm} km did not come on more than ${FR.maxShare * 100}% of the ${FR.days} days before.`,
      },
    ],
    says: 'The pieces are consistent with radioactive material near the station at a place and time of reported conflict or fire. They do not say what the material was or why it was there.',
    method: [
      'Starts from the hourly readings of the Federal Office for Radiation Protection (BfS): about 1,700 probes a metre above ground across Germany, each giving the gamma dose rate every hour. Only BfS’s own stations are read: the European exchange (EURDEP) served beside them may not be used without each provider’s written agreement. BfS rounds each station’s place to about 1 km.',
      `Rain and snow wash radon’s decay products to the ground and raise readings for a few hours, up to about three times. Each hour is checked against the German weather service’s radar, adjusted to rain gauges (RADOLAN RW), kept as 5 km squares: an hour is wet when any square whose centre lies within ${RR.rainKm} km had ${RR.rainTenths / 10} mm or more in the hour of the reading or the ${RR.rainHoursBefore} before; unknown when a square had no data there or an hour of rain is not held; dry otherwise. Only dry hours make a station’s usual level, and only dry hours can start the rule below ${RR.beyondRain} times usual.`,
      `Measured on a real week, 10 to 18 December 2026, at 1,560 stations: hours with no rain at the station itself still rose to 1.8 times usual, but with rain looked for within ${RR.rainKm} km and ${RR.rainHoursBefore} hours no dry hour reached 1.3 times. That wet December week only about a third of station-hours could be judged; drier weeks judge more.`,
      `Readings on the ${RD.examineDays} newest UTC days held are examined. BfS publishes each hour about 35 minutes after it ends, partly unchecked: a reading BfS later removes as faulty is not seen again. BfS changed how readings are computed on 1 July 2025, so a usual level never spans that day.`,
      `News counts only as a surge, as for explosions, within ${RD.newsKm} km of the highest station. Hotspots count unless the place shows hot on many days. A seismic event is the same kind as the anchor (physical signatures) and would add nothing to the count.`,
      'It never says what the material was or why it was there: a source used to test welds, a patient after nuclear medicine, a passing transport and a probe fault all raise one station. A finding is a reason to look at the station’s page on ODL-Info, not a measured release.',
    ],
  },
  {
    id: FADE_RULE.id,
    version: FADE_RULE.version,
    title: FADE_RULE.title,
    anchor: `A flare measured by GOES: the Sun’s long-wave X-ray flux (0.1 to 0.8 nm) at 5 × 10⁻⁵ W/m² or more, class M5, which NOAA calls an R2 radio blackout. Minutes at M5 or more no more than ${FA.mergeMinutes} minutes apart are one flare (physical signatures).`,
    supports: [
      {
        kind: 'signals',
        text: `Short-wave radio reports (WSPR) on sunlit paths falling in ${FA.slotsRunning} ten-minute slots running, between ${FA.leadMinutes} minutes before the flux first reached M5 and ${FA.afterMinutes} minutes after it last did: reports on 3.5 to 10 MHz at most ${pct(FA.fall)} of their usual level and at most ${pct(FA.fallFromBefore)} of what they were in the half hour before, while reports on dark paths stay at ${pct(FA.darkHolds)} of theirs or more.`,
      },
    ],
    says: 'The pieces are consistent with a flare’s X-rays absorbing short-wave radio on the sunlit side of the Earth. They do not say what the fade did to anyone’s radio, and cannot measure it where WSPR’s stations are few.',
    method: [
      'Starts from NOAA’s 1-minute X-ray flux from its primary GOES satellite, kept for 7 days. A replay of an older flare reads GOES’s own instrument files on AWS instead, reduced to 1-minute means the same way; NOAA’s published class can differ from it by a tenth or so.',
      'A flare’s X-rays arrive with its light and thicken the lowest layer of the ionosphere on the sunlit side, where short-wave radio is then absorbed for tens of minutes, lower frequencies most. The night side is not touched, which gives the rule its own control.',
      'WSPR is an amateur radio mode: thousands of low-power beacons and receivers report every two minutes what was heard, to WSPRnet, and wspr.live keeps every report. Tesserae asks for counts only, per 10-minute slot and band, never a callsign. A path is sunlit when the Sun is at least 11.5° up at both ends, dark when it is at least 5.7° below at both, and mixed otherwise; the Sun’s place is worked out from the date and time, to within about 4° of longitude.',
      `Each slot is judged against the same slot on the ${FA.usualDays} days before (the median, from at least ${FA.minUsualDays} of them, and only where at least ${FA.minSunlit.toLocaleString('en-GB')} sunlit and ${FA.minDark} dark reports are usual), and against the half hour before the flare. Sunlit reports also fall below half on most mornings as the Sun rises over Europe, but slowly; a flare’s fall is sudden.`,
      'Measured on 3 October 2024, the X9.0 flare peaking at 12:18 UTC: sunlit reports on 3.5 to 10 MHz fell to 8% of their usual level while dark ones held at about 110%, and were back by 13:00.',
      'Tested from 1 September to 10 October 2024 by judging every ten-minute slot as if a flare had begun there: the rule found a fade at three times only, each at one of the three largest flares, 14 September (X4.5), 1 October (X7.1) and 3 October (X9.0). It found none at the five smaller X flares of that time: at two, dark reports fell too; at two, sunlit reports did not fall far enough for two slots running; and one, on 9 October at 01:56 UTC, came when too few reports could be judged.',
      'Most WSPR stations are in Europe and North America. In that test, from about 01:00 to 06:00 UTC, while the Sun is over East Asia and the western Pacific, too few sunlit reports were usual to judge any slot, so a flare then cannot be judged. The rule is a check on the larger flares, not a count of every fade.',
      'When the dark side falls too, as in the great storm of 10 and 11 May 2024 or when part of the network stops reporting, no fade can be told and the rule says so. Reports are counted once a slot ended 20 minutes before, so a flare in the newest hour is judged again as they arrive. A finding is placed under the Sun at the flare’s peak: the middle of the side affected, not a point.',
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

type Piece = Omit<ApiFusionPiece, 'basis' | 'counted' | 'notCounted'> & {
  sourceId: string;
  /** Shown, never counted, with why. */
  derived?: string;
};

/** A reason in full, and the words it is grouped under when many anchors share it. */
interface Reason {
  text: string;
  group: string;
}
const why = (text: string, group = text): Reason => ({ text, group });

interface Outcome {
  supports: Piece[];
  /** Why a support did not count, most telling first. */
  reasons: Reason[];
  /** Set when the anchor itself starts nothing. */
  stop?: Reason;
  anchorBaseRate?: string | null;
  anchorTiming?: string | null;
  anchorDetail?: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "4 Aug 2020 15:08 UTC" */
export function when(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const iso = (ms: number) => new Date(ms).toISOString();
const n = (v: number) => v.toLocaleString('en-GB');
const round = (v: number) => Math.round(v);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const utcDay = (t: string) => t.slice(0, 10);

function anchorPiece(a: Evidence, extra: { baseRate?: string | null; timing?: string | null; detail?: string | null }): Piece {
  return {
    role: 'anchor',
    kind: a.kind,
    label: a.label,
    detail: extra.detail ?? null,
    subjectId: a.subjectId,
    url: a.url,
    sourceId: a.sourceId,
    time: a.time,
    distanceKm: null,
    offsetSeconds: null,
    timing: extra.timing ?? null,
    baseRate: extra.baseRate ?? null,
    location: a.place,
    examples: [],
  };
}

/* ------------------------------------------------------------------ */
/* GNSS warning measured                                               */
/* ------------------------------------------------------------------ */

function gnss(a: WarningItem, data: FusionData): Outcome {
  if (!a.shapes.some((s) => s.points.length)) return { supports: [], reasons: [], stop: why('The warning gives no position to compare with.') };
  const from = a.time;
  const to = a.inForceTo;
  const measured = data.items.filter((x): x is CellItem | SpoofItem => (x.type === 'interference' || x.type === 'spoofing') && !!x.place);
  const inTime = measured.filter((x) => (x.endTime ?? x.time) > from && x.time <= to);
  if (!data.measuredDays.length && !data.liveRuns.length) return { supports: [], reasons: [], stop: why('No aircraft measurements are held.') };
  const supports: Piece[] = [];
  let nearest = Infinity;
  for (const x of inTime) {
    let best: { km: number; inside: boolean } | null = null;
    for (const s of a.shapes) {
      const o = outside(x.place!, s, { edgeKm: GNSS_RULE.edgeKm, vicinityKm: GNSS_RULE.vicinityKm });
      if (!o) continue;
      nearest = Math.min(nearest, o.km);
      if (o.km <= o.allowKm && (!best || o.km < best.km)) best = { km: o.km, inside: o.inside };
    }
    if (!best) continue;
    const dayText = x.type === 'interference' && x.day === null ? `in a live sample ${when(x.time)}` : `on ${date(x.time)} (UTC day)`;
    supports.push({
      role: 'support',
      kind: x.kind,
      label: x.label,
      detail:
        x.type === 'interference'
          ? `${n(x.affected)} of ${n(x.aircraft)} aircraft; the share leaves one out, as GPSJam does. H3 cell ${x.cell}.`
          : 'Positions that did not move at cruise height: what spoofing to a fixed point looks like. No aircraft is named.',
      subjectId: null,
      url: null,
      sourceId: x.sourceId,
      time: x.time,
      distanceKm: best.inside ? 0 : round(best.km),
      offsetSeconds: Math.round((Date.parse(x.time) - Date.parse(a.time)) / 1000),
      timing: `${dayText}, while the warning was in force`,
      baseRate: null,
      location: x.place,
      examples: [],
    });
  }
  const days = data.measuredDays.length;
  const held = `${plural(days, 'archive day')} of aircraft measurements held${days ? ` (${list(data.measuredDays.map((d) => date(`${d}T00:00:00Z`)))})` : ''}${data.liveRuns.length ? ` and ${plural(data.liveRuns.length, 'live sampling run')}` : ''}`;
  const reasons: Reason[] = [];
  if (!supports.length) {
    if (!inTime.length) reasons.push(why(`No aircraft measurement held falls while the warning was in force (${held}).`, 'No aircraft measurement held falls while the warning was in force.'));
    else {
      const none = `No interference over ${MEASURED.minShare * 100}% was measured within the warning’s reach while it was in force`;
      reasons.push(why(`${none}${Number.isFinite(nearest) ? `; the nearest such cell was ${n(round(nearest))} km from it` : ''}.`, `${none}.`));
    }
  }
  supports.sort((x, y) => (x.distanceKm ?? 0) - (y.distanceKm ?? 0));
  return {
    supports,
    reasons,
    anchorTiming: `In force from ${date(a.time)}${a.endTime ? ` to ${date(a.endTime)}` : `, still listed on ${date(a.inForceTo)}`}`,
    anchorBaseRate: supports.length ? `Whether the interference is there every day cannot be told from what is held: ${held}.` : null,
  };
}

/* ------------------------------------------------------------------ */
/* News surge                                                          */
/* ------------------------------------------------------------------ */

/** Where the 24-hour window sits: from the anchor, or opening some hours before it. */
interface SurgeWindow {
  leadHours: number;
  /** "the 24 hours after", given the span held ("24 hours", "5 hours held"). */
  rel(span24: string): string;
  /** How far round the place news counts: the explosion rule's distance unless given. */
  withinKm?: number;
}

/** The end of a 24-hour news window opening at T, cut where the news held ends, and its span in words. */
function surgeEnd(span: { to: string }, T: number): { end: number; span24: string } {
  const end = Math.min(T + N.hours * HOUR, Date.parse(span.to) + 1);
  const hours = Math.floor((end - T) / HOUR);
  return { end, span24: hours >= N.hours ? `${N.hours} hours` : `${plural(hours, 'hour')} held` };
}
const AFTER: SurgeWindow = { leadHours: 0, rel: (s) => `the ${s} after` };

function newsSurge(data: FusionData, p: Place, t: string, w: SurgeWindow = AFTER): { piece: Piece | null; reason: Reason | null } {
  const span = data.newsSpan;
  if (!span) return { piece: null, reason: why('No news-coded events are held.') };
  const anchorTime = t;
  const T = Date.parse(t) - w.leadHours * HOUR;
  t = iso(T);
  const firstWindow = T - N.daysBefore * DAY;
  // Files come every 15 minutes: the first held may start a few minutes after a window opens.
  if (Date.parse(span.from) > firstWindow + 20 * 60_000) {
    const cannot = `A news surge cannot be judged: it is judged against the ${N.daysBefore} days before, and news-coded events are held only from ${when(span.from)}.`;
    return { piece: null, reason: why(cannot, `A news surge cannot be judged: fewer than ${N.daysBefore} days of news-coded events are held before it.`) };
  }
  const withinKm = w.withinKm ?? N.withinKm;
  const { end, span24 } = surgeEnd(span, T);
  if (end <= T) return { piece: null, reason: why('No news-coded events are held from after it.') };
  const windows = Array.from({ length: N.daysBefore }, (_, k) => ({ from: iso(T - (k + 1) * DAY), to: iso(T - k * DAY) }));
  const totals = windows.map((w) => data.newsHeld(w.from, w.to));
  const typicalTotal = median(totals);
  const gap = windows.find((_, k) => !totals[k] || totals[k]! < typicalTotal / 2);
  if (gap) return { piece: null, reason: why(`A news surge cannot be judged: the news held is missing or thin for the 24 hours from ${when(gap.from)}.`, 'A news surge cannot be judged: the news held has a gap in the days before.') };
  const before = windows.map((w) => data.news(p, withinKm, w.from, w.to).length);
  const after = data.news(p, withinKm, t, iso(end)).sort((x, y) => x.time.localeCompare(y.time) || x.id.localeCompare(y.id));
  const most = Math.max(...before);
  const typical = median(before);
  const baseRate = `At most ${n(most)} in any 24 hours of the ${N.daysBefore} days before; ${n(typical)} in a typical 24 hours.`;
  if (after.length < N.min || after.length < N.factor * most) {
    return {
      piece: null,
      reason: why(
        `No news surge: ${after.length ? plural(after.length, 'news-coded conflict event') : 'no news-coded conflict event'} within ${withinKm} km in ${w.rel(span24)}, against at most ${n(most)} in any 24 hours of the ${N.daysBefore} days before.`,
        'No news surge: news-coded conflict near it stayed at its usual level.',
      ),
    };
  }
  return { piece: surgePiece(after, p, anchorTime, w.rel(span24), baseRate, withinKm), reason: null };
}

function surgePiece(after: NewsItem[], p: Place, t: string, rel: string, baseRate: string, withinKm: number): Piece {
  const places = new Map<string, { count: number; place: Place; name: string | null }>();
  for (const e of after) {
    const k = `${e.place.lat.toFixed(3)},${e.place.lon.toFixed(3)}`;
    const v = places.get(k) ?? { count: 0, place: e.place, name: e.placeName };
    v.count++;
    places.set(k, v);
  }
  const top = [...places.values()].sort((a, b) => b.count - a.count);
  const lead = top[0]!;
  const seen = new Set<string>();
  const examples: Piece['examples'] = [];
  for (const e of after) {
    const key = e.url ?? e.id;
    if (seen.has(key)) continue;
    seen.add(key);
    examples.push({ label: e.title, url: e.url, time: e.time });
    if (examples.length >= 3) break;
  }
  return {
    role: 'support',
    kind: 'published',
    label: `${n(after.length)} news-coded conflict events within ${withinKm} km in ${rel}`,
    detail: `Reported, not verified: GDELT codes events from news by machine, and one story told many times counts many times. Placed most at ${top
      .slice(0, 3)
      .map((x) => `${x.name ?? `${x.place.lat.toFixed(2)}, ${x.place.lon.toFixed(2)}`} (${n(x.count)})`)
      .join(', ')}.`,
    subjectId: null,
    url: null,
    sourceId: 'gdelt-events',
    time: after[0]!.time,
    distanceKm: round(km(p, lead.place)),
    offsetSeconds: Math.round((Date.parse(after[0]!.time) - Date.parse(t)) / 1000),
    timing: `In ${rel}; the first ${when(after[0]!.time)}`,
    baseRate,
    location: lead.place,
    examples,
  };
}

/* ------------------------------------------------------------------ */
/* Explosion                                                           */
/* ------------------------------------------------------------------ */

function explosion(a: SeismicItem, data: FusionData): Outcome {
  const span = data.explosionSpan;
  const T = Date.parse(a.time);
  if (!span || Date.parse(span.from) > T - RT.minDays * DAY) {
    return { supports: [], reasons: [], stop: why(`Whether explosions recur here is unknown: fewer than ${RT.minDays} days of the explosion catalogue before it are held.`) };
  }
  const start = Math.max(T - RT.days * DAY, Date.parse(span.from));
  const covered = Math.floor((T - start) / DAY);
  const days = new Set(
    data.items
      .filter((x): x is SeismicItem => x.type === 'seismic' && x.sourceId === a.sourceId && x.id !== a.id && notEarthquake(x.eventType) && !!x.place)
      .filter((x) => Date.parse(x.time) >= start && Date.parse(x.time) < T && km(a.place!, x.place!) <= RT.withinKm)
      .map((x) => utcDay(x.time)),
  );
  const baseRate = `Explosion-typed events within ${RT.withinKm} km on ${plural(days.size, 'day')} of the ${covered} days before.`;
  if (days.size / covered > RT.maxShare) {
    return {
      supports: [],
      reasons: [],
      stop: why(
        `Routine: explosion-typed events within ${RT.withinKm} km on ${days.size} of the ${covered} days before, as blasting at a mine or quarry recurs.`,
        `Routine: explosion-typed events recur within ${RT.withinKm} km, as blasting at a mine or quarry does.`,
      ),
      anchorBaseRate: baseRate,
    };
  }
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const surge = newsSurge(data, a.place!, a.time);
  if (surge.piece) supports.push(surge.piece);
  if (surge.reason) reasons.push(surge.reason);
  const hot = hotspotsNear(data, a.place!, a.time);
  if (hot.piece) supports.push(hot.piece);
  if (hot.reason) reasons.push(hot.reason);
  return { supports, reasons, anchorBaseRate: baseRate };
}

/** How often hotspots came near some places on the days held before a day: a flare or a plant shows hot on many. */
/** "2 of the 60 days before", or "2 of the 45 days held of the 60 before" when some are missing. */
const ofDaysBefore = (hit: number, held: number) => (held === FR.days ? `${hit} of the ${FR.days} days before` : `${hit} of the ${held} days held of the ${FR.days} before`);

function hotspotRarity(h: HotspotHistory, places: Place[], day: string): { held: number; hit: number; routine: boolean; known: boolean; text: string } {
  const r = h.daysNear(places, FR.withinKm, addDay(day, -FR.days), day);
  const held = r.held.length;
  const hit = r.hit.length;
  return {
    held,
    hit,
    known: held >= FR.minDays,
    routine: held >= FR.minDays && hit / held > FR.maxShare,
    text: `Hotspots within ${FR.withinKm} km on ${ofDaysBefore(hit, held)}.`,
  };
}

/** Thermal hotspots near an explosion: imagery, when the place does not show hot most days. */
function hotspotsNear(data: FusionData, p: Place, t: string, w: { withinKm: number; fromHours: number; toHours: number } = HS): { piece: Piece | null; reason: Reason | null } {
  const h = data.hotspots;
  if (!h) return { piece: null, reason: why('No thermal hotspot data is held.') };
  const T = Date.parse(t);
  const from = iso(T + w.fromHours * HOUR);
  const to = iso(T + w.toHours * HOUR);
  const wanted: string[] = [];
  for (let d = dayOf(from); d <= dayOf(to); d = addDay(d, 1)) wanted.push(d);
  const held = wanted.filter((d) => h.has(d));
  if (!held.length) return { piece: null, reason: why(`No thermal hotspot data is held for ${list(wanted.map((d) => date(`${d}T00:00:00Z`)))}.`, 'No thermal hotspot data is held for the days round it.') };
  const near = h.near(p, w.withinKm, from, to);
  const window = `from ${-w.fromHours} hours before to ${w.toHours} hours after`;
  if (!near.length) {
    const part = held.length < wanted.length ? ` (of those days, only ${list(held.map((d) => date(`${d}T00:00:00Z`)))} ${held.length === 1 ? 'is' : 'are'} held)` : '';
    return { piece: null, reason: why(`No thermal hotspot within ${w.withinKm} km ${window}${part}.`, 'No thermal hotspot near it in time.') };
  }
  const r = hotspotRarity(h, near.map((x) => cellPlace(x.cell)), dayOf(from));
  if (!r.known) {
    return {
      piece: null,
      reason: why(
        `Hotspots came within ${w.withinKm} km, but whether they recur there is unknown: ${r.held} of the ${FR.days} days before are held, and ${FR.minDays} are needed.`,
        `Whether hotspots recur near it is unknown: fewer than ${FR.minDays} of the ${FR.days} days before are held.`,
      ),
    };
  }
  if (r.routine) {
    return {
      piece: null,
      reason: why(
        `Hotspots within ${w.withinKm} km are routine: hotspots came within ${FR.withinKm} km of them on ${ofDaysBefore(r.hit, r.held)}, as a gas flare or a plant does.`,
        'Hotspots near it are routine, as a gas flare or a plant is.',
      ),
    };
  }
  const detections = near.reduce((x, c) => x + c.cell[2], 0);
  const nearest = near.reduce((x, c) => (c.distanceKm < x.distanceKm ? c : x));
  const days = [...new Set(near.map((x) => x.day))];
  return {
    piece: {
      role: 'support',
      kind: 'imagery',
      label: `${plural(detections, 'thermal hotspot')} within ${w.withinKm} km, ${window}`,
      detail: `In ${plural(near.length, 'place')} of 0.01°, on ${list(days.map((d) => date(`${d}T00:00:00Z`)))}; the nearest ${n(round(nearest.distanceKm * 10) / 10)} km away. A hotspot is a pixel hotter than its surroundings: a fire, a flare or another heat source.`,
      subjectId: null,
      url: null,
      sourceId: h.sourceId,
      time: near[0]!.time,
      distanceKm: round(nearest.distanceKm),
      offsetSeconds: Math.round((Date.parse(near[0]!.time) - T) / 1000),
      timing: `First seen ${when(near[0]!.time)}: the satellites pass about every 12 hours, so the heat may have begun before`,
      baseRate: r.text,
      location: cellPlace(nearest.cell),
      examples: [],
    },
    reason: null,
  };
}

/* ------------------------------------------------------------------ */
/* New fire                                                            */
/* ------------------------------------------------------------------ */

/** Points in buckets of one degree, to count those near many places quickly. */
class PointIndex {
  private readonly buckets = new Map<number, { t: number; lat: number; lon: number }[]>();
  constructor(points: { time: string; lat: number; lon: number }[]) {
    for (const q of points) {
      const k = PointIndex.key(Math.floor(q.lat), Math.floor(q.lon));
      let b = this.buckets.get(k);
      if (!b) this.buckets.set(k, (b = []));
      b.push({ t: Date.parse(q.time), lat: q.lat, lon: q.lon });
    }
  }
  private static key(lat: number, lon: number) {
    return (lat + 90) * 400 + ((lon + 540) % 360);
  }
  /** How many lie within a distance in [from, to), counting no further than `enough`. */
  count(p: Place, withinKm: number, from: number, to: number, enough: number): number {
    const dLat = Math.ceil(withinKm / 111);
    const dLon = Math.min(180, Math.ceil(withinKm / (111 * Math.max(0.05, Math.cos(((Math.min(89, Math.abs(p.lat) + dLat)) * Math.PI) / 180)))));
    const la = Math.floor(p.lat);
    const lo = Math.floor(p.lon);
    let c = 0;
    for (let i = la - dLat; i <= la + dLat; i++) {
      for (let j = lo - dLon; j <= lo + dLon; j++) {
        for (const q of this.buckets.get(PointIndex.key(i, j)) ?? []) {
          if (q.t < from || q.t >= to || km(p, q) > withinKm) continue;
          if (++c >= enough) return c;
        }
      }
    }
    return c;
  }
}

/** What the fire rule compares every cluster with, read once for all of them. */
interface FireIndex {
  news: PointIndex | null;
  conflict: ConflictItem[];
  seismic: SeismicItem[];
}
const fireIndexes = new WeakMap<FusionData, FireIndex>();

function fireIndex(data: FusionData): FireIndex {
  const had = fireIndexes.get(data);
  if (had) return had;
  const times = data.items.filter((x) => x.type === 'hotspot').map((x) => Date.parse(x.time));
  let news: PointIndex | null = null;
  if (times.length && data.newsSpan && data.newsPoints) {
    const from = Math.min(...times) - F.newsLeadHours * HOUR;
    const to = Math.max(...times) - F.newsLeadHours * HOUR + N.hours * HOUR;
    news = new PointIndex(data.newsPoints(iso(from), iso(to)));
  }
  const ix: FireIndex = {
    news,
    conflict: data.items.filter((x): x is ConflictItem => x.type === 'conflict-event' && !!x.place),
    seismic: data.items.filter((x): x is SeismicItem => x.type === 'seismic' && x.sourceId === 'emsc' && !!x.place),
  };
  fireIndexes.set(data, ix);
  return ix;
}

const nearestKm = (places: Place[], q: Place) => places.reduce((m, p) => Math.min(m, km(p, q)), Infinity);
const dayText = (d: string) => date(`${d}T00:00:00Z`);

function fire(a: HotspotItem, data: FusionData): Outcome {
  const h = data.hotspots!;
  const c = a.cluster;
  const D = c.day;
  const T = Date.parse(a.time);
  const before = h.heldBetween(addDay(D, -FR.days), D).length;
  if (before < FR.minDays) {
    return {
      supports: [],
      reasons: [],
      stop: why(`Whether hotspots recur here is unknown: ${before} of the ${FR.days} days before are held, and ${FR.minDays} are needed.`, `Whether hotspots recur here is unknown: fewer than ${FR.minDays} of the ${FR.days} days before are held.`),
    };
  }
  const prev = addDay(D, -1);
  if (!h.has(prev)) return { supports: [], reasons: [], stop: why(`Whether it continues a fire is unknown: hotspots for ${dayText(prev)}, the day before, are not held.`, 'Whether it continues a fire is unknown: the day before is not held.') };
  const places = c.cells.map(cellPlace);
  if (h.daysNear(places, F.continuesKm, prev, D).hit.length) {
    return {
      supports: [],
      reasons: [],
      stop: why(`Continues hotspots seen within ${F.continuesKm} km on ${dayText(prev)}: a fire already burning, or heat that recurs.`, `Continues hotspots seen within ${F.continuesKm} km the day before.`),
    };
  }

  // Before the base rate, which reads every day held: is anything of another kind near it at all?
  const ix = fireIndex(data);
  const newsFrom = T - F.newsLeadHours * HOUR;
  const newsCount = ix.news ? ix.news.count(a.place!, N.withinKm, newsFrom, newsFrom + N.hours * HOUR, N.min) : N.min;
  const confFrom = dayOf(T - F.newsLeadHours * HOUR);
  const confTo = addDay(D, 1);
  const conflict = ix.conflict
    .filter((x) => x.dayEnd >= confFrom && x.dayStart <= confTo)
    .map((x) => ({ x, d: km(a.place!, x.place!) <= FC.withinKm + c.spanKm ? nearestKm(places, x.place!) : Infinity }))
    .filter((v) => v.d <= FC.withinKm);
  const seisFrom = T - FS.beforeHours * HOUR;
  const seisTo = T + FS.afterHours * HOUR;
  const seismic = ix.seismic
    .filter((x) => Date.parse(x.time) >= seisFrom && Date.parse(x.time) <= seisTo)
    .map((x) => ({ x, d: km(a.place!, x.place!) <= FS.withinKm + c.spanKm ? nearestKm(places, x.place!) : Infinity }))
    .filter((v) => v.d <= FS.withinKm);
  if (newsCount < N.min && !conflict.length && !seismic.length) {
    const looked = [
      data.newsSpan ? `fewer than ${N.min} news-coded conflict events within ${N.withinKm} km` : 'no news-coded events are held',
      data.conflictSpan ? `no event UCDP places within ${FC.withinKm} km` : 'no UCDP events are held',
      data.seismicSpan ? `no seismic event within ${FS.withinKm} km` : 'no seismic catalogue from EMSC is held',
    ];
    return { supports: [], reasons: [why(`Nothing of another kind near it in time: ${list(looked)}.`, 'Nothing of another kind near it in time.')] };
  }

  const rarity = hotspotRarity(h, places, D);
  if (rarity.routine) {
    return {
      supports: [],
      reasons: [],
      stop: why(
        `Routine: hotspots within ${FR.withinKm} km on ${ofDaysBefore(rarity.hit, rarity.held)}, as a gas flare or a plant shows.`,
        `Routine: hotspots recur within ${FR.withinKm} km, as at a gas flare or a plant.`,
      ),
      anchorBaseRate: rarity.text,
    };
  }

  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const surge = newsSurge(data, a.place!, a.time, { leadHours: F.newsLeadHours, rel: (s) => `the ${s} from ${F.newsLeadHours} hours before the first hotspot` });
  if (surge.piece) supports.push(surge.piece);
  if (surge.reason) reasons.push(surge.reason);

  const cs = data.conflictSpan;
  if (conflict.length) {
    for (const { x, d } of conflict.sort((p, q) => p.d - q.d).slice(0, 5)) {
      const start = Date.parse(`${addDay(D, -FC.days)}T00:00:00Z`);
      const prior = new Set(ix.conflict.filter((y) => y.id !== x.id && Date.parse(y.time) >= start && y.dayStart < confFrom && km(a.place!, y.place!) <= FC.withinKm).map((y) => y.dayStart)).size;
      const heldFrom = cs ? Math.max(start, Date.parse(cs.from)) : start;
      const covered = Math.max(0, Math.round((Date.parse(`${confFrom}T00:00:00Z`) - heldFrom) / DAY));
      supports.push({
        role: 'support',
        kind: x.kind,
        label: x.label,
        detail: 'Researched by UCDP from news and other reports, placed at an exact place and dated to the day. Fighting near a fire is consistent with it, not proof of what set it.',
        subjectId: x.subjectId,
        url: x.url,
        sourceId: x.sourceId,
        time: x.time,
        distanceKm: round(d),
        offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
        timing: `Dated ${x.dayStart === x.dayEnd ? dayText(x.dayStart) : `${dayText(x.dayStart)} to ${dayText(x.dayEnd)}`}: UCDP dates events to the day, not the hour`,
        baseRate: `Shown, not used to judge: UCDP placed events within ${FC.withinKm} km on ${plural(prior, 'day')} of the ${covered} days held before.`,
        location: x.place,
        examples: [],
      });
    }
  } else if (!cs) reasons.push(why('No researched conflict from UCDP is held.'));
  else if (cs.to.slice(0, 10) < confTo) reasons.push(why(`UCDP’s events are held only to ${dayText(cs.to.slice(0, 10))}, before the days round it: UCDP publishes a month or more after.`, 'UCDP’s events are not yet held for the days round it.'));
  else reasons.push(why(`No event UCDP places exactly within ${FC.withinKm} km on the days round it.`, 'No researched conflict near it.'));

  const ss = data.seismicSpan;
  if (!ss) reasons.push(why('No seismic catalogue from EMSC is held.'));
  else if (seismic.length) {
    if (Date.parse(ss.from) > seisFrom - FS.minDays * DAY) {
      reasons.push(why(`A seismic event came within ${FS.withinKm} km, but whether such events are routine there is unknown: EMSC’s catalogue is held only from ${when(ss.from)}.`, 'Whether seismic events are routine near it is unknown: too little of EMSC’s catalogue is held.'));
    } else {
      const start = Math.max(seisFrom - FS.days * DAY, Date.parse(ss.from));
      const covered = Math.floor((seisFrom - start) / DAY);
      const near = (x: SeismicItem) => km(a.place!, x.place!) <= FS.withinKm + c.spanKm && nearestKm(places, x.place!) <= FS.withinKm;
      const days = new Set(ix.seismic.filter((x) => Date.parse(x.time) >= start && Date.parse(x.time) < seisFrom && near(x)).map((x) => utcDay(x.time))).size;
      const baseRate = `EMSC’s events within ${FS.withinKm} km on ${plural(days, 'day')} of the ${covered} days before.`;
      if (days / covered > FS.maxShare) {
        reasons.push(why(`Seismic events within ${FS.withinKm} km are routine: EMSC recorded them on ${days} of the ${covered} days before.`, 'Seismic events near it are routine.'));
      } else {
        for (const { x, d } of seismic.sort((p, q) => p.x.time.localeCompare(q.x.time)).slice(0, 5)) {
          supports.push({
            role: 'support',
            kind: x.kind,
            label: x.label,
            detail: `EMSC types it: ${x.typeText ?? x.eventType}${x.typeText ? ` (ISF code “${x.eventType}”)` : ''}. A seismic reading says something shook the ground, not what.`,
            subjectId: x.subjectId,
            url: x.url,
            sourceId: x.sourceId,
            time: x.time,
            distanceKm: round(d),
            offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
            timing: null,
            baseRate,
            location: x.place,
            examples: [],
          });
        }
      }
    }
  } else if (ss.to < iso(seisTo) && ss.to < iso(T)) reasons.push(why(`EMSC’s catalogue is held only to ${when(ss.to)}, before the first hotspot.`, 'EMSC’s catalogue is not held for the hours round it.'));
  else reasons.push(why(`No seismic event within ${FS.withinKm} km from ${FS.beforeHours} hours before the first hotspot to ${FS.afterHours} hours after.`, 'No seismic event near it.'));

  const frp = c.frpMw;
  return {
    supports,
    reasons,
    anchorBaseRate: `${rarity.text} None within ${F.continuesKm} km the day before.`,
    anchorTiming: `First seen ${when(c.first)}${when(c.last) !== when(c.first) ? `, last ${when(c.last)}` : ''}. The satellites pass about every 12 hours: it may have begun up to 12 hours before it was first seen`,
    anchorDetail: `Fire radiative power summed over the detections: ${frp < 1 ? 'under 1' : n(round(frp))} MW. ${c.cells.length > 1 ? `Its places reach ${n(Math.max(1, round(c.spanKm)))} km from the centre. ` : ''}A hotspot is a pixel hotter than its surroundings: a fire, a flare or another heat source.`,
  };
}

/* ------------------------------------------------------------------ */
/* Strong earthquake                                                   */
/* ------------------------------------------------------------------ */

function quake(a: SeismicItem, data: FusionData): Outcome {
  const T = Date.parse(a.time);
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  for (const x of data.items) {
    if (x.type !== 'disaster-alert' || x.hazard !== 'EQ' || !x.place) continue;
    if (Math.abs(Date.parse(x.time) - T) > QUAKE_RULE.alert.hours * HOUR) continue;
    const d = km(a.place!, x.place);
    if (d > QUAKE_RULE.alert.withinKm) continue;
    supports.push(alertPiece(x, a, d));
  }
  if (supports.length) reasons.push(why('Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.'));
  quakeOutages(a, data, supports, reasons);
  quakePosts(a, data, supports, reasons);
  return { supports, reasons };
}

function quakeOutages(a: SeismicItem, data: FusionData, supports: Piece[], reasons: Reason[]): void {
  const T = Date.parse(a.time);
  if (!data.outageSpan) {
    reasons.push(why('No internet outage data is held.'));
    return;
  }
  const near = data.countriesNear(a.place!, O.withinKm);
  if (!near.length) {
    reasons.push(why(`No country has land within ${O.withinKm} km, so there is no outage to look for.`));
    return;
  }
  const span = data.outageSpan;
  const outages = data.items.filter((x): x is OutageItem => x.type === 'outage');
  const after = outages.filter((x) => near.includes(x.country) && Date.parse(x.time) >= T && Date.parse(x.time) < T + O.hours * HOUR);
  if (!after.length) reasons.push(why(`No internet outage began in ${list(near.map((c) => data.countryName(c) ?? c))} in the ${O.hours} hours after.`, `No internet outage began nearby in the ${O.hours} hours after.`));
  const judged = new Map<string, { counted: boolean; baseRate: string; reason: Reason | null }>();
  for (const x of after) {
    if (!judged.has(x.country)) {
      const start = Math.max(T - O.days * DAY, Date.parse(span.from));
      const covered = Math.floor((T - start) / DAY);
      const name = data.countryName(x.country) ?? x.country;
      if (covered < O.minDays) {
        judged.set(x.country, { counted: false, baseRate: '', reason: why(`Whether outages are routine in ${name} is unknown: fewer than ${O.minDays} days of outage data before it are held.`, 'Whether outages are routine there is unknown: too little outage data before it is held.') });
      } else {
        const days = new Set(outages.filter((o) => o.country === x.country && Date.parse(o.time) >= start && Date.parse(o.time) < T).map((o) => utcDay(o.time)));
        const baseRate = `Outages in ${name} began on ${plural(days.size, 'day')} of the ${covered} days before.`;
        const routine = days.size / covered > O.maxShare;
        judged.set(x.country, { counted: !routine, baseRate, reason: routine ? why(`Outages are routine in ${name}: they began on ${days.size} of the ${covered} days before.`, 'Outages are routine in the countries near it.') : null });
      }
    }
    const j = judged.get(x.country)!;
    if (!j.counted) continue;
    supports.push({
      role: 'support',
      kind: x.kind,
      label: x.label,
      detail: null,
      subjectId: x.subjectId,
      url: x.url,
      sourceId: x.sourceId,
      time: x.time,
      distanceKm: null,
      offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
      timing: `Began ${when(x.time)}, in ${data.countryName(x.country) ?? x.country}: a country-wide signal, not a place`,
      baseRate: j.baseRate,
      location: null,
      examples: [],
    });
  }
  for (const j of judged.values()) if (j.reason) reasons.push(j.reason);
}

/** "12:55" */
const hm = (iso: string) => iso.slice(11, 16);
const SLOT = 5 * 60_000;
const postSlotEnd = (iso: string) => new Date(Date.parse(iso) + SLOT).toISOString();
/** About how many accounts the usual share gives: "about 3", "under 1". */
const usualText = (v: number) => (v < 1 ? 'under 1' : `about ${n(Math.round(v))}`);

/** Posts round a strong earthquake, in the languages of the countries near it. */
function quakePosts(a: SeismicItem, data: FusionData, supports: Piece[], reasons: Reason[]): void {
  const h = data.posts;
  if (!h?.days.length) {
    reasons.push(why('No Bluesky post counts are held.'));
    return;
  }
  if (!h.readRound(a.time)) {
    reasons.push(why('Bluesky’s posts were not read round it: they are read only round strong earthquakes of the last 36 hours.', 'Bluesky’s posts were not read round it.'));
    return;
  }
  const within = POSTS.feltKm(a.magnitude);
  const near = data.countriesNear(a.place!, within);
  const langs = languagesNear(near);
  if (!langs.length) {
    reasons.push(why(`No country has land within ${within} km, so there is no language to look in.`, 'No land near enough to look for posts.'));
    return;
  }
  const js = langs.map((l) => h.judge(a.time, l));
  const rises = js.filter((j) => j.verdict === 'rise');
  for (const j of rises) supports.push(postPiece(a, j));
  if (rises.length) return;
  reasons.push(postReason(js, near.map((c) => data.countryName(c) ?? c)));
}

function postPiece(a: SeismicItem, j: LanguageJudgement): Piece {
  const name = languageName(j.lang);
  const p = j.peak!;
  const f = j.first!;
  const u = j.usual!;
  const word = earthquakeWord(j.lang);
  const from = j.before?.start ?? f.start;
  const q = `${word} lang:${j.lang} since:${from.slice(0, 19)}Z until:${postSlotEnd(p.start).slice(0, 19)}Z`;
  const T = Date.parse(a.time);
  return {
    role: 'support',
    kind: 'social',
    label: `Posts in ${name} on Bluesky using a word for an earthquake: ${n(p.accounts)} accounts in the five minutes to ${hm(postSlotEnd(p.start))} UTC, where ${usualText(p.expected)} would be usual`,
    detail: `Counts only: no post or account is kept. The language is the one each post’s app declared, not where it was sent from. ${name} is spoken in a country within ${POSTS.feltKm(a.magnitude)} km.`,
    subjectId: null,
    url: `https://bsky.app/search?q=${encodeURIComponent(q)}`,
    sourceId: 'bluesky',
    time: postSlotEnd(f.start),
    distanceKm: null,
    offsetSeconds: Math.round((Date.parse(postSlotEnd(f.start)) - T) / 1000),
    timing: Date.parse(f.start) <= T ? `Risen by ${hm(postSlotEnd(f.start))} UTC, in the five minutes it struck in (${a.time.slice(11, 19)} UTC)` : `Risen in the five minutes to ${hm(postSlotEnd(f.start))} UTC`,
    baseRate: `In the ${POSTS.usualSlots / 12} hours before: ${n(u.accounts)} accounts in ${plural(u.slots - POSTS.setAside, 'five-minute slot')} (the ${POSTS.setAside} busiest set aside), of ${n(u.posts)} posts in ${name}.`,
    location: null,
    examples: [],
  };
}

function postReason(js: LanguageJudgement[], countries: string[]): Reason {
  const names = (v: LanguageJudgement['verdict']) => js.filter((j) => j.verdict === v).map((j) => languageName(j.lang));
  const already = js.find((j) => j.verdict === 'already');
  if (already) {
    const b = already.before!;
    return why(`Posts in ${languageName(already.lang)} using a word for an earthquake had already risen in the five minutes before it struck (${n(b.accounts)} accounts, to ${hm(postSlotEnd(b.start))} UTC): they were about something earlier.`, 'Posts about an earthquake had already risen before it struck.');
  }
  const none = js.filter((j) => j.verdict === 'none');
  if (none.length) {
    const j = none[0]!;
    const p = j.peak!;
    const others = none.length > 1 ? ` (likewise in ${list(none.slice(1).map((x) => languageName(x.lang)))})` : '';
    return why(`Posts in ${languageName(j.lang)} using a word for an earthquake did not rise: at most ${plural(p.accounts, 'account')} in a five-minute slot to ${hm(postSlotEnd(p.start))} UTC, where ${usualText(p.expected)} would be usual${others}.`, 'No rise in posts about an earthquake in the languages spoken near it.');
  }
  const few = names('too-few');
  if (few.length) return why(`Too few posts are written in ${list(few)} on Bluesky (fewer than ${n(POSTS.minPosts)} in the ${POSTS.usualSlots / 12} hours before) for silence to say anything; ${list(countries)} ${countries.length > 1 ? 'are' : 'is'} near it.`, 'Too few posts on Bluesky in the languages spoken near it.');
  return why('Bluesky’s posts round it are read only in part: judged again as more are read.', 'Bluesky’s posts round it are read only in part.');
}

function alertPiece(x: AlertItem, a: SeismicItem, d: number): Piece {
  return {
    role: 'support',
    kind: x.kind,
    label: x.label,
    detail: x.alertLevel ? `GDACS ${x.alertLevel} alert.` : null,
    subjectId: x.subjectId,
    url: x.url,
    sourceId: x.sourceId,
    time: x.time,
    distanceKm: round(d),
    offsetSeconds: Math.round((Date.parse(x.time) - Date.parse(a.time)) / 1000),
    timing: null,
    baseRate: null,
    location: x.place,
    examples: [],
    derived: 'GDACS computes its earthquake alert from the seismic reading and the population near it, so it adds no independent kind.',
  };
}

/* ------------------------------------------------------------------ */
/* New radar interference                                              */
/* ------------------------------------------------------------------ */

/** What the radar rule compares every group with, read once for all of them. */
interface RadarIndex {
  news: PointIndex | null;
  conflict: ConflictItem[];
}
const radarIndexes = new WeakMap<FusionData, RadarIndex>();

function radarIndex(data: FusionData): RadarIndex {
  const had = radarIndexes.get(data);
  if (had) return had;
  const times = data.items.filter((x) => x.type === 'radar').map((x) => Date.parse(x.time));
  let news: PointIndex | null = null;
  if (times.length && data.newsSpan && data.newsPoints) {
    const from = Math.min(...times) - R.newsLeadHours * HOUR;
    const to = Math.max(...times) - R.newsLeadHours * HOUR + N.hours * HOUR;
    news = new PointIndex(data.newsPoints(iso(from), iso(to)));
  }
  const ix: RadarIndex = { news, conflict: data.items.filter((x): x is ConflictItem => x.type === 'conflict-event' && !!x.place) };
  radarIndexes.set(data, ix);
  return ix;
}

const latLon1 = (p: Place) => `${Math.abs(p.lat).toFixed(1)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(1)}° ${p.lon < 0 ? 'W' : 'E'}`;

function radar(a: RadarItem, data: FusionData): Outcome {
  const g = a.group;
  const T = Date.parse(a.time);
  const D = dayOf(T);
  const ix = radarIndex(data);
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const rel = (s: string) => `the ${s} from ${R.newsLeadHours} hours before the pass`;

  // News: a surge, judged against the days before. Most groups have no news near them at all: those are told quickly.
  const span = data.newsSpan;
  const from = T - R.newsLeadHours * HOUR;
  const judgeable = span && Date.parse(span.from) <= from - N.daysBefore * DAY + 20 * 60_000;
  const window = span ? surgeEnd(span, from) : null;
  // Counting stops at the least a surge needs, so a count below it is exact.
  const count = judgeable && ix.news && window && window.end > from ? ix.news.count(a.place!, R.newsKm, from, window.end, N.min) : N.min;
  if (count < N.min) {
    const within = `within ${R.newsKm} km in ${rel(window!.span24)}`;
    const text = count ? `No news surge: ${plural(count, 'news-coded conflict event')} ${within}, fewer than the ${N.min} a surge needs.` : `No news surge: no news-coded conflict event ${within}.`;
    reasons.push(why(text, 'No news surge: news-coded conflict near it stayed at its usual level.'));
  } else {
    const surge = newsSurge(data, a.place!, a.time, { leadHours: R.newsLeadHours, withinKm: R.newsKm, rel });
    if (surge.piece) supports.push(surge.piece);
    if (surge.reason) reasons.push(surge.reason);
  }

  // Researched conflict, unless fighting near it is routine.
  const cs = data.conflictSpan;
  const near = ix.conflict
    .filter((x) => x.dayEnd >= addDay(D, -1) && x.dayStart <= D)
    .map((x) => ({ x, d: km(a.place!, x.place!) }))
    .filter((v) => v.d <= RC.withinKm);
  if (!cs) reasons.push(why('No researched conflict from UCDP is held.'));
  else if (cs.to.slice(0, 10) < D) reasons.push(why(`UCDP’s events are held only to ${dayText(cs.to.slice(0, 10))}, before the day of the pass: UCDP publishes a month or more after.`, 'UCDP’s events are not yet held for the days round it.'));
  else if (!near.length) reasons.push(why(`No event UCDP places within ${RC.withinKm} km on the day of the pass or the day before.`, 'No researched conflict near it.'));
  else {
    const end = addDay(D, -1);
    const start = addDay(end, -RC.days);
    const heldFrom = cs.from.slice(0, 10) > start ? cs.from.slice(0, 10) : start;
    const covered = Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${heldFrom}T00:00:00Z`)) / DAY));
    if (covered < RC.minDays) {
      reasons.push(why(`UCDP placed an event within ${RC.withinKm} km, but whether fighting is routine there is unknown: UCDP’s events are held only from ${dayText(cs.from.slice(0, 10))}.`, 'Whether fighting is routine near it is unknown: too little of UCDP’s events is held before it.'));
    } else {
      const days = new Set(ix.conflict.filter((y) => y.dayStart >= heldFrom && y.dayStart < end && km(a.place!, y.place!) <= RC.withinKm).map((y) => y.dayStart)).size;
      const baseRate = `UCDP placed events within ${RC.withinKm} km on ${plural(days, 'day')} of the ${covered} days before.`;
      if (days / covered > RC.maxShare) {
        reasons.push(why(`Fighting within ${RC.withinKm} km is routine: UCDP placed events there on ${days} of the ${covered} days before.`, 'Fighting near it is routine.'));
      } else {
        for (const { x, d } of near.sort((p, q) => p.d - q.d).slice(0, 5)) {
          supports.push({
            role: 'support',
            kind: x.kind,
            label: x.label,
            detail: 'Researched by UCDP from news and other reports, placed at an exact place and dated to the day. Fighting near new interference is consistent with a radar switched on, not proof of one.',
            subjectId: x.subjectId,
            url: x.url,
            sourceId: x.sourceId,
            time: x.time,
            distanceKm: round(d),
            offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
            timing: `Dated ${x.dayStart === x.dayEnd ? dayText(x.dayStart) : `${dayText(x.dayStart)} to ${dayText(x.dayEnd)}`}: UCDP dates events to the day, not the hour`,
            baseRate,
            location: x.place,
            examples: [],
          });
        }
      }
    }
  }

  const later = g.later.measured
    ? `Heard again on ${g.later.heard} of the ${plural(g.later.measured, 'later pass', 'later passes')} held that measured these cells.`
    : 'No later pass held has measured these cells yet.';
  return {
    supports,
    reasons,
    anchorBaseRate: `Each of its cells was measured on at least ${g.quiet} passes held in the ${R.quiet.days} days before, and none heard anything there. ${later}`,
    anchorTiming: `Heard ${when(g.first)}${when(g.last) !== when(g.first) ? ` to ${when(g.last)}` : ''}, by ${missionOf(g.pass)}. A pass listens over a place for well under a minute, every few days: it may have begun any time after the last quiet pass, ${when(g.lastQuiet)}`,
    anchorDetail: `${plural(g.strips.length, 'flagged noise measurement')} on pass ${g.pass.replace(':', ' datatake ')}, placed on H3 cells of resolution 4 (${list([...g.names.slice(0, 3), ...(g.names.length > 3 ? [`${n(g.names.length - 3)} more`] : [])])})${g.cells.length > 1 ? `, reaching ${n(Math.max(1, round(g.spanKm)))} km from their centre` : ''}. ESA’s processor flags that something on the ground transmitted near 5.405 GHz while the satellite measured its receiver’s noise: it says that something transmitted, never what.`,
  };
}

/* ------------------------------------------------------------------ */
/* Military aircraft gathering                                         */
/* ------------------------------------------------------------------ */

const BLOCK_HOURS = ['00:00', '06:00', '12:00', '18:00', '24:00'];

/** "F16 (4), KC135 and 2 more types": the database's ICAO type designators, most heard first. */
function typesText(types: (string | null)[]): string {
  const by = new Map<string, number>();
  let none = 0;
  for (const t of types) {
    if (!t) none++;
    else by.set(t, (by.get(t) ?? 0) + 1);
  }
  const top = [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = top.slice(0, 4).map(([t, k]) => (k > 1 ? `${t} (${k})` : t));
  if (top.length > 4) shown.push(`${plural(top.length - 4, 'more type')}`);
  if (none) shown.push(`${n(none)} with no type in the database`);
  return list(shown);
}

function gathering(a: MilitaryItem, data: FusionData): Outcome {
  const g = a.group;
  const T = Date.parse(a.time);
  const D = g.day;
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const rel = (s: string) => `the ${s} from ${G.newsLeadHours} hours before the first aircraft`;

  // News: a surge, judged against the days before.
  const surge = newsSurge(data, a.place!, a.time, { leadHours: G.newsLeadHours, withinKm: G.newsKm, rel });
  if (surge.piece) supports.push(surge.piece);
  if (surge.reason) reasons.push(surge.reason);

  // Researched conflict, unless fighting near it is routine.
  const cs = data.conflictSpan;
  const conflict = data.items.filter((x): x is ConflictItem => x.type === 'conflict-event' && !!x.place);
  const near = conflict
    .filter((x) => x.dayEnd >= addDay(D, -1) && x.dayStart <= D)
    .map((x) => ({ x, d: km(a.place!, x.place!) }))
    .filter((v) => v.d <= GC.withinKm);
  if (!cs) reasons.push(why('No researched conflict from UCDP is held.'));
  else if (cs.to.slice(0, 10) < D) reasons.push(why(`UCDP’s events are held only to ${dayText(cs.to.slice(0, 10))}, before the day of the gathering: UCDP publishes a month or more after.`, 'UCDP’s events are not yet held for the days round it.'));
  else if (!near.length) reasons.push(why(`No event UCDP places within ${GC.withinKm} km on the day of the gathering or the day before.`, 'No researched conflict near it.'));
  else {
    const end = addDay(D, -1);
    const start = addDay(end, -GC.days);
    const heldFrom = cs.from.slice(0, 10) > start ? cs.from.slice(0, 10) : start;
    const covered = Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${heldFrom}T00:00:00Z`)) / DAY));
    if (covered < GC.minDays) {
      reasons.push(why(`UCDP placed an event within ${GC.withinKm} km, but whether fighting is routine there is unknown: UCDP’s events are held only from ${dayText(cs.from.slice(0, 10))}.`, 'Whether fighting is routine near it is unknown: too little of UCDP’s events is held before it.'));
    } else {
      const days = new Set(conflict.filter((y) => y.dayStart >= heldFrom && y.dayStart < end && km(a.place!, y.place!) <= GC.withinKm).map((y) => y.dayStart)).size;
      if (days / covered > GC.maxShare) {
        reasons.push(why(`Fighting within ${GC.withinKm} km is routine: UCDP placed events there on ${days} of the ${covered} days before.`, 'Fighting near it is routine.'));
      } else {
        for (const { x, d } of near.sort((p, q) => p.d - q.d).slice(0, 5)) {
          supports.push({
            role: 'support',
            kind: x.kind,
            label: x.label,
            detail: 'Researched by UCDP from news and other reports, placed at an exact place and dated to the day. Fighting near military aircraft gathering is consistent with aircraft sent to it, not proof of it.',
            subjectId: x.subjectId,
            url: x.url,
            sourceId: x.sourceId,
            time: x.time,
            distanceKm: round(d),
            offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
            timing: `Dated ${x.dayStart === x.dayEnd ? dayText(x.dayStart) : `${dayText(x.dayStart)} to ${dayText(x.dayEnd)}`}: UCDP dates events to the day, not the hour`,
            baseRate: `UCDP placed events within ${GC.withinKm} km on ${plural(days, 'day')} of the ${covered} days before.`,
            location: x.place,
            examples: [],
          });
        }
      }
    }
  }

  const states = new Map<string, number>();
  for (const x of g.aircraft) {
    const iso2 = stateOfAddress(x.hex);
    const name = iso2 ? (data.countryName(iso2) ?? iso2) : 'an address in no ICAO block';
    states.set(name, (states.get(name) ?? 0) + 1);
  }
  const byState = [...states].sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0]));
  const mostBefore = Math.max(...g.perCell.map((c) => c.before));
  const hours = `${BLOCK_HOURS[g.block]} to ${BLOCK_HOURS[g.block + 1]} UTC`;
  return {
    supports,
    reasons,
    anchorBaseRate: `In ${hours}, on the ${GG.daysBefore} days before (${dayText(g.daysBefore[0]!)} to ${dayText(g.daysBefore.at(-1)!)}), at most ${plural(mostBefore, 'flagged aircraft', 'flagged aircraft')} ${mostBefore === 1 ? 'was' : 'were'} heard in any one of its cells. Other aircraft heard there stayed near their usual number, so the change is not a change of coverage.`,
    anchorTiming: `Heard from ${when(a.time)} to ${when(a.endTime!)}, in the block ${hours} of ${dayText(D)}. Many military aircraft fly unheard: the count is a floor.`,
    anchorDetail: `${plural(g.count, 'aircraft', 'aircraft')} adsb.lol’s database flags as military, each known by its ICAO address, in ${g.cells.length === 1 ? 'one H3 cell' : `${n(g.cells.length)} touching H3 cells`} of resolution 3 (${list([...g.cells.slice(0, 3), ...(g.cells.length > 3 ? [`${n(g.cells.length - 3)} more`] : [])])}). Types, from the database: ${typesText(g.aircraft.map((x) => x.type))}. Registered, by address block, in ${list(byState.slice(0, 4).map(([s, k]) => `${s} ${k}`))}${byState.length > 4 ? ` and ${plural(byState.length - 4, 'more state')}` : ''}.`,
  };
}

/* ------------------------------------------------------------------ */
/* Ship stopped at sea                                                 */
/* ------------------------------------------------------------------ */

const hmOf = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const hoursText = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
};

function shipStop(a: ShipStopItem, data: FusionData): Outcome {
  const st = a.stop;
  const T = st.from * 1000;
  const end = st.to * 1000;
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const idx = data.sanctions;
  if (!idx?.lists.length) {
    reasons.push(why('No sanctions list is held.'));
  } else {
    const recs = idx.byImo.get(st.imo) ?? [];
    if (!recs.length) reasons.push(why(`No sanctions list held names IMO ${st.imo}: ${list(idx.lists.map((l) => l.name))}${idx.lists.some((l) => l.subset) ? ' (bundled samples, which keep every ship)' : ''}.`, 'On no sanctions list held.'));
    for (const rec of recs) {
      const s = SANCTION_SOURCES.find((x) => x.list === rec.list)!;
      const held = idx.basis(rec.list)?.dataTime ?? null;
      let derived: string | undefined;
      let timing: string;
      let time: string;
      if (rec.designated) {
        time = `${rec.designated.slice(0, 10)}T00:00:00.000Z`;
        timing = `Listed ${dayText(rec.designated.slice(0, 10))}, as the list dates it`;
        if (Date.parse(time) > end) derived = `Listed ${dayText(rec.designated.slice(0, 10))}, after the stop: the list could not have named it then.`;
      } else {
        time = held ?? new Date(end).toISOString();
        const after = held ? (Date.parse(held) - end) / DAY : null;
        timing = held ? `${SANCTION_LIST_NAME[rec.list]} gives no listing date; the list held is from ${dayText(held.slice(0, 10))}` : `${SANCTION_LIST_NAME[rec.list]} gives no listing date`;
        if (after === null) derived = `${SANCTION_LIST_NAME[rec.list]} gives no listing date, and the time of the list held is not known.`;
        else if (after > SS.undatedDays) derived = `${SANCTION_LIST_NAME[rec.list]} gives no listing date, and the list held is from ${plural(Math.round(after), 'day')} after the stop: the ship may have been listed after it.`;
        else timing += after > 0 ? `, ${plural(Math.max(1, Math.round(after)), 'day')} after the stop: listed by then` : ', before the stop ended';
      }
      // The EU's list of banned ships has one legal basis, Article 3s of Regulation 833/2014: the listing's own panel gives it.
      const programmes = rec.programmes.length && rec.list !== 'eu-ships' ? ` (${list(rec.programmes.slice(0, 3))})` : '';
      supports.push({
        role: 'support',
        kind: 'financial',
        label: `${shipName(rec)}, IMO ${st.imo}: a ship on the ${SANCTION_LIST_NAME[rec.list]}${programmes}`,
        detail: `Joined by the IMO number the ship broadcast, which the list states. A ship can broadcast another ship’s number; the list says nothing of where the ship was.${linkedText(idx, rec)}`,
        subjectId: null,
        url: rec.legalAct?.url ?? s.homepage,
        sourceId: s.sourceId,
        time,
        distanceKm: null,
        offsetSeconds: Math.round((Date.parse(time) - T) / 1000),
        timing,
        baseRate: null,
        location: null,
        examples: [],
        ...(derived ? { derived } : {}),
      });
    }
    if (recs.length && supports.every((p) => p.derived)) reasons.unshift(why(`The ${recs.length === 1 ? 'listing' : 'listings'} of IMO ${st.imo} cannot be shown to come before the stop.`, 'Listed, but not shown to be listed before the stop.'));
  }
  const nb = st.nearestBefore;
  const days = st.daysBefore;
  const ship = st.ship;
  const facts = [
    `${SHIP_GROUP_LABEL[st.group]}${ship.lengthM ? `, ${ship.lengthM} m long` : ''}, as broadcast`,
    `MMSI ${ship.mmsi} (its radio identity, a label, not proof of who it is)`,
    ship.destination ? `destination “${ship.destination}”, as the crew set it` : null,
    st.nav !== null ? `status “${NAV_STATUS[st.nav] ?? `code ${st.nav}`}” for most of the stop` : 'no navigational status set',
  ].filter((x): x is string => !!x);
  return {
    supports,
    reasons,
    anchorBaseRate: `On the ${days.length} days before (${dayText(days[0]!)} to ${dayText(days.at(-1)!)}), no other ship stopped for half an hour or more within ${SP.usualKm} km, nor this one on an earlier visit${nb ? `; the nearest stop was ${nb.km.toLocaleString('en-GB')} km away, on ${dayText(nb.day)}` : ', nor within 50 km'}. No ship reported being moored within about 2 km on those days.`,
    anchorTiming: `Under ${SHIP_RULE.stop.maxKnots} knot from ${when(new Date(T).toISOString())} to ${hmOf(st.to)} UTC${dayOf(new Date(end).toISOString()) !== dayOf(new Date(T).toISOString()) ? ` on ${dayText(dayOf(new Date(end).toISOString()))}` : ''}, ${hoursText(st.to - st.from)}${st.open ? '; still stopped at the end of the newest day held, so it may have stayed longer' : ''}. Denmark publishes each day three days later.`,
    anchorDetail: `${ship.name ?? 'No name broadcast'}: ${list(facts)}. Placed at the mean of its positions while stopped (${Math.abs(st.lat).toFixed(3)}° N, ${Math.abs(st.lon).toFixed(3)}° E).`,
  };
}

/** Why the ship-stop rule had nothing to examine: how the stops on the days examined were judged. */
function shipStopIdle(data: FusionData): string | null {
  const sh = data.ships;
  if (!sh) return 'No day of ships in Danish waters is held.';
  const examined = sh.days.slice(-SS.examineDays);
  const days = examined.length === 1 ? dayText(examined[0]!) : `${dayText(examined[0]!)} to ${dayText(examined.at(-1)!)}`;
  if (!sh.examined) return `No cargo ship, tanker or passenger ship known by IMO number stayed under ${SHIP_RULE.stop.maxKnots} knot for ${SP.minSeconds / 3600} hours or more on the days examined (${days})${sh.region ? `, within ${sh.region.km} km` : ''}.`;
  const parts = [`${n(sh.port)} in or by a port`, `${n(sh.usual)} where ships stopped on the days before`, ...(sh.working ? [`${n(sh.working)} saying they were working`] : []), ...(sh.unknown ? [`${n(sh.unknown)} not judged for want of the ${SP.daysBefore} days before`] : [])];
  return `${plural(sh.examined, 'stop')} of ${SP.minSeconds / 3600} hours or more by merchant ships known by IMO number ended on the days examined (${days}): ${list(parts)}, and none elsewhere.`;
}

/** The companies a list links a ship to, and how GLEIF's register records them: shown, never counted. */
function linkedText(idx: FusionData['sanctions'], rec: SanctionRecord): string {
  if (!idx) return '';
  const linked = linkedEntries(idx, rec).slice(0, 2);
  return linked
    .map(({ rec: co, company: c }) => {
      const head = ` ${rec.list === 'ofac' ? 'OFAC' : 'The list'} links the ship to ${co.name}, also on its list`;
      if (!c) return `${head}; GLEIF’s register, as held, has no company for it.`;
      const parent = c.parent?.ultimate?.lei ? idx.companies.byLei.get(c.parent.ultimate.lei) : null;
      const b = idx.companies.basis;
      const asOf = b?.dataTime ? ` (${b.mode === 'sample' ? 'a stored sample' : 'as held'}, ${date(b.dataTime)})` : '';
      return `${head}. GLEIF’s register${asOf} records it as ${companyName(c)}, registered ${inCountry(c.jurisdiction ?? c.country)}, LEI ${c.lei}${parent ? `, with ${parent.nameLatin ?? parent.name} at the top of its group` : ''}.`;
    })
    .join('');
}

/* ------------------------------------------------------------------ */
/* Raised radiation                                                    */
/* ------------------------------------------------------------------ */

const usv = (v: number) => `${v.toFixed(3)} µSv/h`;
const times = (v: number) => `${v.toFixed(v < 10 ? 2 : 1)} times`;

function radiation(a: RadiationItem, data: FusionData): Outcome {
  const g = a.group;
  const top = g.stations[0]!;
  const u = top.usual;
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const surge = newsSurge(data, a.place!, a.time, { leadHours: 0, rel: (s) => `the ${s} from the first raised hour`, withinKm: RD.newsKm });
  if (surge.piece) supports.push(surge.piece);
  if (surge.reason) reasons.push(surge.reason);
  const hot = hotspotsNear(data, a.place!, a.time, RD.hotspots);
  if (hot.piece) supports.push(hot.piece);
  if (hot.reason) reasons.push(hot.reason);
  const hours = (Date.parse(g.to) - Date.parse(g.from)) / HOUR;
  const endDay = g.to.slice(0, 10);
  const others = g.stations.slice(1);
  const weather = top.beyondRain
    ? `At least ${RR.beyondRain} times usual in some hour, beyond what rain does.`
    : `No rain of ${RR.rainTenths / 10} mm within ${RR.rainKm} km in the hour of each reading or the ${RR.rainHoursBefore} before, by the German weather service’s radar.`;
  return {
    supports,
    reasons,
    anchorBaseRate: `Its usual level, ${usv(u.value)}, is the median of ${n(u.hours)} hours with no rain near, ${dayText(u.from)} to ${dayText(u.to)}; the highest of those hours read ${times(u.highest / u.value)} it.`,
    anchorTiming: `Raised from ${when(g.from)} to ${g.to.slice(11, 16)} UTC${endDay !== g.from.slice(0, 10) && g.to.slice(11, 16) !== '00:00' ? ` on ${dayText(endDay)}` : ''}, ${plural(hours, 'hour')}${g.open ? '; still raised in the newest hour held, so it may go on' : ''}. BfS publishes each hour about 35 minutes after it ends, partly unchecked: a reading it later removes as faulty is not seen again.`,
    anchorDetail: `${top.name} (BfS station ${top.id}, key ${top.kenn}), placed by BfS to about 1 km: ${top.values.map((v) => v.toFixed(3)).join(', ')} µSv/h, the highest ${times(top.ratio)} its usual level. ${weather}${others.length ? ` Also raised within ${RR.groupKm} km: ${list(others.slice(0, 4).map((s) => `${s.name}, ${times(s.ratio)} usual`))}${others.length > 4 ? ` and ${n(others.length - 4)} more` : ''}.` : ''}`,
  };
}

/** Why the radiation rule had nothing to examine: how the readings on the days examined were judged. */
function radiationIdle(data: FusionData): string | null {
  const rd = data.radiation;
  if (!rd) return 'No day of radiation readings from Germany is held.';
  const sc = rd.scan;
  const days = sc.days.length === 1 ? dayText(sc.days[0]!) : `${dayText(sc.days[0]!)} to ${dayText(sc.days.at(-1)!)}`;
  if (!rd.stationsHeld) return 'Radiation readings are held, but not BfS’s list of stations, which places them: none can be judged.';
  const raised = sc.raisedRain + sc.raisedUnknown + sc.raisedDry;
  const beyond = sc.beyond ? `${plural(sc.beyond, 'station-hour')} read ${RR.beyondRain} times usual or more, never ${RR.hoursRunning} hours running` : `none read ${RR.beyondRain} times usual`;
  const noRain = rd.rainDays.length ? '' : ' No rain from the weather service’s radar is held, so no hour can be judged free of rain.';
  const parts = [`${n(sc.raisedRain)} with rain within ${RR.rainKm} km in the hour or the ${RR.rainHoursBefore} before`, `${n(sc.raisedUnknown)} with rain unknown`, `${n(sc.raisedDry)} with no rain near${sc.raisedDry ? `, never ${RR.hoursRunning} hours running` : ''}`];
  const highest = sc.highestDry ? ` The highest reading with no rain near was ${times(sc.highestDry.ratio)} usual, at ${sc.highestDry.name} (${when(sc.highestDry.at)}).` : '';
  return `On the days examined (${days}), ${n(sc.usual)} of ${n(sc.placed)} stations had a usual level.${noRain} ${raised ? `${plural(raised, 'station-hour')} read ${RR.factor} times usual or more: ${list(parts)}` : `No station-hour read ${RR.factor} times usual or more`}; ${beyond}.${highest}`;
}

const clock = (iso: string) => iso.slice(11, 16);
const slotEnd = (v: SlotView) => new Date(Date.parse(v.start) + 10 * 60_000).toISOString();
const flareTimes = (f: FlareItem['flare']) => `At M5 or more from ${when(f.start)} to ${clock(f.end)} UTC${f.end.slice(0, 10) !== f.start.slice(0, 10) ? ` on ${dayText(f.end.slice(0, 10))}` : ''} (${plural(f.minutes, 'minute')}), peaking at ${clock(f.peak)} UTC. The X-rays arrive with the Sun’s light, about 8 minutes after it leaves.`;

function fade(a: FlareItem, data: FusionData): Outcome {
  const f = a.flare;
  const h = data.propagation?.wspr ?? null;
  const anchor = {
    anchorBaseRate: 'NOAA counts about 350 flares of M5 or more in an 11-year solar cycle (R2 and above on its scale), most of them in the years round its peak.',
    anchorTiming: flareTimes(f),
    anchorDetail: `${f.cls} by these readings: ${fluxText(f.peakFlux)} in the long-wave channel (0.1 to 0.8 nm) at the peak minute${f.satellite ? `, GOES-${f.satellite}` : ''}. Placed under the Sun at the peak, ${latLon1(a.place!)}: the middle of the sunlit side.`,
  };
  if (!h) return { supports: [], reasons: [why('No short-wave radio reports (WSPR) are held, so no fade can be measured.', 'No WSPR reports held')], ...anchor };
  const j = h.judge(f);
  const window = `${clock(j.window.from)} to ${clock(new Date(Date.parse(j.window.to) + 10 * 60_000).toISOString())} UTC`;
  const before = j.before ? `${pct(j.before.ratio)} of usual in the half hour before` : 'too few reports to judge in the half hour before';
  if (j.verdict === 'fade') {
    const run = j.run!;
    const low = run.reduce((m, v) => (v.low!.ratio < m.low!.ratio ? v : m));
    const piece: Piece = {
      role: 'support',
      kind: 'signals',
      sourceId: 'wspr',
      label: `Short-wave reports on sunlit paths fell to ${pct(low.low!.ratio)} of their usual level on 3.5 to 10 MHz (${clock(low.start)} UTC), while reports on dark paths held at ${pct(low.dark!.ratio)}`,
      detail: `${run.map((v) => `${clock(v.start)} UTC: sunlit ${n(v.low!.n)} reports against ${n(Math.round(v.low!.usual))} usual (${pct(v.low!.ratio)}) on 3.5 to 10 MHz${v.high ? `, ${pct(v.high.ratio)} on 14 to 28 MHz` : ''}; dark ${pct(v.dark!.ratio)}`).join('. ')}. Sunlit reports were at ${before}.`,
      subjectId: null,
      url: null,
      time: run[0]!.start,
      distanceKm: null,
      offsetSeconds: Math.round((Date.parse(run[0]!.start) - Date.parse(a.time)) / 1000),
      timing: `${plural(run.length, 'ten-minute slot')} running, ${clock(run[0]!.start)} to ${clock(slotEnd(run.at(-1)!))} UTC, within the slots looked at (${window}).`,
      baseRate: `Each slot against the same slot on the ${run[0]!.low!.days} days before (the median), and against the half hour before the flare: ${before}.`,
      location: null,
      examples: [],
    };
    return { supports: [piece], reasons: [], ...anchor };
  }
  const d = j.deepest;
  const reason =
    j.verdict === 'held'
      ? why(`Sunlit reports did not fall suddenly: the lowest on 3.5 to 10 MHz in ${window} was ${pct(d!.low!.ratio)} of usual (${clock(d!.start)} UTC), against ${before}.`, 'Sunlit reports held')
      : j.verdict === 'dark-fell'
        ? why(`Sunlit reports fell, but dark ones fell too${d?.dark ? ` (${pct(d.dark.ratio)} of usual at ${clock(d.start)} UTC)` : ''}: a storm or part of the network going quiet does that, so no fade can be told.`, 'Dark reports fell too')
        : j.verdict === 'part-held'
          ? why(`WSPR’s counts for ${window} are held only in part (${j.window.held} of ${j.window.slots} ten-minute slots${h.newest() && h.newest()! < new Date(Date.parse(j.window.to) + 10 * 60_000).toISOString() ? `, to ${when(h.newest()!)}` : ''}), and no fade shows in them: judged again as more are held.`, 'Reports held only in part')
          : j.verdict === 'too-few'
            ? why(`Too few WSPR reports to judge ${window}: a slot needs ${FA.minUsualDays} of the ${FA.usualDays} days before, and at least ${n(FA.minSunlit)} sunlit and ${FA.minDark} dark reports usual, and the half hour before needs two such slots.`, 'Too few reports to judge')
            : why(`WSPR’s counts are not held for ${window} on ${dayText(j.window.from.slice(0, 10))}.`, 'Reports not held for the flare');
  return { supports: [], reasons: [reason], ...anchor };
}

/** Why the fade rule had nothing to examine: what the X-ray flux held reached. */
function fadeIdle(data: FusionData): string | null {
  const p = data.propagation;
  const x = p?.flux;
  if (!x) return `No X-ray flux from GOES is held, so no flare can be found.${p?.wspr ? '' : ' No short-wave radio reports (WSPR) are held either.'}`;
  const hi = x.highest;
  return `No flare reached M5 (NOAA’s R2) in the X-ray flux held, ${when(x.from)} to ${when(x.to)}${x.satellite ? ` from GOES-${x.satellite}` : ''}.${hi ? ` The highest minute was ${flareClass(hi.flux)} (${fluxText(hi.flux)}) at ${when(hi.time)}.` : ''}${p?.wspr ? '' : ' No short-wave radio reports (WSPR) are held either.'}`;
}

/* ------------------------------------------------------------------ */
/* Running the rules                                                   */
/* ------------------------------------------------------------------ */

interface RuleRun {
  rule: (typeof FUSION_RULES)[number];
  anchors(data: FusionData): Evidence[];
  evaluate(a: Evidence, data: FusionData): Outcome;
  headline(a: Evidence, data: FusionData, kinds: readonly EvidenceKind[]): string;
  /** When the finding is dated: the anchor's time, or the newest support's. */
  dateBy: 'anchor' | 'support';
  /** Why there was nothing to examine, when there was nothing. */
  idle?(data: FusionData): string | null;
}

/**
 * The strong earthquakes of the last 36 hours, as the rule picks them: the
 * moments the collector reads Bluesky's posts round.
 */
export function postMomentsWanted(r: IntelReader, now: Date): PostMoment[] {
  const t = now.getTime();
  const out: PostMoment[] = [];
  for (const e of r.events<Record<string, unknown>>('usgs-earthquakes', { since: new Date(t - JETSTREAM_LOOKBACK_MS).toISOString() })) {
    const b = e.body;
    const at = Date.parse(e.time);
    if (!e.location || at > t || at < t - JETSTREAM_LOOKBACK_MS) continue;
    const magnitude = typeof b.magnitude === 'number' ? b.magnitude : null;
    const pagerAlert = typeof b.pagerAlert === 'string' ? b.pagerAlert : null;
    const eventType = typeof b.eventType === 'string' && b.eventType ? b.eventType : 'earthquake';
    if (eventType !== 'earthquake' || !((magnitude ?? 0) >= QUAKE_RULE.minMagnitude || (pagerAlert && QUAKE_RULE.pager.includes(pagerAlert)))) continue;
    const place = typeof b.place === 'string' && b.place ? b.place : e.title;
    out.push({ time: e.time, label: `the ${magnitude !== null ? `M${magnitude.toFixed(1)} ` : 'earthquake '}${place}` });
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

const isStrong = (a: SeismicItem) => a.eventType === 'earthquake' && ((a.magnitude ?? 0) >= QUAKE_RULE.minMagnitude || (!!a.pagerAlert && QUAKE_RULE.pager.includes(a.pagerAlert)));

const RUNS: RuleRun[] = [
  {
    rule: FUSION_RULES[0]!,
    anchors: (d) => d.items.filter((x) => x.type === 'gnss-warning'),
    evaluate: (a, d) => gnss(a as WarningItem, d),
    headline: (a) => {
      const w = a as WarningItem;
      return `GNSS interference${w.regions.length ? `, ${list(w.regions.slice(0, 2).map(regionName))}` : ''}: warned of and measured`;
    },
    dateBy: 'support',
  },
  {
    rule: FUSION_RULES[1]!,
    anchors: (d) => d.items.filter((x) => x.type === 'seismic' && x.sourceId === 'usgs-earthquakes' && isExplosion(x.eventType) && !!x.place),
    evaluate: (a, d) => explosion(a as SeismicItem, d),
    headline: (a) => `Explosion${(a as SeismicItem).placeName ? `, ${(a as SeismicItem).placeName}` : ''}`,
    dateBy: 'anchor',
  },
  {
    rule: FUSION_RULES[2]!,
    anchors: (d) => d.items.filter((x) => x.type === 'seismic' && x.sourceId === 'usgs-earthquakes' && isStrong(x) && !!x.place),
    evaluate: (a, d) => quake(a as SeismicItem, d),
    headline: (a, _d, kinds) => {
      const with_ = [...(kinds.includes('network') ? ['internet outages'] : []), ...(kinds.includes('social') ? ['posts about it'] : [])];
      return `Earthquake${(a as SeismicItem).placeName ? `, ${(a as SeismicItem).placeName}` : ''}, and ${list(with_)}`;
    },
    dateBy: 'anchor',
  },
  {
    rule: FUSION_RULES[3]!,
    anchors: (d) => (d.hotspots ? d.items.filter((x) => x.type === 'hotspot') : []),
    evaluate: (a, d) => fire(a as HotspotItem, d),
    headline: (a, d) => {
      const c = countryAt(a.place!, d);
      return `New fire${c ? `, ${c}` : ''}`;
    },
    dateBy: 'anchor',
  },
  {
    rule: FUSION_RULES[4]!,
    anchors: (d) => d.items.filter((x) => x.type === 'radar'),
    evaluate: (a, d) => radar(a as RadarItem, d),
    headline: (a, d) => `New radar interference, ${countryAt(a.place!, d) ?? 'over water'}`,
    dateBy: 'anchor',
  },
  {
    rule: FUSION_RULES[5]!,
    anchors: (d) => d.items.filter((x) => x.type === 'military'),
    evaluate: (a, d) => gathering(a as MilitaryItem, d),
    headline: (a, d) => `Military aircraft gathering, ${countryAt(a.place!, d) ?? 'over water'}`,
    dateBy: 'anchor',
    idle: gatheringIdle,
  },
  {
    rule: FUSION_RULES[6]!,
    anchors: (d) => d.items.filter((x) => x.type === 'ship-stop'),
    evaluate: (a, d) => shipStop(a as ShipStopItem, d),
    headline: (a, d) => {
      const s = (a as ShipStopItem).stop;
      const off = offCoast(a.place!, d);
      return `Ship stopped at sea: ${s.ship.name ?? `IMO ${s.imo}`}${off ? `, off ${off}` : ''}`;
    },
    dateBy: 'anchor',
    idle: shipStopIdle,
  },
  {
    rule: FUSION_RULES[7]!,
    anchors: (d) => d.items.filter((x) => x.type === 'radiation'),
    evaluate: (a, d) => radiation(a as RadiationItem, d),
    headline: (a) => `Raised radiation, ${(a as RadiationItem).group.stations[0]!.name}`,
    dateBy: 'anchor',
    idle: radiationIdle,
  },
  {
    rule: FUSION_RULES[8]!,
    anchors: (d) => d.items.filter((x) => x.type === 'flare'),
    evaluate: (a, d) => fade(a as FlareItem, d),
    headline: (a) => `Shortwave fade on the sunlit side, ${(a as FlareItem).flare.cls} flare`,
    dateBy: 'anchor',
    idle: fadeIdle,
  },
];

/** The country whose coast is nearest a place at sea, within 50 km, by name. */
function offCoast(p: Place, data: FusionData): string | null {
  const on = countryAt(p, data);
  if (on) return on;
  for (const k of [10, 25, 50]) {
    const iso2 = data.countriesNear(p, k)[0];
    if (iso2) return data.countryName(iso2) ?? iso2;
  }
  return null;
}

/** Why the gathering rule had nothing to examine: how close the days examined came. */
function gatheringIdle(data: FusionData): string | null {
  const ml = data.military;
  if (!ml) return 'No day of military-flagged aircraft is held.';
  const examined = ml.days.slice(-G.examineDays);
  const days = examined.length === 1 ? dayText(examined[0]!) : `${dayText(examined[0]!)} to ${dayText(examined.at(-1)!)}`;
  if (ml.judged) {
    const parts = [`${n(ml.usual)} usual for the place and hours`, ...(ml.coverage ? [`${n(ml.coverage)} put down to a change of coverage`] : []), ...(ml.unknown ? [`${n(ml.unknown)} not judged for want of the ${GG.daysBefore} days before`] : [])];
    return `${GG.min} or more military-flagged aircraft were heard in a cell within one six-hour block ${plural(ml.judged, 'time')} on the days examined (${days}): ${list(parts)}${ml.unknown ? '' : ', and none unusual'}.`;
  }
  if (!ml.most) return `No military-flagged aircraft was heard on the days examined (${days})${ml.region ? ` within ${ml.region.km} km` : ''}.`;
  const m = ml.most;
  const where = countryAt(m.place, data);
  return `No cell held ${GG.min} or more military-flagged aircraft within one six-hour block on the days examined (${days}): the most was ${n(m.count)}, ${where ? `over ${where}` : 'over water'} between ${BLOCK_HOURS[m.block]} and ${BLOCK_HOURS[m.block + 1]} UTC on ${dayText(m.day)}. Many military aircraft fly unheard.`;
}

/** The country whose land holds a place, by name. */
function countryAt(p: Place, data: FusionData): string | null {
  const iso2 = data.countriesNear(p, 0)[0];
  return iso2 ? (data.countryName(iso2) ?? iso2) : null;
}

export const corroborationLabel = (count: number): { corroboration: ApiCorroboration; label: string } =>
  count >= 3 ? { corroboration: 'well-corroborated', label: `Well corroborated (${count} kinds)` } : { corroboration: 'corroborated', label: 'Corroborated (2 kinds)' };

const noBasis = (sourceId: string): ApiBasis => ({ sourceId, sourceName: sourceId, mode: 'none', dataTime: null, obtainedAt: null, stale: false });

function finish(p: Piece, anchorKind: EvidenceKind, data: FusionData): ApiFusionPiece {
  const { sourceId, derived, ...rest } = p;
  let notCounted: string | null = null;
  if (derived) notCounted = derived;
  else if (p.role === 'support' && p.kind === anchorKind) notCounted = `The same kind as the anchor (${EVIDENCE_KIND_LABEL[anchorKind].toLowerCase()}): it adds nothing to the count.`;
  return { ...rest, basis: data.bases.get(sourceId) ?? noBasis(sourceId), counted: !notCounted, notCounted };
}

/** Run every rule over the data. */
export function correlate(data: FusionData, opts: { rules?: string[] } = {}): ApiFindings {
  const findings: ApiFinding[] = [];
  const examined: ApiFusionExamined[] = [];
  for (const run of RUNS) {
    if (opts.rules && !opts.rules.includes(run.rule.id)) continue;
    const reasons = new Map<string, number>();
    const without: ApiFusionExamined['without'] = [];
    const anchors = run.anchors(data);
    let made = 0;
    for (const a of anchors) {
      const out = run.evaluate(a, data);
      const none = (rs: Reason[]) => {
        const all = rs.length ? rs : [why('Nothing of another kind supports it.')];
        reasons.set(all[0]!.group, (reasons.get(all[0]!.group) ?? 0) + 1);
        without.push({ label: a.label, subjectId: a.subjectId, time: a.time, reasons: all.map((r) => r.text) });
      };
      if (out.stop) {
        none([out.stop]);
        continue;
      }
      const pieces = [anchorPiece(a, { baseRate: out.anchorBaseRate, timing: out.anchorTiming, detail: out.anchorDetail }), ...out.supports].map((p) => finish(p, a.kind, data));
      const kinds = [a.kind, ...new Set(pieces.filter((p) => p.role === 'support' && p.counted).map((p) => p.kind))].filter((k, i, all) => all.indexOf(k) === i);
      if (kinds.length < 2) {
        none(out.reasons);
        continue;
      }
      made++;
      const supportTimes = pieces.filter((p) => p.role === 'support' && p.counted).map((p) => p.time).sort();
      findings.push({
        id: `finding:${run.rule.id}:${a.id}`,
        ...corroborationLabel(kinds.length),
        kinds,
        headline: run.headline(a, data, kinds),
        says: run.rule.says,
        time: run.dateBy === 'support' ? supportTimes.at(-1)! : a.time,
        location: a.place!,
        place: placeOf(a, data),
        rule: { id: run.rule.id, version: run.rule.version, title: run.rule.title },
        pieces,
        notes: out.reasons.map((r) => r.text),
      });
    }
    examined.push({
      rule: run.rule.id,
      title: run.rule.title,
      anchors: anchors.length,
      findings: made,
      reasons: [...reasons].map(([text, count]) => ({ text, count })).sort((x, y) => y.count - x.count || x.text.localeCompare(y.text)),
      without: without.sort((x, y) => y.time.localeCompare(x.time)).slice(0, 20),
      idle: anchors.length ? null : (run.idle?.(data) ?? null),
    });
  }
  findings.sort((x, y) => y.time.localeCompare(x.time) || x.id.localeCompare(y.id));
  return { findings, examined, notes: dataNotes(data), rules: FUSION_RULES, bases: [...data.bases.values()] };
}

function placeOf(a: Evidence, data: FusionData): string | null {
  if (a.type === 'seismic') return a.placeName;
  if (a.type === 'hotspot') {
    const p = a.place!;
    const at = `${Math.abs(p.lat).toFixed(2)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(2)}° ${p.lon < 0 ? 'W' : 'E'}`;
    const c = countryAt(p, data);
    return c ? `${c}, ${at}` : at;
  }
  if (a.type === 'gnss-warning') return a.regions.length ? list(a.regions.slice(0, 2).map(regionName)) : null;
  if (a.type === 'ship-stop') {
    const off = offCoast(a.place!, data);
    const at = `${Math.abs(a.place!.lat).toFixed(2)}° N, ${Math.abs(a.place!.lon).toFixed(2)}° E`;
    return off ? `Off ${off}, ${at}` : at;
  }
  if (a.type === 'radiation') return `${a.group.stations[0]!.name}, Germany, ${latLon1(a.place!)}`;
  if (a.type === 'flare') return `The sunlit side, centred under the Sun at ${latLon1(a.place!)}`;
  if (a.type === 'radar' || a.type === 'military') {
    // To 0.1°: the centre of cells about 45 km across, not a transmitter's place.
    const c = countryAt(a.place!, data);
    return c ? `${c}, ${latLon1(a.place!)}` : latLon1(a.place!);
  }
  return null;
}

/** What the data held cannot judge, in plain words. */
function dataNotes(data: FusionData): string[] {
  const notes: string[] = [];
  const span = data.newsSpan;
  if (!span) notes.push('No news-coded events are held, so no news surge can be judged.');
  else if (Date.parse(span.to) - Date.parse(span.from) < (N.daysBefore + 1) * DAY) {
    const held = span.from === span.to ? `from one 15-minute file only (${when(span.from)})` : `only from ${when(span.from)} to ${when(span.to)}`;
    notes.push(`News surges cannot be judged yet: each is judged against the ${N.daysBefore} days before it, and news-coded events are held ${held}.`);
  }
  const h = data.hotspots;
  if (!h) notes.push('No thermal hotspot data is held, so no new fire can be found and explosions are judged without it.');
  else if (h.days.length < FR.minDays + 1) {
    notes.push(`Thermal hotspots are held for ${plural(h.days.length, 'day')} (${dayText(h.days[0]!)} to ${dayText(h.days.at(-1)!)}). Whether a fire is new to its place is judged against the ${FR.days} days before it, and at least ${FR.minDays} must be held, so no new fire can be found yet.`);
  }
  const rd = data.radar;
  if (!rd) notes.push('No radar interference from Sentinel-1 is held, so no new radar interference can be found.');
  else {
    const days = `${plural(rd.days.length, 'day')} (${dayText(rd.days[0]!)} to ${dayText(rd.days.at(-1)!)})`;
    const where = rd.region ? `, only the products within ${rd.region.km} km of one place` : '';
    notes.push(
      `Radar interference is held for ${days}${where}. On the ${plural(Math.min(R.examineDays, rd.days.length), 'newest day', 'newest days')}, passes heard interference in ${plural(rd.fresh, 'cell')} where it was new, ${n(rd.recurring)} where it had been heard before, and ${n(rd.unknown)} measured on fewer than ${R.quiet.minPasses} passes before, too few to say (a cell counted once for each pass).`,
    );
  }
  const ml = data.military;
  if (!ml) notes.push('No day of military-flagged aircraft is held, so no gathering of military aircraft can be found.');
  else {
    const days = `${plural(ml.days.length, 'day')} (${dayText(ml.days[0]!)} to ${dayText(ml.days.at(-1)!)})`;
    const where = ml.region ? `, only the cells within ${ml.region.km} km of one place` : '';
    notes.push(
      `Military-flagged aircraft are held for ${days}${where}. On the ${plural(Math.min(G.examineDays, ml.days.length), 'newest day', 'newest days')}, ${GG.min} or more were heard in a cell within one six-hour block ${plural(ml.judged, 'time')}: ${n(ml.usual)} usual for the place and hours, ${n(ml.coverage)} put down to a change of coverage, ${n(ml.unknown)} not judged for want of the ${GG.daysBefore} days before, and ${n(ml.judged - ml.usual - ml.coverage - ml.unknown)} unusual.`,
    );
  }
  const sh = data.ships;
  if (!sh) notes.push('No day of ships in Danish waters is held, so no ship stopped at sea can be found.');
  else {
    const days = `${plural(sh.days.length, 'day')} (${dayText(sh.days[0]!)} to ${dayText(sh.days.at(-1)!)})`;
    const where = sh.region ? `, only what was heard within ${sh.region.km} km of one place` : '';
    notes.push(
      `Ships in Danish waters are held for ${days}${where}. On the ${plural(Math.min(SS.examineDays, sh.days.length), 'newest day', 'newest days')}, ${plural(sh.examined, 'stop')} of ${SP.minSeconds / 3600} hours or more by merchant ships known by IMO number ended: ${n(sh.port)} in or by a port, ${n(sh.usual)} where ships stopped on the days before, ${n(sh.working)} saying they were working, ${n(sh.unknown)} not judged for want of the ${SP.daysBefore} days before, and ${n(sh.examined - sh.port - sh.usual - sh.working - sh.unknown)} elsewhere.`,
    );
  }
  const rad = data.radiation;
  if (!rad) notes.push('No radiation readings from Germany are held, so no raised radiation can be found.');
  else {
    const sc = rad.scan;
    const days = `${plural(rad.days.length, 'day')} (${dayText(rad.days[0]!)} to ${dayText(rad.days.at(-1)!)})`;
    const rain = rad.rainDays.length ? `rain for ${plural(rad.rainDays.length, 'day')}` : 'no rain, so no hour can be judged free of it';
    const share = sc.stationHours ? Math.round((sc.dryHours / sc.stationHours) * 100) : 0;
    notes.push(
      `Radiation readings from Germany are held for ${days}, and ${rain}. On the ${plural(Math.min(RD.examineDays, rad.days.length), 'newest day', 'newest days')}, ${n(sc.usual)} of ${n(sc.placed)} stations had a usual level, and ${n(sc.dryHours)} of ${n(sc.stationHours)} station-hours (${share}%) had no rain near and could be judged below ${RR.beyondRain} times usual.`,
    );
  }
  const pr = data.propagation;
  const ws = pr?.wspr;
  if (!ws?.days.length) notes.push('No short-wave radio reports (WSPR) are held, so no shortwave fade can be measured.');
  else {
    const first = ws.days.length > FA.minUsualDays ? ws.days[FA.minUsualDays]! : null;
    notes.push(
      `Short-wave radio reports (WSPR) are counted for ${plural(ws.days.length, 'day')} (${dayText(ws.days[0]!)} to ${dayText(ws.days.at(-1)!)}), to ${when(ws.newest()!)}. ${first ? `A flare can be judged from ${dayText(first)}: each slot needs ${FA.minUsualDays} of the ${FA.usualDays} days before.` : `No flare can be judged yet: each slot needs ${FA.minUsualDays} of the ${FA.usualDays} days before.`}${pr?.flux ? ` X-ray flux${pr.flux.satellite ? ` from GOES-${pr.flux.satellite}` : ''} is held from ${when(pr.flux.from)} to ${when(pr.flux.to)}.` : ' No X-ray flux is held, so no flare can be found.'}`,
    );
  }
  const ps = data.posts;
  if (!ps?.days.length) notes.push('No Bluesky post counts are held. They are read round each strong earthquake as it happens, within the 36 hours Bluesky’s stream reaches back, so earlier earthquakes are judged without posts.');
  else {
    const spans = ps.spans();
    const said = spans.slice(-3).map((x) => `${when(x.from)} to ${x.to.slice(0, 10) === x.from.slice(0, 10) ? `${hm(x.to)} UTC` : when(x.to)}`);
    notes.push(`Bluesky’s posts are counted round strong earthquakes in ${plural(spans.length, 'span')} (${spans.length > 3 ? `the newest: ${list(said)}` : list(said)}), ${plural(ps.slotsHeld(), 'five-minute slot')} in all. An earthquake is judged on posts only where they were read round it.`);
  }
  if (!data.seismicSpan) notes.push('No seismic catalogue from EMSC is held, so fires are judged without seismic events.');
  if (!data.outageSpan) notes.push('No internet outage data is held, so strong earthquakes are judged without outages. IODA’s data is kept on this machine only once collected.');
  if (data.measuredDays.length || data.liveRuns.length) {
    notes.push(`Aircraft measurements held: ${plural(data.measuredDays.length, 'archive day')}${data.liveRuns.length ? ` and ${plural(data.liveRuns.length, 'live sampling run')}` : ''}. Interference is compared with warnings only on those days.`);
  } else {
    notes.push('No aircraft measurements are held, so GNSS warnings have nothing to be compared with.');
  }
  return notes;
}
