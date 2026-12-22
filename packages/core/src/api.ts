/**
 * Shapes the server sends and the web app reads. One definition for both,
 * so a field cannot mean one thing on one side and another on the other.
 */
import type { GeoNavigation } from './geostationary';
import type { Recognised } from './ids';
import type { Domain, EvidenceKind, Mode, Precision, Redistribution, Severity, SourceStatus } from './schema';

/**
 * How current an endpoint is, from weakest to strongest:
 * none (never obtained), sample (stored capture), cached (live data now
 * older than the source's stale limit), live.
 */
export type ApiMode = Mode | 'none';

export interface ApiCheck {
  check: string;
  message: string;
}

export interface ApiRun {
  id: number;
  endpoint: string;
  mode: 'live' | 'sample';
  startedAt: string;
  outcome: 'ok' | 'flagged' | 'failed';
  httpStatus: number | null;
  records: number;
  rejected: number;
  dataTime: string | null;
  error: string | null;
  checks: ApiCheck[];
}

export interface ApiSampleInfo {
  scope: 'bundled' | 'local';
  capturedAt: string;
  route: 'direct' | 'mirror' | 'intermediary';
  url: string;
  /** Null when the sample is the whole response. */
  truncation: { kept: string; original: string } | null;
  notes: string | null;
}

export interface ApiEndpoint {
  name: string;
  description: string;
  mode: ApiMode;
  /** The data's own time, as read from the response. */
  dataTime: string | null;
  /** When it was fetched, or captured for a sample. */
  obtainedAt: string | null;
  records: number | null;
  /** The data's own age exceeds the source's stale limit. */
  stale: boolean;
  /** Fetched by the scheduler. False when offline, when a key is missing, or for capture-only endpoints. */
  scheduled: boolean;
  /** Only ever captured on request, never on a schedule (for example a sample made of many files). */
  captureOnly: boolean;
  lastRun: ApiRun | null;
  sample: ApiSampleInfo | null;
}

export interface ApiSource {
  id: string;
  name: string;
  provider: string;
  homepage: string;
  description: string;
  domains: Domain[];
  evidenceKind: EvidenceKind;
  milestone: string;
  status: SourceStatus;
  auth: { kind: string; env: string[]; configured: boolean; note?: string };
  licence: { name: string; url: string | null; attribution?: string; redistribution: Redistribution; note?: string };
  cadence: { updatesEverySeconds: number; fetchEverySeconds: number; staleAfterSeconds: number };
  /** The weakest mode among the source's endpoints: a source is only as current as its least current part. */
  mode: ApiMode;
  /** The newest data time among its endpoints. */
  dataTime: string | null;
  /** The data time is a calendar day: shown as a date, never with a clock time. */
  dataDay: boolean;
  stale: boolean;
  halted: string | null;
  endpoints: ApiEndpoint[];
  /** A lookup service: asked about one thing at a person's request, its answers shown and never stored. */
  lookup: { learns: string } | null;
}

export interface ApiSourceDetail extends ApiSource {
  traps: string[];
  defaults: { order: string; pagination: string | null };
  hosts: string[];
  runs: ApiRun[];
}

export interface ApiSources {
  generatedAt: string;
  offline: boolean;
  sources: ApiSource[];
}

export interface ApiHealth {
  ok: true;
  offline: boolean;
  startedAt: string;
  version: string;
  sources: { total: number; byMode: Record<ApiMode, number> };
}

/* ------------------------------------------------------------------ */
/* Provenance as the UI shows it                                       */
/* ------------------------------------------------------------------ */

/** Where a figure or statement came from and how current it is. */
export interface ApiBasis {
  sourceId: string;
  sourceName: string;
  mode: ApiMode;
  /** The data's own time. */
  dataTime: string | null;
  /** Set when the data time is a calendar day, not a moment: shown as a date. */
  day?: true;
  /** When it was fetched, or captured for a sample. */
  obtainedAt: string | null;
  stale: boolean;
}

/* ------------------------------------------------------------------ */
/* The brief                                                           */
/* ------------------------------------------------------------------ */

/** One reason an item needs attention, with the source that supports it. */
export interface ApiReason {
  text: string;
  basis: ApiBasis;
}

export interface ApiAttention {
  /** Stable key: the rule and the subject. */
  key: string;
  /** What to open in the detail panel. */
  subjectId: string;
  domain: Domain;
  severity: Severity;
  headline: string;
  reasons: ApiReason[];
  /** Distinct kinds of evidence behind the item (the fusion count arrives in M6). */
  evidenceKinds: EvidenceKind[];
  /** When it happened, by the data's own time. */
  time: string;
  /** When Tesserae first saw it. Null when it came with the first load. */
  firstSeen: string | null;
  /** First seen after your last visit. */
  isNew: boolean;
  watched: boolean;
  /** The rule that raised it, as named on the Methods page. */
  rule: string;
  /** Items grouped under this one (for example several additions to one list). */
  children: { subjectId: string; label: string; detail: string | null; time: string }[];
  /** Your software it is in, each with the records and words that named it. Empty without a profile. */
  yours: ApiYours[];
}

/** One entry of your profile that an item names, and how: "The CVE record names vendor “JetBrains” and product “TeamCity”." */
export interface ApiYours {
  /** Software you run, a place, a country or a satellite you follow. */
  kind: ApiYoursKind;
  /** The entry as you chose it. */
  entry: string;
  entryId: string;
  why: string[];
}

export type ApiYoursKind = 'software' | 'place' | 'country' | 'satellite';

/** An entry of the software you run: a vendor and product as a source spells them, or a GitHub repository. */
export interface ApiProfileSoftware {
  id: string;
  kind: 'product' | 'repo';
  vendor: string | null;
  product: string | null;
  repo: string | null;
  label: string;
  addedAt: string;
  /** Held vulnerabilities it matches, by tier. */
  total: number;
  counts: Partial<Record<ApiTier, number>>;
  /** Other spellings the same records use, with how many of those records use each. Never joined for you. */
  alsoSpelled: ApiSoftwareSpelling[];
}

/** A vendor and product as the stored records spell them, with where and how often. */
export interface ApiSoftwareSpelling {
  kind: 'product' | 'repo';
  vendor: string | null;
  product: string | null;
  repo: string | null;
  label: string;
  /** Where the spelling was read: CVE record, CISA's exploited list, NVD, OSV. */
  sources: string[];
  /** Held vulnerabilities whose records use it. */
  records: number;
  added: boolean;
}

/** A place, country or satellite you follow, with the brief's items that concern it now. */
export interface ApiProfileInterest {
  id: string;
  kind: 'place' | 'country' | 'satellite';
  label: string;
  /** A place: its position (two decimals) and radius. */
  lat: number | null;
  lon: number | null;
  radiusKm: number | null;
  /** A country: its ISO 3166 alpha-2 code. */
  iso2: string | null;
  /** A satellite: its catalogue number. */
  norad: number | null;
  addedAt: string;
  /** The brief's items that concern it now, by level. */
  brief: { subjectId: string; headline: string; severity: Severity }[];
}

export interface ApiProfile {
  software: ApiProfileSoftware[];
  /** Held vulnerabilities in your software, by tier. */
  counts: Partial<Record<ApiTier, number>>;
  total: number;
  /** Places, countries and satellites you follow. */
  interests: ApiProfileInterest[];
  /** The radii a place may have, in km. */
  radii: number[];
  method: string[];
}

export interface ApiDomainPosture {
  domain: Domain;
  /** Null when no source for the domain has any data: "not assessed", never routine. */
  level: Severity | null;
  /** One sentence naming the level and what drives it. */
  sentence: string;
  drivers: { key: string; subjectId: string; headline: string; severity: Severity }[];
  basis: ApiBasis[];
  /** Plain notes on what the assessment could not see. */
  gaps: string[];
}

export interface ApiPosture {
  /** `sentence` is the posture in a few words; `detail` names what leads it. */
  overall: { level: Severity | null; sentence: string; detail: string | null; domains: Domain[] };
  domains: ApiDomainPosture[];
  /** The assessment is made as of each source's data; this is the newest of them. */
  asOf: string | null;
  sampleOnly: boolean;
}

export interface ApiAttentionList {
  items: ApiAttention[];
  /** Domains whose rules could not run, with why. The rest of the list stands. */
  failed: { domain: Domain; error: string }[];
  /** What a rule left out on purpose, and why: for example a pattern that points at the instrument. */
  notes: { domain: Domain; rule: string; text: string }[];
}

export interface ApiChange {
  id: number;
  at: string;
  subjectId: string;
  subjectKind: string;
  subjectLabel: string;
  domain: Domain;
  basis: ApiBasis;
  summary: string;
  significance: Severity;
  watched: boolean;
  /** The watched thing this change names, when the change is not about it directly: a leak-site claim or breach naming a watched domain. */
  via: string | null;
}

export interface ApiChanges {
  /** When you last looked. Null on a first visit. */
  since: string | null;
  /** When the journal begins: changes before it cannot be known. */
  journalStart: string | null;
  /** Changes at elevated significance or above, and every change to something you watch. */
  notable: ApiChange[];
  /** Routine changes, counted by source. */
  routine: { sourceId: string; sourceName: string; count: number; examples: ApiChange[] }[];
  total: number;
  sampleOnly: boolean;
}

export interface ApiUpcomingItem {
  key: string;
  subjectId: string | null;
  kind: 'launch' | 'forecast' | 'deadline';
  domain: Domain;
  /** Start of the item, by the data's own time. */
  time: string;
  /** How precisely the time is known, in the source's words ("Hour", "Day"). */
  timePrecision: string | null;
  title: string;
  detail: string | null;
  basis: ApiBasis;
}

export interface ApiUpcoming {
  from: string;
  to: string;
  items: ApiUpcomingItem[];
  failed: { domain: Domain; error: string }[];
}

export interface ApiTrend {
  key: string;
  domain: Domain;
  title: string;
  /** What one bar or point counts. */
  unit: string;
  /** "Weekly, last 26 weeks". */
  window: string;
  series: { start: string; value: number; partial: boolean }[];
  latest: { label: string; value: number } | null;
  /** A baseline from the same data, stated with its window. Null when the data cannot support one. */
  baseline: { label: string; value: number } | null;
  note: string | null;
  basis: ApiBasis;
  method: string;
}

export interface ApiTrends {
  trends: ApiTrend[];
  failed: { key: string; error: string }[];
}

/* ------------------------------------------------------------------ */
/* Items: anything that can open in the detail panel                   */
/* ------------------------------------------------------------------ */

/** `verbatim`: the source's own words, line breaks kept, shown as written. */
export type ApiFactFormat = 'text' | 'time' | 'date' | 'number' | 'percent' | 'url' | 'mono' | 'list' | 'paragraph' | 'verbatim';

