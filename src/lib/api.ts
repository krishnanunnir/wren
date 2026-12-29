/**
 * Wren — API client.
 *
 * Three responsibilities:
 *  1. A typed, thin wrapper over the JSON endpoints in `architecture-spec.md §10`.
 *  2. A batched passive-signal queue. Implicit interest (dwell, skip, expand)
 *     is worthless if it costs a request per event, so events are buffered and
 *     flushed on a 2.5s timer, on batch overflow, and on `visibilitychange`.
 *     The hide path uses `sendBeacon` because a normal fetch is cancelled when
 *     the tab goes away.
 *  3. An auto-reconnecting `EventSource` helper.
 */

import type {
  AlgorithmProfile,
  AlgorithmSettings,
  ApiError,
  AuthSession,
  BootstrapResponse,
  CreatePostRequest,
  ExploreResponse,
  FeedResponse,
  FeedTab,
  Id,
  Notification,
  Poll,
  Post,
  PostCounts,
  SearchResponse,
  SignalEvent,
  SignalsResponse,
  SSEEvent,
  ThreadResponse,
  User,
  ViewerState,
} from '../../shared/types.ts';

const BASE = '/api';

/* -------------------------------------------------------------------------- */
/* errors                                                                      */
/* -------------------------------------------------------------------------- */

export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* transport                                                                   */
/* -------------------------------------------------------------------------- */

function qs(params: Record<string, string | number | null | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
  if (init?.body !== undefined && init.body !== null) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${BASE}${path}`, { ...init, headers });

  if (!res.ok) {
    let code = res.status === 404 ? 'not_found' : 'internal';
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as ApiError;
      if (body && typeof body.error?.message === 'string') {
        code = body.error.code ?? code;
        message = body.error.message;
      }
    } catch {
      // Non-JSON error body: keep the status-derived defaults.
    }
    throw new ApiRequestError(message, code, res.status);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>(path, signal ? { signal } : undefined);
}

function send<T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/* -------------------------------------------------------------------------- */
/* response shapes the shared types do not name                                */
/* -------------------------------------------------------------------------- */

export interface EngagementResponse {
  postId: Id;
  counts: PostCounts;
  viewer: ViewerState;
}

export interface VoteResponse {
  poll: Poll;
}

export interface CreatePostResponse {
  posts: Post[];
  reactionsScheduled: number;
}

export interface UserPostsResponse {
  user: User;
  items: Post[];
  nextCursor: string | null;
  pinnedPost: Post | null;
}

export type UserTab = 'posts' | 'replies' | 'media' | 'likes';

export interface FollowResponse {
  user: User;
  viewer: { isFollowing: boolean };
}

export interface WhoToFollowResponse {
  users: User[];
}

export interface NotificationsResponse {
  items: Notification[];
  unreadCount: number;
}

export interface HandleCheckResponse {
  available: boolean;
  normalized: string;
  reason?: string;
}

export interface OnboardingRequest {
  handle: string;
  displayName?: string;
  bio?: string;
}

export interface SignupRequest {
  email: string;
  handle: string;
  password: string;
  displayName?: string;
}

export interface LoginRequest {
  identifier: string;
  password: string;
}

export interface MePatch {
  handle?: string;
  displayName?: string;
  bio?: string;
  location?: string;
  website?: string;
  avatarSeed?: string;
  avatarColor?: string;
  bannerColor?: string;
}

/* -------------------------------------------------------------------------- */
/* signal queue                                                                */
/* -------------------------------------------------------------------------- */

/** Flush cadence. Four batches a minute is invisible; per-event is not. */
const SIGNAL_FLUSH_MS = 2500;
/** The server accepts 1–50 events per request. */
const SIGNAL_BATCH_MAX = 50;
/** Keep a failed batch around, but not forever. */
const SIGNAL_QUEUE_MAX = 200;

let signalQueue: SignalEvent[] = [];
let signalTimer: ReturnType<typeof setTimeout> | null = null;
let signalInFlight: Promise<SignalsResponse | null> | null = null;
let lifecycleBound = false;
let lastProfile: SignalsResponse | null = null;

function bodyOf(events: SignalEvent[]): string {
  return JSON.stringify({ events });
}

/**
 * Last-chance flush on hide. `sendBeacon` survives the page going away;
 * `keepalive` fetch is the fallback for browsers that reject the beacon.
 */
function flushNow(events: SignalEvent[]): void {
  if (events.length === 0) return;
  const payload = bodyOf(events);

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon(`${BASE}/signals`, blob)) return;
    } catch {
      // fall through to keepalive fetch
    }
  }

  void fetch(`${BASE}/signals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {
    // Nothing useful to do while unload is in progress.
  });
}

