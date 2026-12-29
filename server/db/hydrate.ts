import type { DatabaseSync } from 'node:sqlite';
import type {
  CommunityNote,
  CodeCard,
  LinkCard,
  MediaItem,
  Notification,
  Poll,
  PollOption,
  Post,
  PostCounts,
  User,
  VerifiedType,
  ViewerState,
  WhyShown,
} from '../../shared/types.ts';
import { bit, stmt } from './connection.ts';

/**
 * Ranking metadata that only the engine knows. Hydration attaches it verbatim
 * so the feed can carry score/whyShown/socialProof on the same objects the
 * client renders.
 */
export interface HydrateExtra {
  score?: number;
  whyShown?: WhyShown;
  repostedById?: number | null;
  socialProof?: Post['socialProof'];
}

// ---------------------------------------------------------------- row shapes
// snake_case columns in, camelCase API objects out. This file is the only place
// that knows both names.

interface UserRow {
  id: number;
  handle: string;
  display_name: string;
  bio: string;
  location: string;
  website: string;
  avatar_seed: string;
  avatar_color: string;
  avatar_url?: string;
  banner_color: string;
  verified_type: string;
  followers_count: number;
  following_count: number;
  posts_count: number;
  joined_at: number;
  is_me: number;
  needs_onboarding?: number;
  persona_topics_json: string;
  persona_style: string;
}

interface PostRow {
  id: number;
  author_id: number;
  content: string;
  created_at: number;
  reply_to_id: number | null;
  root_thread_id: number | null;
  quote_post_id: number | null;
  repost_of_id: number | null;
  media_json: string | null;
  link_card_json: string | null;
  code_card_json: string | null;
  community_note_json: string | null;
  topics_json: string;
  language: string;
  likes_count: number;
  reposts_count: number;
  replies_count: number;
  bookmarks_count: number;
  views_count: number;
}

interface PollRow {
  id: number;
  post_id: number;
  ends_at: number;
  total_votes: number;
}

interface PollOptionRow {
  id: number;
  poll_id: number;
  label: string;
  position: number;
  votes_count: number;
}

// ---------------------------------------------------------------- helpers

const PLACEHOLDERS: string[] = [];

/** `?,?,?` — cached per length so a page render never rebuilds it. */
function placeholders(n: number): string {
  let cached = PLACEHOLDERS[n];
  if (cached === undefined) {
    cached = new Array(n).fill('?').join(',');
    PLACEHOLDERS[n] = cached;
  }
  return cached;
}

/** 900 keeps every query under the legacy 999-parameter limit and off chunk seams. */
const CHUNK = 900;

