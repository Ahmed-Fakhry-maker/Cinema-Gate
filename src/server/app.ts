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
import { createFilmFinder, createHome } from './home.ts';
import { createLocalReviews } from './local-reviews.ts';
import { registerPages, type PageOptions } from './pages.ts';
import { limitPerMinute } from './rate-limit.ts';
import { createSqliteReportStore, parseReviewId, type ReportStore } from './reports.ts';
import { createOptionalReader, withTimeout } from './resilience.ts';
import {
  authorKey, emptyCounts, HEADLINE_MAX_LENGTH, isRating, parseCursor, parseMemberId, parseSort,
  type IndexablePages, type RatingSummary, type ReviewStore, type VoteResult,
} from './reviews.ts';
import { filmPath, memberPath } from '../lib/routes.ts';
import { createAutoWatchlistStore, type WatchlistStore } from './watchlist.ts';
import { createTmdbClient, TmdbApiError, type TmdbClient, type TmdbMovieRecord } from './tmdb.ts';
import {
  REPORT_REASONS,
  type FilmDetail, type FilmRecommendation, type FilmSummary, type MemberPage, type MemberProfile, type ReportReason, type ReviewItem,
  type User, type WatchlistEntry,
} from '../types/cinema.ts';

const SUMMARY_TTL_MS = 5 * 60 * 1000;
const SUMMARY_CACHE_LIMIT = 5000;
/** How long to wait for storage when the request cannot succeed without it. */
const STORAGE_TIMEOUT_MS = 10_000;
/** Deleting everything a person saved can take many steps. */
const ACCOUNT_DELETION_TIMEOUT_MS = 45_000;
/** Deleting an account needs a fresh sign-in, so a computer left signed in is not enough. */
const RECENT_SIGN_IN_SECONDS = 5 * 60;
/** The most films one watchlist can hold. */
export const WATCHLIST_LIMIT = 500;
/** How many films to fetch from TMDB at once for a watchlist, well inside TMDB's rate limit. */
const TMDB_PARALLEL_FETCHES = 10;
/** A film page asks TMDB once for the page itself and once for its details, so keep them for a while. */
const FILM_DETAIL_TTL_MS = 10 * 60 * 1000;
const FILM_DETAIL_CACHE_LIMIT = 500;
/** The most films and members the sitemap lists; search engines accept 50,000 addresses in one. */
const SITEMAP_LIMIT = 20_000;

/**
 * Lets Vercel's network keep a copy of a response that is the same for everyone, so repeat visits cost
 * nothing in Firestore or TMDB. Browsers still check back each time; the copy is kept for `seconds`.
 */
function shareResponse(res: express.Response, seconds: number): void {
  res.set('Cache-Control', `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=${seconds * 2}`);
}

/** Runs `work` on every item, at most `limit` at a time, keeping the order. */
async function mapWithLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await work(items[index]) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }));
  return results;
}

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
}

/** A full ISO timestamp that is not in the future, or undefined. */
function parsePastDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return undefined;
  return Date.parse(value) <= Date.now() ? value : undefined;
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
  };
}

