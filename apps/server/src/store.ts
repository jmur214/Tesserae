/** Reads and writes for the run ledger, raw store and endpoint state. */
import { sha256, type CheckFailure } from '@tesserae/sources';
import type { DB } from './db';

export type StoredMode = 'live' | 'sample';
export type Outcome = 'ok' | 'flagged' | 'failed';

export interface RunInput {
  sourceId: string;
  endpoint: string;
  mode: StoredMode;
  startedAt: string;
  finishedAt: string;
  outcome: Outcome;
  httpStatus?: number | null;
  records?: number;
  rejected?: number;
  sourceTotal?: number | null;
  dataTime?: string | null;
  obtainedAt?: string | null;
  rawSha256?: string | null;
  url?: string | null;
  error?: string | null;
  checks?: CheckFailure[];
}

export interface RunRow {
  id: number;
  source_id: string;
  endpoint: string;
  mode: StoredMode;
  started_at: string;
  finished_at: string;
  outcome: Outcome;
  http_status: number | null;
  records: number;
  rejected: number;
  source_total: number | null;
  data_time: string | null;
  obtained_at: string | null;
  raw_sha256: string | null;
  url: string | null;
  error: string | null;
  checks: string;
}

export interface StateRow {
  source_id: string;
  endpoint: string;
  mode: StoredMode;
  run_id: number;
  data_time: string | null;
  obtained_at: string;
  records: number;
}

export class IntelStore {
  constructor(readonly db: DB) {}

  storeRaw(body: Uint8Array, contentType: string | null, at: string): string {
    const hash = sha256(body);
    this.db
      .prepare('INSERT OR IGNORE INTO raw (sha256, body, content_type, first_stored) VALUES (?, ?, ?, ?)')
      .run(hash, Buffer.from(body), contentType, at);
    return hash;
  }

  recordRun(r: RunInput): number {
    const info = this.db
      .prepare(
        `INSERT INTO runs (source_id, endpoint, mode, started_at, finished_at, outcome, http_status, records, rejected,
           source_total, data_time, obtained_at, raw_sha256, url, error, checks)
         VALUES (@sourceId, @endpoint, @mode, @startedAt, @finishedAt, @outcome, @httpStatus, @records, @rejected,
           @sourceTotal, @dataTime, @obtainedAt, @rawSha256, @url, @error, @checks)`,
      )
      .run({
        sourceId: r.sourceId,
        endpoint: r.endpoint,
        mode: r.mode,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        outcome: r.outcome,
        httpStatus: r.httpStatus ?? null,
        records: r.records ?? 0,
        rejected: r.rejected ?? 0,
        sourceTotal: r.sourceTotal ?? null,
        dataTime: r.dataTime ?? null,
        obtainedAt: r.obtainedAt ?? null,
        rawSha256: r.rawSha256 ?? null,
        url: r.url ?? null,
        error: r.error ?? null,
        checks: JSON.stringify(r.checks ?? []),
      });
    return Number(info.lastInsertRowid);
  }

  /** Add a failed check to a run already recorded, and mark it flagged. */
  flagRun(runId: number, failure: CheckFailure): void {
    const row = this.db.prepare('SELECT checks FROM runs WHERE id = ?').get(runId) as { checks: string } | undefined;
    if (!row) return;
    const checks = [...(JSON.parse(row.checks) as CheckFailure[]), failure];
    this.db.prepare("UPDATE runs SET checks = ?, outcome = CASE WHEN outcome = 'ok' THEN 'flagged' ELSE outcome END WHERE id = ?").run(JSON.stringify(checks), runId);
  }

  /** Replace an endpoint's latest state. */
  setState(s: { sourceId: string; endpoint: string; mode: StoredMode; runId: number; dataTime: string | null; obtainedAt: string; records: unknown[] }): void {
    this.db
      .prepare(
        `INSERT INTO endpoint_state (source_id, endpoint, mode, run_id, data_time, obtained_at, records, records_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (source_id, endpoint) DO UPDATE SET
           mode = excluded.mode, run_id = excluded.run_id, data_time = excluded.data_time,
           obtained_at = excluded.obtained_at, records = excluded.records, records_json = excluded.records_json`,
      )
      .run(s.sourceId, s.endpoint, s.mode, s.runId, s.dataTime, s.obtainedAt, s.records.length, JSON.stringify(s.records));
  }

  state(sourceId: string, endpoint: string): (StateRow & { raw_sha256: string | null }) | undefined {
    return this.db
      .prepare(
        `SELECT s.source_id, s.endpoint, s.mode, s.run_id, s.data_time, s.obtained_at, s.records, r.raw_sha256
         FROM endpoint_state s JOIN runs r ON r.id = s.run_id WHERE s.source_id = ? AND s.endpoint = ?`,
      )
      .get(sourceId, endpoint) as (StateRow & { raw_sha256: string | null }) | undefined;
  }

  allStates(): StateRow[] {
    return this.db
      .prepare('SELECT source_id, endpoint, mode, run_id, data_time, obtained_at, records FROM endpoint_state')
      .all() as StateRow[];
  }

  stateRecords<R = unknown>(sourceId: string, endpoint: string): R[] | null {
    const row = this.db.prepare('SELECT records_json FROM endpoint_state WHERE source_id = ? AND endpoint = ?').get(sourceId, endpoint) as
      | { records_json: string }
      | undefined;
    return row ? (JSON.parse(row.records_json) as R[]) : null;
  }

  /** Changes whenever anything is stored: a cache key for derived views. */
  dataVersion(): number {
    const row = this.db.prepare('SELECT MAX(id) AS id FROM runs').get() as { id: number | null };
    return row.id ?? 0;
  }

  lastRun(sourceId: string, endpoint: string): RunRow | undefined {
    return this.db
      .prepare('SELECT * FROM runs WHERE source_id = ? AND endpoint = ? ORDER BY id DESC LIMIT 1')
      .get(sourceId, endpoint) as RunRow | undefined;
  }

  lastLiveAttempt(sourceId: string, endpoint: string): string | null {
    const row = this.db
      .prepare("SELECT started_at FROM runs WHERE source_id = ? AND endpoint = ? AND mode = 'live' ORDER BY id DESC LIMIT 1")
      .get(sourceId, endpoint) as { started_at: string } | undefined;
    return row?.started_at ?? null;
  }

  runs(sourceId: string, limit = 20): RunRow[] {
    return this.db.prepare('SELECT * FROM runs WHERE source_id = ? ORDER BY id DESC LIMIT ?').all(sourceId, limit) as RunRow[];
  }

  haltedHosts(): { host: string; reason: string; since: string }[] {
    return this.db.prepare('SELECT host, reason, since FROM halted_hosts').all() as { host: string; reason: string; since: string }[];
  }

  setHalted(host: string, reason: string, since: string): void {
    this.db.prepare('INSERT OR REPLACE INTO halted_hosts (host, reason, since) VALUES (?, ?, ?)').run(host, reason, since);
  }

  clearHalted(host: string): void {
    this.db.prepare('DELETE FROM halted_hosts WHERE host = ?').run(host);
  }
}
