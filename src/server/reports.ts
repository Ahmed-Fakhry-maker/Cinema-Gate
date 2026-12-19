import type { Firestore } from 'firebase-admin/firestore';
import type { DatabaseSync } from 'node:sqlite';
import type { ReportedReview, ReportReason, ReviewItem } from '../types/cinema.ts';
import { authorKey, parseReviewId, reportRef, toReview, type StoredReview } from './reviews.ts';

export { parseReviewId };

const LIST_LIMIT = 50;

export type ReportResult = 'saved' | 'own' | 'missing';

/** `reviewId` is the id reviews are shown with. */
export interface ReportStore {
  /** One report counts per person and version of a review; repeats change nothing. */
  report(uid: string, reviewId: string, reason: ReportReason): Promise<ReportResult>;
  /** Reviews waiting for a decision, most recently reported first. */
  list(): Promise<ReportedReview[]>;
  /** The review stays, and its reports are settled. */
  keep(reviewId: string): Promise<void>;
  /** Forgets every report this person made. */
  removeAll(uid: string): Promise<void>;
}

type StoredReport = { tmdbId: number; authorId: string; reasons: ReportedReview['reasons']; lastReportedAt: string };

/**
 * Counts live at reports/{film}_{author}. Who reported is kept apart, at users/{uid}/reports, so a
 * person's own reports can be found and deleted with their account.
 */
export function createFirestoreReportStore(db: Firestore): ReportStore {
  const reviewRef = (tmdbId: number, authorId: string) =>
    db.collection('filmReviews').doc(String(tmdbId)).collection('reviews').doc(authorId);
  const madeBy = (uid: string) => db.collection('users').doc(uid).collection('reports');

  return {
    async report(uid, reviewId, reason) {
      const target = parseReviewId(reviewId);
      if (!target) return 'missing';
      if (target.authorId === authorKey(uid)) return 'own';
      const review = reviewRef(target.tmdbId, target.authorId);
      const report = reportRef(db, target.tmdbId, target.authorId);
      const mine = madeBy(uid).doc(report.id);
      return db.runTransaction<ReportResult>(async (tx) => {
        const [reviewDoc, reportDoc, mineDoc] = await tx.getAll(review, report, mine);
        if (!reviewDoc.exists) return 'missing';
        const reviewUpdatedAt = String(reviewDoc.get('updatedAt'));
        if (mineDoc.get('reviewUpdatedAt') === reviewUpdatedAt) return 'saved';
        const reasons = (reportDoc.data() as StoredReport | undefined)?.reasons ?? {};
        const updated: StoredReport = {
          ...target,
          reasons: { ...reasons, [reason]: (reasons[reason] ?? 0) + 1 },
          lastReportedAt: new Date().toISOString(),
        };
        tx.set(mine, { reason, reviewUpdatedAt });
        tx.set(report, updated);
        return 'saved';
      });
    },
    async list() {
      const { docs } = await db.collection('reports').orderBy('lastReportedAt', 'desc').limit(LIST_LIMIT).get();
      if (docs.length === 0) return [];
      const reports = docs.map((doc) => doc.data() as StoredReport);
      const reviews = await db.getAll(...reports.map((report) => reviewRef(report.tmdbId, report.authorId)));
      return reports.flatMap((report, index) => {
        const review = reviews[index].data() as StoredReview | undefined;
        return review ? [{
          review: toReview(report.authorId, review, false),
          filmTitle: review.title,
          filmSlug: String(report.tmdbId),
          reasons: report.reasons,
          lastReportedAt: report.lastReportedAt,
        }] : [];
      });
    },
    async keep(reviewId) {
      const target = parseReviewId(reviewId);
      if (target) await reportRef(db, target.tmdbId, target.authorId).delete();
    },
    async removeAll(uid) {
      const docs = await madeBy(uid).listDocuments();
      for (let start = 0; start < docs.length; start += 500) {
        const batch = db.batch();
        for (const doc of docs.slice(start, start + 500)) batch.delete(doc);
        await batch.commit();
      }
    },
  };
}

/** Reports for reviews kept in SQLite. Deleting a review or an account deletes its reports too. */
export function createSqliteReportStore(db: DatabaseSync): ReportStore {
  return {
    async report(uid, reviewId, reason) {
      const review = db.prepare(
        'SELECT r.id, u.firebase_uid AS uid FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.id = ?',
      ).get(Number(reviewId)) as { id: number; uid: string | null } | undefined;
      if (!review) return 'missing';
      if (review.uid === uid) return 'own';
      db.prepare(`
        INSERT INTO review_reports (review_id, user_id, reason)
        SELECT ?, id, ? FROM users WHERE firebase_uid = ?
        ON CONFLICT(review_id, user_id) DO UPDATE SET reason = excluded.reason, settled = 0, created_at = excluded.created_at
        WHERE review_reports.created_at < (SELECT updated_at FROM reviews WHERE id = review_reports.review_id)
      `).run(review.id, reason, uid);
      return 'saved';
    },
    async list() {
      const rows = db.prepare(`
        SELECT r.id, r.film_id, r.rating, r.headline, r.comment, r.spoiler, r.created_at, r.updated_at,
               u.id AS author_id, u.name AS author_name,
               (SELECT COUNT(*) FROM review_votes v WHERE v.review_id = r.id) AS helpful,
               f.title, f.slug, p.reason, COUNT(*) AS count, MAX(p.created_at) AS last_reported_at
        FROM review_reports p
        JOIN reviews r ON r.id = p.review_id
        JOIN users u ON u.id = r.user_id
        JOIN films f ON f.id = r.film_id
        WHERE p.settled = 0
        GROUP BY r.id, p.reason
        ORDER BY last_reported_at DESC
      `).all() as unknown as Array<{
        id: number; film_id: number; rating: number; headline: string; comment: string; spoiler: number; helpful: number;
        created_at: string; updated_at: string;
        author_id: number; author_name: string; title: string; slug: string;
        reason: ReportReason; count: number; last_reported_at: string;
      }>;
      const reported = new Map<number, ReportedReview>();
      for (const row of rows) {
        let item = reported.get(row.id);
        if (!item) {
          const review: ReviewItem = {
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
            isOwner: false,
          };
          item = { review, filmTitle: row.title, filmSlug: row.slug, reasons: {}, lastReportedAt: row.last_reported_at };
          reported.set(row.id, item);
        }
        item.reasons[row.reason] = Number(row.count);
      }
      return [...reported.values()].slice(0, LIST_LIMIT);
    },
    async keep(reviewId) {
      db.prepare('UPDATE review_reports SET settled = 1 WHERE review_id = ?').run(Number(reviewId));
    },
    async removeAll(uid) {
      db.prepare('DELETE FROM review_reports WHERE user_id = (SELECT id FROM users WHERE firebase_uid = ?)').run(uid);
    },
  };
}
