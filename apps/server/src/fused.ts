/**
 * The fused model: entities with one claim per source, events, links and
 * the change journal. Filled from normalised source records.
 *
 * Storage rules (PLAN.md 3.3): reference data is upserted by ID and its
 * meaningful changes journaled; events are de-duplicated on the source's own
 * event ID and kept for a set time per type, measured against the data's
 * own time, so stored samples are never aged out by the wall clock.
 */
import type { Domain, Severity } from '@tesserae/core';
import type { DefinedSource, JournalNote, NormaliseContext, Normalised, Subject } from '@tesserae/sources';
import type { DB } from './db';
import type { StoredMode } from './store';

/** Days an event is kept after it ended (or began, if it has no end). */
export const EVENT_RETENTION_DAYS: Record<string, number> = {
  report: 45,
  earthquake: 90,
  // Explosion-typed seismic events: 30 days to judge whether blasting recurs at a place, and a margin.
  'seismic-other': 45,
  hazard: 400,
  outage: 30,
  alert: 45,
  // News-coded conflict: the 7 days before a surge, the day of it, and a margin.
  conflict: 9,
  // A year of monthly UCDP releases, measured from each event's end.
  'organised-violence': 400,
};
const DEFAULT_RETENTION_DAYS = 30;

/**
 * Retention runs from when an event ended; for one still open, from when it
 * was last seen under way (its body's `lastSeen`) if that is later than its
 * start. A warning in force since 2022 is kept while it is still listed.
 */
const MEASURED_FROM = `COALESCE(end_time, MAX(time, COALESCE(json_extract(body, '$.lastSeen'), time)))`;

export interface ApplyMeta {
  endpoint: string;
  mode: StoredMode;
  runId: number;
  obtainedAt: string;
  dataTime: string | null;
  /** The endpoint's first load: store everything, journal nothing. */
  baseline: boolean;
}

export interface ApplyReport {
  entities: number;
  events: number;
  links: number;
  notes: number;
  expired: number;
}

export interface EntityRow {
  id: string;
  kind: string;
  label: string;
  first_seen: string;
  updated_at: string;
}

export interface ClaimRow {
  entity_id: string;
  source_id: string;
  endpoint: string | null;
  mode: StoredMode | null;
  data_time: string | null;
  obtained_at: string | null;
  body: string;
  /** The raw response the claim was parsed from. */
  raw_sha256?: string | null;
}

export interface EventRow {
  id: string;
  source_id: string;
  endpoint: string | null;
  mode: StoredMode | null;
  evidence_kind: string;
  domain: Domain;
  type: string;
  time: string;
  end_time: string | null;
  title: string;
  lat: number | null;
  lon: number | null;
  entities: string;
  body: string;
  first_seen: string | null;
  updated_at: string | null;
}

export interface JournalRow {
  id: number;
  at: string;
  subject_id: string;
  subject_kind: string;
  subject_label: string;
  domain: Domain;
  source_id: string;
  mode: StoredMode;
  field: string;
  before: string | null;
  after: string | null;
  summary: string;
  significance: Severity;
}

const searchText = (label: string, terms: (string | null | undefined)[] = []) =>
  [label, ...terms.filter((t): t is string => !!t && t !== 'n/a')].join(' | ').toLowerCase().slice(0, 300);

export class FusedStore {
  constructor(readonly db: DB) {}

