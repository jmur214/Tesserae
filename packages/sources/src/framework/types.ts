import type { Domain, EvidenceKind, Severity, SourceManifest } from '@tesserae/core';
import type { EgressRequest, SocketRead } from './egress';

export type BodyFormat = 'json' | 'ndjson' | 'csv' | 'xml' | 'text' | 'zip' | 'png';

/**
 * Where a source keeps a credential it renews itself, such as a sign-in
 * that is replaced each time it is renewed. In the app this is user.db's
 * settings; nothing here is logged, exported or stored with a sample.
 */
export interface SecretKeeper {
  get(name: string): string | null;
  set(name: string, value: string): void;
}

export interface FetchContext {
  /** Current time from the app clock. */
  now: Date;
  /** Read a key from the environment. Never logged. */
  secret(name: string): string | undefined;
  /** Present when the caller can keep a renewed credential; a source that needs one refuses to renew without it. */
  keeper?: SecretKeeper;
  /** Fetch a small text resource through the egress gateway (for two-step endpoints). */
  fetchText(url: string): Promise<string>;
}

export interface Endpoint {
  /** Short stable name. Used in sample file names and the run ledger. */
  name: string;
  /** What this endpoint gives, in plain words. Shown on the Sources page. */
  description: string;
  /**
   * The URL to fetch. `{ENV_NAME}` placeholders are filled from the
   * environment at fetch time and replaced with `{ENV_NAME}` again in
   * anything stored or logged.
   */
  url: string | ((ctx: FetchContext) => Promise<string> | string);
  format: BodyFormat;
  /** Sample file name inside the source's sample folder. */
  sample: string;
  headers?: Record<string, string>;
  /** True when an empty result is normal (for example, no alerts in force). */
  mayBeEmpty?: boolean;
  /**
   * The newest record must be no older than this, relative to the capture
   * time. Catches a source that returns oldest-first by default.
   */
  newestWithinSeconds?: number;
  /**
   * The page size asked for, set only where one page should hold everything.
   * A full page means records were cut off, and the run is flagged.
   */
  pageLimit?: number;
  /** Forecasts and schedules: records dated after the fetch are expected. */
  mayContainFuture?: boolean;
  /**
   * The fewest records a healthy response holds. A list that still serves
   * a valid file but has quietly stopped growing (as Feodo Tracker did, with
   * five rows) is flagged rather than shown as complete.
   */
  minRecords?: number;
  /** Share of records that may fail validation before the run is flagged. */
  rejectTolerance?: number;
  /** Not fetched by the scheduler: only by `capture`. */
  captureOnly?: boolean;
  /**
   * Set when this endpoint's shape fixture is written by hand and must never
   * be made from a local sample: says why. Shaping keeps dates and short
   * codes, which in some lists are personal (dates of birth, document numbers).
   */
  constructedShape?: string;
  /**
   * Takes about this long by design, because its requests are spaced out
   * (snapshots minutes apart). The scheduler runs it alongside other jobs
   * instead of holding them up.
   */
  runsForSeconds?: number;
  /**
   * Set when the response carries no time of its own and none can be read
   * from its records: says why. The app then shows only when it was
   * obtained, with this reason, and never invents a data time.
   */
  undated?: string;
  /**
   * The data is meant to be this old (an earlier day's file, kept for
   * comparison). Staleness is judged after allowing for it.
   */
  expectedAgeSeconds?: number;
  /** Fetch less often than the source's cadence, for heavy endpoints. */
  fetchEverySeconds?: number;
  /**
   * The records are one per UTC day (each with a `day`, YYYY-MM-DD) and are
   * kept for `keepDays` days back from the newest, not replaced by the next
   * fetch. A day is replaced only by a fetch that holds at least as much of
   * it, as `size` measures: the files called "24h" hold two days, the older
   * whole and the newer still filling.
   */
  byDay?: { keepDays: number; size(record: unknown): number };
  /**
   * Keep the bodies of only this many newest fetches; older ones are deleted
   * from the raw store, and their runs stay in the ledger with the hash of
   * what was received. For heavy bodies, such as images.
   */
  keepBodies?: number;
  /**
   * For a sample made of several requests (for example one file per
   * advisory). Fetches through the gateway and says what it fetched.
   */
  assemble?(ctx: AssembleContext): Promise<Assembled>;
  /**
   * Reduce a body too large to commit to a recorded subset. Applied only to
   * bundled samples; local samples keep everything. The subset must still
   * parse, and it says what it kept and from what.
   */
  bundleSubset?(body: Uint8Array, ctx: SubsetContext): Subset | null;
}

