import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CreatePostRequest, Id, Post, ThreadResponse, User } from '../../shared/types';
import { api } from '../lib/api';
import { fetchSWR, getCached } from '../lib/cache';
import { formatCompact, formatFullDateTime } from '../lib/format';
import { Avatar } from '../components/Avatar';
import { Composer } from '../components/Composer';
import { BackIcon } from '../components/Icons';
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
      <div className="flex w-10 shrink-0 flex-col items-center">
        <button type="button" onClick={onOpen} aria-label={`Open ${post.author.displayName}'s post`}>
          <Avatar
            seed={post.author.avatarSeed}
            color={post.author.avatarColor}
            avatarUrl={post.author.avatarUrl}
            displayName={post.author.displayName}
            size={40}
          />
        </button>
        <span
          className="mt-1 w-[2px] flex-1 bg-[var(--color-hairline-strong)]"
          aria-hidden="true"
        />
      </div>
      <div className="min-w-0 flex-1 pb-3">
        <button type="button" onClick={onOpen} className="block w-full text-left">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-bold text-[var(--color-ink)]">
              {post.author.displayName}
            </span>
            <span className="truncate text-[15px] text-[var(--color-ink-secondary)]">
              @{post.author.handle}
            </span>
          </div>
          <span className="mt-0.5 line-clamp-3 text-[15px] leading-5 text-[var(--color-ink)]">
            {post.content}
          </span>
        </button>
      </div>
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
  const cacheKey = `thread:${postId}`;
  const cached = getCached<ThreadResponse>(cacheKey);
  const [data, setData] = useState<ThreadResponse | null>(() => cached);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [replies, setReplies] = useState<Post[]>(() => cached?.replies ?? []);

  useEffect(() => {
    let cancelled = false;
    if (!getCached<ThreadResponse>(cacheKey)) setLoading(true);
    setError(null);
    fetchSWR(cacheKey, () => api.getThread(postId), { ttlMs: 25_000 })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setReplies(res.replies);
      })
      .catch(() => {
        if (!cancelled && !getCached<ThreadResponse>(cacheKey)) {
          setError('This post is not available.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, postId]);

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
    <div className="flex flex-col gap-3.5">
      <header className="field-card flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="flex size-9 items-center justify-center rounded-[9px] text-ink transition-colors hover:bg-desk"
        >
          <BackIcon size={19} />
        </button>
        <h1 className="font-display text-[18px] font-bold text-ink">
          Thread
        </h1>
      </header>

      {loading ? (
        <div className="field-card space-y-3 p-5" aria-hidden="true">
          <div className="skeleton h-3.5 w-32" />
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-5/6" />
        </div>
      ) : error || !focal ? (
        <div className="field-card px-6 py-14 text-center">
          <p className="font-display text-[16px] font-bold text-ink">{error ?? 'Post not found'}</p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-4 rounded-[9px] bg-brand-solid px-4 py-2 text-[14px] font-semibold text-white hover:bg-brand-solid-hover"
          >
            Back to Home
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {ancestors.length > 0 && (
            <div className="field-card py-2">
              {ancestors.map((ancestor) => (
                <AncestorRow key={ancestor.id} post={ancestor} onOpen={() => actions.open(ancestor.id)} />
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <PostRow post={focal} actions={actions} variant="detail" />
            <div className="flex flex-wrap items-center justify-between gap-2 px-2 font-mono text-[12px] tabular-nums text-ink-tertiary">
              <span>
                {formatFullDateTime(focal.createdAt)} · {formatCompact(focal.counts.views)} views
              </span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  <strong className="font-semibold text-ink">{formatCompact(focal.counts.replies)}</strong> replies
                </span>
                <span>
                  <strong className="font-semibold text-ink">{formatCompact(focal.counts.reposts)}</strong> reposts
                </span>
                <span>
                  <strong className="font-semibold text-ink">{formatCompact(focal.counts.likes)}</strong> likes
                </span>
                <span>
                  <strong className="font-semibold text-ink">{formatCompact(focal.counts.bookmarks)}</strong> saved
                </span>
              </div>
            </div>
          </div>

          <div className="field-card overflow-hidden">
            <Composer
              currentUser={currentUser}
              replyTo={focal}
              hideEmbeddedReply
              onSubmit={submitReply}
              placeholder="Write a reply…"
            />
          </div>

          <div className="flex items-center justify-between px-1 pt-1">
            <h2 className="font-display text-[15px] font-bold text-ink">Replies</h2>
            <span className="font-mono text-[11.5px] text-ink-tertiary">Ranked by relevance</span>
          </div>

          {rankedReplies.length ? (
            <div className="flex flex-col gap-3">
              {rankedReplies.map((reply) => (
                <div key={reply.id} data-feed-item="">
                  <PostRow post={reply} actions={actions} variant="reply" />
                </div>
              ))}
            </div>
          ) : (
            <div className="field-card px-6 py-12 text-center">
              <p className="font-display text-[15px] font-bold text-ink">No replies yet</p>
              <p className="mt-1 text-[14px] text-ink-secondary">
                Be the first to add something worth reading.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
