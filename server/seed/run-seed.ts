// Seeds the world. One transaction, deterministic, idempotent.
//
// The counts on posts (likes/reposts/replies/bookmarks/views) are authored in
// posts.ts. The likes/reposts rows inserted here are a realistic *subset* of
// those counts, exactly like a real platform that does not materialise every
// engagement: enough for viewer state and 2-hop social proof, not the whole
// number. Do not recompute the counters from these rows.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { CodeCard, CommunityNote, LinkCard, MediaItem } from '../../shared/types.ts';
import { ME_HANDLE, SEED_PERSONAS, generateFollowEdges } from './personas.ts';
import {
  SEED_POLLS,
  SEED_POSTS,
  SEED_QUOTES,
  SEED_REPLIES,
  SEED_THREADS,
} from './posts.ts';

export interface SeedCounts {
  users: number;
  posts: number;
  replies: number;
  polls: number;
}

interface PostRow {
  authorId: number;
  content: string;
  createdAt: number;
  replyToId: number | null;
  rootThreadId: number | null;
  quotePostId: number | null;
  media?: MediaItem[];
  link?: LinkCard;
  code?: CodeCard;
  note?: CommunityNote;
  topics: string[];
  likes: number;
  reposts: number;
  replies: number;
  bookmarks: number;
  views: number;
  quality: number;
}

/** mulberry32 — same world on every fresh clone. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tableExists(db: DatabaseSync, name: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { name?: string } | undefined;
  return !!row?.name;
}

function scalar(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
  if (!row) return 0;
  const first = Object.values(row)[0];
  return typeof first === 'bigint' ? Number(first) : Number(first ?? 0);
}

/**
 * Inserts the full seed corpus. Returns the row counts it now owns.
 * Call `seedDatabase(db, { force: true })` to wipe and rebuild.
 */
