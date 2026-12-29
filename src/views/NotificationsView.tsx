import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Id, Notification, User } from '../../shared/types';
import { api } from '../lib/api';
import type { NotificationsResponse } from '../lib/api';
import { fetchSWR, getCached, setCached } from '../lib/cache';
import { formatRelativeTime } from '../lib/format';
import { Avatar } from '../components/Avatar';
import {
  BellIcon,
  ChartIcon,
  HeartIcon,
  QuoteIcon,
  ReplyIcon,
  RepostIcon,
  UserIcon,
} from '../components/Icons';

type Filter = 'all' | 'replies' | 'mentions';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'replies', label: 'Replies' },
  { id: 'mentions', label: 'Mentions' },
];

interface TypeStyle {
  background: string;
  color: string;
  verb: string;
}

const TYPE_STYLES: Record<Notification['type'], TypeStyle> = {
  like: { background: 'var(--color-like-tint)', color: 'var(--color-like)', verb: 'liked your post' },
  repost: { background: 'var(--color-repost-tint)', color: 'var(--color-repost)', verb: 'reposted your post' },
  reply: { background: 'var(--color-brand-tint)', color: 'var(--color-brand)', verb: 'replied to your post' },
  follow: { background: 'var(--color-brand-tint)', color: 'var(--color-brand)', verb: 'followed you' },
  mention: { background: 'var(--color-brand-tint)', color: 'var(--color-brand)', verb: 'mentioned you' },
  quote: { background: 'var(--color-quote-tint)', color: 'var(--color-quote)', verb: 'quoted your post' },
  poll_ended: { background: 'var(--color-quote-tint)', color: 'var(--color-quote)', verb: 'your poll ended' },
};

function NotificationIcon({ type }: { type: Notification['type'] }) {
  switch (type) {
    case 'like':
      return <HeartIcon size={16} />;
    case 'repost':
      return <RepostIcon size={16} />;
    case 'reply':
      return <ReplyIcon size={16} />;
    case 'follow':
      return <UserIcon size={16} />;
    case 'mention':
      return <BellIcon size={16} />;
    case 'quote':
      return <QuoteIcon size={16} />;
    default:
      return <ChartIcon size={16} />;
  }
}

export interface NotificationsViewProps {
  currentUser: User;
  liveNotifications: Notification[];
  onOpenPost: (id: Id) => void;
  onOpenAuthor: (handle: string) => void;
  onUnreadChange: (count: number) => void;
  onNavigate: (path: string) => void;
}

function matchesFilter(item: Notification, filter: Filter, meHandle: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'replies') return item.type === 'reply' || item.type === 'quote';
  const haystack = `${item.postPreview ?? ''}`.toLowerCase();
  return item.type === 'mention' || haystack.includes(`@${meHandle.toLowerCase()}`);
}

