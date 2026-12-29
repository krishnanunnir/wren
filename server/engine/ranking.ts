/**
 * The five-stage feed ranking engine.
 *
 *   Stage 1  candidate sourcing     6 set-based SQL lanes -> deduped candidate ids
 *   Stage 2  feature extraction     struct-of-arrays numeric block, one pass
 *   Stage 3  heavy scoring          E (7 heads) x 10 multiplicative gains
 *   Stage 4  diversity mixer        bounded top-K + greedy rerank + UCB slots
 *   Stage 5  explainability         exact log-space attribution -> WhyShown
 *
 * The score is a *product* of independent, 1.0-centred gains, so `ln(score)` is exactly
 * additive over the factors. That is why `whyShown` needs no attribution model: the
 * decomposition is the algebra, not an approximation of it.
 *
 * Every SQL statement here is set-based. There is not one correlated subquery in the
 * candidate lanes - the 2-hop lane is four `UNION ALL` arms joined to `follows` and
 * aggregated once, and seen/mute filtering happens in JS against pre-loaded `Set`s
 * instead of a `NOT EXISTS` per row.
 */

import type { DatabaseSync } from 'node:sqlite';
import { TOPIC_LIST, TOPIC_MAP } from '../../shared/topics.ts';
import type {
  AlgorithmSettings,
  CandidateLane,
  EpochMs,
  ExploreResponse,
  FeedResponse,
  FeedTiming,
  Id,
  Post,
  Reason,
  ReasonKey,
  TrendItem,
  User,
  WhyShown,
} from '../../shared/types.ts';
import { getDb } from '../db/connection.ts';
import { hydratePosts, hydrateUsers } from '../db/hydrate.ts';
import { getOrCreateProfile } from './profile.ts';
import type { CachedUserProfile } from './profile.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Constants (algorithm-spec.md §10.1)
// ─────────────────────────────────────────────────────────────────────────────

export const ALGO_VERSION = 'wren-ranker-1.0.0';

const PAGE_SIZE = 20;
const MAX_LIMIT = 40;
const RERANK_DEPTH = 4;
/**
 * Deduped candidate cap. 600 is "hundreds of posts": it keeps the row fetch well under
 * SQLite's bind limit and the scoring pass inside the 5 ms budget, while the per-lane
 * quotas still decide *which* 600 survive (see `capCandidates`).
 */
const CANDIDATE_BUDGET = 600;

const HOUR = 3_600_000;

const HORIZON = {
  in_network: 72 * HOUR,
  two_hop: 48 * HOUR,
  topic: 72 * HOUR,
  velocity: 6 * HOUR,
  exploration: 24 * HOUR,
  recency: 2 * HOUR,
};

const QUOTA = {
  in_network: 600,
  two_hop: 350,
  topic: 450,
  velocity: 300,
  exploration: 200,
  recency: 100,
};

const SRC_PRIOR: Record<CandidateLane, number> = {
  in_network: 1.0,
  recency: 1.05,
  two_hop: 0.92,
  velocity: 0.85,
  topic: 0.78,
  exploration: 0.7,
};

/**
 * Per-topic decay modifier. `TOPIC_LIST` already carries a half-life per topic (sports 6 h,
 * science 36 h); the square root keeps it a modulation of the lane prior rather than a
 * takeover, and the clamp stops one slow topic from making a lane timeless.
 */
const TOPIC_HALFLIFE_FACTOR: ReadonlyMap<string, number> = new Map(
  TOPIC_LIST.map((topic) => [
    topic.slug,
    Math.min(1.8, Math.max(0.55, Math.sqrt(topic.halfLifeHours / 18))),
  ]),
);

const HALFLIFE_BASE: Record<CandidateLane, number> = {
  in_network: 18,
  two_hop: 12,
  topic: 6,
  velocity: 6,
  exploration: 24,
  recency: 18,
};

/** Engagement head weights: reply > quote > bookmark > repost > dwell > like. */
const HEAD = {
  reply: [1.0, -5.5, 0.9, 0.7, 0.5],
  quote: [0.62, -6.7, 1.0, 1.0, 0.35],
  bookmark: [0.48, -5.5, 1.2, 0.6, 0.7],
  repost: [0.4, -5.1, 1.0, 1.1, 0.3],
  dwell: [0.22, -2.0, 0.8, 0.3, 0.5],
  profile: [0.18, -4.8, 1.3, 0.4, 0.2],
  like: [0.12, -3.48, 1.1, 1.0, 0.4],
} as const;

/** Debate dial: head weight spread, renormalized so sum(w) is invariant. */
const DEBATE_SPREAD = {
  reply: 0.35,
  quote: 0.25,
  repost: 0.05,
  bookmark: -0.05,
  dwell: -0.35,
  like: -0.2,
  profile: -0.1,
} as const;

const HEAD_SUM_ANCHOR = 3.1919; // sum of adjusted weights at debateEnergy = 0.45
const W_CONVERSATION = 0.35;
/**
 * Typical `E`, the base of the log-space ledger. Because the score is a product of
 * 1.0-centred gains, `sum(reason.contribution) === ln(score / ENGAGEMENT_REF)` exactly -
 * attribution is the algebra, not an approximation of it.
 */
export const ENGAGEMENT_REF = 0.09;

const AFF_BETA = 0.55;
const SOC_BETA = 0.42;
const VEL_BETA = 0.55;
const EXPL_BETA = 0.85;
const QUAL_BASE = 0.72;
const QUAL_SPAN = 0.56;

const LENGTH_PEAK = 280;
const LENGTH_SIGMA_SHORT = 220;
const LENGTH_SIGMA_LONG = 700;
const LENGTH_FLOOR = 0.35;

const SOC_HALF_LIFE = 12 * HOUR;
const SOC_CAP = 1.6;

const VEL_MIN_IMPRESSIONS = 25;
const VEL_W_WILSON = 0.65;
const UCB_C = 0.35;
const UCB_NORM_OFFSET = 0.05;
const UCB_NORM_SPAN = 0.45;

const FRESH_FLOOR = 0.08;
const FRESH_RESCUE = 1.35;
const FRESH_RESCUE_AGE_H = 0.1667;
const NOVEL_UNSEEN = 0.12;
const NOVEL_NEW_AUTHOR = 0.06;

const NEG_BETA = 0.85;
const NEG_FLOOR = 0.02;

const AUTHOR_PEN = { gap2: 0.18, gap4: 0.55, gap9: 0.85 };
const TOPIC_WINDOW = 5;
const TOPIC_MAX_RECENT = 2;
const TOPIC_PEN = 0.62;
const TOPIC_PEN_FLOOR = 0.3;
const TOPIC_RUN_PEN = 0.12;
const MMR_LAMBDA = 0.35;
const MMR_WINDOW = 5;
const SEEN_PENALTY = 0.55;

const EXPLORE_RAMP = 0.1;
const FATIGUE_RAMP = 0.06;
const FATIGUE_MINUTES = 25;
const SEEN_WINDOW = 7 * 24 * HOUR;

const LABEL: Record<ReasonKey, string> = {
  topic_affinity: 'Matches your interests',
  author_affinity: 'You engage with this author',
  engagement: 'High predicted engagement',
  velocity: 'Gaining traction',
  social_proof: 'People you follow engaged',
  freshness: 'Fresh',
  quality: 'High-effort post',
  exploration: 'Something new for you',
  diversity_penalty: 'Held back for variety',
};

/**
 * Column indices into the interleaved feature block. Exactly STRIDE per row, and every
 * column is read somewhere - composites (soc, v, q, u_norm) are computed once during
 * extraction so the hot loop never calls log1p or sqrt.
 */
const F = {
  CAFF: 0,
  SOC: 1,
  QUAL: 2,
  VEL: 3,
  EXPL: 4,
  NEG: 5,
  SRC: 6,
  HALFLIFE: 7,
  AUTHOR_AFF: 8,
  TOPIC_SIM: 9,
  CONTINUITY: 10,
  E: 11,
  NOVEL: 12,
  FMT_PREF: 13,
  AGE_H: 14,
  TOPIC_N: 15,
  DIV: 16,
  SEEN_COUNT: 17,
  FRESH: 18,
} as const;
const STRIDE = 19;

const LANE_BY_CODE: CandidateLane[] = ['in_network', 'recency', 'two_hop', 'velocity', 'topic', 'exploration'];
const LANE_CODE: Record<CandidateLane, number> = {
  in_network: 0,
  recency: 1,
  two_hop: 2,
  velocity: 3,
  topic: 4,
  exploration: 5,
};
/** First-writer-wins priority when a post is produced by several lanes. */
const LANE_PRIORITY: CandidateLane[] = ['in_network', 'recency', 'two_hop', 'velocity', 'topic', 'exploration'];

// ─────────────────────────────────────────────────────────────────────────────
// Math helpers
// ─────────────────────────────────────────────────────────────────────────────

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const round = (n: number, digits = 4): number => {
  const m = 10 ** digits;
  return Math.round(n * m) / m;
};

/** Wilson score lower bound. Rates with sample-size shrinkage: 3/5 beats 30/100. */
export function wilsonLowerBound(pos: number, n: number, z = 1.96): number {
  if (n <= 0 || pos <= 0) return 0;
  const phat = Math.min(1, pos / n);
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = phat + z2 / (2 * n);
  const margin = z * Math.sqrt((phat * (1 - phat) + z2 / (4 * n)) / n);
  return Math.max(0, (centre - margin) / denom);
}

/** Asymmetric length fit: short posts fall off twice as fast as long ones. */
export function lengthFit(chars: number): number {
  const d =
    chars <= LENGTH_PEAK
      ? (LENGTH_PEAK - chars) / LENGTH_SIGMA_SHORT
      : (chars - LENGTH_PEAK) / LENGTH_SIGMA_LONG;
  return LENGTH_FLOOR + (1 - LENGTH_FLOOR) * Math.exp(-d * d);
}

