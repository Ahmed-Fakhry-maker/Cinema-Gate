import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type http from 'node:http';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createApp } from '../src/server/app.ts';
import type { IdTokenVerifier } from '../src/server/auth.ts';
import { createDatabase } from '../src/server/db.ts';
import { createFirestoreReviewStore } from '../src/server/reviews.ts';
import { createFirestoreReportStore } from '../src/server/reports.ts';
import { createFirestoreWatchlistStore, createMemoryWatchlistStore, migrateSqliteWatchlist } from '../src/server/watchlist.ts';
import {
  createTmdbClient,
  TMDB_API_KEY_PLACEHOLDER,
  TmdbApiError,
  type TmdbClient,
  type TmdbMovieRecord,
} from '../src/server/tmdb.ts';

const MOCK_MOVIES: TmdbMovieRecord[] = [
  {
    tmdbId: 550,
    slug: '550',
    title: 'Fight Club',
    releaseYear: 1999,
    genre: 'Drama',
    genres: ['Drama', 'Thriller'],
    director: 'David Fincher',
    runtimeMinutes: 139,
    country: 'United States of America',
    plotBrief: 'An insomniac office worker and a devil-may-care soap maker form an underground fight club.',
    posterUrl: 'https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/w1280/hZkgoQYus5vegHoetLkCJzb17zJ.jpg',
    tagline: 'Mischief. Mayhem. Soap.',
    tmdbRating: 8.4,
    tmdbVoteCount: 28000,
    cast: [{ id: 819, name: 'Edward Norton', character: 'The Narrator' }],
    trailerKey: 'dQw4w9WgXcQ',
  },
  {
    tmdbId: 27205,
    slug: '27205',
    title: 'Inception',
    releaseYear: 2010,
    genre: 'Sci-Fi',
    genres: ['Sci-Fi', 'Action'],
    director: 'Christopher Nolan',
    runtimeMinutes: 148,
    country: 'United States of America',
    plotBrief: 'A thief who steals corporate secrets through dream-sharing technology is tasked with planting an idea.',
    posterUrl: 'https://image.tmdb.org/t/p/w500/edv5CZvWj09upOsy2Y6IwDhK8bt.jpg',
    backdropUrl: 'https://image.tmdb.org/t/p/w1280/s3TBrRGB1iav7gFOCNx3H31MoES.jpg',
    tagline: 'Your mind is the scene of the crime.',
    tmdbRating: 8.4,
    tmdbVoteCount: 35000,
    cast: [{ id: 6193, name: 'Leonardo DiCaprio', character: 'Dom Cobb' }],
  },
];

function createStubTmdbClient(): TmdbClient {
  return {
    async getGenres() {
      return [
        { id: 18, name: 'Drama' },
        { id: 878, name: 'Sci-Fi' },
      ];
    },
    async browseMovies() {
      return {
        movies: MOCK_MOVIES,
        genres: [
          { id: 18, name: 'Drama' },
          { id: 878, name: 'Sci-Fi' },
        ],
        page: 1,
        totalPages: 1,
      };
    },
    async getMovieDetail(movieId: number) {
      const found = MOCK_MOVIES.find((m) => m.tmdbId === movieId);
      if (!found) {
        throw new TmdbApiError('TMDB_NOT_FOUND', 404, 'Movie not found on TMDB.');
      }
      return found;
    },
    async getMovieRecommendations(movieId: number) {
      const ids = movieId === 550 ? [27205, 101, 103] : [102, 101, 550];
      return ids.map((tmdbId) => ({ tmdbId, title: `Movie ${tmdbId}`, releaseYear: 2000, posterUrl: '' }));
    },
  };
}

// Stand-in for Firebase: a token is "uid|email|name", or "uid|email|name|seconds since sign-in|unconfirmed"; anything else is rejected like an invalid ID token.
const fakeVerifier: IdTokenVerifier = async (token) => {
  const [uid, email, name, age = '0', confirmed] = token.split('|');
  if (!uid || !email) throw new Error('invalid token');
  return { uid, email, name: name || null, authTime: Math.floor(Date.now() / 1000) - Number(age), emailVerified: confirmed !== 'unconfirmed' };
};
const ELENA = 'uid-elena|elena@cinemagate.example|Elena Rostova';
const MARCUS = 'uid-marcus|marcus@cinemagate.example|Marcus Vance';