export interface ApiFact {
  label: string;
  /** Null shows as "Not stated" (or the fact's own `missing` text): unknown is a value, never a blank. */
  value: string | number | string[] | null;
  format: ApiFactFormat;
  precision?: Precision;
  /** Digits after the point for numbers. */
  digits?: number;
  unit?: string;
  missing?: string;
  note?: string;
}

/** What one source says about the item. */
export interface ApiStatement {
  basis: ApiBasis;
  licence: string;
  /** Link to the record at the source, where it has one. */
  url: string | null;
  facts: ApiFact[];
}

export interface ApiItemLink {
  id: string;
  label: string | null;
  kind: string;
  relation: string;
  direction: 'out' | 'in';
  sourceId: string;
  time: string | null;
}

export interface ApiItem {
  id: string;
  kind: string;
  /** "Vulnerability", "Earthquake", "Satellite"… */
  kindLabel: string;
  label: string;
  /** One line under the title: the most important fact. */
  summary: string | null;
  severity: Severity | null;
  time: string | null;
  /** Set when the time is a calendar day the source gives without a time of day. */
  day?: true;
  /** Shown in place of the time when a time of day would claim too much: "1 to 31 Oct 2026". */
  when?: string;
  /** As the source reports it; `note` when the position stands for a wider area. */
  location: { lat: number; lon: number; note?: string } | null;
  statements: ApiStatement[];
  links: ApiItemLink[];
  journal: ApiChange[];
  watched: boolean;
  /** Attention rules that currently raise this item. */
  attention: { rule: string; severity: Severity; headline: string }[];
  /** For a vulnerability: its urgency tier, reasons and what is not assessed. */
  vuln?: ApiVulnDetail;
  /** For a satellite or other orbiting object: its elements and what follows from them. */
  orbit?: ApiOrbitDetail;
  /** For a group, campaign, piece of software, technique or threat actor: what links to what, by source. */
  threat?: ApiThreatDetail;
  /** For a fusion finding: every piece, with distances, offsets and base rates. */
  finding?: ApiFinding;
}

/* ------------------------------------------------------------------ */
/* Vulnerabilities                                                     */
/* ------------------------------------------------------------------ */

/** Urgency, not a score. Each tier has a named entry condition (see Methods). */
export type ApiTier = 'exploited' | 'weaponised' | 'likely' | 'watch' | 'routine' | 'not-assessed';

/**
 * How strong a piece of evidence is, strongest first: confirmed exploitation,
 * a government assessment, a maintained exploit framework, a maintained
 * scanner template, unverified public code, a model estimate, a severity score.
 */
export type ApiEvidenceGrade = 'confirmed' | 'assessed' | 'framework' | 'scanner' | 'public' | 'estimate' | 'score' | 'context';

export interface ApiVulnReason {
  text: string;
  grade: ApiEvidenceGrade;
  basis: ApiBasis;
}

export interface ApiVulnFacts {
  kevAdded: string | null;
  ransomware: boolean;
  epss: number | null;
  /** Change over about 30 days, only when the same model scored both days. */
  epssChange: number | null;
  cvss: number | null;
  /** The strongest exploit evidence held. */
  exploit: 'framework' | 'scanner' | 'public' | null;
  published: string | null;
}

export interface ApiVulnSummary {
  /** Entity ID, `cve:CVE-…`. */
  id: string;
  cveId: string;
  title: string;
  vendor: string | null;
  product: string | null;
  tier: ApiTier;
  /** Why it is in its tier, strongest first. */
  reasons: ApiVulnReason[];
  /** What could not be assessed from the data held. */
  gaps: string[];
  facts: ApiVulnFacts;
  /** Watched space software it affects. */
  space: { productId: string; product: string }[];
  /** The time the tier is sorted on: listing date, assessment date or publication. */
  time: string | null;
  /** Your software it is in. Empty without a profile. */
  yours: ApiYours[];
}

export interface ApiSpaceMatch {
  productId: string;
  product: string;
  key: 'osv-repo' | 'record-repo' | 'record-link' | 'record-product';
  /** How it was matched, in words. */
  keyLabel: string;
  basis: ApiBasis;
}

export interface ApiEpssHistory {
  points: { at: string; epss: number; percentile: number; model: string }[];
  /** Days the model changed: a jump there is the method, not the world. */
  breaks: { at: string; from: string; to: string; note: string }[];
  basis: ApiBasis;
}

export interface ApiVulnDetail extends ApiVulnSummary {
  /** Everything else the sources say, graded. */
  context: ApiVulnReason[];
  epssHistory: ApiEpssHistory | null;
  spaceMatches: ApiSpaceMatch[];
  /** Watched products whose keywords appear in the text: for manual review, never a match. */
  review: { productId: string; product: string }[];
}

export interface ApiTierInfo {
  tier: ApiTier;
  label: string;
  rule: string;
  count: number;
}

export interface ApiVulnList {
  tiers: ApiTierInfo[];
  /** Items matching the filters, before paging. */
  total: number;
  items: ApiVulnSummary[];
  sources: ApiBasis[];
}

export interface ApiVulnTrend {
  vuln: ApiVulnSummary;
  /** What moved, in words. */
  moved: string;
  at: string;
  basis: ApiBasis;
}

export interface ApiVendor {
  key: string;
  name: string;
  total: number;
  counts: Partial<Record<ApiTier, number>>;
  products: { name: string; count: number }[];
}

export interface ApiSpaceProduct {
  id: string;
  name: string;
  owner: string;
  segment: string;
  segmentLabel: string;
  role: string;
  repos: string[];
  total: number;
  counts: Partial<Record<ApiTier, number>>;
  newest: string | null;
}

export interface ApiSpaceSoftware {
  products: ApiSpaceProduct[];
  review: { cveId: string; products: string[] }[];
}

/* ------------------------------------------------------------------ */
/* Search and watches                                                  */
/* ------------------------------------------------------------------ */

export interface ApiSearchResult {
  id: string;
  kind: string;
  kindLabel: string;
  label: string;
  /** How many sources hold a claim about it. */
  sources: number;
  match: 'id' | 'name';
}

export interface ApiSearch {
  query: string;
  recognised: Recognised[];
  results: ApiSearchResult[];
  /** True when the query is an identifier that no source has said anything about. */
  unknownId: boolean;
}

export interface ApiWatch {
  subjectId: string;
  kind: string;
  label: string;
  addedAt: string;
  /** The newest journal entry about it. */
  latest: ApiChange | null;
}

export interface ApiWatches {
  watches: ApiWatch[];
}

/* ------------------------------------------------------------------ */
/* Alerts: standing rules over the change journal                      */
/* ------------------------------------------------------------------ */

export type ApiAlertRuleId = 'watched' | 'word' | 'exploited' | 'space-weather' | 'finding';

/** A standing rule as the Alerts screen and the Methods page show it: the same text the rule carries in code. */
export interface ApiAlertRule {
  id: ApiAlertRuleId;
  version: number;
  title: string;
  /** What it fires on, in one sentence. */
  fires: string;
  /** How it works, paragraph by paragraph. */
  method: string[];
  on: boolean;
  onByDefault: boolean;
  /** Why it is on or off when first installed. */
  why: string;
  /** Set when it is on but cannot fire: "No word is watched yet." */
  idle: string | null;
}

/** One change or finding an alert holds. */
export interface ApiAlertEntry {
  key: string;
  /** When the change was recorded: the time of the fetch that showed it. */
  at: string;
  subjectId: string;
  label: string;
  summary: string;
  significance: Severity;
  basis: ApiBasis;
}

/** What one rule found for one thing (a watched item, a word, a finding) within six hours. */
export interface ApiAlert {
  id: number;
  rule: { id: ApiAlertRuleId; version: number; title: string };
  /** What it is about: the watched item's name, the word, the finding's headline. */
  title: string;
  /** What opens in the detail panel for the alert as a whole, when one thing does. */
  subjectId: string | null;
  firstAt: string;
  lastAt: string;
  read: boolean;
  /** The highest significance among its entries. */
  level: Severity;
  entries: ApiAlertEntry[];
}

export interface ApiAlerts {
  /** Newest first, at most 100. */
  alerts: ApiAlert[];
  unread: number;
  rules: ApiAlertRule[];
  words: { word: string; addedAt: string }[];
  /** When the rules began to read the journal: nothing recorded before it alerts. Null until the first start. */
  since: string | null;
  /** When the rules last read it. */
  checkedAt: string | null;
  /** True when no source has been collected live: samples never alert. */
  sampleOnly: boolean;
}

/* ------------------------------------------------------------------ */
/* Methods                                                             */
/* ------------------------------------------------------------------ */

/** An attention rule as the Methods page shows it: the same text the rule carries in code. */
export interface ApiRuleMethod {
  id: string;
  domain: Domain;
  title: string;
  method: string[];
  sources: { id: string; name: string }[];
}

export interface ApiMethods {
  rules: ApiRuleMethod[];
  /** The vulnerability urgency tiers: each a named rule, highest first. */
  tiers: { tier: ApiTier; label: string; rule: string }[];
  /** How the tiers are worked out, paragraph by paragraph. */
  vulnMethod: string[];
  vulnSources: { id: string; name: string }[];
  /** How security headlines are matched to the things they name. */
  newsMethod: string[];
  newsSources: { id: string; name: string }[];
  /** The standing rules that raise alerts, and how they read the change journal. */
  alertRules: ApiAlertRule[];
  alertMethod: string[];
  /** How the software you run is matched and what it changes. */
  profileMethod: string[];
}

/* ------------------------------------------------------------------ */
/* Space: orbits, close approaches, re-entries, radio                  */
/* ------------------------------------------------------------------ */

/** The elements held for one object, and its orbit's shape at their epoch. */
export interface ApiElements {
  noradId: number;
  name: string;
  /** Epoch exactly as published: microseconds, UTC, no zone suffix. */
  epochText: string;
  /** Which download carried it: a group name or "conjunction-objects". */
  group: string;
  perigeeKm: number;
  apogeeKm: number;
  periodMin: number;
  inclinationDeg: number;
  eccentricity: number;
  /** The record in CCSDS OMM keywords, values as published apart from number formatting. */
  omm: [string, string][];
  /** Byte-exact two-line set, when the object is in a group published that way. */
  tle: [string, string] | null;
  /** Why SGP4 refuses these elements at their own epoch, if it does. */
  sgp4Error: string | null;
  basis: ApiBasis;
}

export interface ApiOrbitDetail {
  elements: ApiElements | null;
  /** Why there are no elements: decayed, or not in any group Tesserae downloads. */
  noElements: string | null;
  owner: { code: string; name: string | null } | null;
  radio: ApiRadioTarget | null;
  /** Close approaches involving this object, from CelesTrak and from Tesserae's own screening. */
  approaches: ApiSocratesApproach[];
  own: ApiOwnApproach[];
  coLocated: ApiCoLocated[];
}

