/**
 * Stage 2 — real-time user profile vector + online EMA learner.
 *
 * `user_interest_profile` is the persisted source of truth (one row per user, JSON
 * columns). Parsing those JSON columns inside feed scoring costs 50-200 us per request,
 * so every read goes through `Map<Id, CachedUserProfile>` first: the hot path only ever
 * touches plain `Map`s and numbers, never `JSON.parse`.
 *
 * Update rule (algorithm-spec.md §3.1):
 *
 *   w <- decay(w, dt, halfLife)          // lazy catch-up, O(1) per touched dim
 *   w <- (1 - a) * w + a * v             // EMA toward the signal's valence
 *
 * `a` is the per-signal learning rate scaled by the user's `learningRate` dial and `v`
 * is the signed valence from §3.2. Everything lands in a single row write.
 */

import type { DatabaseSync } from 'node:sqlite';
import { TOPIC_MAP } from '../../shared/topics.ts';
import type {
  AlgorithmProfile,
  AlgorithmSettings,
  AuthorAffinity,
  EpochMs,
  Id,
  RecentSignalSummary,
  SignalEvent,
  SignalsResponse,
  SignalType,
  TopicWeight,
  User,
} from '../../shared/types.ts';
import { getDb } from '../db/connection.ts';
import { hydrateUsers } from '../db/hydrate.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Tuner defaults (the four dials from algorithm-spec.md §6.4 + diversity/sim)
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: AlgorithmSettings = {
  discoveryMix: 0.55,
  recencyBias: 0.5,
  debateEnergy: 0.45,
  explorationRate: 0.18,
  diversityStrength: 0.75,
  learningRate: 1.0,
  simEnabled: true,
};

const SETTING_BOUNDS: Record<keyof AlgorithmSettings, [number, number]> = {
  discoveryMix: [0, 1],
  recencyBias: [0, 1],
  debateEnergy: [0, 1],
  explorationRate: [0, 0.5],
  diversityStrength: [0, 1],
  learningRate: [0.2, 2],
  simEnabled: [0, 1],
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants (algorithm-spec.md §3.2 / §10.1)
// ─────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const HALF_LIFE_TOPIC_MS = 14 * DAY;
const HALF_LIFE_AUTHOR_MS = 30 * DAY;

const DWELL_BASE_MS = 900;
const DWELL_MS_PER_CHAR = 22;
const DWELL_MEDIA_MS = 3000;
const DWELL_THREAD_MS = 1200;
const DWELL_CENTER = 0.55;
const DWELL_SLOPE = 4.0;
/** Below this, a dwell is a fast scroll rather than reading (spec §3.2). */
const FAST_SKIP_MS = 900;

const PROFILE_CACHE_TTL_MS = 60_000;
const MAX_EVENTS_PER_BATCH = 50;
const MAX_TOPICS_PER_EVENT = 4;

const FORMAT_BUCKETS = ['text', 'media', 'code', 'poll', 'link', 'quote', 'thread'] as const;
type FormatBucket = (typeof FORMAT_BUCKETS)[number];

// ─────────────────────────────────────────────────────────────────────────────
// Cached profile — the hot-path representation
// ─────────────────────────────────────────────────────────────────────────────

export interface CachedUserProfile {
  userId: Id;
  /** topic slug -> weight in [-1, 1]. */
  topicWeights: Map<string, number>;
  /** author id -> weight in [-1, 1]. */
  authorAffinities: Map<Id, number>;
  /** format bucket -> weight in [-1, 1]. */
  formatPrefs: Record<string, number>;
  mutedAuthors: Set<Id>;
  mutedTopics: Set<string>;
  settings: AlgorithmSettings;
  signalsProcessed: number;
  updatedAt: EpochMs;
  /** Sum of squared positive topic weights, precomputed for cosine similarity. */
  topicNorm: number;
  /** Topics sorted by weight desc, cached so scoring never sorts per request. */
  topTopics: { topic: string; weight: number }[];
  loadedAt: EpochMs;
}

const profileCache = new Map<Id, CachedUserProfile>();

/** Drop one user's cached vector, or the whole cache when called without an id. */
export function invalidateProfileCache(userId?: Id): void {
  if (userId === undefined) profileCache.clear();
  else profileCache.delete(userId);
}

// ─────────────────────────────────────────────────────────────────────────────
// Small DB helpers (per-connection statement cache; never cross-connection)
// ─────────────────────────────────────────────────────────────────────────────

const stmtCache = new WeakMap<object, Map<string, ReturnType<DatabaseSync['prepare']>>>();

function prep(db: DatabaseSync, sql: string) {
  let bySql = stmtCache.get(db);
  if (!bySql) {
    bySql = new Map();
    stmtCache.set(db, bySql);
  }
  let stmt = bySql.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    bySql.set(sql, stmt);
  }
  return stmt;
}

