/**
 * Alerts: the standing rules read the change journal after each collection,
 * and the fusion findings every few minutes, and keep what they find in
 * user.db. A stored sample never raises an alert.
 */
import { ALERT_GROUP_HOURS, ALERT_RULES, NAMES_RELATIONS, findings, matchChange, matchFinding, normaliseWord, type AlertCandidate, type IntelReader, type JournalEntry } from '@tesserae/analysis';
import { SEVERITY_ORDER, type ApiAlert, type ApiAlertEntry, type ApiAlertRule, type ApiAlertRuleId, type ApiAlerts, type ApiFinding, type ApiMode, type Severity } from '@tesserae/core';
import type { DefinedSource, EgressGateway } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import { GEO } from './fusion';
import { StoreReader } from './reader';
import type { Repos } from './repos';

const CURSOR = 'alerts.cursor';
const SINCE = 'alerts.since';
const CHECKED = 'alerts.checkedAt';
/** Findings are worked out from everything held: read them at most this often. */
const FINDINGS_EVERY_MS = 10 * 60_000;
const NO_WORDS = 'No word is watched yet.';
const NO_WATCHES = 'You watch nothing yet: use Watch on any item.';

interface Cursor {
  id: number;
  at: string | null;
}

interface AlertRow {
  id: number;
  rule_id: ApiAlertRuleId;
  rule_version: number;
  group_key: string;
  title: string;
  subject_id: string | null;
  first_at: string;
  last_at: string;
  read_at: string | null;
}

interface EntryRow {
  alert_id: number;
  entry_key: string;
  at: string;
  subject_id: string;
  label: string;
  summary: string;
  significance: Severity;
  source_id: string;
  source_name: string;
  mode: ApiMode;
  data_time: string | null;
  data_day: number;
  obtained_at: string | null;
}

interface JournalJoined {
  id: number;
  at: string;
  subject_id: string;
  subject_kind: string;
  subject_label: string;
  domain: JournalEntry['domain'];
  source_id: string;
  mode: 'live' | 'sample';
  field: string;
  after: string | null;
  summary: string;
  significance: Severity;
  run_data_time: string | null;
}

export interface AlertDeps {
  repos: Repos;
  reader: (t: Date) => IntelReader;
  findings: (t: Date) => ApiFinding[];
  now: () => Date;
  log?: (msg: string) => void;
}

export class AlertService {
  private findingsReadAt = 0;

  constructor(private readonly deps: AlertDeps) {}

  private get db() {
    return this.deps.repos.user.db;
  }

  private cursor(): Cursor | null {
    const raw = this.deps.repos.user.setting(CURSOR);
    return raw ? (JSON.parse(raw) as Cursor) : null;
  }

  private setCursor(c: Cursor): void {
    this.deps.repos.user.setSetting(CURSOR, JSON.stringify(c), this.deps.now().toISOString());
  }

  private newestChange(): Cursor {
    const row = this.deps.repos.fused.db.prepare('SELECT id, at FROM journal ORDER BY id DESC LIMIT 1').get() as Cursor | undefined;
    return row ?? { id: 0, at: null };
  }

  /** A cursor holds while the change it points at is still the one it was: intel.db can be rebuilt. */
  private holds(c: Cursor): boolean {
    if (c.id === 0) return true;
    const row = this.deps.repos.fused.db.prepare('SELECT at FROM journal WHERE id = ?').get(c.id) as { at: string } | undefined;
    return !!row && row.at === c.at;
  }

  /** Before any live collection: the rules begin at the newest change held, so nothing recorded earlier alerts. */
  start(): void {
    const at = this.deps.now().toISOString();
    if (!this.deps.repos.user.setting(SINCE)) this.deps.repos.user.setSetting(SINCE, at, at);
    const c = this.cursor();
    if (!c || !this.holds(c)) {
      if (c) this.deps.log?.('alerts: the collected data was rebuilt; the rules start again from its newest change');
      this.setCursor(this.newestChange());
    }
  }

  rulesOn(): Set<ApiAlertRuleId> {
    const set = new Map((this.db.prepare('SELECT rule_id, enabled FROM alert_rules').all() as { rule_id: string; enabled: number }[]).map((r) => [r.rule_id, r.enabled === 1]));
    return new Set(ALERT_RULES.filter((r) => set.get(r.id) ?? r.onByDefault).map((r) => r.id));
  }

