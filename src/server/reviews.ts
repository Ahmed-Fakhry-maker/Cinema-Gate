import { createHash } from 'node:crypto';
import { FieldPath, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import type { RatingCounts, ReviewItem } from '../types/cinema.ts';

export const REVIEW_PAGE_SIZE = 20;

export type RatingSummary = { averageRating: number | null; reviewCount: number };
/** `lastReviewedAt` is missing from films last reviewed before it was added. */
type RatingTotals = { sum: number; count: number; lastReviewedAt?: string };
type FilmRating = { tmdbId: number; title: string; rating: number };
type ReviewInput = FilmRating & { comment: string; authorName: string };
/** `uid` is missing from reviews last saved before it was added, and never leaves the server. */
export type StoredReview = ReviewInput & { createdAt: string; updatedAt: string; uid?: string };

/** `nextCursor` is null on the last page. */
export type ReviewPage = { reviews: ReviewItem[]; nextCursor: string | null };
export type FilmReviews = RatingSummary & ReviewPage & {
  ratingCounts: RatingCounts;
  userReview: ReviewItem | null;
};

/** What the home page shows. `filmKey` is the film's TMDB id (its local id for old films without one). */
export interface ReviewHighlights {
  /** The newest review of each recently reviewed film, newest first. */
  latest: Array<{
    id: number | string; filmKey: number; title: string; rating: number; comment: string; updatedAt: string; authorName: string;
  }>;
  mostReviewed: Array<RatingSummary & { filmKey: number; title: string }>;
}

export interface ReviewStore {
  getHighlights(latestLimit: number, filmLimit: number): Promise<ReviewHighlights>;
  /** Totals, the newest page of reviews, and the signed-in user's own review. */
  getFilmReviews(tmdbId: number, uid?: string): Promise<FilmReviews>;
  listPage(tmdbId: number, cursor: ReviewCursor, uid?: string): Promise<ReviewPage>;
  /** The signed-in person's review of a film, wherever it falls in the pages. */
  getUserReview(tmdbId: number, uid: string): Promise<ReviewItem | null>;
  listRatedFilms(uid: string): Promise<FilmRating[]>;
  getSummaries(tmdbIds: number[]): Promise<Map<number, RatingSummary>>;
  save(uid: string, input: ReviewInput): Promise<RatingSummary & { review: ReviewItem }>;
  remove(uid: string, tmdbId: number): Promise<RatingSummary | null>;
  /** Deletes a review found by the author id it is shown with, for moderation. */
  removeByAuthor(tmdbId: number, authorId: string): Promise<RatingSummary | null>;
  /** Deletes everything the user wrote. Safe to repeat if it stops halfway. Returns the films affected. */
  removeAll(uid: string): Promise<number[]>;
}

export function summarizeRatings(sum: number, count: number): RatingSummary {
  return { averageRating: count ? Number((sum / count).toFixed(1)) : null, reviewCount: count };
}

/** Position after a review in newest-first order. The id separates reviews saved at the same moment. */
export type ReviewCursor = { updatedAt: string; id: string };

export function encodeCursor({ updatedAt, id }: ReviewCursor): string {
  return `${updatedAt}|${id}`;
}

export function parseCursor(value: unknown): ReviewCursor | null {
  const match = typeof value === 'string' ? value.match(/^(\d{4}-[\d:.TZ -]{6,24})\|([a-f0-9]{1,64})$/) : null;
  return match ? { updatedAt: match[1], id: match[2] } : null;
}

export function countRatings(ratings: number[]): RatingCounts {
  const counts: RatingCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const rating of ratings) counts[rating as keyof RatingCounts]++;
  return counts;
}

export function authorKey(uid: string): string {
  return createHash('sha256').update(uid).digest('hex');
}