const tableCache = new WeakMap<object, Map<string, boolean>>();

/** Probe an optional table once per connection (the parallel schema may omit extras). */
function hasTable(db: DatabaseSync, name: string): boolean {
  let byName = tableCache.get(db);
  if (!byName) {
    byName = new Map();
    tableCache.set(db, byName);
  }
  const hit = byName.get(name);
  if (hit !== undefined) return hit;
  let exists = false;
  try {
    db.prepare(`SELECT 1 FROM ${name} LIMIT 1`).all();
    exists = true;
  } catch {
    exists = false;
  }
  byName.set(name, exists);
  return exists;
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function parseList(raw: unknown): string[] {
  const arr = parseJson<unknown>(raw, []);
  return Array.isArray(arr) ? arr.filter((v): v is string => typeof v === 'string') : [];
}

function parseIdList(raw: unknown): Id[] {
  const arr = parseJson<unknown>(raw, []);
  return Array.isArray(arr) ? arr.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0) : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// Dwell normalization (algorithm-spec.md §3.2)
// ─────────────────────────────────────────────────────────────────────────────

/** How much text there is to read, in ms. A 60-char post is not a 900-char post. */
export function expectedReadMs(bodyChars: number, mediaCount: number, isThread: boolean): number {
  return (
    DWELL_BASE_MS +
    DWELL_MS_PER_CHAR * Math.max(0, bodyChars) +
    DWELL_MEDIA_MS * Math.min(Math.max(0, mediaCount), 4) +
    (isThread ? DWELL_THREAD_MS : 0)
  );
}

/**
 * Logistic centred at 55% of expected read time, slope 4: 0.14 at 10% read, 0.50 at 55%,
 * 0.86 at 100%, 0.997 at 200%. Deliberately asymmetric - skimming is the reliable signal.
 */
export function dwellReward(dwellMs: number, expectedMs: number): number {
  const ratio = dwellMs / Math.max(1, expectedMs);
  return 1 / (1 + Math.exp(-((ratio - DWELL_CENTER) * DWELL_SLOPE)));
}

// ─────────────────────────────────────────────────────────────────────────────
// Signal table (algorithm-spec.md §3.2, extended to every SignalType we emit)
// ─────────────────────────────────────────────────────────────────────────────

type Spread = 'all' | 'top1' | 'none';

interface SignalSpec {
  /** Learning rate: how much one occurrence moves the belief. */
  readonly alpha: number;
  readonly spread: Spread;
  /** Multiplier on alpha for the author dimension. */
  readonly authorScale: number;
  /** Signed valence in [-1.5, 1.5]. */
  readonly value: (event: SignalEvent, post: PostMeta | undefined) => number;
  /** Marks a real engagement (clears the seen-suppression window). */
  readonly interacted: boolean;
}

interface PostMeta {
  id: Id;
  authorId: Id;
  topics: string[];
  chars: number;
  mediaCount: number;
  isThread: boolean;
  hasPoll: boolean;
  hasQuote: boolean;
  hasCode: boolean;
  hasLink: boolean;
}

const constValue =
  (v: number) =>
  (): number =>
    v;

const SIGNAL_SPEC: Record<SignalType, SignalSpec> = {
  // ---- continuous, implicit ----
  dwell: {
    alpha: 0.18,
    spread: 'top1',
    authorScale: 0.5,
    interacted: false,
    value: (e, post) => {
      const dwellMs = clamp(Number(e.value ?? 0), 0, 120_000);
      if (dwellMs < FAST_SKIP_MS) return -0.55; // fast scroll: the reliable negative
      const expected =
        Number(e.expectedReadMs ?? 0) > 0
          ? Number(e.expectedReadMs)
          : expectedReadMs(post?.chars ?? 280, post?.mediaCount ?? 0, post?.isThread ?? false);
      return 0.55 * (2 * dwellReward(dwellMs, expected) - 1);
    },
  },
  skip: { alpha: 0.22, spread: 'top1', authorScale: 1, interacted: false, value: constValue(-0.55) },
  expand: { alpha: 0.35, spread: 'all', authorScale: 1, interacted: true, value: constValue(0.7) },
  open_thread: { alpha: 0.35, spread: 'all', authorScale: 1, interacted: true, value: constValue(0.7) },
  media_open: { alpha: 0.2, spread: 'top1', authorScale: 0.5, interacted: true, value: constValue(0.4) },
  profile_click: { alpha: 0.45, spread: 'none', authorScale: 1, interacted: true, value: constValue(0.9) },

  // ---- explicit positives ----
  like: { alpha: 0.5, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.0) },
  repost: { alpha: 0.55, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.2) },
  reply: { alpha: 0.55, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.3) },
  quote: { alpha: 0.5, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.1) },
  bookmark: { alpha: 0.4, spread: 'all', authorScale: 0.5, interacted: true, value: constValue(1.0) },
  vote: { alpha: 0.3, spread: 'all', authorScale: 0.5, interacted: true, value: constValue(0.6) },
  follow: { alpha: 0.7, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.5) },
  share: { alpha: 0.4, spread: 'all', authorScale: 1, interacted: true, value: constValue(1.1) },
  show_more_like_this: {
    alpha: 0.65,
    spread: 'all',
    authorScale: 1,
    interacted: true,
    value: constValue(1.4),
  },

  // ---- explicit negatives ----
  unlike: { alpha: 0.5, spread: 'all', authorScale: 1, interacted: true, value: constValue(-0.8) },
  unrepost: { alpha: 0.5, spread: 'all', authorScale: 1, interacted: true, value: constValue(-0.6) },
  unbookmark: { alpha: 0.35, spread: 'all', authorScale: 0.5, interacted: true, value: constValue(-0.45) },
  unfollow: { alpha: 0.55, spread: 'all', authorScale: 1, interacted: true, value: constValue(-0.9) },
  not_interested: {
    alpha: 0.6,
    spread: 'top1',
    authorScale: 0.5,
    interacted: true,
    value: constValue(-1.0),
  },
  mute_author: { alpha: 0.7, spread: 'none', authorScale: 1, interacted: true, value: constValue(-1.0) },
  mute_topic: { alpha: 0.6, spread: 'all', authorScale: 0, interacted: true, value: constValue(-1.0) },
};

