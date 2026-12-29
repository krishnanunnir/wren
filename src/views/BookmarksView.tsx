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
    <div className="flex flex-col gap-3.5">
      <header className="field-card flex items-center gap-3 px-5 py-3.5">
        <h1 className="shrink-0 font-display text-[19px] font-bold text-ink">
          Bookmarks
        </h1>
        <div className="relative flex h-9 min-w-0 flex-1 items-center rounded-[10px] border border-hairline bg-desk focus-within:border-brand focus-within:bg-canvas focus-within:ring-2 focus-within:ring-brand-tint">
          <span className="pointer-events-none absolute left-3 text-ink-tertiary">
            <SearchIcon size={15} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter bookmarks"
            aria-label="Filter bookmarks"
            className="h-full w-full bg-transparent pl-9 pr-8 text-[14px] text-ink placeholder:text-ink-tertiary focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="absolute right-1.5 grid size-6 place-items-center rounded-[6px] text-ink-secondary hover:bg-sunken hover:text-ink"
            >
              <CloseIcon size={14} />
            </button>
          ) : null}
        </div>
      </header>

      {loading ? (
        <div className="field-card space-y-2.5 p-5" aria-hidden="true">
          <div className="skeleton h-3.5 w-28" />
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-4 w-2/3" />
        </div>
      ) : error ? (
        <p className="field-card px-5 py-10 text-center text-[15px] text-ink-secondary">{error}</p>
      ) : !visible.length ? (
        <div className="field-card px-6 py-16 text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-[14px] bg-desk text-ink-secondary">
            <BookmarkIcon size={26} />
          </span>
          <p className="mt-4 font-display text-[16px] font-bold text-ink">
            {trimmedQuery ? 'No saved posts match that filter' : 'Save posts for later'}
          </p>
          <p className="mx-auto mt-1 max-w-[320px] text-[14px] leading-5 text-ink-secondary">
            {trimmedQuery
              ? 'Try a different word or clear the filter.'
              : 'Tap the bookmark icon on any post to keep it here.'}
          </p>
          <button
            type="button"
            onClick={() => (trimmedQuery ? setQuery('') : onNavigate('/explore'))}
            className="mt-5 rounded-[9px] bg-brand-solid px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-brand-solid-hover"
          >
            {trimmedQuery ? 'Clear filter' : 'Explore posts'}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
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