/** 3-round integer hash -> [0, 1). Deterministic per (user, seed, slot), ~1.4 ns. */
export function unitHash(a: number, b: number, c: number): number {
  let h = 0x9e3779b9 ^ Math.imul(a | 0, 0x85ebca6b);
  h = Math.imul(h ^ (b | 0), 0xc2b2ae35);
  h = Math.imul(h ^ (c | 0), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// ─────────────────────────────────────────────────────────────────────────────
// DB plumbing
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

function all<T>(db: DatabaseSync, sql: string, ...params: (string | number | null)[]): T[] {
  return prep(db, sql).all(...params) as unknown as T[];
}

const tableCache = new WeakMap<object, Map<string, boolean>>();

/** Probe an optional table once per connection so a leaner schema cannot break the feed. */
function hasTable(db: DatabaseSync, name: string): boolean {
  let byName = tableCache.get(db);
  if (!byName) {
    byName = new Map();
    tableCache.set(db, byName);
  }
  const known = byName.get(name);
  if (known !== undefined) return known;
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

function parseJsonArray(raw: unknown): unknown[] {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Post topics never change once written, so the parsed array is safe to memoise. */
const topicCache = new Map<Id, string[]>();
const TOPIC_CACHE_MAX = 20_000;

function topicsForPost(id: Id, raw: unknown): string[] {
  const hit = topicCache.get(id);
  if (hit !== undefined) return hit;
  const parsed = parseTopics(raw);
  if (topicCache.size >= TOPIC_CACHE_MAX) topicCache.clear();
  topicCache.set(id, parsed);
  return parsed;
}

function parseTopics(raw: unknown): string[] {
  return parseJsonArray(raw)
    .filter((v): v is string => typeof v === 'string')
    .slice(0, 4);
}

const placeholders = (n: number): string => {
  if (n <= 0) return '';
  return '?,'.repeat(n - 1) + '?';
};

// ─────────────────────────────────────────────────────────────────────────────
// Stage 1 — candidate sourcing
// ─────────────────────────────────────────────────────────────────────────────

interface Candidate {
  id: Id;
  lane: CandidateLane;
  lanes: CandidateLane[];
  sourceScore: number;
  repostedById: Id | null;
}

interface FriendAgg {
  friends: number;
  weight: number;
  lastMs: number;
}

function quotaPlan(discoveryMix: number): Record<CandidateLane, number> {
  const d = discoveryMix - 0.55; // anchored so the defaults reproduce §2.1 exactly
  const raw: Record<CandidateLane, number> = {
    in_network: QUOTA.in_network - 700 * d,
    two_hop: QUOTA.two_hop - 120 * d,
    topic: QUOTA.topic + 650 * d,
    velocity: QUOTA.velocity - 130 * d,
    exploration: QUOTA.exploration + 250 * d,
    recency: QUOTA.recency,
  };
  const total = raw.in_network + raw.two_hop + raw.topic + raw.velocity + raw.exploration + raw.recency;
  const scale = 2000 / total;
  return {
    in_network: Math.max(20, Math.round(raw.in_network * scale)),
    two_hop: Math.max(20, Math.round(raw.two_hop * scale)),
    topic: Math.max(20, Math.round(raw.topic * scale)),
    velocity: Math.max(20, Math.round(raw.velocity * scale)),
    exploration: Math.max(20, Math.round(raw.exploration * scale)),
    recency: Math.max(20, Math.round(raw.recency * scale)),
  };
}

function assemble(lanes: [CandidateLane, Candidate[]][]): Candidate[] {
  const byId = new Map<Id, Candidate>();
  for (const [lane, list] of lanes) {
    for (const c of list) {
      const prev = byId.get(c.id);
      if (!prev) {
        byId.set(c.id, { ...c, lane, lanes: [lane] });
      } else {
        if (!prev.lanes.includes(lane)) prev.lanes.push(lane);
        if (c.sourceScore > prev.sourceScore) prev.sourceScore = c.sourceScore;
        if (c.repostedById !== null && prev.repostedById === null) prev.repostedById = c.repostedById;
      }
    }
  }
  return [...byId.values()];
}

/**
 * Hard budget so the scoring pass stays inside 5 ms. Trimmed *proportionally* per lane -
 * taking the global top-N by priority would let a loud in-network lane starve discovery
 * entirely, which is the classic homegrown-ranker failure.
 */
function capCandidates(cands: Candidate[], plan: Record<CandidateLane, number>): Candidate[] {
  if (cands.length <= CANDIDATE_BUDGET) return cands;

  const byLane = new Map<CandidateLane, Candidate[]>();
  for (const cand of cands) {
    const list = byLane.get(cand.lane);
    if (list) list.push(cand);
    else byLane.set(cand.lane, [cand]);
  }

  const totalQuota = LANE_PRIORITY.reduce((sum, lane) => sum + plan[lane], 0) || 1;
  const out: Candidate[] = [];
  const spill: Candidate[] = [];
  for (const lane of LANE_PRIORITY) {
    const list = byLane.get(lane);
    if (!list) continue;
    list.sort((a, b) => b.sourceScore - a.sourceScore);
    const allowance = Math.max(1, Math.round((plan[lane] / totalQuota) * CANDIDATE_BUDGET));
    for (let i = 0; i < list.length; i++) {
      if (i < allowance) out.push(list[i]);
      else spill.push(list[i]);
    }
  }
  if (out.length < CANDIDATE_BUDGET) {
    spill.sort((a, b) => b.sourceScore - a.sourceScore);
    for (let i = 0; i < spill.length && out.length < CANDIDATE_BUDGET; i++) out.push(spill[i]);
  }
  return out;
}

function laneInNetwork(
  db: DatabaseSync,
  userId: Id,
  now: EpochMs,
  quota: number,
): Candidate[] {
  const rows = all<{ id: number; at: number; reposter_id: number | null }>(
    db,
    `WITH direct AS (
       SELECT p.id AS id, p.created_at AS at, NULL AS reposter_id
         FROM posts p
         JOIN follows f ON f.following_id = p.author_id AND f.follower_id = ?
        WHERE p.created_at > ? AND p.created_at <= ?
          AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        ORDER BY p.created_at DESC LIMIT ?
     ), self_posts AS (
       SELECT p.id AS id, p.created_at AS at, NULL AS reposter_id
         FROM posts p
        WHERE p.author_id = ? AND p.created_at > ? AND p.created_at <= ?
          AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        ORDER BY p.created_at DESC LIMIT 50
     ), reposted AS (
       SELECT p.id AS id, r.created_at AS at, r.user_id AS reposter_id
         FROM reposts r
         JOIN follows f ON f.following_id = r.user_id AND f.follower_id = ?
         JOIN posts p ON p.id = r.post_id
        WHERE r.created_at > ? AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        ORDER BY r.created_at DESC LIMIT ?
     )
     SELECT id, at, reposter_id FROM direct
     UNION ALL
     SELECT id, at, reposter_id FROM self_posts
     UNION ALL
     SELECT id, at, reposter_id FROM reposted`,
    userId,
    now - HORIZON.in_network,
    now,
    quota,
    userId,
    now - HORIZON.in_network,
    now,
    userId,
    now - HORIZON.in_network,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'in_network' as const,
    lanes: ['in_network' as const],
    sourceScore: 0.9,
    repostedById: r.reposter_id === null ? null : Number(r.reposter_id),
  }));
}

/**
 * 2-hop lane. Four `UNION ALL` arms over the engagement tables, one join to `follows`,
 * one `GROUP BY`. Set-based end to end - no per-row correlated subquery anywhere.
 */
function friendEventSql(whereClause: string): string {
  return `WITH friend_events AS (
      SELECT l.post_id AS post_id, l.user_id AS actor_id, 'like' AS kind, l.created_at AS at
        FROM likes l
        JOIN follows f ON f.following_id = l.user_id AND f.follower_id = ?
       WHERE l.created_at > ?
      UNION ALL
      SELECT b.post_id, b.user_id, 'bookmark', b.created_at
        FROM bookmarks b
        JOIN follows f ON f.following_id = b.user_id AND f.follower_id = ?
       WHERE b.created_at > ?
      UNION ALL
      SELECT r.post_id, r.user_id, 'repost', r.created_at
        FROM reposts r
        JOIN follows f ON f.following_id = r.user_id AND f.follower_id = ?
       WHERE r.created_at > ?
      UNION ALL
      SELECT p2.reply_to_id, p2.author_id, 'reply', p2.created_at
        FROM posts p2
        JOIN follows f ON f.following_id = p2.author_id AND f.follower_id = ?
       WHERE p2.reply_to_id IS NOT NULL AND p2.is_deleted = 0 AND p2.created_at > ?
    )
    ${whereClause}`;
}

function laneTwoHop(db: DatabaseSync, userId: Id, now: EpochMs, quota: number): Candidate[] {
  const rows = all<{ id: number; friends: number; weight: number; last_ms: number }>(
    db,
    friendEventSql(
      `SELECT fe.post_id AS id,
              COUNT(DISTINCT fe.actor_id) AS friends,
              SUM(CASE fe.kind WHEN 'like' THEN 0.30 WHEN 'bookmark' THEN 0.35
                               WHEN 'reply' THEN 0.60 ELSE 0.80 END) AS weight,
              MAX(fe.at) AS last_ms
         FROM friend_events fe
         JOIN posts p ON p.id = fe.post_id
        WHERE p.is_deleted = 0 AND p.reply_to_id IS NULL
          AND p.created_at > ? AND p.created_at <= ?
        GROUP BY fe.post_id
        ORDER BY weight DESC, last_ms DESC
        LIMIT ?`,
    ),
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    now - HORIZON.two_hop,
    now,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'two_hop' as const,
    lanes: ['two_hop' as const],
    sourceScore: clamp01(Number(r.weight) / 1.6),
    repostedById: null,
  }));
}

function laneTopic(
  db: DatabaseSync,
  now: EpochMs,
  quota: number,
  topicWeights: Map<string, number>,
): Candidate[] {
  const seed: Record<string, number> = {};
  let count = 0;
  const ranked = [...topicWeights.entries()].filter(([, w]) => w > 0.05).sort((a, b) => b[1] - a[1]);
  for (const [topic, weight] of ranked) {
    if (count >= 32) break;
    seed[topic] = weight;
    count++;
  }
  if (count === 0) return [];

  const rows = all<{ id: number; topic_score: number }>(
    db,
    `SELECT p.id AS id, SUM(jt.value) AS topic_score
       FROM posts p
       CROSS JOIN json_each(p.topics_json) j
       JOIN json_each(?) jt ON jt.key = j.value
      WHERE p.created_at > ? AND p.created_at <= ?
        AND p.is_deleted = 0 AND p.reply_to_id IS NULL
      GROUP BY p.id
      ORDER BY topic_score DESC
      LIMIT ?`,
    JSON.stringify(seed),
    now - HORIZON.topic,
    now,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'topic' as const,
    lanes: ['topic' as const],
    sourceScore: clamp01(Number(r.topic_score) / 1.2),
    repostedById: null,
  }));
}

function laneVelocity(db: DatabaseSync, now: EpochMs, quota: number): Candidate[] {
  const rows = all<{ id: number; rate: number }>(
    db,
    `SELECT p.id AS id,
            (p.likes_count + 2.0 * p.reposts_count + 3.0 * p.replies_count
             + 2.0 * p.bookmarks_count) / MAX(1, p.views_count) AS rate
       FROM posts p
      WHERE p.created_at > ? AND p.created_at <= ?
        AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        AND p.views_count >= 25
      ORDER BY rate DESC
      LIMIT ?`,
    now - HORIZON.velocity,
    now,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'velocity' as const,
    lanes: ['velocity' as const],
    sourceScore: clamp01(Number(r.rate) / 0.25),
    repostedById: null,
  }));
}

function laneExploration(db: DatabaseSync, userId: Id, now: EpochMs, quota: number): Candidate[] {
  const rows = all<{ id: number }>(
    db,
    `SELECT p.id AS id
       FROM posts p
      WHERE p.created_at > ? AND p.created_at <= ?
        AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        AND p.views_count < 150
        AND p.author_id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
      ORDER BY ((p.id * 2654435761 + ? * 40503) % 1000) ASC, p.created_at DESC
      LIMIT ?`,
    now - HORIZON.exploration,
    now,
    userId,
    userId,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'exploration' as const,
    lanes: ['exploration' as const],
    sourceScore: 0.5,
    repostedById: null,
  }));
}