/**
 * `user_signals.signal_type` carries a CHECK constraint covering the original 16 kinds.
 * Types added later (quote/unbookmark/mute_*) are stored under their closest ancestor with
 * the sign preserved in `value`, so the log never rejects a row.
 */
const SIGNAL_STORAGE_TYPE: Partial<Record<SignalType, SignalType>> = {
  quote: 'reply',
  unbookmark: 'bookmark',
  unrepost: 'repost',
  unfollow: 'not_interested',
  mute_author: 'not_interested',
  mute_topic: 'not_interested',
};

// ─────────────────────────────────────────────────────────────────────────────
// Load / create
// ─────────────────────────────────────────────────────────────────────────────

interface ProfileRow {
  user_id: number;
  topic_weights_json: string;
  author_affinities_json: string;
  format_prefs_json: string;
  muted_authors_json: string;
  muted_topics_json: string;
  algorithm_settings_json: string;
  signals_processed: number;
  updated_at: number;
}

function normalizeSettings(raw: unknown): AlgorithmSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AlgorithmSettings)[]) {
    if (key === 'simEnabled') {
      const v = src[key];
      out.simEnabled = typeof v === 'boolean' ? v : v === 0 ? false : out.simEnabled;
      continue;
    }
    const v = src[key];
    const [lo, hi] = SETTING_BOUNDS[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = clamp(v, lo, hi);
  }
  return out;
}

function recomputeDerived(p: CachedUserProfile): void {
  let norm = 0;
  const sorted: { topic: string; weight: number }[] = [];
  for (const [topic, weight] of p.topicWeights) {
    if (weight > 0) norm += weight * weight;
    if (Math.abs(weight) > 1e-4) sorted.push({ topic, weight });
  }
  sorted.sort((a, b) => b.weight - a.weight);
  p.topicNorm = Math.sqrt(norm);
  p.topTopics = sorted;
}

function emptyProfile(userId: Id, now: EpochMs): CachedUserProfile {
  const p: CachedUserProfile = {
    userId,
    topicWeights: new Map(),
    authorAffinities: new Map(),
    formatPrefs: {},
    mutedAuthors: new Set(),
    mutedTopics: new Set(),
    settings: { ...DEFAULT_SETTINGS },
    signalsProcessed: 0,
    updatedAt: now,
    topicNorm: 0,
    topTopics: [],
    loadedAt: now,
  };
  return p;
}

