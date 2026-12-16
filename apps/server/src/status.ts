/** What the Sources page and every panel's provenance line are built from. */
import type { ApiEndpoint, ApiMode, ApiRun, ApiSource, ApiSourceDetail } from '@tesserae/core';
import { credentialsPresent, listSamples, type DefinedSource, type EgressGateway } from '@tesserae/sources';
import type { IntelStore, RunRow } from './store';

const MODE_STRENGTH: Record<ApiMode, number> = { none: 0, sample: 1, cached: 2, live: 3 };

export function toApiRun(r: RunRow): ApiRun {
  return {
    id: r.id,
    endpoint: r.endpoint,
    mode: r.mode,
    startedAt: r.started_at,
    outcome: r.outcome,
    httpStatus: r.http_status,
    records: r.records,
    rejected: r.rejected,
    dataTime: r.data_time,
    error: r.error,
    checks: JSON.parse(r.checks) as ApiRun['checks'],
  };
}

export function describeSource(source: DefinedSource, store: IntelStore, gateway: EgressGateway | null, now: Date, offline: boolean): ApiSource {
  const m = source.manifest;
  const staleAfterMs = m.cadence.staleAfterSeconds * 1000;
  const samples = new Map(listSamples(m.id).map((s) => [s.meta.endpoint, s]));
  const configured = credentialsPresent(m);

  const endpoints: ApiEndpoint[] = source.endpoints.map((e) => {
    const state = store.state(m.id, e.name);
    const run = store.lastRun(m.id, e.name);
    const sample = samples.get(e.name);
    // Staleness is judged on the data's own time, never on when we fetched it:
    // a fresh fetch of an old file is still old.
    const age = state?.data_time ? now.getTime() - Date.parse(state.data_time) - (e.expectedAgeSeconds ?? 0) * 1000 : null;
    const stale = age !== null && age > staleAfterMs;
    let mode: ApiMode = 'none';
    if (state?.mode === 'sample') mode = 'sample';
    else if (state?.mode === 'live') mode = stale ? 'cached' : 'live';
    return {
      name: e.name,
      description: e.description,
      mode,
      dataTime: state?.data_time ?? null,
      obtainedAt: state?.obtained_at ?? null,
      records: state?.records ?? null,
      stale,
      scheduled: !e.captureOnly && !offline && configured,
      captureOnly: !!e.captureOnly,
      lastRun: run ? toApiRun(run) : null,
      sample: sample
        ? {
            scope: sample.scope,
            capturedAt: sample.meta.capturedAt,
            route: sample.meta.route,
            url: sample.meta.url,
            truncation: sample.meta.truncation,
            notes: sample.meta.notes ?? null,
          }
        : null,
    };
  });

  // Capture-only endpoints are samples by design: they do not lower a source's mode.
  const counted = endpoints.filter((e, i) => !source.endpoints[i]!.captureOnly);
  const weakest = (counted.length ? counted : endpoints).reduce<ApiMode>(
    (acc, e) => (MODE_STRENGTH[e.mode] < MODE_STRENGTH[acc] ? e.mode : acc),
    'live',
  );
  const dataTimes = endpoints.map((e) => e.dataTime).filter((t): t is string => !!t);
  const halted = gateway ? (m.hosts.map((h) => gateway.isHalted(h)).find(Boolean) ?? null) : null;

  return {
    id: m.id,
    name: m.name,
    provider: m.provider,
    homepage: m.homepage,
    description: m.description,
    domains: m.domains,
    evidenceKind: m.evidenceKind,
    milestone: m.milestone,
    status: m.status,
    auth: { kind: m.auth.kind, env: m.auth.env, configured, ...(m.auth.note ? { note: m.auth.note } : {}) },
    licence: {
      name: m.licence.name,
      url: m.licence.url ?? null,
      redistribution: m.licence.redistribution,
      ...(m.licence.attribution ? { attribution: m.licence.attribution } : {}),
      ...(m.licence.note ? { note: m.licence.note } : {}),
    },
    cadence: m.cadence,
    mode: endpoints.length ? weakest : 'none',
    dataTime: dataTimes.sort().at(-1) ?? null,
    dataDay: !!m.dataTimeIsDay,
    stale: counted.some((e) => e.stale),
    halted,
    endpoints,
    lookup: m.lookup ? { learns: m.lookup.learns } : null,
  };
}

export function describeSourceDetail(source: DefinedSource, store: IntelStore, gateway: EgressGateway | null, now: Date, offline: boolean): ApiSourceDetail {
  const m = source.manifest;
  return {
    ...describeSource(source, store, gateway, now, offline),
    traps: m.traps,
    defaults: { order: m.defaults.order, pagination: m.defaults.pagination ?? null },
    hosts: m.hosts,
    runs: store.runs(m.id, 30).map(toApiRun),
  };
}
