import type { DatabaseSync } from 'node:sqlite';
import type { BlockedMember, MemberPage, MemberProfile, ReviewItem, ReviewSort } from '../types/cinema.ts';
import {
  countRatings, encodeCursor, REVIEW_PAGE_SIZE, summarizeRatings,
  type FilmReviews, type IndexablePages, type RatingSummary, type ReviewCursor, type ReviewPage, type VoteResult,
} from './reviews.ts';

interface LocalReviewRow {
  id: number;
  film_id: number;
  rating: number;
  headline: string;
  comment: string;
  spoiler: number;
  helpful: number;
  created_at: string;
  updated_at: string;
  author_id: number;
  author_name: string;
}

export type LocalReviewInput = { rating: number; headline: string; comment: string; spoiler: boolean };

const SELECT_REVIEW = `
  SELECT r.id, r.film_id, r.rating, r.headline, r.comment, r.spoiler, r.created_at, r.updated_at,
         u.id AS author_id, u.name AS author_name,
         (SELECT COUNT(*) FROM review_votes v WHERE v.review_id = r.id) AS helpful
  FROM reviews r
  JOIN users u ON u.id = r.user_id`;

const ORDER: Record<ReviewSort, { key: 'updated_at' | 'helpful' | 'rating'; direction: 'ASC' | 'DESC'; after: '<' | '>' }> = {
  newest: { key: 'updated_at', direction: 'DESC', after: '<' },
  helpful: { key: 'helpful', direction: 'DESC', after: '<' },
  highest: { key: 'rating', direction: 'DESC', after: '<' },
  lowest: { key: 'rating', direction: 'ASC', after: '>' },
};

function mapReview(row: LocalReviewRow, isOwner: boolean): ReviewItem {
  return {
    id: row.id,
    filmId: row.film_id,
    rating: row.rating,
    headline: row.headline,
    comment: row.comment,
    spoiler: Boolean(row.spoiler),
    helpful: Number(row.helpful),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: { id: row.author_id, name: row.author_name },
    isOwner,
  };
}

