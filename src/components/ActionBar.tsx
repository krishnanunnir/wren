import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Post } from '../../shared/types.ts';
import {
  BookmarkIcon,
  ChartIcon,
  CheckIcon,
  HeartIcon,
  QuoteIcon,
  ReplyIcon,
  RepostIcon,
  ShareIcon,
} from './Icons';
import { Odometer, usePrefersReducedMotion } from './Odometer';

const BURST_ANGLES = [0, 60, 120, 180, 240, 300];
const MENU_WIDTH = 240;

const MENU_ITEM =
  'flex w-full items-center gap-2.5 rounded-sm px-3 py-2.5 text-left font-sans text-base font-medium ' +
  'text-ink hover:bg-wash focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

const EXACT = new Intl.NumberFormat('en-US');

function stop(event: ReactMouseEvent): void {
  event.stopPropagation();
}

function particleStyle(angle: number): CSSProperties {
  return { '--a': `${angle}deg` } as CSSProperties;
}

export interface ActionBarProps {
  post: Post;
  variant?: 'timeline' | 'detail';
  onLike?: (post: Post) => void;
  onRepost?: (post: Post) => void;
  onQuote?: (post: Post) => void;
  onReply?: (post: Post) => void;
  onBookmark?: (post: Post) => void;
  onShare?: (post: Post) => void;
}

export function ActionBar({
  post,
  variant = 'timeline',
  onLike,
  onRepost,
  onQuote,
  onReply,
  onBookmark,
  onShare,
}: ActionBarProps) {
  const reduced = usePrefersReducedMotion();
  const repostTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [bursting, setBursting] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [copied, setCopied] = useState(false);

  const { likes, reposts, replies, views } = post.counts;
  const { liked, reposted, bookmarked } = post.viewer;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!menuPosition) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuPosition(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-repost-menu]') || target?.closest('[data-repost-trigger]')) return;
      setMenuPosition(null);
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [menuPosition]);

  const openRepostMenu = (event: ReactMouseEvent) => {
    stop(event);
    const rect = repostTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuHeight = 100;
    const bottomReserve = window.innerWidth < 768 ? 72 : 12;
    const maxBottom = window.innerHeight - bottomReserve;
    const top =
      rect.bottom + 6 + menuHeight > maxBottom
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    setMenuPosition({
      top,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
    });
  };

  const handleLike = (event: ReactMouseEvent) => {
    stop(event);
    const next = !liked;
    onLike?.(post);
    if (next && !reduced) setBursting(true);
  };

  const handleRepost = (event: ReactMouseEvent) => {
    stop(event);
    setMenuPosition(null);
    onRepost?.(post);
    if (!reduced) setSpinning(true);
  };

  const handleQuote = (event: ReactMouseEvent) => {
    stop(event);
    setMenuPosition(null);
    onQuote?.(post);
  };

  const handleShare = async (event: ReactMouseEvent) => {
    stop(event);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/post/${post.id}`);
      setCopied(true);
    } catch {
      // Clipboard blocked: the share handler still reports the post.
    }
    onShare?.(post);
  };

  return (
    <footer
      role="group"
      aria-label="Post actions"
      className={`mt-3 -ml-1 flex w-full min-w-0 items-center justify-between gap-0.5 sm:-ml-2 sm:gap-1 ${
        variant === 'detail' ? 'max-w-none' : 'max-w-[425px]'
      }`}
      onClick={stop}
      onPointerDown={stop}
    >
      <button
        type="button"
        className="act act--reply"
        aria-label={`Reply, ${EXACT.format(replies)} replies`}
        onClick={(event) => {
          stop(event);
          onReply?.(post);
        }}
      >
        <ReplyIcon className="act__icon" size={20} />
        {replies > 0 && (
          <span className="act__count">
            <Odometer value={replies} />
          </span>
        )}
      </button>

      <button
        ref={repostTriggerRef}
        type="button"
        data-repost-trigger=""
        className={`act act--repost${spinning ? ' is-spinning' : ''}`}
        data-active={reposted ? 'true' : 'false'}
        aria-label={`${reposted ? 'Undo repost' : 'Repost'}, ${EXACT.format(reposts)} reposts`}
        aria-haspopup="menu"
        aria-expanded={menuPosition !== null}
        aria-pressed={reposted}
        onClick={openRepostMenu}
        onAnimationEnd={(event) => {
          if (event.animationName === 'wren-repost-spin') setSpinning(false);
        }}
      >
        <RepostIcon className="act__icon" size={20} filled={reposted} />
        {reposts > 0 && (
          <span className="act__count">
            <Odometer value={reposts} />
          </span>
        )}
      </button>

      <button
        type="button"
        className={`act act--like${bursting ? ' is-bursting' : ''}`}
        data-active={liked ? 'true' : 'false'}
        aria-label={`${liked ? 'Unlike' : 'Like'}, ${EXACT.format(likes)} likes`}
        aria-pressed={liked}
        onClick={handleLike}
        onAnimationEnd={(event) => {
          if (event.animationName === 'wren-heart-pop') setBursting(false);
        }}
      >
        <span className="act__glyph">
          <HeartIcon className="act__icon" size={20} filled={liked} />
          {bursting && (
            <>
              <span className="act__ring" aria-hidden="true" />
              <span className="act__burst" aria-hidden="true">
                {BURST_ANGLES.map((angle) => (
                  <i key={angle} style={particleStyle(angle)} />
                ))}
              </span>
            </>
          )}
        </span>
        {likes > 0 && (
          <span className="act__count">
            <Odometer value={likes} />
          </span>
        )}
      </button>

      <span
        className="act act--views cursor-default"
        aria-label={`${EXACT.format(views)} views`}
        title={`${EXACT.format(views)} views`}
      >
        <ChartIcon className="act__icon" size={20} />
        {views > 0 && (
          <span className="act__count">
            <Odometer value={views} />
          </span>
        )}
      </span>

      <button
        type="button"
        className="act act--bookmark"
        data-active={bookmarked ? 'true' : 'false'}
        aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark'}
        aria-pressed={bookmarked}
        onClick={(event) => {
          stop(event);
          onBookmark?.(post);
        }}
      >
        <BookmarkIcon className="act__icon" size={20} filled={bookmarked} />
      </button>

      <button
        type="button"
        className="act act--share"
        aria-label={copied ? 'Link copied' : 'Share, copy link'}
        onClick={handleShare}
      >
        {copied ? (
          <CheckIcon className="act__icon" size={20} />
        ) : (
          <ShareIcon className="act__icon" size={20} />
        )}
      </button>

      {menuPosition &&
        createPortal(
          <div
            data-repost-menu=""
            role="menu"
            aria-label="Repost"
            className="popover rounded-lg border border-hairline bg-canvas p-1 shadow-popover"
            style={{
              position: 'fixed',
              top: menuPosition.top,
              left: menuPosition.left,
              width: MENU_WIDTH,
              zIndex: 40,
            }}
          >
            <button type="button" role="menuitem" className={MENU_ITEM} onClick={handleRepost}>
              <RepostIcon size={18} />
              {reposted ? 'Undo repost' : 'Repost'}
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM} onClick={handleQuote}>
              <QuoteIcon size={18} />
              Quote post
            </button>
          </div>,
          document.body,
        )}
    </footer>
  );
}
