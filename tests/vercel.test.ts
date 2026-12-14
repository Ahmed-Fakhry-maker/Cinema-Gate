import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('Firebase Admin loads when the runtime disables require of ESM', () => {
  const result = spawnSync(process.execPath, [
    '--no-experimental-require-module', '--input-type=module',
    '-e', "await import('firebase-admin/auth')",
  ], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});

test('Vercel enables authenticated writes with keyless configuration', () => {
  const source = `
    import { createServer } from 'node:http';
    import { once } from 'node:events';
    const { default: app } = await import('./src/server/vercel-app.ts');
    const server = createServer(app).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/watchlist/550', {
        method: 'POST',
      });
      console.log(response.status);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  `;
  const env: NodeJS.ProcessEnv = { ...process.env, VERCEL: '1',
    GCP_WORKLOAD_IDENTITY_PROVIDER:
      'projects/806777671309/locations/global/workloadIdentityPools/cinema-gate-vercel/providers/production',
    GCP_SERVICE_ACCOUNT_EMAIL: 'cinema-gate-vercel@cinema-gate-a0d5f.iam.gserviceaccount.com',
  };
  delete env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete env.FIRESTORE_EMULATOR_HOST;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', env,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.stdout.trim(), '401');
});

test('Vercel entry point serves API routes without filesystem storage', async () => {
  const previousKey = process.env.TMDB_API_KEY;
  const previousEmulator = process.env.FIRESTORE_EMULATOR_HOST;
  const previousCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.TMDB_API_KEY;
  delete process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const { default: app } = await import('../api/index.ts');
  const server = createServer(app).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });

    const films = await fetch(`${base}/api/films?sort=popular`);
    assert.equal(films.status, 503);
    assert.equal((await films.json()).code, 'TMDB_KEY_MISSING');

    // Chat is read-only and must not require Firestore, including on cold instances.
    const chat = await fetch(`${base}/api/chat?message=top+5+comedies`);
    assert.equal(chat.status, 503);
    assert.equal((await chat.json()).code, 'TMDB_KEY_MISSING');

    const save = await fetch(`${base}/api/watchlist/550`, { method: 'POST' });
    assert.equal(save.status, 503);
    assert.equal((await save.json()).code, 'PERSISTENT_STORAGE_REQUIRED');

    const unknown = await fetch(`${base}/api/unknown`);
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).code, 'NOT_FOUND');

    const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    assert.deepEqual(config.rewrites[0], { source: '/api/:path*', destination: '/api' });
    assert.equal(config.outputDirectory, 'dist');
    const pageHeaders = new Map(config.headers[0].headers.map((header: { key: string; value: string }) => [header.key, header.value]));
    const csp = String(pageHeaders.get('Content-Security-Policy'));
    assert.match(csp, /frame-ancestors 'none'/);
    // Google sign-in needs its script and Firebase's frame.
    assert.match(csp, /script-src [^;]*https:\/\/apis\.google\.com/);
    assert.match(csp, /frame-src [^;]*https:\/\/cinema-gate-a0d5f\.firebaseapp\.com/);
    // Served through our own address, Firebase's sign-in pages must keep their own rules: ours would block them.
    assert.match(csp, /frame-src [^;]*'self'/);
    assert.deepEqual(config.rewrites[1], {
      source: '/__/auth/:path*',
      destination: 'https://cinema-gate-a0d5f.firebaseapp.com/__/auth/:path*',
    });
    const ourPages = new RegExp(`^${config.headers[0].source}$`);
    for (const path of ['/__/auth/handler', '/__/auth/iframe.js', '/api/films']) assert.doesNotMatch(path, ourPages);
    for (const path of ['/', '/privacy', '/films/7']) assert.match(path, ourPages);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    if (previousKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = previousKey;
    if (previousEmulator !== undefined) process.env.FIRESTORE_EMULATOR_HOST = previousEmulator;
    if (previousCredentials !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = previousCredentials;
  }
});