/** One side of a predicted approach. */
export interface ApiApproachSide {
  noradId: number;
  name: string;
  /** CelesTrak's operational status code, where SOCRATES gives one. */
  status: string | null;
  /** The element-set epoch the prediction started from (to 0.001 day for SOCRATES). */
  elementsEpoch: string | null;
  /** Object type from the catalogue: PAY, R/B, DEB, UNK. */
  type: string | null;
}

/** Tesserae's own closest approach for a pair: time held to the microsecond, distances in km. */
export interface ApiOwnFigure {
  tca: string;
  missKm: number;
  speedKmS: number;
  radialKm: number;
  alongKm: number;
  crossKm: number;
  epochs: [string, string];
}

export interface ApiSocratesApproach {
  key: string;
  why: 'crewed' | 'watched' | 'radio' | 'closest';
  a: ApiApproachSide;
  b: ApiApproachSide;
  /** CelesTrak's closest-approach time, to the millisecond as published. */
  tca: string;
  rangeKm: number;
  speedKmS: number;
  /** Tesserae's own figure from the elements it holds, or which objects it lacks. */
  ours: ApiOwnFigure | null;
  oursMissing: number[];
}

export interface ApiOwnApproach extends ApiOwnFigure {
  key: string;
  primary: { noradId: number; name: string };
  secondary: { noradId: number; name: string; type: string | null };
  heightKm: number;
}

/** Objects that never separate: docked, berthed or flying in formation. */
export interface ApiCoLocated {
  primary: { noradId: number; name: string };
  secondary: { noradId: number; name: string; type: string | null };
  /** Largest separation over the first orbit of the window. */
  maxKm: number;
  /** Largest over the whole window: growth here is the published elements diverging, not motion. */
  driftKm: number;
  /** Does the satellite catalogue itself record the object as docked to this primary? */
  catalogueDocked: boolean;
}

export interface ApiScreening {
  status: 'ready' | 'running' | 'waiting' | 'no-elements' | 'failed';
  /** The window screened; it follows the elements, not the clock, once they are too old to look ahead. */
  window: { from: string; to: string } | null;
  windowNote: string | null;
  thresholdKm: number;
  primaries: { noradId: number; name: string }[];
  /** Element sets screened against. */
  held: number;
  /** How many passed the altitude filter and were stepped through the window. */
  stepped: number;
  failed: number;
  computedAt: string | null;
  durationMs: number | null;
  approaches: ApiOwnApproach[];
  coLocated: ApiCoLocated[];
  basis: ApiBasis | null;
  error: string | null;
  method: string[];
  gaps: string[];
}

export interface ApiApproaches {
  socrates: {
    basis: ApiBasis;
    /** The span of closest-approach times in the list. */
    window: { from: string; to: string } | null;
    rows: number;
    /** The bundled sample is a subset of the full list; it says what it kept. */
    subset: string | null;
    items: ApiSocratesApproach[];
  } | null;
  screening: ApiScreening;
}

/** Compact elements for every object held, for the globe. One array per object, in `fields` order. */
export interface ApiOrbitCatalog {
  basis: ApiBasis | null;
  catalogBasis: ApiBasis | null;
  count: number;
  fields: string[];
  rows: (string | number | null)[][];
  crewed: number[];
  radio: number[];
  watched: number[];
  /** CelesTrak's owner codes that appear in the rows, with their names. */
  owners: Record<string, string>;
  /** When the group downloads were obtained: where a sample's clock starts. */
  elementsObtained: string | null;
  /** What the catalogue does not hold, in a sentence. */
  notHeld: string;
}

export interface ApiReentry {
  noradId: number;
  name: string;
  type: string;
  owner: { code: string; name: string | null } | null;
  launchDate: string | null;
  decayDate: string;
}

export interface ApiLowOrbit {
  noradId: number;
  name: string;
  type: string | null;
  perigeeKm: number;
  apogeeKm: number;
  epochText: string;
}

export interface ApiReentries {
  basis: ApiBasis | null;
  /** Decay dates the catalogue records in this span. */
  window: { from: string; to: string } | null;
  recent: ApiReentry[];
  elementsBasis: ApiBasis | null;
  low: ApiLowOrbit[];
  lowNote: string;
}

/** One reason to believe a downlink frequency, strongest first: operator, then heard, then listed. */
export interface ApiFrequencyEvidence {
  kind: 'operator' | 'heard' | 'listed';
  by: string;
  url: string | null;
  said: string | null;
  /** The date the evidence carries: the operator's date, the latest reception, the listing's last edit. */
  date: string | null;
  checkedOn: string | null;
  /** Does this evidence say the downlink is in use? Null when it does not say. */
  inUse: boolean | null;
}

export interface ApiDownlink {
  hz: number;
  highHz: number | null;
  mode: string;
  use: string;
  /** The strongest evidence: what the frequency is ranked by. */
  rank: 'operator' | 'heard' | 'listed';
  /** What the strongest evidence says about use now. */
  inUse: boolean | null;
  inRtlSdrRange: boolean;
  evidence: ApiFrequencyEvidence[];
}

export interface ApiRadioTarget {
  noradId: number;
  name: string;
  geostationary: boolean;
  /** Tesserae's suggestion, labelled as one. */
  antenna: string;
  downlinks: ApiDownlink[];
  heard: { count: number; latest: string | null; stations: number } | null;
  elementsHeld: boolean;
  /** The element set held, for pass prediction in the browser. Null when none is held. */
  mean: ApiMeanElements | null;
}

/** Mean elements in the OMM keyword set, as SGP4 reads them (the orbit package's MeanElements). */
export interface ApiMeanElements {
  noradId: number;
  name: string;
  intlDes: string | null;
  epoch: string;
  epochText: string | null;
  meanMotion: number;
  eccentricity: number;
  inclination: number;
  raan: number;
  argPericenter: number;
  meanAnomaly: number;
  bstar: number;
  meanMotionDot: number;
  meanMotionDdot: number;
  elementSetNo: number | null;
  revAtEpoch: number | null;
}

export interface ApiRadio {
  targets: ApiRadioTarget[];
  /** When the element sets were obtained: a sample's clock starts here. */
  elementsObtained: string | null;
  rtlSdr: { lowHz: number; highHz: number };
  bases: ApiBasis[];
  notes: string[];
}

/* ------------------------------------------------------------------ */
/* Space weather and launches                                          */
/* ------------------------------------------------------------------ */

export type ApiScaleKey = 'G' | 'S' | 'R';

/** NOAA's own statement of what a scale level does, quoted word for word. */
export interface ApiScaleEffect {
  scale: ApiScaleKey;
  level: number;
  description: string;
  effects: { area: string; text: string }[];
  measure: string;
  frequency: string;
}

export interface ApiScaleNow {
  scale: ApiScaleKey;
  title: string;
  /** Null when NOAA states no level. */
  level: number | null;
  /** NOAA's word for it ("none", "minor"). */
  text: string | null;
  /** The highest level observed in the previous 24 hours. */
  yesterday: number | null;
  /** NOAA's stated effects for the level in force; null at level 0. */
  effect: ApiScaleEffect | null;
  /** The forecasters' reasoning for this scale, from the 3-day forecast. */
  rationale: string | null;
}

export interface ApiScaleForecastDay {
  date: string;
  g: { level: number | null; text: string | null };
  /** Percent chance of R1–R2 and of R3 or more. */
  rMinorPct: number | null;
  rMajorPct: number | null;
  /** Percent chance of S1 or more. */
  sPct: number | null;
}

export interface ApiSpaceAlert {
  id: string;
  issued: string;
  code: string | null;
  serial: string | null;
  headline: string;
  noaaScale: string | null;
  /** NOAA's "Potential Impacts" lines from the message itself, verbatim. */
  impacts: string[];
  message: string;
}

export interface ApiCondition {
  key: string;
  label: string;
  value: string;
  time: string | null;
  /** What the value means, against NOAA's thresholds where there is one. */
  note: string | null;
}

export interface ApiSpaceWeather {
  observedAt: string | null;
  scales: ApiScaleNow[];
  forecast: ApiScaleForecastDay[];
  forecastIssued: string | null;
  kp: ApiTrend | null;
  conditions: ApiCondition[];
  alerts: ApiSpaceAlert[];
  /** Days of messages shown, counted back from when the data was obtained. */
  alertDays: number;
  effects: { source: { name: string; url: string; readOn: string; licence: string }; levels: ApiScaleEffect[] };
  basis: ApiBasis | null;
}

export interface ApiLaunch {
  id: string;
  subjectId: string | null;
  name: string;
  net: string;
  netPrecision: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  status: { abbrev: string; name: string };
  provider: string | null;
  rocket: string | null;
  mission: { name: string | null; type: string | null; orbit: string | null; description: string | null };
  pad: { name: string | null; location: string | null; countryCode: string | null };
  lastUpdated: string | null;
}

export interface ApiLaunches {
  upcoming: ApiLaunch[];
  recent: ApiLaunch[];
  upcomingBasis: ApiBasis | null;
  recentBasis: ApiBasis | null;
  notes: string[];
}

/* ------------------------------------------------------------------ */
/* Threats: actors, software and techniques                            */
/* ------------------------------------------------------------------ */

export type ApiThreatType = 'group' | 'campaign' | 'malware' | 'tool' | 'technique' | 'tactic' | 'actor' | 'sparta';

export interface ApiThreatRef {
  name: string;
  url: string | null;
}

export interface ApiThreatRefTo {
  id: string;
  /** The identifier its owner gives it: G0016, T1059.001, CVE-…, or a MISP UUID. */
  officialId: string;
  label: string;
}

/** One link between two things, as one source states it. Never inferred from a shared name. */
export interface ApiThreatLink extends ApiThreatRefTo {
  type: ApiThreatType | 'vulnerability';
  /** The source's own words for this link, citation markers removed. Null where it gives none. */
  statement: string | null;
  /** The reports the source cites for this link. */
  refs: ApiThreatRef[];
  sourceId: string;
  /** Set where the source pointed at a revoked object and Tesserae followed it to its successor. */
  via?: ApiThreatRefTo;
  /** For a vulnerability: its urgency tier, where Tesserae holds the record. */
  tier?: ApiTier;
}

export interface ApiTechniqueGroup {
  /** Null for techniques that state no tactic. */
  tactic: ApiThreatRefTo | null;
  techniques: ApiThreatLink[];
}