function laneRecency(db: DatabaseSync, userId: Id, now: EpochMs, quota: number): Candidate[] {
  const rows = all<{ id: number }>(
    db,
    `SELECT p.id AS id
       FROM posts p
       JOIN follows f ON f.following_id = p.author_id AND f.follower_id = ?
      WHERE p.created_at > ? AND p.created_at <= ?
        AND p.is_deleted = 0 AND p.reply_to_id IS NULL
      ORDER BY p.created_at DESC
      LIMIT ?`,
    userId,
    now - HORIZON.recency,
    now,
    quota,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    lane: 'recency' as const,
    lanes: ['recency' as const],
    sourceScore: 1,
    repostedById: null,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 2 — context: viewer vectors, social proof, impressions
// ─────────────────────────────────────────────────────────────────────────────

interface Ctx {
  db: DatabaseSync;
  userId: Id;
  now: EpochMs;
  settings: AlgorithmSettings;
  profile: CachedUserProfile;
  following: Set<Id>;
  followsMe: Set<Id>;
  repliesToMe: Set<Id>;
  friendAgg: Map<Id, FriendAgg>;
  seen: Map<Id, { interacted: boolean; dwell: number }>;
  authorSeen: Map<Id, number>;
  nUser: number;
}

function loadFollowing(db: DatabaseSync, userId: Id): Set<Id> {
  const rows = all<{ following_id: number }>(
    db,
    'SELECT following_id FROM follows WHERE follower_id = ?',
    userId,
  );
  return new Set(rows.map((r) => Number(r.following_id)));
}

function loadFollowsMe(db: DatabaseSync, userId: Id): Set<Id> {
  const rows = all<{ follower_id: number }>(
    db,
    'SELECT follower_id FROM follows WHERE following_id = ?',
    userId,
  );
  return new Set(rows.map((r) => Number(r.follower_id)));
}

function loadRepliesToMe(db: DatabaseSync, userId: Id, now: EpochMs): Set<Id> {
  const rows = all<{ author_id: number }>(
    db,
    `SELECT DISTINCT p.author_id AS author_id
       FROM posts p
       JOIN posts mine ON mine.id = p.reply_to_id
      WHERE mine.author_id = ? AND p.is_deleted = 0 AND p.created_at > ?`,
    userId,
    now - 48 * HOUR,
  );
  return new Set(rows.map((r) => Number(r.author_id)));
}

function loadFriendAgg(db: DatabaseSync, userId: Id, now: EpochMs, postId?: Id): Map<Id, FriendAgg> {
  const filter = postId === undefined ? 'p.created_at > ? AND p.created_at <= ?' : 'fe.post_id = ?';
  const tailParams: (string | number)[] =
    postId === undefined ? [now - HORIZON.two_hop, now] : [postId];
  const rows = all<{ id: number; friends: number; weight: number; last_ms: number }>(
    db,
    friendEventSql(
      `SELECT fe.post_id AS id,
              COUNT(DISTINCT fe.actor_id) AS friends,
              SUM(CASE fe.kind WHEN 'like' THEN 0.30 WHEN 'bookmark' THEN 0.35
                               WHEN 'reply' THEN 0.60 ELSE 0.80 END) AS weight,
              MAX(fe.at) AS last_ms
         FROM friend_events fe
         JOIN posts p ON p.id = fe.post_id
        WHERE p.is_deleted = 0 AND p.reply_to_id IS NULL AND ${filter}
        GROUP BY fe.post_id`,
    ),
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    userId,
    now - HORIZON.two_hop,
    ...tailParams,
  );
  const out = new Map<Id, FriendAgg>();
  for (const r of rows) {
    out.set(Number(r.id), {
      friends: Number(r.friends),
      weight: Number(r.weight),
      lastMs: Number(r.last_ms),
    });
  }
  return out;
}

function loadImpressions(
  db: DatabaseSync,
  userId: Id,
  now: EpochMs,
): { seen: Map<Id, { interacted: boolean; dwell: number }>; nUser: number } {
  const seen = new Map<Id, { interacted: boolean; dwell: number }>();
  try {
    const rows = all<{ post_id: number; interacted: number; total_dwell_ms: number }>(
      db,
      `SELECT post_id, interacted, total_dwell_ms FROM post_impressions
        WHERE user_id = ? AND seen_at > ?`,
      userId,
      now - SEEN_WINDOW,
    );
    for (const r of rows) {
      seen.set(Number(r.post_id), {
        interacted: Number(r.interacted) === 1,
        dwell: Number(r.total_dwell_ms ?? 0),
      });
    }
    const total = all<{ n: number }>(
      db,
      'SELECT COUNT(*) AS n FROM post_impressions WHERE user_id = ?',
      userId,
    )[0];
    return { seen, nUser: Number(total?.n ?? rows.length) };
  } catch {
    return { seen, nUser: 1 };
  }
}

function loadAuthorSeen(db: DatabaseSync, userId: Id): Map<Id, number> {
  const out = new Map<Id, number>();
  try {
    const rows = all<{ author_id: number; n: number }>(
      db,
      `SELECT p.author_id AS author_id, COUNT(*) AS n
         FROM post_impressions pi
         JOIN posts p ON p.id = pi.post_id
        WHERE pi.user_id = ?
        GROUP BY p.author_id`,
      userId,
    );
    for (const r of rows) out.set(Number(r.author_id), Number(r.n));
  } catch {
    /* impressions table optional at boot */
  }
  return out;
}

function buildCtx(db: DatabaseSync, userId: Id, now: EpochMs): Ctx {
  const profile = getOrCreateProfile(db, userId);
  const impressions = loadImpressions(db, userId, now);
  return {
    db,
    userId,
    now,
    // Single fixed server-side algorithm: strictly follows-only, no user tweaking.
    settings: {
      discoveryMix: 0,
      recencyBias: 0.5,
      debateEnergy: 0.45,
      explorationRate: 0,
      diversityStrength: 0.75,
      learningRate: 1.0,
      simEnabled: profile.settings.simEnabled,
    },
    profile,
    following: loadFollowing(db, userId),
    followsMe: loadFollowsMe(db, userId),
    repliesToMe: loadRepliesToMe(db, userId, now),
    friendAgg: loadFriendAgg(db, userId, now),
    seen: impressions.seen,
    authorSeen: loadAuthorSeen(db, userId),
    nUser: impressions.nUser,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 2/3 — feature extraction + heavy scoring
// ─────────────────────────────────────────────────────────────────────────────

interface PostRow {
  id: number;
  author_id: number;
  created_at: number;
  likes_count: number;
  reposts_count: number;
  replies_count: number;
  bookmarks_count: number;
  views_count: number;
  quality_score: number;
  topics_json: string;
  /** length(p.content), computed by SQLite so no body string crosses the boundary. */
  body_chars: number;
  has_media: number;
  has_quote: number;
  has_code: number;
  has_link: number;
  root_thread_id: number | null;
  followers_count: number;
  verified_type: string;
}

interface Matrix {
  rows: number;
  f: Float32Array;
  postId: Int32Array;
  authorId: Int32Array;
  createdAt: Float64Array;
  lane: Uint8Array;
  topics: string[][];
  topTopic: (string | null)[];
  repostedById: Int32Array;
  breakout: Uint8Array;
  scores: Float32Array;
}

function loadPostRows(db: DatabaseSync, ids: Id[]): Map<Id, PostRow> {
  const out = new Map<Id, PostRow>();
  if (ids.length === 0) return out;
  const rows = all<PostRow>(
    db,
    `SELECT p.id, p.author_id, p.created_at, p.likes_count, p.reposts_count, p.replies_count,
            p.bookmarks_count, p.views_count, p.quality_score, p.topics_json,
            length(p.content) AS body_chars,
            (p.media_json IS NOT NULL) AS has_media,
            (p.quote_post_id IS NOT NULL) AS has_quote,
            (p.code_card_json IS NOT NULL) AS has_code,
            (p.link_card_json IS NOT NULL) AS has_link,
            p.root_thread_id,
            u.followers_count, u.verified_type
       FROM posts p
       JOIN users u ON u.id = p.author_id
      WHERE p.id IN (${placeholders(ids.length)})`,
    ...ids,
  );
  for (const r of rows) out.set(Number(r.id), r);
  return out;
}

function loadThreadLengths(db: DatabaseSync, ids: Id[]): Map<Id, number> {
  const out = new Map<Id, number>();
  if (ids.length === 0) return out;
  try {
    const rows = all<{ root: number; n: number }>(
      db,
      `SELECT root_thread_id AS root, COUNT(*) AS n
         FROM posts
        WHERE root_thread_id IN (${placeholders(ids.length)}) AND is_deleted = 0
        GROUP BY root_thread_id`,
      ...ids,
    );
    for (const r of rows) out.set(Number(r.root), Number(r.n));
  } catch {
    /* older corpora may not populate root_thread_id */
  }
  return out;
}

function loadPollIds(db: DatabaseSync, ids: Id[]): Set<Id> {
  const out = new Set<Id>();
  if (ids.length === 0 || !hasTable(db, 'polls')) return out;
  try {
    const rows = all<{ post_id: number }>(
      db,
      `SELECT post_id FROM polls WHERE post_id IN (${placeholders(ids.length)})`,
      ...ids,
    );
    for (const r of rows) out.add(Number(r.post_id));
  } catch {
    /* poll schema differs; treat as no polls */
  }
  return out;
}

/** Debate dial: reweight the seven engagement heads, then renormalize so sum(w) holds. */
function headWeights(debate: number): Float64Array {
  const keys = ['reply', 'quote', 'bookmark', 'repost', 'dwell', 'profile', 'like'] as const;
  const out = new Float64Array(7);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const k = keys[i];
    const w = HEAD[k][0] * (1 + DEBATE_SPREAD[k] * debate);
    out[i] = w;
    sum += w;
  }
  const scale = HEAD_SUM_ANCHOR / sum;
  for (let i = 0; i < 7; i++) out[i] *= scale;
  return out;
}

function extractAndScore(ctx: Ctx, cands: Candidate[], metaIn?: Map<Id, PostRow>): Matrix {
  const rows = cands.length;
  const m: Matrix = {
    rows,
    f: new Float32Array(rows * STRIDE),
    postId: new Int32Array(rows),
    authorId: new Int32Array(rows),
    createdAt: new Float64Array(rows),
    lane: new Uint8Array(rows),
    topics: new Array(rows),
    topTopic: new Array(rows),
    repostedById: new Int32Array(rows),
    breakout: new Uint8Array(rows),
    scores: new Float32Array(rows),
  };
  if (rows === 0) return m;

  const ids = cands.map((c) => c.id);
  const meta = metaIn ?? loadPostRows(ctx.db, ids);
  const threadLen = loadThreadLengths(ctx.db, ids);
  const pollIds = loadPollIds(ctx.db, ids);

  const s = ctx.settings;
  const now = ctx.now;
  const topicW = ctx.profile.topicWeights;
  const authorAff = ctx.profile.authorAffinities;
  const userNorm = ctx.profile.topicNorm || 1;
  const formatPrefs = ctx.profile.formatPrefs;

  const w = headWeights(clamp01(s.debateEnergy));
  const wReply = w[0];
  const wQuote = w[1];
  const wBookmark = w[2];
  const wRepost = w[3];
  const wDwell = w[4];
  const wProfile = w[5];
  const wLike = w[6];

  const wFollow = 0.85 - 0.55 * clamp01(s.discoveryMix); // 0.55 default -> 0.5475
  const recencyScale = 0.3 + 1.4 * clamp01(s.recencyBias);
  const exploreDial = clamp01(s.explorationRate) / 0.18;
  const cUcb = UCB_C * Math.sqrt(Math.max(0.0001, clamp01(s.explorationRate) / 0.18));
  const lnUser = Math.log(ctx.nUser + 1);

  const convWeight = 0.1 + 0.15 * clamp01(s.debateEnergy);
  const lengthWeight = 0.3 - 0.15 * clamp01(s.debateEnergy);
  const controversyWeight = 0.1 - 0.05 * clamp01(s.debateEnergy);
  const restWeight = 1 - convWeight - lengthWeight - controversyWeight; // richness+thread+author

  const f = m.f;

  for (let i = 0; i < rows; i++) {
    const cand = cands[i];
    const row = meta.get(cand.id);
    const o = i * STRIDE;
    if (!row) {
      m.scores[i] = 0;
      continue;
    }

    const authorId = Number(row.author_id);
    const createdAt = Number(row.created_at);
    const topics = topicsForPost(cand.id, row.topics_json);
    m.postId[i] = cand.id;
    m.authorId[i] = authorId;
    m.createdAt[i] = createdAt;
    m.lane[i] = LANE_CODE[cand.lane];
    m.topics[i] = topics;
    m.topTopic[i] = topics.length > 0 ? topics[0] : null;
    m.repostedById[i] = cand.repostedById ?? 0;

    const likes = Number(row.likes_count);
    const reposts = Number(row.reposts_count);
    const replies = Number(row.replies_count);
    const bookmarks = Number(row.bookmarks_count);
    const views = Math.max(0, Number(row.views_count));
    const ageH = Math.max(0, now - createdAt) / HOUR;

    // ---- affinity: topic cosine over <=4 salience-ordered tags + author vector ----
    let dot = 0;
    for (let t = 0; t < topics.length; t++) {
      const wgt = topicW.get(topics[t]);
      if (wgt !== undefined && wgt > 0) dot += wgt;
    }
    const postNorm = Math.sqrt(topics.length) || 1;
    const topicSim = dot === 0 ? 0 : clamp(dot / (userNorm * postNorm), -1, 1);
    const authAff = clamp(authorAff.get(authorId) ?? 0, -1, 1);
    const cAff = clamp(wFollow * Math.tanh(authAff) + (1 - wFollow) * topicSim, -1, 1);

    // ---- social proof: log-compressed, 12h half-life (precomputed per candidate) ----
    const agg = ctx.friendAgg.get(cand.id);
    let soc = 0;
    if (agg) {
      const fresh = Math.pow(0.5, Math.max(0, now - agg.lastMs) / SOC_HALF_LIFE);
      const raw = agg.weight * (0.55 + 0.45 * fresh);
      soc = Math.min(SOC_CAP, Math.log1p(raw) / Math.log1p(SOC_CAP));
    }

    // ---- quality: asymmetric length fit, richness, thread value, author prior ----
    const bodyChars = Math.max(0, Number(row.body_chars) || 0);
    const media = Number(row.has_media) === 1 ? 1 : 0;
    const hasQuote = Number(row.has_quote) === 1;
    const hasCode = Number(row.has_code) === 1;
    const hasLink = Number(row.has_link) === 1;
    const hasPoll = pollIds.has(cand.id);
    const tLen = Math.max(1, threadLen.get(cand.id) ?? 1);
    const isThread = tLen >= 3 || (row.root_thread_id !== null && tLen >= 2);

    const lf = lengthFit(bodyChars);
    const richness = clamp01(
      0.4 * (media > 0 ? 1 : 0) +
        0.35 * (hasPoll ? 1 : 0) +
        0.1 * (hasLink ? 1 : 0) +
        0.05 * (media > 0 ? 1 : 0) +
        0.1 * (isThread ? 1 : 0),
    );
    const threadValue = isThread ? Math.min(1, Math.log1p(tLen) / Math.log1p(8)) : 0.25;
    const followers = Number(row.followers_count ?? 0);
    const verified = row.verified_type && row.verified_type !== 'none' ? 1 : 0;
    const authorQuality = clamp01(
      0.4 + 0.3 * (Math.log1p(followers) / Math.log1p(20000)) + 0.1 * verified + 0.2 * clamp01(Number(row.quality_score)),
    );
    const convHealth = sigmoid((replies / (likes + 5) - 0.08) * 12);
    const friction = clamp01((replies / Math.max(1, likes) - 0.3) / 0.7);
    const controversy = clamp01(0.4 * friction * (topics.length > 2 ? 0.6 : 1));

    const q = clamp01(
      lengthWeight * lf +
        restWeight * (0.62 * richness + 0.38 * threadValue) +
        0.15 * authorQuality +
        convWeight * convHealth +
        controversyWeight * (1 - controversy),
    );

    // ---- velocity: Wilson LB + momentum, guarded by an evidence floor ----
    // `accel` is the 15 min / 60 min rate ratio in the full design, maintained by a
    // janitor over `post_velocity`. Without rolling windows the honest proxy is
    // impression accrual against the age cohort: a post pulling 3x the typical views
    // per hour for its age is being pushed into timelines right now.
    const positives = likes + reposts + replies + bookmarks;
    const viewsPerHour = views / Math.max(0.5, ageH);
    const accel = clamp(viewsPerHour / (120 + 40 * ageH), 0, 4);
    const breakout = accel >= 2 && views >= VEL_MIN_IMPRESSIONS && ageH < 2;
    let vel = 0;
    if (views >= VEL_MIN_IMPRESSIONS) {
      const lb = wilsonLowerBound(positives, Math.max(views, positives));
      const wNorm = clamp01(lb / 0.25);
      const aNorm = clamp01(Math.log2(1 + accel) / 2);
      vel = VEL_W_WILSON * wNorm + (1 - VEL_W_WILSON) * aNorm;
    }

    // ---- exploration: UCB1 confidence bonus, scaled by the exploration dial ----
    const nPost = Math.max(0, views);
    const qValue = (0.5 * likes + 1.0 * reposts + 1.5 * replies + 0.8 * bookmarks) / Math.max(1, nPost);
    const ucb = qValue + cUcb * Math.sqrt(lnUser / (nPost + 1));
    const uNorm = clamp01((ucb - UCB_NORM_OFFSET) / UCB_NORM_SPAN);

    // ---- negative gate: negative affinity + first-author evidence ----
    const topTopic = m.topTopic[i];
    const negTopic = topTopic ? Math.max(0, -(topicW.get(topTopic) ?? 0)) * 0.5 : 0;
    const negAuthor = Math.max(0, -authAff);
    const neg = negTopic + negAuthor;

    // ---- lane prior, modulated by the discovery dial ----
    let lanePrior = 0;
    for (const l of cand.lanes) lanePrior = Math.max(lanePrior, SRC_PRIOR[l]);
    const inNetwork = cand.lanes.includes('in_network') || cand.lanes.includes('recency');
    const mixAdj = inNetwork ? 1 - 0.1 * clamp01(s.discoveryMix) : 1 + 0.18 * clamp01(s.discoveryMix);
    const src = lanePrior * mixAdj;

    // ---- freshness: per-lane half-life x recency dial x the topic's own clock ----
    const topicClock = topTopic ? (TOPIC_HALFLIFE_FACTOR.get(topTopic) ?? 1) : 1;
    const halflife = HALFLIFE_BASE[cand.lane] * recencyScale * topicClock;

    // ---- conversation continuity ----
    const depth = Math.min(1, Math.log1p(replies) / Math.log1p(12)) * 0.5;
    const continuity = clamp01(
      (ctx.repliesToMe.has(authorId) ? 1 : 0) * 0.5 +
        (ctx.followsMe.has(authorId) ? 0.3 : 0) +
        depth * 0.5,
    );

    // ---- format preference nudge (the "you prefer code posts" claim, made true) ----
    const bucket = hasCode ? 'code' : media > 0 ? 'media' : hasPoll ? 'poll' : hasLink ? 'link' : hasQuote ? 'quote' : isThread ? 'thread' : 'text';
    const fmtPref = clamp(formatPrefs[bucket] ?? 0, -1, 1);

    // ---- engagement model E ----
    const e =
      wReply * sigmoid(HEAD.reply[1] + HEAD.reply[2] * cAff + HEAD.reply[3] * soc + HEAD.reply[4] * q) +
      wQuote * sigmoid(HEAD.quote[1] + HEAD.quote[2] * cAff + HEAD.quote[3] * soc + HEAD.quote[4] * q) +
      wBookmark * sigmoid(HEAD.bookmark[1] + HEAD.bookmark[2] * cAff + HEAD.bookmark[3] * soc + HEAD.bookmark[4] * q) +
      wRepost * sigmoid(HEAD.repost[1] + HEAD.repost[2] * cAff + HEAD.repost[3] * soc + HEAD.repost[4] * q) +
      wDwell * sigmoid(HEAD.dwell[1] + HEAD.dwell[2] * cAff + HEAD.dwell[3] * soc + HEAD.dwell[4] * q) +
      wProfile * sigmoid(HEAD.profile[1] + HEAD.profile[2] * cAff + HEAD.profile[3] * soc + HEAD.profile[4] * q) +
      wLike * sigmoid(HEAD.like[1] + HEAD.like[2] * cAff + HEAD.like[3] * soc + HEAD.like[4] * q) +
      W_CONVERSATION * continuity;

    // ---- unseen / first-author novelty ----
    const impression = ctx.seen.get(cand.id);
    const seenCount = impression ? 1 : 0;
    const authorSeen = ctx.authorSeen.get(authorId) ?? 0;
    const novel = 1 + NOVEL_UNSEEN * (seenCount === 0 ? 1 : 0) + NOVEL_NEW_AUTHOR * (authorSeen === 0 ? 1 : 0);

    // ---- gains ----
    const fAff = 1 + AFF_BETA * Math.tanh(cAff) + 0.05 * fmtPref;
    const fSoc = 1 + SOC_BETA * Math.min(SOC_CAP, soc);
    const fVel = 1 + VEL_BETA * vel;
    const fQual = clamp(QUAL_BASE + QUAL_SPAN * q, 0.72, 1.28);
    let fFresh = Math.max(Math.pow(2, -ageH / Math.max(0.5, halflife)), FRESH_FLOOR);
    if (cand.lane === 'recency' && ageH < FRESH_RESCUE_AGE_H) fFresh = FRESH_RESCUE;
    const fExpl = 1 + EXPL_BETA * uNorm * exploreDial;
    const fNeg = Math.max(NEG_FLOOR, 1 - NEG_BETA * neg);

    f[o + F.CAFF] = cAff;
    f[o + F.SOC] = soc;
    f[o + F.QUAL] = q;
    f[o + F.VEL] = vel;
    f[o + F.EXPL] = uNorm;
    f[o + F.NEG] = neg;
    f[o + F.SRC] = src;
    f[o + F.HALFLIFE] = halflife;
    f[o + F.AUTHOR_AFF] = authAff;
    f[o + F.TOPIC_SIM] = topicSim;
    f[o + F.CONTINUITY] = continuity;
    f[o + F.E] = e;
    f[o + F.NOVEL] = novel;
    f[o + F.FMT_PREF] = fmtPref;
    f[o + F.FRESH] = fFresh;
    f[o + F.AGE_H] = ageH;
    f[o + F.TOPIC_N] = topics.length;
    f[o + F.DIV] = 1;
    f[o + F.SEEN_COUNT] = seenCount;

    m.breakout[i] = breakout ? 1 : 0;
    m.scores[i] = e * fAff * fSoc * fVel * fQual * fFresh * novel * fExpl * fNeg * src;
  }

  return m;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 4 — bounded top-K + diversity / exploration mixer
// ─────────────────────────────────────────────────────────────────────────────

/** Bounded min-heap top-K: O(N log K) time, O(K) memory, no per-candidate allocation. */
export function topK(scores: Float32Array, k: number): Int32Array {
  const size = Math.min(k, scores.length);
  const heap = new Int32Array(size);
  const hScore = new Float32Array(size);
  let n = 0;

  for (let i = 0; i < scores.length; i++) {
    const s = scores[i];
    if (n < size) {
      let j = n++;
      heap[j] = i;
      hScore[j] = s;
      while (j > 0) {
        const p = (j - 1) >> 1;
        if (hScore[p] <= hScore[j]) break;
        const ti = heap[p];
        heap[p] = heap[j];
        heap[j] = ti;
        const ts = hScore[p];
        hScore[p] = hScore[j];
        hScore[j] = ts;
        j = p;
      }
    } else if (s > hScore[0]) {
      heap[0] = i;
      hScore[0] = s;
      let j = 0;
      for (;;) {
        const l = 2 * j + 1;
        const r = l + 1;
        let min = j;
        if (l < size && hScore[l] < hScore[min]) min = l;
        if (r < size && hScore[r] < hScore[min]) min = r;
        if (min === j) break;
        const ti = heap[min];
        heap[min] = heap[j];
        heap[j] = ti;
        const ts = hScore[min];
        hScore[min] = hScore[j];
        hScore[j] = ts;
        j = min;
      }
    }
  }

  const out = new Int32Array(n);
  for (let i = n - 1; i >= 0; i--) {
    out[i] = heap[0];
    heap[0] = heap[--n];
    hScore[0] = hScore[n];
    let j = 0;
    for (;;) {
      const l = 2 * j + 1;
      const r = l + 1;
      let min = j;
      if (l < n && hScore[l] < hScore[min]) min = l;
      if (r < n && hScore[r] < hScore[min]) min = r;
      if (min === j) break;
      const ti = heap[min];
      heap[min] = heap[j];
      heap[j] = ti;
      const ts = hScore[min];
      hScore[min] = hScore[j];
      hScore[j] = ts;
      j = min;
    }
  }
  return out;
}

/**
 * Variable-ratio exploration pacing: slot 0 is always exploitation, later slots explore
 * more, and the position is drawn deterministically per (user, hour, slot) so the ratio
 * holds in aggregate while remaining unpredictable to the user.
 */
export function isExplorationSlot(
  userId: Id,
  seed: number,
  slot: number,
  rate: number,
  sessionMin: number,
): boolean {
  if (slot === 0) return false;
  const p = Math.min(
    0.45,
    clamp01(rate) + EXPLORE_RAMP * (slot / PAGE_SIZE) + FATIGUE_RAMP * Math.min(1, sessionMin / FATIGUE_MINUTES),
  );
  return unitHash(userId, seed, slot) < p;
}

interface MixResult {
  order: number[]; // row indices, slots in order
  explorationCount: number;
  /** Was this slot an exploration slot? Drives `whyShown.isExploration`. */
  exploreFlags: boolean[];
}

function topicJaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.includes(t)) inter++;
  const union = a.length + b.length - inter;
  return union === 0 ? 0 : inter / union;
}

function mix(
  m: Matrix,
  pool: Int32Array,
  ctx: Ctx,
  pageSize: number,
  seed: number,
  sessionMin: number,
): MixResult {
  const ds = clamp01(ctx.settings.diversityStrength);
  const authorGap2 = lerp(1, AUTHOR_PEN.gap2, ds);
  const authorGap4 = lerp(1, AUTHOR_PEN.gap4, ds);
  const authorGap9 = lerp(1, AUTHOR_PEN.gap9, ds);
  const runCrush = lerp(1, TOPIC_RUN_PEN, ds);
  const mmr = MMR_LAMBDA * ds;

  const used = new Uint8Array(m.rows);
  const authorLast = new Map<Id, number>();
  const topicSlots = new Map<string, number[]>();
  const lastChosen: number[] = [];
  const recentTop: (string | null)[] = [];
  const order: number[] = [];
  const exploreFlags: boolean[] = [];

  const rate = clamp01(ctx.settings.explorationRate);
  let exploreBudget = Math.ceil(pageSize * rate);
  let explorationCount = 0;

  const isExplorable = (i: number): boolean => {
    if (m.f[i * STRIDE + F.SEEN_COUNT] > 0) return false;
    if (ctx.following.has(m.authorId[i])) return false;
    const lane = m.lane[i];
    if (lane === LANE_CODE.exploration) return true;
    if (lane === LANE_CODE.topic) return true;
    return lane === LANE_CODE.velocity && m.breakout[i] === 1;
  };

  const multiplier = (i: number, slot: number): number => {
    let mult = 1;
    const authorId = m.authorId[i];

    const last = authorLast.get(authorId);
    if (last !== undefined) {
      const gap = slot - last;
      mult *= gap <= 2 ? authorGap2 : gap <= 4 ? authorGap4 : gap <= 9 ? authorGap9 : 1;
    }

    const topics = m.topics[i];
    let topicPen = 0;
    for (const t of topics) {
      const slots = topicSlots.get(t);
      if (!slots) continue;
      let recent = 0;
      for (let k = slots.length - 1; k >= 0; k--) {
        if (slot - slots[k] <= TOPIC_WINDOW) recent++;
        else break;
      }
      if (recent >= TOPIC_MAX_RECENT) {
        // Escalating: the third post on a topic in the window is worse than the second.
        topicPen = Math.max(topicPen, Math.pow(TOPIC_PEN, recent - TOPIC_MAX_RECENT + 1));
      }
    }
    if (topicPen !== 0) mult *= Math.max(TOPIC_PEN_FLOOR, lerp(1, topicPen, ds));

    // No three consecutive posts on the same dominant topic.
    const top = m.topTopic[i];
    if (top !== null && recentTop.length >= 2 && recentTop[0] === top && recentTop[1] === top) {
      mult *= runCrush;
    }

    // MMR redundancy against the last 5 chosen.
    let maxSim = 0;
    for (const prev of lastChosen) {
      const sim =
        m.authorId[prev] === authorId ? 1 : 0.55 * topicJaccard(topics, m.topics[prev]);
      if (sim > maxSim) maxSim = sim;
    }
    if (maxSim > 0) mult *= 1 - mmr * maxSim;

    // Soft seen suppression for interacted-but-repeated posts.
    if (m.f[i * STRIDE + F.SEEN_COUNT] > 0) mult *= SEEN_PENALTY;

    return mult;
  };

  for (let slot = 0; slot < pageSize; slot++) {
    const forceTail =
      slot === pageSize - 1 && explorationCount === 0 && exploreBudget > 0 && rate > 0 && slot > 0;
    const wantExplore =
      exploreBudget > 0 && (isExplorationSlot(ctx.userId, seed, slot, rate, sessionMin) || forceTail);

    let best = -1;
    let bestScore = -Infinity;
    let bestMult = 1;

    for (let pass = 0; pass < 2 && best < 0; pass++) {
      for (let k = 0; k < pool.length; k++) {
        const i = pool[k];
        if (used[i]) continue;
        if (pass === 0 && wantExplore && !isExplorable(i)) continue;

        const mult = multiplier(i, slot);
        const s = m.scores[i] * mult * (wantExplore && m.breakout[i] === 1 ? 1.8 : 1);
        if (s > bestScore) {
          bestScore = s;
          best = i;
          bestMult = mult;
        }
      }
    }
    if (best < 0) break;

    used[best] = 1;
    order.push(best);
    m.f[best * STRIDE + F.DIV] = bestMult;

    const lane = m.lane[best];
    const usedExploreSlot =
      wantExplore &&
      (lane === LANE_CODE.exploration || lane === LANE_CODE.velocity || lane === LANE_CODE.topic);
    exploreFlags.push(usedExploreSlot);
    if (usedExploreSlot) {
      exploreBudget--;
      explorationCount++;
    }

    authorLast.set(m.authorId[best], slot);
    for (const t of m.topics[best]) {
      const arr = topicSlots.get(t) ?? [];
      arr.push(slot);
      topicSlots.set(t, arr);
    }
    lastChosen.unshift(best);
    if (lastChosen.length > MMR_WINDOW) lastChosen.pop();
    recentTop.unshift(m.topTopic[best]);
    if (recentTop.length > 2) recentTop.pop();
  }

  return { order, explorationCount, exploreFlags };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 5 — log-space explainability
// ─────────────────────────────────────────────────────────────────────────────

interface WhyInput {
  lane: CandidateLane;
  isExploration: boolean;
  topTopic: string | null;
  socialHandles: string[];
  authorHandle: string | null;
}

function buildWhy(m: Matrix, i: number, ctx: Ctx, info: WhyInput): WhyShown {
  const o = i * STRIDE;
  const f = m.f;
  const cAff = f[o + F.CAFF];
  const soc = f[o + F.SOC];
  const qual = f[o + F.QUAL];
  const vel = f[o + F.VEL];
  const uNorm = f[o + F.EXPL];
  const neg = f[o + F.NEG];
  const src = f[o + F.SRC];
  const authAff = f[o + F.AUTHOR_AFF];
  const topicSim = f[o + F.TOPIC_SIM];
  const novel = f[o + F.NOVEL];
  const ageH = f[o + F.AGE_H];
  const e = f[o + F.E];
  const div = f[o + F.DIV] || 1;

  const fmtPref = clamp(f[o + F.FMT_PREF], -1, 1);
  const fAff = 1 + AFF_BETA * Math.tanh(cAff) + 0.05 * fmtPref;
  const fSoc = 1 + SOC_BETA * Math.min(SOC_CAP, soc);
  const fVel = 1 + VEL_BETA * vel;
  const fQual = clamp(QUAL_BASE + QUAL_SPAN * qual, 0.72, 1.28);
  const fFresh = f[o + F.FRESH] || FRESH_FLOOR;
  const fExpl = 1 + EXPL_BETA * uNorm * (clamp01(ctx.settings.explorationRate) / 0.18);
  const fNeg = Math.max(NEG_FLOOR, 1 - NEG_BETA * neg);

  // Split the affinity gain between its two drivers proportionally to their signed pull.
  const pullAuthor = Math.abs(0.85 - 0.55 * clamp01(ctx.settings.discoveryMix)) * Math.abs(Math.tanh(authAff));
  const pullTopic = (1 - (0.85 - 0.55 * clamp01(ctx.settings.discoveryMix))) * Math.abs(topicSim);
  const pullTotal = pullAuthor + pullTopic;
  const authorShare = pullTotal > 1e-9 ? pullAuthor / pullTotal : 0.5;
  const lnAff = Math.log(Math.max(1e-6, fAff));

  const ledger: { key: ReasonKey; log: number; detail: string }[] = [
    { key: 'engagement', log: Math.log(Math.max(1e-6, e / ENGAGEMENT_REF)), detail: `E ${e.toFixed(3)}` },
    { key: 'author_affinity', log: lnAff * authorShare, detail: `author ${authAff.toFixed(2)}` },
    { key: 'topic_affinity', log: lnAff * (1 - authorShare), detail: `topic ${topicSim.toFixed(2)}` },
    { key: 'social_proof', log: Math.log(fSoc), detail: `${Math.round(soc * 10) / 10}` },
    { key: 'velocity', log: Math.log(fVel), detail: `v ${vel.toFixed(2)}` },
    { key: 'quality', log: Math.log(fQual), detail: `q ${qual.toFixed(2)}` },
    { key: 'freshness', log: Math.log(fFresh), detail: `${Math.max(0.1, ageH).toFixed(1)}h old` },
    { key: 'exploration', log: Math.log(fExpl) + Math.log(novel), detail: `ucb ${uNorm.toFixed(2)}` },
    {
      key: 'diversity_penalty',
      log: Math.log(div) + Math.log(fNeg) + Math.log(src),
      detail: `variety ${div.toFixed(2)}`,
    },
  ];

  // Keep every factor that actually moved the score, then normalise *within* the
  // displayed set so the positive shares read as clean percentages that sum to 100.
  let shown = ledger.filter((entry) => Math.abs(entry.log) > 0.001);
  if (shown.length < 4) {
    shown = [...ledger].sort((a, b) => Math.abs(b.log) - Math.abs(a.log)).slice(0, 4);
  }
  // One entry per factor (nine of them), so the ledger stays exactly reconstructable.
  shown = shown.sort((a, b) => Math.abs(b.log) - Math.abs(a.log)).slice(0, 9);

  let totalPos = 0;
  let totalNeg = 0;
  for (const entry of shown) {
    if (entry.log > 0) totalPos += entry.log;
    else totalNeg += entry.log;
  }

  const reasons: Reason[] = shown.map((entry) => ({
    key: entry.key,
    label: LABEL[entry.key],
    contribution: round(entry.log, 4),
    pct:
      entry.log > 0
        ? Math.round((entry.log / (totalPos || 1)) * 100)
        : -Math.round((entry.log / (totalNeg || -1)) * 100),
    detail: entry.detail,
  }));

  // The effective score: the pre-diversity score discounted by the mixer, which is the
  // number that actually decided this slot.
  const score = round(m.scores[i] * div, 6);
  return {
    score,
    lane: info.lane,
    isExploration: info.isExploration,
    headline: headlineFor(info, m, i, soc, vel, qual, ageH),
    reasons,
    ...(info.topTopic ? { topTopic: info.topTopic } : {}),
  };
}

function headlineFor(
  info: WhyInput,
  m: Matrix,
  i: number,
  soc: number,
  vel: number,
  qual: number,
  ageH: number,
): string {
  const o = i * STRIDE;
  const topicSim = m.f[o + F.TOPIC_SIM];
  const authAff = m.f[o + F.AUTHOR_AFF];
  const topicLabel = info.topTopic ? (TOPIC_MAP.get(info.topTopic)?.label ?? info.topTopic) : null;

  const parts: string[] = [];
  if (info.isExploration) {
    parts.push('Something new for you');
  } else if (soc > 0.25 && info.socialHandles.length > 0) {
    parts.push(
      info.socialHandles.length === 1
        ? `${info.socialHandles[0]} and people you follow engaged`
        : `${info.socialHandles[0]} + ${info.socialHandles.length - 1} more you follow engaged`,
    );
  } else if (topicLabel && topicSim > 0.12) {
    parts.push(`Strong match for ${topicLabel}`);
  } else if (authAff > 0.18 && info.authorHandle) {
    parts.push(`You often read @${info.authorHandle}`);
  } else if (info.lane === 'recency') {
    parts.push('Just posted by someone you follow');
  } else {
    parts.push('Balanced pick');
  }

  if (m.breakout[i] === 1) parts.push('rising fast');
  else if (ageH < 0.5) parts.push('posted just now');
  else if (qual > 0.62) parts.push('in-depth');
  else if (vel > 0.28) parts.push('gaining traction');

  return parts.slice(0, 2).join(' + ');
}

// ─────────────────────────────────────────────────────────────────────────────
// Cursors
// ─────────────────────────────────────────────────────────────────────────────

interface FeedCursor {
  v: 1;
  t: EpochMs;
  o: number;
  ids: Id[];
  q: string | null;
}

interface ChronoCursor {
  v: 1;
  c: EpochMs;
  i: Id;
}

export function encodeCursor(payload: FeedCursor | ChronoCursor): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeCursor<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null; // a malformed cursor degrades to the first page, never a 500
  }
}

const MAX_CURSOR_IDS = 600;

// ─────────────────────────────────────────────────────────────────────────────
// Social proof enrichment for the delivered page
// ─────────────────────────────────────────────────────────────────────────────

interface SocialProofInfo {
  type: 'liked' | 'reposted' | 'replied';
  handles: string[];
  displayNames: string[];
  count: number;
}

function socialProofFor(
  db: DatabaseSync,
  userId: Id,
  viewerId: Id,
  ids: Id[],
  now: EpochMs,
): Map<Id, SocialProofInfo> {
  const out = new Map<Id, SocialProofInfo>();
  if (ids.length === 0) return out;

  let rows: { post_id: number; actor_id: number; kind: string; at: number }[] = [];
  try {
    rows = all<{ post_id: number; actor_id: number; kind: string; at: number }>(
      db,
      friendEventSql(
        `SELECT fe.post_id AS post_id, fe.actor_id AS actor_id, fe.kind AS kind, fe.at AS at
           FROM friend_events fe
          WHERE fe.post_id IN (${placeholders(ids.length)})`,
      ),
      userId,
      now - HORIZON.two_hop,
      userId,
      now - HORIZON.two_hop,
      userId,
      now - HORIZON.two_hop,
      userId,
      now - HORIZON.two_hop,
      ...ids,
    );
  } catch {
    return out;
  }
  if (rows.length === 0) return out;

  const actorIds = [...new Set(rows.map((r) => Number(r.actor_id)))];
  let actors = new Map<Id, User>();
  try {
    actors = hydrateUsers(db, actorIds, viewerId);
  } catch {
    actors = new Map();
  }
  const byId = actors;

  const grouped = new Map<Id, { kinds: Map<string, number>; actors: Set<Id> }>();
  for (const r of rows) {
    const pid = Number(r.post_id);
    let entry = grouped.get(pid);
    if (!entry) {
      entry = { kinds: new Map(), actors: new Set() };
      grouped.set(pid, entry);
    }
    entry.kinds.set(r.kind, (entry.kinds.get(r.kind) ?? 0) + 1);
    entry.actors.add(Number(r.actor_id));
  }

  for (const [pid, entry] of grouped) {
    let bestKind = 'like';
    let bestCount = -1;
    for (const [kind, n] of entry.kinds) {
      if (n > bestCount) {
        bestKind = kind;
        bestCount = n;
      }
    }
    const handles: string[] = [];
    const displayNames: string[] = [];
    for (const id of entry.actors) {
      const u = byId.get(id);
      if (!u) continue;
      handles.push(u.handle);
      displayNames.push(u.displayName);
    }
    out.set(pid, {
      type: bestKind === 'repost' ? 'reposted' : bestKind === 'reply' ? 'replied' : 'liked',
      handles,
      displayNames,
      count: entry.actors.size,
    });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public feed APIs
// ─────────────────────────────────────────────────────────────────────────────

function sourceCandidates(ctx: Ctx, topic: string | null = null): Candidate[] {
  const { db, userId, now } = ctx;
  // Home feed (topic === null): strictly in-network (people the user follows + own posts + follows' reposts).
  if (topic === null) {
    const plan = quotaPlan(0);
    const lanes: [CandidateLane, Candidate[]][] = [
      ['in_network', laneInNetwork(db, userId, now, CANDIDATE_BUDGET)],
    ];
    return capCandidates(assemble(lanes), plan);
  }
  // Explore topic view: allow topic-scoped posts across the network.
  const plan = quotaPlan(0.55);
  const lanes: [CandidateLane, Candidate[]][] = [
    ['in_network', laneInNetwork(db, userId, now, plan.in_network)],
    ['topic', laneTopic(db, now, plan.topic, ctx.profile.topicWeights)],
    ['velocity', laneVelocity(db, now, plan.velocity)],
  ];
  return capCandidates(assemble(lanes), plan);
}

/**
 * Stage 1 hard filters + Stage 2/3 scoring. Muted authors and muted dominant topics are
 * dropped here because a hard mute must not be rescuable by freshness; a muted topic that
 * is merely *mentioned* is handled by the negative gate instead.
 */
function prepareRanking(
  ctx: Ctx,
  cands: Candidate[],
  topic: string | null,
): { m: Matrix; pool: Int32Array; ioMs: number } {
  const ioStart = performance.now();
  const meta = loadPostRows(
    ctx.db,
    cands.map((c) => c.id),
  );
  const kept: Candidate[] = [];
  for (const c of cands) {
    const row = meta.get(c.id);
    if (!row) continue;
    if (ctx.profile.mutedAuthors.has(Number(row.author_id))) continue;
    const topics = topicsForPost(c.id, row.topics_json);
    if (topics.length > 0 && ctx.profile.mutedTopics.has(topics[0])) continue;
    if (topic !== null && !topics.includes(topic)) continue;
    kept.push(c);
  }

  const ioMs = performance.now() - ioStart;

  // Stage 2-4: pure arithmetic over the materialised candidate set. The 5 ms budget
  // applies here, not to the SQL that produced the rows (algorithm-spec.md §7.1).
  const m = extractAndScore(ctx, kept, meta);
  const k = Math.min(m.rows, PAGE_SIZE * RERANK_DEPTH);
  const pool = m.rows > 0 ? topK(m.scores, k) : new Int32Array(0);
  return { m, pool, ioMs };
}

interface Timings {
  candidateMs: number;
  rankingMs: number;
}

function hydrateRanked(
  db: DatabaseSync,
  ctx: Ctx,
  m: Matrix,
  mixed: MixResult,
  limit: number,
  startedAt: number,
  timings: Timings,
  candidateCount: number,
): { items: Post[]; timing: FeedTiming } {
  const chosen = mixed.order.slice(0, limit);
  const ids = chosen.map((i) => m.postId[i]);
  if (ids.length === 0) {
    return {
      items: [],
      timing: {
        totalMs: round(performance.now() - startedAt, 2),
        candidateMs: round(timings.candidateMs, 2),
        rankingMs: round(timings.rankingMs, 2),
        hydrateMs: 0,
        candidateCount,
      },
    };
  }

  const hydrateStart = performance.now();
  const proofs = socialProofFor(db, ctx.userId, ctx.userId, ids, ctx.now);

  const extras = new Map<
    number,
    { score?: number; whyShown?: WhyShown; repostedById?: number | null; socialProof?: Post['socialProof'] }
  >();
  for (const i of chosen) {
    const id = m.postId[i];
    const proof = proofs.get(id) ?? null;
    extras.set(id, {
      score: m.scores[i] * m.f[i * STRIDE + F.DIV],
      repostedById: m.repostedById[i] > 0 ? m.repostedById[i] : null,
      socialProof: proof
        ? {
            type: proof.type,
            handles: proof.handles,
            displayNames: proof.displayNames,
            count: proof.count,
          }
        : null,
    });
  }

  let hydrated: Post[] = [];
  try {
    hydrated = hydratePosts(db, ids, ctx.userId, extras) as Post[];
  } catch {
    hydrated = [];
  }
  const byId = new Map(hydrated.map((p) => [p.id, p]));

  const items: Post[] = [];
  for (let slot = 0; slot < chosen.length; slot++) {
    const i = chosen[slot];
    const post = byId.get(m.postId[i]);
    if (!post) continue;

    const proof = proofs.get(m.postId[i]);
    const why = buildWhy(m, i, ctx, {
      lane: LANE_BY_CODE[m.lane[i]],
      isExploration: mixed.exploreFlags[slot] === true,
      topTopic: m.topTopic[i],
      socialHandles: proof?.handles.slice(0, 2) ?? [],
      authorHandle: post.author?.handle ?? null,
    });

    post.score = why.score;
    post.whyShown = why;
    if (proof) {
      post.socialProof = {
        type: proof.type,
        handles: proof.handles,
        displayNames: proof.displayNames,
        count: proof.count,
      };
    }
    items.push(post);
  }

  return {
    items,
    timing: {
      totalMs: round(performance.now() - startedAt, 2),
      candidateMs: round(timings.candidateMs, 2),
      rankingMs: round(timings.rankingMs, 2),
      hydrateMs: round(performance.now() - hydrateStart, 2),
      candidateCount,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Argument normalisation
//
// The engine's canonical form takes the connection explicitly so it is testable against an
// in-memory database. Callers that already hold the process-wide handle may omit it and
// the default connection is used instead.
// ─────────────────────────────────────────────────────────────────────────────

function callArgs(
  a: DatabaseSync | Id,
  rest: unknown[],
): { db: DatabaseSync; userId: Id; rest: unknown[] } {
  if (typeof a === 'number') return { db: getDb(), userId: a, rest };
  return { db: a, userId: Number(rest[0]), rest: rest.slice(1) };
}

export interface ForYouOpts {
  limit?: number;
  cursor?: string | null;
  topic?: string | null;
}

export interface FollowingOpts {
  limit?: number;
  cursor?: string | null;
  topic?: string | null;
}

export function getForYouFeed(db: DatabaseSync, userId: Id, opts: ForYouOpts): FeedResponse;
export function getForYouFeed(userId: Id, opts?: ForYouOpts): FeedResponse;
export function getForYouFeed(
  a: DatabaseSync | Id,
  b?: Id | ForYouOpts,
  c?: ForYouOpts,
): FeedResponse {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const opts = (rest[0] ?? {}) as ForYouOpts;

  const startedAt = performance.now();
  const limit = clamp(Math.floor(opts.limit ?? PAGE_SIZE), 1, MAX_LIMIT);
  const cursor = decodeCursor<FeedCursor>(opts.cursor);
  const now = cursor && Number.isFinite(cursor.t) ? Number(cursor.t) : Date.now();
  const topic = opts.topic ?? cursor?.q ?? null;
  const exclude = new Set<Id>(
    Array.isArray(cursor?.ids) ? cursor.ids.map(Number).filter((n) => Number.isFinite(n)) : [],
  );

  const ctx = buildCtx(db, userId, now);

  const candidateStart = performance.now();
  const sourced = sourceCandidates(ctx, topic).filter((cand) => !exclude.has(cand.id));
  const candidateMs = performance.now() - candidateStart;

  const rankingStart = performance.now();
  const { m, pool, ioMs } = prepareRanking(ctx, sourced, topic);
  const pageIndex = cursor ? Math.floor((Number(cursor.o) || 0) / PAGE_SIZE) : 0;
  const sessionMin = pageIndex * 1.6;
  const mixed = mix(m, pool, ctx, limit, Math.floor(now / HOUR), sessionMin);
  // Attribute the candidate-row fetch to sourcing, leave pure compute in rankingMs.
  const rankingMs = Math.max(0, performance.now() - rankingStart - ioMs);
  const candidateTotalMs = candidateMs + ioMs;

  const { items, timing } = hydrateRanked(
    db,
    ctx,
    m,
    mixed,
    limit,
    startedAt,
    { candidateMs: candidateTotalMs, rankingMs },
    sourced.length,
  );

  // Opaque cursor: pinned ranking timestamp + delivered ids, so infinite scroll never
  // duplicates an item even though scores shift between requests.
  const delivered = [...(cursor?.ids ?? []), ...items.map((p) => p.id)].slice(-MAX_CURSOR_IDS);
  const nextCursor =
    items.length >= limit
      ? encodeCursor({ v: 1, t: now, o: (Number(cursor?.o) || 0) + items.length, ids: delivered, q: topic })
      : null;

  return {
    items,
    nextCursor,
    timing,
    tab: 'for_you',
    algorithm: {
      version: ALGO_VERSION,
      explorationRate: round(ctx.settings.explorationRate, 3),
      explorationSlots: mixed.explorationCount,
    },
  };
}

/**
 * Following tab: strictly reverse-chronological. Running the for_you scorer here would make
 * the tab stop being trustworthy, so it deliberately is not called.
 */
export function getFollowingFeed(db: DatabaseSync, userId: Id, opts: FollowingOpts): FeedResponse;
export function getFollowingFeed(userId: Id, opts?: FollowingOpts): FeedResponse;
export function getFollowingFeed(
  a: DatabaseSync | Id,
  b?: Id | FollowingOpts,
  c?: FollowingOpts,
): FeedResponse {
  const { db, userId, rest } = callArgs(a, [b, c]);
  const opts = (rest[0] ?? {}) as FollowingOpts;

  const startedAt = performance.now();
  const limit = clamp(Math.floor(opts.limit ?? PAGE_SIZE), 1, MAX_LIMIT);
  const cursor = decodeCursor<ChronoCursor>(opts.cursor);
  const profile = getOrCreateProfile(db, userId);
  const topic = opts.topic ?? null;

  const candidateStart = performance.now();
  const anchorAt =
    cursor && Number.isFinite(Number(cursor.c)) ? Number(cursor.c) : Number.MAX_SAFE_INTEGER;
  const anchorId =
    cursor && Number.isFinite(Number(cursor.i)) ? Number(cursor.i) : Number.MAX_SAFE_INTEGER;

  const rows = all<{ id: number; author_id: number; topics_json: string }>(
    db,
    `SELECT p.id AS id, p.author_id AS author_id, p.topics_json AS topics_json
       FROM posts p
      WHERE p.is_deleted = 0 AND p.reply_to_id IS NULL
        AND p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
        AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ?`,
    userId,
    anchorAt,
    anchorAt,
    anchorId,
    limit + 24,
  );
  const candidateMs = performance.now() - candidateStart;

  const ids: Id[] = [];
  for (const r of rows) {
    if (profile.mutedAuthors.has(Number(r.author_id))) continue;
    const topics = parseTopics(r.topics_json);
    if (topics.length > 0 && profile.mutedTopics.has(topics[0])) continue;
    if (topic !== null && !topics.includes(topic)) continue;
    ids.push(Number(r.id));
    if (ids.length >= limit) break;
  }

  const hydrateStart = performance.now();
  let hydrated: Post[] = [];
  try {
    hydrated = hydratePosts(db, ids, userId) as Post[];
  } catch {
    hydrated = [];
  }
  const byId = new Map(hydrated.map((p) => [p.id, p]));
  const items = ids.map((id) => byId.get(id)).filter((p): p is Post => p !== undefined);
  const hydrateMs = performance.now() - hydrateStart;

  let nextCursor: string | null = null;
  if (items.length >= limit && items.length > 0) {
    const last = items[items.length - 1];
    nextCursor = encodeCursor({ v: 1, c: last.createdAt, i: last.id });
  }

  return {
    items,
    nextCursor,
    timing: {
      totalMs: round(performance.now() - startedAt, 2),
      candidateMs: round(candidateMs, 2),
      rankingMs: 0,
      hydrateMs: round(hydrateMs, 2),
      candidateCount: ids.length,
    },
    tab: 'following',
    algorithm: {
      version: ALGO_VERSION,
      explorationRate: round(profile.settings.explorationRate, 3),
      explorationSlots: 0,
    },
  };
}

/** Array of posts that also carries the envelope fields the thread route expects. */
export interface RankedReplies extends Array<Post> {
  items: Post[];
  timing: FeedTiming;
}

/**
 * Thread replies: author participation + Wilson-proven quality + recency. The original
 * poster's own replies lead (they are replying to the reader), then well-evidenced replies
 * from other participants, then fresh ones.
 */
export function rankReplies(db: DatabaseSync, postId: Id, viewerId: Id): RankedReplies;
export function rankReplies(
  viewerId: Id,
  postId: Id,
  opts?: { limit?: number },
): RankedReplies;
export function rankReplies(
  a: DatabaseSync | Id,
  b: Id,
  c?: Id | { limit?: number },
): RankedReplies {
  const hasDb = typeof a !== 'number';
  const db = hasDb ? (a as DatabaseSync) : getDb();
  const postId = Number(b);
  const viewerId = hasDb ? Number(c) : Number(a);
  const limit = !hasDb && typeof c === 'object' && c !== null ? clamp(Math.floor(c.limit ?? 50), 1, 200) : 200;

  const startedAt = performance.now();
  const empty = [] as unknown as RankedReplies;
  Object.assign(empty, {
    items: [],
    timing: { totalMs: 0, candidateMs: 0, rankingMs: 0, hydrateMs: 0, candidateCount: 0 },
  });

  const root = all<{ author_id: number }>(db, 'SELECT author_id FROM posts WHERE id = ?', postId)[0];
  if (!root) return empty;
  const rootAuthor = Number(root.author_id);

  const candidateStart = performance.now();
  const rows = all<{
    id: number;
    author_id: number;
    created_at: number;
    likes_count: number;
    reposts_count: number;
    replies_count: number;
    views_count: number;
  }>(
    db,
    `SELECT id, author_id, created_at, likes_count, reposts_count, replies_count, views_count
       FROM posts
      WHERE reply_to_id = ? AND is_deleted = 0`,
    postId,
  );
  const candidateMs = performance.now() - candidateStart;
  if (rows.length === 0) return empty;

  const now = Date.now();
  const scored = rows.map((r) => {
    const positives = Number(r.likes_count) + Number(r.reposts_count) + Number(r.replies_count);
    const views = Math.max(1, Number(r.views_count));
    const wilson = wilsonLowerBound(positives, Math.max(views, positives));
    const wilsonNorm = clamp01(wilson / 0.25);
    const ageH = Math.max(0, now - Number(r.created_at)) / HOUR;
    const fresh = Math.max(Math.pow(2, -ageH / 12), 0.05);
    const authorId = Number(r.author_id);
    const participation = authorId === rootAuthor ? 1 : authorId === viewerId ? 0.6 : 0.2;
    return { id: Number(r.id), score: 0.4 * participation + 0.35 * wilsonNorm + 0.25 * fresh };
  });

  const rankingStart = performance.now();
  scored.sort((x, y) => y.score - x.score);
  const ids = scored.slice(0, limit).map((s) => s.id);
  const extras = new Map<number, { score?: number }>();
  for (const s of scored) extras.set(s.id, { score: round(s.score, 6) });
  const rankingMs = performance.now() - rankingStart;

  const hydrateStart = performance.now();
  let posts: Post[] = [];
  try {
    posts = hydratePosts(db, ids, viewerId, extras) as Post[];
  } catch {
    posts = [];
  }
  const byId = new Map(posts.map((p) => [p.id, p]));
  const out: Post[] = [];
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) continue;
    p.score = extras.get(id)?.score;
    out.push(p);
  }
  const hydrateMs = performance.now() - hydrateStart;

  const result = out as unknown as RankedReplies;
  Object.assign(result, {
    items: out,
    timing: {
      totalMs: round(performance.now() - startedAt, 2),
      candidateMs: round(candidateMs, 2),
      rankingMs: round(rankingMs, 2),
      hydrateMs: round(hydrateMs, 2),
      candidateCount: rows.length,
    },
  });
  return result;
}

/** Live velocity across the ten topics + breakout posts + category counts. */
export function getExploreData(db: DatabaseSync, viewerId: Id): ExploreResponse;
export function getExploreData(viewerId: Id): ExploreResponse;
export function getExploreData(a: DatabaseSync | Id, b?: Id): ExploreResponse {
  const { db, userId: viewerId } = callArgs(a, [b]);

  const now = Date.now();
  const windowStart = now - 48 * HOUR;
  const profile = getOrCreateProfile(db, viewerId);

  let trendRows: { topic: string; n: number; eng: number; oldest: number; sample_id: number }[] = [];
  try {
    trendRows = all<{ topic: string; n: number; eng: number; oldest: number; sample_id: number }>(
      db,
      `SELECT j.value AS topic,
              COUNT(*) AS n,
              SUM(p.likes_count + 2 * p.reposts_count + 3 * p.replies_count) AS eng,
              MIN(p.created_at) AS oldest,
              MAX(p.id) AS sample_id
         FROM posts p
         CROSS JOIN json_each(p.topics_json) j
        WHERE p.created_at > ? AND p.is_deleted = 0 AND p.reply_to_id IS NULL
        GROUP BY j.value`,
      windowStart,
    );
  } catch {
    trendRows = [];
  }

  const byTopic = new Map<string, { n: number; eng: number; oldest: number; sampleId: Id }>();
  for (const r of trendRows) {
    byTopic.set(String(r.topic), {
      n: Number(r.n),
      eng: Number(r.eng),
      oldest: Number(r.oldest),
      sampleId: Number(r.sample_id),
    });
  }

  const trends: TrendItem[] = TOPIC_LIST.map((meta) => {
    const stat = byTopic.get(meta.slug);
    const n = stat?.n ?? 0;
    const hours = stat ? Math.max(0.5, (now - stat.oldest) / HOUR) : 1;
    const velocity = stat ? Number((stat.eng / hours).toFixed(2)) : 0;
    const pulse = velocity >= 12 ? 'heating up' : velocity >= 4 ? 'steady' : 'cooling';
    return {
      topic: meta.slug,
      label: meta.label,
      hashtag: `#${meta.slug}`,
      postsCount: n,
      velocity,
      headline:
        n === 0
          ? `Quiet in ${meta.label} right now`
          : `${n} ${n === 1 ? 'post' : 'posts'} in ${meta.label} · ${pulse}`,
      samplePostId: stat?.sampleId ?? null,
    };
  }).sort((x, y) => y.velocity - x.velocity || y.postsCount - x.postsCount);

  let breakoutRows: { id: number; velocity: number }[] = [];
  try {
    breakoutRows = all<{ id: number; velocity: number }>(
      db,
      `SELECT p.id AS id,
              (p.likes_count + 2 * p.reposts_count + 3 * p.replies_count)
                / MAX(0.5, (? - p.created_at) / 3600000.0) AS velocity
         FROM posts p
         JOIN users u ON u.id = p.author_id
        WHERE p.created_at > ? AND p.is_deleted = 0 AND p.reply_to_id IS NULL
          AND p.views_count >= 25 AND u.followers_count < 5000
        ORDER BY velocity DESC
        LIMIT 5`,
      now,
      now - 24 * HOUR,
    );
  } catch {
    breakoutRows = [];
  }

  const breakoutIds = breakoutRows.map((r) => Number(r.id));
  const breakoutExtras = new Map<number, { score?: number }>();
  const maxVelocity = Math.max(1, ...breakoutRows.map((r) => Number(r.velocity)));
  for (const r of breakoutRows) {
    breakoutExtras.set(Number(r.id), { score: round(clamp01(Number(r.velocity) / maxVelocity), 6) });
  }

  let breakout: Post[] = [];
  if (breakoutIds.length > 0) {
    let hydrated: Post[] = [];
    try {
      hydrated = hydratePosts(db, breakoutIds, viewerId, breakoutExtras) as Post[];
    } catch {
      hydrated = [];
    }
    const byId = new Map(hydrated.map((p) => [p.id, p]));
    for (const id of breakoutIds) {
      const p = byId.get(id);
      if (!p) continue;
      p.score = breakoutExtras.get(id)?.score;
      breakout.push(p);
    }
  }

  const categories = TOPIC_LIST.map((meta) => ({
    slug: meta.slug,
    label: meta.label,
    description: meta.description,
    count: byTopic.get(meta.slug)?.n ?? 0,
  })).sort((x, y) => y.count - x.count);

  const visible = trends.filter((t) => !profile.mutedTopics.has(t.topic));
  return { trends: visible, breakout, categories };
}

/** 2-hop mutuals + persona-topic affinity, excluding follows and mutes. */
export function getWhoToFollow(db: DatabaseSync, viewerId: Id, limit?: number): User[];
export function getWhoToFollow(viewerId: Id, limit?: number): User[];
export function getWhoToFollow(a: DatabaseSync | Id, b?: Id | number, c?: number): User[] {
  const { db, userId: viewerId, rest } = callArgs(a, [b, c]);
  const profile = getOrCreateProfile(db, viewerId);
  const following = loadFollowing(db, viewerId);
  const cap = clamp(Math.floor(Number(rest[0] ?? 5)), 1, 20);

  const mutuals = new Map<Id, number>();
  const mutualHandles = new Map<Id, string[]>();
  try {
    const rows = all<{ uid: number; mutuals: number }>(
      db,
      `SELECT f2.following_id AS uid, COUNT(*) AS mutuals
         FROM follows f1
         JOIN follows f2 ON f2.follower_id = f1.following_id
        WHERE f1.follower_id = ? AND f2.following_id <> ?
        GROUP BY f2.following_id`,
      viewerId,
      viewerId,
    );
    for (const r of rows) mutuals.set(Number(r.uid), Number(r.mutuals));

    const handleRows = all<{ uid: number; handle: string }>(
      db,
      `SELECT f2.following_id AS uid, u.handle AS handle
         FROM follows f1
         JOIN follows f2 ON f2.follower_id = f1.following_id
         JOIN users u ON u.id = f1.following_id
        WHERE f1.follower_id = ? AND f2.following_id <> ?`,
      viewerId,
      viewerId,
    );
    for (const r of handleRows) {
      const list = mutualHandles.get(Number(r.uid)) ?? [];
      if (!list.includes(r.handle)) list.push(r.handle);
      mutualHandles.set(Number(r.uid), list);
    }
  } catch {
    /* empty graph */
  }

  const topicHits = new Map<Id, number>();
  const myTopics = profile.topTopics
    .filter((t) => t.weight > 0.1)
    .slice(0, 6)
    .map((t) => t.topic);
  if (myTopics.length > 0) {
    try {
      const rows = all<{ uid: number; hits: number }>(
        db,
        `SELECT u.id AS uid, COUNT(*) AS hits
           FROM users u
           CROSS JOIN json_each(u.persona_topics_json) j
           JOIN json_each(?) mine ON mine.value = j.value
          WHERE u.id <> ?
          GROUP BY u.id`,
        JSON.stringify(myTopics),
        viewerId,
      );
      for (const r of rows) topicHits.set(Number(r.uid), Number(r.hits));
    } catch {
      /* persona topics are optional */
    }
  }

  const candidateIds = new Set<Id>([...mutuals.keys(), ...topicHits.keys()]);
  const scored: { id: Id; score: number }[] = [];
  for (const id of candidateIds) {
    if (following.has(id) || profile.mutedAuthors.has(id) || id === viewerId) continue;
    const m = mutuals.get(id) ?? 0;
    const t = topicHits.get(id) ?? 0;
    scored.push({ id, score: m + 0.6 * t + (m > 0 && t > 0 ? 0.35 : 0) });
  }
  scored.sort((x, y) => y.score - x.score);

  const ids = scored.slice(0, cap).map((s) => s.id);
  if (ids.length < cap) {
    // Fallback for real-user networks with no 2-hop graph yet: suggest other recently joined accounts.
    const picked = new Set<Id>([viewerId, ...following, ...profile.mutedAuthors, ...ids]);
    const recent = all<{ id: number }>(
      db,
      `SELECT id FROM users WHERE id <> ? ORDER BY posts_count DESC, joined_at DESC LIMIT ?`,
      viewerId,
      cap + picked.size,
    );
    for (const r of recent) {
      const id = Number(r.id);
      if (picked.has(id)) continue;
      picked.add(id);
      ids.push(id);
      if (ids.length >= cap) break;
    }
  }
  if (ids.length === 0) return [];
  let users = new Map<Id, User>();
  try {
    users = hydrateUsers(db, ids, viewerId);
  } catch {
    users = new Map();
  }
  const out: User[] = [];
  for (const id of ids) {
    const u = users.get(id);
    if (!u) continue;
    const handles = mutualHandles.get(id);
    if (handles && handles.length > 0) u.mutualFollowerHandles = handles.slice(0, 3);
    out.push(u);
  }
  return out;
}

/**
 * Full pipeline for a single post, used by the "Why this post?" sheet. Returns the hydrated
 * post with `score` and `whyShown` attached so the thread view needs no second fetch.
 */
export function scoreSinglePost(
  db: DatabaseSync,
  userId: Id,
  postId: Id,
): (Post & { score: number; whyShown: WhyShown }) | null;
export function scoreSinglePost(
  userId: Id,
  postId: Id,
): (Post & { score: number; whyShown: WhyShown }) | null;
export function scoreSinglePost(
  a: DatabaseSync | Id,
  b: Id,
  c?: Id,
): (Post & { score: number; whyShown: WhyShown }) | null {
  const hasDb = typeof a !== 'number';
  const db = hasDb ? (a as DatabaseSync) : getDb();
  const userId = hasDb ? Number(b) : Number(a);
  const postId = hasDb ? Number(c) : Number(b);

  const now = Date.now();
  const ctx = buildCtx(db, userId, now);
  ctx.friendAgg = loadFriendAgg(db, userId, now, postId);

  const row = loadPostRows(db, [postId]).get(postId);
  if (!row) return null;
  const authorId = Number(row.author_id);
  const lane: CandidateLane = ctx.following.has(authorId) ? 'in_network' : 'topic';

  const m = extractAndScore(ctx, [{ id: postId, lane, lanes: [lane], sourceScore: 1, repostedById: null }]);
  if (m.rows === 0) return null;

  const why = buildWhy(m, 0, ctx, {
    lane,
    isExploration: false,
    topTopic: m.topTopic[0],
    socialHandles: [],
    authorHandle: null,
  });
  const score = round(m.scores[0], 6);

  const extras = new Map<number, { score?: number; whyShown?: WhyShown }>();
  extras.set(postId, { score, whyShown: why });
  let posts: Post[] = [];
  try {
    posts = hydratePosts(db, [postId], userId, extras) as Post[];
  } catch {
    posts = [];
  }
  const post = posts[0];
  if (!post) return null;
  post.score = score;
  post.whyShown = why;
  return post as Post & { score: number; whyShown: WhyShown };
}
