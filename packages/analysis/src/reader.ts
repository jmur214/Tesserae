/**
 * What the analysis reads. The server implements this over its stores; the
 * rules never touch a database, so they can be tested against real samples
 * loaded any way at all.
 */
import type { ApiBasis, ApiMode, Domain, EvidenceKind, Severity } from '@tesserae/core';

export interface SourceInfo {
  id: string;
  name: string;
  provider: string;
  domains: Domain[];
  evidenceKind: EvidenceKind;
  licence: string;
  mode: ApiMode;
  dataTime: string | null;
  /** The data time is a calendar day, not a moment. */
  dataDay?: boolean;
  obtainedAt: string | null;
  stale: boolean;
}

export interface EndpointState<R> {
  records: R[];
  mode: 'live' | 'sample';
  dataTime: string | null;
  obtainedAt: string;
  stale: boolean;
  /** The time range the records cover, where it is known exactly: a replay's query states it. */
  covers?: { from: string; to: string };
}

/** One record of an endpoint kept one per UTC day (see Endpoint.byDay), oldest first. */
export interface DayRecord<R> {
  day: string;
  mode: 'live' | 'sample';
  obtainedAt: string;
  /** Changes whenever the record does, and differs between stores: what is derived from a record is cached by it. */
  version: string;
  /** Read on demand: a day's record can be large. */
  record(): R;
}

export interface Claim<T> {
  entityId: string;
  label: string;
  sourceId: string;
  dataTime: string | null;
  obtainedAt: string | null;
  mode: 'live' | 'sample' | null;
  body: T;
}

export interface StoredEvent<T> {
  id: string;
  sourceId: string;
  type: string;
  domain: Domain;
  evidenceKind: EvidenceKind;
  time: string;
  endTime: string | null;
  title: string;
  location: { lat: number; lon: number } | null;
  entities: string[];
  body: T;
  /** When Tesserae first saw it; null if it came with an endpoint's first load. */
  firstSeen: string | null;
  mode: 'live' | 'sample' | null;
}

export interface JournalEntry {
  id: number;
  at: string;
  subjectId: string;
  subjectKind: string;
  subjectLabel: string;
  domain: Domain;
  sourceId: string;
  mode: 'live' | 'sample';
  field: string;
  /** The new value as journaled (JSON), when the source states one. */
  after?: string | null;
  summary: string;
  significance: Severity;
}

export interface IntelReader {
  sources(): SourceInfo[];
  source(id: string): SourceInfo | null;
  /** The latest state of one endpoint: its parsed records, as stored. */
  endpoint<R>(sourceId: string, endpoint: string): EndpointState<R> | null;
  claims<T>(sourceId: string): Claim<T>[];
  claim<T>(entityId: string, sourceId: string): Claim<T> | null;
  events<T>(sourceId: string, opts?: { type?: string; since?: string }): StoredEvent<T>[];
  /**
   * Events of one source in a box round a place (at least `km` each way) and
   * a time range, from inclusive, to exclusive. Optional: for stores too
   * large to load whole; callers filter what `events` returns otherwise.
   */
  eventsNear?<T>(sourceId: string, opts: { lat: number; lon: number; km: number; from: string; to: string; type?: string }): StoredEvent<T>[];
  /** Events of one source in a time range as bare points (time and place): for counting many places at once. Optional. */
  eventPoints?(sourceId: string, opts: { from: string; to: string; type?: string }): { time: string; lat: number; lon: number }[];
  /** The records an endpoint keeps one per UTC day, oldest first. Optional: empty where none are kept. */
  days?<R>(sourceId: string, endpoint: string): DayRecord<R>[];
  /** Changes whenever the data held changes: lets a heavy derived view be computed once per change. Optional. */
  cacheKey?(): string;
  /** How many events one source holds in a time range, and the first and last of their times. Optional, as `eventsNear`. */
  eventStats?(sourceId: string, opts?: { from?: string; to?: string; type?: string }): { count: number; first: string | null; last: string | null };
  /** IDs of events and entities that link to `id`, with the stating source. */
  linksTo(id: string, relation?: string): { fromId: string; sourceId: string }[];
  /** The first time any data was stored at all. */
  journalStart(): string | null;
  journal(opts: { since: string | null; limit?: number }): JournalEntry[];
  /** First journal sighting of a subject, for novelty. */
  firstNoted(subjectId: string): string | null;
}

export function basisOf(src: SourceInfo, override?: { dataTime?: string | null; obtainedAt?: string | null; stale?: boolean }): ApiBasis {
  return {
    sourceId: src.id,
    sourceName: src.name,
    mode: src.mode,
    dataTime: override?.dataTime !== undefined ? override.dataTime : src.dataTime,
    ...(src.dataDay ? { day: true as const } : {}),
    obtainedAt: override?.obtainedAt !== undefined ? override.obtainedAt : src.obtainedAt,
    stale: override?.stale ?? src.stale,
  };
}
