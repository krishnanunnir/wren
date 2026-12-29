import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { stmt } from '../db/connection.ts';
import { createStarterFollows, pickPalette } from './google.ts';

const scryptAsync = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem?: number },
) => Promise<Buffer>;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const RESERVED_HANDLES = new Set([
  'home',
  'explore',
  'notifications',
  'bookmarks',
  'search',
  'post',
  'posts',
  'api',
  'privacy',
  'admin',
  'settings',
  'algorithm',
  'lab',
  'login',
  'logout',
  'signin',
  'signup',
  'onboarding',
  'u',
  'user',
  'users',
]);

export function validateHandle(
  raw: string,
): { ok: true; handle: string } | { ok: false; reason: string } {
  const handle = raw.trim().replace(/^@/, '').toLowerCase();
  if (handle.length < 3 || handle.length > 20) {
    return { ok: false, reason: 'Username must be 3–20 characters.' };
  }
  if (!/^[a-z0-9_]+$/.test(handle)) {
    return { ok: false, reason: 'Use only lowercase letters, numbers, and underscores.' };
  }
  if (RESERVED_HANDLES.has(handle)) {
    return { ok: false, reason: 'That username is reserved.' };
  }
  return { ok: true, handle };
}

export function validateEmail(
  raw: string,
): { ok: true; email: string } | { ok: false; reason: string } {
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, reason: 'Enter a valid email address.' };
  }
  return { ok: true, email };
}

export function validatePassword(
  raw: string,
): { ok: true; password: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string' || raw.length < 8) {
    return { ok: false, reason: 'Password must be at least 8 characters.' };
  }
  if (raw.length > 128) {
    return { ok: false, reason: 'Password must be at most 128 characters.' };
  }
  return { ok: true, password: raw };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  if (!/^\d+$/.test(parts[1]) || !/^\d+$/.test(parts[2]) || !/^\d+$/.test(parts[3])) return false;
  const N = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  if (N < 1024 || N > 65536 || r < 1 || r > 16 || p < 1 || p > 8) return false;

  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  if (salt.length < 8 || expected.length < 16) return false;

  const derived = await scryptAsync(password, salt, expected.length, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

// Pre-computed dummy hash used when an account does not exist so login timing
// stays uniform regardless of whether the email/username exists.
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword('wren-constant-time-dummy-password');
  return dummyHashPromise;
}

// Simple bounded in-memory sliding-window rate limiter for auth endpoints.
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 25;
const rateBuckets = new Map<string, number[]>();

export function checkAuthRateLimit(key: string): boolean {
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [k, stamps] of rateBuckets) {
      if (stamps.length === 0 || now - stamps[stamps.length - 1] > RATE_WINDOW_MS) {
        rateBuckets.delete(k);
      }
    }
  }
  const existing = rateBuckets.get(key) ?? [];
  const recent = existing.filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_ATTEMPTS) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

export type PasswordAuthResult =
  | { ok: true; userId: number }
  | { ok: false; status: 400 | 401 | 409; code: string; message: string };