  setRule(id: ApiAlertRuleId, on: boolean): void {
    this.db
      .prepare('INSERT INTO alert_rules (rule_id, enabled, updated_at) VALUES (?, ?, ?) ON CONFLICT (rule_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at')
      .run(id, on ? 1 : 0, this.deps.now().toISOString());
  }

  words(): { word: string; addedAt: string }[] {
    return (this.db.prepare('SELECT word, added_at FROM watch_words ORDER BY word COLLATE NOCASE').all() as { word: string; added_at: string }[]).map((w) => ({ word: w.word, addedAt: w.added_at }));
  }

  /** False when it is not a word that can be kept. */
  addWord(raw: string): boolean {
    const word = normaliseWord(raw);
    if (!word) return false;
    this.db.prepare('INSERT INTO watch_words (word, added_at) VALUES (?, ?) ON CONFLICT (word) DO NOTHING').run(word, this.deps.now().toISOString());
    return true;
  }

  removeWord(word: string): boolean {
    return this.db.prepare('DELETE FROM watch_words WHERE word = ?').run(word).changes > 0;
  }

  /**
   * Read what was recorded since the last check, and the findings when they
   * are due. Returns how many entries were added. Never throws.
   */
  check(opts: { findings?: boolean } = {}): number {
    try {
      return this.read(opts);
    } catch (e) {
      this.deps.log?.(`alerts: the rules could not read the journal: ${(e as Error).message}`);
      return 0;
    }
  }

  private read(opts: { findings?: boolean }): number {
    const t = this.deps.now();
    let cursor = this.cursor();
    if (!cursor || !this.holds(cursor)) {
      this.start();
      cursor = this.cursor()!;
    }
    const r = this.deps.reader(t);
    const on = this.rulesOn();
    const watches = this.deps.repos.user.watches();
    const watched = new Map(watches.map((w) => [w.subject_id, w.label]));
    const via = new Map<string, string>();
    for (const w of watched.keys()) for (const rel of NAMES_RELATIONS) for (const l of r.linksTo(w, rel)) via.set(l.fromId, w);
    const ctx = { on, watched, via, words: this.words().map((w) => w.word) };

    let added = 0;
    const page = this.deps.repos.fused.db.prepare(
      `SELECT j.id, j.at, j.subject_id, j.subject_kind, j.subject_label, j.domain, j.source_id, j.mode, j.field, j.after, j.summary, j.significance,
              r.data_time AS run_data_time
       FROM journal j LEFT JOIN runs r ON r.id = j.run_id
       WHERE j.id > ? ORDER BY j.id LIMIT 2000`,
    );
    for (;;) {
      const rows = page.all(cursor.id) as JournalJoined[];
      if (!rows.length) break;
      this.db.transaction(() => {
        for (const j of rows) {
          const c = matchChange(
            { id: j.id, at: j.at, subjectId: j.subject_id, subjectKind: j.subject_kind, subjectLabel: j.subject_label, domain: j.domain, sourceId: j.source_id, mode: j.mode, field: j.field, after: j.after, summary: j.summary, significance: j.significance },
            ctx,
          );
          if (c && this.add(c, r, { mode: j.mode, dataTime: j.run_data_time, obtainedAt: j.at })) added++;
        }
      })();
      const last = rows.at(-1)!;
      cursor = { id: last.id, at: last.at };
      this.setCursor(cursor);
    }

    if (opts.findings || t.getTime() - this.findingsReadAt >= FINDINGS_EVERY_MS) {
      this.findingsReadAt = t.getTime();
      added += this.readFindings(t, r, on.has('finding'));
    }
    this.deps.repos.user.setSetting(CHECKED, t.toISOString(), t.toISOString());
    return added;
  }

