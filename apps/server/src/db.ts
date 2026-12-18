/**
 * Two SQLite files, kept apart on purpose:
 *
 * - intel.db holds everything collected. It can be deleted and rebuilt from
 *   the sources and samples at any time.
 * - user.db holds what only you can make: settings, notes, cases, watches.
 *   Nothing ever rebuilds or overwrites it.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';

export type DB = Database.Database;

/** Each entry is one schema version. Append only: never edit a released step. */
const INTEL_MIGRATIONS: string[] = [
  `
  -- The run ledger: one row per attempt, live or from a sample.
  CREATE TABLE runs (
    id            INTEGER PRIMARY KEY,
    source_id     TEXT NOT NULL,
    endpoint      TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('live', 'sample')),
    started_at    TEXT NOT NULL,
    finished_at   TEXT NOT NULL,
    outcome       TEXT NOT NULL CHECK (outcome IN ('ok', 'flagged', 'failed')),
    http_status   INTEGER,
    records       INTEGER NOT NULL DEFAULT 0,
    rejected      INTEGER NOT NULL DEFAULT 0,
    source_total  INTEGER,
    data_time     TEXT,
    obtained_at   TEXT,
    raw_sha256    TEXT,
    url           TEXT,
    error         TEXT,
    checks        TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX runs_by_endpoint ON runs (source_id, endpoint, id DESC);

  -- Raw responses by content hash: the evidence behind every figure.
  CREATE TABLE raw (
    sha256        TEXT PRIMARY KEY,
    body          BLOB NOT NULL,
    content_type  TEXT,
    first_stored  TEXT NOT NULL
  );

  -- The latest good state of each endpoint. Replaced, never appended:
  -- the app shows the latest state, not a rolling window.
  CREATE TABLE endpoint_state (
    source_id     TEXT NOT NULL,
    endpoint      TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('live', 'sample')),
    run_id        INTEGER NOT NULL REFERENCES runs (id),
    data_time     TEXT,
    obtained_at   TEXT NOT NULL,
    records       INTEGER NOT NULL,
    records_json  TEXT NOT NULL,
    PRIMARY KEY (source_id, endpoint)
  );

  -- Schema v1 of the fused model, filled from M1 on.
  CREATE TABLE entities (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    label         TEXT NOT NULL,
    first_seen    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE claims (
    entity_id     TEXT NOT NULL REFERENCES entities (id),
    source_id     TEXT NOT NULL,
    data_time     TEXT,
    body          TEXT NOT NULL,
    raw_sha256    TEXT,
    PRIMARY KEY (entity_id, source_id)
  );
  CREATE TABLE links (
    from_id       TEXT NOT NULL,
    relation      TEXT NOT NULL,
    to_id         TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    data_time     TEXT,
    PRIMARY KEY (from_id, relation, to_id, source_id)
  );
  CREATE INDEX links_to ON links (to_id);
  CREATE TABLE events (
    id            TEXT PRIMARY KEY,
    source_id     TEXT NOT NULL,
    evidence_kind TEXT NOT NULL,
    domain        TEXT NOT NULL,
    time          TEXT NOT NULL,
    end_time      TEXT,
    title         TEXT NOT NULL,
    lat           REAL,
    lon           REAL,
    entities      TEXT NOT NULL DEFAULT '[]',
    body          TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX events_by_time ON events (domain, time DESC);
  CREATE TABLE changes (
    id            INTEGER PRIMARY KEY,
    entity_id     TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    field         TEXT NOT NULL,
    before        TEXT,
    after         TEXT,
    first_seen    TEXT NOT NULL
  );
  CREATE INDEX changes_by_time ON changes (first_seen DESC);

  -- Hosts paused after an error, kept across restarts until a person resets them.
  CREATE TABLE halted_hosts (
    host          TEXT PRIMARY KEY,
    reason        TEXT NOT NULL,
    since         TEXT NOT NULL
  );
  `,
  `
  -- v2 (M1): normalised records, the change journal and event timing.
  ALTER TABLE entities ADD COLUMN label_rank INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE entities ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
  CREATE INDEX entities_by_kind ON entities (kind);

  ALTER TABLE claims ADD COLUMN endpoint TEXT;
  ALTER TABLE claims ADD COLUMN mode TEXT;
  ALTER TABLE claims ADD COLUMN obtained_at TEXT;
  CREATE INDEX claims_by_source ON claims (source_id);

  ALTER TABLE events ADD COLUMN type TEXT NOT NULL DEFAULT '';
  ALTER TABLE events ADD COLUMN endpoint TEXT;
  ALTER TABLE events ADD COLUMN mode TEXT;
  -- When Tesserae first saw the event: the obtained time of the data that held it.
  ALTER TABLE events ADD COLUMN first_seen TEXT;
  ALTER TABLE events ADD COLUMN updated_at TEXT;
  CREATE INDEX events_by_source ON events (source_id, time DESC);

  -- Replaced by the journal: nothing was ever written to it.
  DROP TABLE changes;

  -- What changed, in plain words, and how much it matters. Written only after
  -- an endpoint's first load, so a first load never floods "since you last looked".
  CREATE TABLE journal (
    id            INTEGER PRIMARY KEY,
    at            TEXT NOT NULL,
    subject_id    TEXT NOT NULL,
    subject_kind  TEXT NOT NULL,
    subject_label TEXT NOT NULL,
    domain        TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('live', 'sample')),
    run_id        INTEGER,
    field         TEXT NOT NULL,
    before        TEXT,
    after         TEXT,
    summary       TEXT NOT NULL,
    significance  TEXT NOT NULL CHECK (significance IN ('routine', 'elevated', 'high', 'severe'))
  );
  CREATE INDEX journal_by_time ON journal (at DESC);
  CREATE INDEX journal_by_subject ON journal (subject_id);
  `,
  `
  -- v3 (M6): endpoints kept one record per UTC day, for as many days as the
  -- endpoint asks (thermal hotspots: the 60 days a base rate needs). A day is
  -- replaced only by a fetch that holds at least as much of it.
  CREATE TABLE endpoint_days (
    source_id     TEXT NOT NULL,
    endpoint      TEXT NOT NULL,
    day           TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('live', 'sample')),
    run_id        INTEGER NOT NULL REFERENCES runs (id),
    obtained_at   TEXT NOT NULL,
    size          INTEGER NOT NULL,
    record_json   TEXT NOT NULL,
    PRIMARY KEY (source_id, endpoint, day)
  );
  `,
];

