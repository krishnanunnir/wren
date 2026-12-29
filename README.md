# Wren

A fast, light-theme Twitter-style social web app powered by a 5-stage real-time feed ranking engine, online EMA interest learning, SQLite FTS5 search, and live SSE updates.

**Live site:** [https://wren.bizzaretor.com](https://wren.bizzaretor.com)

## Quick start

```bash
cd ~/Projects/wren
npm run dev
```

- Web client: `http://localhost:5173`
- API + SSE server: `http://127.0.0.1:3001`

### Production single-server mode

```bash
npm run build
npm start
```

Serves both the built SPA and `/api` + `/api/stream` on `http://127.0.0.1:3001`.

## Commands

| Command | Description |
|---|---|
| `npm run dev` | Run API server (Node 26 native TS) + Vite dev server concurrently |
| `npm run build` | Production Vite build into `dist/` |
| `npm start` | Start production Hono server serving `dist/` + `/api` |
| `npm run seed` | Seed `data/wren.db` (pass `-- --force` to reseed fresh) |
| `npm run test:algo` | Run 86-check ranking engine verification & latency benchmark |
| `npm run typecheck` | Strict TypeScript check (`erasableSyntaxOnly`) for client + server |

## What's inside

- **5-stage feed ranking engine** (`server/engine/ranking.ts`, `server/engine/profile.ts`):
  - 6 index-backed SQL candidate lanes (in-network, 2-hop social proof, topic affinity, velocity breakout, UCB1 exploration, recency rescue).
  - Online EMA learner updating from both explicit actions (reply, quote, bookmark, repost, like, follow, poll vote, not interested, mute) and implicit passive signals (`IntersectionObserver` dwell time normalized against `expectedReadMs` + fast-scroll skip detection).
  - 7-head multi-action scorer with Wilson lower bound, momentum velocity, asymmetric length fit, per-topic half-life decay, and bounded-heap diversity mixer (author gap ≥ 3 slots, topic anti-clustering, variable-ratio serendipity slots).
  - Exact log-space additive `WhyShown` attribution on every post + live **Algorithm Studio** (`/algorithm`) with 6 real-time tuning dials.
- **Twitter-grade light-theme UX**:
  - 3-column responsive layout, hairline timeline rows, rolling odometer engagement counters, spring heart-burst animation, hover profile cards, interactive polls, multi-post threads, quote posts, code cards, link previews, Community Notes, and custom SVG charts/diagrams.
  - Full composer (280-char circular ring, thread builder, poll builder, code snippet & visual card attachments).
  - Keyboard shortcuts (`J`/`K` navigate, `L` like, `T` repost, `R` reply, `B` bookmark, `N` compose, `/` search, `?` help, `G H/E/N/B/A` jump).
  - Live SSE network simulation (trickling fresh posts behind a no-jolt "Show N new posts" pill + topic-aware persona reactions arriving 4.5–28s after you post).

## Google Sign-In & Multi-User Auth

Wren supports Google OAuth 2.0 (Authorization Code + PKCE) with HttpOnly SQLite-backed cookie sessions and per-user ranking profiles, follows, bookmarks, and notifications.

- **Local dev (zero setup):** When `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are unset, Wren creates a single local account with no fake posts (pass `WREN_DEMO=1` to auto-seed demo personas & run the live simulator).
- **Google Sign-In enabled:** Copy `.env.example` to `.env`, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and `WREN_BASE_URL`, and register `<WREN_BASE_URL>/api/auth/google/callback` as an Authorized Redirect URI in Google Cloud Console (**Google Auth Platform → Clients → Web application**).

## Hosting on GCP

**Production deployment:** [https://wren.bizzaretor.com](https://wren.bizzaretor.com) — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the full architecture, one-command redeploy (`./deploy/redeploy.sh`), backups, and troubleshooting.

Two provisioning scripts are included under `deploy/`:

1. **Always Free Compute Engine (`e2-micro`, recommended for persistent SQLite):**
   ```bash
   GCP_PROJECT_ID=<your-project-id> ./deploy/gcp-vm-deploy.sh
   ```
   Provisions a Debian 12 `e2-micro` VM with a persistent 30 GB disk, Docker, and Caddy for automatic HTTPS.

2. **Cloud Run (zero-VM deploy, ephemeral SQLite across restarts):**
   ```bash
   GCP_PROJECT_ID=<your-project-id> ./deploy/gcp-cloudrun.sh
   ```
   Builds the included `Dockerfile` (`node:26-slim`) and deploys with `--max-instances 1` and 3600s SSE timeout.

## License

- **Source code:** Licensed under the [MIT License](LICENSE).
- **Data, authored seed content, and brand assets:** Copyright © 2026 Krishnanunni R. All Rights Reserved — see [DATA_LICENSE.md](DATA_LICENSE.md). You are free to fork, modify, and self-host the code under MIT with your own data and branding.
