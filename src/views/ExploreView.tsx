import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExploreResponse, Id, Post, TrendItem, User } from '../../shared/types';
import { TOPIC_LIST, TOPIC_MAP } from '../../shared/topics';
import { api } from '../lib/api';
import { fetchSWR, getCached, prefetchExplore } from '../lib/cache';
import { formatCompact } from '../lib/format';
import { CloseIcon, SearchIcon } from '../components/Icons';
import { formatTrendVelocity } from '../components/RightRail';
import { PostRow, applyOverrides } from './HomeView';
import type { PostActions, PostOverride } from './HomeView';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ExploreViewProps {
  currentUser: User;
  initialTopic?: string | null;
  overrides: Map<Id, PostOverride>;
  actions: PostActions;
  onNavigate: (path: string) => void;
  onToast: (message: string, action?: ToastAction) => void;
}

function TrendRow({ trend, onOpen }: { trend: TrendItem; onOpen: () => void }) {
  const rising = trend.velocity > 0.25;
  const velocity = formatTrendVelocity(trend.velocity);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-[var(--color-wash)]"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-4 text-[var(--color-ink-secondary)]">
          Trending
        </span>
        <span className="mt-0.5 block text-[15px] font-bold leading-5 text-[var(--color-ink)]">
          {trend.label}
        </span>
        <span className="mt-0.5 line-clamp-1 text-[13px] leading-4 text-[var(--color-ink-secondary)]">
          {trend.headline}
        </span>
        <span className="mt-0.5 block text-[13px] leading-4 tabular-nums text-[var(--color-ink-secondary)]">
          {formatCompact(trend.postsCount)} {trend.postsCount === 1 ? 'post' : 'posts'}
          {velocity ? (
            <span className={rising ? ' text-[var(--color-success-ink)]' : ' text-[var(--color-ink-tertiary)]'}>
              {` · ${velocity}`}
            </span>
          ) : null}
        </span>
      </span>
      <span
        className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: rising ? 'var(--color-success)' : 'var(--color-hairline-strong)' }}
        aria-hidden="true"
      />
    </button>
  );
}

