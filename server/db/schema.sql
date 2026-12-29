-- ============================================================
-- Wren schema v1
--
-- Conventions:
--   * All timestamps are INTEGER Unix epoch milliseconds (Date.now()).
--   * No BOOLEAN type: 0/1 INTEGER with CHECK constraints, and node:sqlite
--     refuses to bind JS booleans — bind 0 | 1 at the boundary.
--   * All *_json columns hold TEXT JSON; never query them in hot paths
--     except through json_each on small arrays (social proof, topics).
--   * Every statement is IF NOT EXISTS so this file is safe to re-run.
--
-- PRAGMA lines at the top are split out by migrate.ts and executed
-- outside the migration transaction (journal_mode cannot change inside
-- one). They are also here so `sqlite3 data/wren.db < schema.sql` works.
-- ============================================================

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA busy_timeout = 5000;
PRAGMA mmap_size = 268435456;

-- ------------------------------------------------------------
-- Key/value app state: current_user_id, sim_enabled, seeded_at, seed_version
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- ------------------------------------------------------------
-- Users
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                  INTEGER PRIMARY KEY,
  handle              TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name        TEXT    NOT NULL,
  bio                 TEXT    NOT NULL DEFAULT '',
  location            TEXT    NOT NULL DEFAULT '',
  website             TEXT    NOT NULL DEFAULT '',
  avatar_seed         TEXT    NOT NULL,                       -- hex; drives deterministic gradient
  avatar_color        TEXT    NOT NULL DEFAULT '#1d9bf0',
  avatar_url          TEXT    NOT NULL DEFAULT '',
  banner_color        TEXT    NOT NULL DEFAULT '#0f172a',
  verified_type       TEXT    NOT NULL DEFAULT 'none'
                        CHECK (verified_type IN ('none','blue','gold')),
  followers_count     INTEGER NOT NULL DEFAULT 0,
  following_count     INTEGER NOT NULL DEFAULT 0,
  posts_count         INTEGER NOT NULL DEFAULT 0,
  joined_at           INTEGER NOT NULL,
  is_me               INTEGER NOT NULL DEFAULT 0 CHECK (is_me IN (0,1)),
  needs_onboarding    INTEGER NOT NULL DEFAULT 0 CHECK (needs_onboarding IN (0,1)),
  persona_topics_json TEXT    NOT NULL DEFAULT '[]',
  persona_style       TEXT    NOT NULL DEFAULT 'builder',
  quality_score       REAL    NOT NULL DEFAULT 0.5             -- author authority 0..1
);

-- Exactly one "me" may exist.
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_single_me ON users(is_me) WHERE is_me = 1;

-- ------------------------------------------------------------
-- Follow graph (directed)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS follows (
  follower_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);

-- Lane: in_network (who do I follow) / two_hop anti-join.
CREATE INDEX IF NOT EXISTS idx_follows_follower  ON follows(follower_id, following_id);
-- Lane: two_hop (who follows them) + follower lists on a profile.
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id, follower_id);

-- ------------------------------------------------------------
-- Posts
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id                  INTEGER PRIMARY KEY,
  author_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content             TEXT    NOT NULL DEFAULT '',
  created_at          INTEGER NOT NULL,
  reply_to_id         INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  root_thread_id      INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  quote_post_id       INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  repost_of_id        INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  media_json          TEXT,
  link_card_json      TEXT,
  code_card_json      TEXT,
  community_note_json TEXT,
  topics_json         TEXT    NOT NULL DEFAULT '[]',
  language            TEXT    NOT NULL DEFAULT 'en',
  likes_count         INTEGER NOT NULL DEFAULT 0,
  reposts_count       INTEGER NOT NULL DEFAULT 0,
  replies_count       INTEGER NOT NULL DEFAULT 0,
  bookmarks_count     INTEGER NOT NULL DEFAULT 0,
  views_count         INTEGER NOT NULL DEFAULT 0,
  quality_score       REAL    NOT NULL DEFAULT 0.5,
  is_deleted          INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0,1)),
  CHECK (length(content) <= 2000),
  CHECK (content <> '' OR media_json IS NOT NULL OR quote_post_id IS NOT NULL OR repost_of_id IS NOT NULL)
);

-- THE feed index: lanes recency / velocity / exploration / topic all scan a
-- recent window of top-level posts. Partial + DESC so the scan needs no sort.
-- Partial indexes are only used when the query repeats this predicate verbatim:
--   WHERE is_deleted = 0 AND reply_to_id IS NULL
CREATE INDEX IF NOT EXISTS idx_posts_created
  ON posts(created_at DESC) WHERE is_deleted = 0 AND reply_to_id IS NULL;

-- Fallback for created_at scans that do not repeat the partial predicate above
-- (e.g. explore / "latest" search that includes replies). Without it those
-- queries drop to a full table scan.
CREATE INDEX IF NOT EXISTS idx_posts_created_all ON posts(created_at DESC);

-- Lane: in_network (posts by authors I follow) + profile timelines.
CREATE INDEX IF NOT EXISTS idx_posts_author_created
  ON posts(author_id, created_at DESC) WHERE is_deleted = 0;

CREATE INDEX IF NOT EXISTS idx_posts_author_top_created
  ON posts(author_id, created_at DESC) WHERE is_deleted = 0 AND reply_to_id IS NULL;

-- Threads: replies of a post, both for thread view and reply counts.
CREATE INDEX IF NOT EXISTS idx_posts_reply_to
  ON posts(reply_to_id, created_at DESC) WHERE reply_to_id IS NOT NULL;