export async function registerWithPassword(
  db: DatabaseSync,
  input: {
    email: string;
    handle: string;
    password: string;
    displayName?: string;
  },
): Promise<PasswordAuthResult> {
  const emailCheck = validateEmail(input.email);
  if (!emailCheck.ok) {
    return { ok: false, status: 400, code: 'bad_request', message: emailCheck.reason };
  }

  const handleCheck = validateHandle(input.handle);
  if (!handleCheck.ok) {
    return { ok: false, status: 400, code: 'bad_request', message: handleCheck.reason };
  }

  const passwordCheck = validatePassword(input.password);
  if (!passwordCheck.ok) {
    return { ok: false, status: 400, code: 'bad_request', message: passwordCheck.reason };
  }

  const rawDisplay = (input.displayName ?? '').trim();
  if (rawDisplay.length > 50) {
    return { ok: false, status: 400, code: 'bad_request', message: 'Display name must be at most 50 characters.' };
  }
  const displayName = rawDisplay || handleCheck.handle;

  // Quick pre-check before spending scrypt CPU.
  const handleTaken = stmt(db, 'SELECT id FROM users WHERE handle = ? COLLATE NOCASE').get(handleCheck.handle);
  if (handleTaken) {
    return { ok: false, status: 409, code: 'conflict', message: 'That username is already taken.' };
  }

  const emailTaken = stmt(
    db,
    'SELECT user_id FROM password_credentials WHERE email = ? COLLATE NOCASE',
  ).get(emailCheck.email);
  if (emailTaken) {
    return {
      ok: false,
      status: 409,
      code: 'conflict',
      message: 'An account with this email already exists. Try signing in instead.',
    };
  }

  const oauthEmailTaken = stmt(
    db,
    'SELECT user_id FROM oauth_accounts WHERE email = ? COLLATE NOCASE LIMIT 1',
  ).get(emailCheck.email);
  if (oauthEmailTaken) {
    return {
      ok: false,
      status: 409,
      code: 'conflict',
      message: 'An account with this email already exists. Try signing in with Google.',
    };
  }

  const passwordHash = await hashPassword(passwordCheck.password);
  const now = Date.now();
  const avatarColor = pickPalette(handleCheck.handle);

  db.exec('BEGIN IMMEDIATE');
  try {
    // Re-check uniqueness inside the write transaction to prevent races.
    if (stmt(db, 'SELECT 1 FROM users WHERE handle = ? COLLATE NOCASE').get(handleCheck.handle)) {
      db.exec('ROLLBACK');
      return { ok: false, status: 409, code: 'conflict', message: 'That username is already taken.' };
    }
    if (stmt(db, 'SELECT 1 FROM password_credentials WHERE email = ? COLLATE NOCASE').get(emailCheck.email)) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        code: 'conflict',
        message: 'An account with this email already exists. Try signing in instead.',
      };
    }
    if (stmt(db, 'SELECT 1 FROM oauth_accounts WHERE email = ? COLLATE NOCASE LIMIT 1').get(emailCheck.email)) {
      db.exec('ROLLBACK');
      return {
        ok: false,
        status: 409,
        code: 'conflict',
        message: 'An account with this email already exists. Try signing in with Google.',
      };
    }

    const inserted = stmt(
      db,
      `INSERT INTO users (
         handle, display_name, bio, location, website,
         avatar_seed, avatar_color, avatar_url, banner_color,
         verified_type, followers_count, following_count, posts_count,
         joined_at, is_me, needs_onboarding, persona_topics_json, persona_style, quality_score
       ) VALUES (?, ?, '', '', '', ?, ?, '', '#0f172a', 'none', 0, 0, 0, ?, 0, 0, '[]', 'human', 0.65)`,
    ).run(handleCheck.handle, displayName, handleCheck.handle, avatarColor, now);

    const userId = Number(inserted.lastInsertRowid);

    stmt(
      db,
      `INSERT INTO password_credentials (user_id, email, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(userId, emailCheck.email, passwordHash, now, now);

    stmt(
      db,
      `INSERT OR IGNORE INTO user_interest_profile (
         user_id, topic_weights_json, author_affinities_json, format_prefs_json,
         muted_authors_json, muted_topics_json, algorithm_settings_json,
         signals_processed, updated_at
       ) VALUES (?, '{}', '{}', '{}', '[]', '[]', '{}', 0, ?)`,
    ).run(userId, now);

    createStarterFollows(db, userId, now);

    db.exec('COMMIT');
    return { ok: true, userId };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw error;
  }
}

export async function authenticateWithPassword(
  db: DatabaseSync,
  input: { identifier: string; password: string },
): Promise<PasswordAuthResult> {
  const rawIdentifier = input.identifier.trim();
  const password = input.password;

  if (!rawIdentifier || typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_credentials',
      message: 'Invalid email/username or password.',
    };
  }

  let row: { user_id: number; password_hash: string } | undefined;
  if (rawIdentifier.includes('@') && !rawIdentifier.startsWith('@')) {
    row = stmt(
      db,
      'SELECT user_id, password_hash FROM password_credentials WHERE email = ? COLLATE NOCASE',
    ).get(rawIdentifier.toLowerCase()) as { user_id: number; password_hash: string } | undefined;
  } else {
    const cleanHandle = rawIdentifier.replace(/^@/, '').toLowerCase();
    row = stmt(
      db,
      `SELECT pc.user_id, pc.password_hash
         FROM password_credentials pc
         JOIN users u ON u.id = pc.user_id
        WHERE u.handle = ? COLLATE NOCASE`,
    ).get(cleanHandle) as { user_id: number; password_hash: string } | undefined;
  }

  if (!row) {
    // Burn comparable scrypt time so account existence is not timing-distinguishable.
    const dummy = await getDummyHash();
    await verifyPassword(password, dummy);
    return {
      ok: false,
      status: 401,
      code: 'invalid_credentials',
      message: 'Invalid email/username or password.',
    };
  }

  const valid = await verifyPassword(password, row.password_hash);
  if (!valid) {
    return {
      ok: false,
      status: 401,
      code: 'invalid_credentials',
      message: 'Invalid email/username or password.',
    };
  }

  return { ok: true, userId: Number(row.user_id) };
}
