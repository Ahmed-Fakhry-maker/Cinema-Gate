import express from 'express';
import { createApp } from '../src/server/app.ts';
import { createDatabase } from '../src/server/db.ts';

// Vercel's filesystem is read-only and function instances do not share disk.
// SQLite here is only a disposable movie/identity cache, never durable user data.
const app = express();
const db = createDatabase(':memory:');
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    res.status(503).json({
      error: 'Saving reviews and watchlists requires the persistent backend. Movie browsing is available.',
      code: 'PERSISTENT_STORAGE_REQUIRED',
    });
    return;
  }
  next();
});
app.get('/api/health', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ status: 'ok' });
});
app.use(createApp(db));
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
});

export default app;
