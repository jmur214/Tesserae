/**
 * A reader over records held in memory: how a replay of captured history
 * runs through the same rules as the stored data, from the same parsers.
 */
import type { Domain, EvidenceKind } from '@tesserae/core';
import type { Claim, DayRecord, EndpointState, IntelReader, JournalEntry, SourceInfo, StoredEvent } from '../reader';

export interface MemoryEvent {
  id: string;
  type: string;
  domain: Domain;
  time: string;
  endTime: string | null;
  title: string;
  location: { lat: number; lon: number } | null;
  entities: string[];
  body: unknown;
}

/** Each set of day records held in memory, numbered: a cache key for what is derived from them. */
let daySets = 0;

export class MemoryReader implements IntelReader {
  private readonly byId: Map<string, SourceInfo>;
  private readonly stored: StoredEvent<unknown>[] = [];
  private readonly states = new Map<string, EndpointState<unknown>>();
  private readonly tallies = new Map<string, { time: string; count: number }[]>();
  private readonly dayRecords = new Map<string, DayRecord<unknown>[]>();

  constructor(sources: SourceInfo[]) {
    this.byId = new Map(sources.map((s) => [s.id, s]));
  }

  /** Add a source's normalised events, as the store would keep them. */
  addEvents(sourceId: string, events: MemoryEvent[]): this {
    const kind: EvidenceKind = this.byId.get(sourceId)?.evidenceKind ?? 'published';
    const seen = new Set(this.stored.map((e) => e.id));
    for (const e of events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      this.stored.push({ ...e, sourceId, evidenceKind: kind, firstSeen: null, mode: 'sample' });
    }
    return this;
  }

  setEndpoint<R>(sourceId: string, endpoint: string, state: EndpointState<R>): this {
    this.states.set(`${sourceId}/${endpoint}`, state as EndpointState<unknown>);
    return this;
  }

  /** Records kept one per UTC day, each with a `day`. */
  setDays<R extends { day: string }>(sourceId: string, endpoint: string, records: R[], meta: { mode: 'live' | 'sample'; obtainedAt: string }): this {
    const set = ++daySets;
    const rows = [...records].sort((a, b) => a.day.localeCompare(b.day)).map((r): DayRecord<unknown> => ({ day: r.day, mode: meta.mode, obtainedAt: meta.obtainedAt, version: `memory:${set}`, record: () => r }));
    this.dayRecords.set(`${sourceId}/${endpoint}`, rows);
    return this;
  }

  days<R>(sourceId: string, endpoint: string): DayRecord<R>[] {
    return (this.dayRecords.get(`${sourceId}/${endpoint}`) ?? []) as DayRecord<R>[];
  }

  /**
   * For a replay that keeps only the records near a place: how many the
   * whole files held, per file time. Counts and spans then come from it.
   */
  setTally(sourceId: string, type: string, tally: { time: string; count: number }[]): this {
    this.tallies.set(`${sourceId}/${type}`, [...tally].sort((a, b) => a.time.localeCompare(b.time)));
    return this;
  }

  eventsNear<T>(sourceId: string, opts: { lat: number; lon: number; km: number; from: string; to: string; type?: string }): StoredEvent<T>[] {
    const dLat = opts.km / 111;
    const dLon = opts.km / (111 * Math.max(0.01, Math.cos((opts.lat * Math.PI) / 180)));
    return this.events<T>(sourceId, { type: opts.type })
      .filter((e) => e.time >= opts.from && e.time < opts.to && e.location)
      .filter((e) => Math.abs(e.location!.lat - opts.lat) <= dLat && Math.abs(((e.location!.lon - opts.lon + 540) % 360) - 180) <= dLon)
      .reverse();
  }

  eventPoints(sourceId: string, opts: { from: string; to: string; type?: string }): { time: string; lat: number; lon: number }[] {
    return this.events(sourceId, { type: opts.type })
      .filter((e) => e.time >= opts.from && e.time < opts.to && e.location)
      .map((e) => ({ time: e.time, lat: e.location!.lat, lon: e.location!.lon }));
  }

  eventStats(sourceId: string, opts: { from?: string; to?: string; type?: string } = {}): { count: number; first: string | null; last: string | null } {
    const tally = this.tallies.get(`${sourceId}/${opts.type ?? ''}`);
    const rows = tally ?? this.events(sourceId, { type: opts.type }).map((e) => ({ time: e.time, count: 1 }));
    const inRange = rows.filter((r) => (!opts.from || r.time >= opts.from) && (!opts.to || r.time < opts.to) && r.count > 0);
    const times = inRange.map((r) => r.time).sort();
    return { count: inRange.reduce((n, r) => n + r.count, 0), first: times[0] ?? null, last: times.at(-1) ?? null };
  }

  sources(): SourceInfo[] {
    return [...this.byId.values()];
  }

  source(id: string): SourceInfo | null {
    return this.byId.get(id) ?? null;
  }

  endpoint<R>(sourceId: string, endpoint: string): EndpointState<R> | null {
    return (this.states.get(`${sourceId}/${endpoint}`) as EndpointState<R> | undefined) ?? null;
  }

  claims<T>(): Claim<T>[] {
    return [];
  }

  claim<T>(): Claim<T> | null {
    return null;
  }

  events<T>(sourceId: string, opts: { type?: string; since?: string } = {}): StoredEvent<T>[] {
    return this.stored
      .filter((e) => e.sourceId === sourceId && (!opts.type || e.type === opts.type) && (!opts.since || !e.endTime || (e.endTime ?? e.time) >= opts.since))
      .sort((a, b) => b.time.localeCompare(a.time)) as StoredEvent<T>[];
  }

  linksTo(): { fromId: string; sourceId: string }[] {
    return [];
  }

  journalStart(): string | null {
    return null;
  }

  journal(): JournalEntry[] {
    return [];
  }

  firstNoted(): string | null {
    return null;
  }
}
