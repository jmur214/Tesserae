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
