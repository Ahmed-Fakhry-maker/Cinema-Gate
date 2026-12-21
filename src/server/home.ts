import type { DatabaseSync } from 'node:sqlite';
import type { HomeFilm, HomeResponse } from '../types/cinema.ts';
import { upsertFilmFromTmdb } from './db.ts';
import type { createOptionalReader } from './resilience.ts';
import { summarizeRatings, type ReviewHighlights, type ReviewStore } from './reviews.ts';
import { TmdbApiError, type TmdbClient } from './tmdb.ts';

const CACHE_TTL_MS = 10 * 60 * 1000;
const LATEST_LIMIT = 6;
const MOST_REVIEWED_LIMIT = 5;
const TOP_RATED_LIMIT = 10;
const EXCERPT_LENGTH = 320;

type FilmRow = { tmdb_id: number | null; id: number; slug: string; title: string; release_year: number; poster_url: string };

function excerpt(comment: string): string {
  const letters = [...comment]; // whole characters, so an emoji is never cut in half
  return letters.length > EXCERPT_LENGTH ? `${letters.slice(0, EXCERPT_LENGTH).join('').trimEnd()}…` : comment;
}

/** The same highlights as Firestore's, for reviews kept in SQLite. Latest reviews are those with text. */
function readLocalHighlights(db: DatabaseSync, latestLimit: number, filmLimit: number): ReviewHighlights {
  const latest = (db.prepare(`
    SELECT r.id, COALESCE(f.tmdb_id, f.id) AS filmKey, f.title, r.rating, r.headline, r.comment, r.spoiler,
           r.updated_at AS updatedAt, u.name AS authorName, u.id AS authorId
    FROM reviews r
    JOIN users u ON u.id = r.user_id
    JOIN films f ON f.id = r.film_id
    WHERE r.id = (SELECT id FROM reviews WHERE film_id = r.film_id AND comment <> '' ORDER BY updated_at DESC, id DESC LIMIT 1)
    ORDER BY r.updated_at DESC, r.id DESC
    LIMIT ?
  `).all(latestLimit) as unknown as Array<Omit<ReviewHighlights['latest'][number], 'spoiler'> & { spoiler: number }>)
    .map((row) => ({ ...row, spoiler: Boolean(row.spoiler) }));
  const films = db.prepare(`
    SELECT COALESCE(f.tmdb_id, f.id) AS filmKey, f.title, SUM(r.rating) AS sum, COUNT(*) AS count
    FROM reviews r
    JOIN films f ON f.id = r.film_id
    GROUP BY f.id
    ORDER BY count DESC, MAX(r.updated_at) DESC
    LIMIT ?
  `).all(filmLimit) as Array<{ filmKey: number; title: string; sum: number; count: number }>;
  return {
    latest,
    mostReviewed: films.map(({ filmKey, title, sum, count }) => ({ filmKey, title, ...summarizeRatings(sum, count) })),
  };
}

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

/** The home page: what members wrote lately, and charts. The same for everyone, so it is shared and cached. */
export function createHome(
  db: DatabaseSync,
  tmdb: TmdbClient,
  reviewStore: ReviewStore | undefined,
  readOptional: ReturnType<typeof createOptionalReader>,
  /** How long to keep an answer with parts missing. Short, but long enough to spare a struggling service. */
  retryMs = 15_000,
) {
  let cached: { expiresAt: number; data: Promise<HomeResponse> } | undefined;

  const findFilm = createFilmFinder(db, tmdb);

  async function load(): Promise<{ data: HomeResponse; complete: boolean }> {
    const [highlights, top] = await Promise.all([
      reviewStore
        ? readOptional('Home reviews', () => reviewStore.getHighlights(LATEST_LIMIT, MOST_REVIEWED_LIMIT), null)
        : readLocalHighlights(db, LATEST_LIMIT, MOST_REVIEWED_LIMIT),
      tmdb.browseMovies({ sort: 'rating', page: 1 }).then(
        ({ movies }) => ({ movies, error: null }),
        (error: unknown) => ({ movies: [], error }),
      ),
    ]);
    if (top.error) {
      if (!highlights?.latest.length) throw top.error;
      console.error('Top rated films unavailable; continuing without them:', top.error);
    }

    const wanted = new Map([...(highlights?.latest ?? []), ...(highlights?.mostReviewed ?? [])]
      .map(({ filmKey, title }) => [filmKey, title]));
    const films = new Map(await Promise.all(
      [...wanted].map(async ([filmKey, title]) => [filmKey, await findFilm(filmKey, title)] as const),
    ));
    return {
      complete: highlights !== null && !top.error && [...films.values()].every(({ failed }) => !failed),
      data: {
        // A spoiler's text stays on the film page, behind its warning.
        latestReviews: (highlights?.latest ?? []).map(({ id, filmKey, rating, headline, comment, spoiler, updatedAt, authorName, authorId }) => ({
          id, rating, headline, comment: spoiler ? '' : excerpt(comment), spoiler, updatedAt, authorName, authorId,
          film: films.get(filmKey)!.film,
        })),
        mostReviewed: (highlights?.mostReviewed ?? []).map(({ filmKey, averageRating, reviewCount }) =>
          ({ ...films.get(filmKey)!.film, averageRating, reviewCount })),
        topRated: top.movies.slice(0, TOP_RATED_LIMIT).map(({ tmdbId, slug, title, releaseYear, posterUrl, tmdbRating, tmdbVoteCount }) =>
          ({ tmdbId, slug, title, releaseYear, posterUrl, tmdbRating, tmdbVoteCount })),
        reviewsUnavailable: highlights === null,
      },
    };
  }

  return {
    get(): Promise<HomeResponse> {
      if (cached && cached.expiresAt > Date.now()) return cached.data;
      const entry = { expiresAt: Date.now() + CACHE_TTL_MS, data: undefined as unknown as Promise<HomeResponse> };
      entry.data = load().then(
        ({ data, complete }) => {
          if (!complete) entry.expiresAt = Date.now() + retryMs;
          return data;
        },
        (err) => {
          if (cached === entry) cached = undefined;
          throw err;
        },
      );
      cached = entry;
      return entry.data;
    },
    /** Call when a review changes. */
    clear() {
      cached = undefined;
    },
  };
}
