import { TOPIC_LIST, TOPIC_MAP } from '../shared/topics.ts';
import type { BootstrapResponse, Post, TrendItem, User } from '../shared/types.ts';

const SIGN_IN_ERRORS: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  token_exchange_failed: 'Could not complete sign-in with Google. Please try again.',
  userinfo_failed: 'Could not fetch your Google profile. Please try again.',
  google_not_configured: 'Google Sign-In is not configured on this server yet.',
  oauth_failed: 'Something went wrong signing in with Google. Please try again.',
};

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

const AVATAR_BG: Record<string, string> = {
  'slate-clay': '#3b4352',
  'acid-ink': '#1e1e1e',
  'paper-red': '#c1443c',
  'deep-teal': '#0e6b58',
  'graphite-lime': '#2e2e2e',
  'ink-sand': '#2b2824',
  'rust-cream': '#8c3b2e',
  'bone-indigo': '#3b3a8c',
  'violet-chalk': '#4a3c63',
  'mint-charcoal': '#25403d',
  'cream-cobalt': '#2d5bff',
  'navy-gold': '#182a47',
  'lime-navy': '#21364c',
  'blueprint-cream': '#1f4e8c',
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function formatRelative(createdAt: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - createdAt) / 1000));
  if (sec < 60) return `${Math.max(1, sec)}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days}d`;
  return new Date(createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatTrendVelocity(velocity: number): string | null {
  if (!Number.isFinite(velocity) || velocity <= 0) return null;
  if (velocity >= 2000) return 'surging';
  if (velocity >= 500) return 'rising fast';
  if (velocity >= 100) return 'active';
  const pct = Math.round(velocity * 100);
  return pct > 0 && pct <= 999 ? `+${pct}%` : 'active';
}

function initialsOf(displayName: string, handle: string): string {
  const name = displayName.trim();
  if (name) {
    const words = name.split(/\s+/).filter(Boolean);
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    if (words.length >= 2) return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
  }
  return handle.replace(/^@/, '').slice(0, 2).toUpperCase() || 'W';
}

function renderAvatar(user: Pick<User, 'displayName' | 'handle' | 'avatarColor' | 'avatarUrl'>, size: number): string {
  const alt = escapeHtml(`${user.displayName || user.handle} avatar`);
  if (user.avatarUrl) {
    return `<img src="${escapeHtml(user.avatarUrl)}" alt="${alt}" width="${size}" height="${size}" decoding="async" referrerpolicy="no-referrer" style="display:block;width:${size}px;height:${size}px;border-radius:24%;object-fit:cover;flex:none;box-shadow:inset 0 0 0 1px rgb(20 23 24 / 0.09)" />`;
  }
  const bg = AVATAR_BG[(user.avatarColor || '').toLowerCase()] ?? '#0e6b58';
  const initials = escapeHtml(initialsOf(user.displayName || '', user.handle || 'w'));
  const fontSize = Math.max(10, Math.round(size * 0.36));
  return `<span aria-hidden="true" style="display:grid;place-items:center;width:${size}px;height:${size}px;border-radius:24%;flex:none;background:${bg};color:#fff;font-family:var(--font-display,ui-sans-serif,system-ui,sans-serif);font-size:${fontSize}px;font-weight:700;letter-spacing:-0.02em;box-shadow:inset 0 0 0 1px rgb(20 23 24 / 0.11)">${initials}</span>`;
}

function topicChipClass(slug: string): string {
  if (slug === 'ai' || slug === 'markets' || slug === 'humor') return 'bg-ochre-tint text-ochre-ink';
  if (slug === 'engineering' || slug === 'science' || slug === 'cities') return 'bg-brand-tint text-brand-ink';
  return 'bg-desk text-ink-secondary';
}

function renderPostCard(post: Post, now: number): string {
  const slug = post.topics[0];
  const topicMeta = slug ? TOPIC_MAP.get(slug) : undefined;
  const rel = formatRelative(post.createdAt, now);
  const clamped = post.content.length > 480 ? ' line-clamp-8' : '';
  const footerParts: string[] = [];
  if (post.counts.replies > 0) {
    footerParts.push(`${formatCompact(post.counts.replies)} ${post.counts.replies === 1 ? 'reply' : 'replies'}`);
  }
  if (post.counts.views > 0) {
    footerParts.push(`${formatCompact(post.counts.views)} views`);
  }
  const footerContext = footerParts.join(' · ');

  const codePreview = post.codeCard
    ? `<div class="code-card"><div class="flex items-center justify-between border-b border-code-border px-3.5 py-2 font-mono text-[11px] text-ink-secondary"><span>${escapeHtml(post.codeCard.filename || post.codeCard.language || 'code')}</span></div><pre class="m-0 overflow-x-auto px-3.5 py-3 font-mono text-[12.5px] leading-[1.55] text-ink"><code>${escapeHtml(post.codeCard.code)}</code></pre></div>`
    : '';

  const linkPreview = post.linkCard
    ? `<div class="link-card mt-3 rounded-[11px] border border-hairline bg-soft px-3.5 py-3"><div class="font-mono text-[11px] text-ink-tertiary">${escapeHtml(post.linkCard.host)}</div><div class="mt-0.5 font-display text-[14.5px] font-bold text-ink">${escapeHtml(post.linkCard.title)}</div></div>`
    : '';

  const pollPreview = post.poll
    ? `<div class="poll">${post.poll.options
        .slice(0, 4)
        .map(
          (opt) =>
            `<div class="poll__option"><span class="poll__label">${escapeHtml(opt.label)}</span></div>`,
        )
        .join('')}<div class="poll__meta">${formatCompact(post.poll.totalVotes)} votes</div></div>`
    : '';

  return `<div data-feed-item=""><article data-post-id="${post.id}" class="group/post field-card field-card--interactive relative px-5 py-4 sm:px-[22px] sm:py-[18px]">
  <header class="mb-3 flex items-center justify-between gap-2 border-b border-hairline-soft pb-2.5">
    <div class="flex min-w-0 items-center gap-2.5">
      ${renderAvatar(post.author, 32)}
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span class="max-w-full truncate font-display text-[15px] font-bold leading-snug text-ink">${escapeHtml(post.author.displayName)}</span>
        <span class="truncate font-mono text-[11.5px] text-ink-tertiary">@${escapeHtml(post.author.handle)}</span>
        <span aria-hidden="true" class="text-ink-tertiary">·</span>
        <span class="font-mono text-[11.5px] text-ink-tertiary">${escapeHtml(rel)}</span>
      </div>
    </div>
    ${
      topicMeta
        ? `<span class="shrink-0 rounded-pill px-2.5 py-0.5 text-[12px] font-semibold ${topicChipClass(topicMeta.slug)}">${escapeHtml(topicMeta.label)}</span>`
        : ''
    }
  </header>
  <div class="max-w-[62ch] whitespace-pre-wrap text-[16px] leading-[1.56] text-ink [overflow-wrap:anywhere]${clamped}">${escapeHtml(post.content)}</div>
  ${codePreview}${linkPreview}${pollPreview}
  <footer class="mt-3.5 flex flex-col gap-2 pt-0.5 sm:flex-row sm:items-center sm:justify-between">
    <div class="min-w-0 sm:flex-1">${footerContext ? `<span class="text-[12.5px] tabular-nums text-ink-tertiary">${escapeHtml(footerContext)}</span>` : ''}</div>
    <div class="flex items-center gap-1.5">
      <span class="act act--reply"><span class="act__count">${post.counts.replies > 0 ? formatCompact(post.counts.replies) : ''}</span></span>
      <span class="act act--repost"${post.viewer.reposted ? ' data-active="true"' : ''}><span class="act__count">${post.counts.reposts > 0 ? formatCompact(post.counts.reposts) : ''}</span></span>
      <span class="act act--like"${post.viewer.liked ? ' data-active="true"' : ''}><span class="act__count">${post.counts.likes > 0 ? formatCompact(post.counts.likes) : ''}</span></span>
    </div>
  </footer>
</article></div>`;
}

/**
 * Renders the authenticated Studio Dispatch shell (plus the first 6 posts on Home)
 * directly inside `#root` so logged-in pages paint immediately on the first HTTP
 * response before React finishes downloading and mounting.
 */
export function renderAppShellHtml(payload: BootstrapResponse, reqPath: string): string {
  const user = payload.session.user;
  if (!user || user.needsOnboarding) return '';

  const now = Date.now();
  const isHome = reqPath === '/' || reqPath === '/home' || reqPath === '/algorithm' || reqPath === '/lab';
  const badge = payload.unreadCount > 0 ? (payload.unreadCount > 99 ? '99+' : String(payload.unreadCount)) : null;

  const navTabs = [
    { path: '/home', label: 'Home', active: isHome },
    { path: '/explore', label: 'Explore', active: reqPath.startsWith('/explore') },
    { path: '/notifications', label: 'Notifications', active: reqPath.startsWith('/notifications'), badge },
    { path: '/bookmarks', label: 'Bookmarks', active: reqPath.startsWith('/bookmarks') },
  ];

  const trends: TrendItem[] = payload.explore?.trends ?? [];
  const countsByTopic = new Map<string, number>();
  for (const t of trends) countsByTopic.set(t.topic, t.postsCount);
  const topTrends = [...trends].sort((a, b) => b.velocity - a.velocity).slice(0, 4);
  const whoToFollow = payload.whoToFollow.slice(0, 4);

  const mainHtml = isHome
    ? `<div class="flex flex-col gap-3.5">
        <div class="field-card overflow-hidden">
          <div class="px-5 py-4 sm:px-[22px]">
            <div class="flex items-start gap-3">
              ${renderAvatar(user, 34)}
              <div class="min-w-0 flex-1 pt-1 text-[15.5px] text-ink-tertiary">What are you building, reading, or noticing today?</div>
            </div>
            <div class="mt-4 flex items-center justify-between border-t border-hairline-soft pt-3">
              <div class="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-secondary">
                <span class="rounded-[8px] border border-hairline bg-desk px-2.5 py-1">Code</span>
                <span class="rounded-[8px] border border-hairline bg-desk px-2.5 py-1">Poll</span>
                <span class="rounded-[8px] border border-hairline bg-desk px-2.5 py-1">Chart</span>
              </div>
              <span class="inline-flex h-8 items-center rounded-[9px] bg-brand-solid px-4 font-display text-[13.5px] font-bold text-white">Post</span>
            </div>
          </div>
        </div>
        ${
          payload.feed && payload.feed.items.length > 0
            ? `<div class="flex flex-col gap-3.5">${payload.feed.items
                .slice(0, 6)
                .map((post) => renderPostCard(post, now))
                .join('')}</div>`
            : `<div class="field-card px-6 py-14 text-center"><p class="font-display text-[20px] font-bold text-ink">Your feed is quiet</p><p class="mx-auto mt-1.5 max-w-[380px] text-[14.5px] leading-5 text-ink-secondary">Follow people you want to hear from and their posts will show up here.</p></div>`
        }
      </div>`
    : `<div class="flex flex-col gap-3.5">${[0, 1, 2]
        .map(
          () =>
            `<div class="field-card space-y-3 p-5" aria-hidden="true"><div class="flex items-center gap-2.5 border-b border-hairline-soft pb-3"><div class="skeleton h-8 w-8 rounded-[9px]"></div><div class="skeleton h-3.5 w-36"></div></div><div class="skeleton h-3.5 w-full"></div><div class="skeleton h-3.5 w-4/5"></div></div>`,
        )
        .join('')}</div>`;

  return `<div class="min-h-dvh bg-desk" data-ssr-shell="1">
  <header class="sticky top-0 z-30 h-[60px] w-full border-b border-hairline" style="background:rgba(255,255,255,0.9);backdrop-filter:blur(12px) saturate(160%);-webkit-backdrop-filter:blur(12px) saturate(160%)">
    <div class="mx-auto grid h-full w-full max-w-[1280px] grid-cols-[auto_1fr_auto] items-center gap-3 px-3 sm:px-5 md:grid-cols-[1fr_auto_1fr] lg:px-9">
      <div class="flex items-center justify-start">
        <a href="/home" class="flex items-center gap-2.5 rounded-md py-1 pr-2 text-left">
          <span class="grid size-[30px] shrink-0 place-items-center rounded-[8px] text-white" style="background:linear-gradient(160deg,#117C66 0%,#0B5949 100%);box-shadow:0 1px 2px rgb(14 107 88 / 0.28),inset 0 1px 0 rgb(255 255 255 / 0.16)">
            <svg width="17" height="17" viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M4.5 7.5L10.5 24.5L16 10.5L21.5 24.5L27.5 7.5" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span>
          <span class="font-display text-[20px] font-extrabold tracking-[-0.035em] text-ink">Wren</span>
        </a>
      </div>
      <nav aria-label="Primary" class="hidden items-center gap-0.5 rounded-[11px] border border-hairline bg-desk p-1 md:inline-flex">
        ${navTabs
          .map(
            (t) =>
              `<a href="${t.path}" class="inline-flex h-[32px] items-center gap-1.5 rounded-[8px] px-3.5 text-[14px] font-semibold ${
                t.active
                  ? 'bg-canvas text-ink shadow-[0_1px_2px_rgb(20_23_24/0.06),0_0_0_1px_rgb(20_23_24/0.04)]'
                  : 'text-ink-secondary'
              }"><span>${t.label}</span>${
                t.badge
                  ? `<span class="grid h-[18px] min-w-[18px] place-items-center rounded-pill bg-brand-solid px-1.5 font-mono text-[10.5px] font-semibold leading-none tabular-nums text-white">${escapeHtml(t.badge)}</span>`
                  : ''
              }</a>`,
          )
          .join('')}
      </nav>
      <div class="md:hidden"></div>
      <div class="flex items-center justify-end gap-2">
        <div class="hidden h-9 w-[200px] items-center justify-between gap-2 rounded-[10px] border border-hairline bg-desk px-2.5 text-[13.5px] text-ink-tertiary lg:flex xl:w-[230px]">
          <span>Search Wren</span>
          <kbd class="rounded-[5px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10.5px] font-medium leading-none text-ink-secondary">/</kbd>
        </div>
        <span class="hidden h-9 items-center gap-1.5 rounded-[10px] border border-hairline bg-canvas px-3 font-display text-[13.5px] font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.03)] md:inline-flex">New post</span>
        ${renderAvatar(user, 34)}
      </div>
    </div>
  </header>

  <div class="mx-auto flex w-full max-w-[1280px] items-start justify-center gap-7 px-3 pt-4 pb-20 sm:px-5 md:pt-6 lg:gap-8 lg:px-9 md:pb-10">
    <aside aria-label="Stream topics and shortcuts" class="sticky top-[84px] hidden w-[224px] shrink-0 flex-col gap-5 self-start xl:flex">
      <div>
        <h2 class="mb-2 px-2 font-display text-[13px] font-bold text-ink-secondary">Topics</h2>
        <div class="flex flex-col gap-0.5">
          <div class="flex w-full items-center justify-between rounded-[9px] px-2.5 py-1.5 text-[14px] ${
            isHome
              ? 'border border-hairline bg-canvas font-bold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.03)]'
              : 'border border-transparent font-medium text-ink-secondary'
          }">
            <span class="flex items-center gap-2"><span class="size-1.5 rounded-full bg-brand"></span><span>All Stream</span></span>
            <span class="font-mono text-[11px] text-ink-tertiary">live</span>
          </div>
          ${TOPIC_LIST.slice(0, 6)
            .map((topic) => {
              const count = countsByTopic.get(topic.slug);
              const dot = TOPIC_DOT_COLORS[topic.slug] ?? '#0E6B58';
              return `<a href="/explore?topic=${encodeURIComponent(topic.slug)}" class="flex w-full items-center justify-between rounded-[9px] border border-transparent px-2.5 py-1.5 text-[14px] font-medium text-ink-secondary"><span class="flex min-w-0 items-center gap-2"><span class="size-1.5 shrink-0 rounded-full" style="background:${dot}"></span><span class="truncate">${escapeHtml(topic.label)}</span></span>${count ? `<span class="shrink-0 font-mono text-[11px] tabular-nums text-ink-tertiary">${count}</span>` : ''}</a>`;
            })
            .join('')}
        </div>
      </div>
      <div class="w-full rounded-[11px] border border-hairline bg-sunken px-3 py-2.5 font-mono text-[10.5px] leading-[1.85] text-ink-secondary">
        <span class="block"><strong class="font-semibold text-ink">J/K</strong> move · <strong class="font-semibold text-ink">L</strong> like · <strong class="font-semibold text-ink">R</strong> reply</span>
        <span class="block"><strong class="font-semibold text-ink">T</strong> repost · <strong class="font-semibold text-ink">B</strong> save · <strong class="font-semibold text-ink">N</strong> post</span>
      </div>
    </aside>

    <main class="w-full min-w-0 max-w-[680px] flex-1">${mainHtml}</main>

    <aside aria-label="Conversations and people" class="sticky top-[84px] hidden w-[256px] shrink-0 flex-col gap-6 self-start lg:flex">
      ${
        !reqPath.startsWith('/explore')
          ? `<section><h2 class="mb-2 px-1 font-display text-[13px] font-bold text-ink-secondary">Active topics</h2>${
              topTrends.length === 0
                ? `<p class="px-1 text-[13px] text-ink-tertiary">Nothing is moving fast right now.</p>`
                : `<div class="divide-y divide-hairline">${topTrends
                    .map((trend) => {
                      const momentum = formatTrendVelocity(trend.velocity);
                      return `<a href="/explore?topic=${encodeURIComponent(trend.topic)}" class="block w-full rounded-[8px] px-1.5 py-2.5 text-left"><span class="block font-display text-[14px] font-bold leading-snug text-ink">${escapeHtml(trend.label)}</span><span class="mt-0.5 line-clamp-2 block text-[12.5px] leading-[1.38] text-ink-secondary">${escapeHtml(trend.headline)}</span><span class="mt-1 block font-mono text-[10.5px] tabular-nums text-ink-tertiary">${formatCompact(trend.postsCount)} ${trend.postsCount === 1 ? 'post' : 'posts'}${momentum ? `<span class="font-semibold text-brand"> · ${escapeHtml(momentum)}</span>` : ''}</span></a>`;
                    })
                    .join('')}</div>`
            }</section>`
          : ''
      }
      <section>
        <h2 class="mb-2.5 px-1 font-display text-[13px] font-bold text-ink-secondary">People to follow</h2>
        ${
          whoToFollow.length === 0
            ? `<p class="px-1 text-[13px] text-ink-tertiary">No suggestions right now.</p>`
            : `<div class="flex flex-col gap-2.5 px-1">${whoToFollow
                .map(
                  (u) =>
                    `<div class="flex items-center justify-between gap-2"><a href="/u/${encodeURIComponent(u.handle)}" class="flex min-w-0 flex-1 items-center gap-2.5 text-left">${renderAvatar(u, 32)}<span class="min-w-0"><span class="block truncate font-display text-[13.5px] font-bold leading-tight text-ink">${escapeHtml(u.displayName)}</span><span class="block truncate font-mono text-[11px] text-ink-tertiary">@${escapeHtml(u.handle)}</span></span></a><span class="inline-flex h-7 shrink-0 items-center rounded-[8px] border border-hairline bg-canvas px-2.5 text-[12px] font-semibold text-ink">${u.isFollowing ? 'Following' : 'Follow'}</span></div>`,
                )
                .join('')}</div>`
        }
      </section>
      <footer class="px-1 font-mono text-[11px] text-ink-tertiary"><a href="/privacy">Privacy Policy</a> · <span>Wren</span></footer>
    </aside>
  </div>

  <nav aria-label="Primary" class="fixed inset-x-0 bottom-0 z-30 flex h-14 items-stretch border-t border-hairline bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden">
    ${navTabs
      .map(
        (t) =>
          `<a href="${t.path}" class="relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] ${
            t.active ? 'font-bold text-brand-ink' : 'font-medium text-ink-tertiary'
          }">${t.label}</a>`,
      )
      .join('')}
    <a href="/u/${encodeURIComponent(user.handle)}" class="relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-ink-tertiary">Profile</a>
  </nav>
