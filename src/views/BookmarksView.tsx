import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FeedResponse, Id, Post, User } from '../../shared/types';
import { api } from '../lib/api';
import { fetchSWR, getCached, invalidateCache } from '../lib/cache';
import { BookmarkIcon, CloseIcon, SearchIcon } from '../components/Icons';
import { PostRow, applyOverrides } from './HomeView';
import type { PostActions, PostOverride } from './HomeView';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface BookmarksViewProps {
  currentUser: User;
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onToast: (message: string, action?: ToastAction) => void;
}

export function BookmarksView({ currentUser, overrides, actions, onNavigate, onToast }: BookmarksViewProps) {
  const cached = getCached<FeedResponse>('bookmarks');
  const [items, setItems] = useState<Post[]>(() => cached?.items ?? []);
  const [removed, setRemoved] = useState<Set<Id>>(() => new Set<Id>());
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSWR('bookmarks', () => api.getBookmarks(), { ttlMs: 15_000 })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setError(null);
      })
      .catch(() => {
        if (!cancelled && !getCached('bookmarks')) setError('Could not load your bookmarks.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const merged = useMemo(() => applyOverrides(items, overrides), [items, overrides]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return merged.filter((post) => {
      if (removed.has(post.id)) return false;
      if (post.viewer.bookmarked === false) return false;
      if (!needle) return true;
      return (
        post.content.toLowerCase().includes(needle) ||
        post.author.displayName.toLowerCase().includes(needle) ||
        post.author.handle.toLowerCase().includes(needle)
      );
    });
  }, [merged, query, removed]);

  const unbookmark = useCallback(
    (post: Post) => {
      setRemoved((prev) => {
        const next = new Set(prev);
        next.add(post.id);
        return next;
      });
      actions.bookmark(post, false);
      invalidateCache('bookmarks');
      onToast('Removed from your bookmarks.', {
        label: 'Undo',
        onClick: () => {
          setRemoved((prev) => {
            const next = new Set(prev);
            next.delete(post.id);
            return next;
          });
          actions.bookmark(post, true);
          invalidateCache('bookmarks');
        },
      });
    },
    [actions, onToast],
  );

  const cardActions = useMemo(
    () => ({ ...actions, bookmark: unbookmark }),
    [actions, unbookmark],
  );

  const trimmedQuery = query.trim();

  return (
    <div className="pb-20 md:pb-4">
      <header
        className="sticky top-0 z-10 flex h-[53px] items-center gap-3 border-b border-[var(--color-hairline)] px-4"
        style={{ background: 'rgba(255, 255, 255, 0.88)', backdropFilter: 'blur(12px)' }}
      >
        <h1
          className="shrink-0 text-[20px] font-bold text-[var(--color-ink)]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Bookmarks
        </h1>
        <div className="relative flex h-9 min-w-0 flex-1 items-center rounded-full bg-[var(--color-sunken)] focus-within:border focus-within:border-[var(--color-brand)] focus-within:bg-white">
          <span className="pointer-events-none absolute left-3 text-[var(--color-ink-secondary)]">
            <SearchIcon size={16} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter bookmarks"
            aria-label="Filter bookmarks"
            className="h-full w-full bg-transparent pl-9 pr-8 text-[14px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-tertiary)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="absolute right-1.5 grid size-6 place-items-center rounded-full text-[var(--color-ink-secondary)] hover:bg-[var(--color-wash)] hover:text-[var(--color-ink)]"
            >
              <CloseIcon size={14} />
            </button>
          ) : null}
        </div>
      </header>

      {loading ? (
        <div className="space-y-2 px-4 py-6" aria-hidden="true">
          <div className="h-3 w-28 rounded bg-[var(--color-sunken)]" />
          <div className="h-4 w-3/4 rounded bg-[var(--color-soft)]" />
          <div className="h-4 w-2/3 rounded bg-[var(--color-soft)]" />
        </div>
      ) : error ? (
        <p className="px-4 py-10 text-center text-[15px] text-[var(--color-ink-secondary)]">{error}</p>
      ) : !visible.length ? (
        <div className="px-6 py-16 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-soft)] text-[var(--color-ink-secondary)]">
            <BookmarkIcon size={28} />
          </span>
          <p className="mt-4 text-[15px] font-semibold text-[var(--color-ink)]">
            {trimmedQuery ? 'No saved posts match that filter' : 'Save posts for later'}
          </p>
          <p className="mx-auto mt-1 max-w-[320px] text-[14px] leading-5 text-[var(--color-ink-secondary)]">
            {trimmedQuery
              ? 'Try a different word or clear the filter.'
              : 'Tap the bookmark icon on any post to keep it here.'}
          </p>
          <button
            type="button"
            onClick={() => (trimmedQuery ? setQuery('') : onNavigate('/explore'))}
            className="mt-4 min-h-[40px] rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]"
          >
            {trimmedQuery ? 'Clear filter' : 'Explore posts'}
          </button>
        </div>
      ) : (
        <div>
          {visible.map((post) => (
            <div key={post.id} data-feed-item="">
              <PostRow post={post} actions={cardActions} variant="bookmark" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
