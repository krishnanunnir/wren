import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrendItem, User } from '../../shared/types';
import { formatCompact } from '../lib/format';
import { prefetchExplore, prefetchProfile } from '../lib/cache';
import { Avatar } from './Avatar';
import { CloseIcon, SearchIcon, VerifiedBadge } from './Icons';

export interface RightRailProps {
  trends: TrendItem[];
  whoToFollow: User[];
  initialSearchQuery?: string;
  hideSearch?: boolean;
  hideTrends?: boolean;
  onSearch: (query: string) => void;
  onNavigateTopic: (topic: string) => void;
  onNavigateProfile: (handle: string) => void;
  onToggleFollow: (user: User) => void;
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Matches ExploreView velocity formatting across the app. */
export function formatTrendVelocity(velocity: number): string | null {
  if (!Number.isFinite(velocity) || velocity <= 0) return null;
  if (velocity >= 5) return `${formatCompact(Math.round(velocity))}/hr`;
  const pct = Math.round(velocity * 100);
  return pct > 0 ? `+${pct}%` : null;
}

export function RightRail({
  trends,
  whoToFollow,
  initialSearchQuery = '',
  hideSearch = false,
  hideTrends = false,
  onSearch,
  onNavigateTopic,
  onNavigateProfile,
  onToggleFollow,
}: RightRailProps) {
  const [query, setQuery] = useState(initialSearchQuery);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setQuery(initialSearchQuery);
  }, [initialSearchQuery]);

  const topTrends = useMemo(
    () => [...trends].sort((a, b) => b.velocity - a.velocity).slice(0, 5),
    [trends],
  );

  const submitSearch = (): void => {
    const trimmed = query.trim();
    if (!trimmed) return;
    onSearch(trimmed);
  };

  return (
    <aside className="sticky top-0 hidden h-dvh w-[350px] shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-3 pb-6 lg:flex">
      {!hideSearch && (
        <div
          className={cx(
            'flex h-11 shrink-0 items-center gap-2 rounded-pill border px-3.5 transition-colors',
            searchFocused
              ? 'border-brand bg-canvas ring-2 ring-brand-tint'
              : 'border-transparent bg-sunken',
          )}
        >
          <span className="shrink-0 text-ink-secondary">
            <SearchIcon size={18} />
          </span>
          <input
            ref={searchRef}
            data-rail-search=""
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitSearch();
                return;
              }
              if (event.key === 'Escape') {
                setQuery('');
                event.currentTarget.blur();
              }
            }}
            placeholder="Search"
            aria-label="Search"
            className="h-full w-full min-w-0 bg-transparent text-base text-ink outline-none placeholder:text-ink-secondary"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
              className="grid size-6 shrink-0 place-items-center rounded-full text-ink-secondary transition-colors hover:bg-wash hover:text-ink"
            >
              <CloseIcon size={16} />
            </button>
          ) : (
            !searchFocused && (
              <kbd className="shrink-0 rounded-xs border border-hairline-strong bg-canvas px-1.5 py-0.5 font-sans text-[11px] font-bold leading-none text-ink-tertiary">
                /
              </kbd>
            )
          )}
        </div>
      )}

      {!hideTrends && (
        <section className="shrink-0 overflow-hidden rounded-lg border border-hairline">
          <h2 className="px-4 pt-3 pb-1 font-display text-lg font-bold text-ink">
            What&rsquo;s happening
          </h2>
          {topTrends.length === 0 ? (
            <p className="px-4 pt-1 pb-3 text-xs text-ink-secondary">
              Nothing is moving fast right now.
            </p>
          ) : (
            topTrends.map((trend) => {
              const velocity = formatTrendVelocity(trend.velocity);
              return (
                <button
                  key={trend.topic}
                  type="button"
                  onClick={() => onNavigateTopic(trend.topic)}
                  onMouseEnter={() => prefetchExplore(trend.topic)}
                  onPointerDown={() => prefetchExplore(trend.topic)}
                  className="block w-full border-t border-hairline px-4 py-2.5 text-left transition-colors first:border-t-0 hover:bg-wash"
                >
                  <span className="block text-xs text-ink-secondary">Trending</span>
                  <span className="mt-0.5 block truncate text-base font-bold text-ink">
                    {trend.label}
                  </span>
                  <span className="mt-0.5 line-clamp-1 text-xs text-ink-secondary">
                    {trend.headline}
                  </span>
                  <span className="mt-0.5 block text-xs tabular-nums text-ink-secondary">
                    {formatCompact(trend.postsCount)} {trend.postsCount === 1 ? 'post' : 'posts'}
                    {velocity && <span className="text-success-ink"> · {velocity}</span>}
                  </span>
                </button>
              );
            })
          )}
        </section>
      )}

      <section className="shrink-0 overflow-hidden rounded-lg border border-hairline">
        <h2 className="px-4 pt-3 pb-1 font-display text-lg font-bold text-ink">Who to follow</h2>
        {whoToFollow.length === 0 ? (
          <p className="px-4 pt-1 pb-3 text-xs text-ink-secondary">
            No suggestions right now.
          </p>
        ) : (
          whoToFollow.slice(0, 4).map((user) => (
            <div
              key={user.id}
              className="flex items-center gap-2.5 border-t border-hairline px-4 py-2.5 first:border-t-0"
            >
              <button
                type="button"
                onClick={() => onNavigateProfile(user.handle)}
                onMouseEnter={() => prefetchProfile(user.handle)}
                onPointerDown={() => prefetchProfile(user.handle)}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <Avatar seed={user.handle} color={user.avatarColor} avatarUrl={user.avatarUrl} displayName={user.displayName} size={40} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1">
                    <span className="truncate text-base font-bold text-ink">
                      {user.displayName}
                    </span>
                    {user.verifiedType !== 'none' && (
                      <VerifiedBadge type={user.verifiedType} />
                    )}
                  </span>
                  <span className="block truncate text-sm text-ink-secondary">
                    @{user.handle}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onToggleFollow(user)}
                aria-pressed={Boolean(user.isFollowing)}
                className={cx(
                  'h-8 shrink-0 rounded-pill px-4 text-sm font-bold transition-colors',
                  user.isFollowing
                    ? 'border border-hairline-strong bg-canvas text-ink hover:border-danger hover:text-danger-ink'
                    : 'bg-ink text-white hover:opacity-90',
                )}
              >
                {user.isFollowing ? 'Following' : 'Follow'}
              </button>
            </div>
          ))
        )}
      </section>

      <footer className="px-2 text-xs text-ink-tertiary">
        <a href="/privacy" className="hover:underline">
          Privacy Policy
        </a>
        <span aria-hidden="true"> · </span>
        <span>Wren</span>
      </footer>
    </aside>
  );
}
