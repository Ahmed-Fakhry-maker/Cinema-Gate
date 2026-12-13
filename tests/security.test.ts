import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createDatabase } from '../src/server/db.ts';
import { TmdbApiError, type TmdbClient } from '../src/server/tmdb.ts';

async function withApp(
  browseMovies: TmdbClient['browseMovies'],
  run: (base: string) => Promise<void>,
) {
  const db = createDatabase(':memory:');
  const fail = async () => { throw new Error('not used'); };
  const server = createApp(db, {
    tmdbClient: { browseMovies, getGenres: fail, getMovieDetail: fail, getMovieRecommendations: fail },
    verifyIdToken: fail,
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
}

test('API errors never reveal internal details', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const cases: Array<[Error, number, string]> = [
    [new Error('SQLITE secret path D:/private'), 500, 'INTERNAL_ERROR'],
    [new TmdbApiError('TMDB_UNAUTHORIZED', 401, 'Verify TMDB_API_KEY in .env'), 503, 'TMDB_UNAUTHORIZED'],
    [new TmdbApiError('TMDB_REQUEST_FAILED', 502, 'secret upstream text'), 502, 'TMDB_REQUEST_FAILED'],
  ];
  for (const [error, status, code] of cases) {
    await withApp(async () => { throw error; }, async (base) => {
      const response = await fetch(`${base}/api/films`);
      assert.equal(response.status, status);
      const body = await response.json();
      assert.equal(body.code, code);
      assert.doesNotMatch(body.error, /secret|TMDB_API_KEY|\.env/);
    });
  }
});

test('malformed JSON gets a JSON 400 without a stack trace', async () => {
  await withApp(async () => { throw new Error(); }, async (base) => {
    const response = await fetch(`${base}/api/films/13/review`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{bad',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'The request could not be read.', code: 'BAD_REQUEST' });
  });
});

test('writes are rate limited, spoofed addresses do not help, and reads and health continue', async () => {
  await withApp(async () => ({ movies: [], genres: [], page: 1, totalPages: 1 }), async (base) => {
    const save = (index: number) => fetch(`${base}/api/watchlist/13`, {
      method: 'POST', headers: { 'X-Forwarded-For': `203.0.113.${index}`, 'X-Real-IP': `203.0.113.${index}` },
    });
    for (let index = 0; index < 30; index++) assert.equal((await save(index)).status, 401);
    const limited = await save(31);
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));
    assert.equal((await limited.json()).code, 'RATE_LIMITED');
    assert.equal((await fetch(`${base}/api/films`)).status, 200);
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  });
});
