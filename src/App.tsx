import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  AlgorithmProfile,
  AuthSession,
  BootstrapResponse,
  CreatePostRequest,
  FeedResponse,
  FeedTab,
  Id,
  Notification,
  Post,
  PostCounts,
  SignalEvent,
  SSEEvent,
  TrendItem,
  User,
  ViewerState,
} from '../shared/types';
import { TOPIC_MAP } from '../shared/topics';
import { api } from './lib/api';
import {
  invalidateCache,
  loadBookmarksView,
  loadExploreView,
  loadNotificationsView,
  loadProfileView,
  loadSearchView,
  loadShortcutsModal,
  loadThreadView,
  setCached,
  warmIdleRoutes,
} from './lib/cache';
import { Composer } from './components/Composer';
import { LeftDeskSlip, TopMasthead } from './components/LeftNav';
import { Modal } from './components/Modal';
import { RightRail } from './components/RightRail';
import { SignInView } from './components/SignInView';
import { ToastStack } from './components/Toast';
import type { ToastItem } from './components/Toast';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { HomeView } from './views/HomeView';
import type { PostActions, PostOverride } from './views/HomeView';

const BookmarksView = lazy(() => loadBookmarksView().then((m) => ({ default: m.BookmarksView })));
const ExploreView = lazy(() => loadExploreView().then((m) => ({ default: m.ExploreView })));
const NotificationsView = lazy(() =>
  loadNotificationsView().then((m) => ({ default: m.NotificationsView })),
);
const ProfileView = lazy(() => loadProfileView().then((m) => ({ default: m.ProfileView })));
const SearchView = lazy(() => loadSearchView().then((m) => ({ default: m.SearchView })));
const ThreadView = lazy(() => loadThreadView().then((m) => ({ default: m.ThreadView })));
const ShortcutsModal = lazy(() =>
  loadShortcutsModal().then((m) => ({ default: m.ShortcutsModal })),
);
const OnboardingView = lazy(() =>
  import('./components/OnboardingView').then((m) => ({ default: m.OnboardingView })),
);

declare global {
  interface Window {
    __WREN_BOOTSTRAP__?: BootstrapResponse;
  }
}

function clearSwAuthCache(): void {
  if (typeof window === 'undefined') return;
  if ('caches' in window) {
    void window.caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('wren-shell-')).map((k) => window.caches.delete(k)),
        ),
      )
      .catch(() => undefined);
  }
  navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_AUTH_CACHE' });
}

function consumeInlineBootstrap(): BootstrapResponse | null {
  if (typeof window === 'undefined') return null;
  let data: BootstrapResponse | null = null;
  if (window.__WREN_BOOTSTRAP__) {
    data = window.__WREN_BOOTSTRAP__;
    delete window.__WREN_BOOTSTRAP__;
  } else {
    const tag = document.getElementById('__wren_bootstrap');
    if (tag?.textContent) {
      try {
        data = JSON.parse(tag.textContent) as BootstrapResponse;
      } catch {
        data = null;
      }
      tag.remove();
    }
  }
  if (!data) return null;
  if (data.feed) setCached(`feed:${data.feed.tab}`, data.feed);
  if (data.explore) setCached('explore', data.explore);
  return data;
}

type Route =
  | { name: 'home' }
  | { name: 'explore'; topic: string | null }
  | { name: 'notifications' }
  | { name: 'bookmarks' }
  | { name: 'search'; query: string }
  | { name: 'thread'; postId: Id }
  | { name: 'profile'; handle: string }
  | { name: 'notFound'; path: string };

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ComposerState {
  open: boolean;
  replyTo: Post | null;
  quote: Post | null;
}

function parseRoute(): Route {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  if (path === '/' || path === '/home') return { name: 'home' };
  if (path === '/explore') return { name: 'explore', topic: params.get('topic') };
  if (path === '/notifications') return { name: 'notifications' };
  if (path === '/bookmarks') return { name: 'bookmarks' };
  if (path === '/algorithm' || path === '/lab') return { name: 'home' };
  if (path === '/search') return { name: 'search', query: params.get('q') ?? '' };
  const thread = /^\/post\/(\d+)$/.exec(path);
  if (thread) return { name: 'thread', postId: Number(thread[1]) };
  const profile = /^\/u\/([^/]+)$/.exec(path);
  if (profile) return { name: 'profile', handle: decodeURIComponent(profile[1]) };
  return { name: 'notFound', path };
}

