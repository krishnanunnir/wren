import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getCurrentUserId, stmt } from '../db/connection.ts';

const SESSION_COOKIE = 'wren_session';
const OAUTH_STATE_COOKIE = 'wren_oauth';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OAUTH_TTL_MS = 10 * 60 * 1000; // 10 minutes

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

const AVATAR_PALETTES = [
  'slate-clay',
  'deep-teal',
  'paper-red',
  'bone-indigo',
  'violet-chalk',
  'cream-cobalt',
  'navy-gold',
  'rust-cream',
  'mint-charcoal',
  'blueprint-cream',
] as const;

const ephemeralSecret = randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim();
  return fromEnv && fromEnv.length >= 16 ? fromEnv : ephemeralSecret;
}

export function getGoogleConfig(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isGoogleEnabled(): boolean {
  return getGoogleConfig() !== null;
}

/**
 * Auth is required whenever Google OAuth is configured (unless explicitly
 * opted into guest fallback via WREN_ALLOW_GUEST=1), or when WREN_REQUIRE_AUTH=1.
 * Local dev with no Google env vars falls back to the seeded account.
 */
export function isAuthRequired(): boolean {
  if (process.env.WREN_REQUIRE_AUTH === '1') return true;
  if (process.env.WREN_ALLOW_GUEST === '1') return false;
  return isGoogleEnabled();
}

export function getBaseUrl(c: Context): string {
  const configured = process.env.WREN_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');

  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || c.req.header('host');
  if (host) {
    const proto = forwardedProto || (c.req.url.startsWith('https://') ? 'https' : 'http');
    return `${proto}://${host}`;
  }

  return new URL(c.req.url).origin;
}

export function isSecureRequest(c: Context): boolean {
  return getBaseUrl(c).startsWith('https://');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

function signPayload(payloadB64: string): string {
  return createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------- sessions

export function createSession(db: DatabaseSync, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  // Prune expired sessions opportunistically.
  stmt(db, 'DELETE FROM sessions WHERE expires_at <= ?').run(now);
  stmt(
    db,
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(tokenHash, userId, now, expiresAt, now);

  return token;
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(c),
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, {
    path: '/',
    secure: isSecureRequest(c),
    sameSite: 'Lax',
  });
}

export function revokeSession(c: Context, db: DatabaseSync): void {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    stmt(db, 'DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
  }
  clearSessionCookie(c);
}

export function getSessionUserId(c: Context, db: DatabaseSync): number | null {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;

  const tokenHash = sha256Hex(token);
  const now = Date.now();
  const row = stmt(
    db,
    'SELECT user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = ?',
  ).get(tokenHash) as { user_id: number; expires_at: number; last_seen_at: number } | undefined;

  if (!row) return null;
  if (Number(row.expires_at) <= now) {
    stmt(db, 'DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  // Sliding refresh at most once per hour to avoid write amplification on every GET.
  if (now - Number(row.last_seen_at) > 3_600_000) {
    stmt(db, 'UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').run(
      now,
      now + SESSION_TTL_MS,
      tokenHash,
    );
  }

  const userId = Number(row.user_id);
  const exists = stmt(db, 'SELECT 1 FROM users WHERE id = ?').get(userId);
  return exists ? userId : null;
}

/**
 * Resolves the acting user ID for an API request:
 *  1. Authenticated browser session cookie (always wins).
 *  2. Local single-user fallback when auth is not required (dev without Google OAuth).
 *  3. `null` when auth is required and the caller is signed out.
 */
export function resolveViewerId(c: Context, db: DatabaseSync): number | null {
  const sessionUserId = getSessionUserId(c, db);
  if (sessionUserId !== null) return sessionUserId;
  if (!isAuthRequired()) {
    const fallback = getCurrentUserId(db);
    return fallback > 0 ? fallback : null;
  }
  return null;
}

// ---------------------------------------------------------------- Google OAuth

interface OAuthStatePayload {
  state: string;
  verifier: string;
  next: string;
  exp: number;
}

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/home';
  }
  if (/[\x00-\x1f\x7f\\]/.test(raw) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(raw)) {
    return '/home';
  }
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded.startsWith('/') || decoded.startsWith('//') || /[\x00-\x1f\x7f\\]/.test(decoded)) {
      return '/home';
    }
    const parsed = new URL(raw, 'https://wren.local');
    if (parsed.origin !== 'https://wren.local') return '/home';
    return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/home';
  } catch {
    return '/home';
  }
}

export function startGoogleOAuth(c: Context): { authorizeUrl: string } | null {
  const config = getGoogleConfig();
  if (!config) return null;

  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = sha256Base64Url(verifier);
  const next = sanitizeNextPath(c.req.query('next'));

  const payload: OAuthStatePayload = {
    state,
    verifier,
    next,
    exp: Date.now() + OAUTH_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signed = `${payloadB64}.${signPayload(payloadB64)}`;

  setCookie(c, OAUTH_STATE_COOKIE, signed, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(c),
    path: '/api/auth/google',
    maxAge: Math.floor(OAUTH_TTL_MS / 1000),
  });

  const redirectUri = `${getBaseUrl(c)}/api/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });

  return { authorizeUrl: `${GOOGLE_AUTH_URL}?${params.toString()}` };
}

function readAndClearOAuthState(c: Context): OAuthStatePayload | null {
  const raw = getCookie(c, OAUTH_STATE_COOKIE);
  deleteCookie(c, OAUTH_STATE_COOKIE, {
    path: '/api/auth/google',
    secure: isSecureRequest(c),
    sameSite: 'Lax',
  });

  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;

  const payloadB64 = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, signPayload(payloadB64))) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as OAuthStatePayload;
    if (!parsed || typeof parsed.state !== 'string' || typeof parsed.verifier !== 'string') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface GoogleUserInfo {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
  picture?: string;
}

function buildBaseHandle(info: GoogleUserInfo): string {
  const emailPrefix = info.email ? info.email.split('@')[0] : '';
  const source = emailPrefix || info.given_name || info.name || 'wren';
  const cleaned = source
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 18);
  return cleaned.length >= 3 ? cleaned : `wren_${cleaned || 'user'}`;
}

function pickUniqueHandle(db: DatabaseSync, base: string): string {
  const exists = stmt(db, 'SELECT 1 FROM users WHERE handle = ? COLLATE NOCASE');
  if (!exists.get(base)) return base;

  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base.slice(0, 16)}_${i}`;
    if (!exists.get(candidate)) return candidate;
  }

  const suffix = randomBytes(3).toString('hex');
  return `${base.slice(0, 13)}_${suffix}`;
}

