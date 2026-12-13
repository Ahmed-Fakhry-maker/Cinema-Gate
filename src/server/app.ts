import express from 'express';
import helmet from 'helmet';
import type { DatabaseSync } from 'node:sqlite';
import {
  attachAuthUser,
  createFirebaseVerifier,
  requireAuth,
  type AuthenticatedRequest,
  type IdTokenVerifier,
} from './auth.ts';
import { upsertFilmFromTmdb } from './db.ts';
import { createFilmChat } from './film-chat.ts';
import { limitPerMinute } from './rate-limit.ts';
import { summarizeRatings, type ReviewStore } from './reviews.ts';
import { createAutoWatchlistStore, type WatchlistStore } from './watchlist.ts';
import { createTmdbClient, TmdbApiError, type TmdbClient, type TmdbMovieRecord } from './tmdb.ts';
import type { FilmDetail, FilmRecommendation, FilmSummary, ReviewItem, WatchlistEntry } from '../types/cinema.ts';

interface StoredFilmRow {
  id: number;
  tmdb_id: number | null;
  slug: string;
  title: string;
  release_year: number;
  genre: string;
  genres_json: string;
  director: string;
  runtime_minutes: number;
  country: string;
  plot_brief: string;
  poster_url: string;
  backdrop_url: string | null;
  tagline: string | null;
  tmdb_rating: number | null;
  tmdb_vote_count: number;
  average_rating: number | null;
  review_count: number;
  in_watchlist: number;
}

function parseGenresJson(raw: string | undefined, fallbackGenre: string): string[] {
  if (!raw) return [fallbackGenre];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // Ignore invalid JSON
  }
  return [fallbackGenre];
}

function mapStoredFilmRow(row: StoredFilmRow): FilmSummary {
  return {
    id: row.id,
    tmdbId: row.tmdb_id ?? row.id,
    slug: row.slug,
    title: row.title,
    releaseYear: row.release_year,
    genre: row.genre,
    genres: parseGenresJson(row.genres_json, row.genre),
    director: row.director,
    runtimeMinutes: row.runtime_minutes,
    country: row.country,
    plotBrief: row.plot_brief,
    posterUrl: row.poster_url,
    backdropUrl: row.backdrop_url,
    tagline: row.tagline,
    tmdbRating: row.tmdb_rating !== null ? Number(Number(row.tmdb_rating).toFixed(1)) : null,
    tmdbVoteCount: Number(row.tmdb_vote_count ?? 0),
    averageRating: row.average_rating !== null ? Number(Number(row.average_rating).toFixed(1)) : null,
    reviewCount: Number(row.review_count),
    inWatchlist: Boolean(row.in_watchlist),
  };
}

function handleApiError(res: express.Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof TmdbApiError && err.code === 'TMDB_NOT_FOUND') {
    res.status(404).json({ error: err.message, code: err.code });
    return;
  }
  // Details such as configuration and credential problems belong in the log, not the response.
  console.error(fallbackMessage, err);
  if (err instanceof TmdbApiError) {
    // TMDB rejecting our key is a server fault; a 401 would tell visitors to sign in.
    res.status(err.code === 'TMDB_REQUEST_FAILED' ? 502 : 503)
      .json({ error: 'Movie data is temporarily unavailable. Please try again shortly.', code: err.code });
    return;
  }
  if (typeof (err as { code?: unknown } | null)?.code === 'number') {
    res.status(503).json({ error: 'Saved film data is temporarily unavailable.', code: 'STORAGE_UNAVAILABLE' });
    return;
  }
  res.status(500).json({ error: fallbackMessage, code: 'INTERNAL_ERROR' });
}

