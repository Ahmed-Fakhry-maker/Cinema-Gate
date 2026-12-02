import express from 'express';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { createApp } from './app.ts';
import { FIREBASE_PROJECT_ID } from './auth.ts';
import { createDatabase } from './db.ts';
import { createFirestoreReviewStore } from './reviews.ts';
import { createFirestoreWatchlistStore } from './watchlist.ts';

function configuredFirestore(): Firestore | undefined {
  const credentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (process.env.VERCEL === '1' && useEmulator) {
    console.error('FIRESTORE_EMULATOR_HOST must be unset on Vercel.');
    return undefined;
  }
  if (!credentials && !useEmulator) return undefined;

  try {
    const serviceAccount = credentials ? JSON.parse(credentials) : undefined;
    if (serviceAccount && serviceAccount.project_id !== FIREBASE_PROJECT_ID) {
      throw new Error('Firestore service account project does not match FIREBASE_PROJECT_ID.');
    }
    const name = 'cinema-gate-storage';
    const app = getApps().find((app) => app.name === name) ?? initializeApp({
      projectId: FIREBASE_PROJECT_ID,
      credential: serviceAccount ? cert(serviceAccount) : undefined,
    }, name);
    return getFirestore(app);
  } catch {
    console.error('Cinema Gate Firestore configuration is invalid. Check FIREBASE_SERVICE_ACCOUNT_JSON and FIREBASE_PROJECT_ID.');
    return undefined;
  }
}

// Vercel's filesystem is read-only and function instances do not share disk.
// SQLite here is only a disposable cache. Firestore owns durable user data.
const app = express();
const db = createDatabase(':memory:');
const firestore = configuredFirestore();
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (!firestore && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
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
app.use(createApp(db, firestore ? {
  reviewStore: createFirestoreReviewStore(firestore),
  watchlistStore: createFirestoreWatchlistStore(firestore),
} : undefined));
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
});

export default app;
