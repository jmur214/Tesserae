/**
 * Turning responses into stored state, from samples or live.
 *
 * One endpoint's failure is recorded and contained: it never touches any
 * other endpoint's state, and the last good state stays in place.
 */
import {
  EgressError,
  checkResult,
  fetchContext,
  loadSample,
  loadSampleHistory,
  resolveUrl,
  type CheckFailure,
  type CveInterest,
  type DefinedSource,
  type EgressGateway,
  type Endpoint,
  type ParseResult,
  type Sample,
} from '@tesserae/sources';
import type { FusedStore } from './fused';
import type { IntelStore, Outcome, StoredMode } from './store';

export type Clock = () => Date;

/** A result is kept as the latest state unless it is suspect enough to cause false alarms. */
function worthKeeping(endpoint: Endpoint, result: ParseResult, failures: CheckFailure[]): boolean {
  if (result.records.length === 0 && !endpoint.mayBeEmpty) return false;
  return !failures.some((f) => f.check === 'empty');
}

export interface IngestReport {
  ingested: number;
  skipped: number;
  failed: { sourceId: string; endpoint: string; error: string }[];
}

interface Obtained {
  mode: StoredMode;
  body: Uint8Array;
  contentType: string | null;
  httpStatus: number | null;
  obtainedAt: string;
  lastModified: string | null;
  url: string | null;
  /** A sample of an earlier day (CaptureMeta.pastDay). */
  pastDay?: string;
}

/**
 * Parse, check and store one response: raw bytes, the run, the endpoint's
 * latest state and its normalised records. Throws only on a parse failure.
 */
function storeResponse(
  stores: { intel: IntelStore; fused: FusedStore },
  source: DefinedSource,
  endpoint: Endpoint,
  got: Obtained,
  startedAt: string,
  now: Clock,
): { outcome: Outcome } {
  const id = source.manifest.id;
  const obtainedAt = new Date(got.obtainedAt);
  const result = source.parse(endpoint.name, got.body, { obtainedAt, lastModified: got.lastModified ? new Date(got.lastModified) : null });
  const failures = checkResult(endpoint, result, { obtainedAt, pastDay: got.pastDay });
  const rawSha256 = stores.intel.storeRaw(got.body, got.contentType, startedAt);
  const keep = worthKeeping(endpoint, result, failures);
  const baseline = !stores.intel.state(id, endpoint.name);

  let normaliseError: string | null = null;
  const runId = stores.intel.recordRun({
    sourceId: id,
    endpoint: endpoint.name,
    mode: got.mode,
    startedAt,
    finishedAt: now().toISOString(),
    outcome: failures.length ? 'flagged' : 'ok',
    httpStatus: got.httpStatus,
    records: result.records.length,
    rejected: result.rejected.length,
    sourceTotal: result.sourceTotal ?? null,
    dataTime: result.dataTime,
    obtainedAt: got.obtainedAt,
    rawSha256,
    url: got.url,
    checks: failures,
  });
  if (endpoint.keepBodies) stores.intel.pruneRaw(id, endpoint.name, endpoint.keepBodies);
  if (keep) {
    stores.intel.setState({ sourceId: id, endpoint: endpoint.name, mode: got.mode, runId, dataTime: result.dataTime, obtainedAt: got.obtainedAt, records: result.records });
    if (endpoint.byDay) {
      const by = endpoint.byDay;
      stores.intel.setDays({
        sourceId: id,
        endpoint: endpoint.name,
        mode: got.mode,
        runId,
        obtainedAt: got.obtainedAt,
        keepDays: by.keepDays,
        records: result.records.map((r) => ({ day: (r as { day: string }).day, size: by.size(r), record: r })),
      });
    }
    if (source.normalise) {
      try {
        const normalised = source.normalise(endpoint.name, result.records, { obtainedAt, dataTime: result.dataTime });
        stores.fused.apply(source, normalised, { endpoint: endpoint.name, mode: got.mode, runId, obtainedAt: got.obtainedAt, dataTime: result.dataTime, baseline });
      } catch (e) {
        // The endpoint state stands; the fused view keeps its previous records.
        normaliseError = (e as Error).message;
        stores.intel.flagRun(runId, { check: 'normalise', message: `Records stored, but not merged into the fused view: ${normaliseError}` });
      }
    }
  }
  return { outcome: failures.length || normaliseError ? 'flagged' : 'ok' };
}

/**
 * Load stored samples for every endpoint that has no newer state: earlier
 * captures first, then the current one, so the journal records the real
 * changes between them. A sample already loaded (same hash) is not loaded
 * again; live data obtained after a sample was captured is never replaced by it.
 */
