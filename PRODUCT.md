# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are tech-leaning people — builders, engineers, and designers — looking for a fast, calm, small/indie alternative to Twitter/X. They use Wren to follow peers, share short posts, threads, polls, code snippets, and structured ideas, and scan a high-signal feed without algorithmic noise or social-media bloat.

## Product Purpose

Wren is a live microblogging social web app at `https://wren.bizzaretor.com`. It exists to give its community a responsive, uncluttered place to write, discuss, and discover posts, where success means a single Home feed that feels consistently relevant and fast to read without demanding manual curation or tuning.

## Positioning

Invisible-craft real-time ranking on a single unified Home feed. Behind the scenes, Wren runs a 5-stage ranking engine with online EMA interest learning driven by both explicit actions (replies, quotes, bookmarks, reposts, likes, follows, poll votes, topic mutes/feedback) and implicit passive reading signals (dwell time normalized against expected read length and fast-scroll skips), paired with diversity mixing — delivering a high-signal, varied stream quietly, without multi-tab feed friction or exposed algorithm-tuning clutter.

## Operating Context

- **Web across desktop and mobile:** Daily reading and posting in desktop and mobile browsers, with keyboard-first navigation on desktop (`J`/`K`, `L`, `T`, `R`, `B`, `N`, `/`, `?`, and `G` jumps) and responsive mobile navigation.
- **Live stream:** Real-time updates arrive over SSE (`/api/stream`), buffering incoming posts behind a non-disruptive new-posts pill while updating engagement counts and notifications live.
- **Entry & identity:** Users sign in with Google, claim a unique `@handle` and optional display name/bio in one-step onboarding, and land directly in the unified Home feed.
- **Local vs. production:** Production runs with real accounts and real posts only; local development supports an opt-in seeded demo corpus and background simulator via `WREN_DEMO=1`.

## Capabilities and Constraints

- **Binding product constraints:**
  - Web-only platform.
  - Light-theme-only (no dark mode).
- **Current product capabilities:**
  - Surfaces: Unified Home feed (`/` / `/home`), Explore (`/explore`, 10 curated topics in `shared/topics.ts`), SQLite FTS5 Search (`/search`), Notifications (`/notifications`), Bookmarks (`/bookmarks`), Profiles (`/u/:handle`), Thread detail (`/post/:id`), Sign-in, Onboarding, and Privacy Policy (`/privacy`).
  - Publishing: 280-character posts, multi-post threads, replies, quote posts, 2–4 option polls, syntax-highlighted code cards, and preset SVG chart/diagram/metric cards.
  - Engagement & controls: Likes, reposts, quotes, replies, bookmarks, follows, poll voting, per-post feedback (`show_more_like_this`, `not_interested`, `mute_topic`), and hover profile cards.
  - Architecture: React 19 + TypeScript + Vite + Tailwind CSS v4 SPA served by Hono on Node 26 native TypeScript with SQLite (WAL + FTS5), inline `/api/bootstrap` hydration, Google OAuth 2.0 + PKCE cookie sessions, and SSE; deployed on a GCP `e2-micro` VM behind Caddy and Cloudflare (`docs/DEPLOYMENT.md`).
- **Explicitly open / undecided decisions:**
  - Whether to keep single-VM SQLite hosting long-term or scale out infrastructure as usage grows.
  - Whether to add authentication methods beyond Google Sign-In.
  - Whether to expand post attachments beyond text, polls, code, and structured cards (e.g., user-uploaded photos or video).
  - Whether any user-facing ranking explainability or controls (such as the currently hidden `/algorithm` view and stripped `whyShown` payload) should return later.
  - Future community governance, moderation, or invite policies if registration opens wider.

## Brand Commitments

- **Name & domain:** Wren (`https://wren.bizzaretor.com`).
- **Binding visual constraint:** Light-theme-only (`color-scheme: light`; no dark mode).
- **Existing assets:** Geometric "W" monogram (`WrenMark` in `src/components/Icons.tsx` and inline SVG favicon in `index.html`); published Privacy Policy at `/privacy` (`server/index.ts`).
- **Voice:** Direct, concise, plainspoken microcopy without hype or filler (e.g., "Sign in to join the feed", "Your post is live.", "That action did not stick. Try again.").

## Evidence on Hand

- Live production app at `https://wren.bizzaretor.com` and Privacy Policy at `https://wren.bizzaretor.com/privacy`.
- Ranking engine and 86-check verification/benchmark harness (`server/engine/ranking.ts`, `server/engine/profile.ts`, `server/engine/verify.ts`, `npm run test:algo`).
- Opt-in local demo seed data for development/testing only (`server/seed/personas.ts`, `server/seed/posts.ts` via `WREN_DEMO=1`).
- **Absences (do not fabricate):** No public user counts, testimonials, press quotes, customer logos, benchmarks published as marketing claims, or monetization/pricing tiers exist.

## Product Principles

1. **Invisible craft over control-panel clutter:** Ranking should prove itself through the quality of the single Home feed rather than asking users to manage tabs, sliders, or algorithmic settings.
2. **Calm, high-signal reading:** Protect reading flow — buffer live arrivals without layout jolts, reward substantive engagement and actual reading time, and avoid engagement-bait noise.
3. **Instantaneous, web-native speed:** Keep page loads, interactions, optimistic updates, and keyboard workflows fast enough that the app feels immediate on every click and keystroke.
4. **Real community first:** Keep production grounded in authentic accounts and posts; demo personas and simulated traffic stay strictly opt-in for local development.
