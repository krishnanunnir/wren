import { useMemo } from 'react';
import type { TrendItem, User } from '../../shared/types';
import { formatCompact } from '../lib/format';
import { prefetchExplore, prefetchProfile } from '../lib/cache';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './Icons';

export interface RightRailProps {
  trends: TrendItem[];
  whoToFollow: User[];
  hideTrends?: boolean;
  onNavigateTopic: (topic: string) => void;
  onNavigateProfile: (handle: string) => void;
  onToggleFollow: (user: User) => void;
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Honest momentum indicator consistent with topic post volume. */
export function formatTrendVelocity(velocity: number): string | null {
  if (!Number.isFinite(velocity) || velocity <= 0) return null;
  if (velocity >= 2000) return 'surging';
  if (velocity >= 500) return 'rising fast';
  if (velocity >= 100) return 'active';
  const pct = Math.round(velocity * 100);
  return pct > 0 && pct <= 999 ? `+${pct}%` : 'active';
}

export function RightRail({
  trends,
  whoToFollow,
  hideTrends = false,
  onNavigateTopic,
  onNavigateProfile,
  onToggleFollow,
}: RightRailProps) {
  const topTrends = useMemo(
    () => [...trends].sort((a, b) => b.velocity - a.velocity).slice(0, 4),
    [trends],
  );

  return (
    <aside
      aria-label="Conversations and people"
      className="sticky top-[84px] hidden w-[256px] shrink-0 flex-col gap-6 self-start lg:flex"
    >
      {!hideTrends && (
        <section>
          <h2 className="mb-2 px-1 font-display text-[13px] font-bold text-ink-secondary">
            Active topics
          </h2>
          {topTrends.length === 0 ? (
            <p className="px-1 text-[13px] text-ink-tertiary">
              Nothing is moving fast right now.
            </p>
          ) : (
            <div className="divide-y divide-hairline">
              {topTrends.map((trend) => {
                const momentum = formatTrendVelocity(trend.velocity);
                return (
                  <button
                    key={trend.topic}
                    type="button"
                    onClick={() => onNavigateTopic(trend.topic)}
                    onMouseEnter={() => prefetchExplore(trend.topic)}
                    onPointerDown={() => prefetchExplore(trend.topic)}
                    className="group block w-full rounded-[8px] px-1.5 py-2.5 text-left transition-colors hover:bg-canvas/70"
                  >
                    <span className="block font-display text-[14px] font-bold leading-snug text-ink group-hover:text-brand-ink">
                      {trend.label}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[12.5px] leading-[1.38] text-ink-secondary">
                      {trend.headline}
                    </span>
                    <span className="mt-1 block font-mono text-[10.5px] tabular-nums text-ink-tertiary">
                      {formatCompact(trend.postsCount)}{' '}
                      {trend.postsCount === 1 ? 'post' : 'posts'}
                      {momentum && <span className="font-semibold text-brand"> · {momentum}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-2.5 px-1 font-display text-[13px] font-bold text-ink-secondary">
          People to follow
        </h2>
        {whoToFollow.length === 0 ? (
          <p className="px-1 text-[13px] text-ink-tertiary">
            No suggestions right now.
          </p>
        ) : (
          <div className="flex flex-col gap-2.5 px-1">
            {whoToFollow.slice(0, 4).map((user) => (
              <div key={user.id} className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onNavigateProfile(user.handle)}
                  onMouseEnter={() => prefetchProfile(user.handle)}
                  onPointerDown={() => prefetchProfile(user.handle)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left group"
                >
                  <Avatar
                    seed={user.handle}
                    color={user.avatarColor}
                    avatarUrl={user.avatarUrl}
                    displayName={user.displayName}
                    size={32}
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1">
                      <span className="truncate font-display text-[13.5px] font-bold leading-tight text-ink group-hover:underline">
                        {user.displayName}
                      </span>
                      {user.verifiedType !== 'none' && (
                        <VerifiedBadge type={user.verifiedType} size={14} />
                      )}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-ink-tertiary">
                      @{user.handle}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFollow(user)}
                  aria-pressed={Boolean(user.isFollowing)}
                  className={cx(
                    'h-7 shrink-0 rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors',
                    user.isFollowing
                      ? 'border border-brand-ring bg-brand-tint text-brand-ink hover:border-danger hover:bg-danger-tint hover:text-danger-ink'
                      : 'border border-hairline bg-canvas text-ink shadow-[0_1px_1px_rgb(20_23_24/0.03)] hover:border-hairline-strong hover:bg-wash',
                  )}
                >
                  {user.isFollowing ? 'Following' : 'Follow'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <footer className="px-1 font-mono text-[11px] text-ink-tertiary">
        <a href="/privacy" className="hover:text-ink hover:underline">
          Privacy Policy
        </a>
        <span aria-hidden="true"> · </span>
        <span>Wren</span>
      </footer>
    </aside>
  );
}
