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
        latest: [{ id: '550:a', filmKey: 550, title: 'Fight Club', rating: 8, headline: '', comment: 'Loud.', spoiler: false, updatedAt: '2026-12-01T10:00:00.000Z', authorName: 'Elena', authorId: 'a' }],
        mostReviewed: [{ filmKey: 550, title: 'Fight Club', ...summary }],
      });
    },
    getFilmReviews: () => respond({ ...summary, reviews: [], nextCursor: null, ratingCounts: countRatings([6, 10]), writtenCount: 0 }),
    listPage: () => respond({ reviews: [], nextCursor: null }),
    getUserReview: () => respond(null),
    listHelpfulVotes: () => respond([]),
    voteHelpful: () => respond({ status: 'missing' as const }),
    listRatedFilms: () => respond([]),
    getSummaries: (ids) => { state.summaryReads++; return respond(new Map(ids.map((id) => [id, summary]))); },
    save: async () => { throw new Error('not used'); },
    remove: () => respond(summary),
    removeByAuthor: () => respond(summary),
    removeAll: () => respond([]),
    getMember: () => respond(null),
    getProfile: () => respond(null),
    listIndexable: () => respond({ films: [], members: [] }),
    isBlocked: () => respond(false),
    setBlocked: () => respond(null),
    listBlocked: () => respond([]),
  };
  const memory = createMemoryWatchlistStore();
  const watchlistStore: WatchlistStore = {
    list: async (uid) => respond(await memory.list(uid)),
    add: async (uid, key) => respond(await memory.add(uid, key)),
    remove: async (uid, key) => respond(await memory.remove(uid, key)),
    removeAll: async (uid) => respond(await memory.removeAll(uid)),
    count: async (uid) => respond(await memory.count(uid)),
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
      assert.deepEqual(recovered.ratingCounts, countRatings([6, 10]));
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
    assert.deepEqual(film.ratingCounts, { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 });
    assert.equal(film.reviews.length, 20);
    assert.equal(film.userReview, undefined);
    const mine = await (await fetch(`${base}/mine`, oldest)).json();
    assert.equal(mine.review.comment, 'review 0', 'your own review is found even on a later page');
    assert.equal((await fetch(`${base}/mine`)).status, 401);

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

test('a long watchlist loads every film without flooding TMDB, and shows the ones TMDB could not send', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const watchlistStore = createMemoryWatchlistStore();
  const ids = Array.from({ length: 200 }, (_, index) => 1000 + index);
  for (const id of ids) await watchlistStore.add('elena', String(id));
  let active = 0;
  let peak = 0;
  const attempts = new Map<number, number>();
  const getMovieDetail = async (id: number) => {
    active++;
    peak = Math.max(peak, active);
    try {
      await pause(2);
      const attempt = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, attempt);
      // Every tenth film fails once, as TMDB does when asked too fast; one film never arrives.
      if (id === 1007 || (id % 10 === 0 && attempt === 1)) {
        throw new TmdbApiError('TMDB_REQUEST_FAILED', 502, 'Too many requests.');
      }
      return { ...MOVIE, tmdbId: id, slug: String(id), title: `Film ${id}` };
    } finally {
      active--;
    }
  };
  await withApp({ watchlistStore, tmdbClient: { ...tmdbClient, getMovieDetail } }, async (get) => {
    const { status, body } = await get('/api/watchlist', signedIn);
    assert.equal(status, 200);
    assert.equal(body.watchlist.length, 200, 'no film goes missing');
    assert.ok(peak <= 10, `at most 10 TMDB requests at once, saw ${peak}`);
    const missing = body.watchlist.filter((film: { detailsMissing?: boolean }) => film.detailsMissing);
    assert.deepEqual(missing.map((film: { slug: string }) => film.slug), ['1007']);
    assert.equal(body.watchlist.find((film: { slug: string }) => film.slug === '1010').title, 'Film 1010');

    // A film shown without its details can still be removed.
    assert.equal((await get('/api/watchlist/1007', { ...signedIn, method: 'DELETE' })).status, 200);
    assert.equal((await get('/api/watchlist/keys', signedIn)).body.keys.length, 199);
  });
});

test('a watchlist holds at most 500 films', async () => {
  const watchlistStore = createMemoryWatchlistStore();
  for (let id = 1; id <= 500; id++) await watchlistStore.add('elena', String(id));
  await withApp({ watchlistStore }, async (get) => {
    const post = (id: number) => get(`/api/watchlist/${id}`, { ...signedIn, method: 'POST' });
    const full = await post(550);
    assert.equal(full.status, 409);
    assert.equal(full.body.code, 'WATCHLIST_FULL');
    assert.equal((await post(1)).status, 201, 'saving a film already there still works');
    assert.equal((await get('/api/watchlist/1', { ...signedIn, method: 'DELETE' })).status, 200);
    assert.equal((await post(550)).status, 201);
    const keys = await get('/api/watchlist/keys', signedIn);
    assert.equal(keys.body.keys.length, 500);
    assert.equal(keys.body.limit, 500);
    assert.equal((await get('/api/watchlist/keys')).status, 401);
  });
});

test('pages that are the same for everyone can be kept by Vercel, and personal ones cannot', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const { state, ...stores } = flakyStorage();
  await stores.watchlistStore.add('elena', '550');
  const db = createDatabase(':memory:');
  const server = createApp(db, {
    tmdbClient,
    verifyIdToken: async (uid) => ({ uid, email: `${uid}@cinemagate.example`, name: uid, emailVerified: true }),
    optionalReads: { timeoutMs: 100, pauseMs: 60 },
    ...stores,
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const read = async (path: string, init?: RequestInit) => {
      const response = await fetch(base + path, init);
      return { cache: response.headers.get('cache-control') ?? '', body: await response.text() };
    };
    for (const path of ['/api/films', '/api/films/550', '/api/films/550/reviews?cursor=' + encodeURIComponent('2026-01-01T00:00:00.000Z|abc1'), '/api/home', '/api/chat?message=help']) {
      const visitor = await read(path);
      const member = await read(path, signedIn);
      assert.match(visitor.cache, /^public, .*s-maxage=\d+/, `${path} can be shared`);
      assert.equal(member.body, visitor.body, `${path} says nothing about who asked`);
    }
    for (const path of ['/api/watchlist/keys', '/api/films/550/mine', '/api/watchlist', '/api/recommendations']) {
      assert.match((await read(path, signedIn)).cache, /no-store/, `${path} stays private`);
    }
    // A page missing its reviews is not kept, so the next visitor gets them once storage is back.
    state.mode = 'fails';
    assert.doesNotMatch((await read('/api/films/550')).cache, /public/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