function bindLifecycle(): void {
  if (lifecycleBound) return;
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  lifecycleBound = true;

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    if (signalTimer !== null) {
      clearTimeout(signalTimer);
      signalTimer = null;
    }
    const batch = signalQueue.splice(0, SIGNAL_BATCH_MAX);
    flushNow(batch);
  });

  window.addEventListener('pagehide', () => {
    const batch = signalQueue.splice(0, SIGNAL_BATCH_MAX);
    flushNow(batch);
  });
}

/** Buffer one implicit signal. Never throws, never awaits. */
export function queueSignal(event: SignalEvent): void {
  bindLifecycle();
  signalQueue.push({ at: Date.now(), ...event });

  if (signalQueue.length > SIGNAL_QUEUE_MAX) {
    signalQueue = signalQueue.slice(-SIGNAL_QUEUE_MAX);
  }

  if (signalQueue.length >= SIGNAL_BATCH_MAX) {
    signalTimer ??= setTimeout(() => {
      signalTimer = null;
      void flushSignals();
    }, 0);
    return;
  }

  signalTimer ??= setTimeout(() => {
    signalTimer = null;
    void flushSignals();
  }, SIGNAL_FLUSH_MS);
}

/**
 * Send everything buffered. Returns the fresh profile so the UI can animate
 * the learning indicator with real numbers, or the last known profile when the
 * request fails (a dropped signal batch is not worth a toast).
 */
export async function flushSignals(): Promise<SignalsResponse | null> {
  if (signalTimer !== null) {
    clearTimeout(signalTimer);
    signalTimer = null;
  }
  if (signalInFlight) return signalInFlight;
  if (signalQueue.length === 0) return lastProfile;

  const batch = signalQueue.splice(0, SIGNAL_BATCH_MAX);

  signalInFlight = (async (): Promise<SignalsResponse | null> => {
    try {
      const result = await send<SignalsResponse>('POST', '/signals', { events: batch });
      lastProfile = result;
      return result;
    } catch {
      // Put the batch back at the front of the queue, deduped by size only.
      signalQueue = [...batch, ...signalQueue].slice(0, SIGNAL_QUEUE_MAX);
      return lastProfile;
    } finally {
      signalInFlight = null;
      // Anything queued while the request was in flight still has to go.
      if (signalQueue.length > 0 && signalTimer === null) {
        signalTimer = setTimeout(() => {
          signalTimer = null;
          void flushSignals();
        }, 0);
      }
    }
  })();

  return signalInFlight;
}

/** Bypass the buffer — used by the debug panel and by explicit actions. */
export async function sendSignals(events: SignalEvent[]): Promise<SignalsResponse> {
  const stamp = Date.now();
  const stamped = events.map((event) => ({ at: stamp, ...event }));
  let result: SignalsResponse | null = null;

  for (let i = 0; i < stamped.length; i += SIGNAL_BATCH_MAX) {
    result = await send<SignalsResponse>('POST', '/signals', {
      events: stamped.slice(i, i + SIGNAL_BATCH_MAX),
    });
  }

  if (!result) throw new ApiRequestError('No signals to send', 'bad_request', 400);
  lastProfile = result;
  return result;
}

/* -------------------------------------------------------------------------- */
/* SSE                                                                         */
/* -------------------------------------------------------------------------- */

const SSE_EVENTS = [
  'hello',
  'post:new',
  'engagement',
  'notification',
  'sim',
  'profile',
  'heartbeat',
] as const;

