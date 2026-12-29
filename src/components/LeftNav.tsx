import { useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import type { AuthSession, TrendItem, User } from '../../shared/types';
import { TOPIC_LIST } from '../../shared/topics';
import { loadShortcutsModal, prefetchExplore, prefetchProfile, prefetchRoute } from '../lib/cache';
import { Avatar } from './Avatar';
import {
  BellIcon,
  BookmarkIcon,
  CloseIcon,
  ExploreIcon,
  HomeIcon,
  KeyboardIcon,
  PlusIcon,
  SearchIcon,
  UserIcon,
  WrenMark,
} from './Icons';

export interface TopMastheadProps {
  currentUser: User;
  authSession: AuthSession | null;
  activePath: string;
  unreadCount: number;
  initialSearchQuery?: string;
  onNavigate: (path: string) => void;
  onSearch: (query: string) => void;
  onOpenCompose: () => void;
  onOpenShortcuts: () => void;
  onSignOut: () => void;
}

export interface LeftDeskSlipProps {
  activePath: string;
  activeTopic: string | null;
  trends: TrendItem[];
  pendingCount: number;
  onRevealPending: () => void;
  onSelectTopic: (topic: string | null) => void;
  onOpenShortcuts: () => void;
}

interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
}

const PRIMARY_TABS: NavItem[] = [
  { path: '/home', label: 'Home', icon: HomeIcon },
  { path: '/explore', label: 'Explore', icon: ExploreIcon },
  { path: '/notifications', label: 'Notifications', icon: BellIcon },
  { path: '/bookmarks', label: 'Bookmarks', icon: BookmarkIcon },
];

