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
