/** What only you make: visits and watches. Kept in user.db, never rebuilt. */
import type { DB } from './db';

/** A visit ends after this long without opening the brief. */
export const VISIT_GAP_MS = 30 * 60_000;

export interface WatchRow {
  subject_id: string;
  kind: string;
  label: string;
  added_at: string;
}

export class UserStore {
  constructor(readonly db: DB) {}

  /**
   * Record that the brief was opened and say when you last looked: the end
   * of your previous visit. Opening it again within half an hour is the same
   * visit, so a refresh never empties "since you last looked".
   */
  visit(now: Date): { since: string | null; visitStarted: string } {
    const at = now.toISOString();
    const rows = this.db.prepare('SELECT id, at, last_seen FROM visits ORDER BY id DESC LIMIT 2').all() as {
      id: number;
      at: string;
      last_seen: string | null;
    }[];
    const current = rows[0];
    if (current && now.getTime() - Date.parse(current.last_seen ?? current.at) < VISIT_GAP_MS) {
      this.db.prepare('UPDATE visits SET last_seen = ? WHERE id = ?').run(at, current.id);
      const previous = rows[1];
      return { since: previous ? (previous.last_seen ?? previous.at) : null, visitStarted: current.at };
    }
    this.db.prepare('INSERT INTO visits (at, last_seen) VALUES (?, ?)').run(at, at);
    return { since: current ? (current.last_seen ?? current.at) : null, visitStarted: at };
  }

  /** The cursor without recording a visit. */
  lastLooked(now: Date): string | null {
    const rows = this.db.prepare('SELECT at, last_seen FROM visits ORDER BY id DESC LIMIT 2').all() as { at: string; last_seen: string | null }[];
    const current = rows[0];
    if (current && now.getTime() - Date.parse(current.last_seen ?? current.at) < VISIT_GAP_MS) {
      return rows[1] ? (rows[1].last_seen ?? rows[1].at) : null;
    }
    return current ? (current.last_seen ?? current.at) : null;
  }

  watches(): WatchRow[] {
    return this.db.prepare('SELECT subject_id, kind, label, added_at FROM watches ORDER BY added_at DESC').all() as WatchRow[];
  }

  watchedIds(): Set<string> {
    return new Set((this.db.prepare('SELECT subject_id FROM watches').all() as { subject_id: string }[]).map((r) => r.subject_id));
  }

  watch(subjectId: string, kind: string, label: string, at: string): void {
    this.db
      .prepare('INSERT INTO watches (subject_id, kind, label, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (subject_id) DO UPDATE SET label = excluded.label')
      .run(subjectId, kind, label, at);
  }

  unwatch(subjectId: string): boolean {
    return this.db.prepare('DELETE FROM watches WHERE subject_id = ?').run(subjectId).changes > 0;
  }

  setting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string, at: string): void {
    this.db
      .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(key, value, at);
  }

  /** Lookup services stay off until you turn local-only off. */
  localOnly(): boolean {
    return this.setting('local-only') !== 'off';
  }
}