export function seedDatabase(db: DatabaseSync, opts: { force?: boolean } = {}): SeedCounts {
  if (!tableExists(db, 'users')) {
    throw new Error('seedDatabase: no users table. Apply server/db/schema.sql first.');
  }

  const existingUsers = scalar(db, 'SELECT COUNT(*) FROM users');
  if (existingUsers > 0 && !opts.force) {
    return {
      users: existingUsers,
      posts: scalar(db, 'SELECT COUNT(*) FROM posts WHERE reply_to_id IS NULL'),
      replies: scalar(db, 'SELECT COUNT(*) FROM posts WHERE reply_to_id IS NOT NULL'),
      polls: tableExists(db, 'polls') ? scalar(db, 'SELECT COUNT(*) FROM polls') : 0,
    };
  }

  const now = Date.now();
  const minutesAgo = (m: number): number => now - Math.round(m * 60_000);
  const rnd = mulberry32(0x5eed_1234);

  db.exec('BEGIN IMMEDIATE');
  try {
    if (existingUsers > 0) {
      for (const table of [
        'poll_votes',
        'poll_options',
        'polls',
        'likes',
        'reposts',
        'bookmarks',
        'notifications',
        'post_impressions',
        'user_signals',
        'posts',
        'follows',
        'user_interest_profile',
        'users',
      ]) {
        if (tableExists(db, table)) db.exec(`DELETE FROM ${table}`);
      }
    }

    // ---------------------------------------------------------------- users
    const insertUser = db.prepare(`
      INSERT INTO users (
        handle, display_name, bio, location, website, avatar_seed, avatar_color,
        banner_color, verified_type, followers_count, following_count, posts_count,
        joined_at, is_me, persona_topics_json, persona_style, quality_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const handleToId = new Map<string, number>();
    const quality = new Map<string, number>();
    for (const p of SEED_PERSONAS) {
      const joinedAt = now - Math.round((380 + rnd() * 2400) * 86_400_000);
      const result = insertUser.run(
        p.handle,
        p.displayName,
        p.bio,
        p.location,
        p.website,
        p.avatarSeed,
        p.avatarColor,
        p.bannerColor,
        p.verifiedType,
        p.followersCount,
        p.followingCount,
        p.postsCount,
        joinedAt,
        p.isMe ? 1 : 0,
        JSON.stringify(p.personaTopics),
        p.personaStyle,
        p.quality,
      );
      handleToId.set(p.handle, Number(result.lastInsertRowid));
      quality.set(p.handle, p.quality);
    }

    const meId = handleToId.get(ME_HANDLE);
    if (meId === undefined) throw new Error('seedDatabase: @alex is missing from the persona roster');

    // -------------------------------------------------------------- follows
    const insertFollow = db.prepare(
      'INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)',
    );
    const edges = generateFollowEdges(handleToId);
    for (const [follower, following] of edges) {
      insertFollow.run(follower, following, now - Math.round(rnd() * 120 * 86_400_000));
    }

    // ---------------------------------------------------------------- posts
    const insertPost = db.prepare(`
      INSERT INTO posts (
        author_id, content, created_at, reply_to_id, root_thread_id, quote_post_id,
        repost_of_id, media_json, link_card_json, code_card_json, community_note_json,
        topics_json, language, likes_count, reposts_count, replies_count,
        bookmarks_count, views_count, quality_score, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'en', ?, ?, ?, ?, ?, ?, 0)
    `);

    const keyToId = new Map<string, number>();
    const postMeta = new Map<number, { topics: string[]; authorId: number; createdAt: number; likes: number; reposts: number }>();

    const authorId = (handle: string): number => {
      const id = handleToId.get(handle);
      if (id === undefined) throw new Error(`seedDatabase: unknown handle ${handle}`);
      return id;
    };

    const writePost = (row: PostRow): number => {
      const result = insertPost.run(
        row.authorId,
        row.content,
        row.createdAt,
        row.replyToId,
        row.rootThreadId,
        row.quotePostId,
        row.media ? JSON.stringify(row.media) : null,
        row.link ? JSON.stringify(row.link) : null,
        row.code ? JSON.stringify(row.code) : null,
        row.note ? JSON.stringify(row.note) : null,
        JSON.stringify(row.topics),
        row.likes,
        row.reposts,
        row.replies,
        row.bookmarks,
        row.views,
        row.quality,
      );
      const id = Number(result.lastInsertRowid);
      postMeta.set(id, {
        topics: row.topics,
        authorId: row.authorId,
        createdAt: row.createdAt,
        likes: row.likes,
        reposts: row.reposts,
      });
      return id;
    };

    let topLevel = 0;
    let replyCount = SEED_REPLIES.length;

    for (const p of SEED_POSTS) {
      const id = writePost({
        authorId: authorId(p.handle),
        content: p.content,
        createdAt: minutesAgo(p.ageMinutes),
        replyToId: null,
        rootThreadId: null,
        quotePostId: null,
        media: p.media,
        link: p.link,
        code: p.code,
        note: p.note,
        topics: p.topics,
        likes: p.engagement.likes,
        reposts: p.engagement.reposts,
        replies: p.engagement.replies,
        bookmarks: p.engagement.bookmarks,
        views: p.engagement.views,
        quality: Math.min(0.99, (quality.get(p.handle) ?? 0.6) * 0.9 + rnd() * 0.08),
      });
      keyToId.set(p.key, id);
      topLevel++;
    }

    // Polls: the post row first, then the poll and its options.
    const insertPoll = db.prepare(
      'INSERT INTO polls (post_id, ends_at, multiple_choice, total_votes, created_at) VALUES (?, ?, 0, ?, ?)',
    );
    const insertOption = db.prepare(
      'INSERT INTO poll_options (poll_id, label, position, votes_count) VALUES (?, ?, ?, ?)',
    );
    let pollCount = 0;
    for (const p of SEED_POLLS) {
      const createdAt = minutesAgo(p.ageMinutes);
      const postId = writePost({
        authorId: authorId(p.handle),
        content: p.content,
        createdAt,
        replyToId: null,
        rootThreadId: null,
        quotePostId: null,
        topics: p.topics,
        likes: p.engagement.likes,
        reposts: p.engagement.reposts,
        replies: p.engagement.replies,
        bookmarks: p.engagement.bookmarks,
        views: p.engagement.views,
        quality: Math.min(0.99, (quality.get(p.handle) ?? 0.6) * 0.9 + rnd() * 0.08),
      });
      keyToId.set(p.key, postId);
      topLevel++;
      const total = p.options.reduce((sum, o) => sum + o.votes, 0);
      const pollResult = insertPoll.run(
        postId,
        now + Math.round(p.endsInMinutes * 60_000),
        total,
        createdAt,
      );
      const pollId = Number(pollResult.lastInsertRowid);
      p.options.forEach((option, index) => {
        insertOption.run(pollId, option.label, index, option.votes);
      });
      pollCount++;
    }

    // Threads: part 1 is top level, later parts reply to the previous part and
    // carry the root id so the thread view can be assembled in one query.
    const rootOf = new Map<number, number>();
    for (const thread of SEED_THREADS) {
      const createdAt = minutesAgo(thread.ageMinutes);
      let previousId: number | null = null;
      let rootId: number | null = null;
      for (const [index, part] of thread.parts.entries()) {
        // Engagement decays down a thread: 100%, ~35%, ~18%, ~12%.
        const decay = [1, 0.35, 0.18, 0.12][Math.min(index, 3)];
        const id = writePost({
          authorId: authorId(thread.handle),
          content: part.content,
          createdAt: createdAt + index * 48_000,
          replyToId: previousId,
          rootThreadId: rootId,
          quotePostId: null,
          media: part.media,
          code: part.code,
          topics: thread.topics,
          likes: Math.max(1, Math.round(thread.engagement.likes * decay)),
          reposts: Math.max(1, Math.round(thread.engagement.reposts * decay)),
          replies: Math.max(0, Math.round(thread.engagement.replies * decay)),
          bookmarks: Math.max(1, Math.round(thread.engagement.bookmarks * decay)),
          views: Math.max(140, Math.round(thread.engagement.views * decay)),
          quality: Math.min(0.99, (quality.get(thread.handle) ?? 0.6) * 0.9 + rnd() * 0.08),
        });
        if (index === 0) {
          keyToId.set(thread.key, id);
          rootId = id;
          rootOf.set(id, id);
          topLevel++;
        } else {
          rootOf.set(id, rootId as number);
          replyCount++;
        }
        previousId = id;
      }
    }

    for (const q of SEED_QUOTES) {
      const quoted = keyToId.get(q.quoteKey);
      if (quoted === undefined) throw new Error(`seedDatabase: quote target ${q.quoteKey} missing`);
      const id = writePost({
        authorId: authorId(q.handle),
        content: q.content,
        createdAt: minutesAgo(q.ageMinutes),
        replyToId: null,
        rootThreadId: null,
        quotePostId: quoted,
        topics: q.topics,
        likes: q.engagement.likes,
        reposts: q.engagement.reposts,
        replies: q.engagement.replies,
        bookmarks: q.engagement.bookmarks,
        views: q.engagement.views,
        quality: Math.min(0.99, (quality.get(q.handle) ?? 0.6) * 0.9 + rnd() * 0.08),
      });
      keyToId.set(q.key, id);
      topLevel++;
    }

    // Replies last, oldest first, so a reply-to-reply always finds its parent.
    const orderedReplies = [...SEED_REPLIES].sort((a, b) => b.ageMinutes - a.ageMinutes);
    for (const r of orderedReplies) {
      const parentId = keyToId.get(r.toKey);
      if (parentId === undefined) throw new Error(`seedDatabase: reply target ${r.toKey} missing`);
      const meta = postMeta.get(parentId);
      const rootId = rootOf.get(parentId) ?? parentId;
      const createdAt = minutesAgo(r.ageMinutes);
      const id = writePost({
        authorId: authorId(r.handle),
        content: r.content,
        createdAt,
        replyToId: parentId,
        rootThreadId: rootId,
        quotePostId: null,
        topics: r.topics.length > 0 ? r.topics : (meta?.topics ?? []),
        likes: r.engagement.likes,
        reposts: r.engagement.reposts,
        replies: r.engagement.replies,
        bookmarks: r.engagement.bookmarks,
        views: r.engagement.views,
        quality: Math.min(0.99, (quality.get(r.handle) ?? 0.6) * 0.85 + rnd() * 0.1),
      });
      keyToId.set(r.key, id);
      rootOf.set(id, rootId);
    }

    // ------------------------------------------------------- social proof
    // Likes and reposts come from a deterministic subset of personas, ordered
    // so that people @alex follows show up first: that is what makes "Liked by
    // @slowquery and 3 others you follow" resolve to real rows.
    const alexFollows: string[] = [];
    for (const [follower, following] of edges) {
      if (follower === meId) {
        const handle = [...handleToId].find(([, id]) => id === following)?.[0];
        if (handle) alexFollows.push(handle);
      }
    }

    const pool = SEED_PERSONAS.filter((p) => p.handle !== ME_HANDLE);
    const prioritized = [
      ...alexFollows.map((h) => pool.find((p) => p.handle === h)).filter((p): p is (typeof pool)[number] => !!p),
      ...pool.filter((p) => !alexFollows.includes(p.handle)).sort((a, b) => b.followersCount - a.followersCount),
    ];
    const prioritizedHandles = prioritized.map((p) => p.handle);

    const insertLike = db.prepare(
      'INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)',
    );
    const insertRepost = db.prepare(
      'INSERT OR IGNORE INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)',
    );

    const postsForEngagement = [...postMeta.entries()];
    for (const [postId, meta] of postsForEngagement) {
      const author = SEED_PERSONAS.find((p) => handleToId.get(p.handle) === meta.authorId);
      const likerCount = Math.max(1, Math.min(12, Math.floor(meta.likes / 25)));
      const reposterCount = Math.max(1, Math.min(4, Math.floor(meta.reposts / 30)));
      const offset = postId % prioritizedHandles.length;
      const span = Math.max(60_000, now - meta.createdAt - 30_000);

      for (let i = 0; i < likerCount * 2 && i < prioritizedHandles.length; i++) {
        const handle = prioritizedHandles[(offset + i * 7) % prioritizedHandles.length];
        if (handle === author?.handle) continue;
        const likerId = handleToId.get(handle);
        if (likerId === undefined) continue;
        const at = meta.createdAt + Math.floor(rnd() * span);
        insertLike.run(likerId, postId, at);
      }
      for (let i = 0; i < reposterCount; i++) {
        const handle = prioritizedHandles[(offset + 3 + i * 11) % prioritizedHandles.length];
        if (handle === author?.handle) continue;
        const reposterId = handleToId.get(handle);
        if (reposterId === undefined) continue;
        const at = meta.createdAt + Math.floor(rnd() * span);
        insertRepost.run(reposterId, postId, at);
      }
    }

    // ------------------------------------------------------ notifications
    // Nine rows for @alex: a mix of unread and read, and enough actors that
    // the tab looks inhabited on first paint.
    const insertNotification = db.prepare(
      'INSERT INTO notifications (user_id, actor_id, type, post_id, read, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );

    const notify = (
      type: 'like' | 'repost' | 'reply' | 'follow' | 'mention' | 'quote' | 'poll_ended',
      actorHandle: string,
      postKey: string | null,
      read: 0 | 1,
      ageMinutes: number,
    ): number => {
      let postId: number | null = null;
      if (postKey) postId = keyToId.get(postKey) ?? null;
      insertNotification.run(meId, authorId(actorHandle), type, postId, read, minutesAgo(ageMinutes));
      return postId ?? 0;
    };

    const alexFonts = keyToId.get('alex-fonts-settings');
    const alexDelete = keyToId.get('alex-delete-to-learn');
    const alexSummary = keyToId.get('alex-summarize-doc');

    notify('like', 'tokenvandal', 'alex-fonts-settings', 0, 9);
    notify('reply', 'gridcrimes', 'alex-fonts-settings', 0, 14);
    notify('follow', 'opticallycorrect', null, 0, 26);
    notify('like', 'draselmour', 'alex-summarize-doc', 1, 96);
    notify('repost', 'tokenvandal', 'alex-delete-to-learn', 1, 240);
    notify('reply', 'slowquery', 'alex-delete-to-learn', 1, 300);
    notify('mention', 'nullcheck', 'alex-delete-to-learn', 0, 42);
    notify('follow', 'settings_menu', null, 1, 640);
    notify('like', 'perijove', 'alex-summarize-doc', 1, 120);

    // Keep the notification actors' engagement rows consistent with the tab.
    if (alexFonts !== undefined) insertLike.run(authorId('tokenvandal'), alexFonts, minutesAgo(9));
    if (alexSummary !== undefined) insertLike.run(authorId('draselmour'), alexSummary, minutesAgo(96));
    if (alexDelete !== undefined) insertRepost.run(authorId('tokenvandal'), alexDelete, minutesAgo(240));
    if (alexDelete !== undefined) insertLike.run(authorId('nullcheck'), alexDelete, minutesAgo(42));

    // ------------------------------------------------------------- app_state
    const setState = db.prepare(
      'INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    );
    setState.run('current_user_id', String(meId), now);
    setState.run('sim_enabled', '1', now);
    setState.run('seeded_at', String(now), now);
    setState.run('seed_version', '1', now);

    // --------------------------------------------------- interest profile
    if (tableExists(db, 'user_interest_profile')) {
      const topicWeights: Record<string, number> = {
        ai: 0.35,
        engineering: 0.32,
        design: 0.28,
        humor: 0.2,
        startups: 0.18,
        science: 0.14,
        markets: 0.12,
        cities: 0.11,
        culture: 0.1,
        sports: 0.08,
      };
      const authorAffinities: Record<string, number> = {};
      const affinities = [0.44, 0.41, 0.39, 0.36, 0.34, 0.32, 0.3, 0.28, 0.26, 0.24, 0.22, 0.2, 0.18, 0.16];
      alexFollows.slice(0, affinities.length).forEach((handle, i) => {
        const id = handleToId.get(handle);
        if (id !== undefined) authorAffinities[String(id)] = affinities[i];
      });
      const settings = {
        discoveryMix: 0.55,
        recencyBias: 0.5,
        debateEnergy: 0.45,
        explorationRate: 0.18,
        diversityStrength: 0.75,
        learningRate: 1,
        simEnabled: true,
      };
      db.prepare(
        `INSERT INTO user_interest_profile (
           user_id, topic_weights_json, author_affinities_json, format_prefs_json,
           muted_authors_json, muted_topics_json, algorithm_settings_json,
           signals_processed, updated_at
         ) VALUES (?, ?, ?, ?, '[]', '[]', ?, 0, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           topic_weights_json = excluded.topic_weights_json,
           author_affinities_json = excluded.author_affinities_json,
           algorithm_settings_json = excluded.algorithm_settings_json,
           updated_at = excluded.updated_at`,
      ).run(
        meId,
        JSON.stringify(topicWeights),
        JSON.stringify(authorAffinities),
        JSON.stringify({ text: 0.7, media: 0.62, code: 0.55, poll: 0.5, quote: 0.45, link: 0.4 }),
        JSON.stringify(settings),
        now,
      );
    }

    // @alex's following count and post count must match the rows, because the
    // Following tab and the profile grid list exactly those. The 847 followers
    // are seed data, the way a real platform never materialises every edge.
    db.prepare(
      `UPDATE users SET
         following_count = (SELECT COUNT(*) FROM follows WHERE follower_id = ?),
         posts_count = (SELECT COUNT(*) FROM posts WHERE author_id = ? AND is_deleted = 0)
       WHERE id = ?`,
    ).run(meId, meId, meId);

    db.exec('COMMIT');

    return {
      users: SEED_PERSONAS.length,
      posts: topLevel,
      replies: replyCount,
      polls: pollCount,
    };
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw error;
  }
}

// --------------------------------------------------------------------- CLI

function resolveDbPath(): string {
  const fromEnv = process.env.WREN_DB_PATH;
  if (fromEnv) return path.resolve(fromEnv);

  const dataDir = path.resolve(import.meta.dirname, '../../data');
  if (existsSync(dataDir)) {
    const candidates = readdirSync(dataDir).filter((f) => f.endsWith('.db'));
    const preferred = candidates.find((f) => f === 'wren.db') ?? candidates.find((f) => f === 'pulse.db');
    if (preferred) return path.join(dataDir, preferred);
    if (candidates.length === 1) return path.join(dataDir, candidates[0]);
  }
  return path.join(dataDir, 'wren.db');
}

function openCliDb(): { db: DatabaseSync; dbPath: string } {
  const dbPath = resolveDbPath();
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  if (!tableExists(db, 'users')) {
    const schemaPath = process.env.WREN_SCHEMA_PATH ?? path.resolve(import.meta.dirname, '../db/schema.sql');
    if (existsSync(schemaPath)) {
      db.exec(readFileSync(schemaPath, 'utf8'));
    }
  }
  if (!tableExists(db, 'users')) {
    throw new Error(
      `no users table in ${dbPath}. Start the app once (it applies server/db/schema.sql) or apply the schema, then seed again.`,
    );
  }
  return { db, dbPath };
}

function main(): void {
  const force = process.argv.includes('--force');
  const { db, dbPath } = openCliDb();
  try {
    const counts = seedDatabase(db, { force });
    const verb = force ? 'reseeded' : 'seeded';
    console.log(
      `${verb} ${dbPath}: ${counts.users} users, ${counts.posts} posts, ${counts.replies} replies, ${counts.polls} polls`,
    );
  } finally {
    db.close();
  }
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
