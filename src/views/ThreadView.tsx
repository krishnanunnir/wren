import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CreatePostRequest, Id, Post, ThreadResponse, User } from '../../shared/types';
import { api } from '../lib/api';
import { formatCompact, formatFullDateTime } from '../lib/format';
import { Avatar } from '../components/Avatar';
import { Composer } from '../components/Composer';
import { BackIcon, SparklesIcon } from '../components/Icons';
import { PostRow, applyOverrides } from './HomeView';
import type { PostActions, PostOverride } from './HomeView';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ThreadViewProps {
  currentUser: User;
  postId: Id;
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onBack: () => void;
  onToast: (message: string, action?: ToastAction) => void;
  onCreatePost: (req: CreatePostRequest) => Promise<Post[]>;
}

function AncestorRow({ post, onOpen }: { post: Post; onOpen: () => void }) {
  return (
    <div className="flex gap-3 px-4 pt-3">
      <div className="flex w-9 shrink-0 flex-col items-center">
        <button type="button" onClick={onOpen} aria-label={`Open ${post.author.displayName}'s post`}>
          <Avatar
            seed={post.author.avatarSeed}
            color={post.author.avatarColor}
            avatarUrl={post.author.avatarUrl}
            displayName={post.author.displayName}
            size={36}
          />
        </button>
        <span
          className="mt-1 w-0.5 flex-1 rounded-full bg-[var(--color-hairline-strong)]"
          aria-hidden="true"
        />
      </div>
      <div className="min-w-0 flex-1 pb-4">
        <button type="button" onClick={onOpen} className="block w-full text-left">
          <div className="flex items-center gap-1.5">
            <span className="text-[15px] font-bold text-[var(--color-ink)]">{post.author.displayName}</span>
            <span className="text-[15px] text-[var(--color-ink-secondary)]">@{post.author.handle}</span>
          </div>
          <span className="mt-0.5 line-clamp-3 block text-[15px] leading-5 text-[var(--color-ink)]">
            {post.content}
          </span>
        </button>
      </div>
    </div>
  );
}