export interface ApiThreatDetail {
  type: ApiThreatType;
  officialId: string;
  basis: ApiBasis;
  /** The ATT&CK release the object comes from. */
  release: string | null;
  status: 'current' | 'revoked' | 'deprecated';
  /** For a revoked object: what replaced it, followed to the end of the chain. */
  successor: ApiThreatRefTo | null;
  /** Objects that were revoked in favour of this one. */
  replaces: ApiThreatRefTo[];
  description: string;
  aliases: string[];
  parent: ApiThreatRefTo | null;
  subtechniques: ApiThreatRefTo[];
  tactics: ApiThreatRefTo[];
  platforms: string[];
  firstSeen: string | null;
  lastSeen: string | null;
  /** Groups and campaigns (and, where held, software) that use this. */
  usedBy: ApiThreatLink[];
  software: ApiThreatLink[];
  /** Techniques by tactic, in ATT&CK's order. A technique serving two tactics appears under both. */
  techniques: ApiTechniqueGroup[];
  /** Distinct techniques, however many tactics they serve. */
  techniqueCount: number;
  /** Vulnerabilities the source names in the text of a link, with that text. */
  vulnerabilities: ApiThreatLink[];
  /** Campaigns attributed to a group, or the group a campaign is attributed to. */
  campaigns: ApiThreatLink[];
  attributedTo: ApiThreatLink[];
  /** Links MISP's threat-actor galaxy states between its actors and ATT&CK. Each is MISP's statement; nothing is merged. */
  misp: ApiThreatLink[];
  /** Other things that share one of this one's names. Sharing a name is not evidence of being the same. */
  sameName: ApiThreatLink[];
  /** Stored headlines that use one of its names or its identifier, newest first, at most ten. Matched by name only. */
  news: ApiNewsHeadline[];
  /** All such headlines, however many are listed. */
  newsTotal: number;
  /** What the stored data cannot show, said plainly. */
  notes: string[];
}

/** A short entry for threat lists: a group, campaign or piece of software. */
export interface ApiThreatSummary extends ApiThreatRefTo {
  type: ApiThreatType;
  /** One line: why it is listed. */
  reason: string;
  techniqueCount: number;
  softwareCount: number;
  firstSeen: string | null;
  lastSeen: string | null;
  modified: string | null;
}

export interface ApiThreatLandscape {
  basis: ApiBasis | null;
  release: string | null;
  counts: { groups: number; campaigns: number; software: number; techniques: number; revoked: number; mispActors: number; sparta: number };
  /** Campaigns by the date ATT&CK says they were last seen, newest first. */
  recentCampaigns: ApiThreatSummary[];
  /** Groups and campaigns that use software named on a stored infrastructure list. */
  onInfrastructure: { software: ApiThreatRefTo; listed: number; listSource: string; users: ApiThreatSummary[] }[];
  /** Objects revoked or deprecated in the year to the stored release, newest first, with successors. */
  changed: { id: string; officialId: string; label: string; status: 'revoked' | 'deprecated'; successor: ApiThreatRefTo | null; modified: string | null }[];
  notes: string[];
}

/** Claims on ransomware and extortion leak sites, as one tracker recorded them. */
export interface ApiRansomware {
  basis: ApiBasis | null;
  total: number;
  groupCount: number;
  /** When the earliest and latest claims in the stored list were first seen. */
  from: string | null;
  to: string | null;
  /** Groups by number of claims, most first. */
  groups: { node: ApiNode; claims: number; latest: string }[];
  /** The newest claims. A victim named by a domain is defanged. */
  recent: { node: ApiNode; group: ApiNode; discovered: string }[];
  /** Claims first seen per UTC day. */
  trend: ApiTrend | null;
  notes: string[];
}

export interface ApiBreachRow {
  node: ApiNode;
  /** The breached service's domain, defanged for display. */
  domain: string | null;
  /** As the source states it: a date, often approximate. */
  breachDate: string | null;
  addedDate: string;
  /** Unique accounts in the source's copy. */
  pwnCount: number;
  dataClasses: string[];
  /** The source's own flags, in plain words: unverified, fabricated, spam list… */
  flags: string[];
}

export interface ApiBreaches {
  basis: ApiBasis | null;
  total: number;
  /** Added in the window to the newest addition, newest first. */
  recent: ApiBreachRow[];
  windowDays: number;
  /** The newest addition: the end of the window. */
  to: string | null;
  notes: string[];
}

/** Something a headline names, found by the pattern of its identifier or by one of its names. */
export interface ApiNewsMention {
  /** The words as the headline has them; an identifier may come from the feed's own summary instead. */
  text: string;
  how: 'identifier' | 'name';
  /**
   * Everything that carries this identifier or name. A name can belong to more than one
   * entry; sharing a name is not evidence of being the same, so none is chosen.
   */
  refs: { id: string; officialId: string; label: string; kind: string }[];
}

export interface ApiNewsItem {
  /** The stored event's ID. */
  id: string;
  sourceId: string;
  publisher: string;
  title: string;
  url: string | null;
  /** The publisher's own time, or when Tesserae first held it where the feed gives none. */
  time: string;
  dated: boolean;
  mentions: ApiNewsMention[];
}

export interface ApiNews {
  /** One per news feed that holds headlines. */
  basis: ApiBasis[];
  /** The window ends at the newest stored headline, not at the present. */
  from: string | null;
  to: string | null;
  windowDays: number;
  /** Headlines in the window, and how many of them name something Tesserae holds. */
  headlines: number;
  naming: number;
  /** Headlines in the window that name something, newest first. */
  items: ApiNewsItem[];
  notes: string[];
}

/** Internet health: country outages from IODA, and what is not yet shown, said plainly. */
export interface ApiInternetHealth {
  outages: {
    /** Held: IODA data is stored. Not held: none has been collected on this computer. */
    state: 'held' | 'not-held';
    basis: ApiBasis | null;
    /** Countries the outage rule raises, most serious first, as the brief lists them. */
    items: ApiAttention[];
    /** Country-level outage events stored, and the countries with one under way at the data time (any signal, any length). */
    countryEvents: number;
    countriesUnderWay: number;
    regionEvents: number;
    notes: string[];
  };
  /** Routing hijacks and leaks: not collected yet, and why. */
  routing: { state: 'not-collected'; text: string };
}

/** A headline that uses one of an entry's names or its identifier. */
export interface ApiNewsHeadline {
  id: string;
  sourceId: string;
  publisher: string;
  title: string;
  url: string | null;
  time: string;
  dated: boolean;
  /** The name or identifier the headline uses. */
  matched: string;
  how: 'identifier' | 'name';
  /** How many other entries carry the same name. */
  sharedWith: number;
}

/* ------------------------------------------------------------------ */
/* Investigate and pivot                                               */
/* ------------------------------------------------------------------ */

/** Anything a pivot can stand on. */
export interface ApiNode {
  id: string;
  kind: string;
  kindLabel: string;
  /** For display. An indicator (address, domain, URL) is always defanged here and never a link. */
  label: string;
  /** The identifier its owner gives it, where that differs from the label: S0154, AS45090. */
  officialId: string | null;
  indicator: boolean;
}

/**
 * How a link is made. Stated: a source says so. Mapped: Tesserae's own
 * table turns a source's wording into an identifier (Methods lists it).
 * Weak: shared context, such as a network, that many unrelated things share.
 */
export type ApiLinkStrength = 'stated' | 'mapped' | 'weak';

export interface ApiPivotEdge {
  node: ApiNode;
  /** The source's words for this link, or a plain account of how Tesserae made it. */
  statement: string | null;
  refs: ApiThreatRef[];
  basis: ApiBasis;
  strength: ApiLinkStrength;
  /** The object the source named, where Tesserae followed it to a successor or through another step. */
  via?: ApiThreatRefTo;
  /** A short figure that orders the list, explained: "on 7 lists". */
  detail?: string;
  tier?: ApiTier;
}

export interface ApiPivotGroup {
  key: string;
  title: string;
  /** How the link is made and how much it means. */
  note: string | null;
  strength: ApiLinkStrength;
  edges: ApiPivotEdge[];
  /** How many there are in all; `edges` holds the first of them. */
  total: number;
}

export interface ApiLookupService {
  sourceId: string;
  name: string;
  /** What the service learns from being asked. */
  learns: string;
  state: 'local-only' | 'available' | 'not-reachable';
}

export interface ApiLookupFact {
  label: string;
  value: string;
  /** Something the fact names that can be investigated in turn. */
  node: ApiNode | null;
}

/** A lookup service's answer, asked for by a person. Shown, never stored. */
export interface ApiLookupResult {
  sourceId: string;
  name: string;
  /** The resource as sent to the service, and nothing else. */
  asked: string;
  obtainedAt: string;
  /** The answer's own time: for routing data, the collectors' latest snapshot. */
  dataTime: string | null;
  summary: string;
  facts: ApiLookupFact[];
  /** The service's own messages, then what the answer does and does not mean. */
  notes: string[];
  refs: ApiThreatRef[];
  attribution: string;
  stored: false;
}

export interface ApiDossier {
  node: ApiNode;
  /** One sentence: what the stored sources say, most telling first. */
  verdict: string;
  /** Listed: a stored list names it. Known: sources describe it. Unlisted: nothing stored names it. Special: an address no public list can hold. */
  verdictLevel: 'listed' | 'known' | 'unlisted' | 'special' | 'unrecognised';
  statements: ApiStatement[];
  pivots: ApiPivotGroup[];
  /** Hosts the gateway refuses to contact while this is open. */
  guarded: string[];
  localOnly: boolean;
  /** Live name resolution is indirect contact with the suspect's name servers. Always off. */
  liveDns: false;
  lookups: ApiLookupService[];
  notes: string[];
}

export interface ApiInfraList {
  sourceId: string;
  basis: ApiBasis;
  /** What the list holds, in a few words. */
  what: string;
  count: number;
  /** What the stored copy leaves out, if it is a cut-down sample. */
  sampleNote: string | null;
}

export interface ApiInfraNetwork {
  node: ApiNode;
  c2: number;
  listed: number;
  /** Addresses the network announces, where Tesserae holds all its ranges. */
  addresses: number | null;
}

export interface ApiInfraSummary {
  lists: ApiInfraList[];
  /** Networks holding the most listed command-and-control hosts. */
  networks: ApiInfraNetwork[];
  /** Software the lists name, as Tesserae maps their labels. */
  families: { node: ApiNode; hosts: number; label: string }[];
  /** An address from the stored C2 list, to start an investigation from. */
  example: string | null;
  notes: string[];
}

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

/** Where a pinned item's facts came from, frozen at the pin. */
export interface ApiCaseProvenance {
  sourceId: string;
  sourceName: string;
  mode: ApiMode;
  dataTime: string | null;
  obtainedAt: string | null;
  /** The stored raw response the facts were parsed from. */
  rawSha256: string | null;
}