export type SSESubscriber = (event: SSEEvent) => void;

/**
 * `GET /api/stream`. EventSource reconnects on its own for transient drops,
 * but a server that answers 500 in a loop needs a real backoff, so every error
 * tears the source down and re-opens with exponential delay (500ms → 15s).
 * Returns the unsubscribe function.
 */
export function connectSSE(onEvent: SSESubscriber): () => void {
  if (typeof EventSource === 'undefined') return () => {};

  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let closed = false;

  const closeSource = (): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    source?.close();
    source = null;
  };

  const open = (): void => {
    if (closed || source) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    source = new EventSource(`${BASE}/stream`);

    source.onopen = () => {
      attempt = 0;
    };

    for (const name of SSE_EVENTS) {
      source.addEventListener(name, (event) => {
        const raw = (event as MessageEvent<string>).data;
        if (!raw) return;
        try {
          onEvent(JSON.parse(raw) as SSEEvent);
        } catch {
          // A malformed frame must never take the feed down.
        }
      });
    }

    source.onerror = () => {
      if (closed) return;
      closeSource();
      const base = Math.min(500 * 2 ** attempt, 15_000);
      const jitter = Math.round(base * (0.8 + Math.random() * 0.4));
      attempt += 1;
      retryTimer = setTimeout(open, jitter);
    };
  };

  const onVisibility = (): void => {
    if (closed) return;
    if (document.hidden) {
      hideTimer ??= setTimeout(() => {
        hideTimer = null;
        if (document.hidden) closeSource();
      }, 45_000);
      return;
    }
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (!source) open();
  };

  // Close on pagehide so browser bfcache stays eligible; reopen on pageshow.
  const onPageHide = (): void => {
    closeSource();
  };
  const onPageShow = (): void => {
    if (!closed && !source) open();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
  }

  open();

  return () => {
    closed = true;
    if (hideTimer !== null) clearTimeout(hideTimer);
    hideTimer = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    }
    closeSource();
  };
}

/* -------------------------------------------------------------------------- */
/* the client                                                                  */
/* -------------------------------------------------------------------------- */

function userPath(handle: string, tab: UserTab, cursor?: string | null): string {
  return `/users/${encodeURIComponent(handle)}/posts${qs({ tab, cursor })}`;
}