const USER_MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (
    key           TEXT PRIMARY KEY,
    value         TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE visits (
    id            INTEGER PRIMARY KEY,
    at            TEXT NOT NULL
  );
  `,
  `
  -- v2 (M1): a visit is a session; "since you last looked" reads from the end of the previous one.
  ALTER TABLE visits ADD COLUMN last_seen TEXT;
  UPDATE visits SET last_seen = at;

  CREATE TABLE watches (
    subject_id    TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,
    label         TEXT NOT NULL,
    added_at      TEXT NOT NULL
  );
  `,
  `
  -- v3 (M4): cases. A pin freezes what the sources said, with the hash of the raw response,
  -- so the evidence survives a rebuild of intel.db.
  CREATE TABLE cases (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    notes         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE case_items (
    case_id       TEXT NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
    subject_id    TEXT NOT NULL,
    kind          TEXT NOT NULL,
    note          TEXT NOT NULL DEFAULT '',
    pinned_at     TEXT NOT NULL,
    snapshot      TEXT NOT NULL,
    PRIMARY KEY (case_id, subject_id)
  );
  `,
  `
  -- v4 (M7): standing rules and the alerts they raise. An alert holds what one rule found for one
  -- thing within six hours; each entry keeps its source and times, so it survives a rebuild of intel.db.
  CREATE TABLE alert_rules (
    rule_id       TEXT PRIMARY KEY,
    enabled       INTEGER NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE watch_words (
    word          TEXT PRIMARY KEY COLLATE NOCASE,
    added_at      TEXT NOT NULL
  );
  CREATE TABLE alerts (
    id            INTEGER PRIMARY KEY,
    rule_id       TEXT NOT NULL,
    rule_version  INTEGER NOT NULL,
    group_key     TEXT NOT NULL,
    title         TEXT NOT NULL,
    subject_id    TEXT,
    first_at      TEXT NOT NULL,
    last_at       TEXT NOT NULL,
    read_at       TEXT
  );
  CREATE INDEX alerts_by_group ON alerts (rule_id, group_key, first_at DESC);
  CREATE INDEX alerts_by_time ON alerts (last_at DESC);
  CREATE TABLE alert_entries (
    alert_id      INTEGER NOT NULL REFERENCES alerts (id) ON DELETE CASCADE,
    entry_key     TEXT NOT NULL,
    at            TEXT NOT NULL,
    subject_id    TEXT NOT NULL,
    label         TEXT NOT NULL,
    summary       TEXT NOT NULL,
    significance  TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    source_name   TEXT NOT NULL,
    mode          TEXT NOT NULL,
    data_time     TEXT,
    data_day      INTEGER NOT NULL DEFAULT 0,
    obtained_at   TEXT,
    PRIMARY KEY (alert_id, entry_key)
  );
  -- Findings already known: each alerts once at most, and those held at the first start never.
  CREATE TABLE alert_seen (
    rule_id       TEXT NOT NULL,
    key           TEXT NOT NULL,
    at            TEXT NOT NULL,
    PRIMARY KEY (rule_id, key)
  );
  `,
  `
  -- v5 (M9): the software you run, by identifier only: a vendor and product exactly as a source
  -- spells them (case-folded), or a GitHub repository. Never sent anywhere.
  CREATE TABLE profile_software (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('product', 'repo')),
    vendor        TEXT,
    product       TEXT,
    repo          TEXT,
    label         TEXT NOT NULL,
    added_at      TEXT NOT NULL
  );
  `,
  `
  -- v6 (M9 part 2): places, countries and satellites you follow. A place's position is kept to
  -- two decimals. Never sent anywhere, and never used to choose what a source is asked.
  CREATE TABLE profile_interest (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('place', 'country', 'satellite')),
    label         TEXT NOT NULL,
    lat           REAL,
    lon           REAL,
    radius_km     INTEGER,
    iso2          TEXT,
    iso3          TEXT,
    norad         INTEGER,
    added_at      TEXT NOT NULL
  );
  `,
];

function migrate(db: DB, steps: string[]): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current > steps.length) {
    throw new Error(`${db.name} is schema version ${current}, newer than this build knows (${steps.length}). Update the app.`);
  }
  for (let v = current; v < steps.length; v++) {
    db.transaction(() => {
      db.exec(steps[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

function open(path: string, steps: string[]): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db, steps);
  return db;
}

export interface Stores {
  intel: DB;
  user: DB;
  close(): void;
}

export function openStores(dataDir: string): Stores {
  mkdirSync(dataDir, { recursive: true });
  const intel = open(join(dataDir, 'intel.db'), INTEL_MIGRATIONS);
  const user = open(join(dataDir, 'user.db'), USER_MIGRATIONS);
  return {
    intel,
    user,
    close() {
      intel.close();
      user.close();
    },
  };
}

/** user.db alone, for the command line: where a source keeps a credential it renews. */
export function openUserDb(dataDir: string): DB {
  mkdirSync(dataDir, { recursive: true });
  return open(join(dataDir, 'user.db'), USER_MIGRATIONS);
}

/** For tests: both stores in memory. */
export function memoryStores(): Stores {
  const intel = new Database(':memory:');
  const user = new Database(':memory:');
  migrate(intel, INTEL_MIGRATIONS);
  migrate(user, USER_MIGRATIONS);
  return {
    intel,
    user,
    close() {
      intel.close();
      user.close();
    },
  };
}
