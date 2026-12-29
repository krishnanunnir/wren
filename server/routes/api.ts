import type { Context } from 'hono';
import { Hono } from 'hono';
import { etag } from 'hono/etag';
import { streamSSE } from 'hono/streaming';
import type {
  AlgorithmProfile,
  AlgorithmSettings,
  ApiError,
  CodeCard,
  CreatePostRequest,
  ExploreResponse,
  FeedResponse,
  FeedTab,
  FeedTiming,
  Id,
  LinkCard,
  MediaItem,
  Notification,
  Poll,
  Post,
  PostCounts,
  SearchResponse,
  SignalEvent,
  SignalsResponse,
  ThreadResponse,
  TopicWeight,
  User,
  ViewerState,
} from '../../shared/types.ts';
import { SIGNAL_TYPES } from '../../shared/types.ts';
import { TOPIC_MAP } from '../../shared/topics.ts';
import {
  getAppState,
  getCurrentUserId,
  getDb,
  stmt,
} from '../db/connection.ts';
import {
  createSession,
  finishGoogleOAuth,
  getSessionUserId,
  isAuthRequired,
  isGoogleEnabled,
  resolveViewerId,
  revokeSession,
  setSessionCookie,
  startGoogleOAuth,
} from '../auth/google.ts';
import {
  authenticateWithPassword,
  checkAuthRateLimit,
  registerWithPassword,
  validateHandle,
} from '../auth/password.ts';
import {
  hydrateNotifications,
  hydratePosts,
  hydrateUserByHandle,
  hydrateUsers,
} from '../db/hydrate.ts';
import {
  applySignals,
  getAlgorithmProfile,
  resetAlgorithmProfile,
  unmuteAuthor,
  unmuteTopic,
  updateAlgorithmSettings,
} from '../engine/profile.ts';
import {
  getExploreData,
  getFollowingFeed,
  getForYouFeed,
  getWhoToFollow,
  rankReplies,
  scoreSinglePost,
} from '../engine/ranking.ts';
import {
  deriveTopics,
  isSimEnabled,
  scheduleReactionsForUserPost,
  setSimEnabled,
} from '../engine/simulator.ts';
import { encodeEvent, sseHub } from '../engine/sse.ts';

export const api = new Hono();

// Automatic ETag + 304 Not Modified on cacheable read endpoints (never SSE).
for (const pattern of ['/explore', '/posts/:id', '/users/:handle', '/users/:handle/posts', '/who-to-follow', '/bookmarks']) {
  api.get(pattern, etag({ weak: true }));
}

// Short-TTL in-memory hot cache for Explore data (10s), invalidated on writes.
const EXPLORE_CACHE_TTL_MS = 10_000;
const exploreCache = new Map<Id, { at: number; data: ExploreResponse }>();

function getCachedExplore(db: ReturnType<typeof getDb>, viewerId: Id): ExploreResponse {
  const now = Date.now();
  const hit = exploreCache.get(viewerId);
  if (hit && now - hit.at < EXPLORE_CACHE_TTL_MS) return hit.data;
  const data = getExploreData(db, viewerId);
  if (exploreCache.size > 64) exploreCache.clear();
  exploreCache.set(viewerId, { at: now, data });
  return data;
}

export function invalidateExploreCache(): void {
  exploreCache.clear();
}

/**
 * Strips fields never rendered by the feed UI (`whyShown`, `score`, `socialProof`
 * hidden behind a repost eyebrow, and bulky `repostedBy` fields) to cut wire JSON ~50%.
 */
function slimPostForWire(post: Post, includeDebug = false): Post {
  const next: Post = {
    ...post,
    author: {
      ...post.author,
      location: '',
      website: '',
      personaTopics: [],
    },
  };
  if (!includeDebug) {
    delete next.whyShown;
    delete next.score;
  }
  if (next.repostedBy) {
    next.socialProof = null;
    next.repostedBy = {
      ...next.repostedBy,
      bio: '',
      location: '',
      website: '',
      personaTopics: [],
      mutualFollowerHandles: undefined,
    };
  }
  if (next.quotedPost) {
    next.quotedPost = slimPostForWire(next.quotedPost, includeDebug);
  }
  return next;
}

function slimFeedResponse(feed: FeedResponse, includeDebug = false): FeedResponse {
  if (includeDebug) return feed;
  return {
    ...feed,
    items: feed.items.map((p) => slimPostForWire(p, false)),
  };
}

// ============================================================
// Helpers
// ============================================================

function errorBody(code: string, message: string): ApiError {
  return { error: { code, message } };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function parseLimit(raw: string | undefined, fallback = 20, max = 40): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return clampInt(parsed, 1, max);
}

function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  try {
    const parsed = Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8'), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function placeholders(count: number): string {
  return new Array(count).fill('?').join(',');
}

function readCounts(db: ReturnType<typeof getDb>, postId: Id): PostCounts {
  const row = stmt(
    db,
    `SELECT likes_count, reposts_count, replies_count, bookmarks_count, views_count
       FROM posts WHERE id = ?`,
  ).get(postId) as Record<string, unknown> | undefined;
  return {
    likes: Number(row?.likes_count ?? 0),
    reposts: Number(row?.reposts_count ?? 0),
    replies: Number(row?.replies_count ?? 0),
    bookmarks: Number(row?.bookmarks_count ?? 0),
    views: Number(row?.views_count ?? 0),
  };
}

function readViewer(db: ReturnType<typeof getDb>, viewerId: Id, postId: Id): ViewerState {
  const has = (table: 'likes' | 'reposts' | 'bookmarks'): boolean =>
    stmt(db, `SELECT 1 AS hit FROM ${table} WHERE user_id = ? AND post_id = ?`).get(viewerId, postId) !== undefined;
  return { liked: has('likes'), reposted: has('reposts'), bookmarked: has('bookmarks') };
}

function timingFrom(started: number, candidateCount: number): FeedTiming {
  const totalMs = Math.max(0, Number((performance.now() - started).toFixed(2)));
  return {
    totalMs,
    candidateMs: Number((totalMs * 0.4).toFixed(2)),
    rankingMs: Number((totalMs * 0.45).toFixed(2)),
    hydrateMs: Number((totalMs * 0.15).toFixed(2)),
    candidateCount,
  };
}

function isSignalType(value: unknown): value is SignalEvent['type'] {
  return typeof value === 'string' && (SIGNAL_TYPES as readonly string[]).includes(value);
}

function readPoll(db: ReturnType<typeof getDb>, postId: Id, viewerId: Id): Poll | null {
  const poll = stmt(
    db,
    'SELECT id, ends_at, total_votes, multiple_choice FROM polls WHERE post_id = ?',
  ).get(postId) as Record<string, unknown> | undefined;
  if (!poll) return null;

  const pollId = Number(poll.id);
  const optionRows = stmt(
    db,
    'SELECT id, label, votes_count FROM poll_options WHERE poll_id = ? ORDER BY position ASC',
  ).all(pollId) as Record<string, unknown>[];
  const totalVotes = optionRows.reduce((sum, row) => sum + Number(row.votes_count ?? 0), 0);
  const mine = stmt(db, 'SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?').get(
    pollId,
    viewerId,
  ) as Record<string, unknown> | undefined;

  return {
    id: pollId,
    options: optionRows.map((row) => {
      const votesCount = Number(row.votes_count ?? 0);
      return {
        id: Number(row.id),
        label: String(row.label),
        votesCount,
        percentage: totalVotes > 0 ? Math.round((votesCount / totalVotes) * 1000) / 10 : 0,
      };
    }),
    totalVotes,
    endsAt: Number(poll.ends_at),
    ended: Date.now() >= Number(poll.ends_at),
    myOptionId: mine ? Number(mine.option_id) : null,
  };
}

