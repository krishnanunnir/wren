// ---------- primitives ----------
export type Id = number;
export type EpochMs = number;

export const VERIFIED_TYPES = ['none', 'blue', 'gold'] as const;
export type VerifiedType = (typeof VERIFIED_TYPES)[number];

export const FEED_TABS = ['for_you', 'following'] as const;
export type FeedTab = (typeof FEED_TABS)[number];

export const SIGNAL_TYPES = [
  'dwell',
  'expand',
  'like',
  'unlike',
  'repost',
  'unrepost',
  'reply',
  'quote',
  'bookmark',
  'unbookmark',
  'vote',
  'media_open',
  'profile_click',
  'follow',
  'unfollow',
  'not_interested',
  'show_more_like_this',
  'mute_author',
  'mute_topic',
  'skip',
  'share',
  'open_thread',
] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];

export const CANDIDATE_LANES = [
  'in_network',
  'two_hop',
  'topic',
  'velocity',
  'exploration',
  'recency',
] as const;
export type CandidateLane = (typeof CANDIDATE_LANES)[number];

// ---------- entities ----------
export interface User {
  id: Id;
  handle: string;
  displayName: string;
  bio: string;
  location: string;
  website: string;
  avatarSeed: string;
  avatarColor: string;
  avatarUrl?: string;
  bannerColor: string;
  verifiedType: VerifiedType;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  joinedAt: EpochMs;
  isMe: boolean;
  needsOnboarding?: boolean;
  personaTopics: string[];
  personaStyle: string;
  isFollowing?: boolean;
  followsMe?: boolean;
  mutualFollowerHandles?: string[];
}

export interface MediaItem {
  kind: 'chart_line' | 'chart_bar' | 'diagram_arch' | 'ui_compare' | 'editorial_art' | 'metric_card';
  seed: string;
  aspect: number; // width / height, e.g. 1.65
  alt: string;
  title?: string;
  subtitle?: string;
  accent?: string;
  data?: {
    labels?: string[];
    values?: number[];
    secondaryValues?: number[];
    unit?: string;
    nodes?: string[];
    leftLabel?: string;
    rightLabel?: string;
    caption?: string;
  };
}

export interface LinkCard {
  url: string;
  host: string;
  title: string;
  description: string;
  color: string;
}

export interface CodeCard {
  language: string;
  filename?: string;
  code: string;
  highlightLines?: number[];
}

export interface CommunityNote {
  body: string;
  sources: { label: string; url: string }[];
  helpfulCount: number;
}

export interface PollOption {
  id: Id;
  label: string;
  votesCount: number;
  percentage: number;
}

export interface Poll {
  id: Id;
  options: PollOption[];
  totalVotes: number;
  endsAt: EpochMs;
  ended: boolean;
  myOptionId: Id | null;
}

export interface PostCounts {
  likes: number;
  reposts: number;
  replies: number;
  bookmarks: number;
  views: number;
}

export interface ViewerState {
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
}

export interface Post {
  id: Id;
  author: User;
  content: string;
  createdAt: EpochMs;
  replyToId: Id | null;
  rootThreadId: Id | null;
  threadLength?: number;
  quotePostId: Id | null;
  repostOfId: Id | null;
  media: MediaItem[] | null;
  linkCard: LinkCard | null;
  codeCard: CodeCard | null;
  communityNote: CommunityNote | null;
  topics: string[];
  language: string;
  counts: PostCounts;
  viewer: ViewerState;
  poll: Poll | null;
  quotedPost: Post | null; // one level deep, never recursive
  repostedBy: User | null;
  socialProof?: {
    type: 'liked' | 'reposted' | 'replied';
    handles: string[];
    displayNames: string[];
    count: number;
  } | null;
  score?: number;
  whyShown?: WhyShown;
}

// ---------- ranking explanation ----------
export const REASON_KEYS = [
  'topic_affinity',
  'author_affinity',
  'engagement',
  'velocity',
  'social_proof',
  'freshness',
  'quality',
  'exploration',
  'diversity_penalty',
] as const;
export type ReasonKey = (typeof REASON_KEYS)[number];

export interface Reason {
  key: ReasonKey;
  label: string;
  contribution: number; // log-space additive share or signed impact
  pct: number;          // normalized percentage share (-100..100)
  detail?: string;
}

export interface WhyShown {
  score: number;
  lane: CandidateLane;
  isExploration: boolean;
  headline: string;     // Short human summary e.g. "Strong match for AI & ML + rising velocity"
  reasons: Reason[];    // sorted by |contribution| desc
  topTopic?: string;
}

export interface FeedTiming {
  totalMs: number;
  candidateMs: number;
  rankingMs: number;
  hydrateMs: number;
  candidateCount: number;
}

