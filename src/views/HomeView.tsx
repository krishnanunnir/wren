import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  CreatePostRequest,
  FeedResponse,
  FeedTab,
  FeedTiming,
  Id,
  Poll,
  Post,
  PostCounts,
  User,
  ViewerState,
} from '../../shared/types';
import { TOPIC_MAP } from '../../shared/topics';
import { api } from '../lib/api';
import { fetchSWR, getCached, prefetchFeed, setCached } from '../lib/cache';
import { Composer } from '../components/Composer';
import { NewPostsPill } from '../components/NewPostsPill';
import { PostCard } from '../components/PostCard';
import { SparklesIcon } from '../components/Icons';

export interface PostOverride {
  counts?: PostCounts;
  viewer?: ViewerState;
  poll?: Poll;
  deleted?: boolean;
}

export interface PostActions {
  open: (id: Id) => void;
  author: (handle: string) => void;
  reply: (post: Post) => void;
  quote: (post: Post) => void;
  like: (post: Post) => void;
  repost: (post: Post) => void;
  bookmark: (post: Post, on?: boolean) => void;
  vote: (post: Post, optionId: Id) => void;
  remove: (post: Post) => void;
  notInterested: (post: Post) => void;
  more: (post: Post) => void;
  muteTopic: (post: Post) => void;
  follow: (handle: string) => void;
  hashtag: (tag: string) => void;
  openLab: (topic?: string) => void;
  track: (post: Post) => void;
}

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface HomeViewProps {
  currentUser: User;
  tab: FeedTab;
  initialFeed?: FeedResponse | null;
  onTabChange: (tab: FeedTab) => void;
  pendingCount: number;
  takePending: () => Post[];
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onToast: (message: string, action?: ToastAction) => void;
  onCreatePost: (req: CreatePostRequest) => Promise<Post[]>;
}

const TAB_LABELS: { id: FeedTab; label: string }[] = [
  { id: 'for_you', label: 'For You' },
  { id: 'following', label: 'Following' },
];

export function applyOverrides(posts: Post[], overrides: Map<Id, PostOverride>): Post[] {
  if (!overrides.size) return posts;
  let changed = false;
  const next: Post[] = [];
  for (const post of posts) {
    const override = overrides.get(post.id);
    if (!override) {
      next.push(post);
      continue;
    }
    if (override.deleted) {
      changed = true;
      continue;
    }
    const counts = override.counts ?? post.counts;
    const viewer = override.viewer ?? post.viewer;
    const poll = override.poll ?? post.poll;
    if (counts === post.counts && viewer === post.viewer && poll === post.poll) {
      next.push(post);
      continue;
    }
    changed = true;
    next.push({ ...post, counts, viewer, poll });
  }
  return changed ? next : posts;
}

export function topicLabel(post: Post): string {
  const slug = post.topics[0];
  if (!slug) return 'this topic';
  const meta = TOPIC_MAP.get(slug);
  return meta ? meta.label : slug;
}

function mergeById(existing: Post[], incoming: Post[]): Post[] {
  const seen = new Set(existing.map((p) => p.id));
  const fresh = incoming.filter((p) => !seen.has(p.id));
  if (!fresh.length) return existing;
  return [...fresh, ...existing];
}

interface PostRowProps {
  post: Post;
  actions: PostActions;
  variant?: 'feed' | 'detail' | 'reply' | 'bookmark' | 'compact';
  onHide?: (post: Post) => void;
}

export const PostRow = memo(function PostRow({
  post,
  actions,
  variant = 'feed',
  onHide,
}: PostRowProps) {
  useEffect(() => {
    actions.track(post);
  }, [actions, post]);

  const handleOpenThread = useCallback((target: Post) => actions.open(target.id), [actions]);
  const handleOpenProfile = useCallback((user: User) => actions.author(user.handle), [actions]);
  const handleHashtag = useCallback((tag: string) => actions.hashtag(tag), [actions]);
  const handleToggleFollow = useCallback((user: User) => actions.follow(user.handle), [actions]);
  const handleFeedback = useCallback(
    (target: Post, type: import('../../shared/types').SignalType) => {
      if (type === 'not_interested') (onHide ?? actions.notInterested)(target);
      else if (type === 'show_more_like_this') actions.more(target);
      else actions.muteTopic(target);
    },
    [actions, onHide],
  );

  return (
    <PostCard
      post={post}
      compact={variant === 'reply' || variant === 'compact'}
      hideThreadLink={variant === 'detail'}
      onOpenThread={handleOpenThread}
      onOpenProfile={handleOpenProfile}
      onHashtagClick={handleHashtag}
      onLike={actions.like}
      onRepost={actions.repost}
      onQuote={actions.quote}
      onReply={actions.reply}
      onBookmark={actions.bookmark}
      onVote={actions.vote}
      onFeedback={handleFeedback}
      onToggleFollow={handleToggleFollow}
      onDelete={actions.remove}
      onOpenLab={actions.openLab}
    />
  );
});