export function NotificationsView({
  currentUser,
  liveNotifications,
  onOpenPost,
  onOpenAuthor,
  onUnreadChange,
  onNavigate,
}: NotificationsViewProps) {
  const cached = getCached<NotificationsResponse>('notifications');
  const [items, setItems] = useState<Notification[]>(() => cached?.items ?? []);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSWR('notifications', () => api.getNotifications(), { ttlMs: 10_000 })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        onUnreadChange(res.unreadCount);
        setError(null);
      })
      .catch(() => {
        if (!cancelled && !getCached('notifications')) setError('Could not load notifications.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onUnreadChange]);

  useEffect(() => {
    if (!liveNotifications.length) return;
    setItems((prev) => {
      const seen = new Set(prev.map((n) => n.id));
      const fresh = liveNotifications.filter((n) => !seen.has(n.id));
      if (!fresh.length) return prev;
      return [...fresh, ...prev];
    });
  }, [liveNotifications]);

  const unread = items.filter((item) => !item.read).length;

  const markAllRead = useCallback(async () => {
    setItems((prev) => {
      const next = prev.map((item) => ({ ...item, read: true }));
      setCached('notifications', { items: next, unreadCount: 0 });
      return next;
    });
    onUnreadChange(0);
    try {
      const res = await api.markNotificationsRead({ all: true });
      onUnreadChange(res.unreadCount);
    } catch {
      onUnreadChange(unread);
    }
  }, [onUnreadChange, unread]);

  const openNotification = useCallback(
    (item: Notification) => {
      setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, read: true } : entry)));
      if (!item.read) {
        void api.markNotificationsRead({ ids: [item.id] }).catch(() => undefined);
        onUnreadChange(Math.max(0, unread - 1));
      }
      if (item.postId !== null) onOpenPost(item.postId);
      else if (item.actor) onOpenAuthor(item.actor.handle);
      else onNavigate('/notifications');
    },
    [onNavigate, onOpenAuthor, onOpenPost, onUnreadChange, unread],
  );

  const visible = useMemo(
    () => items.filter((item) => matchesFilter(item, filter, currentUser.handle)),
    [currentUser.handle, filter, items],
  );

  return (
    <div className="pb-24 md:pb-6">
      <header
        className="sticky top-0 z-10 flex h-[53px] items-center gap-3 border-b border-[var(--color-hairline)] px-4"
        style={{ background: 'rgba(255, 255, 255, 0.88)', backdropFilter: 'blur(12px)' }}
      >
        <h1
          className="min-w-0 flex-1 truncate text-[20px] font-bold text-[var(--color-ink)]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Notifications
        </h1>
        <button
          type="button"
          onClick={() => void markAllRead()}
          disabled={unread === 0}
          className="min-h-[36px] shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold text-[var(--color-brand-ink)] transition-colors hover:bg-[var(--color-brand-tint)] disabled:text-[var(--color-disabled-ink)] disabled:hover:bg-transparent"
        >
          Mark all read
        </button>
      </header>

      <div
        role="tablist"
        aria-label="Notification filters"
        className="flex border-b border-[var(--color-hairline)]"
      >
        {FILTERS.map((entry) => {
          const active = filter === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(entry.id)}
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

      {loading ? (
        <div className="space-y-2 px-4 py-6" aria-hidden="true">
          <div className="h-3 w-24 rounded bg-[var(--color-sunken)]" />
          <div className="h-4 w-3/4 rounded bg-[var(--color-soft)]" />
          <div className="h-4 w-1/2 rounded bg-[var(--color-soft)]" />
        </div>
      ) : error ? (
        <p className="px-4 py-10 text-center text-[15px] text-[var(--color-ink-secondary)]">{error}</p>
      ) : !visible.length ? (
        <div className="px-6 py-16 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[var(--color-soft)] text-[var(--color-ink-secondary)]">
            <BellIcon size={28} />
          </span>
          <p className="mt-4 text-[15px] font-semibold text-[var(--color-ink)]">Nothing to see here yet</p>
          <p className="mx-auto mt-1 max-w-[320px] text-[14px] leading-5 text-[var(--color-ink-secondary)]">
            When people like, reply or follow, it shows up here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/explore')}
            className="mt-4 rounded-full bg-[var(--color-brand-solid)] px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]"
          >
            Find people to follow
          </button>
        </div>
      ) : (
        <ul>
          {visible.map((item) => {
            const style = TYPE_STYLES[item.type];
            const actor = item.actor;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => openNotification(item)}
                  className="flex w-full items-start gap-3 border-b border-[var(--color-hairline)] px-4 py-3 text-left transition-colors hover:bg-[var(--color-wash)]"
                  style={item.read ? undefined : { background: 'var(--color-brand-tint)' }}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                    style={{
                      background:
                        !item.read && style.background === 'var(--color-brand-tint)'
                          ? '#ffffff'
                          : style.background,
                      color: style.color,
                      boxShadow: !item.read ? '0 0 0 1px rgba(15, 112, 245, 0.14)' : undefined,
                    }}
                    aria-hidden="true"
                  >
                    <NotificationIcon type={item.type} />
                  </span>
                  <span className="min-w-0 flex-1">
                    {actor ? (
                      <span className="flex items-center gap-2">
                        <Avatar
                          seed={actor.avatarSeed}
                          color={actor.avatarColor}
                          avatarUrl={actor.avatarUrl}
                          displayName={actor.displayName}
                          size={24}
                        />
                        <span className="min-w-0 text-[15px] leading-5 text-[var(--color-ink)]">
                          <strong className="font-bold">{actor.displayName}</strong>
                          {` ${style.verb}`}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[15px] leading-5 text-[var(--color-ink)]">
                        {style.verb.charAt(0).toUpperCase() + style.verb.slice(1)}
                      </span>
                    )}
                    {item.postPreview ? (
                      <span className="mt-0.5 line-clamp-2 text-[15px] leading-5 text-[var(--color-ink-secondary)]">
                        {item.postPreview}
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="text-[13px] leading-4 tabular-nums text-[var(--color-ink-secondary)]">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                    {item.read ? null : (
                      <span className="h-2 w-2 rounded-full bg-[var(--color-brand)]" aria-label="Unread" />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
