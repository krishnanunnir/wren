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
    <div className="field-card overflow-hidden">
      <header className="flex items-center justify-between gap-3 border-b border-hairline-soft px-5 py-3.5">
        <h1 className="min-w-0 truncate font-display text-[19px] font-bold text-ink">
          Notifications
        </h1>
        <button
          type="button"
          onClick={() => void markAllRead()}
          disabled={unread === 0}
          className="h-8 shrink-0 rounded-[8px] px-3 text-[13px] font-semibold text-brand-ink transition-colors hover:bg-brand-tint disabled:text-disabled-ink disabled:hover:bg-transparent"
        >
          Mark all read
        </button>
      </header>

      <div
        role="tablist"
        aria-label="Notification filters"
        className="flex gap-1 border-b border-hairline-soft bg-soft px-4 py-2"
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

      {loading ? (
        <div className="space-y-2.5 px-5 py-6" aria-hidden="true">
          <div className="skeleton h-3.5 w-24" />
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-4 w-1/2" />
        </div>
      ) : error ? (
        <p className="px-5 py-10 text-center text-[15px] text-ink-secondary">{error}</p>
      ) : !visible.length ? (
        <div className="px-6 py-16 text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-[14px] bg-desk text-ink-secondary">
            <BellIcon size={26} />
          </span>
          <p className="mt-4 font-display text-[16px] font-bold text-ink">Nothing to see here yet</p>
          <p className="mx-auto mt-1 max-w-[320px] text-[14px] leading-5 text-ink-secondary">
            When people like, reply or follow, it shows up here.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/explore')}
            className="mt-5 rounded-[9px] bg-brand-solid px-4 py-2 text-[14px] font-semibold text-white transition-colors hover:bg-brand-solid-hover"
          >
            Find people to follow
          </button>
        </div>
      ) : (
        <ul className="divide-y divide-hairline-soft">
          {visible.map((item) => {
            const style = TYPE_STYLES[item.type];
            const actor = item.actor;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => openNotification(item)}
                  className="flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors hover:bg-wash"
                  style={item.read ? undefined : { background: 'var(--color-brand-tint)' }}
                >
                  <span
                    className="flex size-8 shrink-0 items-center justify-center rounded-[9px]"
                    style={{
                      background:
                        !item.read && style.background === 'var(--color-brand-tint)'
                          ? '#ffffff'
                          : style.background,
                      color: style.color,
                      boxShadow: !item.read ? '0 0 0 1px rgba(14, 107, 88, 0.16)' : undefined,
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
                        <span className="min-w-0 text-[15px] leading-5 text-ink">
                          <strong className="font-display font-bold">{actor.displayName}</strong>
                          {` ${style.verb}`}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[15px] leading-5 text-ink">
                        {style.verb.charAt(0).toUpperCase() + style.verb.slice(1)}
                      </span>
                    )}
                    {item.postPreview ? (
                      <span className="mt-1 line-clamp-2 block text-[14.5px] leading-5 text-ink-secondary">
                        {item.postPreview}
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="font-mono text-[11.5px] leading-4 tabular-nums text-ink-tertiary">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                    {item.read ? null : (
                      <span className="h-2 w-2 rounded-full bg-brand" aria-label="Unread" />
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