</div>`;
}

export function renderSignInHtml(opts: {
  googleEnabled: boolean;
  authError: string | null;
  nextPath: string;
  prefetchLinksHtml: string;
  initialMode?: 'signin' | 'signup';
}): string {
  const isSafeNext = (raw: string): string => {
    if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/home';
    if (/[\x00-\x1f\x7f\\]/.test(raw) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(raw)) return '/home';
    try {
      const decoded = decodeURIComponent(raw);
      if (!decoded.startsWith('/') || decoded.startsWith('//') || /[\x00-\x1f\x7f\\]/.test(decoded)) {
        return '/home';
      }
      const parsed = new URL(raw, 'https://wren.local');
      if (parsed.origin !== 'https://wren.local') return '/home';
      const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      return normalized === '/' ? '/home' : normalized;
    } catch {
      return '/home';
    }
  };
  const targetNext = isSafeNext(opts.nextPath);
  const isSignup = opts.initialMode === 'signup';
  const safeNextJson = JSON.stringify(targetNext)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const loginHref = `/api/auth/google?next=${encodeURIComponent(targetNext)}`;
  const errorText = opts.authError
    ? (SIGN_IN_ERRORS[opts.authError] ?? `Sign-in failed (${opts.authError}).`)
    : null;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <meta name="theme-color" content="#F2F3EF" />
  ${opts.googleEnabled ? '<link rel="dns-prefetch" href="https://accounts.google.com" />\n  <link rel="preconnect" href="https://accounts.google.com" crossorigin />' : ''}
  ${opts.prefetchLinksHtml}
  <title>Sign in — Wren</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230E6B58'/%3E%3Cg transform='translate(5.5 6.8) scale(0.66)'%3E%3Cpath d='M3.6 6.4 L9.9 25.6 L16 9.2 L22.1 25.6 L28.4 6.4' fill='none' stroke='%23ffffff' stroke-width='5.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/g%3E%3C/svg%3E" />
  <style>
    :root{color-scheme:light}
    *{box-sizing:border-box}
    body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:36px 20px;background:#f2f3ef;color:#141718;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
    .card{width:100%;max-width:430px;background:#fff;border:1px solid #dfe3dc;border-radius:15px;padding:28px 30px;box-shadow:0 1px 2px rgb(20 23 24/.035),0 4px 12px rgb(20 23 24/.015)}
    .brand{display:flex;align-items:center;gap:10px}
    .mark{width:34px;height:34px;border-radius:9px;background:linear-gradient(160deg,#117c66 0%,#0b5949 100%);display:grid;place-items:center;box-shadow:0 1px 2px rgb(14 107 88/.28)}
    .word{font-size:22px;font-weight:800;letter-spacing:-.035em;color:#141718}
    h1{margin:20px 0 0;font-size:24px;font-weight:700;line-height:1.18;letter-spacing:-.03em;color:#141718}
    .sub{margin:6px 0 0;font-size:14.5px;line-height:1.5;color:#4b545c}
    .tabs{margin-top:20px;display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:11px;border:1px solid #dfe3dc;background:#f2f3ef}
    .tab{height:34px;border:0;border-radius:8px;background:transparent;color:#4b545c;font:600 13.5px/1 inherit;cursor:pointer;transition:background-color .14s ease,color .14s ease}
    .tab[aria-selected="true"]{background:#fff;color:#141718;box-shadow:0 1px 2px rgb(20 23 24/.06),0 0 0 1px rgb(20 23 24/.04)}
    .err{margin-top:16px;border-radius:11px;border:1px solid rgb(201 48 56/.25);background:#fdecee;padding:10px 13px;font-size:13px;line-height:1.45;color:#a8222a}
    .err[hidden]{display:none}
    .cta-wrap{margin-top:18px}
    .cta{display:flex;align-items:center;justify-content:center;gap:11px;width:100%;height:44px;padding:0 18px;border-radius:10px;border:1px solid #c8cfc4;background:#fff;color:#141718;font-size:14.5px;font-weight:600;text-decoration:none;box-shadow:0 1px 2px rgb(20 23 24/.04);transition:border-color .14s ease,background-color .14s ease,transform .09s ease}
    .cta:hover{border-color:#bcdfd4;background:#f6f7f4}
    .cta:active{transform:scale(.99)}
    .cta:focus-visible,.submit:focus-visible,.tab:focus-visible{outline:2px solid #0e6b58;outline-offset:2px}
    .div{margin:16px 0;display:flex;align-items:center;gap:10px;font-size:12px;color:#606a73}
    .div::before,.div::after{content:"";flex:1;height:1px;background:#dfe3dc}
    form{display:flex;flex-direction:column;gap:13px;margin-top:16px}
    form[hidden]{display:none}
    .field label{display:block;font-size:13px;font-weight:600;color:#141718;margin-bottom:5px}
    .field .opt{font-weight:400;color:#606a73}
    .inp{width:100%;height:42px;padding:0 12px;border-radius:10px;border:1px solid #c8cfc4;background:#fff;color:#141718;font:400 14.5px/1 inherit;outline:none;transition:border-color .14s ease,box-shadow .14s ease}
    .inp:focus{border-color:#0e6b58;box-shadow:0 0 0 3px #e6f3ef}
    .handle-box{display:flex;align-items:center;height:42px;padding:0 12px;border-radius:10px;border:1px solid #c8cfc4;background:#fff;transition:border-color .14s ease,box-shadow .14s ease}
    .handle-box:focus-within{border-color:#0e6b58;box-shadow:0 0 0 3px #e6f3ef}
    .handle-box span{color:#606a73;font-size:14.5px;user-select:none}
    .handle-box input{border:0;outline:none;background:transparent;width:100%;height:100%;margin-left:3px;font:400 14.5px/1 inherit;color:#141718}
    .hint{margin-top:4px;min-height:16px;font-size:12px;color:#606a73}
    .hint.ok{color:#0e6b58;font-weight:600}
    .hint.bad{color:#a8222a;font-weight:600}
    .submit{margin-top:4px;height:44px;width:100%;border:0;border-radius:10px;background:#0e6b58;color:#fff;font:700 14.5px/1 inherit;cursor:pointer;transition:background-color .14s ease,opacity .14s ease}
    .submit:hover{background:#0b5949}
    .submit:disabled{opacity:.55;cursor:not-allowed}
    .note{margin:18px 0 0;font-size:12px;line-height:1.55;color:#4b545c}
    .note a{color:#095243;font-weight:600;text-decoration:none}
    .note a:hover{text-decoration:underline}
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span class="mark" aria-hidden="true">
        <svg width="19" height="19" viewBox="0 0 32 32" fill="none"><path d="M4.5 7.5L10.5 24.5L16 10.5L21.5 24.5L27.5 7.5" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
      <span class="word">Wren</span>
    </div>
    <h1 id="auth-heading">${isSignup ? 'Create your Wren account' : 'Sign in to Wren'}</h1>
    <p id="auth-sub" class="sub">Post, reply, follow people, and get a real-time feed ranked around what you actually read.</p>

    <div class="tabs" role="tablist" aria-label="Authentication mode">
      <button type="button" role="tab" id="tab-signin" class="tab" aria-selected="${isSignup ? 'false' : 'true'}" aria-controls="form-signin">Sign in</button>
      <button type="button" role="tab" id="tab-signup" class="tab" aria-selected="${isSignup ? 'true' : 'false'}" aria-controls="form-signup">Create account</button>
    </div>

    <div id="auth-err" role="alert" class="err"${errorText ? '' : ' hidden'}>${errorText ? escapeHtml(errorText) : ''}</div>

    ${
      opts.googleEnabled
        ? `<div class="cta-wrap"><a class="cta" href="${escapeHtml(loginHref)}"><svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1Z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"/></svg><span>Continue with Google</span></a></div><div class="div">or with email</div>`
        : ''
    }

    <form id="form-signin"${isSignup ? ' hidden' : ''} novalidate>
      <div class="field">
        <label for="si-id">Email or username</label>
        <input id="si-id" name="identifier" type="text" class="inp" autocomplete="username" placeholder="you@example.com or @handle" required />
      </div>
      <div class="field">
        <label for="si-pw">Password</label>
        <input id="si-pw" name="password" type="password" class="inp" autocomplete="current-password" placeholder="Your password" required />
      </div>
      <button type="submit" class="submit">Sign in</button>
    </form>

    <form id="form-signup"${isSignup ? '' : ' hidden'} novalidate>
      <div class="field">
        <label for="su-email">Email</label>
        <input id="su-email" name="email" type="email" class="inp" autocomplete="email" placeholder="you@example.com" required />
      </div>
      <div class="field">
        <label for="su-handle">Username</label>
        <div class="handle-box">
          <span>@</span>
          <input id="su-handle" name="handle" type="text" autocomplete="username" spellcheck="false" maxlength="20" placeholder="yourname" required />
        </div>
        <div id="su-handle-hint" class="hint">3–20 lowercase letters, numbers, or underscores</div>
      </div>
      <div class="field">
        <label for="su-name">Display name <span class="opt">(optional)</span></label>
        <input id="su-name" name="displayName" type="text" class="inp" autocomplete="name" maxlength="50" placeholder="How people see you" />
      </div>
      <div class="field">
        <label for="su-pw">Password</label>
        <input id="su-pw" name="password" type="password" class="inp" autocomplete="new-password" minlength="8" maxlength="128" placeholder="At least 8 characters" required />
      </div>
      <button type="submit" class="submit">Create account</button>
    </form>

    <p class="note">You can customize your handle and profile any time. <a href="/privacy">Privacy Policy</a></p>
  </main>
  <script>
  (function(){
    var nextPath=${safeNextJson};
    var tIn=document.getElementById('tab-signin'),tUp=document.getElementById('tab-signup');
    var fIn=document.getElementById('form-signin'),fUp=document.getElementById('form-signup');
    var err=document.getElementById('auth-err'),hd=document.getElementById('auth-heading');
    var hInp=document.getElementById('su-handle'),hHint=document.getElementById('su-handle-hint');
    function showErr(m){if(!m){err.hidden=true;err.textContent='';return;}err.textContent=m;err.hidden=false;}
    function setMode(m){
      var up=m==='signup';
      tIn.setAttribute('aria-selected',String(!up));
      tUp.setAttribute('aria-selected',String(up));
      fIn.hidden=up;fUp.hidden=!up;
      hd.textContent=up?'Create your Wren account':'Sign in to Wren';
      showErr('');
    }
    tIn.addEventListener('click',function(){setMode('signin');});
    tUp.addEventListener('click',function(){setMode('signup');});
    if(location.hash==='#signup'||new URLSearchParams(location.search).get('mode')==='signup')setMode('signup');
    var hTimer=null,hSeq=0;
    hInp.addEventListener('input',function(){
      var v=hInp.value.replace(/^@/,'').toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,20);
      if(hInp.value!==v)hInp.value=v;
      clearTimeout(hTimer);
      var seq=++hSeq;
      if(!v){hHint.className='hint';hHint.textContent='3–20 lowercase letters, numbers, or underscores';return;}
      if(v.length<3){hHint.className='hint bad';hHint.textContent='Must be at least 3 characters.';return;}
      hHint.className='hint';hHint.textContent='Checking availability…';
      hTimer=setTimeout(function(){
        fetch('/api/auth/check-handle?handle='+encodeURIComponent(v),{headers:{Accept:'application/json'}})
          .then(function(r){return r.json();})
          .then(function(d){
            if(seq!==hSeq)return;
            if(d.available){hHint.className='hint ok';hHint.textContent='@'+d.normalized+' is available';}
            else{hHint.className='hint bad';hHint.textContent=d.reason||'Username is not available.';}
          }).catch(function(){});
      },220);
    });
    async function postJson(url,body,btn,busyText,idleText){
      showErr('');btn.disabled=true;btn.textContent=busyText;
      try{
        var r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)});
        var d=await r.json().catch(function(){return{};});
        if(!r.ok){showErr((d.error&&d.error.message)||'Something went wrong. Please try again.');btn.disabled=false;btn.textContent=idleText;return;}
        location.assign(nextPath);
      }catch(e){showErr('Could not reach Wren. Please try again.');btn.disabled=false;btn.textContent=idleText;}
    }
    fIn.addEventListener('submit',function(e){
      e.preventDefault();
      var id=document.getElementById('si-id').value.trim(),pw=document.getElementById('si-pw').value;
      if(!id||!pw){showErr('Enter your email or username and password.');return;}
      postJson('/api/auth/login',{identifier:id,password:pw},fIn.querySelector('.submit'),'Signing in…','Sign in');
    });
    fUp.addEventListener('submit',function(e){
      e.preventDefault();
      var email=document.getElementById('su-email').value.trim(),handle=hInp.value.trim(),name=document.getElementById('su-name').value.trim(),pw=document.getElementById('su-pw').value;
      if(!email||!handle||!pw){showErr('Email, username, and password are required.');return;}
      postJson('/api/auth/signup',{email:email,handle:handle,displayName:name||undefined,password:pw},fUp.querySelector('.submit'),'Creating account…','Create account');
    });
  })();
  </script>
</body>
</html>`;
}