function WhyShownStrip({ post }: { post: Post }) {
  const why = post.whyShown;
  if (!why) return null;
  const reasons = [...why.reasons].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)).slice(0, 3);
  return (
    <div className="mx-4 mb-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-soft)] px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <SparklesIcon size={14} className="shrink-0 text-[var(--color-brand)]" />
        <p className="min-w-0 flex-1 text-[13px] font-semibold leading-4 text-[var(--color-ink)]">
          {why.headline}
        </p>
        <span className="font-mono text-[11px] tabular-nums text-[var(--color-ink-tertiary)]">
          {why.lane}
        </span>
      </div>
      <ul className="mt-2 space-y-1.5">
        {reasons.map((reason) => (
          <li key={reason.key} className="flex items-center gap-2">
            <span className="w-40 shrink-0 truncate text-[12px] text-[var(--color-ink-secondary)]">
              {reason.label}
            </span>
            <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--color-sunken)]">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${Math.min(100, Math.abs(reason.pct))}%`,
                  background:
                    reason.contribution < 0 ? 'var(--color-danger)' : 'var(--color-brand)',
                }}
              />
            </span>
            <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
              {reason.contribution > 0 ? '+' : ''}
              {reason.contribution.toFixed(2)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ThreadView({
  currentUser,
  postId,
  overrides,
  actions,
  onNavigate,
  onBack,
  onToast,
  onCreatePost,
}: ThreadViewProps) {
  const [data, setData] = useState<ThreadResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [replies, setReplies] = useState<Post[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getThread(postId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setReplies(res.replies);
      })
      .catch(() => {
        if (!cancelled) setError('This post is not available.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [postId]);

  const focal = useMemo(() => {
    if (!data) return null;
    const [merged] = applyOverrides([data.focal], overrides);
    return merged ?? null;
  }, [data, overrides]);

  const ancestors = useMemo(() => applyOverrides(data?.ancestors ?? [], overrides), [data, overrides]);
  const rankedReplies = useMemo(() => applyOverrides(replies, overrides), [replies, overrides]);

  const submitReply = useCallback(
    async (req: CreatePostRequest) => {
      if (!focal) return;
      const created = await onCreatePost({ ...req, replyToId: focal.id });
      if (created.length) {
        setReplies((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          return [...created.filter((p) => !seen.has(p.id)), ...prev];
        });
      }
      onToast('Your reply is live.');
    },
    [focal, onCreatePost, onToast],
  );

  return (
    <div>
      <header
        className="sticky top-0 z-10 flex h-[53px] items-center gap-6 border-b border-[var(--color-hairline)] px-4"
        style={{ background: 'rgba(255, 255, 255, 0.88)', backdropFilter: 'blur(12px)' }}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]"
        >
          <BackIcon size={20} />
        </button>
        <h1 className="text-[20px] font-bold text-[var(--color-ink)]" style={{ fontFamily: 'var(--font-display)' }}>
          Post
        </h1>
      </header>

      {loading ? (
        <div className="px-4 py-6" aria-hidden="true">
          <div className="h-3 w-32 rounded bg-[var(--color-sunken)]" />
          <div className="mt-4 h-4 w-full rounded bg-[var(--color-soft)]" />
          <div className="mt-2 h-4 w-5/6 rounded bg-[var(--color-soft)]" />
        </div>
      ) : error || !focal ? (
        <div className="px-6 py-14 text-center">
          <p className="text-[15px] font-semibold text-[var(--color-ink)]">{error ?? 'Post not found'}</p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-3 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-brand-solid-hover)]"
          >
            Back to Home
          </button>
        </div>
      ) : (
        <div>
          {ancestors.map((ancestor) => (
            <AncestorRow key={ancestor.id} post={ancestor} onOpen={() => actions.open(ancestor.id)} />
          ))}

          <div className="border-b border-[var(--color-hairline)]">
            <div className="pt-3">
              <PostRow post={focal} actions={actions} variant="detail" />
            </div>
            <div className="px-4">
              <p className="text-[13px] leading-4 tabular-nums text-[var(--color-ink-secondary)]">
                {formatFullDateTime(focal.createdAt)}
                <span>{` · ${formatCompact(focal.counts.views)} Views`}</span>
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[var(--color-hairline)] py-3 text-[13px] tabular-nums text-[var(--color-ink-secondary)]">
                <span>
                  <strong className="font-semibold text-[var(--color-ink)]">
                    {formatCompact(focal.counts.replies)}
                  </strong>{' '}
                  Replies
                </span>
                <span>
                  <strong className="font-semibold text-[var(--color-ink)]">
                    {formatCompact(focal.counts.reposts)}
                  </strong>{' '}
                  Reposts
                </span>
                <span>
                  <strong className="font-semibold text-[var(--color-ink)]">
                    {formatCompact(focal.counts.likes)}
                  </strong>{' '}
                  Likes
                </span>
                <span>
                  <strong className="font-semibold text-[var(--color-ink)]">
                    {formatCompact(focal.counts.bookmarks)}
                  </strong>{' '}
                  Bookmarks
                </span>
              </div>
            </div>
          </div>

          <Composer
            currentUser={currentUser}
            replyTo={focal}
            onSubmit={submitReply}
            placeholder="Post your reply"
          />

          <div className="flex items-center justify-between border-b border-[var(--color-hairline)] px-4 py-2.5">
            <h2 className="text-[15px] font-bold text-[var(--color-ink)]">Replies</h2>
            <span className="text-[13px] text-[var(--color-ink-secondary)]">Ranked by relevance</span>
          </div>

          {rankedReplies.length ? (
            rankedReplies.map((reply) => <PostRow key={reply.id} post={reply} actions={actions} variant="reply" />)
          ) : (
            <div className="px-6 py-12 text-center">
              <p className="text-[15px] font-semibold text-[var(--color-ink)]">No replies yet</p>
              <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
                Be the first to add something worth reading.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
