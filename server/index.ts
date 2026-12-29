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
const preloadLinks: string[] = [];
const earlyLinkHeaders: string[] = [];

if (hasDist && existsSync(assetsDir)) {
  for (const name of readdirSync(assetsDir)) {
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

    // Preload critical Latin variable fonts immediately on HTML parse + HTTP Link header.
    if (
      ext === '.woff2' &&
      (name.startsWith('source-sans-3-latin-wght') || name.startsWith('schibsted-grotesk-latin-wght'))
    ) {
      preloadLinks.push(
        `<link rel="preload" href="/assets/${name}" as="font" type="font/woff2" crossorigin />`,
      );
      earlyLinkHeaders.push(`</assets/${name}>; rel=preload; as=font; type="font/woff2"; crossorigin`);
    } else if (ext === '.css' && name.startsWith('index-')) {
      earlyLinkHeaders.push(`</assets/${name}>; rel=preload; as=style`);
    } else if (ext === '.js' && (name.startsWith('index-') || name.startsWith('vendor-react-'))) {
      earlyLinkHeaders.push(`</assets/${name}>; rel=modulepreload`);
    }
  }
}

const indexHtmlBase = preloadLinks.length
  ? rawIndexHtml.replace('<title>', `${preloadLinks.join('\n    ')}\n    <title>`)
  : rawIndexHtml;
const linkHeaderValue = earlyLinkHeaders.join(', ');

const prefetchLinksHtml = (() => {
  const tags: string[] = [];
  for (const assetPath of assetCache.keys()) {
    if (
      assetPath.startsWith('/assets/index-') ||
      assetPath.startsWith('/assets/vendor-react-') ||
      assetPath.startsWith('/assets/schibsted-grotesk-latin-wght') ||
      assetPath.startsWith('/assets/source-sans-3-latin-wght')
    ) {
      tags.push(`<link rel="prefetch" href="${assetPath}" crossorigin />`);
    }
  }
  return tags.join('\n  ');
})();

