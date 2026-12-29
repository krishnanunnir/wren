import { existsSync, readdirSync, readFileSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
  zstdCompressSync,
} from 'node:zlib';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';

import { DB_PATH, getDb, setCurrentUserId, stmt } from './db/connection.ts';
import { isGoogleEnabled } from './auth/google.ts';
import { seedDatabase } from './seed/run-seed.ts';
import { isSimEnabled, startSimulator } from './engine/simulator.ts';
import { api, buildBootstrapPayload } from './routes/api.ts';
import { renderAppShellHtml, renderSignInHtml } from './ssr.ts';

try {
  module.enableCompileCache?.();
} catch {
  // Read-only filesystem or unsupported Node version: continue normally.
}

const PORT = Number.parseInt(process.env.PORT ?? '3001', 10) || 3001;
const HOST = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const DEMO_MODE = process.env.WREN_DEMO === '1';

const distDir = path.resolve(import.meta.dirname, '../dist');
const assetsDir = path.join(distDir, 'assets');
const indexHtmlPath = path.join(distDir, 'index.html');
const hasDist = existsSync(indexHtmlPath);
const rawIndexHtml = hasDist ? readFileSync(indexHtmlPath, 'utf8') : '';

interface CachedAsset {
  raw: Buffer;
  zstd: Buffer | null;
  br: Buffer | null;
  gz: Buffer | null;
  contentType: string;
}

const MIME_BY_EXT: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const COMPRESSIBLE_EXT = new Set(['.js', '.css', '.svg', '.json']);
const COMPRESSIBLE_CT = /^(text\/|application\/json|application\/javascript|image\/svg\+xml)/i;

// Pre-load & pre-compress all content-hashed Vite assets into RAM at startup:
// Brotli q=11 (-8% smaller wire size) + Zstd q=11 + Gzip q=6, zero disk I/O at runtime.
const assetCache = new Map<string, CachedAsset>();
const earlyLinkHeaders: string[] = [];
const coreJsAssets: string[] = [];
let inlinedIndexCss = '';
let indexCssAssetPath = '';
let buildVersion = 'dev';

if (hasDist && existsSync(assetsDir)) {
  const hashParts: string[] = [];
  for (const name of readdirSync(assetsDir).sort()) {
    const ext = path.extname(name).toLowerCase();
    const contentType = MIME_BY_EXT[ext];
    if (!contentType) continue;
    const raw = readFileSync(path.join(assetsDir, name));
    const compressible = COMPRESSIBLE_EXT.has(ext) && raw.byteLength >= 512;
    const zstd = compressible
      ? zstdCompressSync(raw, {
          params: { [zlibConstants.ZSTD_c_compressionLevel]: 11 },
        })
      : null;
    const br = compressible
      ? brotliCompressSync(raw, {
          params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
        })
      : null;
    const gz = compressible ? gzipSync(raw, { level: 6 }) : null;
    assetCache.set(`/assets/${name}`, { raw, zstd, br, gz, contentType });

    // Inline the main stylesheet (~11 KB Brotli) into HTML so logged-in pages have
    // zero render-blocking CSS round-trips, and only modulepreload core JS bundles
    // (avoiding font preloads that compete with React/app hydration bandwidth).
    if (ext === '.css' && name.startsWith('index-')) {
      inlinedIndexCss = raw.toString('utf8');
      indexCssAssetPath = `/assets/${name}`;
      hashParts.push(name);
    } else if (ext === '.js' && (name.startsWith('index-') || name.startsWith('vendor-react-'))) {
      coreJsAssets.push(`/assets/${name}`);
      earlyLinkHeaders.push(`</assets/${name}>; rel=modulepreload`);
      hashParts.push(name);
    }
  }
  if (hashParts.length > 0) {
    buildVersion = hashParts.join('-').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64);
  }
}

const indexHtmlBase = (() => {
  if (!rawIndexHtml) return '';
  if (!inlinedIndexCss || !indexCssAssetPath) return rawIndexHtml;
  const escapedPath = indexCssAssetPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const linkRe = new RegExp(`<link[^>]+href="${escapedPath}"[^>]*>`, 'i');
  const styleTag = `<style data-wren-css="1">${inlinedIndexCss.replace(/<\/style/gi, '<\\/style')}</style>`;
  return linkRe.test(rawIndexHtml)
    ? rawIndexHtml.replace(linkRe, styleTag)
    : rawIndexHtml.replace('</head>', `    ${styleTag}\n  </head>`);
})();