const TOPIC_DOT_COLORS: Record<string, string> = {
  ai: '#A35E0B',
  engineering: '#0E6B58',
  design: '#B83B32',
  startups: '#3E5C76',
  science: '#2D6A4F',
  culture: '#7C2D12',
  sports: '#B91C1C',
  markets: '#4B545C',
  cities: '#155E75',
  humor: '#9A5B00',
};

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function TopMasthead({
  currentUser,
  authSession,
  activePath,
  unreadCount,
  initialSearchQuery = '',
  onNavigate,
  onSearch,
  onOpenCompose,
  onOpenShortcuts,
  onSignOut,
}: TopMastheadProps) {
  const [query, setQuery] = useState(initialSearchQuery);
  const [menuOpen, setMenuOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setQuery(initialSearchQuery);
  }, [initialSearchQuery]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const profilePath = `/u/${currentUser.handle}`;

  const isActive = (path: string): boolean => {
    if (path === '/home') return activePath === '/' || activePath === '/home';
    if (path === profilePath) return activePath === path;
    return activePath === path || activePath.startsWith(`${path}/`);
  };

  const badge = unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : null;

  const submitSearch = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    onSearch(trimmed);
  };

  return (
    <>
      <header
        className="sticky top-0 z-30 h-[60px] w-full border-b border-hairline"
        style={{
          background: 'rgba(255, 255, 255, 0.9)',
          backdropFilter: 'blur(12px) saturate(160%)',
          WebkitBackdropFilter: 'blur(12px) saturate(160%)',
        }}
      >
        <div className="mx-auto grid h-full w-full max-w-[1280px] grid-cols-[auto_1fr_auto] items-center gap-3 px-3 sm:px-5 md:grid-cols-[1fr_auto_1fr] lg:px-9">
          {/* Brand mark */}
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => onNavigate('/home')}
              aria-label="Wren home"
              className="group flex items-center gap-2.5 rounded-md py-1 pr-2 text-left transition-opacity hover:opacity-90"
            >
              <span
                className="grid size-[30px] shrink-0 place-items-center rounded-[8px] text-white"
                style={{
                  background: 'linear-gradient(160deg, #117C66 0%, #0B5949 100%)',
                  boxShadow:
                    '0 1px 2px rgb(14 107 88 / 0.28), inset 0 1px 0 rgb(255 255 255 / 0.16)',
                }}
              >
                <WrenMark size={17} />
              </span>
              <span className="font-display text-[20px] font-extrabold tracking-[-0.035em] text-ink">
                Wren
              </span>
            </button>
          </div>

          {/* Center segmented navigation track (md+) */}
          <nav
            aria-label="Primary"
            className="hidden items-center gap-0.5 rounded-[11px] border border-hairline bg-desk p-1 md:inline-flex"
          >
            {PRIMARY_TABS.map((item) => {
              const active = isActive(item.path);
              const notifications = item.path === '/notifications';
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  onMouseEnter={() => prefetchRoute(item.path)}
                  onPointerDown={() => prefetchRoute(item.path)}
                  onFocus={() => prefetchRoute(item.path)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={
                    notifications && badge
                      ? `Notifications, ${unreadCount} unread`
                      : item.label
                  }
                  className={cx(
                    'inline-flex h-[32px] items-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-semibold transition-all duration-150',
                    active
                      ? 'bg-canvas text-ink shadow-[0_1px_2px_rgb(20_23_24/0.06),0_0_0_1px_rgb(20_23_24/0.04)]'
                      : 'text-ink-secondary hover:text-ink',
                  )}
                >
                  <span>{item.label}</span>
                  {notifications && badge && (
                    <span className="grid h-[18px] min-w-[18px] place-items-center rounded-pill bg-brand-solid px-1.5 font-mono text-[10.5px] font-semibold leading-none tabular-nums text-white">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Mobile middle spacer */}
          <div className="md:hidden" />

          {/* Right utility cluster */}
          <div className="flex items-center justify-end gap-2">
            {/* Desktop inline search */}
            <div className="hidden h-9 w-[200px] items-center gap-2 rounded-[10px] border border-hairline bg-desk px-2.5 transition-colors focus-within:border-brand focus-within:bg-canvas focus-within:ring-2 focus-within:ring-brand-tint lg:flex xl:w-[230px]">
              <span className="shrink-0 text-ink-tertiary">
                <SearchIcon size={15} />
              </span>
              <input
                ref={searchRef}
                data-rail-search=""
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitSearch();
                  } else if (event.key === 'Escape') {
                    setQuery('');
                    event.currentTarget.blur();
                  }
                }}
                placeholder="Search Wren"
                aria-label="Search Wren"
                className="h-full w-full min-w-0 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-tertiary"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="grid size-5 shrink-0 place-items-center rounded-sm text-ink-secondary hover:bg-sunken hover:text-ink"
                >
                  <CloseIcon size={13} />
                </button>
              ) : (
                <kbd className="shrink-0 rounded-[5px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] font-medium leading-none text-ink-secondary">
                  /
                </kbd>
              )}
            </div>

            {/* Compact search button for < lg */}
            <button
              type="button"
              onClick={() => onNavigate('/search')}
              aria-label="Search"
              className="grid size-9 place-items-center rounded-[10px] border border-hairline bg-desk text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink lg:hidden"
            >
              <SearchIcon size={17} />
            </button>

            {/* Ghost "+ New post" CTA (keeps primary solid pine reserved for inline Composer) */}
            <button
              type="button"
              onClick={onOpenCompose}
              className="hidden h-9 items-center gap-1.5 rounded-[10px] border border-hairline bg-canvas px-3 font-display text-[13.5px] font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.03)] transition-colors hover:border-hairline-strong hover:bg-wash active:scale-[0.98] md:inline-flex"
            >
              <PlusIcon size={15} />
              <span>New post</span>
            </button>

            {/* Profile avatar + account popover */}
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                onMouseEnter={() => prefetchProfile(currentUser.handle)}
                aria-label={`${currentUser.displayName}, account menu`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex items-center rounded-[9px] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                <Avatar
                  seed={currentUser.handle}
                  color={currentUser.avatarColor}
                  avatarUrl={currentUser.avatarUrl}
                  displayName={currentUser.displayName}
                  size={34}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Account"
                  className="popover absolute right-0 top-[42px] z-50 w-[220px] rounded-[12px] border border-hairline bg-canvas p-1.5 shadow-popover"
                >
                  <div className="border-b border-hairline-soft px-2.5 py-2">
                    <p className="truncate font-display text-[14px] font-bold text-ink">
                      {currentUser.displayName}
                    </p>
                    <p className="truncate font-mono text-[11.5px] text-ink-tertiary">
                      @{currentUser.handle}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate(profilePath);
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[14px] font-medium text-ink transition-colors hover:bg-wash"
                  >
                    <UserIcon size={16} />
                    <span>View profile</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenShortcuts();
                    }}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[14px] font-medium text-ink transition-colors hover:bg-wash"
                  >
                    <KeyboardIcon size={16} />
                    <span>Shortcuts</span>
                    <kbd className="ml-auto rounded border border-hairline bg-desk px-1.5 py-0.5 font-mono text-[10.5px] text-ink-secondary">
                      ?
                    </kbd>
                  </button>
                  {authSession?.authenticated ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                      className="mt-1 flex w-full items-center gap-2 border-t border-hairline-soft px-2.5 pt-2.5 pb-1.5 text-left text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-tint rounded-[8px]"
                    >
                      Sign out
                    </button>
                  ) : authSession?.googleEnabled ? (
                    <a
                      href={`/api/auth/google?next=${encodeURIComponent(activePath || '/home')}`}
                      className="mt-1 block w-full rounded-[8px] border-t border-hairline-soft px-2.5 pt-2.5 pb-1.5 text-left text-[14px] font-semibold text-brand-ink transition-colors hover:bg-brand-tint"
                    >
                      Sign in with Google
                    </a>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile bottom navigation bar */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-hairline bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {[
          ...PRIMARY_TABS,
          { path: profilePath, label: 'Profile', icon: UserIcon },
        ].map((item) => {
          const Icon = item.icon;
          const active = isActive(item.path);
          const notifications = item.path === '/notifications';
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => onNavigate(item.path)}
              onPointerDown={() => prefetchRoute(item.path)}
              aria-current={active ? 'page' : undefined}
              aria-label={
                notifications && unreadCount > 0
                  ? `Notifications, ${unreadCount} unread`
                  : item.label
              }
              className="relative flex flex-1 flex-col items-center justify-center gap-0.5"
            >
              <span className={active ? 'text-brand' : 'text-ink-secondary'}>
                <Icon size={22} />
              </span>
              <span
                className={cx(
                  'text-[10px] leading-none',
                  active ? 'font-bold text-brand-ink' : 'font-medium text-ink-tertiary',
                )}
              >
                {item.label}
              </span>
              {notifications && badge && (
                <span className="absolute right-[18%] top-1.5 grid h-4 min-w-4 place-items-center rounded-pill bg-brand-solid px-1 font-mono text-[10px] font-bold leading-none tabular-nums text-white">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Mobile floating compose action */}
      <button
        type="button"
        onClick={onOpenCompose}
        aria-label="New post"
        style={{ bottom: 'calc(56px + 16px + env(safe-area-inset-bottom))' }}
        className="fixed right-4 z-30 grid size-13 place-items-center rounded-[15px] bg-brand-solid text-white shadow-pill transition-transform active:scale-95 md:hidden"
      >
        <PlusIcon size={24} />
      </button>
    </>
  );
}

export function LeftDeskSlip({
  activePath,
  activeTopic,
  trends,
  pendingCount,
  onRevealPending,
  onSelectTopic,
  onOpenShortcuts,
}: LeftDeskSlipProps) {
  const countsByTopic = new Map<string, number>();
  for (const t of trends) {
    countsByTopic.set(t.topic, t.postsCount);
  }

  const isHomeAll = (activePath === '/' || activePath === '/home') && !activeTopic;
  const visibleTopics = TOPIC_LIST.slice(0, 6);

  return (
    <aside
      aria-label="Stream topics and shortcuts"
      className="sticky top-[84px] hidden w-[224px] shrink-0 flex-col gap-5 self-start xl:flex"
    >
      {pendingCount > 0 && (
        <button
          type="button"
          onClick={onRevealPending}
          className="animate-pill-in flex w-full items-center justify-between rounded-[12px] border border-brand-ring bg-brand-tint px-3 py-2.5 text-left transition-colors hover:bg-brand-tint-hover"
        >
          <span className="flex items-center gap-2 text-[13px] font-bold text-brand-ink">
            <span
              className="size-2 shrink-0 rounded-full bg-brand shadow-[0_0_0_3px_rgb(14_107_88/0.18)]"
              aria-hidden="true"
            />
            {pendingCount === 1 ? '1 new post' : `${pendingCount} new posts`}
          </span>
          <span className="font-mono text-[10.5px] font-semibold tracking-[0.04em] text-brand-ink">
            SHOW
          </span>
        </button>
      )}

      <div>
        <h2 className="mb-2 px-2 font-display text-[13px] font-bold text-ink-secondary">
          Topics
        </h2>
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => onSelectTopic(null)}
            className={cx(
              'flex w-full items-center justify-between rounded-[9px] px-2.5 py-1.5 text-left text-[14px] transition-colors',
              isHomeAll
                ? 'border border-hairline bg-canvas font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.03)]'
                : 'border border-transparent font-medium text-ink-secondary hover:bg-canvas/60 hover:text-ink',
            )}
          >
            <span className="flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              <span>All Stream</span>
            </span>
            <span className="font-mono text-[11px] text-ink-tertiary">live</span>
          </button>

          {visibleTopics.map((topic) => {
            const active = activeTopic === topic.slug;
            const count = countsByTopic.get(topic.slug);
            const dotColor = TOPIC_DOT_COLORS[topic.slug] ?? '#0E6B58';
            return (
              <button
                key={topic.slug}
                type="button"
                onClick={() => onSelectTopic(topic.slug)}
                onMouseEnter={() => prefetchExplore(topic.slug)}
                onPointerDown={() => prefetchExplore(topic.slug)}
                className={cx(
                  'flex w-full items-center justify-between rounded-[9px] px-2.5 py-1.5 text-left text-[14px] transition-colors',
                  active
                    ? 'border border-hairline bg-canvas font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.03)]'
                    : 'border border-transparent font-medium text-ink-secondary hover:bg-canvas/60 hover:text-ink',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ background: dotColor }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{topic.label}</span>
                </span>
                {count !== undefined && count > 0 && (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-tertiary">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenShortcuts}
        onMouseEnter={() => void loadShortcutsModal()}
        className="w-full rounded-[11px] border border-hairline bg-sunken px-3 py-2.5 text-left font-mono text-[10.5px] leading-[1.85] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink"
      >
        <span className="block">
          <strong className="font-semibold text-ink">J/K</strong> move ·{' '}
          <strong className="font-semibold text-ink">L</strong> like ·{' '}
          <strong className="font-semibold text-ink">R</strong> reply
        </span>
        <span className="block">
          <strong className="font-semibold text-ink">T</strong> repost ·{' '}
          <strong className="font-semibold text-ink">B</strong> save ·{' '}
          <strong className="font-semibold text-ink">N</strong> post
        </span>
      </button>
    </aside>
  );
}

export { TopMasthead as LeftNav };