export function ingestSamples(
  stores: { intel: IntelStore; fused: FusedStore },
  sources: readonly DefinedSource[],
  now: Clock = () => new Date(),
): IngestReport {
  const report: IngestReport = { ingested: 0, skipped: 0, failed: [] };
  for (const source of sources) {
    for (const endpoint of source.endpoints) {
      const id = source.manifest.id;
      let sequence: Sample[];
      try {
        const current = loadSample(id, endpoint.name);
        sequence = current ? [...loadSampleHistory(id, endpoint.name).filter((h) => h.meta.capturedAt < current.meta.capturedAt), current] : [];
      } catch (e) {
        report.failed.push({ sourceId: id, endpoint: endpoint.name, error: (e as Error).message });
        continue;
      }
      for (const sample of sequence) {
        const existing = stores.intel.state(id, endpoint.name);
        if (existing && existing.mode === 'sample' && existing.raw_sha256 === sample.meta.sha256) {
          report.skipped++;
          continue;
        }
        if (existing && existing.obtained_at >= sample.meta.capturedAt) {
          report.skipped++;
          continue;
        }
        const startedAt = now().toISOString();
        try {
          storeResponse(
            stores,
            source,
            endpoint,
            {
              mode: 'sample',
              body: sample.body,
              contentType: sample.meta.contentType,
              httpStatus: sample.meta.httpStatus,
              obtainedAt: sample.meta.capturedAt,
              lastModified: sample.meta.lastModified,
              url: sample.meta.url,
              pastDay: sample.meta.pastDay,
            },
            startedAt,
            now,
          );
          report.ingested++;
        } catch (e) {
          const error = (e as Error).message;
          stores.intel.recordRun({ sourceId: id, endpoint: endpoint.name, mode: 'sample', startedAt, finishedAt: now().toISOString(), outcome: 'failed', error });
          report.failed.push({ sourceId: id, endpoint: endpoint.name, error });
        }
      }
    }
  }
  return report;
}

/** Fetch one endpoint live through the gateway and store the outcome. Never throws. */
export async function collectLive(
  gateway: EgressGateway,
  stores: { intel: IntelStore; fused: FusedStore },
  source: DefinedSource,
  endpoint: Endpoint,
  now: Clock = () => new Date(),
  interest?: CveInterest,
): Promise<{ ok: boolean; error?: string }> {
  const id = source.manifest.id;
  const startedAt = now().toISOString();
  let url: string | null = null;
  try {
    const ctx = fetchContext(gateway, source, now(), interest);
    if (endpoint.byDay) ctx.heldDay = (day) => stores.intel.dayRecord(id, endpoint.name, day);
    if (endpoint.assemble) {
      // Several requests make one body; each went through the gateway.
      const a = await endpoint.assemble(ctx);
      url = a.url;
      storeResponse(
        stores,
        source,
        endpoint,
        { mode: 'live', body: a.body, contentType: a.contentType ?? 'application/zip', httpStatus: 200, obtainedAt: now().toISOString(), lastModified: null, url: a.url },
        startedAt,
        now,
      );
      return { ok: true };
    }
    url = await resolveUrl(endpoint, ctx);
    const res = await gateway.fetch(id, url, { headers: endpoint.headers });
    url = res.url;
    const lm = res.headers['last-modified'];
    storeResponse(
      stores,
      source,
      endpoint,
      {
        mode: 'live',
        body: res.body,
        contentType: res.contentType,
        httpStatus: res.status,
        obtainedAt: res.obtainedAt,
        lastModified: lm && Number.isFinite(Date.parse(lm)) ? new Date(lm).toISOString() : null,
        url,
      },
      startedAt,
      now,
    );
    return { ok: true };
  } catch (e) {
    const error = (e as Error).message;
    stores.intel.recordRun({
      sourceId: id,
      endpoint: endpoint.name,
      mode: 'live',
      startedAt,
      finishedAt: now().toISOString(),
      outcome: 'failed',
      httpStatus: e instanceof EgressError ? (e.status ?? null) : null,
      url,
      error,
    });
    // Persist a halt so a restart does not hit the host again.
    if (e instanceof EgressError && e.code === 'http' && url) {
      const host = new URL(url.replace(/\{[A-Z0-9_]+\}/g, 'x')).hostname;
      const reason = gateway.isHalted(host);
      if (reason) stores.intel.setHalted(host, reason, startedAt);
    }
    return { ok: false, error };
  }
}
