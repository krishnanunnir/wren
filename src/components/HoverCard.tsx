import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { User } from '../../shared/types.ts';
import { formatCompact } from '../lib/format';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './Icons';

const OPEN_DELAY_MS = 350;
const CLOSE_GRACE_MS = 150;
const CARD_WIDTH = 300;
const VIEWPORT_MARGIN = 8;
const FLIP_SPACE = 320;

/** Only one hover card may exist at a time. */
let activeCardClose: (() => void) | null = null;

function mutualLabel(user: User): string | null {
  const handles = user.mutualFollowerHandles ?? [];
  if (handles.length === 0) return null;

  const named = handles.slice(0, 2).map((handle) => `@${handle}`);
  const rest = handles.length - named.length;
  if (rest === 0) return `Followed by ${named.join(' and ')}`;
  return `Followed by ${named[0]} and ${rest} ${rest === 1 ? 'other' : 'others'}`;
}

export interface HoverCardTriggerProps {
  user: User;
  onNavigateProfile?: (user: User) => void;
  onToggleFollow?: (user: User) => void;
  children: ReactNode;
}

/**
 * Hover-in after 350ms; hover-out after a 150ms grace period so the pointer can
 * travel from the trigger onto the card and reach the Follow button.
 */
export function HoverCardTrigger({
  user,
  onNavigateProfile,
  onToggleFollow,
  children,
}: HoverCardTriggerProps) {
  const wrapperRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; above: boolean } | null>(
    null,
  );

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const close = useCallback(() => {
    clearTimer();
    setOpen(false);
    if (activeCardClose === close) activeCardClose = null;
  }, [clearTimer]);

  const openCard = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return;

    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      window.innerWidth - CARD_WIDTH - VIEWPORT_MARGIN,
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const above = spaceBelow < FLIP_SPACE && rect.top > spaceBelow;

    setPosition({
      top: above ? rect.top - VIEWPORT_MARGIN : rect.bottom + VIEWPORT_MARGIN,
      left,
      above,
    });
    setOpen(true);

    if (activeCardClose && activeCardClose !== close) activeCardClose();
    activeCardClose = close;
  }, [close]);

  const scheduleOpen = () => {
    clearTimer();
    timerRef.current = window.setTimeout(openCard, OPEN_DELAY_MS);
  };

  const scheduleClose = () => {
    clearTimer();
    timerRef.current = window.setTimeout(close, CLOSE_GRACE_MS);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  useEffect(
    () => () => {
      clearTimer();
      if (activeCardClose === close) activeCardClose = null;
    },
    [clearTimer, close],
  );

  const handleEnter = (event: ReactPointerEvent) => {
    if (event.pointerType === 'touch') return;
    scheduleOpen();
  };

  const navigate = () => {
    close();
    onNavigateProfile?.(user);
  };

  const mutuals = mutualLabel(user);

  return (
    <>
      <span
        ref={wrapperRef}
        onPointerEnter={handleEnter}
        onPointerLeave={scheduleClose}
        className="inline-flex min-w-0"
      >
        {children}
      </span>

      {open &&
        position &&
        createPortal(
          <div
            role="dialog"
            aria-label={`${user.displayName} profile preview`}
            onPointerEnter={clearTimer}
            onPointerLeave={scheduleClose}
            className="popover w-[300px] rounded-xl border border-hairline bg-canvas p-4 shadow-hover-card"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              transform: position.above ? 'translateY(-100%)' : undefined,
              zIndex: 40,
            }}
          >
            <div className="flex items-start gap-2.5">
              <button
                type="button"
                onClick={navigate}
                aria-label={`Open ${user.displayName}'s profile`}
                className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <Avatar
                  seed={user.avatarSeed}
                  color={user.avatarColor}
                  avatarUrl={user.avatarUrl}
                  displayName={user.displayName}
                  size={56}
                />
              </button>

              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={navigate}
                    className="truncate font-display text-lg font-bold text-ink hover:underline"
                  >
                    {user.displayName}
                  </button>
                  {user.verifiedType !== 'none' && (
                    <VerifiedBadge
                      type={user.verifiedType === 'gold' ? 'gold' : 'blue'}
                      size={18}
                    />
                  )}
                </div>
                <div className="truncate text-base text-ink-secondary">@{user.handle}</div>
              </div>
            </div>

            {user.bio && (
              <p className="mt-2.5 line-clamp-3 text-base text-ink">{user.bio}</p>
            )}

            <div className="mt-2.5 flex items-center gap-4 text-base">
              <span className="text-ink-secondary">
                <span className="num font-bold text-ink">
                  {formatCompact(user.followingCount)}
                </span>{' '}
                Following
              </span>
              <span className="text-ink-secondary">
                <span className="num font-bold text-ink">
                  {formatCompact(user.followersCount)}
                </span>{' '}
                Followers
              </span>
            </div>

            {mutuals && (
              <p className="mt-2 line-clamp-2 text-xs text-ink-secondary">{mutuals}</p>
            )}

            {!user.isMe && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleFollow?.(user);
                  }}
                  className={`h-8 rounded-full px-4 font-sans text-sm font-bold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                    user.isFollowing
                      ? 'group/follow border border-hairline-strong bg-canvas text-ink hover:border-danger-ink hover:bg-danger-tint'
                      : 'bg-brand-solid text-white hover:bg-brand-solid-hover'
                  }`}
                >
                  {user.isFollowing ? (
                    <>
                      <span className="group-hover/follow:hidden">Following</span>
                      <span className="hidden text-danger-ink group-hover/follow:inline">
                        Unfollow
                      </span>
                    </>
                  ) : (
                    'Follow'
                  )}
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