export interface FeedResponse {
  items: Post[];
  nextCursor: string | null;
  timing: FeedTiming;
  tab: FeedTab;
  algorithm: {
    version: string;
    explorationRate: number;
    explorationSlots: number;
  };
}

// ---------- algorithm ----------
export interface TopicWeight {
  topic: string;
  label: string;
  weight: number;
  delta?: number;
}

export interface AuthorAffinity {
  authorId: Id;
  handle: string;
  displayName: string;
  avatarSeed: string;
  avatarColor: string;
  weight: number;
}

export interface RecentSignalSummary {
  id: Id;
  type: SignalType;
  postId: Id | null;
  topics: string[];
  value: number;
  createdAt: EpochMs;
}

export interface AlgorithmSettings {
  discoveryMix: number;      // 0 = pure following, 1 = heavy out-of-network discovery (default 0.55)
  recencyBias: number;       // 0 = timeless/popular, 1 = hyper-fresh breaking (default 0.50)
  debateEnergy: number;      // 0 = chill/informative, 1 = high reply/quote velocity (default 0.45)
  explorationRate: number;   // 0..0.40 fraction of UCB serendipity slots (default 0.18)
  diversityStrength: number; // 0..1 author & topic spreading strength (default 0.75)
  learningRate: number;      // 0.2..2.0 multiplier on online EMA adaptation speed (default 1.0)
  simEnabled: boolean;       // live simulated network activity toggle
}

export interface AlgorithmProfile {
  topics: TopicWeight[];
  authors: AuthorAffinity[];
  formats: Record<string, number>;
  mutedTopics: string[];
  mutedAuthors: Id[];
  settings: AlgorithmSettings;
  signalsProcessed: number;
  recentSignals: RecentSignalSummary[];
  updatedAt: EpochMs;
}

// ---------- signals ----------
export interface SignalEvent {
  type: SignalType;
  postId?: Id;
  authorId?: Id;
  topics?: string[];
  value?: number;          // dwell_ms or strength
  expectedReadMs?: number; // client-estimated read time for dwell normalization
  at?: EpochMs;
}

export interface SignalsResponse {
  profile: AlgorithmProfile;
  applied: number;
  topInterests: TopicWeight[];
}

// ---------- notifications ----------
export interface Notification {
  id: Id;
  type: 'like' | 'repost' | 'reply' | 'follow' | 'mention' | 'quote' | 'poll_ended';
  actor: User | null;
  postId: Id | null;
  postPreview: string | null;
  read: boolean;
  createdAt: EpochMs;
}

// ---------- SSE ----------
export type SSEEvent =
  | { type: 'hello'; serverTime: EpochMs; userId: Id; simEnabled: boolean }
  | { type: 'post:new'; post: Post; tab: FeedTab }
  | { type: 'engagement'; postId: Id; counts: PostCounts; delta: Partial<PostCounts> }
  | { type: 'notification'; notification: Notification }
  | { type: 'sim'; enabled: boolean }
  | { type: 'profile'; profile: AlgorithmProfile }
  | { type: 'heartbeat'; serverTime: EpochMs };

// ---------- misc API envelopes ----------
export interface TrendItem {
  topic: string;
  label: string;
  hashtag: string;
  postsCount: number;
  velocity: number;
  headline: string;
  samplePostId: Id | null;
}

export interface ExploreResponse {
  trends: TrendItem[];
  breakout: Post[];
  categories: { slug: string; label: string; description: string; count: number }[];
}

export interface SearchResponse {
  tab: 'top' | 'latest' | 'people' | 'media';
  query: string;
  posts: Post[];
  people: User[];
  nextCursor: string | null;
}

export interface ThreadResponse {
  focal: Post;
  ancestors: Post[];
  replies: Post[];
  timing: FeedTiming;
}

export interface CreatePostRequest {
  content: string;
  replyToId?: Id | null;
  quotePostId?: Id | null;
  topics?: string[];
  media?: MediaItem[] | null;
  codeCard?: CodeCard | null;
  linkCard?: LinkCard | null;
  poll?: {
    options: string[];
    durationHours: number;
  } | null;
  threadParts?: {
    content: string;
    codeCard?: CodeCard | null;
    media?: MediaItem[] | null;
  }[];
}

export interface ApiError {
  error: { code: string; message: string; detail?: unknown };
}

export interface AuthSession {
  authenticated: boolean;
  googleEnabled: boolean;
  authRequired: boolean;
  user: User | null;
}

export interface BootstrapResponse {
  session: AuthSession;
  feed: FeedResponse | null;
  explore: ExploreResponse | null;
  whoToFollow: User[];
  profile: AlgorithmProfile | null;
  unreadCount: number;
}