function unreadCount(db: ReturnType<typeof getDb>, userId: Id): number {
  const row = stmt(db, 'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0').get(
    userId,
  ) as Record<string, unknown> | undefined;
  return Number(row?.n ?? 0);
}

function topInterestsOf(profile: AlgorithmProfile, count = 8): TopicWeight[] {
  return profile.topics
    .slice()
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    .slice(0, count)
    .map((topic) => ({ ...topic }));
}

function readUser(db: ReturnType<typeof getDb>, userId: Id): User | null {
  return hydrateUsers(db, [userId], userId).get(userId) ?? null;
}

function requireViewerId(c: Context, db: ReturnType<typeof getDb>): Id | Response {
  const viewerId = resolveViewerId(c, db);
  if (viewerId === null) {
    return c.json(errorBody('unauthorized', 'Sign in to continue.'), 401);
  }
  return viewerId;
}

function notifyUser(
  db: ReturnType<typeof getDb>,
  recipientId: Id,
  actorId: Id,
  type: 'like' | 'repost' | 'reply' | 'follow' | 'quote',
  postId: Id | null,
): void {
  if (recipientId <= 0 || recipientId === actorId) return;
  try {
    const info = stmt(
      db,
      `INSERT INTO notifications (user_id, actor_id, type, post_id, read, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`,
    ).run(recipientId, actorId, type, postId, Date.now());
    const id = Number(info.lastInsertRowid);
    const row = stmt(
      db,
      `SELECT id, user_id, actor_id, type, post_id, read, created_at
         FROM notifications WHERE id = ?`,
    ).get(id) as Record<string, unknown> | undefined;
    if (!row) return;
    const hydrated = hydrateNotifications(db, [row], recipientId)[0];
    if (hydrated) sseHub.sendToUser(recipientId, { type: 'notification', notification: hydrated });
  } catch {
    // notification failure should not fail the user action
  }
}

// ============================================================
// Auth (Google Sign-In + cookie sessions)
// ============================================================

api.get('/auth/session', (c) => {
  const db = getDb();
  const sessionUserId = getSessionUserId(c, db);
  const viewerId = resolveViewerId(c, db);
  const user = viewerId !== null ? readUser(db, viewerId) : null;
  return c.json({
    authenticated: sessionUserId !== null,
    googleEnabled: isGoogleEnabled(),
    authRequired: isAuthRequired(),
    user,
  });
});

// Single-round-trip boot payload: session + feed + explore + suggestions + unreadCount.
export function buildBootstrapPayload(
  c: Context,
  db: ReturnType<typeof getDb>,
  opts?: { tab?: FeedTab; includeFeed?: boolean; feedLimit?: number },
) {
  const sessionUserId = getSessionUserId(c, db);
  const viewerId = sessionUserId ?? (!isAuthRequired() ? getCurrentUserId(db) || null : null);
  const user = viewerId !== null ? readUser(db, viewerId) : null;
  const session = {
    authenticated: sessionUserId !== null,
    googleEnabled: isGoogleEnabled(),
    authRequired: isAuthRequired(),
    user,
  };
  if (viewerId === null || !user || user.needsOnboarding) {
    return {
      session,
      feed: null,
      explore: null,
      whoToFollow: [] as User[],
      profile: null,
      unreadCount: 0,
    };
  }

  const includeFeed = opts?.includeFeed ?? true;
  const limit = opts?.feedLimit ?? 20;
  const rawFeed: FeedResponse | null = includeFeed
    ? getForYouFeed(db, viewerId, { limit, cursor: null, topic: null })
    : null;
  const feed = rawFeed ? slimFeedResponse(rawFeed) : null;
  const explore: ExploreResponse = getCachedExplore(db, viewerId);
  const whoToFollow: User[] = getWhoToFollow(db, viewerId, 5);
  const unread = unreadCount(db, viewerId);

  return {
    session,
    feed,
    explore,
    whoToFollow,
    profile: null,
    unreadCount: unread,
  };
}

api.get('/bootstrap', (c) => {
  const db = getDb();
  c.header('Cache-Control', 'private, no-store');
  return c.json(buildBootstrapPayload(c, db));
});

api.get('/auth/google', (c) => {
  const started = startGoogleOAuth(c);
  if (!started) {
    return c.json(
      errorBody('auth_not_configured', 'Google Sign-In is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).'),
      503,
    );
  }
  return c.redirect(started.authorizeUrl, 302);
});

api.get('/auth/google/callback', async (c) => {
  const db = getDb();
  try {
    const result = await finishGoogleOAuth(c, db);
    if (!result.ok) {
      return c.redirect(`/?auth_error=${encodeURIComponent(result.reason)}`, 302);
    }
    return c.redirect(result.next, 302);
  } catch {
    return c.redirect('/?auth_error=oauth_failed', 302);
  }
});

function clientIpOf(c: Context): string {
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

api.post('/auth/signup', async (c) => {
  const ip = clientIpOf(c);
  if (!checkAuthRateLimit(`signup:${ip}`)) {
    return c.json(errorBody('rate_limited', 'Too many sign-up attempts. Please try again in a few minutes.'), 429);
  }

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return c.json(errorBody('bad_request', 'body must be a JSON object'), 400);
  }

  const email = typeof body.email === 'string' ? body.email : '';
  const handle = typeof body.handle === 'string' ? body.handle : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const displayName = typeof body.displayName === 'string' ? body.displayName : undefined;

  const db = getDb();
  const result = await registerWithPassword(db, { email, handle, password, displayName });
  if (!result.ok) {
    return c.json(errorBody(result.code, result.message), result.status);
  }

  const token = createSession(db, result.userId);
  setSessionCookie(c, token);
  const user = readUser(db, result.userId);
  if (!user) return c.json(errorBody('internal', 'Failed to load created user.'), 500);
  return c.json({ user }, 201);
});

api.post('/auth/login', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return c.json(errorBody('bad_request', 'body must be a JSON object'), 400);
  }

  const identifier = typeof body.identifier === 'string' ? body.identifier : '';
  const password = typeof body.password === 'string' ? body.password : '';

  const ip = clientIpOf(c);
  const normId = identifier.trim().replace(/^@/, '').toLowerCase() || '_';
  const idAllowed = checkAuthRateLimit(`login_id:${normId}`);
  const ipAllowed = checkAuthRateLimit(`login_ip:${ip}`);
  if (!idAllowed || !ipAllowed) {
    return c.json(errorBody('rate_limited', 'Too many sign-in attempts. Please try again in a few minutes.'), 429);
  }

  const db = getDb();
  const result = await authenticateWithPassword(db, { identifier, password });
  if (!result.ok) {
    return c.json(errorBody(result.code, result.message), result.status);
  }

  const token = createSession(db, result.userId);
  setSessionCookie(c, token);
  const user = readUser(db, result.userId);
  if (!user) return c.json(errorBody('internal', 'Failed to load account.'), 500);
  return c.json({ user });
});

