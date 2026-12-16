import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createDatabase } from '../src/server/db.ts';
import { countRatings, type ReviewStore } from '../src/server/reviews.ts';
import { createTmdbClient, TmdbApiError, type TmdbClient, type TmdbMovieRecord } from '../src/server/tmdb.ts';
import { createMemoryWatchlistStore, type WatchlistStore } from '../src/server/watchlist.ts';

const MOVIE: TmdbMovieRecord = {
  tmdbId: 550, slug: '550', title: 'Fight Club', releaseYear: 1999, genre: 'Drama', genres: ['Drama'],
  director: 'David Fincher', runtimeMinutes: 139, country: 'US', plotBrief: 'Plot', posterUrl: '',
  backdropUrl: null, tagline: null, tmdbRating: 8.4, tmdbVoteCount: 28000,
};
const tmdbClient: TmdbClient = {
  getGenres: async () => [],
  browseMovies: async () => ({ movies: [MOVIE], genres: [], page: 1, totalPages: 1 }),
  getMovieDetail: async () => MOVIE,
  getMovieRecommendations: async () => [],
};

type Mode = 'ok' | 'fails' | 'hangs';

/** Storage whose health can be switched while the server runs. */
function flakyStorage() {
  const state = { mode: 'ok' as Mode, summaryReads: 0, homeReads: 0 };
  const respond = async <T>(value: T): Promise<T> => {
    if (state.mode === 'hangs') return new Promise<T>(() => undefined);
    // The code Firestore reports when the free daily quota runs out.
    if (state.mode === 'fails') throw Object.assign(new Error('Quota exceeded.'), { code: 8 });
    return value;
  };
  const summary = { averageRating: 4, reviewCount: 2 };
  const reviewStore: ReviewStore = {
    getHighlights: () => {
      state.homeReads++;
      return respond({
        latest: [{ id: '550:a', filmKey: 550, title: 'Fight Club', rating: 4, comment: 'Loud.', updatedAt: '2026-12-01T10:00:00.000Z', authorName: 'Elena' }],
        mostReviewed: [{ filmKey: 550, title: 'Fight Club', ...summary }],
      });
    },
    getFilmReviews: () => respond({ ...summary, reviews: [], nextCursor: null, ratingCounts: countRatings([3, 5]), userReview: null }),
    listPage: () => respond({ reviews: [], nextCursor: null }),
    listRatedFilms: () => respond([]),
    getSummaries: (ids) => { state.summaryReads++; return respond(new Map(ids.map((id) => [id, summary]))); },
    save: async () => { throw new Error('not used'); },
    remove: () => respond(summary),
    removeByAuthor: () => respond(summary),
    removeAll: () => respond([]),
  };
  const memory = createMemoryWatchlistStore();
  const watchlistStore: WatchlistStore = {
    list: async (uid) => respond(await memory.list(uid)),
    add: async (uid, key) => respond(await memory.add(uid, key)),
    remove: async (uid, key) => respond(await memory.remove(uid, key)),
    removeAll: async (uid) => respond(await memory.removeAll(uid)),
  };
  return { state, reviewStore, watchlistStore };
}

async function withApp(
  options: Parameters<typeof createApp>[1],
  run: (get: (path: string, init?: RequestInit) => Promise<{ status: number; body: any }>) => Promise<void>,
) {
  const db = createDatabase(':memory:');
  const server = createApp(db, {
    tmdbClient,
    verifyIdToken: async (uid) => ({ uid, email: `${uid}@cinemagate.example`, name: uid, emailVerified: true }),
    optionalReads: { timeoutMs: 100, pauseMs: 60 },
    ...options,
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await run(async (path, init) => {
      const response = await fetch(base + path, init);
      return { status: response.status, body: await response.json() };
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const signedIn = { headers: { Authorization: 'Bearer elena' } };

for (const mode of ['fails', 'hangs'] as const) {
  test(`films still load when storage ${mode}, then recover`, async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const { state, ...stores } = flakyStorage();
    state.mode = mode;
    await withApp(stores, async (get) => {
      const list = await get('/api/films', signedIn);
      assert.equal(list.status, 200);
      assert.equal(list.body.films[0].title, 'Fight Club');
      assert.equal(list.body.films[0].averageRating, null);

      await pause(80);
      const detail = await get('/api/films/550', signedIn);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.film.reviewsUnavailable, true);
      assert.deepEqual(detail.body.film.reviews, []);

      state.mode = 'ok';
      await pause(80);
      assert.equal((await get('/api/films')).body.films[0].averageRating, 4);
      const recovered = (await get('/api/films/550')).body.film;
      assert.equal(recovered.reviewsUnavailable, false);
      assert.deepEqual(recovered.ratingCounts, { 1: 0, 2: 0, 3: 1, 4: 0, 5: 1 });
    });
  });
}

test('member ratings are cached, survive an outage, and refresh after a review changes', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { state, ...stores } = flakyStorage();
  await withApp(stores, async (get) => {
    for (let index = 0; index < 5; index++) assert.equal((await get('/api/films')).body.films[0].averageRating, 4);
    assert.equal(state.summaryReads, 1);
    state.mode = 'fails';
    assert.equal((await get('/api/films')).body.films[0].averageRating, 4);
    state.mode = 'ok';
    assert.equal((await get('/api/films/550/review', { method: 'DELETE', ...signedIn })).status, 200);
    await get('/api/films');
    assert.equal(state.summaryReads, 2);
  });
});

test('the home page is cached, keeps its charts during a storage outage, and refreshes after a review changes', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { state, ...stores } = flakyStorage();
  state.mode = 'fails';
  await withApp(stores, async (get) => {
    const outage = await get('/api/home');
    assert.equal(outage.status, 200);
    assert.equal(outage.body.reviewsUnavailable, true);
    assert.equal(outage.body.topRated[0].title, 'Fight Club');

    state.mode = 'ok';
    await pause(80);
    state.homeReads = 0;
    for (let index = 0; index < 4; index++) {
      const { body } = await get('/api/home');
      assert.equal(body.reviewsUnavailable, false);
      assert.equal(body.latestReviews[0].film.releaseYear, 1999);
      assert.equal(body.mostReviewed[0].reviewCount, 2);
    }
    assert.equal(state.homeReads, 1);
    assert.equal((await get('/api/films/550/review', { method: 'DELETE', ...signedIn })).status, 200);
    await get('/api/home');
    assert.equal(state.homeReads, 2);
  });
});

test('the home page shows reviews when TMDB is down, and says so when there is nothing to show', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { state, ...stores } = flakyStorage();
  const down = async () => { throw new TmdbApiError('TMDB_REQUEST_FAILED', 502, 'Down.'); };
  await withApp({ ...stores, tmdbClient: { ...tmdbClient, browseMovies: down, getMovieDetail: down } }, async (get) => {
    const { status, body } = await get('/api/home');
    assert.equal(status, 200);
    assert.deepEqual(body.topRated, []);
    assert.deepEqual(body.latestReviews[0].film, { tmdbId: 550, slug: '550', title: 'Fight Club', releaseYear: 0, posterUrl: '' });
    state.mode = 'fails';
    await pause(80);
    assert.equal((await get('/api/home')).status, 502);
  });
});

