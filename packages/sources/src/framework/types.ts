import type { SourceManifest } from '@tesserae/core';

export type BodyFormat = 'json' | 'ndjson' | 'csv' | 'xml' | 'text' | 'zip';

export interface FetchContext {
  /** Current time from the app clock. */
  now: Date;
  /** Read a key from the environment. Never logged. */
  secret(name: string): string | undefined;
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
  /** Share of records that may fail validation before the run is flagged. */
  rejectTolerance?: number;
  /** Not fetched by the scheduler: only by `capture`. */
  captureOnly?: boolean;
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
}

export interface Assembled {
  body: Uint8Array;
  /** The base URL the parts came from. */
  url: string;
  notes: string;
}

export interface SubsetContext {
  /** CVE IDs other bundled samples mention, kept so the samples join up. */
  keepCves: ReadonlySet<string>;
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
}
