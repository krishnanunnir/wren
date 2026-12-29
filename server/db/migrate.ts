import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = 4;
const SCHEMA_PATH = path.resolve(import.meta.dirname, 'schema.sql');

/**
 * Objects that must exist for the schema to count as applied. Checking them
 * (not just `user_version`) makes a half-applied or hand-edited database heal
 * itself on the next boot instead of failing later with "no such table".
 */
const SENTINELS = [
  'app_state',
  'users',
  'follows',
  'posts',
  'likes',
  'polls',
  'user_interest_profile',
  'post_impressions',
  'notifications',
  'posts_fts',
  'posts_fts_ai',
  'oauth_accounts',
  'password_credentials',
  'sessions',
];

interface LoadedSchema {
  pragmas: string[];
  ddl: string;
}

let cached: LoadedSchema | null = null;

/**
 * Split the schema into connection pragmas and DDL. The pragmas must run
 * outside the migration transaction: `journal_mode` cannot change inside one
 * and `foreign_keys` is silently ignored there.
 */
function loadSchema(): LoadedSchema {
  if (cached) return cached;
  const raw = readFileSync(SCHEMA_PATH, 'utf8');
  const pragmas: string[] = [];
  const ddl: string[] = [];
  for (const line of raw.split('\n')) {
    if (/^\s*pragma\s/i.test(line)) {
      const pragma = line.trim();
      pragmas.push(pragma.endsWith(';') ? pragma : `${pragma};`);
    } else {
      ddl.push(line);
    }
  }
  cached = { pragmas, ddl: ddl.join('\n') };
  return cached;
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return row ? Number(row.user_version) : 0;
}

function hasSentinels(db: DatabaseSync): boolean {
  const check = db.prepare(
    "SELECT name FROM sqlite_master WHERE name = ? AND type IN ('table','trigger','index','view')",
  );
  for (const name of SENTINELS) {
    if (!check.get(name)) return false;
  }
  return true;
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[];
  return rows.some((row) => row.name === column);
}

function hasTable(db: DatabaseSync, table: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table),
  );
}

/**
 * Apply `schema.sql`. Idempotent by construction: every statement in the file
 * is `CREATE ... IF NOT EXISTS`, so a clean boot and a re-run are both safe,
 * and the whole DDL body is wrapped in one transaction so a partial schema can
 * never persist.
 */
export function migrate(db: DatabaseSync): void {
  const version = readUserVersion(db);
  if (
    version >= SCHEMA_VERSION &&
    hasSentinels(db) &&
    hasColumn(db, 'users', 'avatar_url') &&
    hasColumn(db, 'users', 'needs_onboarding')
  ) {
    return;
  }

  const { pragmas, ddl } = loadSchema();

  for (const pragma of pragmas) db.exec(pragma);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(ddl);
    // Upgrade v1/v2 databases in-place without losing existing data.
    if (hasTable(db, 'users') && !hasColumn(db, 'users', 'avatar_url')) {
      db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''");
    }
    if (hasTable(db, 'users') && !hasColumn(db, 'users', 'needs_onboarding')) {
      db.exec('ALTER TABLE users ADD COLUMN needs_onboarding INTEGER NOT NULL DEFAULT 0');
    }
    // PRAGMA user_version cannot be parameterized — interpolate the constant only.
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back by SQLite; surface the original failure.
    }
    throw error;
  }
}