function rowToProfile(row: ProfileRow, now: EpochMs): CachedUserProfile {
  const p = emptyProfile(Number(row.user_id), now);
  const topics = parseJson<Record<string, unknown>>(row.topic_weights_json, {});
  for (const [k, v] of Object.entries(topics)) {
    const w = Number(v);
    if (Number.isFinite(w) && w !== 0) p.topicWeights.set(k, clamp(w, -1, 1));
  }
  const authors = parseJson<Record<string, unknown>>(row.author_affinities_json, {});
  for (const [k, v] of Object.entries(authors)) {
    const id = Number(k);
    const w = Number(v);
    if (Number.isFinite(id) && Number.isFinite(w) && w !== 0) p.authorAffinities.set(id, clamp(w, -1, 1));
  }
  const formats = parseJson<Record<string, unknown>>(row.format_prefs_json, {});
  for (const bucket of FORMAT_BUCKETS) {
    const w = Number(formats[bucket]);
    p.formatPrefs[bucket] = Number.isFinite(w) ? clamp(w, -1, 1) : 0;
  }
  for (const id of parseIdList(row.muted_authors_json)) p.mutedAuthors.add(id);
  for (const t of parseList(row.muted_topics_json)) p.mutedTopics.add(t);
  p.settings = normalizeSettings(parseJson<Record<string, unknown>>(row.algorithm_settings_json, {}));
  p.signalsProcessed = Number(row.signals_processed ?? 0) || 0;
  p.updatedAt = Number(row.updated_at ?? now) || now;
  recomputeDerived(p);
  return p;
}

/**
 * Hot-path entry point: returns the in-memory vector, hydrating from `user_interest_profile`
 * at most once per TTL. Never throws — a missing/failed row degrades to a default vector.
 */
export function getOrCreateProfile(db: DatabaseSync, userId: Id): CachedUserProfile {
  const now = Date.now();
  const cached = profileCache.get(userId);
  if (cached && now - cached.loadedAt < PROFILE_CACHE_TTL_MS) return cached;

  let profile: CachedUserProfile | null = null;
  try {
    const row = prep(
      db,
      `SELECT user_id, topic_weights_json, author_affinities_json, format_prefs_json,
              muted_authors_json, muted_topics_json, algorithm_settings_json,
              signals_processed, updated_at
         FROM user_interest_profile WHERE user_id = ?`,
    ).get(userId) as unknown as ProfileRow | undefined;

    if (row) {
      profile = rowToProfile(row, now);
    } else {
      profile = emptyProfile(userId, now);
      try {
        prep(
          db,
          `INSERT INTO user_interest_profile
             (user_id, topic_weights_json, author_affinities_json, format_prefs_json,
              muted_authors_json, muted_topics_json, algorithm_settings_json,
              signals_processed, updated_at)
           VALUES (?, '{}', '{}', ?, '[]', '[]', ?, 0, ?)
           ON CONFLICT(user_id) DO NOTHING`,
        ).run(userId, JSON.stringify(profile.formatPrefs), JSON.stringify(DEFAULT_SETTINGS), now);
      } catch {
        // FK failure or read-only handle: keep the in-memory default vector.
      }
    }
  } catch {
    profile = emptyProfile(userId, now);
  }

  profile.loadedAt = now;
  profileCache.set(userId, profile);
  return profile;
}