export interface AssembleContext extends FetchContext {
  fetchBytes(url: string): Promise<Uint8Array>;
  /**
   * Any request through the gateway, for a source that must sign in or
   * start a job (POST) before it can fetch. Its body and headers are sent,
   * never stored or logged.
   */
  request(url: string, init: EgressRequest): Promise<{ status: number; headers: Record<string, string>; body: Uint8Array }>;
  /**
   * Read a body too large to hold (gigabytes) as it arrives, through the
   * same gateway. The endpoint reduces it and keeps only what it needs.
   */
  streamBytes(url: string): Promise<StreamedBody>;
  /**
   * Read a WebSocket through the same gateway (Bluesky's public post
   * stream). Each message is handed over as it arrives; returning 'stop'
   * closes it. Nothing is ever sent on it.
   */
  readSocket(url: string, onMessage: (data: string) => 'stop' | void, opts?: { timeoutMs?: number }): Promise<SocketRead>;
  /**
   * For an endpoint kept by day: the record held for a day, when the
   * collector holds one, so a fetch can add to it instead of reading the
   * whole day again. Absent when capturing a sample.
   */
  heldDay?(day: string): unknown;
  /**
   * CVE IDs worth a request each, for endpoints that fetch per
   * vulnerability: the space-software watchlist, the pinned test cases and
   * the heads of the urgent tiers (see recordsWanted in the analysis).
   */
  interest: CveInterest;
  /**
   * For an endpoint that reads one UTC day: an earlier day (YYYY-MM-DD) to
   * read instead of its usual one, when capturing history by hand. The
   * collector never sets it.
   */
  pastDay?: string;
  /**
   * Set when capturing a sample for the repository. An endpoint whose
   * newest data may not be shared yet (Meteosat's, until it is an hour old)
   * reads the newest that may. The collector never sets it.
   */
  forRepository?: boolean;
}

/** An area you choose for live sampling of aircraft navigation accuracy: a circle, as the adsb.lol API takes one. */
export interface GnssArea {
  name: string;
  lat: number;
  lon: number;
  /** Nautical miles; the API takes at most 250. */
  radiusNm: number;
}

export interface CveInterest {
  focus: ReadonlySet<string>;
  /** The areas you chose for live GNSS sampling, for the endpoint that samples them. */
  areas?: readonly GnssArea[];
  /**
   * Catalogue numbers worth a request each: objects CelesTrak's
   * close-approach list puts near the crewed stations, the radio satellites
   * or a watched object, whose elements no group download includes. In
   * priority order; the endpoint takes only the first few.
   */
  objects?: readonly number[];
  /**
   * Moments worth reading Bluesky's stream round: strong earthquakes of the
   * last 36 hours, from the catalogue held.
   */
  moments?: readonly PostMoment[];
  /**
   * Company identifiers the held sanctions lists state, for GLEIF's
   * register: LEIs, SWIFT/BIC codes, and register numbers with the country
   * of the register.
   */
  companies?: readonly CompanyKey[];
}

/** A company identifier to look up: joined only by these, never by name. */
export interface CompanyKey {
  /** lei: a Legal Entity Identifier; bic: a SWIFT/BIC code; register: a number in a national company register. */
  type: 'lei' | 'bic' | 'register';
  value: string;
  /** ISO 3166-1 alpha-2 of the register, for register numbers; a number with no country is never looked up. */
  country: string | null;
}

/** A moment to read the post stream round, and what it is. */
export interface PostMoment {
  time: string;
  label: string;
}

export interface StreamedBody {
  body: AsyncIterable<Uint8Array>;
  /** Content-Length, when the server states it. */
  bytes: number | null;
  /** The final URL, a signed redirect target shown without its signature. */
  url: string;
  lastModified: string | null;
}

export interface Assembled {
  body: Uint8Array;
  /** Defaults to a zip of the parts. */
  contentType?: string;
  /** The base URL the parts came from. */
  url: string;
  notes: string;
}