/** Stands in for a saved film whose details could not be fetched. */
function unavailableFilm(filmKey: string, addedAt: string): WatchlistEntry {
  const id = Number(filmKey);
  return {
    id, tmdbId: id, slug: filmKey, title: 'Film details unavailable', releaseYear: 0, genre: '', genres: [],
    director: '', runtimeMinutes: 0, country: '', plotBrief: '', posterUrl: '', backdropUrl: null, tagline: null,
    tmdbRating: null, tmdbVoteCount: 0, averageRating: null, reviewCount: 0, addedAt, detailsMissing: true,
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
    /** Must look for reviews in the same place as `reviewStore`. */
    reportStore?: ReportStore;
    /** People who may act on reported reviews, by email address. Defaults to MODERATOR_EMAILS. */
    moderatorEmails?: string[];
    /** How long optional storage reads may take, and how long they pause after failing. */
    optionalReads?: { timeoutMs?: number; pauseMs?: number };
    /** Requests of any kind one visitor may make a minute. Defaults to 300. */
    requestsPerMinute?: number;
    /** Changes one visitor may make a minute. Defaults to 30. */
    writesPerMinute?: number;
    /** Serve the site's pages, robots.txt and sitemap too. Without it, only the API. */
    pages?: PageOptions;
  },
): express.Express {
  const tmdb = options?.tmdbClient ?? createTmdbClient();
  const watchlist = options?.watchlistStore ?? createAutoWatchlistStore(db);
  const reviewStore = options?.reviewStore;
  const reports = options?.reportStore ?? createSqliteReportStore(db);
  const moderatorEmails = new Set((options?.moderatorEmails ?? process.env.MODERATOR_EMAILS?.split(',') ?? [])
    .map((email) => email.trim().toLowerCase()).filter(Boolean));
  // Only people with a confirmed address have a user, so nobody can sign up with a moderator's.
  const isModerator = (req: AuthenticatedRequest) =>
    Boolean(req.user && req.email && moderatorEmails.has(req.email));
  const readOptional = createOptionalReader(options?.optionalReads);
  const home = createHome(db, tmdb, reviewStore, readOptional, options?.optionalReads?.pauseMs);
  const localReviews = createLocalReviews(db);
  const findFilm = createFilmFinder(db, tmdb);
  const app = express();
  // Pages come first: they carry the site's own security headers, not the API's.
  if (options?.pages) {
    registerPages(app, options.pages, {
      film: describeFilm,
      member: describeMember,
      genres: async () => (await tmdb.getGenres()).map((genre) => genre.name),
      listed: listIndexable,
    });
  }
  // Nothing from the API is kept by browsers or shared caches unless a route says it is the same for everyone.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  // CSP is production-only: the Vite dev server relies on inline scripts and HMR websockets.
  app.use(
    helmet({
      // The stricter default cuts the page off from the Google sign-in window.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", 'https://apis.google.com'],
                styleSrc: ["'self'", "'unsafe-inline'"],
                fontSrc: ["'self'"],
                imgSrc: ["'self'", 'data:', 'https://image.tmdb.org'],
                frameSrc: ['https://www.youtube-nocookie.com', 'https://cinema-gate-a0d5f.firebaseapp.com'],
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
  app.use('/api', limitPerMinute(options?.requestsPerMinute ?? 300));
  const limitWrites = limitPerMinute(options?.writesPerMinute ?? 30);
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
    const message = req.query.message;
    if (typeof message !== 'string' || !message.trim() || message.length > 500) {
      res.status(400).json({ error: 'Enter a film request between 1 and 500 characters.', code: 'INVALID_CHAT_MESSAGE' });
      return;
    }
    try {
      const answer = await answerFilmChat(message.trim());
      shareResponse(res, 300);
      res.json(answer);
    } catch (err) {
      handleApiError(res, err, 'Film suggestions are temporarily unavailable. Please try again.');
    }
  });

  const filmDetails = new Map<number, { expiresAt: number; movie: Promise<TmdbMovieRecord> }>();

  /** TMDB's details for a film, kept for a few minutes. Failures aren't kept. */
  function getMovieDetail(tmdbId: number): Promise<TmdbMovieRecord> {
    const cached = filmDetails.get(tmdbId);
    if (cached && cached.expiresAt > Date.now()) return cached.movie;
    if (filmDetails.size >= FILM_DETAIL_CACHE_LIMIT) filmDetails.clear();
    const movie = tmdb.getMovieDetail(tmdbId);
    filmDetails.set(tmdbId, { expiresAt: Date.now() + FILM_DETAIL_TTL_MS, movie });
    movie.catch(() => {
      if (filmDetails.get(tmdbId)?.movie === movie) filmDetails.delete(tmdbId);
    });
    return movie;
  }

  async function ensureFilmRecord(slugOrId: string): Promise<{ dbFilmId: number; tmdbMovie?: TmdbMovieRecord } | null> {
    const numericId = Number(slugOrId);
    if (Number.isInteger(numericId) && numericId > 0) {
      try {
        const tmdbMovie = await getMovieDetail(numericId);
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

  /** A film as stored here, with the ratings kept in SQLite (none when reviews live in Firestore). */
  function readFilmRow(dbFilmId: number): StoredFilmRow | undefined {
    return db.prepare(`
      SELECT
        f.id, f.tmdb_id, f.slug, f.title, f.release_year, f.genre, f.genres_json,
        f.director, f.runtime_minutes, f.country, f.plot_brief, f.poster_url,
        f.backdrop_url, f.tagline, f.tmdb_rating, f.tmdb_vote_count,
        AVG(r.rating) AS average_rating,
        COUNT(r.id) AS review_count
      FROM films f
      LEFT JOIN reviews r ON r.film_id = f.id
      WHERE f.id = ?
      GROUP BY f.id
    `).get(dbFilmId) as StoredFilmRow | undefined;
  }

  /** What a film's page tells search engines. Null when there is no such film. */
  async function describeFilm(slug: string): Promise<{ film: FilmSummary; ratingsKnown: boolean } | null> {
    const resolved = await ensureFilmRecord(slug);
    const row = resolved && readFilmRow(resolved.dbFilmId);
    if (!row) return null;
    const film = mapStoredFilmRow(row);
    if (!reviewStore || row.tmdb_id === null) return { film, ratingsKnown: true };
    const tmdbId = row.tmdb_id;
    const summary = (await loadSummaries(reviewStore, [tmdbId])).get(tmdbId);
    // Read just now, or recently enough to trust: an entry is kept even for films nobody rated.
    const ratingsKnown = summaryCache.has(tmdbId);
    return { film: { ...film, averageRating: summary?.averageRating ?? null, reviewCount: summary?.reviewCount ?? 0 }, ratingsKnown };
  }

  async function describeMember(id: string): Promise<MemberProfile | null> {
    if (reviewStore) {
      const memberId = parseMemberId(id);
      return memberId ? reviewStore.getProfile(memberId) : null;
    }
    return /^[1-9]\d{0,9}$/.test(id) ? localReviews.getProfile(Number(id)) : null;
  }

  async function listIndexable(): Promise<Array<{ path: string; updated: string | null }>> {
    const { films, members }: IndexablePages = reviewStore
      ? await reviewStore.listIndexable(SITEMAP_LIMIT)
      : localReviews.listIndexable(SITEMAP_LIMIT);
    return [
      ...films.map((film) => ({ path: filmPath(film.slug), updated: film.updatedAt })),
      ...members.map((member) => ({ path: memberPath(member.id), updated: null })),
    ];
  }

  /** Film keys the signed-in user saved; empty when storage is unreachable. */
  async function loadWatchlistKeys(uid: string | undefined): Promise<Set<string>> {
    if (!uid) return new Set();
    const saved = await readOptional('Watchlist', () => watchlist.list(uid), []);
    return new Set(saved.map((entry) => entry.filmKey));
  }

  const summaryCache = new Map<number, { expiresAt: number; summary?: RatingSummary }>();

  function cacheSummary(tmdbId: number, summary: RatingSummary | undefined): void {
    if (summaryCache.size >= SUMMARY_CACHE_LIMIT && !summaryCache.has(tmdbId)) summaryCache.clear();
    summaryCache.set(tmdbId, { expiresAt: Date.now() + SUMMARY_TTL_MS, summary });
  }

  /**
   * Member ratings from Firestore, which bills a read for every film asked about, rated or not.
   * During an outage this returns the last known ratings, so films still load.
   */
  async function loadSummaries(store: ReviewStore, tmdbIds: number[]): Promise<Map<number, RatingSummary>> {
    const now = Date.now();
    const stale = tmdbIds.filter((id) => (summaryCache.get(id)?.expiresAt ?? 0) <= now);
    if (stale.length > 0) {
      await readOptional('Member ratings', async () => {
        const found = await store.getSummaries(stale);
        for (const id of stale) cacheSummary(id, found.get(id));
      }, undefined);
    }
    return new Map(tmdbIds.flatMap((id) => {
      const summary = summaryCache.get(id)?.summary;
      return summary ? [[id, summary] as const] : [];
    }));
  }

  /** Call after a review changes, so its film's rating and the home page are read again. */
  function forgetRatings(tmdbId?: number): void {
    if (tmdbId !== undefined) summaryCache.delete(tmdbId);
    home.clear();
  }

  // Home: latest reviews and charts, the same for everyone
  app.get('/api/home', async (_req, res) => {
    try {
      const data = await home.get();
      if (!data.reviewsUnavailable) shareResponse(res, 300);
      res.json(data);
    } catch (err) {
      handleApiError(res, err, 'Unable to load the home page.');
    }
  });

  // Auth: Current user (sign-up/login/logout now happen in the browser via Firebase)
  app.get('/api/auth/me', async (req, res) => {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      res.json({ user: null });
      return;
    }
    const user: User = {
      ...authReq.user,
      moderator: isModerator(authReq),
      // Only to show a notice. If this can't be read, signing in still works, and saving checks again.
      blocked: await readOptional('Blocked members', () => isBlocked(authReq), false),
      memberId: ownMemberId(authReq),
    };
    res.json({ user });
  });

  /** The id this person's reviews and profile are shown with. */
  function ownMemberId(req: AuthenticatedRequest): number | string {
    return reviewStore ? authorKey(req.firebaseUid!) : req.user!.id;
  }

  async function isBlocked(req: AuthenticatedRequest): Promise<boolean> {
    return reviewStore ? reviewStore.isBlocked(req.firebaseUid!) : localReviews.isBlocked(req.user!.id);
  }

  /** For everything other people can see. Blocked members can still read, keep a watchlist, and delete what they wrote. */
  const refuseBlocked: express.RequestHandler = async (req, res, next) => {
    try {
      if (!(await withTimeout(isBlocked(req as AuthenticatedRequest), STORAGE_TIMEOUT_MS))) {
        next();
        return;
      }
      res.status(403).json({
        error: 'A moderator has stopped this account from rating, reviewing, voting and reporting.', code: 'ACCOUNT_BLOCKED',
      });
    } catch (err) {
      handleApiError(res, err, 'Unable to check your account.');
    }
  };

  // Members: a public profile and their reviews with text, the same for everyone
  app.get('/api/members/:id', async (req, res) => {
    const cursor = req.query.cursor === undefined ? undefined : parseCursor(req.query.cursor);
    if (cursor === null) {
      res.status(400).json({ error: 'Invalid review page.', code: 'INVALID_CURSOR' });
      return;
    }
    try {
      let page: MemberPage | null = null;
      let complete = true;
      if (reviewStore) {
        const id = parseMemberId(req.params.id);
        const found = id && await withTimeout(reviewStore.getMember(id, cursor), STORAGE_TIMEOUT_MS);
        if (found) {
          const films = await Promise.all(found.reviews.map(({ review, title }) => findFilm(review.filmId, title)));
          complete = films.every(({ failed }) => !failed);
          page = { ...found, reviews: found.reviews.map(({ review }, index) => ({ ...review, film: films[index].film })) };
        }
      } else if (/^[1-9]\d{0,9}$/.test(req.params.id)) {
        page = localReviews.getMember(Number(req.params.id), cursor);
      }
      if (!page) {
        res.status(404).json({ error: 'We couldn’t find this member.', code: 'MEMBER_NOT_FOUND' });
        return;
      }
      if (complete) shareResponse(res, 60);
      res.json(page);
    } catch (err) {
      handleApiError(res, err, 'Unable to load this member.');
    }
  });

  // Account: Delete everything stored about the signed-in user. The browser then deletes the Firebase sign-in.
  app.delete('/api/account', requireAuth, async (req, res) => {
    const { user, firebaseUid, authTime } = req as AuthenticatedRequest;
    if (!authTime || Date.now() / 1000 - authTime > RECENT_SIGN_IN_SECONDS) {
      res.status(403).json({ error: 'Please confirm it’s you, then try again.', code: 'RECENT_SIGN_IN_REQUIRED' });
      return;
    }
    try {
      await withTimeout((async () => {
        await watchlist.removeAll(firebaseUid!);
        await reports.removeAll(firebaseUid!);
        if (reviewStore) {
          for (const tmdbId of await reviewStore.removeAll(firebaseUid!)) forgetRatings(tmdbId);
        } else {
          db.prepare('DELETE FROM users WHERE id = ?').run(user!.id); // reviews go with it
        }
        forgetRatings();
      })(), ACCOUNT_DELETION_TIMEOUT_MS);
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err, 'Unable to delete your account.');
    }
  });

  app.get('/api/recommendations', requireAuth, async (req, res) => {
    const { user, firebaseUid } = req as AuthenticatedRequest;
    res.set('Cache-Control', 'private, no-store');

    try {
      const savedKeys = reviewStore
        ? new Set((await withTimeout(watchlist.list(firebaseUid!), STORAGE_TIMEOUT_MS)).map((entry) => entry.filmKey))
        : await loadWatchlistKeys(firebaseUid);
      const ratedFilms = reviewStore ? await withTimeout(reviewStore.listRatedFilms(firebaseUid!), STORAGE_TIMEOUT_MS) : db.prepare(`
        SELECT f.tmdb_id AS tmdbId, f.title, r.rating
        FROM reviews r
        JOIN films f ON f.id = r.film_id
        WHERE r.user_id = ? AND f.tmdb_id IS NOT NULL
        ORDER BY r.updated_at DESC, r.id DESC
      `).all(user!.id) as Array<{ tmdbId: number; title: string; rating: number }>;

      const ratedIds = new Set(ratedFilms.map((film) => film.tmdbId));
      const excluded = new Set([...ratedIds, ...[...savedKeys].map(Number)]);

      const seeds: Array<{ tmdbId: number; title?: string; source: 'rated' | 'saved' }> = ratedFilms
        .filter((film) => film.rating >= 8)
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
        for (const [id, summary] of await loadSummaries(reviewStore, tmdbIds)) {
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
        };
      });

      shareResponse(res, 300);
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
    const slug = req.params.slug;

    try {
      const resolved = await ensureFilmRecord(slug);
      if (!resolved) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const filmRow = readFilmRow(resolved.dbFilmId);

      if (!filmRow) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const tmdbId = filmRow.tmdb_id;
      const reviews = reviewStore && tmdbId !== null
        ? await readOptional('Reviews', () => reviewStore.getFilmReviews(tmdbId), null)
        : localReviews.getFilmReviews(filmRow.id);

      const film: FilmDetail = {
        ...mapStoredFilmRow(filmRow),
        id: reviewStore && tmdbId !== null ? tmdbId : filmRow.id,
        cast: resolved.tmdbMovie?.cast ?? [],
        trailerKey: resolved.tmdbMovie?.trailerKey ?? null,
        averageRating: reviews?.averageRating ?? null,
        reviewCount: reviews?.reviewCount ?? 0,
        ratingCounts: reviews?.ratingCounts ?? emptyCounts(),
        writtenReviewCount: reviews?.writtenCount ?? 0,
        reviews: reviews?.reviews ?? [],
        reviewsCursor: reviews?.nextCursor ?? null,
        reviewsUnavailable: reviews === null,
      };
      // Reviews change more often than the list of films, so keep this copy for less time.
      if (reviews) shareResponse(res, 60);
      res.json({ film });
    } catch (err) {
      handleApiError(res, err, 'Unable to load movie details from TMDB.');
    }
  });

  // Reviews: a page of a film's reviews, in the order asked for. Without a cursor it is the first page.
  app.get('/api/films/:slug/reviews', async (req, res) => {
    const slug = req.params.slug;
    const sort = parseSort(req.query.sort);
    const cursor = req.query.cursor === undefined ? undefined : parseCursor(req.query.cursor, sort ?? undefined);
    if (!sort || cursor === null) {
      res.status(400).json({ error: 'Invalid review page.', code: 'INVALID_CURSOR' });
      return;
    }
    try {
      if (reviewStore && /^[1-9]\d*$/.test(slug) && Number.isSafeInteger(Number(slug))) {
        const page = await withTimeout(reviewStore.listPage(Number(slug), sort, cursor), STORAGE_TIMEOUT_MS);
        shareResponse(res, 60);
        res.json(page);
        return;
      }
      const film = db.prepare('SELECT id FROM films WHERE slug = ?').get(slug) as { id: number } | undefined;
      if (!film) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }
      shareResponse(res, 60);
      res.json(localReviews.listPage(film.id, sort, cursor));
    } catch (err) {
      handleApiError(res, err, 'Unable to load more reviews.');
    }
  });

  // Reviews: the signed-in person's own rating and helpful votes, kept apart so film pages can be shared copies
  app.get('/api/films/:slug/mine', requireAuth, async (req, res) => {
    const authReq = req as unknown as AuthenticatedRequest;
    const slug = req.params.slug;
    res.set('Cache-Control', 'private, no-store');
    try {
      if (reviewStore) {
        if (!/^[1-9]\d*$/.test(slug) || !Number.isSafeInteger(Number(slug))) {
          res.json({ review: null, helpfulVotes: [] });
          return;
        }
        const uid = authReq.firebaseUid!;
        const [review, helpfulVotes] = await withTimeout(Promise.all([
          reviewStore.getUserReview(Number(slug), uid),
          reviewStore.listHelpfulVotes(Number(slug), uid),
        ]), STORAGE_TIMEOUT_MS);
        res.json({ review, helpfulVotes });
        return;
      }
      const film = db.prepare('SELECT id FROM films WHERE slug = ? OR tmdb_id = ?')
        .get(slug, Number.isSafeInteger(Number(slug)) ? Number(slug) : -1) as { id: number } | undefined;
      res.json(film
        ? { review: localReviews.getUserReview(film.id, authReq.user!.id), helpfulVotes: localReviews.listHelpfulVotes(film.id, authReq.user!.id) }
        : { review: null, helpfulVotes: [] });
    } catch (err) {
      handleApiError(res, err, 'Unable to load your review.');
    }
  });

  // Reviews: Create or update user rating & review for a film
  app.put('/api/films/:slug/review', requireAuth, refuseBlocked, async (req, res) => {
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
      const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
      const comment = text(req.body?.comment);
      const headline = text(req.body?.headline).replace(/\s+/g, ' ');
      const spoiler = req.body?.spoiler === true && comment !== '';

      if (!isRating(rating)) {
        res.status(400).json({ error: 'Rating must be a whole number from 1 to 10.' });
        return;
      }
      // A rating can stand alone; a review needs a few words.
      if (comment && (comment.length < 3 || comment.length > 2000)) {
        res.status(400).json({ error: 'A review must be between 3 and 2000 characters.' });
        return;
      }
      if (headline.length > HEADLINE_MAX_LENGTH) {
        res.status(400).json({ error: `A headline can be at most ${HEADLINE_MAX_LENGTH} characters.` });
        return;
      }
      if (headline && !comment) {
        res.status(400).json({ error: 'Add a few words of review to go with your headline.' });
        return;
      }

      if (reviewStore) {
        const movie = resolved.tmdbMovie;
        if (!movie) {
          res.status(503).json({ error: 'Movie details are unavailable. Try saving your review again.' });
          return;
        }
        const saved = await reviewStore.save(authReq.firebaseUid!, {
          tmdbId: movie.tmdbId, title: movie.title, authorName: authReq.user!.name, rating, headline, comment, spoiler,
        });
        forgetRatings(movie.tmdbId);
        res.json(saved);
        return;
      }

      const saved = localReviews.save(resolved.dbFilmId, userId, { rating, headline, comment, spoiler });
      forgetRatings();
      res.json(saved);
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
        forgetRatings(numericId);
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

    const summary = localReviews.remove(film.id, userId);
    if (!summary) {
      res.status(404).json({ error: 'No review found to delete.' });
      return;
    }
    forgetRatings();
    res.json({ ok: true, ...summary });
  });

  // Reviews: Mark someone else's review helpful, or take the vote back
  const voteHelpful = (helpful: boolean) => async (req: express.Request, res: express.Response) => {
    const authReq = req as unknown as AuthenticatedRequest;
    try {
      const result: VoteResult = reviewStore
        ? await withTimeout(reviewStore.voteHelpful(authReq.firebaseUid!, req.params.id, helpful), STORAGE_TIMEOUT_MS)
        : localReviews.voteHelpful(req.params.id, authReq.user!.id, helpful);
      if (result.status === 'missing') {
        res.status(404).json({ error: 'That review is no longer here.', code: 'REVIEW_NOT_FOUND' });
      } else if (result.status === 'own') {
        res.status(400).json({ error: 'You can’t vote for your own review.', code: 'OWN_REVIEW' });
      } else {
        res.json({ helpful: result.helpful, voted: result.voted });
      }
    } catch (err) {
      handleApiError(res, err, 'Unable to save your vote.');
    }
  };
  app.post('/api/reviews/:id/helpful', requireAuth, refuseBlocked, voteHelpful(true));
  app.delete('/api/reviews/:id/helpful', requireAuth, voteHelpful(false));

  // Reports: Tell the moderators about someone else's review
  app.post('/api/reviews/:id/report', requireAuth, refuseBlocked, async (req, res) => {
    const reason: unknown = req.body?.reason;
    if (typeof reason !== 'string' || !Object.hasOwn(REPORT_REASONS, reason)) {
      res.status(400).json({ error: 'Choose a reason for your report.', code: 'INVALID_REASON' });
      return;
    }
    try {
      const uid = (req as unknown as AuthenticatedRequest).firebaseUid!;
      const result = await withTimeout(reports.report(uid, req.params.id, reason as ReportReason), STORAGE_TIMEOUT_MS);
      if (result === 'missing') {
        res.status(404).json({ error: 'That review is no longer here.', code: 'REVIEW_NOT_FOUND' });
      } else if (result === 'own') {
        res.status(400).json({ error: 'This is your own review. You can edit or delete it instead.', code: 'OWN_REVIEW' });
      } else {
        res.status(201).json({ ok: true });
      }
    } catch (err) {
      handleApiError(res, err, 'Unable to send your report.');
    }
  });

  // Moderation: only for the people listed in MODERATOR_EMAILS
  app.use('/api/moderation', (req, res, next) => {
    if (isModerator(req as AuthenticatedRequest)) next();
    else res.status(403).json({ error: 'Only moderators can do this.', code: 'NOT_MODERATOR' });
  });

  app.get('/api/moderation/reports', async (_req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      res.json({ reports: await withTimeout(reports.list(), STORAGE_TIMEOUT_MS) });
    } catch (err) {
      handleApiError(res, err, 'Unable to load reported reviews.');
    }
  });

  app.post('/api/moderation/reviews/:id/keep', async (req, res) => {
    try {
      await withTimeout(reports.keep(req.params.id), STORAGE_TIMEOUT_MS);
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err, 'Unable to settle this report.');
    }
  });

  app.delete('/api/moderation/reviews/:id', async (req, res) => {
    try {
      if (reviewStore) {
        const target = parseReviewId(req.params.id);
        if (target) {
          await withTimeout(reviewStore.removeByAuthor(target.tmdbId, target.authorId), STORAGE_TIMEOUT_MS);
          forgetRatings(target.tmdbId);
        }
      } else {
        db.prepare('DELETE FROM reviews WHERE id = ?').run(Number(req.params.id));
        forgetRatings();
      }
      res.json({ ok: true }); // already gone counts as done
    } catch (err) {
      handleApiError(res, err, 'Unable to remove this review.');
    }
  });

  app.get('/api/moderation/blocked', async (_req, res) => {
    try {
      const blocked = reviewStore
        ? await withTimeout(reviewStore.listBlocked(), STORAGE_TIMEOUT_MS)
        : localReviews.listBlocked();
      res.json({ blocked });
    } catch (err) {
      handleApiError(res, err, 'Unable to load blocked members.');
    }
  });

  const setBlocked = (blocked: boolean) => async (req: express.Request, res: express.Response) => {
    const removeContent = blocked && req.body?.removeContent === true;
    if (req.params.id === String(ownMemberId(req as unknown as AuthenticatedRequest))) {
      res.status(400).json({ error: 'You can’t block yourself.', code: 'OWN_ACCOUNT' });
      return;
    }
    try {
      const id = reviewStore ? parseMemberId(req.params.id) : req.params.id;
      const result = !id ? null
        : reviewStore ? await withTimeout(reviewStore.setBlocked(id, blocked, removeContent), ACCOUNT_DELETION_TIMEOUT_MS)
        : localReviews.setBlocked(Number(id), blocked, removeContent);
      if (!result) {
        res.status(404).json({ error: 'We couldn’t find this member.', code: 'MEMBER_NOT_FOUND' });
        return;
      }
      for (const tmdbId of result.films) forgetRatings(tmdbId);
      if (removeContent) forgetRatings();
      res.json({ ok: true });
    } catch (err) {
      handleApiError(res, err, blocked ? 'Unable to block this member.' : 'Unable to unblock this member.');
    }
  };
  app.post('/api/moderation/members/:id/block', setBlocked(true));
  app.delete('/api/moderation/members/:id/block', setBlocked(false));

  // Watchlist: which films the signed-in user saved, read once per visit rather than with every page
  app.get('/api/watchlist/keys', requireAuth, async (req, res) => {
    const uid = (req as AuthenticatedRequest).firebaseUid!;
    res.set('Cache-Control', 'private, no-store');
    try {
      const saved = await withTimeout(watchlist.list(uid), STORAGE_TIMEOUT_MS);
      res.json({ keys: saved.map((entry) => entry.filmKey), limit: WATCHLIST_LIMIT });
    } catch (err) {
      handleApiError(res, err, 'Unable to load your watchlist.');
    }
  });

  // Watchlist: Get user's personal watchlist (stored in Firestore, joined with locally cached film data)
  app.get('/api/watchlist', requireAuth, async (req, res) => {
    const uid = (req as AuthenticatedRequest).firebaseUid!;

    try {
      const saved = await withTimeout(watchlist.list(uid), STORAGE_TIMEOUT_MS);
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
          COUNT(r.id) AS review_count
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
        // A few at a time, and once more for any that failed, so a long list doesn't trip TMDB's rate limit.
        const fetchFilm = (key: string) => ensureFilmRecord(key).catch(async (err) => {
          if (err instanceof TmdbApiError && err.code !== 'TMDB_REQUEST_FAILED') throw err;
          await new Promise((resolve) => setTimeout(resolve, 500));
          return ensureFilmRecord(key);
        });
        await mapWithLimit(missing, TMDB_PARALLEL_FETCHES, fetchFilm);
        rows = loadRows();
      }

      const byKey = new Map(rows.map((r) => [String(r.tmdb_id ?? r.id), r]));
      const stats = reviewStore
        ? await loadSummaries(reviewStore, rows.flatMap((row) => row.tmdb_id === null ? [] : [row.tmdb_id]))
        : undefined;
      // A film TMDB couldn't send right now still appears, so it can be seen and removed.
      const items: WatchlistEntry[] = saved.map((entry) => {
        const row = byKey.get(entry.filmKey);
        return row
          ? { ...mapStoredFilmRow(row), ...stats?.get(row.tmdb_id!), addedAt: entry.addedAt }
          : unavailableFilm(entry.filmKey, entry.addedAt);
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
      if (await withTimeout(watchlist.count(uid), STORAGE_TIMEOUT_MS) >= WATCHLIST_LIMIT) {
        const saved = await withTimeout(watchlist.list(uid), STORAGE_TIMEOUT_MS);
        if (!saved.some((entry) => entry.filmKey === slug)) {
          res.status(409).json({
            error: `Your watchlist holds ${WATCHLIST_LIMIT} films, the most it can. Remove one to add another.`,
            code: 'WATCHLIST_FULL',
          });
          return;
        }
      }

      const resolved = await ensureFilmRecord(slug);
      if (!resolved) {
        res.status(404).json({ error: 'Movie not found.' });
        return;
      }

      const { key } = db
        .prepare('SELECT COALESCE(tmdb_id, id) AS key FROM films WHERE id = ?')
        .get(resolved.dbFilmId) as { key: number };
      await watchlist.add(uid, String(key), parsePastDate(req.body?.addedAt));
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

    // A saved film whose details never arrived has no row here, but its TMDB id is still its key.
    const isTmdbId = /^[1-9]\d*$/.test(slug) && Number.isSafeInteger(numericId);
    if (!film && !isTmdbId) {
      res.status(404).json({ error: 'Movie not found.' });
      return;
    }

    try {
      await watchlist.remove(uid, film ? String(film.key) : slug);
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
