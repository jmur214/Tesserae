/**
 * The analysis package's view of the stores. Built once per request, so
 * every panel in one response sees the same state.
 */
import type { Claim, DayRecord, EndpointState, IntelReader, JournalEntry, SourceInfo, StoredEvent } from '@tesserae/analysis';
import type { DefinedSource, EgressGateway } from '@tesserae/sources';
import type { EventRow } from './fused';
import type { Repos } from './repos';
import { describeSource } from './status';

/** Parsed endpoint records are large (the satellite catalogue is 70,000 rows): keep the latest parse of each. */
const recordCache = new Map<string, { runId: number; records: unknown[] }>();

/** Day records read recently: a few, since each can be megabytes (a day of hotspots worldwide). */
const dayCache = new Map<string, { runId: number; record: unknown }>();
const DAY_CACHE = 8;

export class StoreReader implements IntelReader {
  private infos: Map<string, SourceInfo> | null = null;
  private readonly firstNotes = new Map<string, string | null>();

  constructor(
    private readonly repos: Repos,
    private readonly all: readonly DefinedSource[],
    private readonly gateway: EgressGateway | null,
    private readonly now: Date,
    private readonly offline: boolean,
  ) {}

  private load(): Map<string, SourceInfo> {
    if (this.infos) return this.infos;
    this.infos = new Map();
    for (const s of this.all) {
      const d = describeSource(s, this.repos.intel, this.gateway, this.now, this.offline);
      const obtained = d.endpoints
        .filter((e) => !e.captureOnly)
        .map((e) => e.obtainedAt)
        .filter((t): t is string => !!t)
        .sort();
      this.infos.set(s.manifest.id, {
        id: d.id,
        name: d.name,
        provider: d.provider,
        domains: d.domains,
        evidenceKind: d.evidenceKind,
        licence: d.licence.name,
        mode: d.mode,
        dataTime: d.dataTime,
        dataDay: d.dataDay,
        obtainedAt: obtained.at(-1) ?? null,
        stale: d.stale,
      });
    }
    return this.infos;
  }

  sources(): SourceInfo[] {
    return [...this.load().values()];
  }

  source(id: string): SourceInfo | null {
    return this.load().get(id) ?? null;
  }

  endpoint<R>(sourceId: string, endpoint: string): EndpointState<R> | null {
    const st = this.repos.intel.state(sourceId, endpoint);
    if (!st) return null;
    const key = `${sourceId}/${endpoint}`;
    let cached = recordCache.get(key);
    if (!cached || cached.runId !== st.run_id) {
      cached = { runId: st.run_id, records: this.repos.intel.stateRecords(sourceId, endpoint) ?? [] };
      recordCache.set(key, cached);
    }
    const src = this.source(sourceId);
    const def = this.all.find((s) => s.manifest.id === sourceId);
    const expected = (def?.endpoints.find((e) => e.name === endpoint)?.expectedAgeSeconds ?? 0) * 1000;
    const staleMs = (def?.manifest.cadence.staleAfterSeconds ?? Infinity) * 1000 + expected;
    return {
      records: cached.records as R[],
      mode: st.mode,
      dataTime: st.data_time,
      obtainedAt: st.obtained_at,
      stale: src ? !!st.data_time && this.now.getTime() - Date.parse(st.data_time) > staleMs : false,
    };
  }

  days<R>(sourceId: string, endpoint: string): DayRecord<R>[] {
    const intel = this.repos.intel;
    return intel.dayRows(sourceId, endpoint).map((row) => ({
      day: row.day,
      mode: row.mode,
      obtainedAt: row.obtained_at,
      version: `${intel.instance}/${row.run_id}`,
      record: () => {
        const key = `${intel.instance}/${sourceId}/${endpoint}/${row.day}`;
        const hit = dayCache.get(key);
        if (hit && hit.runId === row.run_id) return hit.record as R;
        const record = intel.dayRecord<R>(sourceId, endpoint, row.day);
        if (record === null) throw new Error(`${key} is no longer held`);
        dayCache.delete(key);
        dayCache.set(key, { runId: row.run_id, record });
        while (dayCache.size > DAY_CACHE) dayCache.delete(dayCache.keys().next().value!);
        return record;
      },
    }));
  }