api.get('/auth/check-handle', (c) => {
  const db = getDb();
  const viewerId = resolveViewerId(c, db);

  const raw = c.req.query('handle') ?? '';
  const validated = validateHandle(raw);
  if (!validated.ok) {
    return c.json({
      available: false,
      normalized: raw.trim().replace(/^@/, '').toLowerCase(),
      reason: validated.reason,
    });
  }

  const taken =
    viewerId !== null
      ? stmt(db, 'SELECT id FROM users WHERE handle = ? COLLATE NOCASE AND id <> ?').get(
          validated.handle,
          viewerId,
        )
      : stmt(db, 'SELECT id FROM users WHERE handle = ? COLLATE NOCASE').get(validated.handle);
  if (taken) {
    return c.json({
      available: false,
      normalized: validated.handle,
      reason: 'That username is already taken.',
    });
  }

  return c.json({ available: true, normalized: validated.handle });
});

api.post('/auth/onboarding', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') {
    return c.json(errorBody('bad_request', 'body must be a JSON object'), 400);
  }

  if (typeof body.handle !== 'string') {
    return c.json(errorBody('bad_request', 'Username is required.'), 400);
  }
  const validated = validateHandle(body.handle);
  if (!validated.ok) {
    return c.json(errorBody('bad_request', validated.reason), 400);
  }

  const taken = stmt(db, 'SELECT id FROM users WHERE handle = ? COLLATE NOCASE AND id <> ?').get(
    validated.handle,
    viewerId,
  );
  if (taken) {
    return c.json(errorBody('conflict', 'That username is already taken.'), 409);
  }

  const sets: string[] = ['handle = ?', 'avatar_seed = ?', 'needs_onboarding = 0'];
  const values: (string | number)[] = [validated.handle, validated.handle];

  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string') {
      return c.json(errorBody('bad_request', 'displayName must be a string'), 400);
    }
    const displayName = body.displayName.trim();
    if (displayName.length < 1 || displayName.length > 50) {
      return c.json(errorBody('bad_request', 'Display name must be 1–50 characters.'), 400);
    }
    sets.push('display_name = ?');
    values.push(displayName);
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== 'string') {
      return c.json(errorBody('bad_request', 'bio must be a string'), 400);
    }
    if (body.bio.length > 200) {
      return c.json(errorBody('bad_request', 'Bio must be at most 200 characters.'), 400);
    }
    sets.push('bio = ?');
    values.push(body.bio.trim());
  }

  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, viewerId);
  const user = readUser(db, viewerId);
  if (!user) return c.json(errorBody('not_found', 'current user is missing'), 404);
  return c.json(user);
});

api.post('/auth/logout', (c) => {
  const db = getDb();
  revokeSession(c, db);
  return c.json({ ok: true });
});

// ============================================================
// Me
// ============================================================

api.get('/me', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const user = readUser(db, viewerId);
  if (!user) return c.json(errorBody('not_found', 'current user is missing'), 404);
  return c.json(user);
});

api.patch('/me', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return c.json(errorBody('bad_request', 'body must be a JSON object'), 400);

  const sets: string[] = [];
  const values: (string | number)[] = [];

  if (body.handle !== undefined) {
    if (typeof body.handle !== 'string') return c.json(errorBody('bad_request', 'handle must be a string'), 400);
    const validated = validateHandle(body.handle);
    if (!validated.ok) return c.json(errorBody('bad_request', validated.reason), 400);
    const taken = stmt(db, 'SELECT id FROM users WHERE handle = ? COLLATE NOCASE AND id <> ?').get(validated.handle, viewerId);
    if (taken) return c.json(errorBody('conflict', 'that handle is already taken'), 409);
    sets.push('handle = ?', 'avatar_seed = ?');
    values.push(validated.handle, validated.handle);
  }
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string') return c.json(errorBody('bad_request', 'displayName must be a string'), 400);
    const displayName = body.displayName.trim();
    if (displayName.length < 1 || displayName.length > 50) {
      return c.json(errorBody('bad_request', 'displayName must be 1-50 characters'), 400);
    }
    sets.push('display_name = ?');
    values.push(displayName);
  }
  if (body.bio !== undefined) {
    if (typeof body.bio !== 'string') return c.json(errorBody('bad_request', 'bio must be a string'), 400);
    if (body.bio.length > 200) return c.json(errorBody('bad_request', 'bio must be at most 200 characters'), 400);
    sets.push('bio = ?');
    values.push(body.bio.trim());
  }
  if (body.location !== undefined) {
    if (typeof body.location !== 'string') return c.json(errorBody('bad_request', 'location must be a string'), 400);
    if (body.location.length > 40) return c.json(errorBody('bad_request', 'location must be at most 40 characters'), 400);
    sets.push('location = ?');
    values.push(body.location.trim());
  }
  if (body.website !== undefined) {
    if (typeof body.website !== 'string') return c.json(errorBody('bad_request', 'website must be a string'), 400);
    if (body.website.length > 120) return c.json(errorBody('bad_request', 'website must be at most 120 characters'), 400);
    sets.push('website = ?');
    values.push(body.website.trim());
  }

  if (sets.length === 0) return c.json(errorBody('bad_request', 'no updatable fields supplied'), 400);

  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values, viewerId);
  const user = readUser(db, viewerId);
  if (!user) return c.json(errorBody('not_found', 'current user is missing'), 404);
  return c.json(user);
});

// ============================================================
// Feed
// ============================================================

api.get('/feed', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const tab: FeedTab = c.req.query('tab') === 'following' ? 'following' : 'for_you';
  const limit = parseLimit(c.req.query('limit'), 20, 40);
  const cursor = c.req.query('cursor') ?? null;
  const topic = c.req.query('topic') ?? null;
  const debug = c.req.query('debug') === '1';

  const raw: FeedResponse =
    tab === 'following' && !topic
      ? getFollowingFeed(db, viewerId, { limit, cursor })
      : getForYouFeed(db, viewerId, { limit, cursor, topic });
  return c.json(slimFeedResponse(raw, debug));
});

// ============================================================
// Posts
// ============================================================

interface ThreadPart {
  content: string;
  codeCard: CodeCard | null;
  media: MediaItem[] | null;
}

