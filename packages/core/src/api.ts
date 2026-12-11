/**
 * Shapes the server sends and the web app reads. One definition for both,
 * so a field cannot mean one thing on one side and another on the other.
 */
import type { Domain, EvidenceKind, Mode, Redistribution, SourceStatus } from './schema';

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
  stale: boolean;
  halted: string | null;
  endpoints: ApiEndpoint[];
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