  /** Each finding alerts once; one whose newest evidence was obtained before the rules first started is taken as known. */
  private readFindings(t: Date, r: IntelReader, on: boolean): number {
    const since = this.deps.repos.user.setting(SINCE) ?? t.toISOString();
    const seen = this.db.prepare("SELECT 1 FROM alert_seen WHERE rule_id = 'finding' AND key = ?");
    const mark = this.db.prepare("INSERT OR IGNORE INTO alert_seen (rule_id, key, at) VALUES ('finding', ?, ?)");
    let added = 0;
    for (const f of this.deps.findings(t)) {
      const c = matchFinding(f);
      if (!c || seen.get(f.id)) continue;
      mark.run(f.id, t.toISOString());
      if (!on || c.entry.at <= since) continue;
      const anchor = f.pieces.find((p) => p.role === 'anchor');
      if (this.add(c, r, { mode: anchor?.basis.mode ?? 'live', dataTime: anchor?.basis.dataTime ?? f.time, obtainedAt: c.entry.at })) added++;
    }
    return added;
  }

  /** Put an entry in its rule's alert for the thing it is about, or start one. False when it is held already. */
  private add(c: AlertCandidate, r: IntelReader, basis: { mode: ApiMode; dataTime: string | null; obtainedAt: string | null }): boolean {
    const rule = ALERT_RULES.find((x) => x.id === c.ruleId)!;
    const at = c.entry.at;
    const from = new Date(Date.parse(at) - ALERT_GROUP_HOURS * 3_600_000).toISOString();
    const to = new Date(Date.parse(at) + ALERT_GROUP_HOURS * 3_600_000).toISOString();
    let alert = this.db
      .prepare('SELECT id, first_at, last_at FROM alerts WHERE rule_id = ? AND group_key = ? AND first_at > ? AND first_at < ? ORDER BY first_at DESC LIMIT 1')
      .get(c.ruleId, c.groupKey, from, to) as { id: number; first_at: string; last_at: string } | undefined;
    if (!alert) {
      const id = Number(
        this.db
          .prepare('INSERT INTO alerts (rule_id, rule_version, group_key, title, subject_id, first_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(c.ruleId, rule.version, c.groupKey, c.title, c.subjectId, at, at).lastInsertRowid,
      );
      alert = { id, first_at: at, last_at: at };
    }
    const src = r.source(c.entry.sourceId);
    const put = this.db
      .prepare(
        `INSERT OR IGNORE INTO alert_entries (alert_id, entry_key, at, subject_id, label, summary, significance, source_id, source_name, mode, data_time, data_day, obtained_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        alert.id,
        c.entry.key,
        at,
        c.entry.subjectId,
        c.entry.label,
        c.entry.summary,
        c.entry.significance,
        c.entry.sourceId,
        src?.name ?? c.entry.sourceId,
        basis.mode,
        basis.dataTime,
        src?.dataDay ? 1 : 0,
        basis.obtainedAt,
      );
    if (!put.changes) return false;
    this.db
      .prepare('UPDATE alerts SET first_at = MIN(first_at, ?), last_at = MAX(last_at, ?), read_at = NULL WHERE id = ?')
      .run(at, at, alert.id);
    return true;
  }

  unread(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE read_at IS NULL').get() as { n: number }).n;
  }

  /** Mark alerts read: those named, or every one. */
  markRead(ids?: number[]): number {
    const at = this.deps.now().toISOString();
    if (!ids) this.db.prepare('UPDATE alerts SET read_at = ? WHERE read_at IS NULL').run(at);
    else {
      const one = this.db.prepare('UPDATE alerts SET read_at = ? WHERE id = ? AND read_at IS NULL');
      this.db.transaction(() => ids.forEach((id) => one.run(at, id)))();
    }
    return this.unread();
  }

  rules(): ApiAlertRule[] {
    const on = this.rulesOn();
    const words = this.words().length;
    const watches = this.deps.repos.user.watches().length;
    return ALERT_RULES.map((d) => ({
      id: d.id,
      version: d.version,
      title: d.title,
      fires: d.fires,
      method: d.method,
      on: on.has(d.id),
      onByDefault: d.onByDefault,
      why: d.why,
      idle: !on.has(d.id) ? null : d.id === 'word' && !words ? NO_WORDS : d.id === 'watched' && !watches ? NO_WATCHES : null,
    }));
  }

  list(): ApiAlerts {
    const rows = this.db.prepare('SELECT * FROM alerts ORDER BY last_at DESC, id DESC LIMIT 100').all() as AlertRow[];
    const entriesOf = this.db.prepare('SELECT * FROM alert_entries WHERE alert_id = ? ORDER BY at DESC, rowid');
    const alerts: ApiAlert[] = rows.map((a) => {
      const entries: ApiAlertEntry[] = (entriesOf.all(a.id) as EntryRow[]).map((e) => ({
        key: e.entry_key,
        at: e.at,
        subjectId: e.subject_id,
        label: e.label,
        summary: e.summary,
        significance: e.significance,
        basis: { sourceId: e.source_id, sourceName: e.source_name, mode: e.mode, dataTime: e.data_time, ...(e.data_day ? { day: true as const } : {}), obtainedAt: e.obtained_at, stale: false },
      }));
      const level = entries.reduce<Severity>((m, e) => (SEVERITY_ORDER[e.significance] > SEVERITY_ORDER[m] ? e.significance : m), 'routine');
      const rule = ALERT_RULES.find((x) => x.id === a.rule_id);
      return {
        id: a.id,
        rule: { id: a.rule_id, version: a.rule_version, title: rule?.title ?? a.rule_id },
        title: a.title,
        subjectId: a.subject_id,
        firstAt: a.first_at,
        lastAt: a.last_at,
        read: !!a.read_at,
        level,
        entries,
      };
    });
    const r = this.deps.reader(this.deps.now());
    return {
      alerts,
      unread: this.unread(),
      rules: this.rules(),
      words: this.words(),
      since: this.deps.repos.user.setting(SINCE),
      checkedAt: this.deps.repos.user.setting(CHECKED),
      sampleOnly: r.sources().every((s) => s.mode === 'sample' || s.mode === 'none'),
    };
  }
}

/** The service as the app runs it: the same reader and findings as the brief. */
export function alertService(opts: { repos: Repos; sources: readonly DefinedSource[]; gateway: EgressGateway | null; offline: boolean; now?: () => Date; log?: (msg: string) => void }): AlertService {
  const now = opts.now ?? (() => new Date());
  const reader = (t: Date) => new StoreReader(opts.repos, opts.sources, opts.gateway, t, opts.offline);
  return new AlertService({ repos: opts.repos, reader, findings: (t) => findings({ r: reader(t), geo: GEO }).findings, now, log: opts.log });
}

export const ALERT_RULE_IDS = new Set<string>(ALERT_RULES.map((r) => r.id));

export function alertRoutes(app: FastifyInstance, deps: { alerts: AlertService }): void {
  const { alerts } = deps;
  app.get('/api/alerts', async (): Promise<ApiAlerts> => alerts.list());
  app.get('/api/alerts/unread', async () => ({ unread: alerts.unread() }));
  app.post<{ Body: { ids?: unknown } }>('/api/alerts/read', async (req, reply) => {
    const ids = req.body?.ids;
    if (ids !== undefined && !(Array.isArray(ids) && ids.length <= 500 && ids.every((x) => Number.isInteger(x)))) return reply.code(400).send({ error: 'bad-ids' });
    return { unread: alerts.markRead(ids as number[] | undefined) };
  });
  app.put<{ Params: { id: string }; Body: { on?: unknown } }>('/api/alerts/rules/:id', async (req, reply) => {
    if (!ALERT_RULE_IDS.has(req.params.id)) return reply.code(404).send({ error: 'unknown-rule' });
    if (typeof req.body?.on !== 'boolean') return reply.code(400).send({ error: 'bad-switch' });
    alerts.setRule(req.params.id as ApiAlertRuleId, req.body.on);
    return { rules: alerts.rules() };
  });
  app.post<{ Body: { word?: unknown } }>('/api/alerts/words', async (req, reply) => {
    const word = req.body?.word;
    if (typeof word !== 'string' || !alerts.addWord(word)) return reply.code(400).send({ error: 'bad-word', note: 'A word is 2 to 60 characters.' });
    return { words: alerts.words(), rules: alerts.rules() };
  });
  app.delete<{ Params: { word: string } }>('/api/alerts/words/:word', async (req, reply) => {
    if (!alerts.removeWord(req.params.word)) return reply.code(404).send({ error: 'unknown-word' });
    return { words: alerts.words(), rules: alerts.rules() };
  });
}