function withOverride(
  prev: Map<Id, PostOverride>,
  postId: Id,
  patch: PostOverride,
): Map<Id, PostOverride> {
  const next = new Map(prev);
  next.set(postId, { ...prev.get(postId), ...patch });
  return next;
}

function topicName(post: Post): string {
  const slug = post.topics[0];
  if (!slug) return 'this topic';
  return TOPIC_MAP.get(slug)?.label ?? slug;
}

export default function App() {
  const inlineBootRef = useRef<BootstrapResponse | null | undefined>(undefined);
  if (inlineBootRef.current === undefined) {
    inlineBootRef.current = consumeInlineBootstrap();
  }
  const inlineBoot = inlineBootRef.current;

  const [route, setRoute] = useState<Route>(parseRoute);
  const [authSession, setAuthSession] = useState<AuthSession | null>(() => inlineBoot?.session ?? null);
  const [authError, setAuthError] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('auth_error');
  });
  const [currentUser, setCurrentUser] = useState<User | null>(() => inlineBoot?.session.user ?? null);
  const [initialFeed, setInitialFeed] = useState<FeedResponse | null>(() => inlineBoot?.feed ?? null);
  const [, setProfile] = useState<AlgorithmProfile | null>(() => inlineBoot?.profile ?? null);
  const [trends, setTrends] = useState<TrendItem[]>(() => inlineBoot?.explore?.trends ?? []);
  const [whoToFollow, setWhoToFollow] = useState<User[]>(() => inlineBoot?.whoToFollow ?? []);
  const [unreadCount, setUnreadCount] = useState(() => inlineBoot?.unreadCount ?? 0);
  const [simEnabled, setSimEnabled] = useState(() => inlineBoot?.profile?.settings.simEnabled ?? true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Map<Id, PostOverride>>(() => new Map());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [composer, setComposer] = useState<ComposerState>({ open: false, replyTo: null, quote: null });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [liveNotifications, setLiveNotifications] = useState<Notification[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [focusedPostId, setFocusedPostId] = useState<Id | null>(null);
  const [revealTick, setRevealTick] = useState(0);

  const pendingRef = useRef<Post[]>([]);
  const noticeRef = useRef<Notification[]>([]);
  const postCache = useRef(new Map<Id, Post>());
  const hadInlineBootRef = useRef(Boolean(inlineBoot));

  const pushToast = useCallback((message: string, action?: ToastAction) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [
      ...prev.slice(-2),
      { id, message, actionLabel: action?.label, onAction: action?.onClick },
    ]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    const target = path.startsWith('/') ? path : `/${path}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (current === target) return;
    const prevPath = window.location.pathname.replace(/\/+$/, '') || '/';
    // Save Home scroll position BEFORE scrolling to top (avoids saving 0 on unmount).
    if (prevPath === '/' || prevPath === '/home') {
      window.sessionStorage.setItem('wren:scroll:for_you', String(window.scrollY));
    }
    const samePage = window.location.pathname === target.split('?')[0];
    if (options?.replace) window.history.replaceState({}, '', target);
    else window.history.pushState({}, '', target);
    startTransition(() => {
      setRoute(parseRoute());
    });
    if (!samePage && !options?.replace) window.scrollTo({ top: 0 });
  }, []);

  const goBack = useCallback(() => {
    if (window.history.length > 1) window.history.back();
    else navigate('/home');
  }, [navigate]);

  useEffect(() => {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    if (path === '/algorithm' || path === '/lab') {
      window.history.replaceState({}, '', '/home');
      setRoute({ name: 'home' });
    }
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // ---------- boot (single round-trip) ----------
  const boot = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setBootError(null);
    try {
      const data = await api.getBootstrap();
      setAuthSession(data.session);

      if (!data.session.user) {
        clearSwAuthCache();
        setCurrentUser(null);
        setInitialFeed(null);
        return;
      }

      if (window.location.search.includes('auth_error=')) {
        const url = new URL(window.location.href);
        url.searchParams.delete('auth_error');
        window.history.replaceState({}, '', `${url.pathname}${url.search}`);
        setAuthError(null);
      }

      setCurrentUser(data.session.user);
      setInitialFeed(data.feed);
      if (data.feed) setCached('feed:for_you', data.feed);
      if (data.explore) setCached('explore', data.explore);
      setTrends(data.explore?.trends ?? []);
      setWhoToFollow(data.whoToFollow);
      setProfile(data.profile);
      setSimEnabled(data.profile?.settings.simEnabled ?? false);
      setUnreadCount(data.unreadCount);
    } catch {
      if (!opts?.silent) setBootError('Wren could not reach its API.');
    }
  }, []);

  const signOut = useCallback(async () => {
    clearSwAuthCache();
    try {
      await api.logout();
    } catch {
      // clear client state regardless
    }
    invalidateCache();
    pendingRef.current = [];
    noticeRef.current = [];
    setPendingCount(0);
    setLiveNotifications([]);
    setUnreadCount(0);
    setOverrides(new Map());
    setCurrentUser(null);
    await boot();
  }, [boot]);

  const handleOnboardingComplete = useCallback(
    (updatedUser: User) => {
      invalidateCache();
      setCurrentUser(updatedUser);
      setAuthSession((prev) => (prev ? { ...prev, user: updatedUser } : prev));
      void boot();
    },
    [boot],
  );

  useEffect(() => {
    if (hadInlineBootRef.current) {
      hadInlineBootRef.current = false;
      if (inlineBootRef.current?.session.user && window.location.search.includes('auth_error=')) {
        const url = new URL(window.location.href);
        url.searchParams.delete('auth_error');
        window.history.replaceState({}, '', `${url.pathname}${url.search}`);
        setAuthError(null);
      }
      // If this page was served instantly from the Service Worker shell cache,
      // silently revalidate fresh session/feed/notifications in the background.
      const staleMeta = document.querySelector('meta[name="wren-sw-stale"]');
      if (staleMeta) {
        staleMeta.remove();
        void boot({ silent: true });
      }
      return;
    }
    void boot();
  }, [boot]);

  const takePending = useCallback((): Post[] => {
    const buffered = pendingRef.current;
    if (!buffered.length) return [];
    pendingRef.current = [];
    setPendingCount(0);
    return buffered;
  }, []);

  // ---------- SSE (deferred past first paint so critical assets never contend) ----------
  useEffect(() => {
    if (!currentUser || currentUser.needsOnboarding) return;
    warmIdleRoutes();
    const meId = currentUser.id;
    let disconnect: (() => void) | null = null;
    const start = () => {
      disconnect = api.connectSSE((event: SSEEvent): void => {
        switch (event.type) {
          case 'hello':
            setSimEnabled(event.simEnabled);
            break;
          case 'post:new': {
            if (event.post.author.id === meId) break;
            const list = pendingRef.current;
            if (list.some((post) => post.id === event.post.id)) break;
            const next = [event.post, ...list].slice(0, 100);
            pendingRef.current = next;
            setPendingCount(next.length);
            break;
          }
          case 'engagement':
            setOverrides((prev) => withOverride(prev, event.postId, { counts: event.counts }));
            break;
          case 'notification':
            noticeRef.current = [event.notification, ...noticeRef.current].slice(0, 20);
            setLiveNotifications(noticeRef.current);
            if (!event.notification.read) setUnreadCount((count) => count + 1);
            break;
          case 'profile':
            setProfile(event.profile);
            setSimEnabled(event.profile.settings.simEnabled);
            break;
          case 'sim':
            setSimEnabled(event.enabled);
            break;
          default:
            break;
        }
      });
    };
    const timer = window.setTimeout(start, 100);
    return () => {
      window.clearTimeout(timer);
      disconnect?.();
    };
  }, [currentUser]);

  // ---------- composer ----------
  const openComposer = useCallback((options?: { replyTo?: Post | null; quote?: Post | null }) => {
    setComposer({ open: true, replyTo: options?.replyTo ?? null, quote: options?.quote ?? null });
  }, []);

  const closeComposer = useCallback(() => {
    setComposer({ open: false, replyTo: null, quote: null });
  }, []);

  const createPost = useCallback(async (request: CreatePostRequest): Promise<Post[]> => {
    const response = await api.createPost(request);
    invalidateCache('feed:');
    invalidateCache('profile:');
    invalidateCache('explore');
    if (request.replyToId) invalidateCache(`thread:${request.replyToId}`);
    return response.posts;
  }, []);

  // ---------- engagement ----------
  const toggleEngagement = useCallback(
    (post: Post, kind: 'like' | 'repost' | 'bookmark', explicitOn?: boolean) => {
      const viewerKey = kind === 'like' ? 'liked' : kind === 'repost' ? 'reposted' : 'bookmarked';
      const countKey = kind === 'like' ? 'likes' : kind === 'repost' ? 'reposts' : 'bookmarks';
      const on = explicitOn ?? !post.viewer[viewerKey];
      const delta = on === post.viewer[viewerKey] ? 0 : on ? 1 : -1;
      const nextViewer: ViewerState = { ...post.viewer, [viewerKey]: on };
      const nextCounts: PostCounts = {
        ...post.counts,
        [countKey]: Math.max(0, post.counts[countKey] + delta),
      };

      setOverrides((prev) => withOverride(prev, post.id, { counts: nextCounts, viewer: nextViewer }));
      api.queueSignal({
        type:
          kind === 'like'
            ? on
              ? 'like'
              : 'unlike'
            : kind === 'repost'
              ? on
                ? 'repost'
                : 'unrepost'
              : on
                ? 'bookmark'
                : 'unbookmark',
        postId: post.id,
        authorId: post.author.id,
        topics: post.topics,
      });

      const request =
        kind === 'like'
          ? api.toggleLike(post.id, on)
          : kind === 'repost'
            ? api.toggleRepost(post.id, on)
            : api.toggleBookmark(post.id, on);

      void request
        .then((result) => {
          setOverrides((prev) =>
            withOverride(prev, post.id, { counts: result.counts, viewer: result.viewer }),
          );
        })
        .catch(() => {
          setOverrides((prev) =>
            withOverride(prev, post.id, { counts: post.counts, viewer: post.viewer }),
          );
          pushToast('That action did not stick. Try again.');
        });
    },
    [pushToast],
  );

  const vote = useCallback(
    (post: Post, optionId: Id) => {
      const poll = post.poll;
      if (!poll || poll.ended) return;
      const previousChoice = poll.myOptionId;
      if (previousChoice === optionId) return;

      const options = poll.options.map((option) => {
        let votes = option.votesCount;
        if (option.id === optionId) votes += 1;
        if (option.id === previousChoice) votes = Math.max(0, votes - 1);
        return { ...option, votesCount: votes };
      });
      const totalVotes = options.reduce((sum, option) => sum + option.votesCount, 0) || 1;
      const optimistic = {
        ...poll,
        myOptionId: optionId,
        totalVotes,
        options: options.map((option) => ({
          ...option,
          percentage: Math.round((option.votesCount / totalVotes) * 100),
        })),
      };

      setOverrides((prev) => withOverride(prev, post.id, { poll: optimistic }));
      api.queueSignal({ type: 'vote', postId: post.id, topics: post.topics });

      void api
        .votePoll(post.id, optionId)
        .then((result) => {
          setOverrides((prev) => withOverride(prev, post.id, { poll: result.poll }));
        })
        .catch(() => {
          setOverrides((prev) => withOverride(prev, post.id, { poll }));
          pushToast('Your vote did not register.');
        });
    },
    [pushToast],
  );

  const sendSignal = useCallback(
    async (signal: SignalEvent, message?: string, action?: ToastAction) => {
      try {
        const response = await api.sendSignals([signal]);
        if (response?.profile) setProfile(response.profile);
      } catch {
        // Signals are best effort; the UI must not fail because of them.
      }
      if (message) pushToast(message, action);
    },
    [pushToast],
  );

  const follow = useCallback(
    async (handle: string) => {
      let prevState: boolean | undefined;
      setWhoToFollow((prev) =>
        prev.map((user) => {
          if (user.handle !== handle) return user;
          prevState = Boolean(user.isFollowing);
          return { ...user, isFollowing: !prevState };
        }),
      );
      try {
        const result = await api.toggleFollow(handle);
        const isFollowing = result.viewer?.isFollowing ?? Boolean(result.user?.isFollowing);
        setWhoToFollow((prev) =>
          prev.map((user) =>
            user.handle === handle
              ? { ...(result.user ?? user), isFollowing }
              : user,
          ),
        );
        invalidateCache(`profile:${handle}`);
        pushToast(isFollowing ? `Following @${handle}.` : `Unfollowed @${handle}.`);
      } catch {
        if (prevState !== undefined) {
          setWhoToFollow((prev) =>
            prev.map((user) => (user.handle === handle ? { ...user, isFollowing: prevState } : user)),
          );
        }
        pushToast('Could not update that follow.');
      }
    },
    [pushToast],
  );

  const toggleSim = useCallback(async () => {
    const next = !simEnabled;
    setSimEnabled(next);
    try {
      const updated = await api.updateAlgorithmSettings({ simEnabled: next });
      setProfile(updated);
      setSimEnabled(updated.settings.simEnabled);
    } catch {
      setSimEnabled(!next);
      pushToast('Could not change the simulation state.');
    }
  }, [pushToast, simEnabled]);

  const track = useCallback((post: Post) => {
    postCache.current.set(post.id, post);
  }, []);

  const actions: PostActions = useMemo(
    () => ({
      open: (id) => navigate(`/post/${id}`),
      author: (handle) => navigate(`/u/${handle}`),
      reply: (post) => openComposer({ replyTo: post }),
      quote: (post) => openComposer({ quote: post }),
      like: (post) => toggleEngagement(post, 'like'),
      repost: (post) => toggleEngagement(post, 'repost'),
      bookmark: (post, on) => toggleEngagement(post, 'bookmark', on),
      vote,
      remove: (post) => {
        setOverrides((prev) => withOverride(prev, post.id, { deleted: true }));
        void api
          .deletePost(post.id)
          .then(() => pushToast('Post deleted.'))
          .catch(() => {
            setOverrides((prev) => withOverride(prev, post.id, { deleted: false }));
            pushToast('Could not delete that post.');
          });
      },
      notInterested: (post) => {
        void sendSignal(
          { type: 'not_interested', postId: post.id, authorId: post.author.id, topics: post.topics },
          `You will see less ${topicName(post)}.`,
        );
      },
      more: (post) => {
        void sendSignal(
          {
            type: 'show_more_like_this',
            postId: post.id,
            authorId: post.author.id,
            topics: post.topics,
          },
          `More ${topicName(post)} in your feed.`,
        );
      },
      muteTopic: (post) => {
        const slug = post.topics[0];
        const label = topicName(post);
        void sendSignal(
          { type: 'mute_topic', postId: post.id, topics: post.topics },
          `Muted ${label}.`,
          slug
            ? {
                label: 'Undo',
                onClick: () => {
                  void api
                    .unmuteTopic(slug)
                    .then((updated) => {
                      setProfile(updated);
                      pushToast(`Unmuted ${label}.`);
                    })
                    .catch(() => pushToast(`Could not unmute ${label}.`));
                },
              }
            : undefined,
        );
      },
      follow: (handle) => void follow(handle),
      hashtag: (tag) => navigate(`/search?q=${encodeURIComponent(`#${tag}`)}`),
      openLab: () => navigate('/home'),
      track,
    }),
    [follow, navigate, openComposer, pushToast, sendSignal, toggleEngagement, track, vote],
  );

  // ---------- keyboard ----------
  const focusAdjacentPost = useCallback((direction: 1 | -1) => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-post-id]'));
    if (!nodes.length) return;
    const headerOffset = 78;
    let target: HTMLElement | undefined;
    if (direction === 1) {
      target = nodes.find((node) => node.getBoundingClientRect().top > headerOffset);
    } else {
      const above = nodes.filter((node) => node.getBoundingClientRect().top < headerOffset - 8);
      target = above[above.length - 1];
    }
    if (target) {
      const id = Number(target.getAttribute('data-post-id'));
      if (Number.isFinite(id)) setFocusedPostId(id);
      target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, []);

  const focusedPost = useCallback((): Post | null => {
    if (focusedPostId !== null) {
      const hit = postCache.current.get(focusedPostId);
      if (hit) return hit;
    }
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-post-id]'));
    if (!nodes.length) return null;
    const node = nodes.find((entry) => entry.getBoundingClientRect().bottom > 96) ?? nodes[0];
    const id = Number(node.getAttribute('data-post-id'));
    if (!Number.isFinite(id)) return null;
    return postCache.current.get(id) ?? null;
  }, [focusedPostId]);

  const shortcuts = {
    onNext: () => focusAdjacentPost(1),
    onPrev: () => focusAdjacentPost(-1),
    onLike: () => {
      const post = focusedPost();
      if (post) actions.like(post);
    },
    onRepost: () => {
      const post = focusedPost();
      if (post) actions.repost(post);
    },
    onReply: () => {
      const post = focusedPost();
      if (post) actions.reply(post);
    },
    onBookmark: () => {
      const post = focusedPost();
      if (post) actions.bookmark(post);
    },
    onCompose: () => openComposer(),
    onSearch: () => {
      const railInput = document.querySelector<HTMLInputElement>('[data-rail-search]');
      if (railInput && railInput.offsetParent !== null) {
        railInput.focus();
        railInput.select();
        return;
      }
      navigate('/search');
    },
    onHelp: () => setShortcutsOpen(true),
    onEscape: () => {
      setShortcutsOpen(false);
      closeComposer();
    },
    onGoHome: () => navigate('/home'),
    onGoExplore: () => navigate('/explore'),
    onGoNotifications: () => navigate('/notifications'),
    onGoBookmarks: () => navigate('/bookmarks'),
    disabled: composer.open || shortcutsOpen,
  };
  useKeyboardShortcuts(shortcuts);

  const submitFromModal = useCallback(
    async (request: CreatePostRequest) => {
      const payload: CreatePostRequest = { ...request };
      if (composer.replyTo) payload.replyToId = composer.replyTo.id;
      if (composer.quote) payload.quotePostId = composer.quote.id;
      await createPost(payload);
      closeComposer();
      pushToast(composer.replyTo ? 'Your reply is live.' : 'Your post is live.');
    },
    [closeComposer, composer.quote, composer.replyTo, createPost, pushToast],
  );

  // ---------- render ----------
  if (bootError) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-desk px-6">
        <div className="field-card max-w-[380px] p-7 text-center">
          <p className="font-display text-[20px] font-bold text-ink">
            Wren is not responding
          </p>
          <p className="mt-1.5 text-[14px] leading-5 text-ink-secondary">{bootError}</p>
          <button
            type="button"
            onClick={() => void boot()}
            className="mt-5 rounded-[10px] bg-brand-solid px-5 py-2 text-[14px] font-semibold text-white hover:bg-brand-solid-hover"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    if (authSession && !authSession.user) {
      const nextPath = `${window.location.pathname}${window.location.search.replace(/([?&])auth_error=[^&]*&?/, '$1').replace(/[?&]$/, '')}` || '/home';
      return (
        <SignInView
          googleEnabled={authSession.googleEnabled}
          authError={authError}
          nextPath={nextPath === '/' ? '/home' : nextPath}
          onAuthSuccess={() => {
            clearSwAuthCache();
            invalidateCache();
            void boot();
          }}
        />
      );
    }
    return (
      <div className="flex min-h-dvh items-center justify-center bg-desk">
        <div className="flex items-center gap-3 text-[14px] text-ink-secondary">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brand" aria-hidden="true" />
          Loading Wren…
        </div>
      </div>
    );
  }

  if (currentUser.needsOnboarding) {
    return (
      <Suspense fallback={<div className="min-h-dvh bg-desk" />}>
        <OnboardingView
          user={currentUser}
          onComplete={handleOnboardingComplete}
          onSignOut={() => void signOut()}
        />
      </Suspense>
    );
  }

  let content: ReactNode;
  switch (route.name) {
    case 'home':
      content = (
        <HomeView
          currentUser={currentUser}
          initialFeed={initialFeed}
          pendingCount={pendingCount}
          revealTick={revealTick}
          focusedPostId={focusedPostId}
          takePending={takePending}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onToast={pushToast}
          onCreatePost={createPost}
        />
      );
      break;
    case 'explore':
      content = (
        <ExploreView
          key={route.topic ?? 'all'}
          currentUser={currentUser}
          initialTopic={route.topic}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onToast={pushToast}
        />
      );
      break;
    case 'thread':
      content = (
        <ThreadView
          key={route.postId}
          currentUser={currentUser}
          postId={route.postId}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onBack={goBack}
          onToast={pushToast}
          onCreatePost={createPost}
        />
      );
      break;
    case 'notifications':
      content = (
        <NotificationsView
          currentUser={currentUser}
          liveNotifications={liveNotifications}
          onOpenPost={(id) => navigate(`/post/${id}`)}
          onOpenAuthor={(handle) => navigate(`/u/${handle}`)}
          onUnreadChange={setUnreadCount}
          onNavigate={navigate}
        />
      );
      break;
    case 'bookmarks':
      content = (
        <BookmarksView
          currentUser={currentUser}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onToast={pushToast}
        />
      );
      break;
    case 'profile':
      content = (
        <ProfileView
          key={route.handle}
          handle={route.handle}
          currentUser={currentUser}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onBack={goBack}
          onToast={pushToast}
          onUserChange={setCurrentUser}
        />
      );
      break;
    case 'search':
      content = (
        <SearchView
          currentUser={currentUser}
          query={route.query}
          onQueryChange={(query) => {
            const nextUrl = query ? `/search?q=${encodeURIComponent(query)}` : '/search';
            if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
              window.history.replaceState({}, '', nextUrl);
            }
          }}
          overrides={overrides}
          actions={actions}
          onNavigate={navigate}
          onBack={goBack}
          onToast={pushToast}
        />
      );
      break;
    default:
      content = (
        <div className="field-card px-6 py-16 text-center">
          <h1 className="font-display text-[20px] font-bold text-ink">
            This page does not exist
          </h1>
          <p className="mt-1 font-mono text-[13px] text-ink-secondary">{route.path}</p>
          <a
            href="/home"
            onClick={(event) => {
              event.preventDefault();
              navigate('/home');
            }}
            className="mt-5 inline-flex min-h-[38px] items-center justify-center rounded-[10px] bg-brand-solid px-5 py-2 text-[14px] font-semibold text-white hover:bg-brand-solid-hover"
          >
            Back to Home
          </a>
        </div>
      );
  }

  const composerExtras = {
    autoFocus: true,
    mode: 'modal' as const,
    onCancel: closeComposer,
    ...(composer.quote ? { quotePost: composer.quote } : {}),
  };

  const activeTopic = route.name === 'explore' ? route.topic : null;

  return (
    <div className="min-h-dvh bg-desk">
      <TopMasthead
        currentUser={currentUser}
        authSession={authSession}
        activePath={window.location.pathname}
        unreadCount={unreadCount}
        initialSearchQuery={route.name === 'search' ? route.query : ''}
        onNavigate={navigate}
        onSearch={(query) => navigate(`/search?q=${encodeURIComponent(query)}`)}
        onOpenCompose={() => openComposer()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onSignOut={() => void signOut()}
      />

      <div className="mx-auto flex w-full max-w-[1280px] items-start justify-center gap-7 px-3 pt-4 pb-20 sm:px-5 md:pt-6 lg:gap-8 lg:px-9 md:pb-10">
        <LeftDeskSlip
          activePath={window.location.pathname}
          activeTopic={activeTopic}
          trends={trends}
          pendingCount={pendingCount}
          onRevealPending={() => {
            if (route.name !== 'home') {
              navigate('/home');
            }
            setRevealTick((tick) => tick + 1);
          }}
          onSelectTopic={(topic) => {
            if (topic === null) navigate('/home');
            else navigate(`/explore?topic=${encodeURIComponent(topic)}`);
          }}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />

        <main className="w-full min-w-0 max-w-[680px] flex-1">
          <Suspense
            fallback={
              <div className="field-card space-y-3 p-5" aria-hidden="true">
                <div className="h-4 w-32 rounded bg-sunken" />
                <div className="h-3 w-full rounded bg-desk" />
                <div className="h-3 w-4/5 rounded bg-desk" />
              </div>
            }
          >
            {content}
          </Suspense>
        </main>

        <RightRail
          trends={trends}
          whoToFollow={whoToFollow}
          hideTrends={route.name === 'explore'}
          onNavigateTopic={(topic) => navigate(`/explore?topic=${encodeURIComponent(topic)}`)}
          onNavigateProfile={(handle) => navigate(`/u/${handle}`)}
          onToggleFollow={(user) => void follow(user.handle)}
        />
      </div>

      <Modal
        open={composer.open}
        onClose={closeComposer}
        title={composer.replyTo ? 'Reply' : composer.quote ? 'Quote post' : 'New post'}
      >
        <Composer
          currentUser={currentUser}
          replyTo={composer.replyTo}
          onSubmit={submitFromModal}
          {...composerExtras}
        />
      </Modal>

      {shortcutsOpen ? (
        <Suspense fallback={null}>
          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      ) : null}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {pendingCount > 0
          ? `${pendingCount} new posts available`
          : simEnabled
            ? 'Live network connected'
            : 'Live network paused'}
      </div>
    </div>
  );
}
