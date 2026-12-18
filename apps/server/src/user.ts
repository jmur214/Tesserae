/** What only you make: visits, watches, settings and cases. Kept in user.db, never rebuilt. */
import type { DB } from './db';
import { checkGnssAreas, DEFAULT_GNSS_AREAS, type GnssArea } from '@tesserae/sources';
import { InterestMatcher, SoftwareMatcher, interestId, placeRound, softwareId, softwareLabel, type ProfileInterest, type ProfileSoftware } from '@tesserae/analysis';

/** A visit ends after this long without opening the brief. */
export const VISIT_GAP_MS = 30 * 60_000;

export interface WatchRow {
  subject_id: string;
  kind: string;
  label: string;
  added_at: string;
}

export interface CaseRow {
  id: string;
  title: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CaseItemRow {
  case_id: string;
  subject_id: string;
  kind: string;
  note: string;
  pinned_at: string;
  snapshot: string;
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

  clearSetting(key: string): void {
    this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  /** The areas sampled for recent GNSS interference: yours, or the hot spots until you choose. */
  gnssAreas(): { areas: GnssArea[]; chosen: boolean } {
    const raw = this.setting('gnss-areas');
    if (raw !== null) {
      const areas = checkGnssAreas(JSON.parse(raw) as unknown);
      if (typeof areas !== 'string') return { areas, chosen: true };
    }
    return { areas: [...DEFAULT_GNSS_AREAS], chosen: false };
  }

  /** Lookup services stay off until you turn local-only off. */
  localOnly(): boolean {
    return this.setting('local-only') !== 'off';
  }

  cases(): (CaseRow & { items: number })[] {
    return this.db
      .prepare(
        `SELECT c.id, c.title, c.notes, c.created_at, c.updated_at, COUNT(i.subject_id) AS items
         FROM cases c LEFT JOIN case_items i ON i.case_id = c.id GROUP BY c.id ORDER BY c.updated_at DESC`,
      )
      .all() as (CaseRow & { items: number })[];
  }

  caseById(id: string): CaseRow | null {
    return (this.db.prepare('SELECT id, title, notes, created_at, updated_at FROM cases WHERE id = ?').get(id) as CaseRow | undefined) ?? null;
  }

  caseItems(caseId: string): CaseItemRow[] {
    return this.db.prepare('SELECT case_id, subject_id, kind, note, pinned_at, snapshot FROM case_items WHERE case_id = ? ORDER BY pinned_at, rowid').all(caseId) as CaseItemRow[];
  }

  /** Every pinned subject, across all cases. */
  pinnedSubjects(): string[] {
    return (this.db.prepare('SELECT DISTINCT subject_id FROM case_items').all() as { subject_id: string }[]).map((r) => r.subject_id);
  }

  createCase(id: string, title: string, at: string): void {
    this.db.prepare('INSERT INTO cases (id, title, notes, created_at, updated_at) VALUES (?, ?, \'\', ?, ?)').run(id, title, at, at);
  }

  updateCase(id: string, patch: { title?: string; notes?: string }, at: string): boolean {
    const c = this.caseById(id);
    if (!c) return false;
    this.db.prepare('UPDATE cases SET title = ?, notes = ?, updated_at = ? WHERE id = ?').run(patch.title ?? c.title, patch.notes ?? c.notes, at, id);
    return true;
  }

  deleteCase(id: string): boolean {
    return this.db.transaction(() => {
      this.db.prepare('DELETE FROM case_items WHERE case_id = ?').run(id);
      return this.db.prepare('DELETE FROM cases WHERE id = ?').run(id).changes > 0;
    })();
  }

  /** Pin, or re-pin with a fresh snapshot. A note already written is kept unless a new one is given. */
  pin(caseId: string, row: Omit<CaseItemRow, 'case_id' | 'note'> & { note?: string }, at: string): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO case_items (case_id, subject_id, kind, note, pinned_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (case_id, subject_id) DO UPDATE SET pinned_at = excluded.pinned_at, snapshot = excluded.snapshot,
             note = CASE WHEN ? IS NULL THEN note ELSE excluded.note END`,
        )
        .run(caseId, row.subject_id, row.kind, row.note ?? '', row.pinned_at, row.snapshot, row.note ?? null);
      this.db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(at, caseId);
    })();
  }

  setItemNote(caseId: string, subjectId: string, note: string, at: string): boolean {
    const n = this.db.prepare('UPDATE case_items SET note = ? WHERE case_id = ? AND subject_id = ?').run(note, caseId, subjectId).changes;
    if (n) this.db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(at, caseId);
    return n > 0;
  }

  /** The software you run, oldest first. */
  software(): ProfileSoftware[] {
    return (
      this.db.prepare('SELECT id, kind, vendor, product, repo, label, added_at FROM profile_software ORDER BY added_at, rowid').all() as {
        id: string;
        kind: 'product' | 'repo';
        vendor: string | null;
        product: string | null;
        repo: string | null;
        label: string;
        added_at: string;
      }[]
    ).map((r) => ({ id: r.id, kind: r.kind, vendor: r.vendor, product: r.product, repo: r.repo, label: r.label, addedAt: r.added_at }));
  }

  softwareMatcher(): SoftwareMatcher {
    return new SoftwareMatcher(this.software());
  }

  /** Add a spelling. Stored case-folded; the label keeps it as the source wrote it. Adding it again changes nothing. */
  addSoftware(e: { kind: 'product'; vendor: string; product: string } | { kind: 'repo'; repo: string }, at: string): ProfileSoftware {
    const id = softwareId(e);
    const row =
      e.kind === 'product'
        ? { kind: 'product', vendor: e.vendor.trim().toLowerCase(), product: e.product.trim().toLowerCase(), repo: null, label: softwareLabel(e.vendor, e.product) }
        : { kind: 'repo', vendor: null, product: null, repo: e.repo.trim().toLowerCase(), label: e.repo.trim().toLowerCase() };
    this.db
      .prepare('INSERT INTO profile_software (id, kind, vendor, product, repo, label, added_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING')
      .run(id, row.kind, row.vendor, row.product, row.repo, row.label, at);
    return this.software().find((s) => s.id === id)!;
  }

  removeSoftware(id: string): boolean {
    return this.db.prepare('DELETE FROM profile_software WHERE id = ?').run(id).changes > 0;
  }

  /** Places, countries and satellites you follow, oldest first. */
  interests(): ProfileInterest[] {
    const rows = this.db.prepare('SELECT id, kind, label, lat, lon, radius_km, iso2, iso3, norad, added_at FROM profile_interest ORDER BY added_at, rowid').all() as {
      id: string;
      kind: ProfileInterest['kind'];
      label: string;
      lat: number | null;
      lon: number | null;
      radius_km: number | null;
      iso2: string | null;
      iso3: string | null;
      norad: number | null;
      added_at: string;
    }[];
    return rows.flatMap((r): ProfileInterest[] => {
      const base = { id: r.id, label: r.label, addedAt: r.added_at };
      if (r.kind === 'place' && r.lat !== null && r.lon !== null && r.radius_km !== null) return [{ ...base, kind: 'place', lat: r.lat, lon: r.lon, radiusKm: r.radius_km }];
      if (r.kind === 'country' && r.iso2) return [{ ...base, kind: 'country', iso2: r.iso2, iso3: r.iso3 }];
      if (r.kind === 'satellite' && r.norad !== null) return [{ ...base, kind: 'satellite', norad: r.norad }];
      return [];
    });
  }

  interestMatcher(): InterestMatcher {
    return new InterestMatcher(this.interests());
  }

  /** Follow a place, country or satellite. Following it again changes nothing, except a place's name. */
  addInterest(
    e: { kind: 'place'; label: string; lat: number; lon: number; radiusKm: number } | { kind: 'country'; label: string; iso2: string; iso3: string | null } | { kind: 'satellite'; label: string; norad: number },
    at: string,
  ): ProfileInterest {
    const id = interestId(e);
    const row =
      e.kind === 'place'
        ? { lat: placeRound(e.lat), lon: placeRound(e.lon), radius: e.radiusKm, iso2: null, iso3: null, norad: null }
        : e.kind === 'country'
          ? { lat: null, lon: null, radius: null, iso2: e.iso2.toUpperCase(), iso3: e.iso3, norad: null }
          : { lat: null, lon: null, radius: null, iso2: null, iso3: null, norad: e.norad };
    this.db
      .prepare(
        `INSERT INTO profile_interest (id, kind, label, lat, lon, radius_km, iso2, iso3, norad, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET label = CASE WHEN excluded.kind = 'place' THEN excluded.label ELSE profile_interest.label END`,
      )
      .run(id, e.kind, e.label, row.lat, row.lon, row.radius, row.iso2, row.iso3, row.norad, at);
    return this.interests().find((x) => x.id === id)!;
  }

  removeInterest(id: string): boolean {
    return this.db.prepare('DELETE FROM profile_interest WHERE id = ?').run(id).changes > 0;
  }

  unpin(caseId: string, subjectId: string, at: string): boolean {
    const n = this.db.prepare('DELETE FROM case_items WHERE case_id = ? AND subject_id = ?').run(caseId, subjectId).changes;
    if (n) this.db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(at, caseId);
    return n > 0;
  }
}