const SIGN_IN_ERRORS: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  token_exchange_failed: 'Could not complete sign-in with Google. Please try again.',
  userinfo_failed: 'Could not fetch your Google profile. Please try again.',
  google_not_configured: 'Google Sign-In is not configured on this server yet.',
  oauth_failed: 'Something went wrong signing in with Google. Please try again.',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSignInHtml(opts: { googleEnabled: boolean; authError: string | null; nextPath: string }): string {
  const safeNext = opts.nextPath.startsWith('/') && !opts.nextPath.startsWith('//') ? opts.nextPath : '/home';
  const loginHref = `/api/auth/google?next=${encodeURIComponent(safeNext === '/' ? '/home' : safeNext)}`;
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
  <link rel="dns-prefetch" href="https://accounts.google.com" />
  <link rel="preconnect" href="https://accounts.google.com" crossorigin />
  ${prefetchLinksHtml}
  <title>Sign in — Wren</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230E6B58'/%3E%3Cg transform='translate(5.5 6.8) scale(0.66)'%3E%3Cpath d='M3.6 6.4 L9.9 25.6 L16 9.2 L22.1 25.6 L28.4 6.4' fill='none' stroke='%23ffffff' stroke-width='5.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/g%3E%3C/svg%3E" />
  <style>
    :root{color-scheme:light}
    *{box-sizing:border-box}
    body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:48px 24px;background:#f2f3ef;color:#141718;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
    .card{width:100%;max-width:420px;background:#fff;border:1px solid #dfe3dc;border-radius:15px;padding:32px;box-shadow:0 1px 2px rgb(20 23 24/.035),0 4px 12px rgb(20 23 24/.015)}
    .brand{display:flex;align-items:center;gap:10px}
    .mark{width:36px;height:36px;border-radius:10px;background:linear-gradient(160deg,#117c66 0%,#0b5949 100%);display:grid;place-items:center;box-shadow:0 1px 2px rgb(14 107 88/.28)}
    .word{font-size:24px;font-weight:800;letter-spacing:-.035em;color:#141718}
    h1{margin:24px 0 0;font-size:26px;font-weight:700;line-height:1.18;letter-spacing:-.03em;color:#141718}
    .sub{margin:8px 0 0;font-size:15px;line-height:1.55;color:#4b545c}
    .err{margin-top:20px;border-radius:12px;border:1px solid rgb(201 48 56/.25);background:#fdecee;padding:10px 14px;font-size:13px;line-height:1.45;color:#a8222a}
    .cta-wrap{margin-top:24px}
    .cta{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;height:48px;padding:0 20px;border-radius:11px;border:1px solid #c8cfc4;background:#fff;color:#141718;font-size:15px;font-weight:600;text-decoration:none;box-shadow:0 1px 2px rgb(20 23 24/.04);transition:border-color .14s ease,background-color .14s ease,transform .09s ease}
    .cta:hover{border-color:#bcdfd4;background:#f6f7f4}
    .cta:active{transform:scale(.99)}
    .cta:focus-visible{outline:2px solid #0e6b58;outline-offset:2px}
    .unconf{border-radius:12px;border:1px solid #dfe3dc;background:#e9ece6;padding:12px 16px;font-size:13px;line-height:1.5;color:#4b545c}
    .note{margin:20px 0 0;font-size:12px;line-height:1.6;color:#4b545c}
    .note a{color:#095243;font-weight:600;text-decoration:none}
    .note a:hover{text-decoration:underline}
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span class="mark" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 32 32" fill="none"><path d="M4.5 7.5L10.5 24.5L16 10.5L21.5 24.5L27.5 7.5" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
      <span class="word">Wren</span>
    </div>
    <h1>Sign in to join the feed</h1>
    <p class="sub">Post, reply, follow people, and get a real-time feed ranked around what you actually read.</p>
    ${errorText ? `<div role="alert" class="err">${escapeHtml(errorText)}</div>` : ''}
    <div class="cta-wrap">
      ${
        opts.googleEnabled
          ? `<a class="cta" href="${escapeHtml(loginHref)}"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1Z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"/></svg><span>Continue with Google</span></a>`
          : `<div class="unconf">Google Sign-In is not configured yet. Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in the server environment to enable sign-in.</div>`
      }
    </div>
    <p class="note">Your Google name and photo create your Wren profile. You can customize your handle and bio any time. <a href="/privacy">Privacy Policy</a></p>
  </main>
</body>
</html>`;
}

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
  // Static files outside /assets/* (favicon, robots, etc.), never intercepting `/` or `/index.html`
  // so the SPA handler below always injects preloads + inline __WREN_BOOTSTRAP__.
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
    const payload = buildBootstrapPayload(c, db, { tab, includeFeed: isHome });

    c.header('Cache-Control', 'private, no-store');
    c.header('CDN-Cache-Control', 'no-store');

    // Zero-JS instant SSR Sign-In page for signed-out visitors: paints on the
    // first HTTP response without waiting for React, CSS, fonts, or lazy chunks.
    if (!payload.session.user && payload.session.authRequired) {
      const rawUrl = new URL(c.req.url);
      const authError = rawUrl.searchParams.get('auth_error');
      rawUrl.searchParams.delete('auth_error');
      const nextPath = `${rawUrl.pathname}${rawUrl.search}` || '/home';
      return c.html(
        renderSignInHtml({
          googleEnabled: payload.session.googleEnabled,
          authError,
          nextPath,
        }),
      );
    }

    // Non-parser-blocking JSON script tag (doesn't wait on CSSOM like executable <script>).
    const bootstrapTag = `<script id="__wren_bootstrap" type="application/json">${safeInlineJson(payload)}</script>`;
    const html = indexHtmlBase.replace('</body>', `    ${bootstrapTag}\n  </body>`);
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
