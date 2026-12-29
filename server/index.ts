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
