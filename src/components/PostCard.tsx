import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Id, Post, SignalType, User } from '../../shared/types.ts';
import { TOPIC_MAP } from '../../shared/topics.ts';
import { useDwellTracker } from '../hooks/useDwellTracker';
import { prefetchProfile, prefetchThread } from '../lib/cache';
import type { PostToken } from '../lib/format';
import {
  estimateReadMs,
  formatCompact,
  formatFullDateTime,
  formatRelativeTime,
  parsePostTokens,
} from '../lib/format';
import { ActionBar } from './ActionBar';
import { Avatar } from './Avatar';
import { HoverCardTrigger } from './HoverCard';
import {
  CloseIcon,
  EyeOffIcon,
  HeartIcon,
  MoreIcon,
  ReplyIcon,
  RepostIcon,
  ShareIcon,
  SparklesIcon,
  TrashIcon,
  VerifiedBadge,
} from './Icons';
import {
  CodeCardView,
  CommunityNoteView,
  LinkCardView,
  MediaGrid,
  MediaLightbox,
} from './MediaRenderer';
import { PollCard } from './PollCard';

const MENU_WIDTH = 248;
const CLAMP_THRESHOLD = 480;
const LINK = 'text-brand-ink font-medium hover:underline';

const MENU_ITEM =
  'flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left font-sans text-[14px] font-medium';

// ---------- rich text ----------

function shortUrl(value: string): string {
  const clean = value.replace(/^https?:\/\//, '');
  return clean.length > 34 ? `${clean.slice(0, 33)}…` : clean;
}

function absoluteUrl(value: string): string {
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function renderToken(token: PostToken, index: number, onHashtagClick?: (tag: string) => void) {
  switch (token.type) {
    case 'hashtag': {
      const tag = token.value.replace(/^#/, '');
      return (
        <a
          key={index}
          href={`/t/${tag}`}
          className={LINK}
          onClick={(event) => {
            if (!onHashtagClick) return;
            event.preventDefault();
            event.stopPropagation();
            onHashtagClick(tag);
          }}
        >
          {token.value}
        </a>
      );
    }
    case 'mention':
      return (
        <a key={index} href={`/u/${token.value.replace(/^@/, '')}`} className={LINK}>
          {token.value}
        </a>
      );
    case 'url':
      return (
        <a
          key={index}
          href={absoluteUrl(token.value)}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          {shortUrl(token.value)}
        </a>
      );
    default:
      return <span key={index}>{token.value}</span>;
  }
}

// ---------- social context ----------

type EyebrowIconKind = 'repost' | 'like' | 'reply';

function eyebrowFor(post: Post): { label: string; icon: EyebrowIconKind } | null {
  if (post.repostedBy) {
    const who = post.repostedBy.isMe ? 'You' : `@${post.repostedBy.handle}`;
    return { label: `${who} reposted`, icon: 'repost' };
  }

  const proof = post.socialProof;
  if (!proof || proof.handles.length === 0) return null;

  const verb =
    proof.type === 'liked' ? 'Liked by' : proof.type === 'reposted' ? 'Reposted by' : 'Replied to by';
  const others = proof.count - proof.handles.length;

  let names = `@${proof.handles[0]}`;
  if (others > 0) {
    names += ` and ${others} ${others === 1 ? 'other' : 'others'}`;
  } else if (proof.handles.length > 1) {
    names += ` and @${proof.handles[1]}`;
  }

  return {
    label: `${verb} ${names}`,
    icon: proof.type === 'liked' ? 'like' : proof.type === 'reposted' ? 'repost' : 'reply',
  };
}

function EyebrowGlyph({ icon }: { icon: EyebrowIconKind }) {
  if (icon === 'like') {
    return (
      <span className="text-like">
        <HeartIcon size={13} />
      </span>
    );
  }
  if (icon === 'reply') {
    return (
      <span className="text-brand">
        <ReplyIcon size={13} />
      </span>
    );
  }
  return (
    <span className="text-repost">
      <RepostIcon size={13} />
    </span>
  );
}

function topicChipClass(slug: string): string {
  if (slug === 'ai' || slug === 'markets' || slug === 'humor') {
    return 'bg-ochre-tint text-ochre-ink';
  }
  if (slug === 'engineering' || slug === 'science' || slug === 'cities') {
    return 'bg-brand-tint text-brand-ink';
  }
  return 'bg-desk text-ink-secondary';
}

// ---------- quoted post (inset mineral block, not a heavy nested card) ----------

function QuotedPost({
  post,
  onOpen,
  onOpenMedia,
}: {
  post: Post;
  onOpen: () => void;
  onOpenMedia: (index: number) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('.media__tile')) return;
        event.stopPropagation();
        onOpen();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onOpen();
      }}
      className="mt-3 w-full cursor-pointer rounded-[11px] border border-hairline bg-soft px-3.5 py-3 text-left transition-colors duration-150 hover:bg-desk focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
        <Avatar
          seed={post.author.avatarSeed}
          color={post.author.avatarColor}
          avatarUrl={post.author.avatarUrl}
          displayName={post.author.displayName}
          size={20}
        />
        <span className="truncate font-display font-bold text-ink">{post.author.displayName}</span>
        {post.author.verifiedType !== 'none' && (
          <VerifiedBadge type={post.author.verifiedType === 'gold' ? 'gold' : 'blue'} size={14} />
        )}
        <span className="truncate font-mono text-[11.5px] text-ink-tertiary">
          @{post.author.handle}
        </span>
        <span aria-hidden="true" className="shrink-0 text-ink-tertiary">
          ·
        </span>
        <span className="shrink-0 font-mono text-[11.5px] text-ink-tertiary">
          {formatRelativeTime(post.createdAt)}
        </span>
      </div>

      <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-[14.5px] leading-[1.48] text-ink [overflow-wrap:anywhere]">
        {post.content}
      </p>

      {post.media && post.media.length > 0 && (
        <div onClick={(event) => event.stopPropagation()}>
          <MediaGrid items={post.media} onOpenLightbox={onOpenMedia} />
        </div>
      )}
    </div>
  );
}