export function ExploreView({
  currentUser,
  initialTopic = null,
  overrides,
  actions,
  onNavigate,
  onToast,
}: ExploreViewProps) {
  const cachedExplore = getCached<ExploreResponse>('explore');
  const [data, setData] = useState<ExploreResponse | null>(() => cachedExplore);
  const [loading, setLoading] = useState(!cachedExplore);
  const [error, setError] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState<string | null>(
    initialTopic && TOPIC_MAP.has(initialTopic) ? initialTopic : null,
  );
  const [topicPosts, setTopicPosts] = useState<Post[]>(() =>
    initialTopic ? (getCached<import('../../shared/types').FeedResponse>(`explore:topic:${initialTopic}`)?.items ?? []) : [],
  );
  const [topicLoading, setTopicLoading] = useState(false);
  const [query, setQuery] = useState('');
  const requestRef = useRef(0);
  const chipRefs = useRef(new Map<string, HTMLButtonElement | null>());

  useEffect(() => {
    setActiveTopic(initialTopic && TOPIC_MAP.has(initialTopic) ? initialTopic : null);
  }, [initialTopic]);

  useEffect(() => {
    const key = activeTopic ?? '__all__';
    chipRefs.current.get(key)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [activeTopic]);

  const selectTopic = useCallback(
    (slug: string | null) => {
      setActiveTopic(slug);
      onNavigate(slug ? `/explore?topic=${encodeURIComponent(slug)}` : '/explore');
    },
    [onNavigate],
  );

  useEffect(() => {
    let cancelled = false;
    if (!getCached<ExploreResponse>('explore')) setLoading(true);
    fetchSWR('explore', () => api.getExplore(), { ttlMs: 30_000 })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setError(null);
      })
      .catch(() => {
        if (!cancelled && !getCached<ExploreResponse>('explore')) {
          setError('Could not load Explore right now.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeTopic) {
      setTopicPosts([]);
      return;
    }
    const cacheKey = `explore:topic:${activeTopic}`;
    const cached = getCached<import('../../shared/types').FeedResponse>(cacheKey);
    if (cached) {
      setTopicPosts(cached.items);
    } else {
      setTopicLoading(true);
    }
    const ticket = ++requestRef.current;
    fetchSWR(cacheKey, () => api.getFeed({ tab: 'for_you', topic: activeTopic }))
      .then((res) => {
        if (ticket !== requestRef.current) return;
        setTopicPosts(res.items);
      })
      .catch(() => {
        if (ticket !== requestRef.current || cached) return;
        onToast('Could not load that topic.');
      })
      .finally(() => {
        if (ticket === requestRef.current) setTopicLoading(false);
      });
  }, [activeTopic, onToast]);

  const trends = useMemo(() => {
    const list = data?.trends ?? [];
    return [...list].sort((a, b) => b.velocity - a.velocity);
  }, [data]);

  const breakout = useMemo(() => applyOverrides(data?.breakout ?? [], overrides), [data, overrides]);
  const topicFeed = useMemo(() => applyOverrides(topicPosts, overrides), [topicPosts, overrides]);
  const activeMeta = activeTopic ? TOPIC_MAP.get(activeTopic) : undefined;

  const submitSearch = useCallback(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    onNavigate(`/search?q=${encodeURIComponent(trimmed)}`);
  }, [onNavigate, query]);

  const openTrend = useCallback(
    (trend: TrendItem) => {
      if (TOPIC_MAP.has(trend.topic)) {
        selectTopic(trend.topic);
        window.scrollTo({ top: 0 });
        return;
      }
      onNavigate(`/search?q=${encodeURIComponent(trend.hashtag || trend.label)}`);
    },
    [onNavigate, selectTopic],
  );

  return (
    <div className="pb-20 md:pb-4">
      <header
        className="sticky top-0 z-10 flex h-[53px] items-center gap-3 border-b border-[var(--color-hairline)] px-4"
        style={{ background: 'rgba(255, 255, 255, 0.88)', backdropFilter: 'blur(12px)' }}
      >
        <div className="relative flex h-10 flex-1 items-center rounded-full border border-transparent bg-[var(--color-sunken)] focus-within:border-[var(--color-brand)] focus-within:bg-white">
          <span className="pointer-events-none absolute left-3 text-[var(--color-ink-secondary)]">
            <SearchIcon size={18} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitSearch();
              }
            }}
            placeholder="Search Wren"
            aria-label="Search Wren"
            className="h-full w-full bg-transparent pl-10 pr-9 text-[15px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-tertiary)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 grid size-7 place-items-center rounded-full text-[var(--color-ink-secondary)] transition-colors hover:bg-[var(--color-wash)] hover:text-[var(--color-ink)]"
            >
              <CloseIcon size={16} />
            </button>
          ) : null}
        </div>
      </header>

      <div
        className="sticky z-10 border-b border-[var(--color-hairline)] bg-white"
        style={{ top: 53 }}
      >
        <div
          className="flex gap-2 overflow-x-auto px-4 py-2"
          style={{ scrollSnapType: 'x proximity', scrollbarWidth: 'none' }}
          role="tablist"
          aria-label="Topics"
        >
          <button
            ref={(el) => {
              chipRefs.current.set('__all__', el);
            }}
            type="button"
            role="tab"
            aria-selected={activeTopic === null}
            onClick={() => selectTopic(null)}
            style={{ scrollSnapAlign: 'start' }}
            className={
              activeTopic === null
                ? 'inline-flex min-h-[36px] shrink-0 items-center rounded-full bg-[var(--color-ink)] px-3.5 text-[13px] font-semibold text-white'
                : 'inline-flex min-h-[36px] shrink-0 items-center rounded-full border border-[var(--color-hairline-strong)] px-3.5 text-[13px] font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]'
            }
          >
            All
          </button>
          {TOPIC_LIST.map((topic) => {
            const active = activeTopic === topic.slug;
            return (
              <button
                ref={(el) => {
                  chipRefs.current.set(topic.slug, el);
                }}
                key={topic.slug}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectTopic(topic.slug)}
                onMouseEnter={() => prefetchExplore(topic.slug)}
                onPointerDown={() => prefetchExplore(topic.slug)}
                style={{
                  scrollSnapAlign: 'start',
                  ...(active ? { background: topic.accent, borderColor: topic.accent } : {}),
                }}
                className={
                  active
                    ? 'inline-flex min-h-[36px] shrink-0 items-center rounded-full px-3.5 text-[13px] font-semibold text-white'
                    : 'inline-flex min-h-[36px] shrink-0 items-center rounded-full border border-[var(--color-hairline-strong)] px-3.5 text-[13px] font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-wash)]'
                }
              >
                {topic.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3 px-4 py-6" aria-hidden="true">
          <div className="h-3 w-28 rounded bg-[var(--color-sunken)]" />
          <div className="h-4 w-3/4 rounded bg-[var(--color-soft)]" />
          <div className="h-4 w-2/3 rounded bg-[var(--color-soft)]" />
        </div>
      ) : error ? (
        <p className="px-4 py-10 text-center text-[15px] text-[var(--color-ink-secondary)]">{error}</p>
      ) : activeTopic && activeMeta ? (
        <div>
          <div className="border-b border-[var(--color-hairline)] px-4 py-4">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: activeMeta.accent }}
                aria-hidden="true"
              />
              <h1
                className="text-[20px] font-bold text-[var(--color-ink)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {activeMeta.label}
              </h1>
            </div>
            <p className="mt-1 text-[14px] leading-5 text-[var(--color-ink-secondary)]">
              {activeMeta.description}
            </p>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-[var(--color-ink-tertiary)]">
              half-life {activeMeta.halfLifeHours}h · ranked live
            </p>
          </div>
          {topicLoading && !topicFeed.length ? (
            <p className="px-4 py-10 text-center text-[14px] text-[var(--color-ink-secondary)]">
              Ranking this topic…
            </p>
          ) : topicFeed.length ? (
            topicFeed.map((post) => (
              <div key={post.id} data-feed-item="">
                <PostRow post={post} actions={actions} />
              </div>
            ))
          ) : (
            <div className="px-6 py-14 text-center">
              <p className="text-[15px] font-semibold text-[var(--color-ink)]">Nothing here yet</p>
              <p className="mt-1 text-[14px] text-[var(--color-ink-secondary)]">
                No ranked posts in {activeMeta.label} right now.
              </p>
              <button
                type="button"
                onClick={() => selectTopic(null)}
                className="mt-3 rounded-full border border-[var(--color-hairline-strong)] px-4 py-2 text-[14px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-wash)]"
              >
                Back to all trends
              </button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <section className="border-b border-[var(--color-hairline)] px-2 py-2" aria-label="Trending now">
            <h1
              className="px-2 py-2 text-[20px] font-bold text-[var(--color-ink)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Trending now
            </h1>
            {trends.length ? (
              trends.slice(0, 8).map((trend) => (
                <TrendRow key={trend.topic + trend.hashtag} trend={trend} onOpen={() => openTrend(trend)} />
              ))
            ) : (
              <p className="px-2 py-6 text-[14px] text-[var(--color-ink-secondary)]">
                No trends are moving right now.
              </p>
            )}
          </section>

          <section aria-label="Breaking out">
            <div className="flex items-baseline justify-between px-4 pb-1 pt-4">
              <h2 className="text-[17px] font-bold text-[var(--color-ink)]">Breaking out</h2>
              <span className="text-[13px] text-[var(--color-ink-secondary)]">
                Small accounts, real momentum
              </span>
            </div>
            {breakout.length ? (
              breakout.map((post) => (
                <div key={post.id} data-feed-item="">
                  <PostRow post={post} actions={actions} />
                </div>
              ))
            ) : (
              <p className="px-4 py-8 text-[14px] text-[var(--color-ink-secondary)]">
                Nothing is breaking out yet. Check back after the next ranking pass.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
