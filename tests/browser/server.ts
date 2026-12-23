// Serves the built site with made-up films and accounts, behind the live site's security headers.
import express from 'express';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from '../../src/server/app.ts';
import { createDatabase } from '../../src/server/db.ts';
import { TmdbApiError, type TmdbClient, type TmdbMovieRecord } from '../../src/server/tmdb.ts';

const root = path.resolve(import.meta.dirname, '../..');
const PAGE_SIZE = 60;
const GENRES = [{ id: 18, name: 'Drama' }, { id: 35, name: 'Comedy' }];

const FILMS: TmdbMovieRecord[] = Array.from({ length: 130 }, (_, index) => {
  const id = index + 1;
  const genre = GENRES[index % 2].name;
  return {
    tmdbId: id,
    slug: String(id),
    title: id === 7 ? 'Spider Garden' : `Test Film ${id}`,
    releaseYear: 1990 + (id % 30),
    genre,
    genres: [genre],
    director: 'Test Director',
    runtimeMinutes: 100,
    country: 'Testland',
    plotBrief: `The story of film ${id}.`,
    // Film 3 has no wide still, and film 4 has no pictures at all.
    posterUrl: id === 4 ? '' : `https://image.tmdb.org/t/p/w500/poster${id}.jpg`,
    backdropUrl: id === 3 || id === 4 ? null : `https://image.tmdb.org/t/p/w1280/backdrop${id}.jpg`,
    tagline: null,
    tmdbRating: 7.5,
    tmdbVoteCount: 1000,
    cast: [],
    trailerKey: id === 7 ? 'testTrailer' : null,
  };
});

const tmdbClient: TmdbClient = {
  async getGenres() {
    return GENRES;
  },
  async browseMovies({ genre, q, page = 1 }) {
    const matches = FILMS.filter((film) =>
      (!genre || genre === 'All' || film.genre === genre) && (!q || film.title.toLowerCase().includes(q.toLowerCase())));
    const totalPages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    const current = Math.min(page, totalPages);
    return { movies: matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), genres: GENRES, page: current, totalPages };
  },
  async getMovieDetail(id) {
    const film = FILMS.find((item) => item.tmdbId === id);
    if (!film) throw new TmdbApiError('TMDB_NOT_FOUND', 404, 'Movie not found on TMDB.');
    return film;
  },
  async getMovieRecommendations() {
    return [];
  },
};

const app = express();
const { headers } = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8')) as {
  headers: Array<{ headers: Array<{ key: string; value: string }> }>;
};
app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) {
    for (const { key, value } of headers[0].headers) res.setHeader(key, value.replace('; upgrade-insecure-requests', ''));
  }
  next();
});
// Like Vercel: files first, then every other address gets a page from the server.
app.use(express.static(path.join(root, 'dist')));
const page = readFile(path.join(root, 'dist/index.html'), 'utf8');
app.use(createApp(createDatabase(':memory:'), {
  tmdbClient,
  pages: { template: () => page, lookupsPerMinute: 10_000 },
  moderatorEmails: ['moderator@example.com'],
  // Every test comes from this computer, so the whole run would share one visitor's limits.
  requestsPerMinute: 10_000,
  writesPerMinute: 1000,
  // The browser tests make their own unsigned tokens.
  verifyIdToken: async (token) => {
    const { sub, email, name, auth_time, email_verified } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as
      { sub: string; email: string; name: string; auth_time: number; email_verified: boolean };
    return { uid: sub, email, name, authTime: auth_time, emailVerified: email_verified };
  },
}));
app.listen(3300, '127.0.0.1', () => console.log('Browser test site on http://127.0.0.1:3300'));
