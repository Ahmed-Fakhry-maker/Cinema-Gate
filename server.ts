import 'dotenv/config';
import express from 'express';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createDatabase } from './src/server/db.ts';
import { createApp } from './src/server/app.ts';
import { configuredSiteUrl } from './src/server/page-head.ts';

const PORT = Number(process.env.PORT ?? 3000);
// The dev server exposes source files, so keep it on this computer unless HOST says otherwise.
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

async function startServer() {
  const db = createDatabase();
  const production = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');
  // In development Vite builds index.html as it's asked for; in production it's the built copy.
  const vite = production ? null : await (await import('vite')).createServer({
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const builtPage = production ? readFile(path.join(distPath, 'index.html'), 'utf8') : null;
  // The live site's page headers. Plain http here would break if requests were upgraded to https.
  const { headers } = JSON.parse(readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
    headers: Array<{ headers: Array<{ key: string; value: string }> }>;
  };
  const app = createApp(db, {
    pages: {
      template: (req) => vite
        ? readFile(path.resolve(process.cwd(), 'index.html'), 'utf8').then((html) => vite.transformIndexHtml(req.originalUrl, html))
        : builtPage!,
      headers: production
        ? headers[0].headers.map(({ key, value }) => ({ key, value: value.replace('; upgrade-insecure-requests', '') }))
        : undefined,
      siteUrl: configuredSiteUrl(process.env),
    },
  });
  app.use(vite ? vite.middlewares : express.static(distPath));

  const server = app.listen(PORT, HOST, () => {
    console.log(`Cinema Gate server listening on http://localhost:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const timeout = setTimeout(() => process.exit(1), 25_000);
    timeout.unref();
    server.close(() => {
      db.close();
      clearTimeout(timeout);
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled async rejection:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
