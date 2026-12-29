import type { ComponentType } from 'react';
import type { AuthSession, User } from '../../shared/types';
import { loadShortcutsModal, prefetchRoute } from '../lib/cache';
import { Avatar } from './Avatar';
import {
  BellIcon,
  BookmarkIcon,
  ExploreIcon,
  HomeIcon,
  KeyboardIcon,
  PlusIcon,
  UserIcon,
  WrenMark,
} from './Icons';

export interface LeftNavProps {
  currentUser: User;
  authSession: AuthSession | null;
  activePath: string;
  unreadCount: number;
  onNavigate: (path: string) => void;
  onOpenCompose: () => void;
  onOpenShortcuts: () => void;
  onSignOut: () => void;
}

interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<{ size?: number }>;
}

const NAV_ITEMS: NavItem[] = [
  { path: '/home', label: 'Home', icon: HomeIcon },
  { path: '/explore', label: 'Explore', icon: ExploreIcon },
  { path: '/notifications', label: 'Notifications', icon: BellIcon },
  { path: '/bookmarks', label: 'Bookmarks', icon: BookmarkIcon },
];

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function LeftNav({
  currentUser,
  authSession,
  activePath,
  unreadCount,
  onNavigate,
  onOpenCompose,
  onOpenShortcuts,
  onSignOut,
}: LeftNavProps) {
  const profilePath = `/u/${currentUser.handle}`;

  const items: NavItem[] = [...NAV_ITEMS, { path: profilePath, label: 'Profile', icon: UserIcon }];

  const isActive = (path: string): boolean => {
    if (path === '/home') return activePath === '/' || activePath === '/home';
    if (path === profilePath) return activePath === path;
    return activePath === path || activePath.startsWith(`${path}/`);
  };

  const badge = unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : null;

  return (
    <>
      <aside className="sticky top-0 hidden h-dvh w-[76px] shrink-0 flex-col px-3 py-3 md:flex xl:w-[245px]">
        <button
          type="button"
          onClick={() => onNavigate('/home')}
          aria-label="Wren home"
          className="mb-2 flex h-[52px] items-center justify-center gap-2.5 rounded-pill px-2.5 transition-colors hover:bg-wash xl:justify-start"
        >
          <span className="text-brand">
            <WrenMark size={30} />
          </span>
          <span className="hidden font-display text-2xl font-bold tracking-[-0.03em] text-ink xl:inline">
            Wren
          </span>
        </button>

        <nav aria-label="Primary" className="flex flex-col gap-0.5">
          {items.map((item) => {
            const Icon = item.icon;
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
                className="flex h-[50px] items-center justify-center gap-4 rounded-pill px-3 text-ink transition-colors hover:bg-wash xl:justify-start"
              >
                <span className="relative grid shrink-0 place-items-center">
                  <Icon size={26} />
                  {notifications && badge && (
                    <span className="absolute -right-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-pill bg-brand-solid px-1.5 text-[11px] font-bold leading-none tabular-nums text-white">
                      {badge}
                    </span>
                  )}
                </span>
                <span
                  className={cx(
                    'hidden text-xl text-ink xl:inline',
                    active ? 'font-bold' : 'font-normal',
                  )}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={onOpenCompose}
          className="mt-4 hidden h-[52px] w-full items-center justify-center rounded-pill bg-brand-solid text-lg font-bold text-white transition-colors hover:bg-brand-solid-hover active:scale-[0.97] xl:flex"
        >
          Post
        </button>
        <button
          type="button"
          onClick={onOpenCompose}
          aria-label="Post"
          className="mx-auto mt-4 grid size-[52px] place-items-center rounded-full bg-brand-solid text-white transition-colors hover:bg-brand-solid-hover active:scale-[0.97] xl:hidden"
        >
          <PlusIcon size={24} />
        </button>

        <div className="mt-auto flex flex-col gap-1 pt-4">
          <button
            type="button"
            onClick={onOpenShortcuts}
            onMouseEnter={() => void loadShortcutsModal()}
            className="hidden h-10 items-center gap-2 rounded-pill px-3 text-sm text-ink-secondary transition-colors hover:bg-wash xl:flex"
          >
            <KeyboardIcon size={18} />
            <span>Shortcuts</span>
            <kbd className="ml-auto rounded-xs border border-hairline-strong bg-sunken px-1.5 py-0.5 font-sans text-[12px] font-semibold leading-none text-ink-secondary">
              ?
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => onNavigate(profilePath)}
            onMouseEnter={() => prefetchRoute(profilePath)}
            onPointerDown={() => prefetchRoute(profilePath)}
            aria-label={`${currentUser.displayName}, view profile`}
            className="flex h-16 items-center justify-center gap-2.5 rounded-pill px-2.5 text-left transition-colors hover:bg-wash xl:justify-start"
          >
            <Avatar
              seed={currentUser.handle}
              color={currentUser.avatarColor}
              avatarUrl={currentUser.avatarUrl}
              displayName={currentUser.displayName}
              size={40}
            />
            <span className="hidden min-w-0 text-left xl:block">
              <span className="block truncate text-base font-bold text-ink">
                {currentUser.displayName}
              </span>
              <span className="block truncate text-xs text-ink-secondary">
                @{currentUser.handle}
              </span>
            </span>
          </button>

          {authSession?.authenticated ? (
            <button
              type="button"
              onClick={onSignOut}
              className="hidden h-9 items-center justify-center rounded-pill border border-hairline px-3 text-xs font-semibold text-ink-secondary transition-colors hover:bg-wash hover:text-ink xl:flex"
            >
              Sign out
            </button>
          ) : authSession?.googleEnabled ? (
            <a
              href={`/api/auth/google?next=${encodeURIComponent(activePath || '/home')}`}
              className="hidden h-9 items-center justify-center rounded-pill border border-hairline-strong px-3 text-xs font-semibold text-ink transition-colors hover:bg-wash xl:flex"
            >
              Sign in with Google
            </a>
          ) : null}
        </div>
      </aside>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-10 flex h-14 items-stretch border-t border-hairline bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {[
          { path: '/home', label: 'Home', icon: HomeIcon },
          { path: '/explore', label: 'Explore', icon: ExploreIcon },
          { path: '/notifications', label: 'Notifications', icon: BellIcon },
          { path: '/bookmarks', label: 'Bookmarks', icon: BookmarkIcon },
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
              <span className={active ? 'text-ink' : 'text-ink-secondary'}>
                <Icon size={24} />
              </span>
              <span
                className={cx(
                  'text-[10px] leading-none',
                  active ? 'font-bold text-ink' : 'font-medium text-ink-tertiary',
                )}
              >
                {item.label}
              </span>
              {notifications && badge && (
                <span className="absolute right-[18%] top-1.5 grid h-4 min-w-4 place-items-center rounded-pill bg-brand-solid px-1 text-[10px] font-bold leading-none tabular-nums text-white">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={onOpenCompose}
        aria-label="Post"
        style={{ bottom: 'calc(56px + 16px + env(safe-area-inset-bottom))' }}
        className="fixed right-4 z-20 grid size-14 place-items-center rounded-full bg-brand-solid text-white shadow-pill transition-transform active:scale-95 md:hidden"
      >
        <PlusIcon size={26} />
      </button>
    </>
  );
}
