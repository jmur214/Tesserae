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
  resolveUrl,
  type CheckFailure,
  type DefinedSource,
  type EgressGateway,
  type Endpoint,
  type ParseResult,
} from '@tesserae/sources';
import type { IntelStore } from './store';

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

/**
 * Load stored samples for every endpoint that has no newer state. A sample
 * already loaded (same hash) is not loaded again; live data obtained after
 * the sample was captured is never replaced by it.
 */
export function ingestSamples(store: IntelStore, sources: readonly DefinedSource[], now: Clock = () => new Date()): IngestReport {
  const report: IngestReport = { ingested: 0, skipped: 0, failed: [] };
  for (const source of sources) {
    for (const endpoint of source.endpoints) {
      const id = source.manifest.id;
      let sample;
      try {
        sample = loadSample(id, endpoint.name);
      } catch (e) {
        report.failed.push({ sourceId: id, endpoint: endpoint.name, error: (e as Error).message });
        continue;
      }
      if (!sample) continue;
      const existing = store.state(id, endpoint.name);
      if (existing && existing.mode === 'sample' && existing.raw_sha256 === sample.meta.sha256) {
        report.skipped++;
        continue;
      }
      if (existing && existing.mode === 'live' && existing.obtained_at >= sample.meta.capturedAt) {
        report.skipped++;
        continue;
      }
      const startedAt = now().toISOString();
      try {
        const obtainedAt = new Date(sample.meta.capturedAt);
        const result = source.parse(endpoint.name, sample.body, {
          obtainedAt,
          lastModified: sample.meta.lastModified ? new Date(sample.meta.lastModified) : null,
        });
        const failures = checkResult(endpoint, result, { obtainedAt });
        const rawSha256 = store.storeRaw(sample.body, sample.meta.contentType, startedAt);
        const runId = store.recordRun({
          sourceId: id,
          endpoint: endpoint.name,
          mode: 'sample',
          startedAt,
          finishedAt: now().toISOString(),
          outcome: failures.length ? 'flagged' : 'ok',
          httpStatus: sample.meta.httpStatus,
          records: result.records.length,
          rejected: result.rejected.length,
          sourceTotal: result.sourceTotal ?? null,
          dataTime: result.dataTime,
          obtainedAt: sample.meta.capturedAt,
          rawSha256,
          url: sample.meta.url,
          checks: failures,
        });
        if (worthKeeping(endpoint, result, failures)) {
          store.setState({
            sourceId: id,
            endpoint: endpoint.name,
            mode: 'sample',
            runId,
            dataTime: result.dataTime,
            obtainedAt: sample.meta.capturedAt,
            records: result.records,
          });
        }
        report.ingested++;
      } catch (e) {
        const error = (e as Error).message;
        store.recordRun({ sourceId: id, endpoint: endpoint.name, mode: 'sample', startedAt, finishedAt: now().toISOString(), outcome: 'failed', error });
        report.failed.push({ sourceId: id, endpoint: endpoint.name, error });
      }
    }
  }
  return report;
}

/** Fetch one endpoint live through the gateway and store the outcome. Never throws. */
export async function collectLive(
  gateway: EgressGateway,
  store: IntelStore,
  source: DefinedSource,
  endpoint: Endpoint,
  now: Clock = () => new Date(),
): Promise<{ ok: boolean; error?: string }> {
  const id = source.manifest.id;
  const startedAt = now().toISOString();
  let url: string | null = null;
  try {
    url = await resolveUrl(endpoint, fetchContext(gateway, source, now()));
    const res = await gateway.fetch(id, url, { headers: endpoint.headers });
    url = res.url;
    const obtainedAt = new Date(res.obtainedAt);
    const lm = res.headers['last-modified'];
    const result = source.parse(endpoint.name, res.body, { obtainedAt, lastModified: lm ? new Date(lm) : null });
    const failures = checkResult(endpoint, result, { obtainedAt });
    const rawSha256 = store.storeRaw(res.body, res.contentType, res.obtainedAt);
    const runId = store.recordRun({
      sourceId: id,
      endpoint: endpoint.name,
      mode: 'live',
      startedAt,
      finishedAt: now().toISOString(),
      outcome: failures.length ? 'flagged' : 'ok',
      httpStatus: res.status,
      records: result.records.length,
      rejected: result.rejected.length,
      sourceTotal: result.sourceTotal ?? null,
      dataTime: result.dataTime,
      obtainedAt: res.obtainedAt,
      rawSha256,
      url,
      checks: failures,
    });
    if (worthKeeping(endpoint, result, failures)) {
      store.setState({ sourceId: id, endpoint: endpoint.name, mode: 'live', runId, dataTime: result.dataTime, obtainedAt: res.obtainedAt, records: result.records });
    }
    return { ok: true };
  } catch (e) {
    const error = (e as Error).message;
    store.recordRun({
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
      if (reason) store.setHalted(host, reason, startedAt);
    }
    return { ok: false, error };
  }
}