export function createApp(
  db: DatabaseSync,
  options?: {
    tmdbClient?: TmdbClient;
    verifyIdToken?: IdTokenVerifier;
    watchlistStore?: WatchlistStore;
    reviewStore?: ReviewStore;
  },
): express.Express {
  const tmdb = options?.tmdbClient ?? createTmdbClient();
  const watchlist = options?.watchlistStore ?? createAutoWatchlistStore(db);
  const reviewStore = options?.reviewStore;
  const app = express();
  // CSP is production-only: the Vite dev server relies on inline scripts and HMR websockets.
  app.use(
    helmet({
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
                fontSrc: ['https://fonts.gstatic.com'],
                imgSrc: ["'self'", 'data:', 'https://image.tmdb.org'],
                frameSrc: ['https://www.youtube-nocookie.com'],
                connectSrc: ["'self'", 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'],
              },
            }
          : false,
    }),
  );
  app.get('/api/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.set('Cache-Control', 'no-store').json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  // Count requests before parsing bodies, verifying tokens, or calling TMDB and Firestore.
  app.use('/api', limitPerMinute(300));
  const limitWrites = limitPerMinute(30);
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') next();
    else void limitWrites(req, res, next);
  });
  app.use('/api/chat', limitPerMinute(30));
  app.use(express.json({ limit: '32kb' }));
  app.use(attachAuthUser(reviewStore ? null : db, options?.verifyIdToken ?? createFirebaseVerifier()));

  const answerFilmChat = createFilmChat(tmdb);
  // Read-only and public: works on Vercel even without persistent user storage.
  app.get('/api/chat', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const message = req.query.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 500) {
      res.status(400).json({ error: 'Enter a film request between 1 and 500 characters.', code: 'INVALID_CHAT_MESSAGE' });
      return;
    }
    try {
      res.json(await answerFilmChat(message.trim()));
    } catch (err) {
      handleApiError(res, err, 'Film suggestions are temporarily unavailable. Please try again.');
    }
  });

  async function ensureFilmRecord(slugOrId: string): Promise<{ dbFilmId: number; tmdbMovie?: TmdbMovieRecord } | null> {
    const numericId = Number(slugOrId);
    if (Number.isInteger(numericId) && numericId > 0) {
      try {
        const tmdbMovie = await tmdb.getMovieDetail(numericId);
        const dbFilmId = upsertFilmFromTmdb(db, tmdbMovie);
        return { dbFilmId, tmdbMovie };
      } catch (err) {
        if (err instanceof TmdbApiError && err.code === 'TMDB_NOT_FOUND') {
          return null;
        }
        const existing = db
          .prepare('SELECT id FROM films WHERE tmdb_id = ? OR slug = ?')
          .get(numericId, slugOrId) as { id: number } | undefined;
        if (existing) {
          return { dbFilmId: existing.id };
        }
        throw err;
      }
    }

    const existing = db.prepare('SELECT id FROM films WHERE slug = ?').get(slugOrId) as { id: number } | undefined;
    return existing ? { dbFilmId: existing.id } : null;
  }

  /** Film keys the signed-in user saved; empty when signed out or Firestore is unreachable. */
  async function loadWatchlistKeys(uid: string | undefined): Promise<Set<string>> {
    if (!uid) return new Set();
    try {
      return new Set((await watchlist.list(uid)).map((e) => e.filmKey));
    } catch (err) {
      console.error('Watchlist lookup failed; showing films as not saved:', err);
      return new Set();
    }
  }

  // Auth: Current user (sign-up/login/logout now happen in the browser via Firebase)
  app.get('/api/auth/me', (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({ user: authReq.user ?? null });
  });

  app.get('/api/recommendations', requireAuth, async (req, res) => {
    const { user, firebaseUid } = req as AuthenticatedRequest;
    res.set('Cache-Control', 'private, no-store');

    try {
      const savedKeys = reviewStore
        ? new Set((await watchlist.list(firebaseUid!)).map((entry) => entry.filmKey))
        : await loadWatchlistKeys(firebaseUid);
      const ratedFilms = reviewStore ? await reviewStore.listRatedFilms(firebaseUid!) : db.prepare(`
        SELECT f.tmdb_id AS tmdbId, f.title, r.rating
        FROM reviews r
        JOIN films f ON f.id = r.film_id
        WHERE r.user_id = ? AND f.tmdb_id IS NOT NULL
        ORDER BY r.updated_at DESC, r.id DESC
      `).all(user!.id) as Array<{ tmdbId: number; title: string; rating: number }>;

      const ratedIds = new Set(ratedFilms.map((film) => film.tmdbId));
      const excluded = new Set([...ratedIds, ...[...savedKeys].map(Number)]);

      const seeds: Array<{ tmdbId: number; title?: string; source: 'rated' | 'saved' }> = ratedFilms
        .filter((film) => film.rating >= 4)
        .slice(0, 3)
        .map((film) => ({ ...film, source: 'rated' }));

      if (seeds.length < 3) {
        const lookupTitle = db.prepare('SELECT title FROM films WHERE tmdb_id = ?');
        for (const key of savedKeys) {
          if (seeds.length === 3) break;
          const tmdbId = Number(key);
          if (!Number.isSafeInteger(tmdbId) || tmdbId < 1 || ratedIds.has(tmdbId)) {
            continue;
          }
          const film = lookupTitle.get(tmdbId) as { title: string } | undefined;
          seeds.push({ tmdbId, title: film?.title, source: 'saved' });
        }
      }

      const results = await Promise.allSettled(seeds.map((seed) => tmdb.getMovieRecommendations(seed.tmdbId)));
      const candidates = new Map<number, { movie: FilmRecommendation; matches: number; score: number }>();
      results.forEach((result, index) => {
        if (result.status !== 'fulfilled') return;
        const seed = seeds[index];
        const reason = seed.title
          ? `Because you ${seed.source === 'rated' ? 'liked' : 'saved'} ${seed.title}`
          : 'Because of a film on your watchlist';
        const seen = new Set<number>();
        result.value.forEach((movie, rank) => {
          if (excluded.has(movie.tmdbId) || seen.has(movie.tmdbId)) return;
          seen.add(movie.tmdbId);
          const score = 1 / (rank + 1);
          const candidate = candidates.get(movie.tmdbId);
          if (candidate) {
            candidate.matches++;
            candidate.score += score;
          } else {
            candidates.set(movie.tmdbId, { movie: { ...movie, reason }, matches: 1, score });
          }
        });
      });

      const recommendations = [...candidates.values()]
        .sort((a, b) => b.matches - a.matches || b.score - a.score)
        .slice(0, 6)
        .map(({ movie }) => movie);
      res.json({ recommendations });
    } catch (err) {
      handleApiError(res, err, 'Unable to load recommendations.');
    }
  });

  // Films: Browse TMDB catalogue overlaid with Cinema Gate member ratings & watchlist state
  app.get('/api/films', async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    const savedKeys = await loadWatchlistKeys(authReq.firebaseUid);

    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : '';
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'popular';
    const sort: 'rating' | 'popular' | 'year' | 'title' =
      rawSort === 'rating' || rawSort === 'year' || rawSort === 'title' ? rawSort : 'popular';
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);

    try {
      const result = await tmdb.browseMovies({ genre, q: search, sort, page });

      const tmdbIds = result.movies.map((m) => m.tmdbId);
      const filmStats = new Map<
        number,
        { id: number; averageRating: number | null; reviewCount: number }
      >();

      if (reviewStore) {
        for (const [id, summary] of await reviewStore.getSummaries(tmdbIds)) {
          filmStats.set(id, { id, ...summary });
        }
      } else if (tmdbIds.length > 0) {
        const placeholders = tmdbIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `
            SELECT
              f.id,
              f.tmdb_id,
              AVG(r.rating) AS average_rating,
              COUNT(r.id) AS review_count
            FROM films f
            LEFT JOIN reviews r ON r.film_id = f.id
            WHERE f.tmdb_id IN (${placeholders})
            GROUP BY f.id
          `,
          )
          .all(...tmdbIds) as Array<{
          id: number;
          tmdb_id: number;
          average_rating: number | null;
          review_count: number;
        }>;

        for (const row of rows) {
          filmStats.set(row.tmdb_id, {
            id: row.id,
            averageRating:
              row.average_rating !== null ? Number(Number(row.average_rating).toFixed(1)) : null,
            reviewCount: Number(row.review_count),
          });
        }
      }

      const films: FilmSummary[] = result.movies.map((movie) => {
        const stats = filmStats.get(movie.tmdbId);
        return {
          id: stats?.id ?? movie.tmdbId,
          tmdbId: movie.tmdbId,
          slug: movie.slug,
          title: movie.title,
          releaseYear: movie.releaseYear,
          genre: movie.genre,
          genres: movie.genres,
          director: movie.director,
          runtimeMinutes: movie.runtimeMinutes,
          country: movie.country,
          plotBrief: movie.plotBrief,
          posterUrl: movie.posterUrl,
          backdropUrl: movie.backdropUrl,
          tagline: movie.tagline,
          tmdbRating: movie.tmdbRating,
          tmdbVoteCount: movie.tmdbVoteCount,
          averageRating: stats?.averageRating ?? null,
          reviewCount: stats?.reviewCount ?? 0,
          inWatchlist: savedKeys.has(String(movie.tmdbId)),
        };
      });

      res.json({
        films,
        genres: result.genres.map((g) => g.name),
        page: result.page,
        totalPages: result.totalPages,
        maxPage: result.maxPage ?? result.totalPages,
      });
    } catch (err) {
      handleApiError(res, err, 'Unable to load movies from TMDB.');
    }
  });

  // Films: Single film detail + Cinema Gate reviews
  app.get('/api/films/:slug', async (req, res) => {
    const authReq = req as unknown as AuthenticatedRequest;
    const userId = authReq.user?.id ?? -1;
    const slug = req.params.slug;
    const savedKeys = await loadWatchlistKeys(authReq.firebaseUid);

    try {
      const resolved = await ensureFilmRecord(slug);
      if (!resolved) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const filmRow = db
        .prepare(
          `
          SELECT
            f.id, f.tmdb_id, f.slug, f.title, f.release_year, f.genre, f.genres_json,
            f.director, f.runtime_minutes, f.country, f.plot_brief, f.poster_url,
            f.backdrop_url, f.tagline, f.tmdb_rating, f.tmdb_vote_count,
            AVG(r.rating) AS average_rating,
            COUNT(r.id) AS review_count,
            0 AS in_watchlist
          FROM films f
          LEFT JOIN reviews r ON r.film_id = f.id
          WHERE f.id = ?
          GROUP BY f.id
        `,
        )
        .get(resolved.dbFilmId) as StoredFilmRow | undefined;

      if (!filmRow) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }
      filmRow.in_watchlist = savedKeys.has(String(filmRow.tmdb_id ?? filmRow.id)) ? 1 : 0;

      if (reviewStore && filmRow.tmdb_id !== null) {
        const reviews = await reviewStore.listForFilm(filmRow.tmdb_id, authReq.firebaseUid);
        const summary = summarizeRatings(reviews.reduce((sum, review) => sum + review.rating, 0), reviews.length);
        const film: FilmDetail = {
          ...mapStoredFilmRow(filmRow),
          ...summary,
          id: filmRow.tmdb_id,
          cast: resolved.tmdbMovie?.cast ?? [],
          trailerKey: resolved.tmdbMovie?.trailerKey ?? null,
          reviews,
          userReview: reviews.find((review) => review.isOwner) ?? null,
        };
        res.json({ film });
        return;
      }

      const reviewRows = db
        .prepare(
          `
          SELECT
            r.id, r.film_id, r.rating, r.comment, r.created_at, r.updated_at,
            u.id AS author_id, u.name AS author_name
          FROM reviews r
          JOIN users u ON u.id = r.user_id
          WHERE r.film_id = ?
          ORDER BY r.updated_at DESC, r.id DESC
        `,
        )
        .all(filmRow.id) as Array<{
        id: number;
        film_id: number;
        rating: number;
        comment: string;
        created_at: string;
        updated_at: string;
        author_id: number;
        author_name: string;
      }>;

      const reviews: ReviewItem[] = reviewRows.map((row) => ({
        id: row.id,
        filmId: row.film_id,
        rating: row.rating,
        comment: row.comment,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        author: {
          id: row.author_id,
          name: row.author_name,
        },
        isOwner: row.author_id === userId,
      }));

      const detail: FilmDetail = {
        ...mapStoredFilmRow(filmRow),
        cast: resolved.tmdbMovie?.cast ?? [],
        trailerKey: resolved.tmdbMovie?.trailerKey ?? null,
        reviews,
        userReview: reviews.find((r) => r.isOwner) ?? null,
      };

      res.json({ film: detail });
    } catch (err) {
      handleApiError(res, err, 'Unable to load movie details from TMDB.');
    }
  });

  // Reviews: Create or update user rating & review for a film
  app.put('/api/films/:slug/review', requireAuth, async (req, res) => {
    const authReq = req as unknown as AuthenticatedRequest;
    const userId = authReq.user!.id;
    const slug = req.params.slug;

    try {
      const resolved = await ensureFilmRecord(slug);
      if (!resolved) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const rating = Number(req.body?.rating);
      const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';

      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        res.status(400).json({ error: 'Rating must be an integer between 1 and 5.' });
        return;
      }
      if (comment.length < 3 || comment.length > 2000) {
        res.status(400).json({ error: 'Review must be between 3 and 2000 characters.' });
        return;
      }

      if (reviewStore) {
        const movie = resolved.tmdbMovie;
        if (!movie) {
          res.status(503).json({ error: 'Movie details are unavailable. Try saving your review again.' });
          return;
        }
        res.json(await reviewStore.save(authReq.firebaseUid!, {
          tmdbId: movie.tmdbId, title: movie.title, authorName: authReq.user!.name, rating, comment,
        }));
        return;
      }

      db.prepare(
        `
        INSERT INTO reviews (film_id, user_id, rating, comment, created_at, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(film_id, user_id) DO UPDATE SET
          rating = excluded.rating,
          comment = excluded.comment,
          updated_at = datetime('now')
      `,
      ).run(resolved.dbFilmId, userId, rating, comment);

      const summary = db
        .prepare('SELECT AVG(rating) AS average_rating, COUNT(id) AS review_count FROM reviews WHERE film_id = ?')
        .get(resolved.dbFilmId) as { average_rating: number | null; review_count: number };

      const saved = db
        .prepare(
          `
          SELECT r.id, r.film_id, r.rating, r.comment, r.created_at, r.updated_at,
                 u.id AS author_id, u.name AS author_name
          FROM reviews r
          JOIN users u ON u.id = r.user_id
          WHERE r.film_id = ? AND r.user_id = ?
        `,
        )
        .get(resolved.dbFilmId, userId) as {
        id: number;
        film_id: number;
        rating: number;
        comment: string;
        created_at: string;
        updated_at: string;
        author_id: number;
        author_name: string;
      };

      res.json({
        averageRating: summary.average_rating !== null ? Number(Number(summary.average_rating).toFixed(1)) : null,
        reviewCount: Number(summary.review_count),
        review: {
          id: saved.id,
          filmId: saved.film_id,
          rating: saved.rating,
          comment: saved.comment,
          createdAt: saved.created_at,
          updatedAt: saved.updated_at,
          author: { id: saved.author_id, name: saved.author_name },
          isOwner: true,
        },
      });
    } catch (err) {
      handleApiError(res, err, 'Unable to save review.');
    }
  });

  // Reviews: Delete authenticated user's review
  app.delete('/api/films/:slug/review', requireAuth, async (req, res) => {
    const authReq = req as unknown as AuthenticatedRequest;
    const userId = authReq.user!.id;
    const slug = req.params.slug;
    const numericId = Number(slug);

    if (reviewStore) {
      if (!/^[1-9]\d*$/.test(slug) || !Number.isSafeInteger(numericId)) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }
      try {
        const summary = await reviewStore.remove(authReq.firebaseUid!, numericId);
        if (!summary) {
          res.status(404).json({ error: 'No review found to delete.' });
          return;
        }
        res.json({ ok: true, ...summary });
      } catch (err) {
        handleApiError(res, err, 'Unable to delete review.');
      }
      return;
    }

    const film = db
      .prepare('SELECT id FROM films WHERE slug = ? OR tmdb_id = ?')
      .get(slug, Number.isInteger(numericId) ? numericId : -1) as { id: number } | undefined;

    if (!film) {
      res.status(404).json({ error: 'Movie not found.' });
      return;
    }

    const result = db.prepare('DELETE FROM reviews WHERE film_id = ? AND user_id = ?').run(film.id, userId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'No review found to delete.' });
      return;
    }

    const summary = db
      .prepare('SELECT AVG(rating) AS average_rating, COUNT(id) AS review_count FROM reviews WHERE film_id = ?')
      .get(film.id) as { average_rating: number | null; review_count: number };

    res.json({
      ok: true,
      averageRating: summary.average_rating !== null ? Number(Number(summary.average_rating).toFixed(1)) : null,
      reviewCount: Number(summary.review_count),
    });
  });

  // Watchlist: Get user's personal watchlist (stored in Firestore, joined with locally cached film data)
  app.get('/api/watchlist', requireAuth, async (req, res) => {
    const uid = (req as AuthenticatedRequest).firebaseUid!;

    try {
      const saved = await watchlist.list(uid);
      const keys = saved.map((e) => e.filmKey);

      const loadRows = () =>
        keys.length === 0
          ? []
          : (db
              .prepare(
                `
        SELECT
          f.id, f.tmdb_id, f.slug, f.title, f.release_year, f.genre, f.genres_json,
          f.director, f.runtime_minutes, f.country, f.plot_brief, f.poster_url,
          f.backdrop_url, f.tagline, f.tmdb_rating, f.tmdb_vote_count,
          AVG(r.rating) AS average_rating,
          COUNT(r.id) AS review_count,
          1 AS in_watchlist
        FROM films f
        LEFT JOIN reviews r ON r.film_id = f.id
        WHERE COALESCE(f.tmdb_id, f.id) IN (${keys.map(() => '?').join(',')})
        GROUP BY f.id
      `,
              )
              .all(...keys.map(Number)) as unknown as StoredFilmRow[]);

      let rows = loadRows();

      // Entries can outlive the local film cache (e.g. a fresh SQLite file): re-fetch those from TMDB.
      const cached = new Set(rows.map((r) => String(r.tmdb_id ?? r.id)));
      const missing = keys.filter((k) => !cached.has(k));
      if (missing.length > 0) {
        await Promise.allSettled(missing.map((k) => ensureFilmRecord(k)));
        rows = loadRows();
      }

      const byKey = new Map(rows.map((r) => [String(r.tmdb_id ?? r.id), r]));
      const stats = await reviewStore?.getSummaries(rows.flatMap((row) => row.tmdb_id === null ? [] : [row.tmdb_id]));
      const items: WatchlistEntry[] = saved.flatMap((entry) => {
        const row = byKey.get(entry.filmKey);
        return row ? [{ ...mapStoredFilmRow(row), ...stats?.get(row.tmdb_id!), addedAt: entry.addedAt }] : [];
      });

      res.json({ watchlist: items });
    } catch (err) {
      handleApiError(res, err, 'Unable to load watchlist.');
    }
  });

  // Watchlist: Add film
  app.post('/api/watchlist/:slug', requireAuth, async (req, res) => {
    const uid = (req as AuthenticatedRequest).firebaseUid!;
    const slug = req.params.slug;

    try {
      const resolved = await ensureFilmRecord(slug);
      if (!resolved) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const { key } = db
        .prepare('SELECT COALESCE(tmdb_id, id) AS key FROM films WHERE id = ?')
        .get(resolved.dbFilmId) as { key: number };
      await watchlist.add(uid, String(key));
      res.status(201).json({ inWatchlist: true });
    } catch (err) {
      handleApiError(res, err, 'Unable to update watchlist.');
    }
  });

  // Watchlist: Remove film
  app.delete('/api/watchlist/:slug', requireAuth, async (req, res) => {
    const uid = (req as AuthenticatedRequest).firebaseUid!;
    const slug = req.params.slug;
    const numericId = Number(slug);

    if (reviewStore && /^[1-9]\d*$/.test(slug) && Number.isSafeInteger(numericId)) {
      try {
        await watchlist.remove(uid, slug);
        res.json({ inWatchlist: false });
      } catch (err) {
        handleApiError(res, err, 'Unable to update watchlist.');
      }
      return;
    }

    const film = db
      .prepare('SELECT COALESCE(tmdb_id, id) AS key FROM films WHERE slug = ? OR tmdb_id = ?')
      .get(slug, Number.isInteger(numericId) ? numericId : -1) as { key: number } | undefined;

    if (!film) {
      res.status(404).json({ error: 'Movie not found.' });
      return;
    }

    try {
      await watchlist.remove(uid, String(film.key));
      res.json({ inWatchlist: false });
    } catch (err) {
      handleApiError(res, err, 'Unable to update watchlist.');
    }
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({ error: 'The request could not be read.', code: 'BAD_REQUEST' });
      return;
    }
    handleApiError(res, err, 'Something went wrong. Please try again.');
  });

  return app;
}