const linkHeaderValue = earlyLinkHeaders.join(', ');

const prefetchLinksHtml = coreJsAssets
  .map((assetPath) => `<link rel="prefetch" href="${assetPath}" as="script" crossorigin />`)
  .join('\n  ');

const serviceWorkerJs = `/* Wren build ${buildVersion} */
const BUILD_ID = ${JSON.stringify(buildVersion)};
const ASSET_CACHE = 'wren-assets-' + BUILD_ID;
const SHELL_CACHE = 'wren-shell-' + BUILD_ID;
const PRECACHE = ${JSON.stringify(coreJsAssets)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(ASSET_CACHE).then((c) => c.addAll(PRECACHE)).catch(() => undefined).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== ASSET_CACHE && k !== SHELL_CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_AUTH_CACHE') {
    event.waitUntil(caches.delete(SHELL_CACHE));
  }
});

async function refreshShell(req, cacheKey) {
  try {
    const res = await fetch(req, { credentials: 'same-origin' });
    if (res.ok && res.headers.get('x-wren-auth') === '1') {
      const html = await res.text();
      const marked = html.replace('</head>', '<meta name="wren-sw-stale" content="1" /></head>');
      const headers = new Headers(res.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(cacheKey, new Response(marked, { status: 200, headers }));
      return;
    }
    if (res.headers.get('x-wren-auth') === '0') {
      await caches.delete(SHELL_CACHE);
    }
  } catch {
    // offline or transient failure: leave existing cache intact
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/privacy' || url.pathname === '/sw.js') return;

  // Content-hashed immutable assets: instant 0ms cache-first.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // Authenticated Home navigation: instant stale-while-revalidate shell (<30ms paint)
  // while revalidating fresh session + feed in the background.
  if (
    req.mode === 'navigate' &&
    (url.pathname === '/' || url.pathname === '/home') &&
    !url.searchParams.has('auth_error') &&
    !url.searchParams.has('next')
  ) {
    const cacheKey = new Request(self.location.origin + '/__wren_home_shell__');
    let resolveBg;
    const bgDone = new Promise((r) => {
      resolveBg = r;
    });
    event.waitUntil(bgDone);
    event.respondWith(
      caches
        .open(SHELL_CACHE)
        .then(async (cache) => {
          const hit = await cache.match(cacheKey);
          if (hit) {
            void refreshShell(req, cacheKey).finally(resolveBg);
            return hit;
          }
          const res = await fetch(req);
          if (res.ok && res.headers.get('x-wren-auth') === '1') {
            const clone = res.clone();
            void clone
              .text()
              .then((html) => {
                const marked = html.replace('</head>', '<meta name="wren-sw-stale" content="1" /></head>');
                const headers = new Headers(clone.headers);
                headers.delete('content-encoding');
                headers.delete('content-length');
                return cache.put(cacheKey, new Response(marked, { status: 200, headers }));
              })
              .catch(() => undefined)
              .finally(resolveBg);
          } else if (res.headers.get('x-wren-auth') === '0') {
            void caches.delete(SHELL_CACHE).catch(() => undefined).finally(resolveBg);
          } else {
            resolveBg();
          }
          return res;
        })
        .catch((err) => {
          resolveBg();
          throw err;
        }),
    );
  }
});
`;

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const app = new Hono();

// Native Node 26 compression (zstd-3 → br-4 → gzip-6) for dynamic HTML & JSON.
// Explicitly skips SSE `/api/stream` and pre-compressed `/assets/*`.
app.use('*', async (c, next) => {
  const reqPath = c.req.path;
  if (reqPath === '/api/stream' || reqPath.startsWith('/assets/')) {
    return next();
  }
  await next();
  const res = c.res;
  if (
    !res ||
    res.status === 204 ||
    res.status === 304 ||
    res.headers.has('content-encoding')
  ) {
    return;
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!COMPRESSIBLE_CT.test(ct)) return;
  const accept = c.req.header('accept-encoding') ?? '';
  const wantZstd = accept.includes('zstd');
  const wantBr = !wantZstd && accept.includes('br');
  const wantGzip = !wantZstd && !wantBr && accept.includes('gzip');
  if (!wantZstd && !wantBr && !wantGzip) return;

  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.byteLength < 512) {
    c.res = new Response(new Uint8Array(raw), { status: res.status, headers: res.headers });
    return;
  }

  let encoded: Buffer;
  let encName: string;
  if (wantZstd) {
    encoded = zstdCompressSync(raw, {
      params: { [zlibConstants.ZSTD_c_compressionLevel]: 3 },
    });
    encName = 'zstd';
  } else if (wantBr) {
    encoded = brotliCompressSync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
    });
    encName = 'br';
  } else {
    encoded = gzipSync(raw, { level: 6 });
    encName = 'gzip';
  }

  const headers = new Headers(res.headers);
  headers.set('Content-Encoding', encName);
  headers.set('Content-Length', String(encoded.byteLength));
  headers.append('Vary', 'Accept-Encoding');
  c.res = new Response(new Uint8Array(encoded), { status: res.status, headers });
});