function SkeletonRow() {
  return (
    <div className="flex gap-3 border-b border-[var(--color-hairline)] px-4 py-3" aria-hidden="true">
      <div className="h-10 w-10 shrink-0 rounded-full bg-[var(--color-sunken)]" />
      <div className="min-w-0 flex-1 space-y-2 pt-1">
        <div className="h-3 w-40 rounded bg-[var(--color-sunken)]" />
        <div className="h-3 w-full rounded bg-[var(--color-soft)]" />
        <div className="h-3 w-4/5 rounded bg-[var(--color-soft)]" />
      </div>
    </div>
  );
}

function HiddenPostRow({ label, onUndo }: { label: string; onUndo: () => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-[var(--color-hairline)] bg-[var(--color-wash)] px-4 py-3">
      <SparklesIcon size={16} className="shrink-0 text-[var(--color-ink-tertiary)]" />
      <p className="min-w-0 flex-1 text-[13px] leading-4 text-[var(--color-ink-secondary)]">
        Post hidden. You will see less from {label}.
      </p>
      <button
        type="button"
        onClick={onUndo}
        className="shrink-0 rounded-full border border-[var(--color-hairline-strong)] px-3 py-1 text-[13px] font-semibold text-[var(--color-brand-ink)] transition-colors hover:bg-[var(--color-brand-tint)]"
      >
        Undo
      </button>
    </div>
  );
}

