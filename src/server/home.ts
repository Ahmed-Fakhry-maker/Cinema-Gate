import type { DatabaseSync } from 'node:sqlite';
import type { HomeFilm, HomeResponse } from '../types/cinema.ts';
import { upsertFilmFromTmdb } from './db.ts';
import { TmdbApiError, type TmdbClient } from './tmdb.ts';

const CACHE_TTL_MS = 10 * 60 * 1000;
const TOP_RATED_LIMIT = 10;

type FilmRow = { tmdb_id: number | null; id: number; slug: string; title: string; release_year: number; poster_url: string };

/**
 * Finds a film's title, year and poster by its TMDB id (its local id for old films), from the films table or
 * else from TMDB. `failed` means TMDB could not be reached, so the answer is a stand-in worth retrying.
 */
export function createFilmFinder(db: DatabaseSync, tmdb: TmdbClient) {
  return async function findFilm(filmKey: number, title: string): Promise<{ film: HomeFilm; failed: boolean }> {
    let failed = false;
    const find = () => db.prepare(
      'SELECT id, tmdb_id, slug, title, release_year, poster_url FROM films WHERE tmdb_id = ? OR (tmdb_id IS NULL AND id = ?)',
    ).get(filmKey, filmKey) as FilmRow | undefined;
    let row = find();
    if (!row) {
      try {
        upsertFilmFromTmdb(db, await tmdb.getMovieDetail(filmKey));
        row = find();
      } catch (err) {
        // The review is worth showing without its poster.
        failed = !(err instanceof TmdbApiError && err.code === 'TMDB_NOT_FOUND');
      }
    }
    return {
      failed,
      film: row
        ? { tmdbId: row.tmdb_id ?? row.id, slug: row.slug, title: row.title, releaseYear: row.release_year, posterUrl: row.poster_url }
        : { tmdbId: filmKey, slug: String(filmKey), title, releaseYear: 0, posterUrl: '' },
    };
  };
}

/**
 * The home page: TMDB's top rated films. Members' reviews and ratings are on each film's own page, so this
 * reads no review storage. It is the same for everyone, so it is shared and cached; a failure is not kept.
 */
export function createHome(tmdb: TmdbClient) {
  let cached: { expiresAt: number; data: Promise<HomeResponse> } | undefined;

  async function load(): Promise<HomeResponse> {
    const { movies } = await tmdb.browseMovies({ sort: 'rating', page: 1 });
    return {
      topRated: movies.slice(0, TOP_RATED_LIMIT).map(({ tmdbId, slug, title, releaseYear, posterUrl, backdropUrl, tmdbRating, tmdbVoteCount }) =>
        ({ tmdbId, slug, title, releaseYear, posterUrl, backdropUrl, tmdbRating, tmdbVoteCount })),
    };
  }

  return {
    get(): Promise<HomeResponse> {
      if (cached && cached.expiresAt > Date.now()) return cached.data;
      const entry = { expiresAt: Date.now() + CACHE_TTL_MS, data: load() };
      entry.data.catch(() => {
        if (cached === entry) cached = undefined;
      });
      cached = entry;
      return entry.data;
    },
  };
}