app.route('/api', api);

app.get('/privacy', (c) => {
  c.header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  return c.html(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Privacy Policy — Wren</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      background: #f2f3ef;
      color: #141718;
      font-family: "Source Sans 3", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 16px;
      line-height: 1.6;
    }
    main {
      max-width: 620px;
      margin: 0 auto;
      padding: 40px 20px 64px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      color: #141718;
      text-decoration: none;
      font-weight: 800;
      font-size: 21px;
      letter-spacing: -0.03em;
    }
    .card {
      margin-top: 24px;
      border: 1px solid #dfe3dc;
      border-radius: 15px;
      padding: 28px;
      background: #ffffff;
      box-shadow: 0 1px 2px rgb(20 23 24 / 0.035), 0 4px 12px rgb(20 23 24 / 0.015);
    }
    h1 {
      margin: 0 0 12px;
      font-size: 24px;
      line-height: 1.25;
      letter-spacing: -0.025em;
    }
    p { margin: 0 0 14px; color: #4b545c; }
    p:last-child { margin-bottom: 0; }
    a { color: #095243; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .back {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-top: 20px;
      font-size: 14px;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <main>
    <a class="brand" href="/">
      <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#0e6b58"/>
        <path d="M7.5 10.5L12 22.5L16 12.5L20 22.5L24.5 10.5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span>Wren</span>
    </a>
    <article class="card">
      <h1>Privacy Policy</h1>
      <p>When you sign in with Google, Wren uses your basic Google profile information (account ID, display name, email address, and profile picture) solely to create and authenticate your Wren account.</p>
      <p>Wren stores your posts, follows, likes, bookmarks, and feed preferences in its application database so the service works. We do not sell your data or share it with third parties.</p>
      <p>To request account or data deletion, contact <a href="mailto:krishnanunnir97@gmail.com">krishnanunnir97@gmail.com</a>.</p>
    </article>
    <a class="back" href="/">← Back to Wren</a>
  </main>
</body>
</html>`);
});

if (hasDist) {
  const staticRoot = path.relative(process.cwd(), distDir) || '.';
  // Serve content-hashed /assets/* directly from RAM with pre-compressed Zstd/Brotli/Gzip.
  app.get('/assets/*', (c) => {
    const entry = assetCache.get(c.req.path);
    if (!entry) return c.notFound();
    const accept = c.req.header('accept-encoding') ?? '';
    const headers: Record<string, string> = {
      'Content-Type': entry.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      Vary: 'Accept-Encoding',
    };
    let payload: Buffer = entry.raw;
    if (entry.br && accept.includes('br')) {
      // br-11 beats zstd-11 on JS/CSS wire bytes; prefer br when available.
      payload = entry.br;
      headers['Content-Encoding'] = 'br';
    } else if (entry.zstd && accept.includes('zstd')) {
      payload = entry.zstd;
      headers['Content-Encoding'] = 'zstd';
    } else if (entry.gz && accept.includes('gzip')) {
      payload = entry.gz;
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = String(payload.byteLength);
    return new Response(new Uint8Array(payload), { status: 200, headers });
  });
  // Build-versioned Service Worker for instant 0ms asset loads and <30ms repeat
  // logged-in visits (stale-while-revalidate shell, auto-invalidated on deploy/logout).
  app.get('/sw.js', (c) => {
    c.header('Content-Type', 'text/javascript; charset=utf-8');
    c.header('Cache-Control', 'no-store, no-cache, max-age=0, must-revalidate');
    c.header('CDN-Cache-Control', 'no-store');
    c.header('Service-Worker-Allowed', '/');
    return c.body(serviceWorkerJs);
  });

  // Static files outside /assets/* (favicon, robots, etc.), never intercepting `/` or `/index.html`
  // so the SPA handler below always injects inlined CSS, SSR shell, and __WREN_BOOTSTRAP__.
  const staticHandler = serveStatic({ root: staticRoot });
  app.use('/*', async (c, next) => {
    if (c.req.path === '/' || c.req.path === '/index.html') return next();
    return staticHandler(c, next);
  });
  app.get('*', (c) => {
    const db = getDb();
    const reqPath = c.req.path.replace(/\/+$/, '') || '/';
    const isHome = reqPath === '/' || reqPath === '/home' || reqPath === '/algorithm' || reqPath === '/lab';
    const tab = c.req.query('tab') === 'following' ? 'following' : 'for_you';
    const payload = buildBootstrapPayload(c, db, { tab, includeFeed: isHome, feedLimit: 12 });

    c.header('Cache-Control', 'private, no-store');
    c.header('CDN-Cache-Control', 'no-store');

    // Zero-JS instant SSR Sign-In page for signed-out visitors: paints on the
    // first HTTP response without waiting for React, CSS, fonts, or lazy chunks.
    if (!payload.session.user && payload.session.authRequired) {
      c.header('X-Wren-Auth', '0');
      const rawUrl = new URL(c.req.url);
      const authError = rawUrl.searchParams.get('auth_error');
      const initialMode = rawUrl.searchParams.get('mode') === 'signup' ? 'signup' : 'signin';
      rawUrl.searchParams.delete('auth_error');
      rawUrl.searchParams.delete('mode');
      const nextPath = `${rawUrl.pathname}${rawUrl.search}` || '/home';
      return c.html(
        renderSignInHtml({
          googleEnabled: payload.session.googleEnabled,
          authError,
          nextPath,
          prefetchLinksHtml,
          initialMode,
        }),
      );
    }

    const user = payload.session.user;
    const isAuthenticatedReady = Boolean(user && !user.needsOnboarding);
    c.header('X-Wren-Auth', isAuthenticatedReady ? '1' : '0');

    // Non-parser-blocking JSON script tag (doesn't wait on CSSOM like executable <script>).
    const bootstrapTag = `<script id="__wren_bootstrap" type="application/json">${safeInlineJson(payload)}</script>`;
    let html = indexHtmlBase;
    if (user?.avatarUrl?.startsWith('https://lh3.googleusercontent.com/')) {
      html = html.replace(
        '<title>',
        '<link rel="preconnect" href="https://lh3.googleusercontent.com" crossorigin />\n    <title>',
      );
    }
    if (isAuthenticatedReady) {
      const ssrShell = renderAppShellHtml(payload, reqPath);
      if (ssrShell) {
        html = html.replace('<div id="root"></div>', `<div id="root">${ssrShell}</div>`);
      }
    }
    html = html.replace('</body>', `    ${bootstrapTag}\n  </body>`);
    if (linkHeaderValue) c.header('Link', linkHeaderValue);
    return c.html(html);
  });
} else {
  app.get('/', (c) =>
    c.text('Wren API is up. Run `npm run build` to serve the UI from dist/, or use the Vite dev server on :5173.'),
  );
}

const db = getDb();
if (DEMO_MODE) {
  await seedDatabase(db);
  startSimulator(db);
} else if (!isGoogleEnabled()) {
  // Local dev without Google OAuth: ensure one minimal local account exists (no fake posts).
  const count = stmt(db, 'SELECT COUNT(*) AS n FROM users').get() as { n: number } | undefined;
  if (Number(count?.n ?? 0) === 0) {
    const now = Date.now();
    const info = stmt(
      db,
      `INSERT INTO users (
         handle, display_name, bio, location, website,
         avatar_seed, avatar_color, avatar_url, banner_color,
         verified_type, followers_count, following_count, posts_count,
         joined_at, is_me, persona_topics_json, persona_style, quality_score
       ) VALUES ('you', 'You', '', '', '', 'you', 'deep-teal', '', '#0f172a', 'none', 0, 0, 0, ?, 1, '[]', 'human', 0.65)`,
    ).run(now);
    setCurrentUserId(db, Number(info.lastInsertRowid));
  }
}

const server = serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  const ui = hasDist ? 'ui: dist/' : 'ui: not built (vite :5173)';
  const sim = isSimEnabled() ? 'on' : 'off';
  console.log(`wren  http://${HOST}:${info.port}  db: ${path.relative(process.cwd(), DB_PATH)}  ${ui}  sim: ${sim}`);
});

if ('keepAliveTimeout' in server) {
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
}

export { app };