/** What the exchange formats need, frozen at the pin so an export shows what was pinned. */
export interface ApiCaseExchange {
  /** An ATT&CK object, by its own STIX ID. */
  attack?: { stixId: string; type: string; attackId: string; name: string; aliases: string[]; url: string | null; created: string | null; modified: string | null; description: string; revoked: boolean };
  /** A MISP threat actor, by its cluster UUID. */
  misp?: { uuid: string; name: string; synonyms: string[]; description: string };
  sparta?: { id: string; name: string };
  /** For an address: its network, as the stored routing data places it. */
  network?: { asn: number; name: string | null };
  asn?: { number: number; name: string | null };
  /** Software a list names for an indicator, as Tesserae maps the label (Methods). */
  mappedSoftware?: string[];
  /** ATT&CK relationships stated from this object, for links between pinned objects. */
  relationships?: { stixId: string; type: string; target: string; description: string | null; created: string | null; modified: string | null }[];
  /** A sanctions listing: the list, its own ID, what it lists and the names it gives. Never a date of birth, document number or address. */
  listing?: { list: string; listName: string; listId: string; subject: 'individual' | 'entity' | 'vessel' | 'aircraft'; name: string; aliases: string[]; imo: string[]; url: string | null };
  /** A company in GLEIF's register, by its LEI. */
  company?: { lei: string; name: string; nameLatin: string | null; jurisdiction: string | null; status: string | null };
  /** A digital-currency address, with the currency codes the lists that name it give. */
  wallet?: { address: string; currencies: string[] };
  /** A ship, by the numbers that identify it, and the names the lists give it. */
  vessel?: { imo: string | null; mmsi: string | null; names: string[] };
}

export interface ApiCaseSnapshot {
  label: string;
  kindLabel: string;
  /** One line, as Tesserae said it when the item was pinned. */
  summary: string | null;
  /** For an address, domain or URL: whether a stored list named it when pinned. */
  listed: boolean | null;
  provenance: ApiCaseProvenance[];
  /** What each source said, as it was shown when pinned. */
  statements: ApiStatement[];
  exchange: ApiCaseExchange;
}

export type ApiCaseCarry = 'object' | 'note';

export interface ApiCaseItem {
  subjectId: string;
  kind: string;
  note: string;
  pinnedAt: string;
  snapshot: ApiCaseSnapshot;
  /**
   * How each exchange format carries it: as its own kind of object, or, where
   * the format has none for this kind (a satellite, a launch), as a note
   * (STIX) or an annotation (MISP) that gives its identifier and sources.
   */
  exports: { stix: ApiCaseCarry; misp: ApiCaseCarry };
}