it('shares reviews, saves, and recommendations across fresh server instances', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST,
}, async () => {
  const projectId = `demo-cinema-${Date.now().toString(36)}`;
  const apps = [0, 1, 2].map((index) => initializeApp({ projectId }, `test-firestore-${index}`));
  const databases = apps.map(() => createDatabase(':memory:'));
  const servers: http.Server[] = [];
  try {
    for (const [index, admin] of apps.entries()) {
      const firestore = getFirestore(admin);
      const server = createApp(databases[index], {
        tmdbClient: createStubTmdbClient(),
        verifyIdToken: fakeVerifier,
        watchlistStore: createFirestoreWatchlistStore(firestore),
        reviewStore: createFirestoreReviewStore(firestore),
        reportStore: createFirestoreReportStore(firestore),
        moderatorEmails: ['marcus@cinemagate.example'],
      }).listen(0, '127.0.0.1');
      servers.push(server);
      await once(server, 'listening');
    }

    const request = (index: number, route: string, token = ELENA, method = 'GET', data?: object) =>
      fetch(`http://127.0.0.1:${(servers[index].address() as AddressInfo).port}${route}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: data ? JSON.stringify(data) : undefined,
      });
    const reviewUrl = '/api/films/550/review';
    assert.equal((await request(0, '/api/watchlist/27205', ELENA, 'POST')).status, 201);
    assert.equal((await request(0, reviewUrl, ELENA, 'PUT', { rating: 5, comment: 'A favorite.' })).status, 200);
    const { recommendations } = await (await request(1, '/api/recommendations')).json();
    assert.deepEqual(recommendations.map((movie: { tmdbId: number }) => movie.tmdbId), [101, 102, 103]);
    assert.deepEqual((await (await request(1, '/api/recommendations', MARCUS)).json()).recommendations, []);

    const { film } = await (await request(1, '/api/films/550')).json();
    assert.equal(film.userReview, undefined, 'film pages are the same for everyone');
    const mine = (await (await request(1, '/api/films/550/mine')).json()).review;
    assert.equal(mine.rating, 5);
    assert.equal(mine.isOwner, true);
    assert.equal((await (await request(1, '/api/films/550/mine', MARCUS)).json()).review, null);
    assert.deepEqual((await (await request(2, '/api/watchlist/keys')).json()).keys, ['27205']);
    assert.equal((await (await request(1, '/api/watchlist')).json()).watchlist[0].tmdbId, 27205);
    assert.equal((await request(1, reviewUrl, MARCUS, 'DELETE')).status, 404);

    const updated = await request(1, reviewUrl, ELENA, 'PUT', { rating: 3, comment: 'Updated rating.' });
    const review = await updated.json();
    assert.equal(review.averageRating, 3);
    assert.equal(review.reviewCount, 1);
    const { films } = await (await request(0, '/api/films')).json();
    assert.equal(films[0].averageRating, 3);

    for (let index = 0; index < 24; index++) {
      const token = `uid-reader-${index}|reader${index}@cinemagate.example|Reader ${index}`;
      assert.equal((await request(2, '/api/films/27205/review', token, 'PUT', { rating: (index % 5) + 1, comment: `review ${index}` })).status, 200);
    }
    const firstReader = 'uid-reader-0|reader0@cinemagate.example|Reader 0';
    const popular = (await (await request(0, '/api/films/27205', firstReader)).json()).film;
    assert.equal(popular.reviewsUnavailable, false);
    assert.equal(popular.reviewCount, 24);
    assert.equal(popular.averageRating, 2.9);
    assert.deepEqual(popular.ratingCounts, { 1: 5, 2: 5, 3: 5, 4: 5, 5: 4 });
    assert.equal(popular.reviews.length, 20);
    const firstReview = (await (await request(0, '/api/films/27205/mine', firstReader)).json()).review;
    assert.equal(firstReview.comment, 'review 0', 'your own review is found even on a later page');
    const older = await (await request(1, `/api/films/27205/reviews?${new URLSearchParams({ cursor: popular.reviewsCursor })}`, firstReader)).json();
    assert.deepEqual(older.reviews.map((review: { comment: string }) => review.comment), ['review 3', 'review 2', 'review 1', 'review 0']);
    assert.equal(older.reviews[3].id, firstReview.id);
    assert.equal(older.nextCursor, null);

    // The home page has one review per film, newest first, and counts every review.
    const home = await (await request(1, '/api/home')).json();
    assert.deepEqual(home.latestReviews.map((item: { comment: string }) => item.comment), ['review 23', 'Updated rating.']);
    assert.equal(home.latestReviews[0].film.title, 'Inception');
    assert.deepEqual(home.mostReviewed.map((item: { tmdbId: number; reviewCount: number }) => [item.tmdbId, item.reviewCount]), [[27205, 24], [550, 1]]);
    assert.ok(!JSON.stringify(home).includes('uid-'), 'account ids stay on the server');
    // Films last reviewed before the date was recorded still appear.
    await getFirestore(apps[0]).collection('filmReviews').doc('550').set({ sum: 3, count: 1 });
    const older2 = await (await request(0, '/api/home')).json();
    assert.equal(older2.latestReviews.length, 2);

    // Reports count once per person, reach only moderators, and go when the review does.
    const reported = popular.reviews.find((review: { comment: string }) => review.comment === 'review 20');
    const reportUrl = `/api/reviews/${encodeURIComponent(reported.id)}/report`;
    const author = 'uid-reader-20|reader20@cinemagate.example|Reader 20';
    assert.equal((await request(0, reportUrl, author, 'POST', { reason: 'spam' })).status, 400);
    for (const [reporter, reason] of [[ELENA, 'spam'], [ELENA, 'abuse'], [MARCUS, 'spam'], [firstReader, 'abuse']]) {
      assert.equal((await request(1, reportUrl, reporter, 'POST', { reason })).status, 201);
    }
    assert.equal((await request(0, '/api/moderation/reports', ELENA)).status, 403);
    const waiting = (await (await request(2, '/api/moderation/reports', MARCUS)).json()).reports;
    assert.equal(waiting.length, 1);
    assert.deepEqual(waiting[0].reasons, { spam: 2, abuse: 1 });
    assert.equal(waiting[0].review.comment, 'review 20');
    assert.ok(!JSON.stringify(waiting).includes('uid-'), 'account ids stay on the server');
    const moderate = `/api/moderation/reviews/${encodeURIComponent(reported.id)}`;
    assert.equal((await request(0, `${moderate}/keep`, MARCUS, 'POST')).status, 200);
    assert.equal((await request(1, reportUrl, ELENA, 'POST', { reason: 'spam' })).status, 201);
    assert.deepEqual((await (await request(2, '/api/moderation/reports', MARCUS)).json()).reports, [], 'a settled report stays settled');
    const editedReview = { rating: 1, comment: 'Worse than before.' };
    assert.equal((await request(1, '/api/films/27205/review', author, 'PUT', editedReview)).status, 200);
    assert.equal((await request(1, reportUrl, ELENA, 'POST', { reason: 'abuse' })).status, 201);
    assert.equal((await (await request(2, '/api/moderation/reports', MARCUS)).json()).reports[0].review.comment, 'Worse than before.');
    assert.equal((await request(0, moderate, ELENA, 'DELETE')).status, 403);
    assert.equal((await request(0, moderate, MARCUS, 'DELETE')).status, 200);
    assert.deepEqual((await (await request(2, '/api/moderation/reports', MARCUS)).json()).reports, []);
    assert.equal((await request(1, reportUrl, MARCUS, 'POST', { reason: 'spam' })).status, 404);
    assert.deepEqual(await getFirestore(apps[0]).collection('users').doc('uid-reader-20').listCollections(), []);

    // Deleting an account takes that person's reviews out of the ratings and leaves everyone else's.
    assert.equal((await request(1, '/api/watchlist/550', firstReader, 'POST')).status, 201);
    assert.equal((await request(1, reviewUrl, firstReader, 'PUT', { rating: 1, comment: 'Not for me.' })).status, 200);
    assert.equal((await request(2, '/api/account', firstReader, 'DELETE')).status, 200);
    const remaining = (await (await request(2, '/api/films/27205', firstReader)).json()).film;
    assert.equal(remaining.reviewCount, 22);
    assert.equal((await (await request(2, '/api/films/27205/mine', firstReader)).json()).review, null);
    assert.equal((await (await request(2, '/api/films/550')).json()).film.averageRating, 3);
    assert.deepEqual((await (await request(2, '/api/watchlist', firstReader)).json()).watchlist, []);
    const traces = await getFirestore(apps[0]).collection('users').doc('uid-reader-0').listCollections();
    assert.deepEqual(traces, []);
    assert.equal((await request(0, '/api/account', firstReader, 'DELETE')).status, 200, 'repeating is harmless');

    // The watchlist DELETE must also work on a cold instance with no film cache.
    assert.equal((await request(2, '/api/watchlist/27205', ELENA, 'DELETE')).status, 200);
    assert.equal((await request(2, reviewUrl, ELENA, 'DELETE')).status, 200);
    assert.deepEqual((await (await request(0, '/api/recommendations')).json()).recommendations, []);
    assert.deepEqual((await (await request(0, '/api/watchlist')).json()).watchlist, []);
  } finally {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    })));
    databases.forEach((db) => db.close());
    await Promise.all(apps.map(deleteApp));
  }
});

describe('TMDB API Client Conventions', () => {
  it('rejects placeholder key with TMDB_KEY_MISSING', async () => {
    const client = createTmdbClient({ apiKey: TMDB_API_KEY_PLACEHOLDER });
    await assert.rejects(
      () => client.browseMovies({}),
      (err: unknown) => err instanceof TmdbApiError && err.code === 'TMDB_KEY_MISSING' && err.status === 503,
    );
  });

  it('sends documented TMDB headers, auth, and constructs image URLs from /3/configuration', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, headers });

      if (url.includes('/3/configuration')) {
        return new Response(
          JSON.stringify({
            images: {
              secure_base_url: 'https://image.tmdb.org/t/p/',
              poster_sizes: ['w342', 'w500', 'original'],
              backdrop_sizes: ['w780', 'w1280', 'original'],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/3/genre/movie/list')) {
        return new Response(JSON.stringify({ genres: [{ id: 18, name: 'Drama' }] }), { status: 200 });
      }
      if (url.includes('/3/discover/movie')) {
        return new Response(
          JSON.stringify({
            page: 1,
            total_pages: 1,
            results: [
              {
                id: 550,
                title: 'Fight Club',
                release_date: '1999-10-15',
                overview: 'Test overview.',
                poster_path: '/poster123.jpg',
                backdrop_path: null,
                genre_ids: [18],
                vote_average: 8.4,
                vote_count: 1000,
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status_message: 'Not found' }), { status: 404 });
    };

    const client = createTmdbClient({
      apiKey: 'eyJhbGciOiJIUzI1NiJ9.mock-v4-token.sig',
      fetchImpl: mockFetch,
    });

    const res = await client.browseMovies({ sort: 'popular' });
    assert.equal(res.movies.length, 1);
    assert.equal(res.movies[0].posterUrl, 'https://image.tmdb.org/t/p/w500/poster123.jpg');
    assert.equal(res.movies[0].backdropUrl, null);
    assert.ok(calls.every((c) => c.url.startsWith('https://api.themoviedb.org/3/')));
    assert.ok(calls.every((c) => c.headers.accept === 'application/json'));
    assert.ok(calls.every((c) => c.headers.Authorization === 'Bearer eyJhbGciOiJIUzI1NiJ9.mock-v4-token.sig'));
  });

  it('groups consecutive TMDB pages into 60-film catalogue pages without skipping titles', async () => {
    const requestedPages: number[] = [];
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/genre/movie/list')) return Response.json({ genres: [] });
        assert.equal(url.pathname, '/3/discover/movie');
        assert.equal(url.searchParams.get('vote_count.gte'), '500');
        const page = Number(url.searchParams.get('page'));
        requestedPages.push(page);
        return Response.json({
          page, total_pages: 500,
          results: Array.from({ length: 20 }, (_, i) => ({ id: (page - 1) * 20 + i + 1 })),
        });
      },
    });
    const first = await client.browseMovies({ page: 1 });
    const second = await client.browseMovies({ page: 2 });
    assert.equal(first.movies.length, 60);
    assert.equal(second.movies.length, 60);
    assert.deepEqual(first.movies.map(m => m.tmdbId), Array.from({ length: 60 }, (_, i) => i + 1));
    assert.deepEqual(second.movies.map(m => m.tmdbId), Array.from({ length: 60 }, (_, i) => i + 61));
    assert.equal(second.page, 2);
    assert.equal(second.totalPages, 167);
    const last = await client.browseMovies({ page: 167 });
    assert.equal(last.movies.length, 40);
    assert.equal(last.movies[39].tmdbId, 10_000);
    assert.deepEqual(requestedPages, [1, 2, 3, 4, 5, 6, 499, 500]);
  });

  it('refills duplicate titles without leaving holes in a full catalogue page', async () => {
    const requestedPages: number[] = [];
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/genre/movie/list')) return Response.json({ genres: [] });
        const page = Number(url.searchParams.get('page'));
        requestedPages.push(page);
        return Response.json({ page, total_pages: 10, results: Array.from({ length: 20 }, (_, i) => ({
          id: page === 2 && i === 0 ? 1 : (page - 1) * 20 + i + 1,
        })) });
      },
    });
    const result = await client.browseMovies({});
    assert.equal(result.movies.length, 60);
    assert.equal(new Set(result.movies.map(m => m.tmdbId)).size, 60);
    assert.equal(result.movies[59].tmdbId, 61);
    assert.deepEqual(requestedPages, [1, 2, 3, 4]);
  });

  it('counts each genre in the same bounded catalogue across every sort option', async () => {
    const calls: URL[] = [];
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/genre/movie/list')) {
          return Response.json({ genres: [{ id: 18, name: 'Drama' }, { id: 37, name: 'Western' }] });
        }
        calls.push(url);
        assert.equal(url.pathname, '/3/discover/movie');
        assert.equal(url.searchParams.get('vote_count.gte'), '500');
        assert.equal(url.searchParams.get('include_adult'), 'false');
        const count = url.searchParams.get('with_genres') === '37' ? 189
          : url.searchParams.get('with_genres') === '18' ? 61
          : 8274;
        const page = Number(url.searchParams.get('page'));
        return Response.json({ page, total_pages: Math.ceil(count / 20), total_results: count,
          results: Array.from({ length: Math.max(0, Math.min(20, count - (page - 1) * 20)) },
            (_, i) => ({ id: (page - 1) * 20 + i + 1 })),
        });
      },
    });

    for (const [params, expectedTotal, expectedMax] of [
      [{}, 138, 138],
      [{ sort: 'rating' as const }, 138, 138],
      [{ sort: 'year' as const }, 138, 138],
      [{ sort: 'title' as const }, 138, 138],
      [{ genre: 'Western' }, 4, 4],
      [{ genre: 'Drama' }, 2, 2],
    ] as const) {
      const result = await client.browseMovies(params);
      assert.equal(result.totalPages, expectedTotal);
      assert.equal(result.maxPage, expectedMax);
      assert.equal(result.page, 1);
    }

    const last = await client.browseMovies({ genre: 'Drama', page: 2 });
    assert.equal(last.movies.length, 1);
    assert.equal(last.movies[0].tmdbId, 61);
    const clamped = await client.browseMovies({ genre: 'Drama', page: 20 });
    assert.equal(clamped.page, 2);
    assert.deepEqual(clamped.movies, last.movies);

    calls.length = 0;
    const capped = await client.browseMovies({ genre: 'Western', page: 182 });
    assert.equal(capped.page, 4);
    assert.equal(capped.totalPages, 4);
    assert.equal(capped.movies.length, 9);
    assert.ok(calls.every(url => Number(url.searchParams.get('page')) <= 500));
  });

  it('searches TMDB once, then applies the vote threshold and genre before counting and paginating', async () => {
    const calls: URL[] = [];
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/genre/movie/list')) {
          return Response.json({ genres: [{ id: 18, name: 'Drama' }, { id: 37, name: 'Western' }] });
        }
        calls.push(url);
        const page = Number(url.searchParams.get('page'));
        return Response.json({ page, total_pages: 6, total_results: 103,
          results: Array.from({ length: page === 6 ? 3 : 20 }, (_, i) => {
            const id = (page - 1) * 20 + i + 1;
            return { id, title: `Home film ${id}`, genre_ids: [id % 3 === 0 ? 37 : 18],
              vote_count: id === 101 ? 499 : 500, adult: id === 102, vote_average: id / 20,
            };
          }),
        });
      },
    });
    const search = await client.browseMovies({ q: 'home', page: 2 });
    assert.equal(search.totalPages, 2);
    assert.equal(search.movies.length, 41);
    assert.equal(search.movies.at(-1)?.tmdbId, 103);
    assert.ok(calls.every(url => url.pathname === '/3/search/movie' && url.searchParams.get('query') === 'home'));
    assert.equal(calls.length, 6);
    calls.length = 0;
    assert.equal((await client.browseMovies({ q: 'home' })).movies[0].tmdbId, 1, 'best match stays first');
    const drama = await client.browseMovies({ q: 'Home', genre: '18', page: 2 });
    assert.equal(drama.totalPages, 2);
    assert.equal(drama.movies.length, 8);
    assert.ok(drama.movies.every(movie => movie.genres.includes('Drama')));
    const western = await client.browseMovies({ q: 'HOME', genre: 'Western', page: 2, sort: 'rating' });
    assert.equal(western.totalPages, 1);
    assert.equal(western.page, 1);
    assert.equal(western.movies.length, 33);
    assert.equal(western.movies[0].tmdbId, 99);
    assert.equal(calls.length, 0, 'genres, sorts, and pages should reuse one search');
  });

  it('retries a title with its year, limits broad searches, and does not cache failures', async () => {
    const calls: URL[] = [];
    let failing = false;
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/genre/movie/list')) return Response.json({ genres: [] });
        calls.push(url);
        if (failing) return Response.json({}, { status: 500 });
        const query = url.searchParams.get('query');
        const year = url.searchParams.get('primary_release_year');
        if (query === 'the') {
          const page = Number(url.searchParams.get('page'));
          return Response.json({ total_pages: 500, results: [{ id: page, title: 'The', vote_count: 900 }] });
        }
        const match = (query === 'godfather' && year === '1972') || (query === 'blade runner 2049' && !year);
        return Response.json({ total_pages: 1, results: match ? [{ id: 238, title: 'Match', vote_count: 900 }] : [] });
      },
    });
    assert.equal((await client.browseMovies({ q: 'godfather 1972' })).movies.length, 1);
    assert.equal(calls.length, 2);
    calls.length = 0;
    assert.equal((await client.browseMovies({ q: 'Blade Runner 2049' })).movies.length, 1);
    assert.equal(calls.length, 1, 'a year inside a real title needs no retry');
    calls.length = 0;
    assert.equal((await client.browseMovies({ q: 'the' })).movies.length, 10);
    assert.equal(calls.length, 10);
    const empty = await client.browseMovies({ q: 'no such film', page: 10 });
    assert.deepEqual([empty.page, empty.totalPages, empty.movies.length], [1, 1, 0]);
    failing = true;
    await assert.rejects(client.browseMovies({ q: 'godfather (1972)' }));
    failing = false;
    assert.equal((await client.browseMovies({ q: 'godfather (1972)' })).movies.length, 1);
  });

  it('selects an official YouTube trailer and deduplicates concurrent recommendation requests', async () => {
    let recommendationRequests = 0;
    const client = createTmdbClient({
      apiKey: 'test',
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/configuration')) return Response.json({});
        if (url.pathname.endsWith('/recommendations')) {
          recommendationRequests++;
          return Response.json({ results: [{ id: 21, title: 'Film' }, { id: 22, title: 'Adult film', adult: true }] });
        }
        assert.equal(url.searchParams.get('append_to_response'), 'credits,videos');
        return Response.json({
          id: 550,
          videos: { results: [
            { site: 'YouTube', type: 'Trailer', key: 'aaaaaaaaaaa' },
            { site: 'YouTube', type: 'Trailer', official: true, key: 'invalid' },
            { site: 'YouTube', type: 'Trailer', official: true, key: 'bbbbbbbbbbb' },
          ] },
        });
      },
    });

    assert.equal((await client.getMovieDetail(550)).trailerKey, 'bbbbbbbbbbb');
    const [first, second] = await Promise.all([
      client.getMovieRecommendations(550),
      client.getMovieRecommendations(550),
    ]);
    assert.deepEqual(first.map((movie) => movie.tmdbId), [21]);
    assert.deepEqual(second, first);
    assert.equal(recommendationRequests, 1);
  });
});

/** A server for one group of tests. Each has its own limit of 30 changes a minute. */
function useApp() {
  let server: http.Server;
  let baseUrl: string;
  const db = createDatabase(':memory:');

  before(async () => {
    const app = createApp(db, {
      tmdbClient: createStubTmdbClient(),
      verifyIdToken: fakeVerifier,
      watchlistStore: createMemoryWatchlistStore(),
      moderatorEmails: ['Marcus@cinemagate.example'],
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  async function apiFetch(path: string, options?: RequestInit & { token?: string }) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
    };
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
    });
    const body = (await res.json()) as Record<string, unknown>;
    return { status: res.status, body };
  }

  return { db, apiFetch };
}

describe('Accounts and Moderation', () => {
  const { db, apiFetch } = useApp();

  it('deletes an account only after a recent sign-in, and leaves nothing behind', async () => {
    const token = 'uid-leaving|leaving@cinemagate.example|Leaving';
    const review = { method: 'PUT', body: JSON.stringify({ rating: 2, comment: 'Going away.' }) };
    assert.equal((await apiFetch('/api/films/27205/review', { token, ...review })).status, 200);
    assert.equal((await apiFetch('/api/watchlist/27205', { token, method: 'POST' })).status, 201);

    assert.equal((await apiFetch('/api/account', { method: 'DELETE' })).status, 401);
    const stale = await apiFetch('/api/account', { token: `${token}|600`, method: 'DELETE' });
    assert.equal(stale.status, 403);
    assert.equal(stale.body.code, 'RECENT_SIGN_IN_REQUIRED');
    assert.equal((await apiFetch('/api/account', { token, method: 'DELETE' })).status, 200);

    const { count } = db.prepare("SELECT COUNT(*) AS count FROM users WHERE firebase_uid = 'uid-leaving'").get() as { count: number };
    assert.equal(count, 0);
    const { film } = (await apiFetch('/api/films/27205')).body as { film: { reviews: Array<{ comment: string }> } };
    assert.ok(!film.reviews.some((item) => item.comment === 'Going away.'));
    assert.deepEqual((await apiFetch('/api/watchlist', { token })).body.watchlist, []);
  });

  it('treats people as signed out until they confirm their email', async () => {
    const token = 'uid-unsure|unsure@cinemagate.example|Unsure';
    const review = { method: 'PUT', body: JSON.stringify({ rating: 4, comment: 'Pretty good.' }) };
    const unconfirmed = `${token}|0|unconfirmed`;
    assert.equal((await apiFetch('/api/auth/me', { token: unconfirmed })).body.user, null);
    assert.equal((await apiFetch('/api/films/27205', { token: unconfirmed })).status, 200, 'browsing still works');
    for (const [path, options] of [
      ['/api/films/27205/review', review],
      ['/api/films/27205/review', { method: 'DELETE' }],
      ['/api/watchlist', {}],
      ['/api/watchlist/27205', { method: 'POST' }],
      ['/api/recommendations', {}],
    ] as const) {
      const refused = await apiFetch(path, { token: unconfirmed, ...options });
      assert.equal(refused.status, 403, path);
      assert.equal(refused.body.code, 'EMAIL_NOT_CONFIRMED');
    }
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM users WHERE firebase_uid = 'uid-unsure'").get() as { count: number };
    assert.equal(count, 0);
    assert.equal((await apiFetch('/api/films/27205/review', { token, ...review })).status, 200);
  });

  it('sends reported reviews to moderators, who keep or remove them', async () => {
    const author = 'uid-rude|rude@cinemagate.example|Rude';
    const reader = 'uid-reader|reader@cinemagate.example|Reader';
    const other = 'uid-other|other@cinemagate.example|Other';
    const report = (id: unknown, token: string | undefined, reason = 'abuse') =>
      apiFetch(`/api/reviews/${id}/report`, { token, method: 'POST', body: JSON.stringify({ reason }) });
    const waiting = async () =>
      (await apiFetch('/api/moderation/reports', { token: MARCUS })).body.reports as Array<{ reasons: object; filmTitle: string }>;

    const saved = await apiFetch('/api/films/27205/review', {
      token: author, method: 'PUT', body: JSON.stringify({ rating: 1, comment: 'Something nasty.' }),
    });
    const { id } = saved.body.review as { id: number };
    assert.equal((await report(id, undefined)).status, 401);
    assert.equal((await report(id, reader, 'constructor')).body.code, 'INVALID_REASON');
    assert.equal((await report(id, author)).body.code, 'OWN_REVIEW');
    assert.equal((await report(999_999, reader)).status, 404);
    assert.equal((await report(id, reader)).status, 201);
    assert.equal((await report(id, reader)).status, 201);
    assert.equal((await report(id, other)).status, 201);

    for (const token of [undefined, reader, `${MARCUS}|0|unconfirmed`]) {
      assert.equal((await apiFetch('/api/moderation/reports', { token })).status, 403);
      assert.equal((await apiFetch(`/api/moderation/reviews/${id}`, { token, method: 'DELETE' })).status, 403);
    }
    assert.equal(((await apiFetch('/api/auth/me', { token: reader })).body.user as { moderator: boolean }).moderator, false);
    assert.equal(((await apiFetch('/api/auth/me', { token: MARCUS })).body.user as { moderator: boolean }).moderator, true);

    const [item] = await waiting();
    assert.deepEqual(item.reasons, { abuse: 2 });
    assert.equal(item.filmTitle, 'Inception');
    assert.equal((await apiFetch(`/api/moderation/reviews/${id}/keep`, { token: MARCUS, method: 'POST' })).status, 200);
    await report(id, reader);
    assert.deepEqual(await waiting(), [], 'a settled report stays settled');

    await report(id, 'uid-late|late@cinemagate.example|Late', 'spam');
    assert.equal((await waiting()).length, 1);
    assert.equal((await apiFetch(`/api/moderation/reviews/${id}`, { token: MARCUS, method: 'DELETE' })).status, 200);
    assert.deepEqual(await waiting(), []);
    const { film } = (await apiFetch('/api/films/27205')).body as { film: { reviews: Array<{ id: number }> } };
    assert.ok(!film.reviews.some((review) => review.id === id));
  });
});

describe('Cinema Gate Core Flows', () => {
  const { db, apiFetch } = useApp();

  it('shows the newest review of each film and the charts on the home page, and follows changes', async () => {
    type Home = { latestReviews: Array<{ comment: string; authorName: string; film: { title: string } }>; mostReviewed: Array<{ title: string }>; topRated: unknown[] };
    const getHome = async () => (await apiFetch('/api/home')).body as unknown as Home;
    const write = (token: string, film: number, comment: string) =>
      apiFetch(`/api/films/${film}/review`, { token, method: 'PUT', body: JSON.stringify({ rating: 4, comment }) });
    const before = await getHome();
    assert.deepEqual(before.latestReviews, []);
    assert.equal(before.topRated.length, 2);

    const [first, second] = ['uid-home-a|home-a@cinemagate.example|Ana', 'uid-home-b|home-b@cinemagate.example|Ben'];
    await write(first, 550, 'First thoughts.');
    await write(second, 550, `Long one. ${'🎬'.repeat(400)}`);
    await write(first, 27205, 'Dreamy.');
    const after = await getHome();
    assert.equal(after.latestReviews.length, 2, 'one review per film');
    assert.deepEqual(after.latestReviews.map((item) => item.film.title).sort(), ['Fight Club', 'Inception']);
    const long = after.latestReviews.find((item) => item.film.title === 'Fight Club')!;
    assert.equal(long.authorName, 'Ben');
    assert.ok(long.comment.endsWith('🎬…') && long.comment.length < 700);
    assert.equal(after.mostReviewed[0].title, 'Fight Club');
    assert.ok(!JSON.stringify(after).includes('@cinemagate.example'), 'addresses stay private');

    for (const [token, film] of [[first, 550], [second, 550], [first, 27205]] as const) {
      assert.equal((await apiFetch(`/api/films/${film}/review`, { token, method: 'DELETE' })).status, 200);
    }
    assert.deepEqual((await getHome()).latestReviews, []);
  });

  it('reports database readiness without authentication', async () => {
    const result = await apiFetch('/api/health');
    assert.equal(result.status, 200);
    assert.equal(result.body.status, 'ok');
  });

  it('keeps recommendations private and recomputes them from the latest ratings and watchlist', async () => {
    const token = 'uid-recommendations|recommendations@cinemagate.example|Reviewer';
    const getPicks = async () => {
      const result = await apiFetch('/api/recommendations', { token });
      assert.equal(result.status, 200);
      return result.body.recommendations as Array<{ tmdbId: number; reason: string }>;
    };

    assert.equal((await apiFetch('/api/recommendations')).status, 401);
    assert.deepEqual(await getPicks(), []);
    const detail = await apiFetch('/api/films/550');
    assert.equal((detail.body.film as { trailerKey: string }).trailerKey, 'dQw4w9WgXcQ');
    assert.equal((await apiFetch('/api/films/550/review', {
      token, method: 'PUT', body: JSON.stringify({ rating: 5, comment: 'A favorite.' }),
    })).status, 200);
    assert.equal((await apiFetch('/api/watchlist/27205', { token, method: 'POST' })).status, 201);

    const picks = await getPicks();
    assert.deepEqual(picks.map((film) => film.tmdbId), [101, 102, 103]);
    assert.equal(picks[0].reason, 'Because you liked Fight Club');
    assert.equal(picks[1].reason, 'Because you saved Inception');
    assert.deepEqual((await apiFetch('/api/recommendations', { token: MARCUS })).body.recommendations, []);

    await apiFetch('/api/films/550/review', { token, method: 'DELETE' });
    assert.deepEqual((await getPicks()).map((film) => film.tmdbId), [102, 101, 550]);
    await apiFetch('/api/watchlist/27205', { token, method: 'DELETE' });
    assert.deepEqual(await getPicks(), []);
  });

  it('requires authentication for reviews and watchlist mutations', async () => {
    const reviewRes = await apiFetch('/api/films/550/review', {
      method: 'PUT',
      body: JSON.stringify({ rating: 5, comment: 'Unforgettable atmosphere.' }),
    });
    assert.equal(reviewRes.status, 401);

    const watchlistRes = await apiFetch('/api/watchlist/550', {
      method: 'POST',
    });
    assert.equal(watchlistRes.status, 401);
  });

  it('allows browsing, signing in with Firebase, rating a TMDB film, and recalculating average rating', async () => {
    const browseRes = await apiFetch('/api/films');
    assert.equal(browseRes.status, 200);
    assert.equal((browseRes.body.films as unknown[]).length, 2);

    const token1 = ELENA;
    const me1 = await apiFetch('/api/auth/me', { token: token1 });
    assert.equal((me1.body.user as { name: string }).name, 'Elena Rostova');

    const put1 = await apiFetch('/api/films/550/review', {
      method: 'PUT',
      token: token1,
      body: JSON.stringify({
        rating: 5,
        comment: 'Razor-sharp editing and unforgettable tone.',
      }),
    });
    assert.equal(put1.status, 200);
    assert.equal(put1.body.averageRating, 5);
    assert.equal(put1.body.reviewCount, 1);

    const token2 = MARCUS;

    const put2 = await apiFetch('/api/films/550/review', {
      method: 'PUT',
      token: token2,
      body: JSON.stringify({
        rating: 3,
        comment: 'Bold premise with a polarizing final act.',
      }),
    });
    assert.equal(put2.status, 200);
    assert.equal(put2.body.averageRating, 4);
    assert.equal(put2.body.reviewCount, 2);

    const detail = await apiFetch('/api/films/550', { token: token1 });
    assert.equal(detail.status, 200);
    const film = detail.body.film as {
      title: string;
      backdropUrl: string;
      averageRating: number;
      reviews: unknown[];
    };
    assert.equal(film.title, 'Fight Club');
    assert.ok(film.backdropUrl.startsWith('https://image.tmdb.org/t/p/'));
    assert.equal(film.averageRating, 4);
    assert.equal(film.reviews.length, 2);
  });

  it('adds and removes TMDB films on a user personal watchlist without leaking to other users', async () => {
    const elenaToken = ELENA;
    const marcusToken = MARCUS;

    const add1 = await apiFetch('/api/watchlist/550', {
      method: 'POST',
      token: elenaToken,
    });
    assert.equal(add1.status, 201);
    assert.equal(add1.body.inWatchlist, true);

    const add2 = await apiFetch('/api/watchlist/27205', {
      method: 'POST',
      token: elenaToken,
    });
    assert.equal(add2.status, 201);

    const elenaList = await apiFetch('/api/watchlist', { token: elenaToken });
    assert.equal(elenaList.status, 200);
    assert.equal((elenaList.body.watchlist as unknown[]).length, 2);

    const marcusList = await apiFetch('/api/watchlist', { token: marcusToken });
    assert.equal(marcusList.status, 200);
    assert.equal((marcusList.body.watchlist as unknown[]).length, 0);

    const remove1 = await apiFetch('/api/watchlist/550', {
      method: 'DELETE',
      token: elenaToken,
    });
    assert.equal(remove1.status, 200);
    assert.equal(remove1.body.inWatchlist, false);

    const elenaAfter = await apiFetch('/api/watchlist', { token: elenaToken });
    const remaining = elenaAfter.body.watchlist as Array<{ slug: string }>;
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].slug, '27205');
  });

  it('puts an undone removal back in its old place, ignoring dates that are invalid or in the future', async () => {
    const token = MARCUS;
    const add = (id: number, addedAt?: string) => apiFetch(`/api/watchlist/${id}`, {
      method: 'POST', token, body: addedAt ? JSON.stringify({ addedAt }) : undefined,
    });
    const saved = async () => (await apiFetch('/api/watchlist', { token })).body.watchlist as Array<{ slug: string; addedAt: string }>;

    await add(27205);
    await add(550, '2024-05-01T10:30:00.000Z');
    assert.deepEqual((await saved()).map((film) => film.slug), ['27205', '550']);
    assert.equal((await saved())[1].addedAt, '2024-05-01T10:30:00.000Z');

    for (const bad of ['2999-01-01T00:00:00.000Z', '2024-99-99T00:00:00.000Z', 'yesterday']) {
      await apiFetch('/api/watchlist/550', { method: 'DELETE', token });
      assert.equal((await add(550, bad)).status, 201);
      const addedAt = (await saved()).find((film) => film.slug === '550')!.addedAt;
      assert.ok(Math.abs(Date.now() - Date.parse(addedAt)) < 60_000, bad);
    }
    for (const id of [550, 27205]) await apiFetch(`/api/watchlist/${id}`, { method: 'DELETE', token });
  });

  it('migrates legacy SQLite watchlist rows into the store, skipping users without a Firebase uid', async () => {
    const legacyDb = createDatabase(':memory:');
    const film = legacyDb
      .prepare(
        `INSERT INTO films (tmdb_id, slug, title, release_year, genre, genres_json, director, runtime_minutes, country, plot_brief, poster_url)
         VALUES (550, '550', 'Fight Club', 1999, 'Drama', '["Drama"]', 'D', 139, 'US', 'p', 'u')`,
      )
      .run().lastInsertRowid;
    const linked = legacyDb
      .prepare("INSERT INTO users (name, email, password_hash, firebase_uid) VALUES ('A', 'a@x.example', '', 'uid-a')")
      .run().lastInsertRowid;
    const unlinked = legacyDb
      .prepare("INSERT INTO users (name, email, password_hash) VALUES ('B', 'b@x.example', 'x:y')")
      .run().lastInsertRowid;
    const add = legacyDb.prepare("INSERT INTO watchlist (user_id, film_id, added_at) VALUES (?, ?, '2024-05-01 10:30:00')");
    add.run(linked, film);
    add.run(unlinked, film);

    const store = createMemoryWatchlistStore();
    assert.deepEqual(await migrateSqliteWatchlist(legacyDb, store), { copied: 1, skipped: 1 });
    assert.deepEqual(await store.list('uid-a'), [{ filmKey: '550', addedAt: '2024-05-01T10:30:00.000Z' }]);

    // Re-running changes nothing.
    await migrateSqliteWatchlist(legacyDb, store);
    assert.equal((await store.list('uid-a')).length, 1);
  });

  it('keeps the original addedAt when a film is added twice', async () => {
    const store = createMemoryWatchlistStore();
    await store.add('u', '1', '2024-01-01T00:00:00.000Z');
    await store.add('u', '1', '2025-01-01T00:00:00.000Z');
    assert.deepEqual(await store.list('u'), [{ filmKey: '1', addedAt: '2024-01-01T00:00:00.000Z' }]);
  });

  it('treats invalid tokens as signed out and refuses to link a legacy account by email', async () => {
    const bad = await apiFetch('/api/watchlist', { token: 'not-a-firebase-token' });
    assert.equal(bad.status, 401);

    db.prepare("INSERT INTO users (name, email, password_hash) VALUES ('Legacy', 'legacy@cinemagate.example', 'x:y')").run();
    const clash = await apiFetch('/api/auth/me', { token: 'uid-attacker|legacy@cinemagate.example|Mallory' });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.code, 'LEGACY_ACCOUNT');
  });
});