  /**
   * Apply one response's normalised records in a single transaction, and
   * journal what the source says is worth noting.
   */
  apply(source: DefinedSource, normalised: Normalised, meta: ApplyMeta): ApplyReport {
    const sourceId = source.manifest.id;
    const ctx: NormaliseContext = { obtainedAt: new Date(meta.obtainedAt), dataTime: meta.dataTime };
    const report: ApplyReport = { entities: 0, events: 0, links: 0, notes: 0, expired: 0 };
    const defaultDomain = source.manifest.domains[0]!;

    const upsertEntity = this.db.prepare(
      `INSERT INTO entities (id, kind, label, label_rank, search_text, first_seen, updated_at)
       VALUES (@id, @kind, @label, @rank, @search, @at, @at)
       ON CONFLICT (id) DO UPDATE SET
         label = CASE WHEN excluded.label_rank >= entities.label_rank THEN excluded.label ELSE entities.label END,
         label_rank = MAX(entities.label_rank, excluded.label_rank),
         search_text = CASE WHEN instr(entities.search_text, excluded.search_text) > 0 THEN entities.search_text
                            ELSE substr(entities.search_text || ' || ' || excluded.search_text, 1, 900) END`,
    );
    const touchEntity = this.db.prepare('UPDATE entities SET updated_at = ? WHERE id = ?');
    const getClaim = this.db.prepare('SELECT body FROM claims WHERE entity_id = ? AND source_id = ?');
    const putClaim = this.db.prepare(
      `INSERT INTO claims (entity_id, source_id, endpoint, mode, data_time, obtained_at, body, raw_sha256)
       VALUES (@entityId, @sourceId, @endpoint, @mode, @dataTime, @obtainedAt, @body, NULL)
       ON CONFLICT (entity_id, source_id) DO UPDATE SET
         endpoint = excluded.endpoint, mode = excluded.mode, data_time = excluded.data_time,
         obtained_at = excluded.obtained_at, body = excluded.body`,
    );
    const getEvent = this.db.prepare('SELECT title, time, end_time, body FROM events WHERE id = ?');
    const putEvent = this.db.prepare(
      `INSERT INTO events (id, source_id, endpoint, mode, evidence_kind, domain, type, time, end_time, title, lat, lon, entities, body, first_seen, updated_at)
       VALUES (@id, @sourceId, @endpoint, @mode, @evidenceKind, @domain, @type, @time, @endTime, @title, @lat, @lon, @entities, @body, @at, @at)
       ON CONFLICT (id) DO UPDATE SET
         endpoint = excluded.endpoint, mode = excluded.mode, time = excluded.time, end_time = excluded.end_time,
         title = excluded.title, lat = excluded.lat, lon = excluded.lon, entities = excluded.entities, body = excluded.body,
         updated_at = CASE WHEN events.body = excluded.body AND events.end_time IS excluded.end_time THEN events.updated_at ELSE excluded.updated_at END`,
    );
    const putLink = this.db.prepare(
      `INSERT INTO links (from_id, relation, to_id, source_id, data_time) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (from_id, relation, to_id, source_id) DO UPDATE SET data_time = excluded.data_time`,
    );
    const putNote = this.db.prepare(
      `INSERT INTO journal (at, subject_id, subject_kind, subject_label, domain, source_id, mode, run_id, field, before, after, summary, significance)
       VALUES (@at, @subjectId, @subjectKind, @subjectLabel, @domain, @sourceId, @mode, @runId, @field, @before, @after, @summary, @significance)`,
    );

    const journal = (subject: Subject, label: string, domain: Domain, notes: JournalNote[]) => {
      for (const n of notes) {
        putNote.run({
          at: meta.obtainedAt,
          subjectId: subject.id,
          subjectKind: subject.kind === 'entity' ? subject.entityKind : subject.type,
          subjectLabel: label,
          domain,
          sourceId,
          mode: meta.mode,
          runId: meta.runId,
          field: n.field,
          before: n.before === undefined ? null : JSON.stringify(n.before),
          after: n.after === undefined ? null : JSON.stringify(n.after),
          summary: n.summary,
          significance: n.significance,
        });
        report.notes++;
      }
    };

    this.db.transaction(() => {
      for (const e of normalised.entities) {
        upsertEntity.run({ id: e.id, kind: e.kind, label: e.label, rank: e.labelRank, search: searchText(e.label, e.searchTerms), at: meta.obtainedAt });
        const body = JSON.stringify(e.body);
        const prior = getClaim.get(e.id, sourceId) as { body: string } | undefined;
        putClaim.run({ entityId: e.id, sourceId, endpoint: meta.endpoint, mode: meta.mode, dataTime: e.dataTime, obtainedAt: meta.obtainedAt, body });
        if (prior?.body === body) continue;
        touchEntity.run(meta.obtainedAt, e.id);
        report.entities++;
        if (!meta.baseline && source.compare) {
          const subject: Subject = { kind: 'entity', id: e.id, entityKind: e.kind };
          journal(subject, e.label, defaultDomain, source.compare(subject, prior ? (JSON.parse(prior.body) as Record<string, unknown>) : null, e.body, ctx));
        }
      }

      const seen = new Set<string>();
      for (const ev of normalised.events) {
        seen.add(ev.id);
        const body = JSON.stringify(ev.body);
        const prior = getEvent.get(ev.id) as { title: string; time: string; end_time: string | null; body: string } | undefined;
        putEvent.run({
          id: ev.id,
          sourceId,
          endpoint: meta.endpoint,
          mode: meta.mode,
          evidenceKind: ev.evidenceKind ?? source.manifest.evidenceKind,
          domain: ev.domain,
          type: ev.type,
          time: ev.time,
          endTime: ev.endTime,
          title: ev.title,
          lat: ev.location?.lat ?? null,
          lon: ev.location?.lon ?? null,
          entities: JSON.stringify(ev.entities),
          body,
          at: meta.obtainedAt,
        });
        for (const to of ev.entities) putLink.run(ev.id, 'about', to, sourceId, ev.time);
        if (prior && prior.body === body && prior.end_time === ev.endTime && prior.title === ev.title) continue;
        report.events++;
        if (!meta.baseline && source.compare) {
          const subject: Subject = { kind: 'event', id: ev.id, type: ev.type };
          const before = prior ? { ...(JSON.parse(prior.body) as Record<string, unknown>), title: prior.title, time: prior.time, endTime: prior.end_time } : null;
          journal(subject, ev.title, ev.domain, source.compare(subject, before, { ...ev.body, title: ev.title, time: ev.time, endTime: ev.endTime }, ctx));
        }
      }

      for (const l of normalised.links) {
        putLink.run(l.from, l.relation, l.to, sourceId, meta.dataTime);
        report.links++;
      }

      // A response that lists every current event closes the ones it no longer lists.
      if (normalised.complete) {
        const open = this.db
          .prepare('SELECT id, body FROM events WHERE source_id = ? AND endpoint = ? AND end_time IS NULL')
          .all(sourceId, meta.endpoint) as { id: string; body: string }[];
        const close = this.db.prepare('UPDATE events SET end_time = ?, updated_at = ? WHERE id = ?');
        for (const row of open) {
          if (seen.has(row.id)) continue;
          const lastSeen = (JSON.parse(row.body) as { lastSeen?: string }).lastSeen ?? meta.obtainedAt;
          close.run(lastSeen, meta.obtainedAt, row.id);
        }
      }

      report.expired = this.expire(sourceId, meta.obtainedAt);
    })();
    return report;
  }

