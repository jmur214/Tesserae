import type { DefinedSource } from '../framework/define';
import { celestrakGp, celestrakSatcat } from './celestrak';
import { cisaCsaf } from './cisa-csaf';
import { mitreAttack } from './attack';
import { cisaKev } from './cisa-kev';
import { cloudflareRadar } from './cloudflare-radar';
import { cveList } from './cve-list';
import { epss } from './epss';
import { metasploit, nuclei, pocInGithub } from './exploit-evidence';
import { feeds } from './feeds';
import { gdacs } from './gdacs';
import { gdeltEvents } from './gdelt';
import { c2IntelFeeds, ipAsn, ipCountry, ipsum } from './infrastructure';
import { ioda } from './ioda';
import { launchLibrary } from './launch-library';
import { mispGalaxy } from './misp-galaxy';
import { spamhausDrop, torExits } from './network-lists';
import { dshield } from './dshield';
import { radwareThreatMap } from './radware';
import { hibpBreaches } from './breaches';
import { ransomlook } from './ransomware';
import { ripestat } from './ripestat';
import { euSanctions, ofacSdn, ukSanctions, unSanctions } from './sanctions';
import { euShips } from './eu-ships';
import { ngaWarnings } from './nav-warnings';
import { faaTfr } from './faa-tfr';
import { ucdpCandidate } from './ucdp';
import { adsbHistory } from './adsb-history';
import { adsbLive } from './adsb-live';
import { adsbMil } from './adsb-mil';
import { aisDenmark } from './ais-denmark';
import { aisFinland } from './ais-finland';
import { bfsOdl } from './bfs-odl';
import { dwdRain } from './dwd-rain';
import { wspr } from './wspr';
import { bluesky } from './bluesky';
import { gleif } from './gleif';
import { goesXrs } from './goes-xrs';
import { nvd } from './nvd';
import { osv } from './osv';
import { satnogsDb, satnogsNetwork } from './satnogs';
import { socrates } from './socrates';
import { swpc } from './swpc';
import { usgsEarthquakes } from './usgs';
import { emsc } from './emsc';
import { firms } from './firms';
import { sentinel1Rfi } from './sentinel1-rfi';
import { goesEastIr, goesWestIr, himawariIr } from './geo-ir';
import { meteosatIodcIr, meteosatIr } from './eumetsat';
import { sentinel2Look } from './sentinel2';
import { viirsPasses } from './viirs-passes';

/** Every registered source, in the order the Sources page lists them. */
export const SOURCES: DefinedSource[] = [
  cisaKev,
  cveList,
  epss,
  cisaCsaf,
  metasploit,
  nuclei,
  pocInGithub,
  nvd,
  osv,
  mitreAttack,
  mispGalaxy,
  c2IntelFeeds,
  ipsum,
  ipAsn,
  ipCountry,
  spamhausDrop,
  torExits,
  dshield,
  radwareThreatMap,
  ransomlook,
  hibpBreaches,
  ripestat,
  ...feeds,
  ioda,
  cloudflareRadar,
  celestrakGp,
  celestrakSatcat,
  socrates,
  satnogsDb,
  satnogsNetwork,
  swpc,
  launchLibrary,
  usgsEarthquakes,
  emsc,
  firms,
  gdacs,
  gdeltEvents,
  ucdpCandidate,
  ofacSdn,
  ukSanctions,
  euSanctions,
  unSanctions,
  euShips,
  ngaWarnings,
  faaTfr,
  adsbHistory,
  adsbLive,
  sentinel1Rfi,
  adsbMil,
  aisFinland,
  aisDenmark,
  bfsOdl,
  dwdRain,
  wspr,
  goesXrs,
  bluesky,
  gleif,
  goesEastIr,
  goesWestIr,
  meteosatIr,
  meteosatIodcIr,
  himawariIr,
  sentinel2Look,
  viirsPasses,
] as DefinedSource[];

const byId = new Map(SOURCES.map((s) => [s.manifest.id, s]));
if (byId.size !== SOURCES.length) throw new Error('Duplicate source IDs in the registry');

export function getSource(id: string): DefinedSource | undefined {
  return byId.get(id);
}

export {
  dshield,
  radwareThreatMap,
  goesEastIr,
  goesWestIr,
  meteosatIr,
  meteosatIodcIr,
  himawariIr,
  sentinel2Look,
  viirsPasses,
  emsc,
  firms,
  sentinel1Rfi,
  adsbHistory,
  adsbLive,
  adsbMil,
  aisFinland,
  aisDenmark,
  bfsOdl,
  dwdRain,
  wspr,
  goesXrs,
  bluesky,
  gleif,
  ucdpCandidate,
  ngaWarnings,
  faaTfr,
  ofacSdn,
  ukSanctions,
  euSanctions,
  unSanctions,
  euShips,
  hibpBreaches,
  ripestat,
  ransomlook,
  spamhausDrop,
  torExits,
  c2IntelFeeds,
  ipAsn,
  ipCountry,
  ipsum,
  mispGalaxy,
  mitreAttack,
  celestrakGp,
  celestrakSatcat,
  cisaCsaf,
  cisaKev,
  cloudflareRadar,
  cveList,
  epss,
  feeds,
  gdacs,
  gdeltEvents,
  ioda,
  launchLibrary,
  metasploit,
  nuclei,
  nvd,
  osv,
  pocInGithub,
  satnogsDb,
  satnogsNetwork,
  socrates,
  swpc,
  usgsEarthquakes,
};