export interface ApiCaseSummary {
  id: string;
  title: string;
  items: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApiCase extends ApiCaseSummary {
  /** Markdown, as written. */
  notes: string;
  pinned: ApiCaseItem[];
}

/* ------------------------------------------------------------------ */
/* Map                                                                 */
/* ------------------------------------------------------------------ */

export type ApiMapLayerId = 'findings' | 'quakes' | 'hazards' | 'hazards-year' | 'violence' | 'conflict' | 'hotspots' | 'gnss' | 'gnss-live' | 'spoofing' | 'military' | 'military-live' | 'ships' | 'ship-stops' | 'radiation' | 'rfi' | 'clouds' | 'launches' | 'launch-hazards' | 'sea-hazards' | 'airspace' | 'outages' | 'c2';

/**
 * The picture a mark is drawn with: what the thing is, so it can be told
 * without the key. Chosen from the source's own type for it, never guessed
 * from its words.
 */
export type ApiMapSymbol =
  | ApiMapRaisedKind
  | 'fighting' | 'assault' | 'news'
  | 'spoofing' | 'anchor' | 'launch' | 'missile' | 'mine' | 'attack-at-sea' | 'closed' | 'no-fly' | 'server' | 'cloud';

/** What a layer is and how it is built: fixed, so the layer list draws before any data arrives. */
export interface ApiMapLayerInfo {
  id: ApiMapLayerId;
  title: string;
  /** What it shows in a few everyday words, for the key under the map: "GPS interference". */
  plain: string;
  domain: Domain;
  /**
   * Points are placed by coordinates; areas are drawn as the shapes their
   * source gives or writes; countries are shaded whole; cells are the
   * equal-area grid cells a share was counted in, shaded by it; an image is
   * a picture on a latitude and longitude grid, drawn under everything else.
   * Only one country layer is shown at a time.
   */
  kind: 'points' | 'areas' | 'countries' | 'cells' | 'image';
  /** How it is drawn: a picture at a place, shaded cells, shaded countries, or an area by its outline (solid, dashed or dotted). */
  glyph: 'symbol' | 'hex' | 'fill' | 'outline-solid' | 'outline-dashed' | 'outline-dotted';
  /** The picture that stands for it, in the lists and on its marks. */
  symbol: ApiMapSymbol;
  defaultOn: boolean;
  /** How the time window applies to it. */
  timing: ApiMapLayerWindow['by'];
  /** What one mark means. */
  mark: string;
  /** How its size or shade is read, if it varies. */
  scale: string | null;
  method: string[];
  sources: { id: string; name: string }[];
}

/** One thing behind a mark: an event, a launch, an address. */
export interface ApiMapMember {
  id: string;
  label: string;
  detail: string | null;
  time: string | null;
  /** Opens in the detail panel. */
  open: string | null;
  /** Or a link inside Tesserae, such as a dossier. Never a link to the thing itself. */
  href: string | null;
}

export interface ApiMapPoint {
  id: string;
  lat: number;
  lon: number;
  label: string;
  detail: string | null;
  time: string | null;
  /** 0 to 1, from the layer's scale. */
  size: number;
  /** Its own picture, where it differs from the layer's; null for a plain dot: nothing out of the ordinary there. */
  symbol?: ApiMapSymbol | null;
  /** The way it is moving, degrees clockwise from north, as broadcast: it is then drawn pointing that way. */
  heading?: number;
  /** A few words drawn beside it where there is room: "M5.6". */
  tag?: string;
  /** Minor for its layer: a small dot until the map is zoomed in. */
  minor?: boolean;
  /**
   * How precisely the source placed it: at a point, at a point standing for
   * a wider area (a flood, a region), or only at a country's centre.
   */
  placed: 'point' | 'area' | 'country';
  /** Set when the brief raises it, at the brief's severity. */
  severity: Severity | null;
  /** For something that lasts, such as a flood: when it ended, or null while it goes on. Absent for a moment. */
  until?: string | null;
  /** Opens in the detail panel when the mark is one thing. */
  open: string | null;
  /** When the mark stands for several things at one place. */
  members: ApiMapMember[];
  /** Counts and measures behind the mark, in words. */
  facts: { label: string; value: string }[];
  /**
   * The sources this mark came from, by ID, where its layer reads several
   * and not all of them made it: a finding's pieces, a ship's own lists.
   * Absent where every source of the layer applies.
   */
  sources?: string[];
  /** A finding's pieces, each where its source places it: drawn when the finding is chosen. */
  evidence?: ApiMapEvidence[];
}

/** One piece of a finding, where its source places it. */
export interface ApiMapEvidence {
  role: 'anchor' | 'support';
  kind: EvidenceKind;
  /** False when it adds no kind of its own. */
  counted: boolean;
  label: string;
  lat: number;
  lon: number;
  /** From the anchor, rounded; null for the anchor itself. */
  distanceKm: number | null;
  sourceId: string;
}

/** GeoJSON geometry, longitude first, in degrees. Edges are great circles. */
export type ApiGeometry =
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiPoint'; coordinates: [number, number][] };

/** A shape on the map: an area, a track, a circle or a few positions, with the words it came from. */
export interface ApiMapArea {
  id: string;
  /** The one source this area comes from. */
  sourceId: string;
  label: string;
  /** What and where, in a line. */
  detail: string | null;
  /** When it was issued. */
  time: string | null;
  /** In force from and until, where the source states exact times. */
  from: string | null;
  until: string | null;
  /** The times it applies, as the source writes them, where it gives no exact times. */
  when: string | null;
  shape: 'area' | 'track' | 'circle' | 'points';
  /** Its own picture, where it differs from the layer's. */
  symbol?: ApiMapSymbol;
  geometry: ApiGeometry;
  /**
   * Published: a shape the source itself publishes. Read from text: a shape
   * Tesserae read from coordinates in the source's text, to be checked
   * against the words beside it. Chosen: an area you chose, such as one
   * sampled for GNSS interference.
   */
  drawn: 'published' | 'read-from-text' | 'chosen';
  /** The words the shape was read from, or the source's own text for it. */
  words: string;
  /** Further facts the source states, as label and value. */
  facts: { label: string; value: string }[];
  severity: Severity | null;
  /** Opens in the detail panel. */
  open: string | null;
  /** The source's own page for it. */
  url: string | null;
}

export interface ApiMapCountry {
  iso2: string;
  name: string;
  value: number;
  /** Shade step, 1 to the layer's number of steps; null when a severity colours it. */
  step: number | null;
  severity: Severity | null;
  label: string;
  detail: string | null;
  members: ApiMapMember[];
  /** Members not listed. */
  more: number;
  /** Other countries its source counts with it, shaded alike: UCDP codes Gaza and the West Bank to Israel. */
  with?: string[];
  /** In a layer of points: the one mark that stands for the country until the map is zoomed in to its places. */
  mark?: ApiMapCountryMark;
}

/** One mark for a whole country's count, standing at its largest place. */
export interface ApiMapCountryMark {
  symbol: ApiMapSymbol;
  lat: number;
  lon: number;
  /** Its next largest places, apart from one another, longitude first: where it stands when the first is under something graver. */
  others: [number, number][];
  /** 0 to 1, from the layer's scale. */
  size: number;
  /** What its label says beside the country's name: "~6,200 killed, Oct". */
  says: string;
  /** Every place counted: west, south, east, north. */
  bounds: [number, number, number, number];
  /** At one of its places, or, where its source placed none closer than the country, at the country's middle. */
  placed: 'point' | 'country';
}

/** One grid cell a share was counted in, drawn as its own shape. */
export interface ApiMapCell {
  /** The cell's own index in its grid (H3). */
  id: string;
  /** Its corners, longitude first, in degrees. */
  boundary: [number, number][];
  /** Its centre. */
  lat: number;
  lon: number;
  /** Shade step, 1 to the layer's number of steps. */
  step: number;
  label: string;
  detail: string | null;
  facts: { label: string; value: string }[];
  /** The same place and day on another public map, to compare: a link out, nothing fetched. */
  compare: { label: string; url: string } | null;
}

export interface ApiMapLayer {
  id: ApiMapLayerId;
  /** Shown: marks to draw. Empty: data held, nothing in the window. Not held: no data on this computer. Failed: building it broke. */
  state: 'shown' | 'empty' | 'not-held' | 'failed';
  /** Every source the layer reads, each with its own data time. */
  bases: ApiBasis[];
  /** One sentence: how many, of what, over what time. */
  summary: string;
  points: ApiMapPoint[];
  areas: ApiMapArea[];
  countries: ApiMapCountry[];
  cells: ApiMapCell[];
  /**
   * Where a cell layer has data at all, drawn faintly under its cells, so
   * that blank reads as no data rather than nothing found.
   */
  coverage: ApiGeometry | null;
  /** What the tint means, and what blank means, in the layer's own terms: for the legend. */
  coverageLabel: string | null;
  /** The shade steps of a count or share, for the legend; label words a step that is not a plain count. */
  steps: { step: number; from: number; to: number | null; label?: string }[] | null;
  /** An image layer's picture. */
  image: ApiMapImage | null;
  notes: string[];
  /** What the time window did to this layer; null when it was built with no window. */
  window?: ApiMapLayerWindow | null;
}

/**
 * A picture laid on the map: codes on a latitude and longitude grid, which
 * the browser shades and reprojects. Only infrared brightness temperature
 * for now.
 */
export interface ApiMapImage {
  url: string;
  /** Centre of the first pixel, and the step, degrees; rows run south. */
  lon0: number;
  lat0: number;
  step: number;
  width: number;
  height: number;
  /** 0 is no data; 1 to `codes` run from minK to maxK in equal steps of stepK. */
  coding: { minK: number; maxK: number; codes: number; stepK: number };
  /** Each satellite's part: what it is, where it sits, when it scanned, and its navigation, for bestView. */
  parts: { sourceId: string; satellite: string; position: string; subsatelliteLon: number; scanStart: string; scanEnd: string; mode: ApiMode; nav: GeoNavigation }[];
  /** No point is taken from further than this from straight below a satellite, degrees. */
  maxZenith: number;
  /** The share of the Earth's surface with data, 0 to 1. */
  coverage: number;
  /** What blank means, in words. */
  gap: string;
}

/** An area sampled for recent GNSS interference. */
export interface ApiGnssArea {
  name: string;
  lat: number;
  lon: number;
  /** Nautical miles, as the adsb.lol API takes it. */
  radiusNm: number;
}

/** The areas the live GNSS layer samples, and what that costs. */
export interface ApiGnssAreas {
  areas: ApiGnssArea[];
  /** False while the built-in hot spots are used. */
  chosen: boolean;
  defaults: ApiGnssArea[];
  maxAreas: number;
  minRadiusNm: number;
  maxRadiusNm: number;
  /** Requests a day at the current areas: snapshots per run, runs a day, areas. */
  requestsPerDay: number;
  /** adsb.lol's stated allowance per address a day, shared with anything else on this network that uses it. */
  dailyAllowance: number;
  /** How often a run starts and what one run is. */
  runEverySeconds: number;
  snapshots: number;
  snapshotIntervalSeconds: number;
  /** True when this server never collects, so nothing is sampled. */
  offline: boolean;
}

export interface ApiMapLayers {
  layers: ApiMapLayerInfo[];
  basemap: { asOf: string; notes: string[] };
}

/**
 * Something the brief raises that has a place on the map. The map draws
 * these first and loudest, numbered in the brief's order, whichever layers
 * are on.
 */
/** What kind of thing a raised item is: it chooses the icon on the map. */
export type ApiMapRaisedKind = 'outage' | 'quake' | 'flood' | 'storm' | 'volcano' | 'drought' | 'fire' | 'hazard' | 'ship' | 'gnss' | 'radar' | 'aircraft' | 'radiation' | 'radio' | 'explosion' | 'finding';

export interface ApiMapRaised {
  /** Its number on the map: 1 is the brief's first. */
  n: number;
  /** The brief item's subject; it opens in the detail panel. */
  subjectId: string;
  severity: Severity;
  /** The layer that draws it, and its mark there, so choosing it selects that mark. */
  layer: ApiMapLayerId;
  mark: { kind: 'point' | 'area' | 'country'; id: string };
  /** Where the source places it. A country has no position here: the map puts its number on the country. */
  lat: number | null;
  lon: number | null;
  iso2: string | null;
  /** What it is: the mark's own label. */
  what: string;
  /** The rule's title, or the kind of event. */
  short: string;
  kind: ApiMapRaisedKind;
  /** What it is in two to four words, for its label on the map: "Internet outage", "M5.8 earthquake". */
  tag: string;
  /** Where in a few words, for its label: "Tunisia", "34 km ESE of Erciş, Turkey", "near Al Fujayrah". */
  at: string | null;
  /** The country, sea or region alone, for the headline: "Turkey". */
  region: string | null;
  /** How long it has lasted, for something that goes on: "13 days", "11 h, ended". */
  lasted: string | null;
  /** Where, in words, when the label does not already say it. */
  where: string | null;
  /** Where, from the bundled place names; null for a country, which the label names. */
  near: ApiPlaceWords | null;
  time: string | null;
  /** The kinds of evidence behind it, in words: "signals + financial". */
  basis: string | null;
  /** The brief's own headline. */
  headline: string;
  /** First seen by Tesserae in the 24 hours before now, from live data: a stored sample never counts as new. */
  isNew: boolean;
}

/** A mark held near a spot on the map (map audit, item 19). */
export interface ApiMapNearItem {
  layer: ApiMapLayerId;
  kind: 'point' | 'cell' | 'area' | 'country';
  id: string;
  label: string;
  time: string | null;
  /** From the spot to the mark, or to a cell's middle or an area's nearest corner, in whole kilometres; 0 inside a cell, an area or a country. */
  km: number;
  severity: Severity | null;
}

/** One layer's marks near the spot, counted in full though only the nearest are listed. */
export interface ApiMapNearLayer {
  layer: ApiMapLayerId;
  title: string;
  n: number;
  nearestKm: number;
  /** The sources the layer reads, by name. */
  sources: string[];
  /** Every source behind the layer shows a stored sample. */
  sample: boolean;
}

/** What is held near a spot, across every layer and all held time, whether a layer is on or not. Stored data only. */
export interface ApiMapNear {
  lat: number;
  lon: number;
  /** How far round the spot was looked at. */
  km: number;
  /** Where the spot is, in words. */
  near: ApiPlaceWords | null;
  /** The nearest few of each layer, nearest first. */
  items: ApiMapNearItem[];
  /** The layers with anything near, nearest first. */
  layers: ApiMapNearLayer[];
  /** Marks in reach placed only to a country's middle: left out, as their position is not where they happened. */
  countryPlaced: number;
  /** Layers with nothing held to look in, or that could not be built. */
  notRead: { layer: ApiMapLayerId; title: string; why: 'not-held' | 'failed' }[];
  /** When the layers looked in were read. */
  readAt: string;
}

/** How far back the map looks: the last 24 hours, 7 days or 30 days, or everything held. */
export type ApiMapWindowId = '24h' | '7d' | '30d' | 'all';

/** The time window the map's layers are shown for. */
export interface ApiMapWindow {
  id: ApiMapWindowId;
  /** "7 days". */
  label: string;
  /** Where it starts; null for everything held. */
  from: string | null;
  /** Where it ends: now, or, when every source shows a stored sample, the newest data held. */
  to: string;
  anchored: 'now' | 'newest-held';
}

/**
 * How the window applies to a layer. By item: each mark by its own time.
 * By period: each mark by the time it lasted, so one still going on is
 * kept. As a whole: the layer is one day, hour, scan or list, kept or left
 * out whole by its data time. Upcoming: what is due, which the window does
 * not limit.
 */
export interface ApiMapLayerWindow {
  by: 'item' | 'period' | 'whole' | 'latest' | 'upcoming';
  /** Marks held before the window was applied. */
  held: number;
  /** Marks left out because they are older than the window. */
  older: number;
  /** The newest time it holds: a whole layer's data time, or its newest mark's. */
  newest: string | null;
  /** What the window did, in a sentence; null when it changed nothing. */
  note: string | null;
  /** Its newest day held is older than the window and is drawn all the same: wherever it shows, its date is said. */
  dated?: boolean;
}

export interface ApiMapOverview {
  window: ApiMapWindow;
  raised: ApiMapRaised[];
  /** Raised in the brief with no mark on the map, in the brief's order: a vulnerability, a close approach. */
  offMap: { subjectId: string; headline: string; domain: Domain; severity: Severity }[];
  /** The busiest activity the brief did not raise, grouped and named, for the layers that have any in the window. */
  busiest: ApiMapBusy[];
  /** How the groups are made, in sentences. */
  busiestMethod: string[];
}

/**
 * Where a position is, in words, from the bundled Natural Earth names: the
 * most important town within 50 km, and the country whose land holds it or
 * the sea around it.
 */
export interface ApiPlaceWords {
  /** In a line: "near Amman, Jordan", "Gulf of Oman, off Al Fujayrah", "North Sea", "at sea". */
  words: string;
  /** For a sentence: "near Amman", "off Al Fujayrah", "in the North Sea", "in Myanmar", "at sea". */
  short: string;
  /** The country whose land holds it (de facto, at 1:50m), or the marine area around it. */
  area: string | null;
  areaKind: 'country' | 'sea' | null;
  town: { name: string; country: string; km: number } | null;
}

/**
 * The busiest activity not raised by the brief: a group of the strongest
 * marks of one layer, named and counted in the data colour. It says where
 * the activity is, never that something is wrong.
 */
export interface ApiMapBusy {
  /** The layer and its strongest mark: unique on the map. */
  id: string;
  layer: ApiMapLayerId;
  /** Its place in its layer: 1 is the largest. */
  rank: number;
  /** Where, in a few words: "Baltic Sea", "near Moscow". */
  name: string;
  /** Where, in full: "Baltic Sea", "near Moscow, Russia". */
  place: string;
  count: number;
  /** The count with its unit: "104 cells", "10 aircraft". */
  amount: string;
  /** The picture beside its name. */
  symbol: ApiMapSymbol;
  /** What is going on there, in the fewest everyday words, for its label on the map: "GPS interference", "~6,200 killed, Oct". */
  says: string;
  /** What is counted: "cells where over 10% of aircraft reported their position accuracy dropping". */
  what: string;
  /** Other countries and seas the group reaches, with their cells: "Finland 21, Lithuania 14 and 6 more". Null for one place. */
  also: string | null;
  /** Where its label goes. */
  lat: number;
  lon: number;
  /** West, south, east, north, in degrees: what to show to see the whole group. */
  bounds: [number, number, number, number];
  /** The day or time its data is from. */
  time: string | null;
  /** Its strongest mark, or its country, to select. */
  mark: { kind: 'point' | 'cell' | 'country'; id: string };
}

/** The bundled Natural Earth names, for the map: [name, iso2, lon, lat, minZoom, rank] and [name, kind, lon, lat, minZoom, rank, west, south, east, north]. */
export interface ApiMapNames {
  note: string;
  countries: [string, string | null, number, number, number, number][];
  seas: [string, string, number, number, number, number, number, number, number, number][];
}

/** Natural Earth's towns: [name, lat, lon, rank, minZoom, country, other spellings joined by |]. */
export interface ApiMapTowns {
  note: string;
  towns: [string, number, number, number, number, string, string | null][];
}

/* ------------------------------------------------------------------ */
/* Countries and the Geo screen                                        */
/* ------------------------------------------------------------------ */

export type ApiCountryFactId = 'ucdp' | 'gdelt' | 'hazards' | 'quakes' | 'outages' | 'gnss' | 'spoofing' | 'sanctions' | 'c2' | 'actors' | 'launches' | 'objects';

/** One thing a source says about a country, counted by the source's own country coding. */
export interface ApiCountryFact {
  id: ApiCountryFactId;
  domain: Domain;
  title: string;
  /** Shown: something to report. None: the source is held and says nothing about this country. Not held, or failed: the source's own state. */
  state: 'shown' | 'none' | 'not-held' | 'failed';
  /** One sentence: the figure and its period, or why there is none. */
  summary: string;
  /** Short labelled figures. */
  figures: { label: string; value: string }[];
  /** A few of the records behind it, largest or newest first. */
  items: { id: string; label: string; detail: string | null; time: string | null; open: string | null; href: string | null }[];
  /** How many records there are beyond the items shown. */
  more: number;
  /** How the source's coding and the places it gives disagree, and other limits. */
  notes: string[];
  /** How it is counted, in a sentence or two. */
  method: string;
  bases: ApiBasis[];
  /** Where to see more. */
  link: { label: string; to: string } | null;
}

export interface ApiCountry {
  iso2: string;
  iso3: string;
  name: string;
  /** One or two sentences on what stands out, or that nothing does. */
  lead: string;
  /** Items the brief raises that the same attribution places here. */
  raised: ApiAttention[];
  /** Breakaway and disputed areas whose Natural Earth note names this country. */
  disputed: { name: string; note: string }[];
  facts: ApiCountryFact[];
  /** The basemap's date and what its borders mean. */
  basemap: { asOf: string; note: string };
}

export interface ApiGeoCountry {
  iso2: string;
  name: string;
  /** One per kind of signal that has something for it, in the kinds' order. */
  signals: { id: ApiCountryFactId; label: string; value: number; text: string }[];
}

/** One kind of signal across countries: what it counts, over what period, and where it counts most. */
export interface ApiGeoKind {
  id: ApiCountryFactId;
  label: string;
  /** What a value counts, in words: "events", "cells over 10%". */
  unit: string;
  /** How the leaders are ordered. */
  orderedBy: string;
  period: string;
  state: ApiCountryFact['state'];
  /** How many countries have something. */
  countries: number;
  /** The countries where it counts most, in order. `measure` is what they are ordered by (deaths, cells over 10%, aircraft), for drawing. */
  leaders: { iso2: string; name: string; value: number; measure: number; text: string }[];
  bases: ApiBasis[];
}

export interface ApiSanctionsPanel {
  lists: {
    sourceId: string;
    name: string;
    /** Entries the list holds. */
    entries: number;
    /** Of those, entries that name a country the tables place. */
    placed: number;
    basis: ApiBasis;
    /** Set when the entries held are a stored sample: what it holds. */
    sampleNote: string | null;
    /** A bundled sample: part of the list, with no individuals. A local-only list's sample is the whole list. */
    subset: boolean;
    /** Listings dated in the 90 days before the list's own date, newest first (the UK, EU and UN date listings; OFAC's list does not). */
    recent: { id: string; label: string; detail: string; time: string }[];
    recentCount: number | null;
  }[];
  /** Countries the lists name most, by address or nationality, and ships by flag. */
  countries: { iso2: string; name: string; named: number; flagged: number; byList: { sourceId: string; named: number; flagged: number }[] }[];
  notes: string[];
}

export interface ApiGeoOverview {
  lead: string;
  /** Each kind of signal, with the countries where it counts most. Never ranked against each other. */
  kinds: ApiGeoKind[];
  /** Every country with at least one signal, by name. */
  countries: ApiGeoCountry[];
  /** Every country on the basemap, by name: each has a page. */
  index: { iso2: string; name: string }[];
  sanctions: ApiSanctionsPanel;
  notes: string[];
}

/* ------------------------------------------------------------------ */
/* Fusion                                                              */
/* ------------------------------------------------------------------ */

/** Fixed wording: two independent kinds, or three or more. One kind alone is not a finding. */
export type ApiCorroboration = 'corroborated' | 'well-corroborated';

/** One piece of a finding: the anchor that started it, or a piece that supports it. */
export interface ApiFusionPiece {
  role: 'anchor' | 'support';
  kind: EvidenceKind;
  /** False when it adds no kind: the anchor's kind again, or derived from another piece. */
  counted: boolean;
  /** Why it is not counted, when it is not. */
  notCounted: string | null;
  label: string;
  detail: string | null;
  /** What opens in the detail panel, when there is something to open. */
  subjectId: string | null;
  /** The original record at its source, when it has a page. */
  url: string | null;
  basis: ApiBasis;
  time: string;
  /** From the anchor: kilometres, rounded; null for the anchor itself. */
  distanceKm: number | null;
  /** Seconds from the anchor's time, negative before it; null for the anchor itself. */
  offsetSeconds: number | null;
  /** When the offset alone would mislead, the timing in words ("on 15 Dec 2026, while the warning was in force"). */
  timing: string | null;
  /** What this piece was judged against, in words. */
  baseRate: string | null;
  location: { lat: number; lon: number } | null;
  /** A few of the records behind a count, with links to the original reports. */
  examples: { label: string; url: string | null; time: string }[];
}

export interface ApiFinding {
  /** `finding:<rule>:<anchor id>`: also the subject ID for the detail panel. */
  id: string;
  corroboration: ApiCorroboration;
  /** "Corroborated (2 kinds)". */
  label: string;
  /** The independent kinds counted, the anchor's first. */
  kinds: EvidenceKind[];
  headline: string;
  /** The rule's fixed sentence: "consistent with", never "caused by". */
  says: string;
  time: string;
  location: { lat: number; lon: number };
  place: string | null;
  rule: { id: string; version: number; title: string };
  pieces: ApiFusionPiece[];
  notes: string[];
}

export interface ApiFusionRule {
  id: string;
  version: number;
  title: string;
  anchor: string;
  supports: { kind: EvidenceKind; text: string }[];
  says: string;
  method: string[];
}

/** Why anchors made no finding, per rule. */
export interface ApiFusionExamined {
  rule: string;
  title: string;
  anchors: number;
  findings: number;
  /** Grouped, commonest first. */
  reasons: { text: string; count: number }[];
  /** The anchors that made none, newest first, at most 20, each with every reason. */
  without: { label: string; subjectId: string | null; time: string; reasons: string[] }[];
  /** When the rule had nothing to examine, why, in plain words. */
  idle?: string | null;
}

export interface ApiFindings {
  findings: ApiFinding[];
  examined: ApiFusionExamined[];
  /** What could not be judged with the data held, in plain words. */
  notes: string[];
  rules: ApiFusionRule[];
  bases: ApiBasis[];
}

/** A documented past event, or a control, run through the rules from captured data. */
export interface ApiReplay {
  id: string;
  title: string;
  /** What happened, as documented, with the reference. */
  summary: string;
  reference: { label: string; url: string };
  time: string;
  place: string;
  control: boolean;
  /** The kinds a finding should count, or null for a control that should make none. */
  expected: EvidenceKind[] | null;
  findings: ApiFinding[];
  /** For anchors that made no finding: why. */
  examined: ApiFusionExamined[];
  /** Expected and produced agree. */
  passed: boolean;
  /** Where each piece of captured data came from. */
  provenance: { sourceId: string; sourceName: string; text: string; url: string | null }[];
}

export interface ApiReplays {
  replays: ApiReplay[];
  notes: string[];
}

/* ------------------------------------------------------------------ */
/* Imagery                                                             */
/* ------------------------------------------------------------------ */

/** One stored scan: a greyscale PNG of 8-bit brightness-temperature codes. */
export interface ApiImageryFrame {
  /** The stored body's SHA-256: the image never changes under it. */
  id: string;
  url: string;
  scanStart: string;
  scanEnd: string;
  mode: ApiMode;
}

export interface ApiImageryStats {
  minK: number;
  maxK: number;
  meanK: number;
  pixels: number;
}

/** The newest image from one geostationary satellite, with the scans held for a loop. */
export interface ApiImagerySatellite {
  sourceId: string;
  /** Where it is parked: GOES-East, GOES-West, Himawari. */
  position: string;
  satellite: string;
  provider: string;
  band: number;
  wavelengthUm: number;
  /** Pixel size below the satellite, km, as stored. */
  km: number;
  /** The satellite's own longitude. */
  subsatelliteLon: number;
  /** Its own latitude, where its position is stated (Meteosat); null where it is taken to stand on the equator. */
  subsatelliteLat: number | null;
  /** What its provider calls the channel shown: "Band 13", "Channel 9". */
  channelLabel: string;
  /** GOES and Himawari scan from north to south, Meteosat from south to north. */
  scanDirection: 'north to south' | 'south to north';
  nav: GeoNavigation;
  /** 0 is no data; 1 to `codes` run from minK to maxK in equal steps. */
  coding: { minK: number; maxK: number; codes: number; stepK: number };
  basis: ApiBasis;
  latest: ApiImageryFrame;
  /** Every scan held, oldest first; the newest is `latest`. */
  frames: ApiImageryFrame[];
  /** How often a scan is fetched while collecting, seconds (30 minutes; Meteosat's hourly scan, an hour), and how many are kept for the loop. */
  fetchEverySeconds: number;
  keeps: number;
  /** The pixels kept on the Earth in the newest scan, at the satellite's own resolution (2 km, 3 km for Meteosat). */
  earth: ApiImageryStats;
  credit: string;
  notes: string[];
}

/**
 * The held satellites' newest scans on one latitude and longitude grid:
 * each point takes the satellite that sees it most directly, within
 * `maxZenith` degrees of straight down (bestView in @tesserae/core).
 */
export interface ApiImageryMosaic {
  url: string;
  /** Centre of the first pixel, and the step, degrees; rows run south. */
  lon0: number;
  lat0: number;
  step: number;
  width: number;
  height: number;
  maxZenith: number;
  /** The satellites used, in the order bestView is given them: sourceId values of `satellites`. */
  from: string[];
}

export interface ApiImagery {
  satellites: ApiImagerySatellite[];
  /** Imagery sources with nothing held, and why. */
  missing: { sourceId: string; name: string; reason: string }[];
  mosaic: ApiImageryMosaic | null;
  /** Where no satellite held here sees, in words. */
  gap: string;
  /** How to read the images: what the temperature means, its limits. */
  notes: string[];
}

/** Sentinel-2 view widths, in km as named: 5.12, 10.24 and 20.48 km across, all 512 pixels. */
export type ApiLookKm = 5 | 10 | 20;

/** One Sentinel-2 pass over a place, as its scene classification saw the view. */
export interface ApiLookScene {
  id: string;
  satellite: string;
  tile: string;
  /** When the satellite crossed the tile, UTC. */
  time: string;
  product: string;
  baseline: string | null;
  /** Share of the whole tile with data (ESA's figure). */
  tileData: number;
  /** Share of the view with data. */
  data: number;
  /** Share of what was seen under cloud, thin cirrus or cloud shadow. */
  obscured: number;
  cloud: number;
  cirrus: number;
  shadow: number;
  snow: number;
  /** Data over at least 98% of the view, and at most 5% of it obscured. */
  clear: boolean;
}

/** A picture made for one pass: where it lies, so a pointer can be read. */
export interface ApiLookView {
  scene: string;
  km: ApiLookKm;
  /** The PNG, served by this app. */
  url: string;
  size: number;
  pixelM: number;
  epsg: number;
  originX: number;
  originY: number;
  /** The place, in the picture's pixels from its top-left corner. */
  placePx: { x: number; y: number };
  /** True north is this many degrees anticlockwise of straight up. */
  convergence: number;
  /** Share of the picture with no data. */
  noData: number;
  /** Bytes read from the archive for it. */
  bytesRead: number;
}

/**
 * Why a pass is shown. At a time: the newest clear pass before it, the first
 * pass after it that saw the place (whatever the classification says: smoke
 * is often classified as cloud), and the first clear pass after if later.
 * Without a time: the newest clear pass and the clear one before it.
 */
export type ApiLookRole = 'before' | 'after' | 'clear-after' | 'newest' | 'earlier';

export interface ApiLookPick {
  role: ApiLookRole;
  scene: string;
  /** Whether the pass is clear over the view; a pick that is not stands in for want of a clear one, or is the first pass after. */
  clear: boolean;
  view: ApiLookView | null;
}

/** A place seen by Sentinel-2: the passes read and the two chosen. */
export interface ApiLook {
  place: { lat: number; lon: number };
  /** The time the look is about (a finding's); null for the newest. */
  at: string | null;
  km: ApiLookKm;
  /** What is being looked at, where known: a replay's or finding's title. */
  title: string | null;
  mode: ApiMode;
  /** Stored with a replay: which one. */
  stored: { replayId: string; capturedAt: string } | null;
  tile: string | null;
  /** Passes read, newest first. */
  scenes: ApiLookScene[];
  /** Passes listed in the months looked at but not read, because a clear one was found first. */
  unread: number;
  /** The passes shown, in time order. */
  picks: ApiLookPick[];
  /** Widths that can be shown: every width live, only those stored otherwise. */
  widths: ApiLookKm[];
  obtainedAt: string;
  requests: number;
  bytesRead: number;
  /** Why there is nothing to show, in words; null when there is. */
  missing: string | null;
  notes: string[];
  credit: string;
}

/** A stored look, for the list of examples. */
export interface ApiLookStored {
  replayId: string;
  title: string;
  place: { lat: number; lon: number };
  placeName: string;
  at: string;
  km: ApiLookKm;
  /** The picture after the event, for a thumbnail. */
  thumbnail: string | null;
}

/** The looks stored with the replays, and whether the archive can be asked now. */
export interface ApiLooks {
  stored: ApiLookStored[];
  live: 'available' | 'local-only' | 'offline';
  /** What the archive's host learns from a live look. */
  learns: string;
}

/** A geostationary infrared scan read at a place: what stood over it. */
export interface ApiCloudReading {
  satellite: string;
  /** Where it is parked: Meteosat 45.5° E, GOES-East. */
  position: string;
  scanStart: string;
  scanEnd: string;
  /** When the satellite scanned the place's line, where the file states it; else null. */
  sensedAt: string | null;
  /** The provider's file it was read from. */
  file: string;
  /** The pixel the place falls in, kelvin; null for no data. */
  placeK: number | null;
  /** The coldest pixel over the place: along the line away from the satellite where cloud above it is drawn. */
  overK: number | null;
  overKm: number;
  /** The coldest and warmest within aroundKm of the place, for context. */
  around: { minK: number; maxK: number; km: number } | null;
  zenith: number;
  shift10Km: number;
  kind: 'very-cold' | 'cold' | 'cool' | 'warm' | 'no-data';
  /** What the reading says, in words. */
  says: string;
  /** The picture cut around the place (a stored infrared image), the place's pixel in it, and its pixel size below the satellite. */
  image: string;
  pixel: { col: number; row: number };
  width: number;
  height: number;
  km: number;
  credit: string;
}

/** One pass of a thermal satellite over the place. */
export interface ApiCloudPass {
  satellite: string;
  /** The granule that held the place: six minutes of scanning. */
  granule: string;
  from: string;
  to: string;
  /** Did it see hotspots within withinKm? 'between': hotspots were seen before and after it that day, and which passes saw them is not kept. */
  saw: 'hotspots' | 'none' | 'between';
  hotspots: number;
  /** The finding's own pass: its first hotspots. */
  finding: boolean;
  /** Where it saw none within withinKm: the hotspots it saw farther out, within the reading's surroundings (aroundKm), and the nearest of them. */
  farther: { count: number; nearestKm: number; time: string } | null;
  reading: ApiCloudReading | null;
  /** Minutes from the pass to the scan of the place (negative: the scan came first). */
  scanMinutes: number | null;
  says: string;
}

/** Cloud at a finding's place: each pass of the thermal satellites in the day before its first hotspots, and what stood over the place. */
export interface ApiCloudAtPlace {
  replayId: string | null;
  title: string;
  placeName: string;
  place: { lat: number; lon: number };
  /** The finding's first hotspots. */
  findingTime: string;
  from: string;
  to: string;
  withinKm: number;
  passes: ApiCloudPass[];
  /** One line for the finding's panel. */
  summary: string;
  notes: string[];
  credits: string[];
  capturedAt: string | null;
}

/** The cloud readings stored with the replays. */
export interface ApiCloudStored {
  replayId: string;
  title: string;
  placeName: string;
  findingTime: string;
  summary: string;
}

/** Where a pass came from: your own receiver's folder, or the bundled sample (someone else's pass). */
export type ApiReceiverOrigin = 'own' | 'sample';

/** How a receiver pass sits on the map. */
export interface ApiReceiverPlacement {
  /**
   * checked: placed by SatDump's stored settings, then moved to line its
   * coastlines up with the map's, both halves of the pass agreeing.
   * stored: SatDump's stored settings only, the coastline check unsettled.
   * none: not placed (the picture is shown as received).
   */
  method: 'checked' | 'stored' | 'none';
  /** In words: how it was placed and how far off it may be. */
  words: string;
  /** Where the coastlines sat from the map's before any move, km (north and east positive). Null when not measured. */
  offsetKm: { north: number; east: number } | null;
  /** The two halves' offsets, km, when measured. */
  halvesKm: { north: number; east: number }[];
  /** Correlation of the picture's near-infrared with land, as placed and at the best offset. */
  correlation: { unshifted: number; best: number } | null;
  /** Why the check did not settle, in words. */
  unsettled: string | null;
}

/** One pass in the list. */
export interface ApiReceiverPassSummary {
  id: string;
  origin: ApiReceiverOrigin;
  /** The output folder's name (relative to your folder for your own). */
  folder: string;
  /** The satellite as SatDump names it, and as people write it. */
  satelliteCode: string;
  satellite: string;
  instrument: string;
  /** First and last line with a time, UTC. Null when none can be read. */
  start: string | null;
  end: string | null;
  channels: string[];
  /** Whether it carries what placing needs: times, orbital elements and SatDump's scanner settings. */
  placeable: boolean;
  /** Why the pass cannot be shown, in words. */
  problem: string | null;
}

/** A picture of a pass that can be asked for: a composite of channels, or one channel. */
export interface ApiReceiverShow {
  key: string;
  label: string;
  /** What it shows, in words. */
  hint: string;
}

/** A receiver pass, drawn north-up on a local grid. */
export interface ApiReceiverPass extends ApiReceiverPassSummary {
  shows: ApiReceiverShow[];
  /** The placed picture: a north-up grid, `cellKm` square cells; null when not placed. */
  view: {
    width: number;
    height: number;
    cellKm: number;
    /** Grid: lat = latMax − row·res; lon = lonMin + col·res/kx (wrapped to ±180°), at cell centres row + 0.5, col + 0.5. */
    lonMin: number;
    latMax: number;
    res: number;
    kx: number;
    /** Picture line at every `step`th cell (base64 of little-endian 16-bit numbers, 65535 where none), for the time under the pointer. */
    lines: { step: number; width: number; height: number; data: string };
    /** Country outlines over the view, as an SVG path in cell units. */
    outlines: string;
  } | null;
  /** The picture as received, before placing: width and lines (half size). */
  raw: { width: number; height: number; scale: number };
  /** Time of the first line of each block of the picture, seconds after `start` (null where SatDump's filter dropped it), and the time between lines. */
  timing: { blockS: (number | null)[]; linesPerBlock: number; lineS: number };
  /** Outline of the ground seen, for a small map: rings of [lon, lat], one per unbroken stretch. */
  footprint: [number, number][][];
  /** Blocks of lines with a time on every channel, of all blocks SatDump wrote. */
  blocks: { timed: number; total: number; gaps: number };
  /** Orbital elements carried with the pass: their epoch, and age at the pass, days. */
  elements: { epoch: string; ageDays: number; norad: number } | null;
  placed: ApiReceiverPlacement;
  credit: string;
  notes: string[];
}

/** Your receiver's folder and the passes in it. */
export interface ApiReceiver {
  folder: {
    /** unset: no folder named; ok: read; missing or unreadable: named but cannot be read. */
    state: 'unset' | 'ok' | 'missing' | 'unreadable';
    /** The folder's own name (not its full path). */
    name: string | null;
    message: string;
  };
  passes: ApiReceiverPassSummary[];
  /** Passes found beyond the number listed. */
  more: number;
  notes: string[];
}
