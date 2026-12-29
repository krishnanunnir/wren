import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';
import { migrate } from './migrate.ts';

const isMemoryPath = (dbPath: string): boolean =>
  dbPath === ':memory:' || dbPath.startsWith('file::memory:');

/**
 * The database file. `WREN_DB_PATH` wins so tests and benchmarks can point at
 * a temp file (or `:memory:`); otherwise it is `data/wren.db` under the cwd.
 * `process.cwd()` — not `import.meta.dirname` — because `npm run dev|start`
 * always runs from the repo root and a clone may live anywhere.
 */
export const DB_PATH: string = process.env.WREN_DB_PATH
  ? isMemoryPath(process.env.WREN_DB_PATH)
    ? process.env.WREN_DB_PATH
    : path.resolve(process.env.WREN_DB_PATH)
  : path.resolve(process.cwd(), 'data/wren.db');

/**
 * Per-connection pragmas. `foreign_keys` and `busy_timeout` do not persist in
 * the file: they must be set on every open or `ON DELETE CASCADE` is decorative.
 * `journal_mode = WAL` cannot run inside a transaction, so this block runs
 * before the migration starts one.
 */
const PRAGMAS = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA temp_store = MEMORY;
  PRAGMA cache_size = -32000;
  PRAGMA wal_autocheckpoint = 1000;
  PRAGMA mmap_size = 268435456;
  PRAGMA analysis_limit = 1000;
`;

function configure(db: DatabaseSync): void {
  db.exec(PRAGMAS);
  try {
    db.exec('PRAGMA optimize = 0x10002;');
  } catch {
    // Older SQLite builds without 0x10002 mask fall back cleanly.
    db.exec('PRAGMA optimize;');
  }
}

/**
 * Open (and migrate) a database at an explicit path. Use this for tests and
 * benchmarks; production code paths go through `getDb()`.
 */
export function openDb(dbPath: string): DatabaseSync {
  if (!isMemoryPath(dbPath)) mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  configure(db);
  migrate(db);
  return db;
}

let singleton: DatabaseSync | null = null;

/** `isOpen` exists on modern Node; treat an unknown runtime as open. */
const isOpen = (db: DatabaseSync): boolean => {
  const flag = (db as unknown as { isOpen?: boolean }).isOpen;
  return flag === undefined ? true : flag;
};

/**
 * The one connection per process. `DatabaseSync` is synchronous and
 * single-threaded; a second handle only adds lock contention and `SQLITE_BUSY`.
 * A handle closed behind our back (a test calling `db.close()`) is reopened
 * rather than returned dead.
 */
export function getDb(): DatabaseSync {
  if (singleton && isOpen(singleton)) return singleton;
  singleton = openDb(DB_PATH);
  return singleton;
}

export function closeDb(): void {
  if (!singleton) return;
  singleton.close();
  singleton = null;
}

/**
 * Prepared statements are bound to the connection that created them, so the
 * cache is keyed by connection (WeakMap: a closed db takes its cache with it).
 */
const statementCache = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

export function stmt(db: DatabaseSync, sql: string): StatementSync {
  let bySql = statementCache.get(db);
  if (!bySql) {
    bySql = new Map();
    statementCache.set(db, bySql);
  }
  let prepared = bySql.get(sql);
  if (!prepared) {
    prepared = db.prepare(sql);
    bySql.set(sql, prepared);
  }
  return prepared;
}

/** Prepared statement against the process-wide connection. */
export function q(sql: string): StatementSync {
  return stmt(getDb(), sql);
}

/**
 * SQLite has no boolean type and node:sqlite refuses to bind JS booleans
 * (`Provided value cannot be bound to SQLite parameter`). Always bind `0 | 1`.
 */
export const bool = (v: boolean | 0 | 1 | undefined | null): number => (v ? 1 : 0);

/** Read a 0/1 column back as a boolean. */
export const bit = (v: unknown): boolean => v === 1 || v === 1n || v === true;

/**
 * `BEGIN IMMEDIATE`, not `BEGIN`: the live simulation writes concurrently with
 * request handlers in this same process, and immediate acquisition avoids
 * upgrade deadlocks.
 */
export function tx<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // A failed rollback means the transaction was already gone; the original
      // error is the one worth surfacing.
    }
    throw error;
  }
}

// ---------------------------------------------------------------- app_state

export function getAppState(db: DatabaseSync, key: string): string | null {
  const row = stmt(db, 'SELECT value FROM app_state WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setAppState(db: DatabaseSync, key: string, value: string): void {
  stmt(
    db,
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, Date.now());
}

/**
 * The "me" account, in order of trust: `app_state.current_user_id`, then the
 * row flagged `is_me = 1`, then the lowest user id (a seeded db always has one).
 * Returns 0 only when the users table is empty, i.e. before seeding.
 */
export function getCurrentUserId(db: DatabaseSync): number {
  const stored = getAppState(db, 'current_user_id');
  if (stored !== null) {
    const parsed = Number.parseInt(stored, 10);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }

  const me = stmt(db, 'SELECT id FROM users WHERE is_me = 1 LIMIT 1').get() as
    | { id: number }
    | undefined;
  if (me) return Number(me.id);

  const first = stmt(db, 'SELECT id FROM users ORDER BY id LIMIT 1').get() as
    | { id: number }
    | undefined;
  return first ? Number(first.id) : 0;
}

export function setCurrentUserId(db: DatabaseSync, userId: number): void {
  setAppState(db, 'current_user_id', String(userId));
}