  cacheKey(): string {
    return `${this.repos.intel.instance}|${this.repos.intel.dataVersion()}`;
  }

  claims<T>(sourceId: string): Claim<T>[] {
    return this.repos.fused.claimsBySource(sourceId).map((c) => ({
      entityId: c.entity_id,
      label: c.label,
      sourceId: c.source_id,
      dataTime: c.data_time,
      obtainedAt: c.obtained_at,
      mode: c.mode,
      body: JSON.parse(c.body) as T,
    }));
  }

  claim<T>(entityId: string, sourceId: string): Claim<T> | null {
    const c = this.repos.fused.claim(entityId, sourceId);
    if (!c) return null;
    const label = this.repos.fused.entity(entityId)?.label ?? entityId;
    return { entityId, label, sourceId, dataTime: c.data_time, obtainedAt: c.obtained_at, mode: c.mode, body: JSON.parse(c.body) as T };
  }

  events<T>(sourceId: string, opts: { type?: string; since?: string } = {}): StoredEvent<T>[] {
    return this.repos.fused.events(sourceId, opts).map((e) => this.toEvent<T>(e));
  }

  eventsNear<T>(sourceId: string, opts: { lat: number; lon: number; km: number; from: string; to: string; type?: string }): StoredEvent<T>[] {
    const dLat = opts.km / 111;
    const dLon = Math.min(180, opts.km / (111 * Math.max(0.01, Math.cos((opts.lat * Math.PI) / 180))));
    const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
    const box =
      dLon >= 180
        ? { south: opts.lat - dLat, north: opts.lat + dLat, west: -180, east: 180 }
        : { south: opts.lat - dLat, north: opts.lat + dLat, west: wrap(opts.lon - dLon), east: wrap(opts.lon + dLon) };
    return this.repos.fused.eventsInBox(sourceId, box, opts.from, opts.to, opts.type).map((e) => this.toEvent<T>(e));
  }

  eventStats(sourceId: string, opts: { from?: string; to?: string; type?: string } = {}): { count: number; first: string | null; last: string | null } {
    return this.repos.fused.eventStats(sourceId, opts);
  }

  eventPoints(sourceId: string, opts: { from: string; to: string; type?: string }): { time: string; lat: number; lon: number }[] {
    return this.repos.fused.eventPoints(sourceId, opts);
  }

  private toEvent<T>(e: EventRow): StoredEvent<T> {
    return {
      id: e.id,
      sourceId: e.source_id,
      type: e.type,
      domain: e.domain,
      evidenceKind: e.evidence_kind as StoredEvent<T>['evidenceKind'],
      time: e.time,
      endTime: e.end_time,
      title: e.title,
      location: e.lat !== null && e.lon !== null ? { lat: e.lat, lon: e.lon } : null,
      entities: JSON.parse(e.entities) as string[],
      body: JSON.parse(e.body) as T,
      firstSeen: e.first_seen,
      mode: e.mode,
    };
  }

  linksTo(id: string, relation?: string): { fromId: string; sourceId: string }[] {
    return this.repos.fused
      .links(id)
      .filter((l) => l.to_id === id && (!relation || l.relation === relation))
      .map((l) => ({ fromId: l.from_id, sourceId: l.source_id }));
  }

  journalStart(): string | null {
    return this.repos.fused.journalStart();
  }

  journal(opts: { since: string | null; limit?: number }): JournalEntry[] {
    return this.repos.fused.journal({ since: opts.since, limit: opts.limit }).map((j) => ({
      id: j.id,
      at: j.at,
      subjectId: j.subject_id,
      subjectKind: j.subject_kind,
      subjectLabel: j.subject_label,
      domain: j.domain,
      sourceId: j.source_id,
      mode: j.mode,
      field: j.field,
      after: j.after,
      summary: j.summary,
      significance: j.significance,
    }));
  }

  firstNoted(subjectId: string): string | null {
    if (!this.firstNotes.has(subjectId)) {
      const row = this.repos.fused.db.prepare('SELECT MIN(at) AS t FROM journal WHERE subject_id = ?').get(subjectId) as { t: string | null };
      this.firstNotes.set(subjectId, row.t);
    }
    return this.firstNotes.get(subjectId)!;
  }
}
