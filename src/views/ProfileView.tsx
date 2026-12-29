import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Id, Post, User } from '../../shared/types';
import { api } from '../lib/api';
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
  const [user, setUser] = useState<User | null>(null);
  const [items, setItems] = useState<Post[]>([]);
  const [tab, setTab] = useState<ProfileTab>('posts');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [hoverFollow, setHoverFollow] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState({ displayName: '', bio: '', location: '', website: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const load = async (): Promise<void> => {
      const [profileRes, postsRes] = await Promise.all([
        api.getUser(handle),
        api.getUserPosts(handle, tab),
      ]);
      if (cancelled) return;
      setUser(profileRes.user);
      setItems(postsRes.items ?? []);
      setFollowing(Boolean(profileRes.user.isFollowing));
    };

    void load()
      .catch(() => {
        if (!cancelled) setError('Could not load this profile.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [handle, tab]);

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
    setSaving(true);
    try {
      const updated = await api.updateMe({
        displayName: draft.displayName.trim() || user.displayName,
        bio: draft.bio,
        location: draft.location,
        website: draft.website,
      });
      setUser(updated);
      onUserChange(updated);
      setEditOpen(false);
      onToast('Profile updated.');
    } catch {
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
      <div className="px-6 py-16 text-center">
        <p className="text-[15px] font-semibold text-[var(--color-ink)]">{error ?? 'Profile not found'}</p>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="mt-3 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-brand-solid-hover)]"
        >
          Back to Home
        </button>
      </div>
    );
  }

  const meta: { key: string; icon: ReactNode; label: string }[] = [];
  if (user.location) {
    meta.push({ key: 'location', icon: <MapPinIcon size={16} />, label: user.location });
  }
  if (user.website) {
    meta.push({
      key: 'website',
      icon: <LinkIcon size={16} />,
      label: user.website.replace(/^https?:\/\//, ''),
    });
  }
  meta.push({ key: 'joined', icon: <CalendarIcon size={16} />, label: joinedLabel(user.joinedAt) });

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
        <div className="min-w-0">
          <h1
            className="truncate text-[20px] font-bold leading-6 text-[var(--color-ink)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {user.displayName}
          </h1>
          <p className="text-[13px] leading-4 tabular-nums text-[var(--color-ink-secondary)]">
            {formatCompact(user.postsCount)} posts
          </p>
        </div>
      </header>

      <div
        style={{ background: user.bannerColor, height: 200 }}
        className="border-b border-[var(--color-hairline)]"
        aria-hidden="true"
      />

      <div className="px-4">
        <div className="flex items-end justify-between">
          <div
            className="rounded-full ring-4 ring-white"
            style={{ marginTop: -48, width: 96, height: 96 }}
          >
            <Avatar
              seed={user.avatarSeed}
              color={user.avatarColor}
              avatarUrl={user.avatarUrl}
              displayName={user.displayName}
              size={96}
            />
          </div>
          <div className="flex items-center gap-2 py-2">
            {isMe ? (
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="rounded-full border border-[var(--color-hairline-strong)] px-4 py-1.5 text-[14px] font-semibold text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]"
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
                    ? `rounded-full border px-4 py-1.5 text-[14px] font-semibold transition-colors ${
                        hoverFollow
                          ? 'border-[var(--color-danger)] text-[var(--color-danger-ink)]'
                          : 'border-[var(--color-hairline-strong)] text-[var(--color-ink)]'
                      }`
                    : 'rounded-full bg-[var(--color-brand-solid)] px-4 py-1.5 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]'
                }
              >
                {following ? (hoverFollow ? 'Unfollow' : 'Following') : 'Follow'}
              </button>
            )}
          </div>
        </div>

        <div className="mt-1">
          <div className="flex items-center gap-1.5">
            <h2 className="text-[20px] font-bold leading-6 text-[var(--color-ink)]">{user.displayName}</h2>
            {user.verifiedType !== 'none' ? <VerifiedBadge type={user.verifiedType} size={18} /> : null}
          </div>
          <p className="text-[15px] leading-5 text-[var(--color-ink-secondary)]">@{user.handle}</p>
          {user.bio ? (
            <p className="mt-2 whitespace-pre-line text-[15px] leading-5 text-[var(--color-ink)]">{user.bio}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-4 text-[var(--color-ink-secondary)]">
            {meta.map((entry) => (
              <span key={entry.key} className="flex items-center gap-1">
                <span className="text-[var(--color-ink-secondary)]">{entry.icon}</span>
                {entry.label}
              </span>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-5 pb-3 text-[14px] leading-5">
            <span className="tabular-nums text-[var(--color-ink-secondary)]">
              <strong className="font-bold text-[var(--color-ink)]">{formatCompact(user.followingCount)}</strong>{' '}
              Following
            </span>
            <span className="tabular-nums text-[var(--color-ink-secondary)]">
              <strong className="font-bold text-[var(--color-ink)]">{formatCompact(user.followersCount)}</strong>{' '}
              Followers
            </span>
          </div>
        </div>
      </div>

      <nav
        className="sticky z-10 flex border-b border-[var(--color-hairline)] bg-white"
        style={{ top: 53 }}
        aria-label="Profile sections"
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
      </nav>

      {loading ? (
        <p className="px-4 py-8 text-center text-[14px] text-[var(--color-ink-secondary)]">Loading posts…</p>
      ) : merged.length ? (
        merged.map((post) => (
          <PostRow key={post.id} post={post} actions={actions} variant={tab === 'replies' ? 'reply' : 'feed'} />
        ))
      ) : (
        <div className="px-6 py-14 text-center">
          <p className="text-[15px] font-semibold text-[var(--color-ink)]">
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
              className="mt-3 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white hover:bg-[var(--color-brand-solid-hover)]"
            >
              Write your first post
            </button>
          ) : null}
        </div>
      )}

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit profile">
        <div className="space-y-4">
          {(
            [
              { key: 'displayName', label: 'Name', max: 50, multiline: false },
              { key: 'bio', label: 'Bio', max: 160, multiline: true },
              { key: 'location', label: 'Location', max: 30, multiline: false },
              { key: 'website', label: 'Website', max: 100, multiline: false },
            ] as const
          ).map((field) => (
            <label key={field.key} className="block">
              <span className="mb-1 block text-[13px] font-semibold text-[var(--color-ink-secondary)]">
                {field.label}
              </span>
              {field.multiline ? (
                <textarea
                  value={draft[field.key]}
                  maxLength={field.max}
                  rows={3}
                  onChange={(event) => setDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  className="w-full resize-none rounded-lg border border-[var(--color-hairline-strong)] px-3 py-2 text-[15px] leading-5 text-[var(--color-ink)] focus:border-[var(--color-brand)] focus:outline-none"
                />
              ) : (
                <input
                  value={draft[field.key]}
                  maxLength={field.max}
                  onChange={(event) => setDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  className="w-full rounded-lg border border-[var(--color-hairline-strong)] px-3 py-2 text-[15px] text-[var(--color-ink)] focus:border-[var(--color-brand)] focus:outline-none"
                />
              )}
            </label>
          ))}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void saveProfile()}
              disabled={saving || !draft.displayName.trim()}
              className="flex items-center gap-1.5 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)] disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-ink)]"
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
