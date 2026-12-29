import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';

import { DB_PATH, getDb } from './db/connection.ts';
import { seedDatabase } from './seed/run-seed.ts';
import { isSimEnabled, startSimulator } from './engine/simulator.ts';
import { api } from './routes/api.ts';

const PORT = Number.parseInt(process.env.PORT ?? '3001', 10) || 3001;
const HOST = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

const distDir = path.resolve(import.meta.dirname, '../dist');
const indexHtmlPath = path.join(distDir, 'index.html');
const hasDist = existsSync(indexHtmlPath);

const app = new Hono();

app.route('/api', api);

app.get('/privacy', (c) =>
  c.html(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Wren Privacy Policy</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 640px; margin: 48px auto; padding: 0 20px; color: #0f1419; line-height: 1.6; }
    h1 { font-size: 24px; margin-bottom: 12px; }
    p { color: #536471; }
  </style>
</head>
<body>
  <h1>Wren Privacy Policy</h1>
  <p>When you sign in with Google, Wren uses your basic Google profile information (account ID, display name, email address, and profile picture) solely to create and authenticate your Wren account.</p>
  <p>Wren stores your posts, follows, likes, bookmarks, and feed preferences in its application database so the service works. We do not sell your data or share it with third parties.</p>
  <p>To request account or data deletion, contact <a href="mailto:krishnanunnir97@gmail.com">krishnanunnir97@gmail.com</a>.</p>
</body>
</html>`),
);

if (hasDist) {
  const staticRoot = path.relative(process.cwd(), distDir) || '.';
  app.use('/*', serveStatic({ root: staticRoot }));
  app.get('*', (c) => c.html(readFileSync(indexHtmlPath, 'utf8')));
} else {
  app.get('/', (c) =>
    c.text('Wren API is up. Run `npm run build` to serve the UI from dist/, or use the Vite dev server on :5173.'),
  );
}

const db = getDb();
await seedDatabase(db);
startSimulator(db);

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  const ui = hasDist ? 'ui: dist/' : 'ui: not built (vite :5173)';
  const sim = isSimEnabled() ? 'on' : 'off';
  console.log(`wren  http://${HOST}:${info.port}  db: ${path.relative(process.cwd(), DB_PATH)}  ${ui}  sim: ${sim}`);
});

export { app };