api.post('/posts', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const body = (await c.req.json().catch(() => null)) as (CreatePostRequest & Record<string, unknown>) | null;
  if (!body || typeof body !== 'object') return c.json(errorBody('bad_request', 'body must be a JSON object'), 400);

  const replyToId = body.replyToId === undefined || body.replyToId === null ? null : Number(body.replyToId);
  const quotePostId = body.quotePostId === undefined || body.quotePostId === null ? null : Number(body.quotePostId);

  if (replyToId !== null && (!Number.isInteger(replyToId) || replyToId <= 0)) {
    return c.json(errorBody('bad_request', 'replyToId must be a positive integer'), 400);
  }
  if (quotePostId !== null && (!Number.isInteger(quotePostId) || quotePostId <= 0)) {
    return c.json(errorBody('bad_request', 'quotePostId must be a positive integer'), 400);
  }
  let parentRootId: Id | null = null;
  if (replyToId !== null) {
    const parent = stmt(db, 'SELECT id, root_thread_id FROM posts WHERE id = ? AND is_deleted = 0').get(replyToId) as
      | Record<string, unknown>
      | undefined;
    if (!parent) return c.json(errorBody('not_found', 'the post you are replying to does not exist'), 404);
    parentRootId =
      parent.root_thread_id === null || parent.root_thread_id === undefined ? replyToId : Number(parent.root_thread_id);
  }
  if (quotePostId !== null && !stmt(db, 'SELECT id FROM posts WHERE id = ? AND is_deleted = 0').get(quotePostId)) {
    return c.json(errorBody('not_found', 'the post you are quoting does not exist'), 404);
  }

  const parts: ThreadPart[] = [];
  const threadParts = body.threadParts;
  if (Array.isArray(threadParts) && threadParts.length > 0) {
    for (const part of threadParts) {
      const content = typeof part?.content === 'string' ? part.content.trim() : '';
      const media = Array.isArray(part?.media) ? (part.media as MediaItem[]) : null;
      const codeCard = part?.codeCard && typeof part.codeCard === 'object' ? (part.codeCard as CodeCard) : null;
      if (content.length > 2000) {
        return c.json(errorBody('bad_request', 'each thread part must be at most 2000 characters'), 400);
      }
      if (content.length === 0 && !media) continue;
      parts.push({ content, media, codeCard });
    }
  } else {
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const media = Array.isArray(body.media) ? (body.media as MediaItem[]) : null;
    const codeCard = body.codeCard && typeof body.codeCard === 'object' ? (body.codeCard as CodeCard) : null;
    if (content.length > 2000) return c.json(errorBody('bad_request', 'content must be at most 2000 characters'), 400);
    parts.push({ content, media, codeCard });
  }

  const renderable = parts.filter((part) => part.content.length > 0 || part.media !== null);
  if (renderable.length === 0) {
    if (quotePostId === null) return c.json(errorBody('bad_request', 'a post needs content or media'), 400);
    renderable.push({ content: '', media: null, codeCard: null });
  }
  if (renderable.length > 12) return c.json(errorBody('bad_request', 'a thread may have at most 12 parts'), 400);

  let pollOptions: string[] | null = null;
  let pollDurationHours = 24;
  if (body.poll && typeof body.poll === 'object') {
    if (renderable.length > 1) return c.json(errorBody('bad_request', 'polls are only supported on single posts'), 400);
    const options = Array.isArray(body.poll.options) ? body.poll.options : [];
    if (options.length < 2 || options.length > 4) {
      return c.json(errorBody('bad_request', 'a poll needs 2-4 options'), 400);
    }
    const cleaned: string[] = [];
    for (const option of options) {
      if (typeof option !== 'string') return c.json(errorBody('bad_request', 'poll options must be strings'), 400);
      const label = option.trim();
      if (label.length < 1 || label.length > 25) {
        return c.json(errorBody('bad_request', 'each poll option must be 1-25 characters'), 400);
      }
      cleaned.push(label);
    }
    pollOptions = cleaned;
    const duration = Number(body.poll.durationHours);
    if (Number.isFinite(duration) && duration > 0) pollDurationHours = clampInt(duration, 1, 24 * 7);
  }

  const requestedTopics = Array.isArray(body.topics)
    ? body.topics.filter((topic): topic is string => typeof topic === 'string' && TOPIC_MAP.has(topic))
    : [];

  const started = performance.now();
  const now = Date.now();
  const createdIds: Id[] = [];
  let rootThreadId: Id | null = null;
  let previousId: Id | null = null;

  db.exec('BEGIN IMMEDIATE');
  try {
    renderable.forEach((part, index) => {
      const topics = requestedTopics.length > 0 && index === 0 ? requestedTopics : deriveTopics(part.content);
      const linkCard =
        index === 0 && body.linkCard && typeof body.linkCard === 'object' ? (body.linkCard as LinkCard) : null;
      const info = db
        .prepare(
          `INSERT INTO posts (
             author_id, content, created_at, reply_to_id, root_thread_id, quote_post_id,
             media_json, link_card_json, code_card_json, topics_json, language,
             views_count, quality_score
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en', 0, ?)`,
        )
        .run(
          viewerId,
          part.content,
          now + index,
          index === 0 ? replyToId : previousId,
          replyToId !== null ? parentRootId : index === 0 ? null : rootThreadId,
          index === 0 ? quotePostId : null,
          part.media ? JSON.stringify(part.media) : null,
          linkCard ? JSON.stringify(linkCard) : null,
          part.codeCard ? JSON.stringify(part.codeCard) : null,
          JSON.stringify(topics.length > 0 ? topics : ['humor']),
          0.55,
        );
      const postId = Number(info.lastInsertRowid);
      if (index === 0) rootThreadId = postId;
      createdIds.push(postId);
      previousId = postId;
    });

    if (rootThreadId !== null && replyToId === null) {
      db.prepare('UPDATE posts SET root_thread_id = ? WHERE id = ?').run(rootThreadId, rootThreadId);
    }

    db.prepare('UPDATE users SET posts_count = posts_count + ? WHERE id = ?').run(createdIds.length, viewerId);

    if (replyToId !== null) {
      db.prepare('UPDATE posts SET replies_count = replies_count + 1 WHERE id = ?').run(replyToId);
    }

    if (pollOptions !== null && createdIds.length === 1) {
      const pollInfo = db
        .prepare('INSERT INTO polls (post_id, ends_at, multiple_choice, total_votes, created_at) VALUES (?, ?, 0, 0, ?)')
        .run(createdIds[0], now + pollDurationHours * 3_600_000, now);
      const pollId = Number(pollInfo.lastInsertRowid);
      pollOptions.forEach((label, position) => {
        db.prepare('INSERT INTO poll_options (poll_id, label, position, votes_count) VALUES (?, ?, ?, 0)').run(
          pollId,
          label,
          position,
        );
      });
    }

    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    return c.json(errorBody('internal', `could not create post: ${String(error)}`), 500);
  }

  const posts = hydratePosts(db, createdIds, viewerId);
  invalidateExploreCache();
  const first = posts[0] ?? null;
  if (first) sseHub.broadcast({ type: 'post:new', post: first, tab: 'for_you' });

  if (replyToId !== null) {
    try {
      applySignals(db, viewerId, [{ type: 'reply', postId: replyToId }]);
    } catch {
      // the self-signal is a nicety, not a precondition
    }
    const parentAuthor = stmt(db, 'SELECT author_id FROM posts WHERE id = ?').get(replyToId) as
      | { author_id: number }
      | undefined;
    if (parentAuthor && createdIds[0]) {
      notifyUser(db, Number(parentAuthor.author_id), viewerId, 'reply', createdIds[0]);
    }
  }
  if (quotePostId !== null && createdIds[0]) {
    const quotedAuthor = stmt(db, 'SELECT author_id FROM posts WHERE id = ?').get(quotePostId) as
      | { author_id: number }
      | undefined;
    if (quotedAuthor) {
      notifyUser(db, Number(quotedAuthor.author_id), viewerId, 'quote', createdIds[0]);
    }
  }

  let reactionsScheduled = 0;
  if (createdIds.length > 0) {
    try {
      reactionsScheduled = scheduleReactionsForUserPost(db, createdIds[0]);
    } catch {
      reactionsScheduled = 0;
    }
  }

  return c.json(
    {
      post: first,
      posts,
      reactionsScheduled,
      timing: timingFrom(started, posts.length),
    },
    201,
  );
});