export function toReview(id: string, data: StoredReview, isOwner: boolean): ReviewItem {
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

/** Complaints about one review. Removed together with the review. */
export function reportRef(db: Firestore, tmdbId: number, authorId: string): DocumentReference {
  return db.collection('reports').doc(`${tmdbId}_${authorId}`);
}

export function createFirestoreReviewStore(db: Firestore): ReviewStore {
  const filmRef = (id: number) => db.collection('filmReviews').doc(String(id));
  const ratedFilms = (uid: string) => db.collection('users').doc(uid).collection('ratedFilms');

  async function readPage(tmdbId: number, uid?: string, cursor?: ReviewCursor): Promise<ReviewPage> {
    const owner = uid ? authorKey(uid) : undefined;
    let query = filmRef(tmdbId).collection('reviews')
      .orderBy('updatedAt', 'desc')
      .orderBy(FieldPath.documentId(), 'desc');
    if (cursor) query = query.startAfter(cursor.updatedAt, cursor.id);
    // One extra row shows whether another page exists.
    const { docs } = await query.limit(REVIEW_PAGE_SIZE + 1).get();
    const page = docs.slice(0, REVIEW_PAGE_SIZE);
    const last = page.at(-1);
    return {
      reviews: page.map((doc) => toReview(doc.id, doc.data() as StoredReview, doc.id === owner)),
      nextCursor: docs.length > page.length && last
        ? encodeCursor({ updatedAt: String(last.get('updatedAt')), id: last.id })
        : null,
    };
  }

  async function removeReview(tmdbId: number, authorId: string, uid?: string): Promise<RatingSummary | null> {
    const film = filmRef(tmdbId);
    const review = film.collection('reviews').doc(authorId);
    return db.runTransaction(async (tx) => {
      const [previous, summary] = await tx.getAll(review, film);
      const old = previous.data() as StoredReview | undefined;
      const owner = uid ?? old?.uid;
      if (owner) tx.delete(ratedFilms(owner).doc(String(tmdbId)));
      tx.delete(reportRef(db, tmdbId, authorId));
      if (!old) return null;
      const totals = summary.data() as RatingTotals;
      const sum = totals.sum - old.rating;
      const count = totals.count - 1;
      tx.delete(review);
      if (count) tx.set(film, { ...totals, sum, count });
      else tx.delete(film);
      return summarizeRatings(sum, count);
    });
  }

  const store: ReviewStore = {
    async getHighlights(latestLimit, filmLimit) {
      const films = db.collection('filmReviews');
      const [recent, popular] = await Promise.all([
        films.orderBy('lastReviewedAt', 'desc').limit(latestLimit).get(),
        films.orderBy('count', 'desc').limit(filmLimit).get(),
      ]);
      // Starting from films needs no extra Firestore index. The most reviewed ones are included because
      // films reviewed before `lastReviewedAt` existed are missing from the first list.
      const ids = [...new Set([...recent.docs, ...popular.docs].map((doc) => doc.id))];
      const newest = (await Promise.all(ids.map(async (id) =>
        (await films.doc(id).collection('reviews').orderBy('updatedAt', 'desc').limit(1).get()).docs,
      ))).flat().map((doc) => ({ id: doc.id, data: doc.data() as StoredReview }));
      const titles = new Map(newest.map(({ data }) => [data.tmdbId, data.title]));
      return {
        latest: newest
          .sort((a, b) => b.data.updatedAt.localeCompare(a.data.updatedAt))
          .slice(0, latestLimit)
          .map(({ id, data }) => ({
            id: `${data.tmdbId}:${id}`, filmKey: data.tmdbId, title: data.title, rating: data.rating,
            comment: data.comment, updatedAt: data.updatedAt, authorName: data.authorName,
          })),
        mostReviewed: popular.docs.map((doc) => {
          const { sum, count } = doc.data() as RatingTotals;
          return { filmKey: Number(doc.id), title: titles.get(Number(doc.id)) ?? '', ...summarizeRatings(sum, count) };
        }),
      };
    },
    async getFilmReviews(tmdbId, uid) {
      const first = await readPage(tmdbId, uid);
      const mine = first.reviews.find((review) => review.isOwner) ?? null;
      if (!first.nextCursor) {
        const ratings = first.reviews.map((review) => review.rating);
        return {
          ...first,
          ...summarizeRatings(ratings.reduce((sum, rating) => sum + rating, 0), ratings.length),
          ratingCounts: countRatings(ratings),
          userReview: mine,
        };
      }

      // Count on the server rather than reading every review of a popular film.
      const reviews = filmRef(tmdbId).collection('reviews');
      const [counts, own] = await Promise.all([
        Promise.all([1, 2, 3, 4, 5].map(async (rating) =>
          (await reviews.where('rating', '==', rating).count().get()).data().count)),
        uid && !mine ? reviews.doc(authorKey(uid)).get() : undefined,
      ]);
      return {
        ...first,
        ...summarizeRatings(counts.reduce((sum, count, index) => sum + count * (index + 1), 0),
          counts.reduce((sum, count) => sum + count, 0)),
        ratingCounts: { 1: counts[0], 2: counts[1], 3: counts[2], 4: counts[3], 5: counts[4] },
        userReview: own?.exists ? toReview(own.id, own.data() as StoredReview, true) : mine,
      };
    },
    listPage: (tmdbId, cursor, uid) => readPage(tmdbId, uid, cursor),
    async getUserReview(tmdbId, uid) {
      const own = await filmRef(tmdbId).collection('reviews').doc(authorKey(uid)).get();
      return own.exists ? toReview(own.id, own.data() as StoredReview, true) : null;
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
        const data = { ...input, uid, createdAt: old?.createdAt ?? updatedAt, updatedAt };
        const sum = (totals?.sum ?? 0) - (old?.rating ?? 0) + input.rating;
        const count = (totals?.count ?? 0) + (old ? 0 : 1);
        tx.set(review, data);
        tx.set(film, { sum, count, lastReviewedAt: updatedAt });
        tx.set(signal, { tmdbId: input.tmdbId, title: input.title, rating: input.rating, updatedAt });
        return { ...summarizeRatings(sum, count), review: toReview(id, data, true) };
      });
    },
    remove: (uid, tmdbId) => removeReview(tmdbId, authorKey(uid), uid),
    removeByAuthor: (tmdbId, authorId) => removeReview(tmdbId, authorId),
    async removeAll(uid) {
      const tmdbIds = (await ratedFilms(uid).listDocuments()).map((doc) => Number(doc.id));
      // One transaction per film keeps its average right. A few at a time is gentle on Firestore.
      for (let start = 0; start < tmdbIds.length; start += 10) {
        await Promise.all(tmdbIds.slice(start, start + 10).map((id) => store.remove(uid, id)));
      }
      return tmdbIds;
    },
  };
  return store;
}