export interface SubsetContext {
  /** CVE IDs other bundled samples mention, kept so the samples join up. */
  keepCves: ReadonlySet<string>;
  /** IPv4 addresses other bundled samples list, kept so the samples join up. */
  keepIps?: ReadonlySet<string>;
  /**
   * Addresses whose whole network is kept, not just the range holding them,
   * so the network's size can be stated offline.
   */
  keepNetworksOf?: ReadonlySet<string>;
}

export interface Subset {
  body: Uint8Array;
  kept: string;
  original: string;
}

export interface Rejected {
  index: number;
  reason: string;
}

export interface ParseResult<R = unknown> {
  records: R[];
  rejected: Rejected[];
  /**
   * The data's own time for this response: its generation time if it
   * states one, otherwise its newest record. Never the fetch time.
   */
  dataTime: string | null;
  /** Timestamp of the newest record, for the recency check. */
  newest: string | null;
  /** The source's own record count, where it publishes one. */
  sourceTotal?: number | null;
}

export interface ParseContext {
  /** The time the response was obtained. */
  obtainedAt: Date;
  /** The server's Last-Modified time, for files that carry no timestamp of their own. */
  lastModified: Date | null;
}

export interface SourceModule<R = unknown> {
  manifest: SourceManifest;
  endpoints: Endpoint[];
  parse(endpoint: string, body: Uint8Array, ctx: ParseContext): ParseResult<R>;
  /** Turn parsed records into entities, claims and events. Absent: the source only feeds its endpoint state. */
  normalise?(endpoint: string, records: R[], ctx: NormaliseContext): Normalised;
  /**
   * Decide which differences are worth journaling, in plain words. Called for
   * a claim or event this source has stated before (`before` set) or is
   * stating for the first time (`before` null). Returns [] for noise.
   * For a claim, `before` and `after` are claim bodies; for an event, the
   * body plus its `title`, `time` and `endTime`.
   */
  compare?(subject: Subject, before: Record<string, unknown> | null, after: Record<string, unknown>, ctx: NormaliseContext): JournalNote[];
}

/* ------------------------------------------------------------------ */
/* Normalised output                                                   */
/* ------------------------------------------------------------------ */

export interface NormaliseContext {
  obtainedAt: Date;
  /** The response's own data time. */
  dataTime: string | null;
}

/** What one source says about one entity, keyed by the entity's official ID. */
export interface EntityClaim {
  /** `kind:value`, built with entityId() from @tesserae/core. */
  id: string;
  kind: string;
  /** Display name. Never used to merge. */
  label: string;
  /**
   * Which source's label wins when several name the same entity: higher
   * wins. 1 is a bare identifier, 2 a name from a secondary source, 3 the
   * authoritative name (for example the catalogue's own).
   */
  labelRank: 1 | 2 | 3;
  /** Extra words to find the entity by: vendor, product, country. */
  searchTerms?: string[];
  /** The record's own time, where it has one; otherwise the response's. */
  dataTime: string | null;
  body: Record<string, unknown>;
}

export interface EventRecord {
  /** `event:<source>:<the source's own event ID>` */
  id: string;
  /** earthquake, hazard, outage, alert, report, conflict… */
  type: string;
  domain: Domain;
  /** Defaults to the source's evidence kind. */
  evidenceKind?: EvidenceKind;
  time: string;
  endTime: string | null;
  title: string;
  location: { lat: number; lon: number } | null;
  /** Entities the event is about, by ID (CVEs mentioned, the country affected). */
  entities: string[];
  body: Record<string, unknown>;
}

export interface Normalised {
  entities: EntityClaim[];
  events: EventRecord[];
  /** Relations between entities or events, attributed to this source. */
  links: { from: string; relation: string; to: string }[];
  /**
   * The response lists every event still under way, so a stored open event
   * it no longer lists has ended (at its body's `lastSeen`).
   */
  complete?: boolean;
}

export type Subject = { kind: 'entity'; id: string; entityKind: string } | { kind: 'event'; id: string; type: string };

/** One journal line: what changed, in plain words, and how much it matters. */
export interface JournalNote {
  /** `added`, `removed`, or the field that changed. */
  field: string;
  before?: unknown;
  after?: unknown;
  summary: string;
  significance: Severity;
}