api.delete('/posts/:id', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const postId = Number(c.req.param('id'));
  if (!Number.isInteger(postId) || postId <= 0) return c.json(errorBody('bad_request', 'invalid post id'), 400);

  const row = stmt(db, 'SELECT author_id FROM posts WHERE id = ? AND is_deleted = 0').get(postId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return c.json(errorBody('not_found', 'post not found'), 404);
  if (Number(row.author_id) !== viewerId) {
    return c.json(errorBody('conflict', 'you can only delete your own posts'), 409);
  }

  stmt(db, 'UPDATE posts SET is_deleted = 1 WHERE id = ?').run(postId);
  stmt(db, 'UPDATE users SET posts_count = MAX(0, posts_count - 1) WHERE id = ?').run(viewerId);
  invalidateExploreCache();
  return c.json({ ok: true, id: postId });
});

api.get('/posts/:id', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const postId = Number(c.req.param('id'));
  if (!Number.isInteger(postId) || postId <= 0) return c.json(errorBody('bad_request', 'invalid post id'), 400);

  const started = performance.now();
  if (!stmt(db, 'SELECT id FROM posts WHERE id = ? AND is_deleted = 0').get(postId)) {
    return c.json(errorBody('not_found', 'post not found'), 404);
  }

  const ancestorRows = stmt(
    db,
    `WITH RECURSIVE chain(id, reply_to_id, depth) AS (
       SELECT id, reply_to_id, 0 FROM posts WHERE id = ?
       UNION ALL
       SELECT p.id, p.reply_to_id, chain.depth + 1
         FROM posts p JOIN chain ON chain.reply_to_id = p.id
        WHERE chain.depth < 6
     )
     SELECT id FROM chain WHERE depth > 0 ORDER BY depth DESC`,
  ).all(postId) as Record<string, unknown>[];
  const ancestorIds = ancestorRows.map((row) => Number(row.id));

  const focal = hydratePosts(db, [postId], viewerId)[0];
  if (!focal) return c.json(errorBody('not_found', 'post not found'), 404);

  if (c.req.query('debug') === '1') {
    try {
      const scored = scoreSinglePost(db, viewerId, postId);
      if (scored) {
        focal.score = scored.score;
        focal.whyShown = scored.whyShown;
      }
    } catch {
      // the explanation is a nicety; the thread still renders
    }
  }

  let replies: Post[] = [];
  try {
    replies = rankReplies(db, postId, viewerId);
  } catch {
    const fallbackIds = (
      stmt(
        db,
        'SELECT id FROM posts WHERE reply_to_id = ? AND is_deleted = 0 ORDER BY created_at DESC LIMIT 50',
      ).all(postId) as Record<string, unknown>[]
    ).map((row) => Number(row.id));
    replies = hydratePosts(db, fallbackIds, viewerId);
  }

  const response: ThreadResponse = {
    focal,
    ancestors: hydratePosts(db, ancestorIds, viewerId),
    replies,
    timing: timingFrom(started, ancestorIds.length + replies.length + 1),
  };
  return c.json(response);
});

// ============================================================
// Engagement toggles
// ============================================================

interface ToggleSpec {
  table: 'likes' | 'reposts' | 'bookmarks';
  countColumn: 'likes_count' | 'reposts_count' | 'bookmarks_count';
  signalOn: 'like' | 'repost' | 'bookmark';
  signalOff: 'unlike' | 'unrepost' | 'unbookmark';
}

const LIKE_SPEC: ToggleSpec = { table: 'likes', countColumn: 'likes_count', signalOn: 'like', signalOff: 'unlike' };
const REPOST_SPEC: ToggleSpec = { table: 'reposts', countColumn: 'reposts_count', signalOn: 'repost', signalOff: 'unrepost' };
const BOOKMARK_SPEC: ToggleSpec = { table: 'bookmarks', countColumn: 'bookmarks_count', signalOn: 'bookmark', signalOff: 'unbookmark' };