function persist(db: DatabaseSync, p: CachedUserProfile, now: EpochMs): void {
  const topics: Record<string, number> = {};
  for (const [k, v] of p.topicWeights) if (Math.abs(v) > 1e-4) topics[k] = round4(v);
  const authors: Record<string, number> = {};
  for (const [k, v] of p.authorAffinities) if (Math.abs(v) > 1e-4) authors[String(k)] = round4(v);
  const formats: Record<string, number> = {};
  for (const bucket of FORMAT_BUCKETS) formats[bucket] = round4(p.formatPrefs[bucket] ?? 0);

  p.updatedAt = now;
  p.loadedAt = now;
  prep(
    db,
    `INSERT INTO user_interest_profile
       (user_id, topic_weights_json, author_affinities_json, format_prefs_json,
        muted_authors_json, muted_topics_json, algorithm_settings_json,
        signals_processed, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       topic_weights_json      = excluded.topic_weights_json,
       author_affinities_json  = excluded.author_affinities_json,
       format_prefs_json       = excluded.format_prefs_json,
       muted_authors_json      = excluded.muted_authors_json,
       muted_topics_json       = excluded.muted_topics_json,
       algorithm_settings_json = excluded.algorithm_settings_json,
       signals_processed       = excluded.signals_processed,
       updated_at              = excluded.updated_at`,
  ).run(
    p.userId,
    JSON.stringify(topics),
    JSON.stringify(authors),
    JSON.stringify(formats),
    JSON.stringify([...p.mutedAuthors]),
    JSON.stringify([...p.mutedTopics]),
    JSON.stringify(p.settings),
    p.signalsProcessed,
    now,
  );
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Lazy catch-up: exponential decay toward 0 since the last write. */
function decayAll(p: CachedUserProfile, now: EpochMs): void {
  const dt = now - p.updatedAt;
  if (dt <= 0) return;
  const topicFade = Math.pow(0.5, dt / HALF_LIFE_TOPIC_MS);
  const authorFade = Math.pow(0.5, dt / HALF_LIFE_AUTHOR_MS);
  if (topicFade > 0.999 && authorFade > 0.999) return;
  for (const [k, v] of p.topicWeights) p.topicWeights.set(k, v * topicFade);
  for (const [k, v] of p.authorAffinities) p.authorAffinities.set(k, v * authorFade);
}

// ─────────────────────────────────────────────────────────────────────────────
// Public profile APIs
// ─────────────────────────────────────────────────────────────────────────────

function loadRecentSignals(db: DatabaseSync, userId: Id, limit = 12): RecentSignalSummary[] {
  try {
    const rows = prep(
      db,
      `SELECT id, signal_type, post_id, topics_json, value, created_at
         FROM user_signals WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
    ).all(userId, limit) as unknown as {
      id: number;
      signal_type: string;
      post_id: number | null;
      topics_json: string;
      value: number;
      created_at: number;
    }[];
    return rows.map((r) => ({
      id: Number(r.id),
      type: r.signal_type as SignalType,
      postId: r.post_id === null ? null : Number(r.post_id),
      topics: parseList(r.topics_json),
      value: Number(r.value ?? 0),
      createdAt: Number(r.created_at),
    }));
  } catch {
    return [];
  }
}

function toAlgorithmProfile(db: DatabaseSync, p: CachedUserProfile): AlgorithmProfile {
  const topics: TopicWeight[] = p.topTopics.map((t) => ({
    topic: t.topic,
    label: TOPIC_MAP.get(t.topic)?.label ?? t.topic,
    weight: round4(t.weight),
  }));

  const authorEntries = [...p.authorAffinities.entries()]
    .filter(([, w]) => Math.abs(w) > 1e-3)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 12);

  let authors: AuthorAffinity[] = [];
  if (authorEntries.length > 0) {
    let users = new Map<Id, User>();
    try {
      users = hydrateUsers(
        db,
        authorEntries.map(([id]) => id),
        p.userId,
      );
    } catch {
      users = new Map();
    }
    authors = authorEntries.map(([authorId, weight]) => {
      const u = users.get(authorId);
      return {
        authorId,
        handle: u?.handle ?? `user${authorId}`,
        displayName: u?.displayName ?? `User ${authorId}`,
        avatarSeed: u?.avatarSeed ?? 'a1b2c3',
        avatarColor: u?.avatarColor ?? '#1d9bf0',
        weight: round4(weight),
      };
    });
  }

  const formats: Record<string, number> = {};
  for (const bucket of FORMAT_BUCKETS) formats[bucket] = round4(p.formatPrefs[bucket] ?? 0);

  return {
    topics,
    authors,
    formats,
    mutedTopics: [...p.mutedTopics],
    mutedAuthors: [...p.mutedAuthors],
    settings: { ...p.settings },
    signalsProcessed: p.signalsProcessed,
    recentSignals: loadRecentSignals(db, p.userId),
    updatedAt: p.updatedAt,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Argument normalisation: the canonical form takes the connection explicitly so the
// learner is testable against an in-memory database; callers holding the process-wide
// handle may omit it.
// ─────────────────────────────────────────────────────────────────────────────

function callArgs(
  a: DatabaseSync | Id,
  rest: unknown[],
): { db: DatabaseSync; userId: Id; rest: unknown[] } {
  if (typeof a === 'number') return { db: getDb(), userId: a, rest };
  return { db: a, userId: Number(rest[0]), rest: rest.slice(1) };
}

export function getAlgorithmProfile(db: DatabaseSync, userId: Id): AlgorithmProfile;
export function getAlgorithmProfile(userId: Id): AlgorithmProfile;
export function getAlgorithmProfile(a: DatabaseSync | Id, b?: Id): AlgorithmProfile {
  const { db, userId } = callArgs(a, [b]);
  return toAlgorithmProfile(db, getOrCreateProfile(db, userId));
}

export function updateAlgorithmSettings(
  db: DatabaseSync,
  userId: Id,
  patch: Partial<AlgorithmSettings>,
): AlgorithmProfile;
export function updateAlgorithmSettings(
  userId: Id,
  patch: Partial<AlgorithmSettings>,
): AlgorithmProfile;
export function updateAlgorithmSettings(
  a: DatabaseSync | Id,
  b: Id | Partial<AlgorithmSettings>,
  c?: Partial<AlgorithmSettings>,
): AlgorithmProfile {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const patch = (rest[0] ?? {}) as Partial<AlgorithmSettings>;
  const p = getOrCreateProfile(db, userId);
  const next: AlgorithmSettings = { ...p.settings };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AlgorithmSettings)[]) {
    if (!(key in patch)) continue;
    const raw = patch[key];
    if (key === 'simEnabled') {
      if (typeof raw === 'boolean') next.simEnabled = raw;
      continue;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const [lo, hi] = SETTING_BOUNDS[key];
    next[key] = clamp(raw, lo, hi);
  }
  p.settings = next;
  persist(db, p, Date.now());
  return toAlgorithmProfile(db, p);
}

export function resetAlgorithmProfile(db: DatabaseSync, userId: Id): AlgorithmProfile;
export function resetAlgorithmProfile(userId: Id): AlgorithmProfile;
export function resetAlgorithmProfile(a: DatabaseSync | Id, b?: Id): AlgorithmProfile {
  const { db, userId } = callArgs(a, [b]);
  const p = getOrCreateProfile(db, userId);
  p.topicWeights.clear();
  p.authorAffinities.clear();
  for (const bucket of FORMAT_BUCKETS) p.formatPrefs[bucket] = 0;
  p.mutedAuthors.clear();
  p.mutedTopics.clear();
  p.signalsProcessed = 0;
  recomputeDerived(p);
  persist(db, p, Date.now());
  return toAlgorithmProfile(db, p);
}

export function unmuteTopic(db: DatabaseSync, userId: Id, topic: string): AlgorithmProfile;
export function unmuteTopic(userId: Id, topic: string): AlgorithmProfile;
export function unmuteTopic(a: DatabaseSync | Id, b: Id | string, c?: string): AlgorithmProfile {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const topic = String(rest[0] ?? '');
  const p = getOrCreateProfile(db, userId);
  p.mutedTopics.delete(topic);
  const w = p.topicWeights.get(topic);
  if (w !== undefined && w < 0) p.topicWeights.set(topic, 0);
  recomputeDerived(p);
  persist(db, p, Date.now());
  return toAlgorithmProfile(db, p);
}

export function unmuteAuthor(db: DatabaseSync, userId: Id, authorId: Id): AlgorithmProfile;
export function unmuteAuthor(userId: Id, authorId: Id): AlgorithmProfile;
export function unmuteAuthor(a: DatabaseSync | Id, b: Id, c?: Id): AlgorithmProfile {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const authorId = Number(rest[0]);
  const p = getOrCreateProfile(db, userId);
  p.mutedAuthors.delete(authorId);
  const w = p.authorAffinities.get(authorId);
  if (w !== undefined && w < 0) p.authorAffinities.set(authorId, 0);
  persist(db, p, Date.now());
  return toAlgorithmProfile(db, p);
}

// ─────────────────────────────────────────────────────────────────────────────
// Online learner
// ─────────────────────────────────────────────────────────────────────────────

function formatsFor(post: PostMeta | undefined): FormatBucket[] {
  if (!post) return ['text'];
  const out: FormatBucket[] = ['text'];
  if (post.mediaCount > 0) out.push('media');
  if (post.hasCode) out.push('code');
  if (post.hasPoll) out.push('poll');
  if (post.hasLink) out.push('link');
  if (post.hasQuote) out.push('quote');
  if (post.isThread) out.push('thread');
  return out;
}

function loadPostMeta(db: DatabaseSync, postIds: Id[]): Map<Id, PostMeta> {
  const out = new Map<Id, PostMeta>();
  if (postIds.length === 0) return out;

  const placeholders = postIds.map(() => '?').join(',');
  let rows: {
    id: number;
    author_id: number;
    topics_json: string;
    content: string | null;
    reply_to_id: number | null;
    root_thread_id: number | null;
    media_json: string | null;
    quote_post_id: number | null;
    code_card_json: string | null;
    link_card_json: string | null;
  }[] = [];
  try {
    rows = prep(
      db,
      `SELECT id, author_id, topics_json, content, reply_to_id, root_thread_id,
              media_json, quote_post_id, code_card_json, link_card_json
         FROM posts WHERE id IN (${placeholders})`,
    ).all(...postIds) as unknown as typeof rows;
  } catch {
    return out;
  }

  const pollIds = new Set<Id>();
  if (hasTable(db, 'polls')) {
    try {
      const pollRows = prep(
        db,
        `SELECT post_id FROM polls WHERE post_id IN (${placeholders})`,
      ).all(...postIds) as unknown as { post_id: number }[];
      for (const r of pollRows) pollIds.add(Number(r.post_id));
    } catch {
      /* polls table shape differs; treat as no polls */
    }
  }

  for (const r of rows) {
    const media = parseJson<unknown[]>(r.media_json, []);
    out.set(Number(r.id), {
      id: Number(r.id),
      authorId: Number(r.author_id),
      topics: parseList(r.topics_json),
      chars: typeof r.content === 'string' ? r.content.length : 0,
      mediaCount: Array.isArray(media) ? media.length : 0,
      isThread: r.reply_to_id !== null || r.root_thread_id !== null,
      hasPoll: pollIds.has(Number(r.id)),
      hasQuote: r.quote_post_id !== null,
      hasCode: r.code_card_json !== null,
      hasLink: r.link_card_json !== null,
    });
  }
  return out;
}

function upsertImpression(
  db: DatabaseSync,
  userId: Id,
  postId: Id,
  at: EpochMs,
  dwellMs: number,
  interacted: 0 | 1,
): void {
  try {
    prep(
      db,
      `INSERT INTO post_impressions (user_id, post_id, seen_at, total_dwell_ms, interacted)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, post_id) DO UPDATE SET
         seen_at        = excluded.seen_at,
         total_dwell_ms = post_impressions.total_dwell_ms + excluded.total_dwell_ms,
         interacted     = MAX(post_impressions.interacted, excluded.interacted)`,
    ).run(userId, postId, at, Math.max(0, Math.round(dwellMs)), interacted);
  } catch {
    /* impressions are best-effort telemetry */
  }
}

function insertSignalRow(
  db: DatabaseSync,
  userId: Id,
  event: SignalEvent,
  topics: string[],
  value: number,
  at: EpochMs,
): void {
  const write = (stored: string): void => {
    prep(
      db,
      `INSERT INTO user_signals (user_id, post_id, author_id, signal_type, value, topics_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      event.postId ?? null,
      event.authorId ?? null,
      stored,
      round4(value),
      JSON.stringify(topics.slice(0, MAX_TOPICS_PER_EVENT)),
      at,
    );
  };

  try {
    write(event.type);
  } catch {
    // Older schemas constrain signal_type to the original 16 kinds; store the closest
    // ancestor with the sign preserved in `value` rather than dropping the row.
    try {
      write(SIGNAL_STORAGE_TYPE[event.type] ?? 'not_interested');
    } catch {
      /* a rejected signal type must never break the request */
    }
  }
}

function bumpEma(map: Map<string, number>, key: string, alpha: number, value: number): void {
  const prev = map.get(key) ?? 0;
  const next = (1 - alpha) * prev + alpha * value;
  if (Math.abs(next) < 1e-5) map.delete(key);
  else map.set(key, clamp(next, -1, 1));
}

function bumpEmaId(map: Map<Id, number>, key: Id, alpha: number, value: number): void {
  const prev = map.get(key) ?? 0;
  const next = (1 - alpha) * prev + alpha * value;
  if (Math.abs(next) < 1e-5) map.delete(key);
  else map.set(key, clamp(next, -1, 1));
}

/**
 * Apply a batched telemetry flush to the online profile.
 *
 * One savepoint, one row write, no JSON parsing on the read path afterwards. Unknown
 * signal types are ignored rather than fatal; malformed events never abort the batch.
 */
/**
 * A signal flush result: the batch summary from {@link SignalsResponse} plus the full
 * profile fields, so a caller can either read `{ profile, applied, topInterests }` or
 * broadcast the object as a profile snapshot without a second load.
 */
export interface SignalsFlush extends SignalsResponse, AlgorithmProfile {}

export function applySignals(
  db: DatabaseSync,
  userId: Id,
  events: SignalEvent[],
): SignalsFlush;
export function applySignals(userId: Id, events: SignalEvent[]): SignalsFlush;
export function applySignals(
  a: DatabaseSync | Id,
  b: Id | SignalEvent[],
  c?: SignalEvent[],
): SignalsFlush {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const events = (rest[0] ?? []) as SignalEvent[];
  const now = Date.now();
  const p = getOrCreateProfile(db, userId);
  const batch = Array.isArray(events) ? events.slice(0, MAX_EVENTS_PER_BATCH) : [];

  const before = new Map(p.topicWeights);
  const postIds = new Set<Id>();
  for (const e of batch) {
    if (typeof e?.postId === 'number' && Number.isFinite(e.postId)) postIds.add(e.postId);
  }
  const meta = loadPostMeta(db, [...postIds]);

  let applied = 0;
  let saved = false;

  try {
    db.exec('SAVEPOINT wren_signals');
    saved = true;
  } catch {
    saved = false;
  }

  try {
    decayAll(p, now);

    for (const event of batch) {
      const spec = SIGNAL_SPEC[event?.type as SignalType];
      if (!spec) continue;

      const post = typeof event.postId === 'number' ? meta.get(event.postId) : undefined;
      const at = Number.isFinite(event.at) ? Number(event.at) : now;

      // Topics: explicit on the event, else the post's own tags (max 4).
      let topics =
        Array.isArray(event.topics) && event.topics.length > 0
          ? event.topics.filter((t): t is string => typeof t === 'string')
          : (post?.topics ?? []);
      topics = topics.slice(0, MAX_TOPICS_PER_EVENT);

      const authorId =
        typeof event.authorId === 'number' && Number.isFinite(event.authorId)
          ? event.authorId
          : (post?.authorId ?? null);

      const value = spec.value(event, post);
      if (!Number.isFinite(value) || Math.abs(value) < 1e-6) {
        // Still log the row: "nothing happened" is data the UI shows in recentSignals.
        if (post || authorId) {
          insertSignalRow(db, userId, { ...event, authorId: authorId ?? undefined }, topics, 0, at);
        }
        continue;
      }

      const alpha = clamp(spec.alpha * p.settings.learningRate, 0, 1);

      // ---- topic dims: 'all' spreads thin, 'top1' keeps one skim from poisoning four ----
      if (spec.spread === 'all' && topics.length > 0) {
        const scale = 1 / Math.sqrt(topics.length);
        for (const t of topics) bumpEma(p.topicWeights, t, alpha * scale, value);
      } else if (spec.spread === 'top1' && topics.length > 0) {
        bumpEma(p.topicWeights, topics[0], alpha, value);
      }

      // ---- author dim ----
      if (authorId !== null && spec.authorScale > 0) {
        bumpEmaId(p.authorAffinities, authorId, clamp(alpha * spec.authorScale, 0, 1), value);
      }

      // ---- format dims (weaker, mostly positive: formats describe taste, not stance) ----
      for (const bucket of formatsFor(post)) {
        const prev = p.formatPrefs[bucket] ?? 0;
        p.formatPrefs[bucket] = clamp((1 - alpha * 0.45) * prev + alpha * 0.45 * value * 0.8, -1, 1);
      }

      // ---- mute side effects ----
      if (event.type === 'not_interested') {
        if (authorId !== null) p.mutedAuthors.add(authorId);
        if (topics.length > 0) p.mutedTopics.add(topics[0]);
      } else if (event.type === 'mute_author') {
        if (authorId !== null) p.mutedAuthors.add(authorId);
      } else if (event.type === 'mute_topic') {
        for (const t of topics) p.mutedTopics.add(t);
      } else if (event.type === 'show_more_like_this') {
        if (authorId !== null) p.mutedAuthors.delete(authorId);
        for (const t of topics) p.mutedTopics.delete(t);
      } else if (event.type === 'unfollow') {
        if (authorId !== null) p.authorAffinities.set(authorId, Math.min(0, p.authorAffinities.get(authorId) ?? 0));
      }

      // ---- impressions + signal log ----
      if (typeof event.postId === 'number') {
        const dwellMs = event.type === 'dwell' ? clamp(Number(event.value ?? 0), 0, 120_000) : 0;
        upsertImpression(db, userId, event.postId, at, dwellMs, spec.interacted ? 1 : 0);
      }
      insertSignalRow(db, userId, { ...event, authorId: authorId ?? undefined }, topics, value, at);

      applied++;
    }

    p.signalsProcessed += applied;
    recomputeDerived(p);
    persist(db, p, now);

    if (saved) db.exec('RELEASE wren_signals');
  } catch (error) {
    if (saved) {
      try {
        db.exec('ROLLBACK TO wren_signals');
        db.exec('RELEASE wren_signals');
      } catch {
        /* nothing to roll back */
      }
    }
    invalidateProfileCache(userId);
    throw error;
  }

  const topInterests: TopicWeight[] = p.topTopics
    .filter((t) => t.weight > 0)
    .slice(0, 8)
    .map((t) => {
      const prev = before.get(t.topic) ?? 0;
      return {
        topic: t.topic,
        label: TOPIC_MAP.get(t.topic)?.label ?? t.topic,
        weight: round4(t.weight),
        delta: round4(t.weight - prev),
      };
    });

  const full = toAlgorithmProfile(db, p);
  return { ...full, profile: full, applied, topInterests };
}
