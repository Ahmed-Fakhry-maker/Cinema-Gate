import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { createDatabase } from '../src/server/db.ts';
import { createFilmChat } from '../src/server/film-chat.ts';
import { TmdbApiError, type TmdbClient, type TmdbMovieRecord } from '../src/server/tmdb.ts';

const genres = [{ id: 35, name: 'Comedy' }, { id: 878, name: 'Science Fiction' }];
function movie(id: number, category: string, rating = 7, votes = 300): TmdbMovieRecord {
  return {
    tmdbId: id, slug: String(id), title: `Catalog film ${id}`, releaseYear: 2020,
    genre: category, genres: [category], director: '', runtimeMinutes: 90, country: '',
    plotBrief: `The website overview for film ${id}.`, posterUrl: '', backdropUrl: null,
    tagline: null, tmdbRating: rating, tmdbVoteCount: votes,
  };
}

function stub(browse?: TmdbClient['browseMovies']): TmdbClient {
  return {
    getGenres: async () => genres,
    browseMovies: browse ?? (async ({ genre }) => ({
      movies: Array.from({ length: 7 }, (_, index) => movie(index + 1, genre || 'Comedy', 9 - index / 10)),
      genres, page: 1, totalPages: 1,
    })),
    getMovieDetail: async (id) => movie(id, 'Comedy'),
    getMovieRecommendations: async () => [],
  };
}

test('chat ranks five unique catalog films in the requested category and retains their real details', async () => {
  const films = [movie(1, 'Comedy', 7), movie(2, 'Comedy', 9, 400), movie(2, 'Comedy', 9, 400),
    movie(3, 'Comedy', 9, 600), movie(4, 'Comedy', 8), movie(5, 'Comedy', 8.5),
    movie(6, 'Comedy', 6), movie(7, 'Science Fiction', 10)];
  const answer = createFilmChat(stub(async (params) => {
    assert.deepEqual(params, { genre: 'Comedy', sort: 'rating', page: 1 });
    return { movies: films, genres, page: 1, totalPages: 1 };
  }));
  const result = await answer('Please suggest top 5 comedies');
  assert.deepEqual(result.groups[0].films.map((film) => film.tmdbId), [3, 2, 5, 4, 1]);
  assert.equal(result.groups[0].films[0].plotBrief, films[3].plotBrief);
  assert.equal(result.groups[0].films[0].slug, '3');
});

test('chat understands aliases, multiple genres, and requests for each category', async () => {
  const answer = createFilmChat(stub());
  assert.equal((await answer('Top 5 sci-fi films')).groups[0].category, 'Science Fiction');
  assert.equal((await answer('funny movies')).groups[0].category, 'Comedy');
  for (const prompt of ['Comedy and science fiction', 'top 5 in every category', 'five films of each genre', 'all categories']) {
    const result = await answer(prompt);
    assert.deepEqual(result.groups.map((group) => group.category), ['Comedy', 'Science Fiction']);
    assert.ok(result.groups.every((group) => group.films.length === 5));
  }
});

test('chat offers category help for greetings and unsupported categories without fetching unrelated films', async () => {
  const answer = createFilmChat(stub(async () => { throw new Error('Should not browse'); }));
  for (const message of ['hello', 'what categories do you have?', 'top 5 superhero movies', 'actionable advice']) {
    const result = await answer(message);
    assert.deepEqual(result.groups, []);
    assert.deepEqual(result.genres, genres.map((genre) => genre.name));
  }
});

test('chat handles overall picks and categories with fewer than five results', async () => {
  const answer = createFilmChat(stub(async () => ({ movies: [movie(1, 'Comedy')], genres, page: 1, totalPages: 1 })));
  assert.equal((await answer('top 5 overall')).groups[0].category, 'All films');
  assert.equal((await answer('Comedy')).groups[0].films.length, 1);
  const empty = createFilmChat(stub(async () => ({ movies: [], genres, page: 1, totalPages: 1 })));
  assert.deepEqual((await empty('Comedy')).groups[0].films, []);
});

test('chat coalesces repeated category queries and retries failed catalog requests', async () => {
  let calls = 0;
  const answer = createFilmChat(stub(async () => {
    calls++;
    if (calls === 1) throw new TmdbApiError('TMDB_REQUEST_FAILED', 502, 'Unavailable');
    return { movies: [movie(1, 'Comedy')], genres, page: 1, totalPages: 1 };
  }));
  await assert.rejects(answer('Comedy'), TmdbApiError);
  const results = await Promise.all([answer('Comedy'), answer('comedies')]);
  assert.equal(calls, 2);
  assert.deepEqual(results[0].groups, results[1].groups);
});

test('public chat API validates input and returns catalog recommendations without authentication', async () => {
  const db = createDatabase(':memory:');
  const server = createApp(db, { tmdbClient: stub() }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/chat`;
    for (const query of ['', '?message=', '?message=%20', `?message=${'x'.repeat(501)}`, '?message=a&message=b']) {
      const response = await fetch(base + query);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'INVALID_CHAT_MESSAGE');
    }
    const response = await fetch(`${base}?message=top+5+comedies`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /^public, .*s-maxage=/, 'the same question gets the same answer, so it can be shared');
    const body = await response.json();
    assert.equal(body.groups[0].category, 'Comedy');
    assert.equal(body.groups[0].films.length, 5);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