// ---------- post card ----------

export interface PostCardProps {
  post: Post;
  isFocused?: boolean;
  showThreadLineTop?: boolean;
  showThreadLineBottom?: boolean;
  compact?: boolean;
  hideThreadLink?: boolean;
  onOpenThread?: (post: Post) => void;
  onOpenProfile?: (user: User) => void;
  onHashtagClick?: (tag: string) => void;
  onLike?: (post: Post) => void;
  onRepost?: (post: Post) => void;
  onQuote?: (post: Post) => void;
  onReply?: (post: Post) => void;
  onBookmark?: (post: Post) => void;
  onVote?: (post: Post, optionId: Id) => void;
  onFeedback?: (post: Post, type: SignalType) => void;
  onToggleFollow?: (user: User) => void;
  onDelete?: (post: Post) => void;
  onOpenLab?: (topic?: string) => void;
}

function PostCardImpl({
  post,
  isFocused = false,
  compact = false,
  onOpenThread,
  onOpenProfile,
  onHashtagClick,
  onLike,
  onRepost,
  onQuote,
  onReply,
  onBookmark,
  onVote,
  onFeedback,
  onToggleFollow,
  onDelete,
}: PostCardProps) {
  const articleRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [lightboxItems, setLightboxItems] = useState<NonNullable<Post['media']> | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [expanded, setExpanded] = useState(false);

  const hasMedia = Boolean(post.media && post.media.length > 0);
  const expectedReadMs = useMemo(
    () => estimateReadMs(post.content, hasMedia, post.codeCard !== null),
    [post.content, hasMedia, post.codeCard],
  );
  const tokens = useMemo(() => parsePostTokens(post.content), [post.content]);

  useDwellTracker(articleRef, {
    postId: post.id,
    authorId: post.author.id,
    topics: post.topics,
    expectedReadMs,
  });

  useEffect(() => {
    if (!menuPosition) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuPosition(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuPosition]);

  const eyebrow = eyebrowFor(post);
  const quotedPost = post.quotedPost;
  const clamped = post.content.length > CLAMP_THRESHOLD && !expanded;
  const primaryTopicSlug = post.topics[0];
  const primaryTopicMeta = primaryTopicSlug ? TOPIC_MAP.get(primaryTopicSlug) : undefined;

  const stop = (event: ReactMouseEvent) => event.stopPropagation();
  const openThread = () => onOpenThread?.(post);
  const openProfile = () => onOpenProfile?.(post.author);

  const openMenu = (event: ReactMouseEvent) => {
    stop(event);
    const rect = menuButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const itemCount =
      3 + (post.topics.length > 0 ? 1 : 0) + (post.author.isMe && onDelete ? 1 : 0);
    const menuHeight = itemCount * 40 + 16;
    const bottomReserve = window.innerWidth < 768 ? 72 : 12;
    const maxBottom = window.innerHeight - bottomReserve;
    const top =
      rect.bottom + 6 + menuHeight > maxBottom
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
    setMenuPosition({
      top,
      left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
    });
  };

  const copyLink = () => {
    void navigator.clipboard
      .writeText(`${window.location.origin}/post/${post.id}`)
      .catch(() => undefined);
  };

  const openMedia = (target: unknown) => {
    if (!post.media) return;
    setLightboxItems(post.media);
    setLightboxIndex(typeof target === 'number' ? target : 0);
  };

  const openQuotedMedia = (index: number) => {
    if (!quotedPost?.media) return;
    setLightboxItems(quotedPost.media);
    setLightboxIndex(index);
  };

  const handleArticleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (!onOpenThread) return;
    const target = event.target as HTMLElement;
    if (target.closest('a, button, input, textarea, select, [role="menu"], [role="dialog"]')) return;
    if (window.getSelection()?.toString()) return;
    onOpenThread(post);
  };

  const menuItems: {
    key: string;
    label: string;
    icon: ReactNode;
    danger?: boolean;
    onSelect: () => void;
  }[] = [
    {
      key: 'more',
      label: 'Show more like this',
      icon: <SparklesIcon size={17} />,
      onSelect: () => onFeedback?.(post, 'show_more_like_this'),
    },
    {
      key: 'less',
      label: 'Not interested',
      icon: <EyeOffIcon size={17} />,
      onSelect: () => onFeedback?.(post, 'not_interested'),
    },
  ];

  if (post.topics.length > 0) {
    menuItems.push({
      key: 'mute',
      label: `Mute topic #${post.topics[0]}`,
      icon: <CloseIcon size={17} />,
      onSelect: () => onFeedback?.(post, 'mute_topic'),
    });
  }

  menuItems.push({
    key: 'copy',
    label: 'Copy link',
    icon: <ShareIcon size={17} />,
    onSelect: copyLink,
  });

  if (post.author.isMe && onDelete) {
    menuItems.push({
      key: 'delete',
      label: 'Delete post',
      icon: <TrashIcon size={17} />,
      danger: true,
      onSelect: () => onDelete(post),
    });
  }

  const footerContext = (() => {
    const parts: string[] = [];
    if (post.counts.replies > 0) {
      parts.push(`${formatCompact(post.counts.replies)} ${post.counts.replies === 1 ? 'reply' : 'replies'}`);
    }
    if (post.counts.views > 0) {
      parts.push(`${formatCompact(post.counts.views)} views`);
    }
    return parts.join(' · ');
  })();

  return (
    <article
      ref={articleRef}
      data-post-id={post.id}
      tabIndex={-1}
      aria-labelledby={`${post.id}-author`}
      onClick={handleArticleClick}
      onPointerDown={() => {
        if (onOpenThread) prefetchThread(post.id);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
        openThread();
      }}
      className={`group/post field-card field-card--interactive relative cursor-pointer focus-visible:outline-2 focus-visible:outline-brand ${
        isFocused ? 'field-card--focused' : ''
      } ${compact ? 'px-4 py-3.5' : 'px-5 py-4 sm:px-[22px] sm:py-[18px]'}`}
    >
      {/* Top-header author strip (Studio Dispatch signature anatomy) */}
      <header className="mb-3 flex items-center justify-between gap-2 border-b border-hairline-soft pb-2.5">
        <HoverCardTrigger
          user={post.author}
          onNavigateProfile={onOpenProfile}
          onToggleFollow={onToggleFollow}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={(event) => {
                stop(event);
                openProfile();
              }}
              onMouseEnter={() => prefetchProfile(post.author.handle)}
              onPointerDown={() => prefetchProfile(post.author.handle)}
              aria-label={`Open ${post.author.displayName}'s profile`}
              className="shrink-0 rounded-[9px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Avatar
                seed={post.author.avatarSeed}
                color={post.author.avatarColor}
                avatarUrl={post.author.avatarUrl}
                displayName={post.author.displayName}
                size={compact ? 28 : 32}
              />
            </button>

            <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <button
                id={`${post.id}-author`}
                type="button"
                onClick={(event) => {
                  stop(event);
                  openProfile();
                }}
                onMouseEnter={() => prefetchProfile(post.author.handle)}
                onPointerDown={() => prefetchProfile(post.author.handle)}
                className="max-w-full truncate font-display text-[15px] font-bold leading-snug text-ink hover:underline"
              >
                {post.author.displayName}
              </button>
              {post.author.verifiedType !== 'none' && (
                <VerifiedBadge
                  type={post.author.verifiedType === 'gold' ? 'gold' : 'blue'}
                  size={15}
                />
              )}
              <span className="truncate font-mono text-[11.5px] text-ink-tertiary">
                @{post.author.handle}
              </span>
              <span aria-hidden="true" className="text-ink-tertiary">
                ·
              </span>
              <time
                dateTime={new Date(post.createdAt).toISOString()}
                title={formatFullDateTime(post.createdAt)}
                onClick={(event) => {
                  stop(event);
                  openThread();
                }}
                className="font-mono text-[11.5px] text-ink-tertiary hover:text-ink hover:underline"
              >
                {formatRelativeTime(post.createdAt)}
              </time>
            </div>
          </div>
        </HoverCardTrigger>

        <div className="flex shrink-0 items-center gap-1.5">
          {primaryTopicMeta && (
            <button
              type="button"
              onClick={(event) => {
                stop(event);
                onHashtagClick?.(primaryTopicMeta.slug);
              }}
              className={`rounded-pill px-2.5 py-0.5 text-[12px] font-semibold transition-opacity hover:opacity-85 ${topicChipClass(primaryTopicMeta.slug)}`}
            >
              {primaryTopicMeta.label}
            </button>
          )}
          <button
            ref={menuButtonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuPosition !== null}
            aria-label="Post menu"
            onClick={openMenu}
            onPointerDown={stop}
            className="inline-grid size-7 place-items-center rounded-[7px] text-ink-tertiary opacity-100 transition-colors hover:bg-desk hover:text-ink focus-visible:opacity-100 md:opacity-60 md:group-hover/post:opacity-100"
          >
            <MoreIcon size={16} />
          </button>
        </div>
      </header>

      {/* Body prose */}
      <div
        lang={post.language}
        className={`max-w-[62ch] whitespace-pre-wrap text-ink [overflow-wrap:anywhere] [text-wrap:pretty] ${
          compact ? 'text-[15px] leading-[1.5]' : 'text-[16px] leading-[1.56]'
        } ${clamped ? 'line-clamp-8' : ''}`}
      >
        {tokens.map((token, index) => renderToken(token, index, onHashtagClick))}
      </div>

      {post.content.length > CLAMP_THRESHOLD && (
        <button
          type="button"
          onClick={(event) => {
            stop(event);
            setExpanded((current) => !current);
          }}
          className="mt-1 text-[14px] font-semibold text-brand-ink hover:underline"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}

      {post.communityNote && <CommunityNoteView note={post.communityNote} />}

      {hasMedia && post.media && <MediaGrid items={post.media} onOpenLightbox={openMedia} />}

      {post.poll && <PollCard poll={post.poll} onVote={(optionId) => onVote?.(post, optionId)} />}

      {post.codeCard && <CodeCardView card={post.codeCard} />}

      {post.linkCard && <LinkCardView card={post.linkCard} />}

      {quotedPost && (
        <QuotedPost
          post={quotedPost}
          onOpen={() => onOpenThread?.(quotedPost)}
          onOpenMedia={openQuotedMedia}
        />
      )}

      {/* Card footer: social context left + tactile reaction rail right */}
      <footer className="mt-3.5 flex flex-col gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          {eyebrow ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] bg-desk px-2.5 py-1 text-[12.5px] font-medium text-ink-secondary">
              <EyebrowGlyph icon={eyebrow.icon} />
              <span className="truncate">{eyebrow.label}</span>
            </span>
          ) : footerContext ? (
            <span className="text-[12.5px] tabular-nums text-ink-tertiary">{footerContext}</span>
          ) : null}
        </div>

        <ActionBar
          post={post}
          variant={compact ? 'timeline' : 'detail'}
          onLike={onLike}
          onRepost={onRepost}
          onQuote={onQuote}
          onReply={onReply}
          onBookmark={onBookmark}
        />
      </footer>

      {lightboxItems && lightboxIndex !== null && (
        <MediaLightbox
          items={lightboxItems}
          index={lightboxIndex}
          onClose={() => {
            setLightboxIndex(null);
            setLightboxItems(null);
          }}
          onNavigate={(next) => setLightboxIndex(next)}
        />
      )}

      {menuPosition &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[39]"
              onClick={() => setMenuPosition(null)}
              onPointerDown={stop}
            />
            <div
              role="menu"
              aria-label="Post menu"
              className="popover rounded-[12px] border border-hairline bg-canvas p-1.5 shadow-popover"
              style={{
                position: 'fixed',
                top: menuPosition.top,
                left: menuPosition.left,
                width: MENU_WIDTH,
                zIndex: 40,
              }}
            >
              {menuItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    stop(event);
                    setMenuPosition(null);
                    item.onSelect();
                  }}
                  className={`${MENU_ITEM} ${
                    item.danger
                      ? 'text-danger-ink hover:bg-danger-tint'
                      : 'text-ink hover:bg-wash'
                  }`}
                >
                  <span className={item.danger ? 'text-danger-ink' : 'text-ink-secondary'}>
                    {item.icon}
                  </span>
                  {item.label}
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
    </article>
  );
}

export const PostCard = memo(PostCardImpl);