function uniqueIds(values: readonly (number | null | undefined)[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const id = Number(value);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function queryIn<T>(
  db: DatabaseSync,
  build: (ph: string) => string,
  ids: readonly number[],
  prefix: readonly number[] = [],
): T[] {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const sql = build(placeholders(slice.length));
    out.push(...(stmt(db, sql).all(...prefix, ...slice) as unknown as T[]));
  }
  return out;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseNullableJson<T>(raw: string | null | undefined): T | null {
  if (raw === null || raw === undefined || raw === '') return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function toPreview(content: string | null | undefined): string | null {
  if (!content) return null;
  const flat = content.replace(/\s+/g, ' ').trim();
  if (flat.length <= 140) return flat;
  return `${flat.slice(0, 139).trimEnd()}…`;
}

// ---------------------------------------------------------------- users

/**
 * Batch-load users plus the viewer-relative edges the UI needs: `isFollowing`,
 * `followsMe` and up to two `mutualFollowerHandles` (people the viewer follows
 * who also follow the target). Three set queries per page, never per row.
 */
export function hydrateUsers(
  db: DatabaseSync,
  userIds: number[],
  viewerId: number,
): Map<number, User> {
  const ids = uniqueIds(userIds);
  const users = new Map<number, User>();
  if (ids.length === 0) return users;

  const rows = queryIn<UserRow>(db, (ph) => `SELECT * FROM users WHERE id IN (${ph})`, ids);
  if (rows.length === 0) return users;

  const following = new Set<number>();
  const followsMe = new Set<number>();
  const mutuals = new Map<number, string[]>();

  if (viewerId > 0) {
    for (const row of queryIn<{ following_id: number }>(
      db,
      (ph) => `SELECT following_id FROM follows WHERE follower_id = ? AND following_id IN (${ph})`,
      ids,
      [viewerId],
    )) {
      following.add(Number(row.following_id));
    }

    for (const row of queryIn<{ follower_id: number }>(
      db,
      (ph) => `SELECT follower_id FROM follows WHERE following_id = ? AND follower_id IN (${ph})`,
      ids,
      [viewerId],
    )) {
      followsMe.add(Number(row.follower_id));
    }

    // mutual: viewer -> m -> target
    const mutualRows = queryIn<{ target_id: number; handle: string }>(
      db,
      (ph) => `
        SELECT f_in.following_id AS target_id, u.handle AS handle
        FROM follows f_out
        JOIN follows f_in ON f_in.follower_id = f_out.following_id
        JOIN users   u    ON u.id = f_out.following_id
        WHERE f_out.follower_id = ?
          AND f_out.following_id <> ?
          AND f_in.following_id IN (${ph})
        ORDER BY f_out.created_at DESC`,
      ids,
      [viewerId, viewerId],
    );
    for (const row of mutualRows) {
      const target = Number(row.target_id);
      const handles = mutuals.get(target);
      if (!handles) {
        mutuals.set(target, [row.handle]);
      } else if (handles.length < 2) {
        handles.push(row.handle);
      }
    }
  }

  for (const row of rows) {
    const id = Number(row.id);
    users.set(id, {
      id,
      handle: row.handle,
      displayName: row.display_name,
      bio: row.bio ?? '',
      location: row.location ?? '',
      website: row.website ?? '',
      avatarSeed: row.avatar_seed,
      avatarColor: row.avatar_color,
      avatarUrl: typeof row.avatar_url === 'string' && row.avatar_url ? row.avatar_url : undefined,
      bannerColor: row.banner_color,
      verifiedType: row.verified_type as VerifiedType,
      followersCount: Number(row.followers_count),
      followingCount: Number(row.following_count),
      postsCount: Number(row.posts_count),
      joinedAt: Number(row.joined_at),
      isMe: viewerId > 0 ? id === viewerId : bit(row.is_me),
      ...(viewerId > 0 && id === viewerId && bit(row.needs_onboarding) ? { needsOnboarding: true } : {}),
      personaTopics: parseJson<string[]>(row.persona_topics_json, []),
      personaStyle: row.persona_style,
      isFollowing: following.has(id),
      followsMe: followsMe.has(id),
      mutualFollowerHandles: mutuals.get(id) ?? [],
    });
  }

  return users;
}

/** Single-user convenience wrapper for profile routes. */
export function hydrateUserByHandle(
  db: DatabaseSync,
  handle: string,
  viewerId: number,
): User | null {
  const row = stmt(db, 'SELECT id FROM users WHERE handle = ? LIMIT 1').get(handle) as
    | { id: number }
    | undefined;
  if (!row) return null;
  const id = Number(row.id);
  return hydrateUsers(db, [id], viewerId).get(id) ?? null;
}

// ---------------------------------------------------------------- posts

interface PostContext {
  authors: Map<number, User>;
  liked: Set<number>;
  reposted: Set<number>;
  bookmarked: Set<number>;
  polls: Map<number, Poll>;
  threadLengths: Map<number, number>;
  repostedBy: Map<number, User>;
}

function mapPost(row: PostRow, ctx: PostContext, quoted: Post | null): Post {
  const id = Number(row.id);
  const counts: PostCounts = {
    likes: Number(row.likes_count),
    reposts: Number(row.reposts_count),
    replies: Number(row.replies_count),
    bookmarks: Number(row.bookmarks_count),
    views: Number(row.views_count),
  };
  const viewer: ViewerState = {
    liked: ctx.liked.has(id),
    reposted: ctx.reposted.has(id),
    bookmarked: ctx.bookmarked.has(id),
  };

  const author = ctx.authors.get(Number(row.author_id));
  if (!author) throw new Error(`hydratePosts: missing author ${row.author_id} for post ${id}`);

  const post: Post = {
    id,
    author,
    content: row.content,
    createdAt: Number(row.created_at),
    replyToId: row.reply_to_id === null ? null : Number(row.reply_to_id),
    rootThreadId: row.root_thread_id === null ? null : Number(row.root_thread_id),
    quotePostId: row.quote_post_id === null ? null : Number(row.quote_post_id),
    repostOfId: row.repost_of_id === null ? null : Number(row.repost_of_id),
    media: parseNullableJson<MediaItem[]>(row.media_json),
    linkCard: parseNullableJson<LinkCard>(row.link_card_json),
    codeCard: parseNullableJson<CodeCard>(row.code_card_json),
    communityNote: parseNullableJson<CommunityNote>(row.community_note_json),
    topics: parseJson<string[]>(row.topics_json, []),
    language: row.language ?? 'en',
    counts,
    viewer,
    poll: ctx.polls.get(id) ?? null,
    quotedPost: quoted,
    repostedBy: ctx.repostedBy.get(id) ?? null,
  };

  const threadLength = ctx.threadLengths.get(id);
  if (threadLength !== undefined && threadLength > 1) post.threadLength = threadLength;

  return post;
}

/**
 * Hydrate a page of posts in a fixed number of queries regardless of page size:
 * posts, authors (+viewer edges), three viewer-state lookups, polls + options +
 * votes, quoted posts, thread lengths. Order of `postIds` is preserved.
 */
export function hydratePosts(
  db: DatabaseSync,
  postIds: number[],
  viewerId: number,
  extras?: Map<number, HydrateExtra>,
): Post[] {
  const ordered = uniqueIds(postIds);
  if (ordered.length === 0) return [];

  const rows = queryIn<PostRow>(db, (ph) => `SELECT * FROM posts WHERE id IN (${ph})`, ordered);
  if (rows.length === 0) return [];

  const rowById = new Map<number, PostRow>();
  for (const row of rows) rowById.set(Number(row.id), row);

  // Quoted posts: one extra pass, one level only, never recursive.
  const quotedIds = uniqueIds(rows.map((row) => row.quote_post_id));
  const quotedRows =
    quotedIds.length === 0
      ? []
      : queryIn<PostRow>(db, (ph) => `SELECT * FROM posts WHERE id IN (${ph})`, quotedIds);
  const allPostIds = uniqueIds([...ordered, ...quotedIds]);

  // Authors, quoted authors and reposters in one batch.
  const reposterIds = extras
    ? uniqueIds(ordered.map((id) => extras.get(id)?.repostedById ?? null))
    : [];
  const authorIds = uniqueIds([
    ...rows.map((row) => row.author_id),
    ...quotedRows.map((row) => row.author_id),
    ...reposterIds,
  ]);
  const authors = hydrateUsers(db, authorIds, viewerId);

  const liked = new Set<number>();
  const reposted = new Set<number>();
  const bookmarked = new Set<number>();
  for (const row of queryIn<{ post_id: number }>(
    db,
    (ph) => `SELECT post_id FROM likes WHERE user_id = ? AND post_id IN (${ph})`,
    allPostIds,
    [viewerId],
  )) {
    liked.add(Number(row.post_id));
  }
  for (const row of queryIn<{ post_id: number }>(
    db,
    (ph) => `SELECT post_id FROM reposts WHERE user_id = ? AND post_id IN (${ph})`,
    allPostIds,
    [viewerId],
  )) {
    reposted.add(Number(row.post_id));
  }
  for (const row of queryIn<{ post_id: number }>(
    db,
    (ph) => `SELECT post_id FROM bookmarks WHERE user_id = ? AND post_id IN (${ph})`,
    allPostIds,
    [viewerId],
  )) {
    bookmarked.add(Number(row.post_id));
  }

  // Polls for the page in three queries: polls, options, viewer votes.
  const polls = new Map<number, Poll>();
  const pollRows = queryIn<PollRow>(
    db,
    (ph) => `SELECT id, post_id, ends_at, total_votes FROM polls WHERE post_id IN (${ph})`,
    allPostIds,
  );
  if (pollRows.length > 0) {
    const pollIds = uniqueIds(pollRows.map((row) => row.id));
    const optionRows = queryIn<PollOptionRow>(
      db,
      (ph) =>
        `SELECT id, poll_id, label, position, votes_count FROM poll_options
         WHERE poll_id IN (${ph}) ORDER BY poll_id, position`,
      pollIds,
    );
    const optionsByPoll = new Map<number, PollOptionRow[]>();
    for (const option of optionRows) {
      const pollId = Number(option.poll_id);
      const list = optionsByPoll.get(pollId);
      if (list) list.push(option);
      else optionsByPoll.set(pollId, [option]);
    }

    const myVotes = new Map<number, number>();
    for (const vote of queryIn<{ poll_id: number; option_id: number }>(
      db,
      (ph) => `SELECT poll_id, option_id FROM poll_votes WHERE user_id = ? AND poll_id IN (${ph})`,
      pollIds,
      [viewerId],
    )) {
      myVotes.set(Number(vote.poll_id), Number(vote.option_id));
    }

    const now = Date.now();
    for (const pollRow of pollRows) {
      const pollId = Number(pollRow.id);
      const totalVotes = Number(pollRow.total_votes);
      const options: PollOption[] = (optionsByPoll.get(pollId) ?? []).map((option) => {
        const votes = Number(option.votes_count);
        return {
          id: Number(option.id),
          label: option.label,
          votesCount: votes,
          percentage: totalVotes > 0 ? Math.round((votes / totalVotes) * 1000) / 10 : 0,
        };
      });
      polls.set(Number(pollRow.post_id), {
        id: pollId,
        options,
        totalVotes,
        endsAt: Number(pollRow.ends_at),
        ended: now >= Number(pollRow.ends_at),
        myOptionId: myVotes.get(pollId) ?? null,
      });
    }
  }

  // Thread length for root posts: only count self-thread continuations by the
  // same author (never the root post itself, and never third-party replies).
  const threadLengths = new Map<number, number>();
  const rootIds = uniqueIds(
    rows.filter((row) => row.reply_to_id === null).map((row) => Number(row.id)),
  );
  if (rootIds.length > 0) {
    const ph = placeholders(rootIds.length);
    const threadRows = stmt(
      db,
      `SELECT pid AS root_id, COUNT(DISTINCT id) AS n FROM (
         SELECT p.id, p.root_thread_id AS pid
           FROM posts p
           JOIN posts root ON root.id = p.root_thread_id
          WHERE p.root_thread_id IN (${ph})
            AND p.id <> p.root_thread_id
            AND p.author_id = root.author_id
            AND p.is_deleted = 0
         UNION ALL
         SELECT p.id, p.reply_to_id AS pid
           FROM posts p
           JOIN posts root ON root.id = p.reply_to_id
          WHERE p.reply_to_id IN (${ph})
            AND p.author_id = root.author_id
            AND p.is_deleted = 0
            AND p.root_thread_id IS NULL
       ) GROUP BY pid`,
    ).all(...rootIds, ...rootIds) as unknown as { root_id: number; n: number }[];
    for (const row of threadRows) {
      threadLengths.set(Number(row.root_id), Number(row.n) + 1);
    }
  }

  // repostedBy is keyed by post id: extras carry who reposted this item.
  const repostedBy = new Map<number, User>();
  if (extras) {
    for (const id of ordered) {
      const reposter = extras.get(id)?.repostedById;
      if (reposter === null || reposter === undefined) continue;
      const user = authors.get(Number(reposter));
      if (user) repostedBy.set(id, user);
    }
  }

  const ctx: PostContext = {
    authors,
    liked,
    reposted,
    bookmarked,
    polls,
    threadLengths,
    repostedBy,
  };

  const quotedPosts = new Map<number, Post>();
  for (const row of quotedRows) {
    quotedPosts.set(Number(row.id), mapPost(row, ctx, null));
  }

  const out: Post[] = [];
  for (const id of ordered) {
    const row = rowById.get(id);
    if (!row) continue;
    const quotedId = row.quote_post_id === null ? null : Number(row.quote_post_id);
    const post = mapPost(row, ctx, quotedId === null ? null : (quotedPosts.get(quotedId) ?? null));

    const extra = extras?.get(id);
    if (extra) {
      if (extra.score !== undefined) post.score = extra.score;
      if (extra.whyShown !== undefined) post.whyShown = extra.whyShown;
      if (extra.socialProof !== undefined) post.socialProof = extra.socialProof;
    }

    out.push(post);
  }

  return out;
}

// ---------------------------------------------------------------- notifications

/**
 * Rows come straight from `notifications` (snake_case). The actor is hydrated
 * in one batch; `postPreview` is taken from the row when the query already
 * joined the post, otherwise from a single content lookup for the page.
 */
export function hydrateNotifications(
  db: DatabaseSync,
  rows: any[],
  viewerId: number,
): Notification[] {
  if (!rows || rows.length === 0) return [];

  const actorIds = uniqueIds(rows.map((row) => row.actor_id));
  const actors = hydrateUsers(db, actorIds, viewerId);

  const postIds = uniqueIds(rows.map((row) => row.post_id));
  const previews = new Map<number, string>();
  if (postIds.length > 0) {
    for (const row of queryIn<{ id: number; content: string }>(
      db,
      (ph) => `SELECT id, content FROM posts WHERE id IN (${ph})`,
      postIds,
    )) {
      const preview = toPreview(row.content);
      if (preview) previews.set(Number(row.id), preview);
    }
  }

  return rows.map((row) => {
    const actorId = row.actor_id === null || row.actor_id === undefined ? null : Number(row.actor_id);
    const postId = row.post_id === null || row.post_id === undefined ? null : Number(row.post_id);
    const joinedPreview =
      typeof row.post_preview === 'string' && row.post_preview !== ''
        ? (row.post_preview as string)
        : null;
    return {
      id: Number(row.id),
      type: row.type as Notification['type'],
      actor: actorId === null ? null : (actors.get(actorId) ?? null),
      postId,
      postPreview: joinedPreview ?? (postId === null ? null : (previews.get(postId) ?? null)),
      read: bit(row.read),
      createdAt: Number(row.created_at),
    };
  });
}