function engagementHandler(spec: ToggleSpec) {
  return async (c: Context) => {
    const db = getDb();
    const viewerId = requireViewerId(c, db);
    if (viewerId instanceof Response) return viewerId;
    const postId = Number(c.req.param('id'));
    if (!Number.isInteger(postId) || postId <= 0) return c.json(errorBody('bad_request', 'invalid post id'), 400);
    const targetPost = stmt(db, 'SELECT id, author_id FROM posts WHERE id = ? AND is_deleted = 0').get(postId) as
      | { id: number; author_id: number }
      | undefined;
    if (!targetPost) {
      return c.json(errorBody('not_found', 'post not found'), 404);
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const requested = body && typeof body.on === 'boolean' ? (body.on as boolean) : null;

    const existing =
      stmt(db, `SELECT 1 AS hit FROM ${spec.table} WHERE user_id = ? AND post_id = ?`).get(viewerId, postId) !== undefined;
    const on = requested === null ? !existing : requested;

    let inserted = false;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (on) {
        const info = db
          .prepare(`INSERT INTO ${spec.table} (user_id, post_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
          .run(viewerId, postId, Date.now());
        if (Number(info.changes) > 0) {
          inserted = true;
          db.prepare(`UPDATE posts SET ${spec.countColumn} = ${spec.countColumn} + 1 WHERE id = ?`).run(postId);
        }
      } else {
        const info = db.prepare(`DELETE FROM ${spec.table} WHERE user_id = ? AND post_id = ?`).run(viewerId, postId);
        if (Number(info.changes) > 0) {
          db.prepare(`UPDATE posts SET ${spec.countColumn} = MAX(0, ${spec.countColumn} - 1) WHERE id = ?`).run(postId);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      return c.json(errorBody('internal', `could not update engagement: ${String(error)}`), 500);
    }

    if (inserted && (spec.signalOn === 'like' || spec.signalOn === 'repost')) {
      notifyUser(db, Number(targetPost.author_id), viewerId, spec.signalOn, postId);
    }

    let profile: AlgorithmProfile | null = null;
    try {
      profile = applySignals(db, viewerId, [{ type: on ? spec.signalOn : spec.signalOff, postId }]).profile;
    } catch {
      profile = null;
    }

    return c.json({
      postId,
      active: on,
      counts: readCounts(db, postId),
      viewer: readViewer(db, viewerId, postId),
      profile,
    });
  };
}

api.post('/posts/:id/like', engagementHandler(LIKE_SPEC));
api.post('/posts/:id/repost', engagementHandler(REPOST_SPEC));
api.post('/posts/:id/bookmark', engagementHandler(BOOKMARK_SPEC));

api.post('/posts/:id/vote', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const postId = Number(c.req.param('id'));
  if (!Number.isInteger(postId) || postId <= 0) return c.json(errorBody('bad_request', 'invalid post id'), 400);

  const poll = stmt(db, 'SELECT id FROM polls WHERE post_id = ?').get(postId) as Record<string, unknown> | undefined;
  if (!poll) return c.json(errorBody('not_found', 'this post has no poll'), 404);
  const pollId = Number(poll.id);

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const optionId = Number(body?.optionId);
  if (!Number.isInteger(optionId) || optionId <= 0) return c.json(errorBody('bad_request', 'optionId is required'), 400);
  if (!stmt(db, 'SELECT id FROM poll_options WHERE id = ? AND poll_id = ?').get(optionId, pollId)) {
    return c.json(errorBody('not_found', 'that option does not belong to this poll'), 404);
  }

  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const previous = db
      .prepare('SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?')
      .get(pollId, viewerId) as Record<string, unknown> | undefined;
    const previousId = previous ? Number(previous.option_id) : null;

    db.prepare(
      `INSERT INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(poll_id, user_id) DO UPDATE SET option_id = excluded.option_id, created_at = excluded.created_at`,
    ).run(pollId, optionId, viewerId, now);

    if (previousId !== null && previousId !== optionId) {
      db.prepare('UPDATE poll_options SET votes_count = MAX(0, votes_count - 1) WHERE id = ?').run(previousId);
    }
    if (previousId !== optionId) {
      db.prepare('UPDATE poll_options SET votes_count = votes_count + 1 WHERE id = ?').run(optionId);
    }
    db.prepare(
      'UPDATE polls SET total_votes = (SELECT COALESCE(SUM(votes_count), 0) FROM poll_options WHERE poll_id = ?) WHERE id = ?',
    ).run(pollId, pollId);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    return c.json(errorBody('internal', `could not record vote: ${String(error)}`), 500);
  }

  try {
    applySignals(db, viewerId, [{ type: 'vote', postId }]);
  } catch {
    // voting already happened; the signal is a bonus
  }

  const updated = readPoll(db, postId, viewerId);
  if (!updated) return c.json(errorBody('not_found', 'this post has no poll'), 404);
  return c.json(updated);
});

// ============================================================
// Signals
// ============================================================

api.post('/signals', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const rawEvents = body?.events;
  if (!Array.isArray(rawEvents)) return c.json(errorBody('bad_request', 'events must be an array'), 400);
  if (rawEvents.length === 0 || rawEvents.length > 50) {
    return c.json(errorBody('bad_request', 'events must contain 1-50 items'), 400);
  }

  const events: SignalEvent[] = [];
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== 'object') continue;
    const candidate = raw as Record<string, unknown>;
    if (!isSignalType(candidate.type)) continue;
    const event: SignalEvent = { type: candidate.type };
    if (candidate.postId !== undefined && candidate.postId !== null) {
      const postId = Number(candidate.postId);
      if (!Number.isInteger(postId) || postId <= 0) continue;
      event.postId = postId;
    }
    if (candidate.authorId !== undefined && candidate.authorId !== null) {
      const authorId = Number(candidate.authorId);
      if (Number.isInteger(authorId) && authorId > 0) event.authorId = authorId;
    }
    if (Array.isArray(candidate.topics)) {
      event.topics = candidate.topics.filter((topic): topic is string => typeof topic === 'string');
    }
    if (candidate.value !== undefined && candidate.value !== null) {
      const value = Number(candidate.value);
      if (Number.isFinite(value)) event.value = value;
    }
    if (candidate.expectedReadMs !== undefined && candidate.expectedReadMs !== null) {
      const expected = Number(candidate.expectedReadMs);
      if (Number.isFinite(expected)) event.expectedReadMs = expected;
    }
    events.push(event);
  }

  if (events.length === 0) return c.json(errorBody('bad_request', 'no valid signal events supplied'), 400);

  const response: SignalsResponse = applySignals(db, viewerId, events);

  const explicit = new Set([
    'like', 'unlike', 'repost', 'reply', 'bookmark', 'follow', 'unfollow',
    'not_interested', 'show_more_like_this', 'vote', 'share',
  ]);
  const significant = events.length >= 2 || events.some((event) => explicit.has(event.type));
  if (significant) sseHub.sendToUser(viewerId, { type: 'profile', profile: response.profile });

  return c.json({ ...response, topInterests: topInterestsOf(response.profile) });
});

// ============================================================
// Algorithm
// ============================================================

const SETTINGS_BOUNDS: Record<keyof AlgorithmSettings, [number, number]> = {
  discoveryMix: [0, 1],
  recencyBias: [0, 1],
  debateEnergy: [0, 1],
  explorationRate: [0, 0.4],
  diversityStrength: [0, 1],
  learningRate: [0.2, 2],
  simEnabled: [0, 1],
};

api.get('/algorithm/profile', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  return c.json(getAlgorithmProfile(db, viewerId));
});

api.delete('/algorithm/mute/topic/:topic', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const topic = decodeURIComponent(c.req.param('topic'));
  if (!topic) return c.json(errorBody('bad_request', 'topic is required'), 400);
  const profile = unmuteTopic(db, viewerId, topic);
  sseHub.sendToUser(viewerId, { type: 'profile', profile });
  return c.json(profile);
});

api.delete('/algorithm/mute/author/:authorId', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const authorId = Number(c.req.param('authorId'));
  if (!Number.isInteger(authorId) || authorId <= 0) return c.json(errorBody('bad_request', 'invalid author id'), 400);
  const profile = unmuteAuthor(db, viewerId, authorId);
  sseHub.sendToUser(viewerId, { type: 'profile', profile });
  return c.json(profile);
});

// ============================================================
// Explore
// ============================================================

api.get('/explore', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const data: ExploreResponse = getCachedExplore(db, viewerId);
  c.header('Cache-Control', 'private, max-age=5, stale-while-revalidate=30');
  return c.json(data);
});

// ============================================================
// Search
// ============================================================

function ftsQuery(raw: string): string | null {
  const cleaned = raw.replace(/[#@"'*:^()\-~+]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const tokens = cleaned.split(' ').filter(Boolean).slice(0, 8);
  if (tokens.length === 0) return null;
  const exactTag = raw.trim().startsWith('#') && tokens.length === 1;
  return tokens
    .map((token, index) => (index === tokens.length - 1 && !exactTag ? `"${token}"*` : `"${token}"`))
    .join(' ');
}

function escapeLike(raw: string): string {
  return raw.replace(/[%_\\]/g, (match) => `\\${match}`);
}

api.get('/search', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const rawQuery = (c.req.query('q') ?? '').trim();
  const tabRaw = c.req.query('tab');
  const tab = tabRaw === 'latest' || tabRaw === 'people' || tabRaw === 'media' ? tabRaw : 'top';
  const limit = parseLimit(c.req.query('limit'), 20, 40);

  if (rawQuery.length === 0) {
    const empty: SearchResponse = { tab, query: rawQuery, posts: [], people: [], nextCursor: null };
    return c.json(empty);
  }

  const isHashtag = /^#[\p{L}\p{N}_]+$/u.test(rawQuery);
  const tagSlug = isHashtag ? rawQuery.slice(1).toLowerCase() : null;
  const authorQuery = rawQuery.replace(/^@/, '').toLowerCase();
  const peopleLike = `%${escapeLike(authorQuery)}%`;

  const findMatchingUserIds = (max: number): Id[] => {
    if (isHashtag) return [];
    const rows = stmt(
      db,
      `SELECT id FROM users
        WHERE LOWER(handle) LIKE ? ESCAPE '\\' OR LOWER(display_name) LIKE ? ESCAPE '\\'
        ORDER BY followers_count DESC
        LIMIT ?`,
    ).all(peopleLike, peopleLike, max) as Record<string, unknown>[];
    return rows.map((row) => Number(row.id));
  };

  if (tab === 'people') {
    const ids = findMatchingUserIds(limit);
    const people = ids.length > 0 ? [...hydrateUsers(db, ids, viewerId).values()] : [];
    const response: SearchResponse = { tab, query: rawQuery, posts: [], people, nextCursor: null };
    return c.json(response);
  }

  const mediaClause = tab === 'media' ? 'AND p.media_json IS NOT NULL' : '';
  const fallbackMediaClause = tab === 'media' ? 'AND media_json IS NOT NULL' : '';
  const orderBy = tab === 'latest' || tab === 'media' ? 'p.created_at DESC' : 'bm25(posts_fts)';
  const match = ftsQuery(rawQuery);

  let ids: Id[] = [];
  if (tagSlug) {
    const tagLike = `%#${escapeLike(tagSlug)}%`;
    const rows = db
      .prepare(
        `SELECT DISTINCT p.id FROM posts p
           LEFT JOIN json_each(p.topics_json) jt ON 1=1
          WHERE p.is_deleted = 0 ${mediaClause}
            AND (LOWER(p.content) LIKE ? ESCAPE '\\' OR LOWER(CAST(jt.value AS TEXT)) = ?)
          ORDER BY p.created_at DESC
          LIMIT ?`,
      )
      .all(tagLike, tagSlug, limit) as Record<string, unknown>[];
    ids = rows.map((row) => Number(row.id));
  } else if (match) {
    try {
      const rows = db
        .prepare(
          `SELECT p.id FROM posts_fts
             JOIN posts p ON p.id = posts_fts.rowid
            WHERE posts_fts MATCH ? AND p.is_deleted = 0 ${mediaClause}
            ORDER BY ${orderBy}
            LIMIT ?`,
        )
        .all(match, limit) as Record<string, unknown>[];
      ids = rows.map((row) => Number(row.id));
    } catch {
      ids = [];
    }
  }

  if (ids.length === 0 && !tagSlug) {
    const like = `%${escapeLike(rawQuery)}%`;
    const rows = db
      .prepare(
        `SELECT id FROM posts
          WHERE is_deleted = 0 AND content LIKE ? ESCAPE '\\' ${fallbackMediaClause}
          ORDER BY created_at DESC
          LIMIT ?`,
      )
      .all(like, limit) as Record<string, unknown>[];
    ids = rows.map((row) => Number(row.id));
  }

  const matchedAuthorIds = findMatchingUserIds(tab === 'top' ? 5 : 8);
  if (matchedAuthorIds.length > 0 && ids.length < limit) {
    const authorPosts = db
      .prepare(
        `SELECT p.id FROM posts p
          WHERE p.is_deleted = 0 ${mediaClause}
            AND p.author_id IN (${placeholders(matchedAuthorIds.length)})
          ORDER BY p.created_at DESC
          LIMIT ?`,
      )
      .all(...matchedAuthorIds, limit) as Record<string, unknown>[];
    const seen = new Set(ids);
    for (const row of authorPosts) {
      const id = Number(row.id);
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
        if (ids.length >= limit) break;
      }
    }
  }

  const topPeople =
    tab === 'top' && matchedAuthorIds.length > 0
      ? [...hydrateUsers(db, matchedAuthorIds.slice(0, 3), viewerId).values()]
      : [];

  const response: SearchResponse = {
    tab,
    query: rawQuery,
    posts: hydratePosts(db, ids, viewerId),
    people: topPeople,
    nextCursor: null,
  };
  return c.json(response);
});

// ============================================================
// Users
// ============================================================

api.get('/users/:handle', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const handle = decodeURIComponent(c.req.param('handle')).replace(/^@/, '');
  const user = hydrateUserByHandle(db, handle, viewerId);
  if (!user) return c.json(errorBody('not_found', 'user not found'), 404);
  return c.json({ user });
});