/** Reviews kept in SQLite, for running without Firestore. A rating without text has an empty comment. */
export function createLocalReviews(db: DatabaseSync) {
  /** A member's name and counts, without reviews. Null if there is no such member. */
  function getProfile(memberId: number): MemberProfile | null {
    const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(memberId) as { id: number; name: string } | undefined;
    if (!user) return null;
    const stats = db.prepare(`
      SELECT COUNT(*) AS ratings, COALESCE(SUM(comment <> ''), 0) AS reviews, MIN(created_at) AS since
      FROM reviews WHERE user_id = ?
    `).get(memberId) as { ratings: number; reviews: number; since: string | null };
    return { id: user.id, name: user.name, since: stats.since, ratingCount: Number(stats.ratings), reviewCount: Number(stats.reviews) };
  }

  function summarize(filmId: number): RatingSummary {
    const row = db.prepare('SELECT COALESCE(SUM(rating), 0) AS sum, COUNT(*) AS count FROM reviews WHERE film_id = ?')
      .get(filmId) as { sum: number; count: number };
    return summarizeRatings(Number(row.sum), Number(row.count));
  }

  function findOwn(filmId: number, userId: number | string): LocalReviewRow | undefined {
    return db.prepare(`${SELECT_REVIEW} WHERE r.film_id = ? AND r.user_id = ?`).get(filmId, userId) as unknown as LocalReviewRow | undefined;
  }

  /** One page of reviews with text. */
  function listPage(filmId: number, sort: ReviewSort, cursor?: ReviewCursor): ReviewPage {
    const { key, direction, after } = ORDER[sort];
    const rows = db.prepare(`
      SELECT * FROM (${SELECT_REVIEW} WHERE r.film_id = ? AND r.comment <> '') AS t
      WHERE ? IS NULL OR (t.${key}, t.id) ${after} (?, ?)
      ORDER BY t.${key} ${direction}, t.id ${direction}
      LIMIT ?
    `).all(
      filmId, cursor?.value ?? null, cursor?.value ?? null, cursor ? Number(cursor.id) : null, REVIEW_PAGE_SIZE + 1,
    ) as unknown as LocalReviewRow[];
    const page = rows.slice(0, REVIEW_PAGE_SIZE);
    const last = page.at(-1);
    return {
      reviews: page.map((row) => mapReview(row, false)),
      nextCursor: rows.length > page.length && last
        ? encodeCursor({ value: key === 'updated_at' ? last.updated_at : Number(last[key]), id: String(last.id) })
        : null,
    };
  }

  return {
    summarize,
    listPage,

    getFilmReviews(filmId: number): FilmReviews {
      const rows = db.prepare("SELECT rating, comment <> '' AS written FROM reviews WHERE film_id = ?")
        .all(filmId) as Array<{ rating: number; written: number }>;
      const ratings = rows.map((row) => row.rating);
      return {
        ...listPage(filmId, 'newest'),
        ...summarizeRatings(ratings.reduce((sum, rating) => sum + rating, 0), ratings.length),
        ratingCounts: countRatings(ratings),
        writtenCount: rows.filter((row) => row.written).length,
      };
    },

    getUserReview(filmId: number, userId: number | string): ReviewItem | null {
      const own = findOwn(filmId, userId);
      return own ? mapReview(own, true) : null;
    },

    listHelpfulVotes(filmId: number, userId: number | string): number[] {
      return (db.prepare(`
        SELECT v.review_id FROM review_votes v JOIN reviews r ON r.id = v.review_id WHERE r.film_id = ? AND v.user_id = ?
      `).all(filmId, userId) as Array<{ review_id: number }>).map((row) => row.review_id);
    },

    save(filmId: number, userId: number | string, input: LocalReviewInput): RatingSummary & { review: ReviewItem } {
      db.prepare(`
        INSERT INTO reviews (film_id, user_id, rating, headline, comment, spoiler, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(film_id, user_id) DO UPDATE SET
          rating = excluded.rating,
          headline = excluded.headline,
          comment = excluded.comment,
          spoiler = excluded.spoiler,
          updated_at = datetime('now')
      `).run(filmId, userId, input.rating, input.headline, input.comment, input.spoiler ? 1 : 0);
      const saved = findOwn(filmId, userId)!;
      if (!input.comment) {
        // Votes and reports were about text that is now gone.
        db.prepare('DELETE FROM review_votes WHERE review_id = ?').run(saved.id);
        db.prepare('DELETE FROM review_reports WHERE review_id = ?').run(saved.id);
        saved.helpful = 0;
      }
      return { ...summarize(filmId), review: mapReview(saved, true) };
    },

    /** Null when there was nothing to remove. */
    remove(filmId: number, userId: number | string): RatingSummary | null {
      const result = db.prepare('DELETE FROM reviews WHERE film_id = ? AND user_id = ?').run(filmId, userId);
      return result.changes === 0 ? null : summarize(filmId);
    },

    voteHelpful(reviewId: string, userId: number | string, helpful: boolean): VoteResult {
      const review = /^[1-9]\d{0,15}$/.test(reviewId)
        ? db.prepare('SELECT id, user_id, comment FROM reviews WHERE id = ?').get(Number(reviewId)) as
          { id: number; user_id: number; comment: string } | undefined
        : undefined;
      if (!review || !review.comment) return { status: 'missing' };
      if (review.user_id === Number(userId)) return { status: 'own' };
      if (helpful) db.prepare('INSERT OR IGNORE INTO review_votes (review_id, user_id) VALUES (?, ?)').run(review.id, userId);
      else db.prepare('DELETE FROM review_votes WHERE review_id = ? AND user_id = ?').run(review.id, userId);
      const { count } = db.prepare('SELECT COUNT(*) AS count FROM review_votes WHERE review_id = ?').get(review.id) as { count: number };
      return { status: 'saved', helpful: Number(count), voted: helpful };
    },

    /** A member's profile and a page of their reviews with text, newest first. Null if there is no such member. */
    getMember(memberId: number, cursor?: ReviewCursor): MemberPage | null {
      const member = getProfile(memberId);
      if (!member) return null;
      const rows = db.prepare(`
        SELECT * FROM (
          SELECT r.id, r.film_id, r.rating, r.headline, r.comment, r.spoiler, r.created_at, r.updated_at,
                 u.id AS author_id, u.name AS author_name,
                 (SELECT COUNT(*) FROM review_votes v WHERE v.review_id = r.id) AS helpful,
                 COALESCE(f.tmdb_id, f.id) AS film_key, f.slug, f.title, f.release_year, f.poster_url
          FROM reviews r
          JOIN users u ON u.id = r.user_id
          JOIN films f ON f.id = r.film_id
          WHERE r.user_id = ? AND r.comment <> ''
        ) AS t
        WHERE ? IS NULL OR (t.updated_at, t.id) < (?, ?)
        ORDER BY t.updated_at DESC, t.id DESC
        LIMIT ?
      `).all(
        memberId, cursor?.value ?? null, cursor?.value ?? null, cursor ? Number(cursor.id) : null, REVIEW_PAGE_SIZE + 1,
      ) as unknown as Array<LocalReviewRow & { film_key: number; slug: string; title: string; release_year: number; poster_url: string }>;
      const page = rows.slice(0, REVIEW_PAGE_SIZE);
      const last = page.at(-1);
      return {
        member,
        reviews: page.map((row) => ({
          ...mapReview(row, false),
          film: { tmdbId: row.film_key, slug: row.slug, title: row.title, releaseYear: row.release_year, posterUrl: row.poster_url },
        })),
        nextCursor: rows.length > page.length && last ? encodeCursor({ value: last.updated_at, id: String(last.id) }) : null,
      };
    },

    getProfile,

    /** Films members rated and members who wrote reviews, most first. */
    listIndexable(limit: number): IndexablePages {
      const films = db.prepare(`
        SELECT f.slug, MAX(CASE WHEN r.comment <> '' THEN r.updated_at END) AS updated_at
        FROM reviews r JOIN films f ON f.id = r.film_id
        GROUP BY f.id ORDER BY COUNT(*) DESC, f.id LIMIT ?
      `).all(limit) as Array<{ slug: string; updated_at: string | null }>;
      const members = db.prepare(`
        SELECT user_id AS id FROM reviews WHERE comment <> ''
        GROUP BY user_id ORDER BY COUNT(*) DESC, user_id LIMIT ?
      `).all(limit) as Array<{ id: number }>;
      return { films: films.map((film) => ({ slug: film.slug, updatedAt: film.updated_at })), members: members.map(({ id }) => ({ id })) };
    },

    isBlocked(userId: number | string): boolean {
      return db.prepare('SELECT 1 FROM blocked_users b JOIN users u ON u.firebase_uid = b.firebase_uid WHERE u.id = ?').get(userId) !== undefined;
    },

    /** Null if there is no such member. With `removeContent`, blocking also removes their ratings, reviews and votes. */
    setBlocked(memberId: number, blocked: boolean, removeContent = false): { films: number[] } | null {
      const user = db.prepare('SELECT firebase_uid AS uid FROM users WHERE id = ?').get(memberId) as { uid: string | null } | undefined;
      if (!user) return null;
      if (!blocked) {
        db.prepare('DELETE FROM blocked_users WHERE firebase_uid = ?').run(user.uid);
        return { films: [] };
      }
      // An account without a Firebase sign-in can't come back, so there is nothing to block.
      if (user.uid) db.prepare('INSERT INTO blocked_users (firebase_uid) VALUES (?) ON CONFLICT DO NOTHING').run(user.uid);
      if (removeContent) {
        // Votes and reports on their reviews go with the reviews.
        db.prepare('DELETE FROM review_votes WHERE user_id = ?').run(memberId);
        db.prepare('DELETE FROM reviews WHERE user_id = ?').run(memberId);
      }
      return { films: [] };
    },

    listBlocked(): BlockedMember[] {
      return (db.prepare(`
        SELECT u.id, u.name, b.blocked_at AS blockedAt
        FROM blocked_users b JOIN users u ON u.firebase_uid = b.firebase_uid
        ORDER BY b.blocked_at DESC, u.id DESC
      `).all() as Array<{ id: number; name: string; blockedAt: string }>).map((row) => ({ ...row }));
    },
  };
}
