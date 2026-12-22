import express from 'express';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { createApp } from './app.ts';
import { FIREBASE_PROJECT_ID } from './auth.ts';
import { createDatabase } from './db.ts';
import { configuredSiteUrl } from './page-head.ts';
import { TEMPLATE_REQUEST_HEADER } from './pages.ts';
import { createFirestoreReportStore } from './reports.ts';
import { createFirestoreReviewStore } from './reviews.ts';
import { createFirestoreWatchlistStore } from './watchlist.ts';
import { createVercelFirestore } from './vercel-firestore.ts';

function configuredFirestore(): Firestore | undefined {
  const credentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const provider = process.env.GCP_WORKLOAD_IDENTITY_PROVIDER;
  const serviceAccountEmail = process.env.GCP_SERVICE_ACCOUNT_EMAIL;
  const useFederation = process.env.VERCEL === '1' && Boolean(provider && serviceAccountEmail);
  const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (process.env.VERCEL === '1' && useEmulator) {
    console.error('FIRESTORE_EMULATOR_HOST must be unset on Vercel.');
    return undefined;
  }
  if (!credentials && !useEmulator && !useFederation) return undefined;

  try {
    const serviceAccount = credentials ? JSON.parse(credentials) : undefined;
    if (serviceAccount && serviceAccount.project_id !== FIREBASE_PROJECT_ID) {
      throw new Error('Firestore service account project does not match FIREBASE_PROJECT_ID.');
    }
    if (useFederation && (
      !/^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/.test(provider!) ||
      !serviceAccountEmail!.endsWith(`@${FIREBASE_PROJECT_ID}.iam.gserviceaccount.com`)
    )) {
      throw new Error('Invalid Firestore workload identity configuration.');
    }
    if (useFederation) {
      return createVercelFirestore(FIREBASE_PROJECT_ID, provider!, serviceAccountEmail!);
    }
    const name = 'cinema-gate-storage';
    const app = getApps().find((app) => app.name === name) ?? initializeApp({
      projectId: FIREBASE_PROJECT_ID,
      credential: serviceAccount ? cert(serviceAccount) : undefined,
    }, name);
    return getFirestore(app);
  } catch {
    console.error('Cinema Gate Firestore configuration is invalid. Check the Firebase project and Google Cloud authentication settings.');
    return undefined;
  }
}

/**
 * Fetches this release's index.html from the address the visitor used, passing on their cookies so a
 * password-protected preview lets it through. Only Vercel's own addresses for this project are trusted.
 */
async function fetchOwnTemplate(req: express.Request): Promise<string> {
  const host = (req.get('host') ?? '').toLowerCase();
  const own = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
    .filter((name): name is string => Boolean(name))
    .map((name) => name.toLowerCase());
  if (!own.includes(host)) throw new Error(`Not fetching index.html from ${host || 'an unknown address'}.`);
  const cookie = req.get('cookie');
  const response = await fetch(`https://${host}/index.html`, {
    headers: { [TEMPLATE_REQUEST_HEADER]: '1', ...(cookie ? { cookie } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`index.html answered ${response.status}.`);
  return response.text();
}

let template: Promise<string> | undefined;

/** The build's index.html: bundled with this function (vercel.json includeFiles), or else fetched once. */
function loadTemplate(req: express.Request): Promise<string> {
  if (!template) {
    const loading = readFile(path.join(process.cwd(), 'dist', 'index.html'), 'utf8').catch(() => fetchOwnTemplate(req));
    loading.catch(() => {
      if (template === loading) template = undefined;
    });
    template = loading;
  }
  return template;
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
app.use(createApp(db, {
  ...(firestore ? {
    reviewStore: createFirestoreReviewStore(firestore),
    reportStore: createFirestoreReportStore(firestore),
    watchlistStore: createFirestoreWatchlistStore(firestore),
  } : {}),
  // vercel.json sends every address without a file here, and adds the site's security headers itself.
  pages: {
    template: loadTemplate,
    siteUrl: configuredSiteUrl(process.env),
    indexable: process.env.VERCEL_ENV !== 'preview' && process.env.VERCEL_ENV !== 'development',
  },
}));
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
});
// A missing file, such as a script from an older release.
app.use((_req, res) => {
  res.status(404).set('Cache-Control', 'public, max-age=0, s-maxage=60').type('text/plain').send('Not found.');
});

export default app;
