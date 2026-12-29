import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Id, SearchResponse, User } from '../../shared/types';
import { api } from '../lib/api';
import { getCached, searchLocalCache, setCached } from '../lib/cache';
import { formatCompact } from '../lib/format';
import { Avatar } from '../components/Avatar';
import { BackIcon, CloseIcon, SearchIcon, VerifiedBadge } from '../components/Icons';
import { PostRow, applyOverrides } from './HomeView';
import type { PostActions, PostOverride } from './HomeView';

type SearchTab = 'top' | 'latest' | 'people' | 'media';

const TABS: { id: SearchTab; label: string }[] = [
  { id: 'top', label: 'Top' },
  { id: 'latest', label: 'Latest' },
  { id: 'people', label: 'People' },
  { id: 'media', label: 'Media' },
];

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface SearchViewProps {
  currentUser: User;
  query: string;
  onQueryChange: (query: string) => void;
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onBack: () => void;
  onToast: (message: string, action?: ToastAction) => void;
}

export function SearchView({
  currentUser,
  query,
  onQueryChange,
  overrides,
  actions,
  onNavigate,
  onBack,
  onToast,
}: SearchViewProps) {
  const [text, setText] = useState(query);
  const [tab, setTab] = useState<SearchTab>('top');
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [followed, setFollowed] = useState<Record<string, boolean>>({});
  const requestRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(query);
  }, [query]);

  useEffect(() => {
    const trimmed = text.trim();
    if (!trimmed) {
      setResult(null);
      setLoading(false);
      setError(null);
      return;
    }

    const cacheKey = `search:${tab}:${trimmed.toLowerCase()}`;
    const cached = getCached<SearchResponse>(cacheKey);
    if (cached) {
      setResult(cached);
      setLoading(false);
      setError(null);
    } else {
      const local = searchLocalCache(trimmed, tab);
      if (local) setResult(local);
      setLoading(!local);
    }

    const ticket = ++requestRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .search({ q: trimmed, tab, signal: controller.signal })
        .then((res) => {
          if (ticket !== requestRef.current) return;
          setCached(cacheKey, res);
          setResult(res);
          setError(null);
        })
        .catch((err) => {
          if (ticket !== requestRef.current || controller.signal.aborted) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (!cached) setError('Search is not available right now.');
        })
        .finally(() => {
          if (ticket === requestRef.current) setLoading(false);
        });
    }, cached ? 300 : 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [tab, text]);

  const commitQuery = useCallback(
    (next: string) => {
      setText(next);
      onQueryChange(next.trim());
    },
    [onQueryChange],
  );

  const posts = useMemo(() => applyOverrides(result?.posts ?? [], overrides), [overrides, result]);
  const people = useMemo(() => result?.people ?? [], [result]);

  const toggleFollow = useCallback(
    async (person: User) => {
      const next = !(followed[person.handle] ?? person.isFollowing ?? false);
      setFollowed((prev) => ({ ...prev, [person.handle]: next }));
      try {
        await api.toggleFollow(person.handle, next);
      } catch {
        setFollowed((prev) => ({ ...prev, [person.handle]: !next }));
        onToast('Could not update that follow.');
      }
    },
    [followed, onToast],
  );

  const trimmed = text.trim();
  const isStale = Boolean(result && (result.query !== trimmed || result.tab !== tab));

  const renderPersonRow = (person: User) => {
    const isFollowing = followed[person.handle] ?? person.isFollowing ?? false;
    const isMe = person.handle === currentUser.handle || person.isMe;
    return (
      <li
        key={person.handle}
        className="flex items-start gap-3 border-b border-[var(--color-hairline)] px-4 py-3 transition-colors hover:bg-[var(--color-wash)]"
      >
        <button
          type="button"
          onClick={() => actions.author(person.handle)}
          className="shrink-0"
          aria-label={`Open ${person.displayName}'s profile`}
        >
          <Avatar
            seed={person.avatarSeed}
            color={person.avatarColor}
            avatarUrl={person.avatarUrl}
            displayName={person.displayName}
            size={40}
          />
        </button>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => actions.author(person.handle)}
            className="block w-full text-left"
          >
            <span className="flex items-center gap-1">
              <span className="truncate text-[15px] font-bold text-[var(--color-ink)]">
                {person.displayName}
              </span>
              {person.verifiedType !== 'none' ? (
                <VerifiedBadge type={person.verifiedType} size={16} />
              ) : null}
            </span>
            <span className="block text-[15px] text-[var(--color-ink-secondary)]">
              @{person.handle}
            </span>
            {person.bio ? (
              <span className="mt-0.5 line-clamp-2 text-[15px] leading-5 text-[var(--color-ink)]">
                {person.bio}
              </span>
            ) : null}
            <span className="mt-0.5 block text-[13px] tabular-nums text-[var(--color-ink-secondary)]">
              {formatCompact(person.followersCount)}{' '}
              {person.followersCount === 1 ? 'follower' : 'followers'}
            </span>
          </button>
        </div>
        {isMe ? null : (
          <button
            type="button"
            onClick={() => void toggleFollow(person)}
            className={
              isFollowing
                ? 'min-h-[36px] shrink-0 rounded-full border border-[var(--color-hairline-strong)] px-4 py-1.5 text-[14px] font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-danger)] hover:text-[var(--color-danger-ink)]'
                : 'min-h-[36px] shrink-0 rounded-full bg-[var(--color-ink)] px-4 py-1.5 text-[14px] font-semibold text-white transition-colors hover:bg-[#272c30]'
            }
          >
            {isFollowing ? 'Following' : 'Follow'}
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="pb-20 md:pb-4">
      <h1 className="sr-only">Search</h1>
      <header
        className="sticky top-0 z-10 flex h-[53px] items-center gap-3 border-b border-[var(--color-hairline)] px-4"
        style={{ background: 'rgba(255, 255, 255, 0.88)', backdropFilter: 'blur(12px)' }}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]"
        >
          <BackIcon size={20} />
        </button>
        <div className="relative flex h-10 min-w-0 flex-1 items-center rounded-full border border-transparent bg-[var(--color-sunken)] focus-within:border-[var(--color-brand)] focus-within:bg-white">
          <span className="pointer-events-none absolute left-3 text-[var(--color-ink-secondary)]">
            <SearchIcon size={17} />
          </span>
          <input
            ref={inputRef}
            type="search"
            value={text}
            autoFocus
            onChange={(event) => commitQuery(event.target.value)}
            placeholder="Search Wren"
            aria-label="Search Wren"
            className="h-full w-full bg-transparent pl-9 pr-9 text-[15px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-tertiary)] focus:outline-none"
          />
          {text ? (
            <button
              type="button"
              onClick={() => {
                commitQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="absolute right-2 grid size-7 place-items-center rounded-full text-[var(--color-ink-secondary)] transition-colors hover:bg-[var(--color-wash)] hover:text-[var(--color-ink)]"
            >
              <CloseIcon size={16} />
            </button>
          ) : null}
        </div>
      </header>

      {trimmed ? (
        <div
          role="tablist"
          aria-label="Search tabs"
          className="sticky z-10 flex border-b border-[var(--color-hairline)] bg-white"
          style={{ top: 53 }}
        >
          {TABS.map((entry) => {
            const active = entry.id === tab;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(entry.id)}
                className="relative flex h-[48px] flex-1 items-center justify-center transition-colors hover:bg-[var(--color-wash)]"
              >
                <span
                  className={
                    active
                      ? 'text-[15px] font-bold text-[var(--color-ink)]'
                      : 'text-[15px] text-[var(--color-ink-secondary)]'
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
      ) : null}

      {!trimmed ? (
        <div className="px-6 py-16 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-soft)] text-[var(--color-ink-secondary)]">
            <SearchIcon size={28} />
          </span>
          <p className="mt-4 text-[15px] font-semibold text-[var(--color-ink)]">Search Wren</p>
          <p className="mx-auto mt-1 max-w-[320px] text-[14px] leading-5 text-[var(--color-ink-secondary)]">
            Find posts, people and media by any word in the body or the author.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/explore')}
            className="mt-4 min-h-[40px] rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
          >
            Browse Explore instead
          </button>
        </div>
      ) : loading && (!result || isStale) ? (
        <p className="px-4 py-10 text-center text-[14px] text-[var(--color-ink-secondary)]">Searching…</p>
      ) : error ? (
        <p className="px-4 py-10 text-center text-[15px] text-[var(--color-ink-secondary)]">{error}</p>
      ) : tab === 'people' ? (
        people.length ? (
          <ul>{people.map(renderPersonRow)}</ul>
        ) : (
          <div className="px-6 py-14 text-center">
            <p className="text-[15px] font-semibold text-[var(--color-ink)]">No people match “{trimmed}”</p>
            <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
              Try a handle or a display name.
            </p>
            <button
              type="button"
              onClick={() => {
                commitQuery('');
                inputRef.current?.focus();
              }}
              className="mt-4 min-h-[40px] rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
            >
              Clear search
            </button>
          </div>
        )
      ) : posts.length || people.length ? (
        <div>
          {tab === 'top' && people.length > 0 ? (
            <section aria-label="People">
              <div className="flex items-center justify-between border-b border-[var(--color-hairline)] px-4 py-2.5">
                <h2 className="text-[15px] font-bold text-[var(--color-ink)]">People</h2>
                <button
                  type="button"
                  onClick={() => setTab('people')}
                  className="text-[13px] font-semibold text-[var(--color-brand-ink)] hover:underline"
                >
                  View all
                </button>
              </div>
              <ul>{people.map(renderPersonRow)}</ul>
            </section>
          ) : null}
          {posts.map((post) => (
            <div key={post.id} data-feed-item="">
              <PostRow post={post} actions={actions} />
            </div>
          ))}
        </div>
      ) : (
        <div className="px-6 py-14 text-center">
          <p className="text-[15px] font-semibold text-[var(--color-ink)]">No results for “{trimmed}”</p>
          <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
            Check the spelling, try a broader word, or browse Explore.
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                commitQuery('');
                inputRef.current?.focus();
              }}
              className="min-h-[40px] rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
            >
              Clear search
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/explore')}
              className="min-h-[40px] rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-brand-solid-hover)]"
            >
              Explore
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