api.get('/users/:handle/posts', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const handle = decodeURIComponent(c.req.param('handle')).replace(/^@/, '');
  const user = hydrateUserByHandle(db, handle, viewerId);
  if (!user) return c.json(errorBody('not_found', 'user not found'), 404);

  const tabRaw = c.req.query('tab');
  const tab = tabRaw === 'replies' || tabRaw === 'media' || tabRaw === 'likes' ? tabRaw : 'posts';
  const limit = parseLimit(c.req.query('limit'), 20, 40);
  const offset = decodeCursor(c.req.query('cursor'));

  let rows: Record<string, unknown>[];
  if (tab === 'replies') {
    rows = stmt(
      db,
      `SELECT id FROM posts
        WHERE author_id = ? AND is_deleted = 0 AND reply_to_id IS NOT NULL
        ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ).all(user.id, limit + 1, offset) as Record<string, unknown>[];
  } else if (tab === 'media') {
    rows = stmt(
      db,
      `SELECT id FROM posts
        WHERE author_id = ? AND is_deleted = 0 AND media_json IS NOT NULL
        ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ).all(user.id, limit + 1, offset) as Record<string, unknown>[];
  } else if (tab === 'likes') {
    if (user.id !== viewerId) {
      return c.json({ user, items: [], nextCursor: null });
    }
    rows = stmt(
      db,
      `SELECT p.id FROM likes l JOIN posts p ON p.id = l.post_id
        WHERE l.user_id = ? AND p.is_deleted = 0
        ORDER BY l.created_at DESC LIMIT ? OFFSET ?`,
    ).all(user.id, limit + 1, offset) as Record<string, unknown>[];
  } else {
    rows = stmt(
      db,
      `SELECT id FROM posts
        WHERE author_id = ? AND is_deleted = 0 AND reply_to_id IS NULL
        ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ).all(user.id, limit + 1, offset) as Record<string, unknown>[];
  }

  const hasMore = rows.length > limit;
  const pageIds = (hasMore ? rows.slice(0, limit) : rows).map((row) => Number(row.id));
  return c.json({
    user,
    items: hydratePosts(db, pageIds, viewerId),
    nextCursor: hasMore ? encodeCursor(offset + limit) : null,
  });
});

api.post('/users/:handle/follow', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const handle = decodeURIComponent(c.req.param('handle')).replace(/^@/, '');
  const target = stmt(db, 'SELECT id, followers_count FROM users WHERE handle = ? COLLATE NOCASE').get(handle) as
    | Record<string, unknown>
    | undefined;
  if (!target) return c.json(errorBody('not_found', 'user not found'), 404);

  const targetId = Number(target.id);
  if (targetId === viewerId) return c.json(errorBody('conflict', 'you cannot follow yourself'), 409);

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const requested = body && typeof body.on === 'boolean' ? (body.on as boolean) : null;

  const existing =
    stmt(db, 'SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?').get(viewerId, targetId) !== undefined;
  const on = requested === null ? !existing : requested;

  let followedNow = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (on) {
      const info = db
        .prepare('INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
        .run(viewerId, targetId, Date.now());
      if (Number(info.changes) > 0) {
        followedNow = true;
        db.prepare('UPDATE users SET followers_count = followers_count + 1 WHERE id = ?').run(targetId);
        db.prepare('UPDATE users SET following_count = following_count + 1 WHERE id = ?').run(viewerId);
      }
    } else {
      const info = db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(viewerId, targetId);
      if (Number(info.changes) > 0) {
        db.prepare('UPDATE users SET followers_count = MAX(0, followers_count - 1) WHERE id = ?').run(targetId);
        db.prepare('UPDATE users SET following_count = MAX(0, following_count - 1) WHERE id = ?').run(viewerId);
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    return c.json(errorBody('internal', `could not update follow: ${String(error)}`), 500);
  }

  if (followedNow) {
    notifyUser(db, targetId, viewerId, 'follow', null);
  }

  try {
    applySignals(db, viewerId, [{ type: on ? 'follow' : 'unfollow', authorId: targetId }]);
  } catch {
    // follow already persisted
  }

  const freshUser = hydrateUsers(db, [targetId], viewerId).get(targetId);
  return c.json({
    user: freshUser ?? { id: targetId, handle, isFollowing: on, followersCount: 0 },
    viewer: { isFollowing: on },
    isFollowing: on,
    followersCount: freshUser?.followersCount ?? 0,
  });
});

api.get('/who-to-follow', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const limit = parseLimit(c.req.query('limit'), 5, 20);
  const users: User[] = getWhoToFollow(db, viewerId, limit);
  return c.json({ users });
});

// ============================================================
// Notifications
// ============================================================

api.get('/notifications', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const limit = parseLimit(c.req.query('limit'), 30, 60);
  const rows = stmt(
    db,
    `SELECT id, user_id, actor_id, type, post_id, read, created_at
       FROM notifications WHERE user_id = ?
      ORDER BY created_at DESC, id DESC LIMIT ?`,
  ).all(viewerId, limit) as Record<string, unknown>[];
  const items: Notification[] = hydrateNotifications(db, rows, viewerId);
  return c.json({ items, unreadCount: unreadCount(db, viewerId) });
});

api.post('/notifications/read', async (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;

  if (body?.all === true) {
    db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0').run(viewerId);
    return c.json({ unreadCount: 0 });
  }

  const ids = Array.isArray(body?.ids)
    ? body.ids.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0).slice(0, 200)
    : [];

  if (ids.length === 0) return c.json(errorBody('bad_request', 'supply ids or { all: true }'), 400);

  db.prepare(`UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (${placeholders(ids.length)})`).run(
    viewerId,
    ...ids,
  );
  return c.json({ unreadCount: unreadCount(db, viewerId) });
});

// ============================================================
// Bookmarks
// ============================================================

api.get('/bookmarks', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const limit = parseLimit(c.req.query('limit'), 20, 40);
  const offset = decodeCursor(c.req.query('cursor'));
  const query = (c.req.query('q') ?? '').trim();

  const started = performance.now();
  const rows = query.length > 0
    ? (db
        .prepare(
          `SELECT p.id FROM bookmarks b JOIN posts p ON p.id = b.post_id
            WHERE b.user_id = ? AND p.is_deleted = 0 AND p.content LIKE ? ESCAPE '\\'
            ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(viewerId, `%${escapeLike(query)}%`, limit + 1, offset) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT p.id FROM bookmarks b JOIN posts p ON p.id = b.post_id
            WHERE b.user_id = ? AND p.is_deleted = 0
            ORDER BY b.created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(viewerId, limit + 1, offset) as Record<string, unknown>[]);

  const hasMore = rows.length > limit;
  const pageIds = (hasMore ? rows.slice(0, limit) : rows).map((row) => Number(row.id));
  return c.json({
    items: hydratePosts(db, pageIds, viewerId),
    nextCursor: hasMore ? encodeCursor(offset + limit) : null,
    timing: timingFrom(started, rows.length),
  });
});

