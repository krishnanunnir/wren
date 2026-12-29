import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Id, Post, User } from '../../shared/types';
import { ApiRequestError, api } from '../lib/api';
import type { UserPostsResponse } from '../lib/api';
import { fetchSWR, getCached, invalidateCache, prefetchProfile } from '../lib/cache';
import { formatCompact } from '../lib/format';
import { Avatar } from '../components/Avatar';
import { Modal } from '../components/Modal';
import { BackIcon, CalendarIcon, CheckIcon, LinkIcon, MapPinIcon, VerifiedBadge } from '../components/Icons';
import { PostRow, applyOverrides } from './HomeView';
import type { PostActions, PostOverride } from './HomeView';

type ProfileTab = 'posts' | 'replies' | 'media' | 'likes';

const TABS: { id: ProfileTab; label: string }[] = [
  { id: 'posts', label: 'Posts' },
  { id: 'replies', label: 'Replies' },
  { id: 'media', label: 'Media' },
  { id: 'likes', label: 'Likes' },
];

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ProfileViewProps {
  handle: string;
  currentUser: User;
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onBack: () => void;
  onToast: (message: string, action?: ToastAction) => void;
  onUserChange: (user: User) => void;
}

function joinedLabel(epochMs: number): string {
  const date = new Date(epochMs);
  return `Joined ${date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`;
}

function safeWebsiteHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function ProfileView({
  handle,
  currentUser,
  overrides,
  actions,
  onNavigate,
  onBack,
  onToast,
  onUserChange,
}: ProfileViewProps) {
  const cachedProfile = getCached<UserPostsResponse>(`profile:${handle}:posts`);
  const [user, setUser] = useState<User | null>(() => cachedProfile?.user ?? null);
  const [items, setItems] = useState<Post[]>(() => cachedProfile?.items ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(() => cachedProfile?.nextCursor ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<ProfileTab>('posts');
  const [loading, setLoading] = useState(!cachedProfile);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [following, setFollowing] = useState(() => Boolean(cachedProfile?.user.isFollowing));
  const [hoverFollow, setHoverFollow] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState({ displayName: '', bio: '', location: '', website: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const tabCacheKey = `profile:${handle}:${tab}`;
    const hasCachedTab = Boolean(getCached(tabCacheKey));
    if (!hasCachedTab) setLoading(true);
    setError(null);
    setNotFound(false);

    const load = async (): Promise<void> => {
      if (tab === 'posts') {
        const res = await fetchSWR(tabCacheKey, () => api.getUser(handle), { ttlMs: 30_000 });
        if (cancelled) return;
        setUser(res.user);
        setItems(res.items ?? []);
        setNextCursor(res.nextCursor ?? null);
        setFollowing(Boolean(res.user.isFollowing));
      } else {
        const [profileRes, postsRes] = await Promise.all([
          fetchSWR(`profile:${handle}:posts`, () => api.getUser(handle), { ttlMs: 30_000 }),
          fetchSWR(tabCacheKey, () => api.getUserPosts(handle, tab), { ttlMs: 30_000 }),
        ]);
        if (cancelled) return;
        setUser(profileRes.user);
        setItems(postsRes.items ?? []);
        setNextCursor(postsRes.nextCursor ?? null);
        setFollowing(Boolean(profileRes.user.isFollowing));
      }
    };

    void load()
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 404) {
          setNotFound(true);
          setError('This account does not exist.');
        } else if (!hasCachedTab) {
          setError('Could not load this profile.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [handle, tab]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.getUserPosts(handle, tab, nextCursor);
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...res.items.filter((p) => !seen.has(p.id))];
      });
      setNextCursor(res.nextCursor ?? null);
    } catch {
      onToast('Could not load more posts.');
    } finally {
      setLoadingMore(false);
    }
  }, [handle, loadingMore, nextCursor, onToast, tab]);

  const merged = useMemo(() => applyOverrides(items, overrides), [items, overrides]);
  const isMe = Boolean(user && (user.isMe || user.handle === currentUser.handle));

  useEffect(() => {
    if (!editOpen || !user) return;
    setDraft({
      displayName: user.displayName,
      bio: user.bio,
      location: user.location,
      website: user.website,
    });
  }, [editOpen, user]);

  const toggleFollow = useCallback(async () => {
    if (!user) return;
    const next = !following;
    setFollowing(next);
    try {
      const res = await api.toggleFollow(user.handle, next);
      setUser({ ...res.user, isFollowing: res.viewer.isFollowing });
      setFollowing(res.viewer.isFollowing);
      onToast(next ? `Following @${user.handle}.` : `Unfollowed @${user.handle}.`);
    } catch {
      setFollowing(!next);
      onToast('Could not update that follow.');
    }
  }, [following, onToast, user]);

  const saveProfile = useCallback(async () => {
    if (!user) return;
    const prevUser = user;
    const optimistic: User = {
      ...user,
      displayName: draft.displayName.trim() || user.displayName,
      bio: draft.bio,
      location: draft.location,
      website: draft.website.trim(),
    };
    setUser(optimistic);
    onUserChange(optimistic);
    setEditOpen(false);
    setSaving(true);
    try {
      const updated = await api.updateMe({
        displayName: optimistic.displayName,
        bio: optimistic.bio,
        location: optimistic.location,
        website: optimistic.website,
      });
      setUser(updated);
      onUserChange(updated);
      invalidateCache(`profile:${user.handle}`);
      onToast('Profile updated.');
    } catch {
      setUser(prevUser);
      onUserChange(prevUser);
      onToast('Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }, [draft, onToast, onUserChange, user]);

  if (loading && !user) {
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
            className="-ml-2 flex h-9 w-9 items-center justify-center rounded-full text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
          >
            <BackIcon size={20} />
          </button>
          <div className="h-4 w-32 rounded bg-[var(--color-sunken)]" aria-hidden="true" />
        </header>
        <div className="h-[200px] bg-[var(--color-sunken)]" aria-hidden="true" />
        <div className="px-4 pt-3">
          <div className="h-24 w-24 rounded-full bg-[var(--color-soft)]" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (error || !user) {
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
            className="-ml-2 flex h-10 w-10 items-center justify-center rounded-full text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]"
          >
            <BackIcon size={20} />
          </button>
          <h1
            className="text-[20px] font-bold text-[var(--color-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Profile
          </h1>
        </header>
        <div className="px-6 py-16 text-center">
          <p className="font-display text-[20px] font-bold text-[var(--color-ink)]">
            {notFound ? 'This account does not exist' : error ?? 'Profile not found'}
          </p>
          <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
            {notFound ? `No Wren account matches @${handle}.` : 'Try again in a moment.'}
          </p>
          <a
            href="/home"
            onClick={(event) => {
              event.preventDefault();
              onNavigate('/home');
            }}
            className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-full bg-[var(--color-brand-solid)] px-5 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-brand-solid-hover)]"
          >
            Back to Home
          </a>
        </div>
      </div>
    );
  }

  const websiteHref = user.website ? safeWebsiteHref(user.website) : null;
  const meta: { key: string; icon: ReactNode; label: string; href?: string | null }[] = [];
  if (user.location) {
    meta.push({ key: 'location', icon: <MapPinIcon size={16} />, label: user.location });
  }
  if (user.website) {
    meta.push({
      key: 'website',
      icon: <LinkIcon size={16} />,
      label: user.website.replace(/^https?:\/\//, ''),
      href: websiteHref,
    });
  }
  meta.push({ key: 'joined', icon: <CalendarIcon size={16} />, label: joinedLabel(user.joinedAt) });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="field-card overflow-hidden">
        <header className="flex items-center gap-3 border-b border-hairline-soft px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="flex size-9 items-center justify-center rounded-[9px] text-ink transition-colors hover:bg-desk"
          >
            <BackIcon size={19} />
          </button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-[18px] font-bold leading-5 text-ink">
              {user.displayName}
            </h1>
            <p className="font-mono text-[11.5px] leading-4 tabular-nums text-ink-tertiary">
              {formatCompact(user.postsCount)} {user.postsCount === 1 ? 'post' : 'posts'}
            </p>
          </div>
        </header>

        <div
          style={{ background: user.bannerColor, height: 156 }}
          className="border-b border-hairline-soft"
          aria-hidden="true"
        />

        <div className="px-5">
          <div className="flex items-end justify-between">
            <div
              className="rounded-[22px] ring-4 ring-canvas"
              style={{ marginTop: -44, width: 88, height: 88 }}
            >
              <Avatar
                seed={user.avatarSeed}
                color={user.avatarColor}
                avatarUrl={user.avatarUrl}
                displayName={user.displayName}
                size={88}
              />
            </div>
            <div className="flex items-center gap-2 py-2.5">
              {isMe ? (
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="h-9 rounded-[9px] border border-hairline bg-desk px-4 text-[13.5px] font-semibold text-ink transition-colors hover:border-hairline-strong hover:bg-sunken"
                >
                  Edit profile
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void toggleFollow()}
                  onMouseEnter={() => setHoverFollow(true)}
                  onMouseLeave={() => setHoverFollow(false)}
                  className={
                    following
                      ? `h-9 rounded-[9px] border px-4 text-[13.5px] font-semibold transition-colors ${
                          hoverFollow
                            ? 'border-danger bg-danger-tint text-danger-ink'
                            : 'border-brand-ring bg-brand-tint text-brand-ink'
                        }`
                      : 'h-9 rounded-[9px] bg-brand-solid px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-brand-solid-hover'
                  }
                >
                  {following ? (hoverFollow ? 'Unfollow' : 'Following') : 'Follow'}
                </button>
              )}
            </div>
          </div>

          <div className="mt-1 pb-4">
            <div className="flex items-center gap-1.5">
              <h2 className="font-display text-[20px] font-bold leading-6 text-ink">{user.displayName}</h2>
              {user.verifiedType !== 'none' ? <VerifiedBadge type={user.verifiedType} size={17} /> : null}
            </div>
            <p className="font-mono text-[12.5px] leading-5 text-ink-tertiary">@{user.handle}</p>
            {user.bio ? (
              <p className="mt-2 whitespace-pre-line text-[15px] leading-5 text-ink">{user.bio}</p>
            ) : null}
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-4 text-ink-secondary">
              {meta.map((entry) => (
                <span key={entry.key} className="flex items-center gap-1">
                  <span className="text-ink-tertiary">{entry.icon}</span>
                  {entry.href ? (
                    <a
                      href={entry.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-ink hover:underline"
                    >
                      {entry.label}
                    </a>
                  ) : (
                    entry.label
                  )}
                </span>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-5 text-[14px] leading-5">
              <span className="tabular-nums text-ink-secondary">
                <strong className="font-bold text-ink">{formatCompact(user.followingCount)}</strong>{' '}
                Following
              </span>
              <span className="tabular-nums text-ink-secondary">
                <strong className="font-bold text-ink">{formatCompact(user.followersCount)}</strong>{' '}
                {user.followersCount === 1 ? 'Follower' : 'Followers'}
              </span>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Profile sections"
          className="flex gap-1 border-t border-hairline-soft bg-soft px-4 py-2"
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
                onMouseEnter={() => {
                  if (!active) prefetchProfile(handle, entry.id);
                }}
                onPointerDown={() => {
                  if (!active) prefetchProfile(handle, entry.id);
                }}
                className={
                  active
                    ? 'rounded-[8px] bg-canvas px-3.5 py-1.5 text-[13.5px] font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.05),0_0_0_1px_rgb(20_23_24/0.04)]'
                    : 'rounded-[8px] px-3.5 py-1.5 text-[13.5px] font-medium text-ink-secondary transition-colors hover:text-ink'
                }
              >
                {entry.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <p className="field-card px-4 py-8 text-center text-[14px] text-ink-secondary">Loading posts…</p>
      ) : merged.length ? (
        <div className="flex flex-col gap-3.5">
          {merged.map((post) => (
            <div key={post.id} data-feed-item="">
              <PostRow post={post} actions={actions} variant={tab === 'replies' ? 'reply' : 'feed'} />
            </div>
          ))}
          {nextCursor ? (
            <div className="py-2 text-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="rounded-[10px] border border-hairline bg-canvas px-5 py-2 text-[13.5px] font-semibold text-ink transition-colors hover:border-hairline-strong hover:bg-wash disabled:text-disabled-ink"
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="field-card px-6 py-14 text-center">
          <p className="font-display text-[15.5px] font-bold text-ink">
            {tab === 'likes'
              ? isMe
                ? 'Posts you like show up here'
                : 'Likes are private'
              : tab === 'media'
                ? 'No media yet'
                : tab === 'replies'
                  ? 'No replies yet'
                  : 'No posts yet'}
          </p>
          {isMe && tab === 'posts' ? (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="mt-4 rounded-[9px] bg-brand-solid px-4 py-2 text-[14px] font-semibold text-white hover:bg-brand-solid-hover"
            >
              Write your first post
            </button>
          ) : null}
        </div>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit profile">
        <div className="space-y-4 p-5 sm:p-6">
          {(
            [
              { key: 'displayName', label: 'Name', max: 50, multiline: false, placeholder: 'Your display name' },
              { key: 'bio', label: 'Bio', max: 160, multiline: true, placeholder: 'A short bio' },
              { key: 'location', label: 'Location', max: 30, multiline: false, placeholder: 'City, Country' },
              { key: 'website', label: 'Website', max: 100, multiline: false, placeholder: 'https://example.com' },
            ] as const
          ).map((field) => (
            <label key={field.key} className="block">
              <span className="mb-1.5 flex items-baseline justify-between text-[13px] font-semibold text-[var(--color-ink-secondary)]">
                <span>{field.label}</span>
                <span className="font-normal tabular-nums text-[var(--color-ink-tertiary)]">
                  {draft[field.key].length}/{field.max}
                </span>
              </span>
              {field.multiline ? (
                <textarea
                  value={draft[field.key]}
                  maxLength={field.max}
                  rows={3}
                  placeholder={field.placeholder}
                  onChange={(event) => setDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  className="w-full resize-none rounded-lg border border-[var(--color-hairline-strong)] px-3 py-2 text-[15px] leading-5 text-[var(--color-ink)] focus:border-[var(--color-brand)] focus:outline-none"
                />
              ) : (
                <input
                  data-autofocus={field.key === 'displayName' ? '' : undefined}
                  type={field.key === 'website' ? 'url' : 'text'}
                  value={draft[field.key]}
                  maxLength={field.max}
                  placeholder={field.placeholder}
                  onChange={(event) => setDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  className="w-full rounded-lg border border-[var(--color-hairline-strong)] px-3 py-2 text-[15px] text-[var(--color-ink)] focus:border-[var(--color-brand)] focus:outline-none"
                />
              )}
            </label>
          ))}
          <div className="flex justify-end gap-2 border-t border-[var(--color-hairline)] pt-4">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="min-h-[40px] rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveProfile()}
              disabled={saving || !draft.displayName.trim()}
              className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-ink)]"
            >
              {saving ? null : <CheckIcon size={16} />}
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
