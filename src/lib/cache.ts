/**
 * Lightweight zero-dependency SWR cache + intent prefetcher (chunks + API data).
 * Enables 0ms instant route transitions while silently revalidating stale entries.
 */

import type { FeedTab, Id, Post, SearchResponse, User } from '../../shared/types';
import { api } from './api';
import type { UserTab } from './api';

interface CacheEntry<T> {
  data: T;
  at: number;
}

const DEFAULT_TTL_MS = 20_000;
const MAX_ENTRIES = 120;

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

export function getCached<T>(key: string): T | null {
  const entry = store.get(key);
  return entry ? (entry.data as T) : null;
}

export function isFresh(key: string, ttlMs = DEFAULT_TTL_MS): boolean {
  const entry = store.get(key);
  return Boolean(entry && Date.now() - entry.at < ttlMs);
}

export function setCached<T>(key: string, data: T): void {
  if (store.size >= MAX_ENTRIES && !store.has(key)) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, { data, at: Date.now() });
}

export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
}

/**
 * Fetches and caches `key`, deduplicating concurrent callers.
 * If `force` is false and the entry is still fresh within `ttlMs`, resolves immediately.
 */
export function fetchSWR<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { ttlMs?: number; force?: boolean },
): Promise<T> {
  const ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
  if (!options?.force && isFresh(key, ttlMs)) {
    const cached = getCached<T>(key);
    if (cached !== null) return Promise.resolve(cached);
  }
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = fetcher()
    .then((data) => {
      setCached(key, data);
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

/* -------------------------------------------------------------------------- */
/* Route chunk loaders (shared with React.lazy in App.tsx)                     */
/* -------------------------------------------------------------------------- */

export const loadExploreView = () => import('../views/ExploreView');
export const loadSearchView = () => import('../views/SearchView');
export const loadThreadView = () => import('../views/ThreadView');
export const loadNotificationsView = () => import('../views/NotificationsView');
export const loadBookmarksView = () => import('../views/BookmarksView');
export const loadProfileView = () => import('../views/ProfileView');
export const loadShortcutsModal = () => import('../components/ShortcutsModal');

/* -------------------------------------------------------------------------- */
/* Intent prefetching (JS chunk + API payload simultaneously)                  */
/* -------------------------------------------------------------------------- */

export function prefetchFeed(tab: FeedTab): void {
  void fetchSWR(`feed:${tab}`, () => api.getFeed({ tab })).catch(() => undefined);
}

export function prefetchExplore(topic?: string | null): void {
  void loadExploreView();
  void fetchSWR('explore', () => api.getExplore(), { ttlMs: 30_000 }).catch(() => undefined);
  if (topic) {
    void fetchSWR(`explore:topic:${topic}`, () =>
      api.getFeed({ tab: 'for_you', topic }),
    ).catch(() => undefined);
  }
}

export function prefetchNotifications(): void {
  void loadNotificationsView();
  void fetchSWR('notifications', () => api.getNotifications(), { ttlMs: 15_000 }).catch(
    () => undefined,
  );
}

export function prefetchBookmarks(): void {
  void loadBookmarksView();
  void fetchSWR('bookmarks', () => api.getBookmarks(), { ttlMs: 20_000 }).catch(() => undefined);
}

export function prefetchProfile(handle: string, tab: UserTab = 'posts'): void {
  void loadProfileView();
  const clean = handle.replace(/^@/, '');
  if (tab === 'posts') {
    void fetchSWR(`profile:${clean}:posts`, () => api.getUser(clean), { ttlMs: 30_000 }).catch(
      () => undefined,
    );
  } else {
    void fetchSWR(`profile:${clean}:${tab}`, () => api.getUserPosts(clean, tab), {
      ttlMs: 30_000,
    }).catch(() => undefined);
  }
}

export function prefetchThread(postId: Id): void {
  void loadThreadView();
  void fetchSWR(`thread:${postId}`, () => api.getThread(postId), { ttlMs: 25_000 }).catch(
    () => undefined,
  );
}

export function prefetchRoute(path: string): void {
  const [rawPath, rawSearch = ''] = path.split('?');
  const normalized = rawPath.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(rawSearch);

  if (normalized === '/' || normalized === '/home') {
    prefetchFeed(params.get('tab') === 'following' ? 'following' : 'for_you');
    return;
  }
  if (normalized === '/explore') {
    prefetchExplore(params.get('topic'));
    return;
  }
  if (normalized === '/notifications') {
    prefetchNotifications();
    return;
  }
  if (normalized === '/bookmarks') {
    prefetchBookmarks();
    return;
  }
  if (normalized === '/search') {
    void loadSearchView();
    return;
  }
  const threadMatch = /^\/post\/(\d+)$/.exec(normalized);
  if (threadMatch) {
    prefetchThread(Number(threadMatch[1]));
    return;
  }
  const profileMatch = /^\/u\/([^/]+)$/.exec(normalized);
  if (profileMatch) {
    prefetchProfile(decodeURIComponent(profileMatch[1]));
  }
}

/**
 * Instant 0ms local search over already-cached posts & users while server FTS runs.
 */
export function searchLocalCache(
  query: string,
  tab: 'top' | 'latest' | 'people' | 'media',
): SearchResponse | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  const cleanUser = needle.replace(/^@/, '');
  const isTag = needle.startsWith('#');
  const tagSlug = isTag ? needle.slice(1) : null;

  const seenPosts = new Map<Id, Post>();
  const seenUsers = new Map<string, User>();

  const collectPost = (post: Post) => {
    if (!seenPosts.has(post.id)) seenPosts.set(post.id, post);
    if (!seenUsers.has(post.author.handle)) seenUsers.set(post.author.handle, post.author);
    if (post.quotedPost) collectPost(post.quotedPost);
  };

  for (const [key, entry] of store.entries()) {
    const val = entry.data as Record<string, unknown> | null;
    if (!val || typeof val !== 'object') continue;
    if (Array.isArray(val.items)) {
      for (const item of val.items) {
        if (item && typeof item === 'object' && 'content' in item && 'author' in item) {
          collectPost(item as Post);
        }
      }
    }
    if (key.startsWith('profile:') && val.user && typeof val.user === 'object') {
      const u = val.user as User;
      seenUsers.set(u.handle, u);
    }
    if (key.startsWith('thread:') && val.focal && typeof val.focal === 'object') {
      collectPost(val.focal as Post);
      if (Array.isArray(val.replies)) {
        for (const r of val.replies as Post[]) collectPost(r);
      }
    }
  }

  const matchedUsers = isTag
    ? []
    : [...seenUsers.values()].filter(
        (u) =>
          u.handle.toLowerCase().includes(cleanUser) ||
          u.displayName.toLowerCase().includes(cleanUser),
      );

  const matchedPosts = [...seenPosts.values()].filter((p) => {
    if (tab === 'media' && (!p.media || p.media.length === 0)) return false;
    if (tagSlug) {
      return (
        p.content.toLowerCase().includes(`#${tagSlug}`) ||
        p.topics.some((t) => t.toLowerCase() === tagSlug)
      );
    }
    return (
      p.content.toLowerCase().includes(needle) ||
      p.author.handle.toLowerCase().includes(cleanUser) ||
      p.author.displayName.toLowerCase().includes(cleanUser)
    );
  });

  if (tab === 'latest' || tab === 'media') {
    matchedPosts.sort((a, b) => b.createdAt - a.createdAt);
  } else {
    matchedPosts.sort((a, b) => b.counts.likes - a.counts.likes);
  }

  if (tab === 'people') {
    if (matchedUsers.length === 0) return null;
    return { tab, query, posts: [], people: matchedUsers.slice(0, 10), nextCursor: null };
  }
  if (matchedPosts.length === 0 && matchedUsers.length === 0) return null;
  return {
    tab,
    query,
    posts: matchedPosts.slice(0, 15),
    people: tab === 'top' ? matchedUsers.slice(0, 3) : [],
    nextCursor: null,
  };
}

let routesWarmed = false;

/**
 * Warms the top 4 lazy route chunks during browser idle time so even first
 * click without hovering is 0ms. Respects Save-Data and slow 2G connections.
 */
export function warmIdleRoutes(): void {
  if (routesWarmed || typeof window === 'undefined') return;
  routesWarmed = true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
    return;
  }
  const run = () => {
    void loadExploreView();
    void loadNotificationsView();
    void loadProfileView();
    void loadThreadView();
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    globalThis.setTimeout(run, 1200);
  }
}