export type { KevRecord } from './cisa-kev';
export type { AttackMatrix, AttackObject, AttackObjectType, AttackRecord, AttackRef, AttackRelationship, AttackRelease } from './attack';
export { attackCitations, attackPlainText } from './attack';
export type { MispActor, MispRecord, MispRelated, SpartaItem } from './misp-galaxy';
export type { AsnRange, C2Host, CountryRange, ListedIp } from './infrastructure';
export type { DropNetwork, DropRange, DropRecord, TorExit } from './network-lists';
export type { DshieldDay, DshieldNetwork, DshieldPort, DshieldRecord, DshieldSource } from './dshield';
export { DAILY_SOURCES_BUNDLE_MIN_SENSORS, SETTLE_MS as DSHIELD_SETTLE_MS } from './dshield';
export type { RadwareAttack, RadwarePortShare, RadwareRecord, RadwareType } from './radware';
export { RADWARE_TYPES } from './radware';
export type { BreachRecord } from './breaches';
export { breachId } from './breaches';
export type { CompanyId, SanctionList, SanctionPlace, SanctionPlaceRole, SanctionRecord, SanctionSubject } from './sanctions';
export { bic11, canonicalUnRef, imoNumbers, listingId, parseUn, SANCTION_LIST_NAME, vesselId, walletId } from './sanctions';
export { GLEIF_API, GLEIF_CHILDREN_MAX, GLEIF_HOST, checkGleifDoc, gleifCompany, readGleif, type GleifChild, type GleifCompany, type GleifDoc, type GleifEvent, type GleifParent } from './gleif';
export { EU_SHIP_GROUNDS, readEuShips, type EuShipsList, type EuShipsRead } from './eu-ships';
export { BFS_WFS, STATIONS_URL, checkOdlDay, liveOdlDays, newestOdlHour, odlDayNear, odlDayUrl, odlStationPage, reduceOdlCsv, type OdlDay, type OdlRecord, type OdlStation } from './bfs-odl';
export { RAIN_CAP, RAIN_GRID, RAIN_REDUCTION, RAIN_SQUARE, RAIN_UNKNOWN, RW_BASE, RW_CELLS, checkRainDay, decodeRw, newestRainHour, packSquares, radolanXY, rainDayNear, rainSquares, readRwHeader, rwFileName, type RainDay, type RwDecoded, type RwHeader } from './dwd-rain';
export { BLUESKY_AROUND, BLUESKY_COUNTING, BLUESKY_NEW_WITHIN_MS, BLUESKY_SETTLE_MS, BLUESKY_SLOTS, BlueskyCounter, EARTHQUAKE_WORDS, JETSTREAM, JETSTREAM_HOST, JETSTREAM_LOOKBACK_MS, blueskySpansWanted, checkBlueskyDay, emptyBlueskyDay, jetstreamUrl, mentionsEarthquake, mergeBlueskyDay, newestBlueskySlot, postLanguages, readBluesky, type BlueskyDay } from './bluesky';
export { WSPR_BANDS, WSPR_COUNTING, WSPR_DB, WSPR_SETTLE_MS, WSPR_SIDES, WSPR_SLOTS, checkWsprDay, liveWsprDays, newestWsprSlot, reduceWsprTsv, wsprDayQuery, wsprDayUrl, type WsprBand, type WsprDay, type WsprSide } from './wspr';
export { XRS_BUCKETS, XRS_REDUCTION, checkXrsHour, listXrsHour, minuteMeans, readXrsFile, readXrsHour, xrsBucketUrl, xrsFileName, xrsPrefix, type XrsFile, type XrsFileHeld, type XrsHour, type XrsReading } from './goes-xrs';
export type { NavWarning, TextShape, WarningCategory } from './nav-warnings';
export { LAUNCH_CATEGORIES, SEA_HAZARD_CATEGORIES, WARNING_CATEGORY_LABEL, inSentence, navWarningId, readShapes, regionName } from './nav-warnings';
export type { TfrArea, TfrNotam, TfrShape } from './faa-tfr';
export { TFR_TYPE_LABEL, placeOf as tfrPlace, tfrEventId, tfrPage } from './faa-tfr';
export type { UcdpEvent, ViolenceType } from './ucdp';
export { DATE_PRECISION, VIOLENCE_TYPE_LABEL, WHERE_PRECISION, conflictName, deathsText, newestRelease, parseUcdpCsv, releaseOf, sideName, statusText, ucdpEventId } from './ucdp';
export type { ClaimRecord } from './ransomware';
export { groupId, victimDomain } from './ransomware';
export type { RipeAsOverview, RipeOrigin, RipePrefixOverview, RipeRecord, RipeRoutingStatus } from './ripestat';
export { RIPESTAT_BASE, ripestatRequests } from './ripestat';
export type { FamilyMapping } from './c2-families';
export { C2_FAMILIES, familyOf } from './c2-families';
export type { CveRecord, CvssScore, SsvcAssessment } from './cve-list';
export type { EpssRecord, EpssPoint } from './epss';
export { EPSS_MODEL_BREAKS, EPSS_HISTORY_STEP_DAYS } from './epss';
export type { MsfModule, NucleiTemplate, PocEntry } from './exploit-evidence';
export { MSF_RANKS, parseMsfModule, parseNucleiLine, parsePoc } from './exploit-evidence';
export type { NvdRecord, NvdScore } from './nvd';
export { nvdRecordPath, parseNvdRecord } from './nvd';
export type { OsvRecord } from './osv';
export { parseOsvRecord } from './osv';
export { cveRecordPath } from './cve-list';
export type { PinnedCve } from './pinned';
export { PINNED_CVES, PINNED_IDS } from './pinned';
export type { WatchedProduct, SpaceSegment } from './space-software-list';
export { SPACE_SOFTWARE, SPACE_SOFTWARE_AS_OF, SEGMENT_LABEL, WATCHED_REPOS, githubRepo, keywordHits, productByName, productByRepo } from './space-software-list';
export type { CsafAdvisory, CsafChange } from './cisa-csaf';
export type { FeedItem } from './feeds';
export type { OutageEvent } from './ioda';
export type { OmmRecord, TleRecord, SatcatRecord } from './celestrak';
export type { ScaleDay, KpPoint, Alert as SwpcAlert, SwpcRecord } from './swpc';
export type { LaunchRecord } from './launch-library';
export type { QuakeRecord } from './usgs';
export type { GdacsRecord } from './gdacs';
export { GDACS_TYPES } from './gdacs';
export type { GdeltEvent, GdeltFile, GdeltRecord } from './gdelt';
export { CAMEO_ROOT, parseGdeltRows } from './gdelt';
export { IODA_SIGNALS } from './ioda';
export type { SatnogsTransmitter, SatnogsObservation } from './satnogs';
export type { SocratesRecord, SocratesObject } from './socrates';
export { impliedEpoch } from './socrates';
export type { RadioTarget, Downlink, OperatorStatement } from './radio-list';
export { RADIO_TARGETS, RADIO_IDS, CREWED_STATIONS, RTL_SDR_RANGE } from './radio-list';
export { OWNER_COUNTRIES, OWNER_NAMES, OWNER_CODES_SOURCE, OWNER_UNDEFINED, sharedOwner } from './satcat-codes';
export type { ScaleEffect, ScaleEffectArea } from './noaa-scale-effects';
export { SCALE_EFFECTS, SCALE_EFFECTS_SOURCE, SCALE_TITLES, SCALE_MEASURE, scaleEffect } from './noaa-scale-effects';
export type { InterferenceCounts, InterferenceDay, MilitaryAircraft, MilitaryDay, MilitaryRegionDay, SpoofPlace, SpoofingDay, TraceFile } from './adsb-history';
export { DayReducer, INTERFERENCE_RULE, MILITARY_RULE, checkMilitary, militaryNear, newestDay, readTrace } from './adsb-history';
export { ICAO_BLOCKS, ICAO_BLOCKS_SOURCE, stateOfAddress } from './icao-blocks';
export type { MilNow, MilSnapshot } from './adsb-mil';
export { MIL_EVERY_SECONDS, MIL_POSITION_FRESH_SECONDS, readMilList } from './adsb-mil';
export type { ShipNow, ShipsNow } from './ais-finland';
export { FINLAND_COVERAGE_SECONDS, FINLAND_EVERY_SECONDS, FINLAND_FRESH_SECONDS, finlandSubset, readShipsNow } from './ais-finland';
export type { DayShip, ShipDay, ShipStop } from './ais-denmark';
export { DK_BUCKET, ShipDayReducer, checkShipDay, dayKey, newestListedDay, shipDayNear } from './ais-denmark';
export type { ShipGroup } from './ships';
export { NAV_STATUS, NOT_KEPT_GROUPS, SHIP_GROUP_LABEL, SHIP_RULE, TRADE_GROUPS, groupOfCode, groupOfWords, keptByIdentity, knots, navOfWords, placed } from './ships';
export type { AreaRun, LiveAircraft, LiveSnapshot, SampledRun } from './adsb-live';
export { ADSB_LIVE_DAILY_REQUESTS, DEFAULT_GNSS_AREAS, RUN_EVERY_SECONDS, SAMPLING_RULE, checkGnssAreas, pointUrl, reduceRun, requestsPerDay } from './adsb-live';
export { OFAC_COUNTRY, UK_COUNTRY } from './sanction-countries';