export const api = {
  /* ---------- auth & bootstrap ---------- */
  getAuthSession: (): Promise<AuthSession> => get<AuthSession>('/auth/session'),

  getBootstrap: (): Promise<BootstrapResponse> => get<BootstrapResponse>('/bootstrap'),

  checkHandle: (handle: string): Promise<HandleCheckResponse> =>
    get<HandleCheckResponse>(`/auth/check-handle${qs({ handle })}`),

  completeOnboarding: (body: OnboardingRequest): Promise<User> =>
    send<User>('POST', '/auth/onboarding', body),

  signup: (body: SignupRequest): Promise<{ user: User }> =>
    send<{ user: User }>('POST', '/auth/signup', body),

  login: (body: LoginRequest): Promise<{ user: User }> =>
    send<{ user: User }>('POST', '/auth/login', body),

  logout: (): Promise<{ ok: boolean }> => send<{ ok: boolean }>('POST', '/auth/logout', {}),

  /* ---------- viewer ---------- */
  getMe: (): Promise<User> => get<User>('/me'),

  updateMe: (patch: MePatch): Promise<User> => send<User>('PATCH', '/me', patch),

  /* ---------- feed ---------- */
  getFeed: (params?: {
    tab?: FeedTab;
    cursor?: string | null;
    limit?: number;
    topic?: string | null;
  }): Promise<FeedResponse> =>
    get<FeedResponse>(
      `/feed${qs({
        tab: params?.tab ?? 'for_you',
        cursor: params?.cursor ?? null,
        limit: params?.limit,
        topic: params?.topic ?? null,
      })}`,
    ),

  createPost: (body: CreatePostRequest): Promise<CreatePostResponse> =>
    send<CreatePostResponse>('POST', '/posts', body),

  deletePost: (id: Id): Promise<{ ok: boolean }> =>
    send<{ ok: boolean }>('DELETE', `/posts/${id}`),

  getThread: (id: Id): Promise<ThreadResponse> => get<ThreadResponse>(`/posts/${id}`),

  /* ---------- engagement ---------- */
  toggleLike: (id: Id, on?: boolean): Promise<EngagementResponse> =>
    send<EngagementResponse>('POST', `/posts/${id}/like`, on === undefined ? {} : { on }),

  toggleRepost: (id: Id, on?: boolean): Promise<EngagementResponse> =>
    send<EngagementResponse>('POST', `/posts/${id}/repost`, on === undefined ? {} : { on }),

  toggleBookmark: (id: Id, on?: boolean): Promise<EngagementResponse> =>
    send<EngagementResponse>('POST', `/posts/${id}/bookmark`, on === undefined ? {} : { on }),

  votePoll: (postId: Id, optionId: Id): Promise<VoteResponse> =>
    send<VoteResponse>('POST', `/posts/${postId}/vote`, { optionId }),

  /* ---------- signals ---------- */
  sendSignals,
  queueSignal,
  flushSignals,

  /* ---------- algorithm ---------- */
  getAlgorithmProfile: (): Promise<AlgorithmProfile> =>
    get<AlgorithmProfile>('/algorithm/profile'),

  updateAlgorithmSettings: (patch: Partial<AlgorithmSettings>): Promise<AlgorithmProfile> =>
    send<AlgorithmProfile>('PATCH', '/algorithm/settings', patch),

  resetAlgorithmProfile: (): Promise<AlgorithmProfile> =>
    send<AlgorithmProfile>('POST', '/algorithm/reset', {}),

  unmuteTopic: (topic: string): Promise<AlgorithmProfile> =>
    send<AlgorithmProfile>('POST', '/algorithm/unmute-topic', { topic }),

  unmuteAuthor: (authorId: Id): Promise<AlgorithmProfile> =>
    send<AlgorithmProfile>('POST', '/algorithm/unmute-author', { authorId }),

  /* ---------- discovery ---------- */
  getExplore: (): Promise<ExploreResponse> => get<ExploreResponse>('/explore'),

  search: (params: {
    q: string;
    tab?: 'top' | 'latest' | 'people' | 'media';
    cursor?: string | null;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<SearchResponse> =>
    get<SearchResponse>(
      `/search${qs({
        q: params.q,
        tab: params.tab ?? 'top',
        cursor: params.cursor ?? null,
        limit: params.limit,
      })}`,
      params.signal,
    ),

  /* ---------- people ---------- */
  getUser: (handle: string): Promise<UserPostsResponse> =>
    get<UserPostsResponse>(userPath(handle, 'posts')),

  getUserPosts: (
    handle: string,
    tab: UserTab = 'posts',
    cursor?: string | null,
  ): Promise<{ items: Post[]; nextCursor: string | null }> =>
    get<UserPostsResponse>(userPath(handle, tab, cursor)).then((res) => ({
      items: res.items,
      nextCursor: res.nextCursor,
    })),

  toggleFollow: (handle: string, on?: boolean): Promise<FollowResponse> =>
    send<FollowResponse>(
      'POST',
      `/users/${encodeURIComponent(handle)}/follow`,
      on === undefined ? {} : { on },
    ),

  getWhoToFollow: (): Promise<WhoToFollowResponse> =>
    get<WhoToFollowResponse>('/who-to-follow'),

  /* ---------- notifications & bookmarks ---------- */
  getNotifications: (cursor?: string | null): Promise<NotificationsResponse> =>
    get<NotificationsResponse>(`/notifications${qs({ cursor })}`),

  markNotificationsRead: (body?: { ids?: Id[]; all?: boolean }): Promise<{ unreadCount: number }> =>
    send<{ unreadCount: number }>('POST', '/notifications/read', body ?? { all: true }),

  getBookmarks: (cursor?: string | null): Promise<FeedResponse> =>
    get<FeedResponse>(`/bookmarks${qs({ cursor })}`),

  /* ---------- live ---------- */
  connectSSE,
};

export type WrenApi = typeof api;