  /** Drop events past their retention, measured from the data's own time. */
  private expire(sourceId: string, obtainedAt: string): number {
    const types = this.db.prepare('SELECT DISTINCT type FROM events WHERE source_id = ?').all(sourceId) as { type: string }[];
    let n = 0;
    for (const { type } of types) {
      const days = EVENT_RETENTION_DAYS[type] ?? DEFAULT_RETENTION_DAYS;
      const cutoff = new Date(Date.parse(obtainedAt) - days * 86_400_000).toISOString();
      this.db
        .prepare(
          `DELETE FROM links WHERE source_id = ? AND from_id IN
             (SELECT id FROM events WHERE source_id = ? AND type = ? AND ${MEASURED_FROM} < ?)`,
        )
        .run(sourceId, sourceId, type, cutoff);
      n += this.db.prepare(`DELETE FROM events WHERE source_id = ? AND type = ? AND ${MEASURED_FROM} < ?`).run(sourceId, type, cutoff).changes;
    }
    return n;
  }

  /** Reference entities that come with the app, not from a source (countries from the basemap). */
  seedEntities(rows: { id: string; kind: string; label: string; terms: string[] }[], at: string): void {
    const put = this.db.prepare(
      `INSERT INTO entities (id, kind, label, label_rank, search_text, first_seen, updated_at) VALUES (?, ?, ?, 3, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET label = excluded.label, label_rank = 3,
         search_text = CASE WHEN instr(entities.search_text, excluded.search_text) > 0 THEN entities.search_text
                            ELSE substr(excluded.search_text || ' || ' || entities.search_text, 1, 900) END`,
    );
    this.db.transaction(() => {
      for (const r of rows) put.run(r.id, r.kind, r.label, searchText(r.label, r.terms), at, at);
    })();
  }