-- Thread length + collapsing a whole thread.
CREATE INDEX IF NOT EXISTS idx_posts_root_thread
  ON posts(root_thread_id) WHERE root_thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_posts_quote
  ON posts(quote_post_id) WHERE quote_post_id IS NOT NULL;

-- ------------------------------------------------------------
-- Engagement. The *_count columns on posts are the read model;
-- these tables are the source of truth for viewer state.
-- Update both inside one transaction.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS likes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
-- "who liked this post" -> social proof handles, notifications.
CREATE INDEX IF NOT EXISTS idx_likes_post_user    ON likes(post_id, user_id);
-- "what did I like" + time-windowed social proof.
CREATE INDEX IF NOT EXISTS idx_likes_user_created ON likes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reposts (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS idx_reposts_post_user    ON reposts(post_id, user_id);
CREATE INDEX IF NOT EXISTS idx_reposts_user_created ON reposts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_post_user    ON bookmarks(post_id, user_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created ON bookmarks(user_id, created_at DESC);

-- ------------------------------------------------------------
-- Polls
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS polls (
  id              INTEGER PRIMARY KEY,
  post_id         INTEGER NOT NULL UNIQUE REFERENCES posts(id) ON DELETE CASCADE,
  ends_at         INTEGER NOT NULL,
  multiple_choice INTEGER NOT NULL DEFAULT 0 CHECK (multiple_choice IN (0,1)),
  total_votes     INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS poll_options (
  id          INTEGER PRIMARY KEY,
  poll_id     INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label       TEXT    NOT NULL,
  position    INTEGER NOT NULL,
  votes_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (poll_id, position)
);

CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id    INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_id  INTEGER NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (poll_id, user_id)      -- single choice per poll
);
CREATE INDEX IF NOT EXISTS idx_poll_votes_option ON poll_votes(option_id);
-- Viewer vote lookup during hydration: user_id = ? AND poll_id IN (…).
CREATE INDEX IF NOT EXISTS idx_poll_votes_user   ON poll_votes(user_id, poll_id);

-- ------------------------------------------------------------
-- Learning loop
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_signals (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id     INTEGER REFERENCES posts(id) ON DELETE SET NULL,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  signal_type TEXT    NOT NULL CHECK (signal_type IN (
                'dwell','expand','like','unlike','repost','unrepost','reply','quote',
                'bookmark','unbookmark','vote','media_open','profile_click',
                'follow','unfollow','not_interested','show_more_like_this',
                'mute_author','mute_topic','skip','share','open_thread')),
  value       REAL    NOT NULL DEFAULT 1,
  topics_json TEXT    NOT NULL DEFAULT '[]',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signals_user ON user_signals(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_post ON user_signals(post_id);

CREATE TABLE IF NOT EXISTS user_interest_profile (
  user_id                 INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  topic_weights_json      TEXT NOT NULL DEFAULT '{}',
  author_affinities_json  TEXT NOT NULL DEFAULT '{}',
  format_prefs_json       TEXT NOT NULL DEFAULT '{}',
  muted_authors_json      TEXT NOT NULL DEFAULT '[]',
  muted_topics_json       TEXT NOT NULL DEFAULT '[]',
  algorithm_settings_json TEXT NOT NULL DEFAULT '{}',
  signals_processed       INTEGER NOT NULL DEFAULT 0,
  updated_at              INTEGER NOT NULL
);

-- Seen-post suppression for the ranking lanes.
CREATE TABLE IF NOT EXISTS post_impressions (
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id        INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  seen_at        INTEGER NOT NULL,
  total_dwell_ms INTEGER NOT NULL DEFAULT 0,
  interacted     INTEGER NOT NULL DEFAULT 0 CHECK (interacted IN (0,1)),
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX IF NOT EXISTS idx_impressions_user_post ON post_impressions(user_id, post_id);
CREATE INDEX IF NOT EXISTS idx_impressions_user_seen ON post_impressions(user_id, seen_at DESC);

-- ------------------------------------------------------------
-- Notifications
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT    NOT NULL CHECK (type IN ('like','repost','reply','follow','mention','quote','poll_ended')),
  post_id    INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  read       INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0,1)),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created_id
  ON notifications(user_id, created_at DESC, id DESC);
-- Unread badge + read/unread filtering.
CREATE INDEX IF NOT EXISTS idx_notifications_user_read
  ON notifications(user_id, read, created_at DESC);

-- ------------------------------------------------------------
-- Full-text search (external content over posts.content)
-- ------------------------------------------------------------
-- tokenize: porter stemming + unicode folding, so "building" matches "build".
-- MATCH on this table needs sanitizing: quote tokens, prefix-match the last.

CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
  content,
  content = 'posts',
  content_rowid = 'id',
  tokenize = 'porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS posts_fts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(rowid, content) VALUES (new.id, new.content);
END;

CREATE TRIGGER IF NOT EXISTS posts_fts_ad AFTER DELETE ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, content) VALUES('delete', old.id, old.content);
END;

CREATE TRIGGER IF NOT EXISTS posts_fts_au AFTER UPDATE OF content ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, content) VALUES('delete', old.id, old.content);
  INSERT INTO posts_fts(rowid, content) VALUES (new.id, new.content);
END;

-- ------------------------------------------------------------
-- OAuth accounts & browser sessions (Google Sign-In)
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id               INTEGER PRIMARY KEY,
  provider         TEXT    NOT NULL,
  provider_user_id TEXT    NOT NULL,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email            TEXT    NOT NULL DEFAULT '',
  email_verified   INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0,1)),
  avatar_url       TEXT    NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS password_credentials (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user    ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