test('a storage outage pauses optional reads, and pages that need storage say so', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { state, ...stores } = flakyStorage();
  state.mode = 'fails';
  await withApp({ ...stores, optionalReads: { timeoutMs: 100, pauseMs: 60_000 } }, async (get) => {
    for (let index = 0; index < 4; index++) assert.equal((await get('/api/films')).status, 200);
    assert.equal(state.summaryReads, 1);
    const watchlist = await get('/api/watchlist', signedIn);
    assert.equal(watchlist.status, 503);
    assert.equal(watchlist.body.code, 'STORAGE_UNAVAILABLE');
  });
});

test('reviews load in pages without gaps or repeats, with totals for every review', async () => {
  const db = createDatabase(':memory:');
  const server = createApp(db, {
    tmdbClient,
    verifyIdToken: async (uid) => ({ uid, email: `${uid}@cinemagate.example`, name: uid, emailVerified: true }),
    watchlistStore: createMemoryWatchlistStore(),
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/films/550`;
    const oldest = { headers: { Authorization: 'Bearer user0' } };
    await fetch(base, oldest);
    const { id } = db.prepare('SELECT id FROM films WHERE tmdb_id = 550').get() as { id: number };
    for (let index = 0; index < 45; index++) {
      db.prepare("INSERT OR IGNORE INTO users (name, email, password_hash, firebase_uid) VALUES (?, ?, '', ?)")
        .run(`user${index}`, `user${index}@cinemagate.example`, `user${index}`);
      // Pairs share a timestamp, so the id has to separate them at page edges.
      db.prepare('INSERT INTO reviews (film_id, user_id, rating, comment, updated_at) SELECT ?, id, ?, ?, ? FROM users WHERE firebase_uid = ?')
        .run(id, (index % 5) + 1, `review ${index}`, `2026-01-01 00:00:${String(Math.floor(index / 2)).padStart(2, '0')}`, `user${index}`);
    }
    const { film } = await (await fetch(base, oldest)).json();
    assert.equal(film.reviewCount, 45);
    assert.equal(film.averageRating, 3);
    assert.deepEqual(film.ratingCounts, { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9 });
    assert.equal(film.reviews.length, 20);
    assert.equal(film.userReview.comment, 'review 0', 'your own review is found even on a later page');

    const comments = film.reviews.map((review: { comment: string }) => review.comment);
    for (let cursor = film.reviewsCursor; cursor;) {
      const page = await (await fetch(`${base}/reviews?${new URLSearchParams({ cursor })}`, oldest)).json();
      comments.push(...page.reviews.map((review: { comment: string }) => review.comment));
      cursor = page.nextCursor;
    }
    assert.deepEqual(comments, Array.from({ length: 45 }, (_, index) => `review ${44 - index}`));
    assert.equal((await fetch(`${base}/reviews?cursor=nonsense`)).status, 400);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('TMDB requests have a time limit and incomplete responses are reported clearly', async () => {
  const signals: Array<AbortSignal | null | undefined> = [];
  const client = createTmdbClient({
    apiKey: 'test',
    fetchImpl: async (_input, init) => {
      signals.push(init?.signal);
      return new Response('{"cut off', { status: 200 });
    },
  });
  await assert.rejects(client.getMovieDetail(550), (err) => err instanceof TmdbApiError && err.code === 'TMDB_REQUEST_FAILED');
  assert.ok(signals.length > 0 && signals.every((signal) => signal instanceof AbortSignal));
});