export function HomeView({
  currentUser,
  tab,
  initialFeed,
  onTabChange,
  pendingCount,
  takePending,
  overrides,
  actions,
  onNavigate,
  onToast,
  onCreatePost,
}: HomeViewProps) {
  const cachedInitial = initialFeed ?? getCached<FeedResponse>(`feed:${tab}`);
  const [items, setItems] = useState<Post[]>(() => cachedInitial?.items ?? []);
  const [cursor, setCursor] = useState<string | null>(() => cachedInitial?.nextCursor ?? null);
  const [loading, setLoading] = useState<boolean>(() => !cachedInitial);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<Id>>(() => new Set<Id>());
  const [tunedChip, setTunedChip] = useState<string | null>(null);

  const loadingMoreRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const restoredRef = useRef(false);
  const tunedTimer = useRef<number | null>(null);
  const usedInitialFeedRef = useRef(Boolean(initialFeed));

  const merged = useMemo(() => applyOverrides(items, overrides), [items, overrides]);
  const atEnd = !cursor && !loading;

  const flashTuned = useCallback((label: string) => {
    setTunedChip(label);
    if (tunedTimer.current !== null) window.clearTimeout(tunedTimer.current);
    tunedTimer.current = window.setTimeout(() => setTunedChip(null), 3000);
  }, []);

  const load = useCallback(
    async (force = false) => {
      if (!getCached<FeedResponse>(`feed:${tab}`)) setLoading(true);
      setError(null);
      try {
        const res = await fetchSWR(`feed:${tab}`, () => api.getFeed({ tab }), { force });
        setItems(res.items);
        setCursor(res.nextCursor);
      } catch {
        if (!getCached<FeedResponse>(`feed:${tab}`)) setError('Could not load this feed.');
      } finally {
        setLoading(false);
      }
    },
    [tab],
  );

  useEffect(() => {
    if (usedInitialFeedRef.current) {
      usedInitialFeedRef.current = false;
      return;
    }
    void load();
  }, [load]);

  // Restore this tab's scroll position synchronously before paint (zero 1-frame flash).
  useLayoutEffect(() => {
    if (restoredRef.current || loading || !items.length) return;
    restoredRef.current = true;
    const saved = Number(window.sessionStorage.getItem(`wren:scroll:${tab}`) ?? '0');
    if (saved > 0) {
      window.scrollTo({ top: saved });
    }
  }, [loading, items.length, tab]);

  useEffect(() => {
    return () => {
      if (tunedTimer.current !== null) window.clearTimeout(tunedTimer.current);
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !cursor) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await api.getFeed({ tab, cursor });
      setItems((prev) => mergeById(prev, res.items));
      setCursor(res.nextCursor);
    } catch {
      onToast('Could not load more posts.');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, onToast, tab]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !cursor) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '0px 0px 1200px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore]);

  // While the reader is at the top, new posts can land without disturbing them.
  useEffect(() => {
    if (pendingCount <= 0) return;
    if (window.scrollY >= 80) return;
    const fresh = takePending();
    if (!fresh.length) return;
    setItems((prev) => mergeById(prev, fresh));
  }, [pendingCount, takePending]);

  const flushPending = useCallback(() => {
    const fresh = takePending();
    if (!fresh.length) return;
    setItems((prev) => mergeById(prev, fresh));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
  }, [takePending]);

  const submitPost = useCallback(
    async (req: CreatePostRequest) => {
      const created = await onCreatePost(req);
      if (created.length) {
        setItems((prev) => {
          const next = mergeById(prev, created);
          setCached(`feed:${tab}`, { tab, items: next, nextCursor: cursor });
          return next;
        });
      }
      onToast('Your post is live.');
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    },
    [cursor, onCreatePost, onToast, tab],
  );

  const handleNotInterested = useCallback(
    (post: Post) => {
      setHidden((prev) => {
        const next = new Set(prev);
        next.add(post.id);
        return next;
      });
      actions.notInterested(post);
      flashTuned(`Feed tuned · Less ${topicLabel(post)}`);
    },
    [actions, flashTuned],
  );

  const undoHide = useCallback(
    (post: Post) => {
      setHidden((prev) => {
        const next = new Set(prev);
        next.delete(post.id);
        return next;
      });
      actions.more(post);
      flashTuned('Feed tuned · Undo applied');
    },
    [actions, flashTuned],
  );

  const rows = useMemo(() => {
    const out: { key: string; node: ReactNode }[] = [];
    for (const post of merged) {
      if (hidden.has(post.id)) {
        out.push({
          key: `hidden-${post.id}`,
          node: <HiddenPostRow label={topicLabel(post)} onUndo={() => undoHide(post)} />,
        });
        continue;
      }
      out.push({
        key: `post-${post.id}`,
        node: <PostRow post={post} actions={actions} onHide={handleNotInterested} />,
      });
    }
    return out;
  }, [actions, handleNotInterested, hidden, merged, undoHide]);

  return (
    <div className="pb-20 md:pb-4">
      <header
        className="sticky top-0 z-10 border-b border-[var(--color-hairline)]"
        style={{
          background: 'rgba(255, 255, 255, 0.88)',
          backdropFilter: 'blur(12px) saturate(180%)',
          WebkitBackdropFilter: 'blur(12px) saturate(180%)',
        }}
      >
        <div className="flex h-[48px] items-center px-4">
          <h1
            className="text-[20px] font-bold text-[var(--color-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Home
          </h1>
        </div>
        <div role="tablist" aria-label="Home feed" className="flex">
          {TAB_LABELS.map((entry) => {
            const active = entry.id === tab;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(entry.id)}
                onMouseEnter={() => {
                  if (!active) prefetchFeed(entry.id);
                }}
                onPointerDown={() => {
                  if (!active) prefetchFeed(entry.id);
                }}
                className="relative flex h-[44px] flex-1 items-center justify-center transition-colors hover:bg-[var(--color-wash)]"
              >
                <span
                  className={
                    active
                      ? 'text-[15px] font-bold text-[var(--color-ink)]'
                      : 'text-[15px] font-medium text-[var(--color-ink-secondary)]'
                  }
                >
                  {entry.label}
                </span>
                {active ? (
                  <span className="absolute bottom-0 left-1/2 h-1 w-14 -translate-x-1/2 rounded-full bg-[var(--color-brand)]" />
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      {tunedChip ? (
        <div className="border-b border-[var(--color-hairline)] bg-[var(--color-brand-tint)] px-4 py-1.5 text-[12px] font-medium text-[var(--color-brand-ink)]">
          {tunedChip}
        </div>
      ) : null}

      <Composer
        currentUser={currentUser}
        onSubmit={submitPost}
        placeholder="What is happening?"
      />

      {pendingCount > 0 ? <NewPostsPill count={pendingCount} onClick={flushPending} /> : null}

      {loading ? (
        <div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : error ? (
        <div className="px-4 py-10 text-center">
          <p className="text-[15px] font-semibold text-[var(--color-ink)]">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]"
          >
            Retry
          </button>
        </div>
      ) : !merged.length ? (
        <div className="px-6 py-14 text-center">
          <p className="text-[20px] font-bold text-[var(--color-ink)]" style={{ fontFamily: 'var(--font-display)' }}>
            Your feed is quiet
          </p>
          <p className="mx-auto mt-1 max-w-[380px] text-[14px] leading-5 text-[var(--color-ink-secondary)]">
            Follow people you want to hear from and their posts will show up here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/explore')}
            className="mt-4 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]"
          >
            Go to Explore
          </button>
        </div>
      ) : (
        <div>
          {rows.map((row) => (
            <div key={row.key} data-feed-item="">
              {row.node}
            </div>
          ))}
        </div>
      )}

      <div ref={sentinelRef} aria-hidden="true" />

      {!loading && !error && merged.length > 0 ? (
        atEnd ? (
          <div className="px-6 py-10 text-center">
            <p className="text-[15px] font-semibold text-[var(--color-ink)]">You are all caught up</p>
            <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
              You have seen everything from the people you follow.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/explore')}
              className="mt-3 rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]"
            >
              Go to Explore
            </button>
          </div>
        ) : (
          <div className="px-4 py-6 text-center">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)] disabled:text-[var(--color-disabled-ink)]"
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}