  /* ---------------------------------------------------------------- */
  /* Reads                                                             */
  /* ---------------------------------------------------------------- */

  entity(id: string): EntityRow | undefined {
    return this.db.prepare('SELECT id, kind, label, first_seen, updated_at FROM entities WHERE id = ?').get(id) as EntityRow | undefined;
  }

  claimsFor(entityId: string): ClaimRow[] {
    return this.db
      .prepare('SELECT entity_id, source_id, endpoint, mode, data_time, obtained_at, body, raw_sha256 FROM claims WHERE entity_id = ?')
      .all(entityId) as ClaimRow[];
  }

  claim(entityId: string, sourceId: string): ClaimRow | undefined {
    return this.db
      .prepare('SELECT entity_id, source_id, endpoint, mode, data_time, obtained_at, body FROM claims WHERE entity_id = ? AND source_id = ?')
      .get(entityId, sourceId) as ClaimRow | undefined;
  }

  /** Every claim from one source, joined with the entity's display label. */
  claimsBySource(sourceId: string): (ClaimRow & { label: string })[] {
    return this.db
      .prepare(
        `SELECT c.entity_id, c.source_id, c.endpoint, c.mode, c.data_time, c.obtained_at, c.body, e.label
         FROM claims c JOIN entities e ON e.id = c.entity_id WHERE c.source_id = ?`,
      )
      .all(sourceId) as (ClaimRow & { label: string })[];
  }

  event(id: string): EventRow | undefined {
    return this.db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
  }

  events(sourceId: string, opts: { type?: string; since?: string } = {}): EventRow[] {
    return this.db
      .prepare(
        `SELECT * FROM events WHERE source_id = @sourceId
           AND (@type IS NULL OR type = @type)
           AND (@since IS NULL OR COALESCE(end_time, time) >= @since OR end_time IS NULL)
         ORDER BY time DESC`,
      )
      .all({ sourceId, type: opts.type ?? null, since: opts.since ?? null }) as EventRow[];
  }

  /** Events of one source in a latitude and longitude box and a time range (from inclusive, to exclusive). */
  eventsInBox(sourceId: string, box: { south: number; north: number; west: number; east: number }, from: string, to: string, type?: string): EventRow[] {
    // A box that crosses the dateline is two boxes.
    const lonClause = box.west <= box.east ? 'lon BETWEEN @west AND @east' : '(lon >= @west OR lon <= @east)';
    return this.db
      .prepare(
        `SELECT * FROM events WHERE source_id = @sourceId AND time >= @from AND time < @to
           AND (@type IS NULL OR type = @type)
           AND lat BETWEEN @south AND @north AND ${lonClause}
         ORDER BY time`,
      )
      .all({ sourceId, from, to, type: type ?? null, ...box }) as EventRow[];
  }

  /** Events of one source in a time range as bare points, for counting near many places at once. */
  eventPoints(sourceId: string, opts: { from: string; to: string; type?: string }): { time: string; lat: number; lon: number }[] {
    return this.db
      .prepare(
        `SELECT time, lat, lon FROM events WHERE source_id = @sourceId AND time >= @from AND time < @to
           AND (@type IS NULL OR type = @type) AND lat IS NOT NULL AND lon IS NOT NULL`,
      )
      .all({ sourceId, from: opts.from, to: opts.to, type: opts.type ?? null }) as { time: string; lat: number; lon: number }[];
  }

