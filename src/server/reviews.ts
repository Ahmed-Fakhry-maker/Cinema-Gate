import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ReviewItem } from '../types/cinema.ts';

type RatingSummary = { averageRating: number | null; reviewCount: number };
type RatingTotals = { sum: number; count: number };
type FilmRating = { tmdbId: number; title: string; rating: number };
type ReviewInput = FilmRating & { comment: string; authorName: string };
type StoredReview = ReviewInput & { createdAt: string; updatedAt: string };

export interface ReviewStore {
  listForFilm(tmdbId: number, uid?: string): Promise<ReviewItem[]>;
  listRatedFilms(uid: string): Promise<FilmRating[]>;
  getSummaries(tmdbIds: number[]): Promise<Map<number, RatingSummary>>;
  save(uid: string, input: ReviewInput): Promise<RatingSummary & { review: ReviewItem }>;
  remove(uid: string, tmdbId: number): Promise<RatingSummary | null>;
}

export function summarizeRatings(sum: number, count: number): RatingSummary {
  return { averageRating: count ? Number((sum / count).toFixed(1)) : null, reviewCount: count };
}

function authorKey(uid: string): string {
  return createHash('sha256').update(uid).digest('hex');
}

function toReview(id: string, data: StoredReview, isOwner: boolean): ReviewItem {
  return {
    id: `${data.tmdbId}:${id}`,
    filmId: data.tmdbId,
    rating: data.rating,
    comment: data.comment,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    author: { id, name: data.authorName },
    isOwner,
  };
}

export function createFirestoreReviewStore(db: Firestore): ReviewStore {
  const filmRef = (id: number) => db.collection('filmReviews').doc(String(id));
  const ratedFilms = (uid: string) => db.collection('users').doc(uid).collection('ratedFilms');

  return {
    async listForFilm(tmdbId, uid) {
      const owner = uid ? authorKey(uid) : undefined;
      const snap = await filmRef(tmdbId).collection('reviews').orderBy('updatedAt', 'desc').get();
      return snap.docs.map((doc) => toReview(doc.id, doc.data() as StoredReview, doc.id === owner));
    },
    async listRatedFilms(uid) {
      const snap = await ratedFilms(uid).orderBy('updatedAt', 'desc').get();
      return snap.docs.map((doc) => doc.data() as FilmRating);
    },
    async getSummaries(tmdbIds) {
      const summaries = new Map<number, RatingSummary>();
      // Keep each batch bounded for larger watchlists.
      for (let start = 0; start < tmdbIds.length; start += 100) {
        const refs = tmdbIds.slice(start, start + 100).map(filmRef);
        for (const doc of await db.getAll(...refs)) {
          const totals = doc.data() as RatingTotals | undefined;
          if (totals) summaries.set(Number(doc.id), summarizeRatings(totals.sum, totals.count));
        }
      }
      return summaries;
    },
    async save(uid, input) {
      const id = authorKey(uid);
      const film = filmRef(input.tmdbId);
      const review = film.collection('reviews').doc(id);
      const signal = ratedFilms(uid).doc(String(input.tmdbId));
      return db.runTransaction(async (tx) => {
        const [previous, summary] = await tx.getAll(review, film);
        const old = previous.data() as StoredReview | undefined;
        const totals = summary.data() as RatingTotals | undefined;
        const updatedAt = new Date().toISOString();
        const data = { ...input, createdAt: old?.createdAt ?? updatedAt, updatedAt };
        const sum = (totals?.sum ?? 0) - (old?.rating ?? 0) + input.rating;
        const count = (totals?.count ?? 0) + (old ? 0 : 1);
        tx.set(review, data);
        tx.set(film, { sum, count });
        tx.set(signal, { tmdbId: input.tmdbId, title: input.title, rating: input.rating, updatedAt });
        return { ...summarizeRatings(sum, count), review: toReview(id, data, true) };
      });
    },
    async remove(uid, tmdbId) {
      const film = filmRef(tmdbId);
      const review = film.collection('reviews').doc(authorKey(uid));
      const signal = ratedFilms(uid).doc(String(tmdbId));
      return db.runTransaction(async (tx) => {
        const [previous, summary] = await tx.getAll(review, film);
        const old = previous.data() as StoredReview | undefined;
        if (!old) return null;
        const totals = summary.data() as RatingTotals;
        const sum = totals.sum - old.rating;
        const count = totals.count - 1;
        tx.delete(review);
        tx.delete(signal);
        if (count) tx.set(film, { sum, count });
        else tx.delete(film);
        return summarizeRatings(sum, count);
      });
    },
  };
}