// ============================================================
// Diagnostics
// ============================================================

api.get('/health', (c) => {
  const db = getDb();
  const posts = stmt(db, 'SELECT COUNT(*) AS n FROM posts WHERE is_deleted = 0').get() as
    | Record<string, unknown>
    | undefined;
  const pageCount = stmt(db, 'PRAGMA page_count').get() as Record<string, unknown> | undefined;
  const simEnabled = isSimEnabled();
  return c.json({
    ok: true,
    googleAuthEnabled: isGoogleEnabled(),
    authRequired: isAuthRequired(),
    posts: Number(posts?.n ?? 0),
    dbPages: Number(pageCount?.page_count ?? 0),
    sseClients: sseHub.clientCount(),
    simEnabled,
    simState: getAppState(db, 'sim_enabled'),
    seededAt: getAppState(db, 'seeded_at'),
  });
});

// ============================================================
// SSE
// ============================================================

api.get('/stream', (c) => {
  const db = getDb();
  const viewerId = requireViewerId(c, db);
  if (viewerId instanceof Response) return viewerId;
  const hello = {
    type: 'hello' as const,
    serverTime: Date.now(),
    userId: viewerId,
    simEnabled: isSimEnabled(),
  };

  // `streamSSE` sets `cache-control: no-cache`; the proxy-safe variant needs
  // `no-transform` too, so it is rewritten on the response below.
  c.header('X-Accel-Buffering', 'no');

  const response = streamSSE(c, async (stream) => {
    let release: () => void = () => {};
    const unsubscribe = sseHub.subscribe((event) => {
      stream.writeSSE({ event: event.type, data: encodeEvent(event) }).catch(() => release());
    }, viewerId);
    release = unsubscribe;

    stream.onAbort(() => {
      unsubscribe();
    });

    await stream.writeSSE({ event: hello.type, data: JSON.stringify(hello), retry: 3000 });

    while (!stream.aborted) {
      await stream.sleep(25_000);
      if (stream.aborted) break;
      try {
        await stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ type: 'heartbeat', serverTime: Date.now() }),
        });
      } catch {
        break;
      }
    }

    unsubscribe();
  });

  response.headers.set('Cache-Control', 'no-cache, no-transform');
  return response;
});

// ============================================================
// Fallback
// ============================================================

api.all('*', (c) => c.json(errorBody('not_found', `no API route for ${c.req.method} ${c.req.path}`), 404));

export default api;