  /** How many events one source holds in a time range, and the first and last of their times. */
  eventStats(sourceId: string, opts: { from?: string; to?: string; type?: string } = {}): { count: number; first: string | null; last: string | null } {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count, MIN(time) AS first, MAX(time) AS last FROM events WHERE source_id = @sourceId
           AND (@from IS NULL OR time >= @from) AND (@to IS NULL OR time < @to) AND (@type IS NULL OR type = @type)`,
      )
      .get({ sourceId, from: opts.from ?? null, to: opts.to ?? null, type: opts.type ?? null }) as { count: number; first: string | null; last: string | null };
  }

  /** Links in both directions, with the other end's label where known. */
  links(id: string): { from_id: string; relation: string; to_id: string; source_id: string; data_time: string | null }[] {
    return this.db
      .prepare('SELECT from_id, relation, to_id, source_id, data_time FROM links WHERE from_id = ? OR to_id = ? LIMIT 500')
      .all(id, id) as { from_id: string; relation: string; to_id: string; source_id: string; data_time: string | null }[];
  }

  /** Labels for a set of IDs: entities and events alike. */
  labels(ids: string[]): Map<string, { label: string; kind: string }> {
    const out = new Map<string, { label: string; kind: string }>();
    const ent = this.db.prepare('SELECT label, kind FROM entities WHERE id = ?');
    const ev = this.db.prepare('SELECT title AS label, type AS kind FROM events WHERE id = ?');
    for (const id of ids) {
      const row = (id.startsWith('event:') ? ev.get(id) : ent.get(id)) as { label: string; kind: string } | undefined;
      if (row) out.set(id, row);
    }
    return out;
  }

  journal(opts: { since?: string | null; until?: string | null; subjectId?: string; limit?: number } = {}): JournalRow[] {
    return this.db
      .prepare(
        `SELECT id, at, subject_id, subject_kind, subject_label, domain, source_id, mode, field, before, after, summary, significance
         FROM journal
         WHERE (@since IS NULL OR at > @since) AND (@until IS NULL OR at <= @until) AND (@subject IS NULL OR subject_id = @subject)
         ORDER BY at DESC, id DESC LIMIT @limit`,
      )
      .all({ since: opts.since ?? null, until: opts.until ?? null, subject: opts.subjectId ?? null, limit: opts.limit ?? 500 }) as JournalRow[];
  }

  /** When journaling began: the earliest first load of any endpoint. */
  journalStart(): string | null {
    const row = this.db.prepare("SELECT MIN(obtained_at) AS t FROM runs WHERE outcome != 'failed'").get() as { t: string | null };
    return row.t;
  }

  /**
   * Entities and events whose label contains the query, best matches first.
   * Labels are for finding things, never for merging them.
   */
  search(q: string, limit = 20): { id: string; kind: string; label: string; claims: number }[] {
    const needle = q.trim().toLowerCase();
    if (needle.length < 2) return [];
    const like = `%${needle.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    return this.db
      .prepare(
        `SELECT e.id, e.kind, e.label, (SELECT COUNT(*) FROM claims c WHERE c.entity_id = e.id) AS claims,
           CASE WHEN lower(e.label) = @needle THEN 0
                WHEN lower(e.label) LIKE @prefix ESCAPE '\\' THEN 1
                WHEN lower(e.label) LIKE @like ESCAPE '\\' THEN 2 ELSE 3 END AS rank
         FROM entities e
         WHERE e.search_text LIKE @like ESCAPE '\\'
         ORDER BY rank, claims DESC, length(e.label), e.label
         LIMIT @limit`,
      )
      .all({ needle, prefix: `${needle.replace(/[\\%_]/g, (m) => '\\' + m)}%`, like, limit }) as { id: string; kind: string; label: string; claims: number }[];
  }

  counts(): { entities: number; claims: number; events: number; journal: number } {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      entities: one('SELECT COUNT(*) AS n FROM entities'),
      claims: one('SELECT COUNT(*) AS n FROM claims'),
      events: one('SELECT COUNT(*) AS n FROM events'),
      journal: one('SELECT COUNT(*) AS n FROM journal'),
    };
  }
}