function sanitizeAvatarUrl(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

export function pickPalette(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[h % AVATAR_PALETTES.length];
}

export function createStarterFollows(db: DatabaseSync, userId: number, now: number): number {
  const starters = stmt(
    db,
    `SELECT id FROM users
      WHERE id <> ? AND posts_count > 0
      ORDER BY followers_count DESC, id ASC
      LIMIT 4`,
  ).all(userId) as { id: number }[];

  let followed = 0;
  for (const row of starters) {
    const targetId = Number(row.id);
    const res = stmt(
      db,
      'INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)',
    ).run(userId, targetId, now);
    if (Number(res.changes) > 0) {
      followed += 1;
      stmt(db, 'UPDATE users SET followers_count = followers_count + 1 WHERE id = ?').run(targetId);
    }
  }
  if (followed > 0) {
    stmt(db, 'UPDATE users SET following_count = ? WHERE id = ?').run(followed, userId);
  }
  return followed;
}

function upsertGoogleUser(db: DatabaseSync, info: GoogleUserInfo): number {
  const now = Date.now();
  const email = (info.email ?? '').trim().toLowerCase();
  const emailVerified = info.email_verified ? 1 : 0;
  const avatarUrl = sanitizeAvatarUrl(info.picture);
  const displayName = (info.name || info.given_name || email.split('@')[0] || 'Wren User')
    .trim()
    .slice(0, 50);

  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = stmt(
      db,
      'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?',
    ).get('google', info.sub) as { user_id: number } | undefined;

    if (existing) {
      const userId = Number(existing.user_id);
      stmt(
        db,
        `UPDATE oauth_accounts
            SET email = ?, email_verified = ?, avatar_url = ?, updated_at = ?
          WHERE provider = ? AND provider_user_id = ?`,
      ).run(email, emailVerified, avatarUrl, now, 'google', info.sub);

      if (avatarUrl) {
        stmt(
          db,
          `UPDATE users SET avatar_url = ? WHERE id = ? AND (avatar_url = '' OR avatar_url IS NULL)`,
        ).run(avatarUrl, userId);
      }

      db.exec('COMMIT');
      return userId;
    }

    // If a verified Google email matches an existing email/password account, link
    // Google to that existing account instead of creating a duplicate user.
    if (email && emailVerified === 1) {
      const existingPw = stmt(
        db,
        'SELECT user_id FROM password_credentials WHERE email = ? COLLATE NOCASE',
      ).get(email) as { user_id: number } | undefined;
      if (existingPw) {
        const userId = Number(existingPw.user_id);
        stmt(
          db,
          `INSERT INTO oauth_accounts (
             provider, provider_user_id, user_id, email, email_verified, avatar_url, created_at, updated_at
           ) VALUES ('google', ?, ?, ?, ?, ?, ?, ?)`,
        ).run(info.sub, userId, email, emailVerified, avatarUrl, now, now);
        if (avatarUrl) {
          stmt(
            db,
            `UPDATE users SET avatar_url = ? WHERE id = ? AND (avatar_url = '' OR avatar_url IS NULL)`,
          ).run(avatarUrl, userId);
        }
        db.exec('COMMIT');
        return userId;
      }
    }

    const handle = pickUniqueHandle(db, buildBaseHandle(info));
    const avatarColor = pickPalette(handle);

    const inserted = stmt(
      db,
      `INSERT INTO users (
         handle, display_name, bio, location, website,
         avatar_seed, avatar_color, avatar_url, banner_color,
         verified_type, followers_count, following_count, posts_count,
         joined_at, is_me, needs_onboarding, persona_topics_json, persona_style, quality_score
       ) VALUES (?, ?, '', '', '', ?, ?, ?, '#0f172a', 'none', 0, 0, 0, ?, 0, 1, '[]', 'human', 0.65)`,
    ).run(handle, displayName, handle, avatarColor, avatarUrl, now);

    const userId = Number(inserted.lastInsertRowid);

    stmt(
      db,
      `INSERT INTO oauth_accounts (
         provider, provider_user_id, user_id, email, email_verified, avatar_url, created_at, updated_at
       ) VALUES ('google', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(info.sub, userId, email, emailVerified, avatarUrl, now, now);

    stmt(
      db,
      `INSERT OR IGNORE INTO user_interest_profile (
         user_id, topic_weights_json, author_affinities_json, format_prefs_json,
         muted_authors_json, muted_topics_json, algorithm_settings_json,
         signals_processed, updated_at
       ) VALUES (?, '{}', '{}', '{}', '[]', '[]', '{}', 0, ?)`,
    ).run(userId, now);

    // Follow 4 active accounts so a new user's home feed is populated immediately.
    createStarterFollows(db, userId, now);

    db.exec('COMMIT');
    return userId;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw error;
  }
}

function decodeGoogleIdToken(idToken: string, expectedClientId: string): GoogleUserInfo | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      iss?: string;
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      given_name?: string;
      picture?: string;
    };
    const validIss =
      claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
    if (!validIss || claims.aud !== expectedClientId || typeof claims.sub !== 'string' || !claims.sub) {
      return null;
    }
    return {
      sub: claims.sub,
      email: claims.email,
      email_verified: claims.email_verified,
      name: claims.name,
      given_name: claims.given_name,
      picture: claims.picture,
    };
  } catch {
    return null;
  }
}

export async function finishGoogleOAuth(
  c: Context,
  db: DatabaseSync,
): Promise<{ ok: true; userId: number; next: string } | { ok: false; reason: string }> {
  const config = getGoogleConfig();
  if (!config) return { ok: false, reason: 'google_not_configured' };

  const oauthError = c.req.query('error');
  if (oauthError) {
    readAndClearOAuthState(c);
    return { ok: false, reason: oauthError };
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  const saved = readAndClearOAuthState(c);
  if (!code || !state || !saved || !safeEqual(state, saved.state)) {
    return { ok: false, reason: 'invalid_state' };
  }

  const redirectUri = `${getBaseUrl(c)}/api/auth/google/callback`;
  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: saved.verifier,
    }),
  });

  if (!tokenRes.ok) {
    return { ok: false, reason: 'token_exchange_failed' };
  }

  const tokenBody = (await tokenRes.json()) as { access_token?: string; id_token?: string };

  // Decode the ID token directly returned over TLS by Google's token endpoint
  // (OIDC Core §3.1.3.7) to save a full sequential round-trip to /userinfo.
  let info: GoogleUserInfo | null = tokenBody.id_token
    ? decodeGoogleIdToken(tokenBody.id_token, config.clientId)
    : null;

  if (!info) {
    if (!tokenBody.access_token) {
      return { ok: false, reason: 'missing_access_token' };
    }
    const infoRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenBody.access_token}` },
    });
    if (!infoRes.ok) {
      return { ok: false, reason: 'userinfo_failed' };
    }
    info = (await infoRes.json()) as GoogleUserInfo;
  }

  if (!info || typeof info.sub !== 'string' || info.sub.length === 0) {
    return { ok: false, reason: 'invalid_userinfo' };
  }

  const userId = upsertGoogleUser(db, info);
  const sessionToken = createSession(db, userId);
  setSessionCookie(c, sessionToken);

  return { ok: true, userId, next: saved.next };
}
