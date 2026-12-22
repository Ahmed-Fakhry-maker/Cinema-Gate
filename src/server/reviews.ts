import { createHash } from 'node:crypto';
import { FieldPath, FieldValue, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import type { BlockedMember, MemberProfile, RatingCounts, ReviewItem, ReviewSort } from '../types/cinema.ts';

export const REVIEW_PAGE_SIZE = 20;
/** Ratings run from 1 to 10. Before December 2026 they ran from 1 to 5, and were doubled once. */
export const RATING_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const HEADLINE_MAX_LENGTH = 100;
export const REVIEW_SORTS: readonly ReviewSort[] = ['newest', 'helpful', 'highest', 'lowest'];
const SCALE = 10;

export type RatingSummary = { averageRating: number | null; reviewCount: number };
/**
 * Stored at filmReviews/{tmdbId}. `counts` holds how many people gave each rating and is the source of the
 * others: `sum` and `count` cover every rating, `written` only those with text. `lastReviewedAt` is when
 * text was last saved. Totals from before the 1–10 scale have only `sum`, `count` and maybe `lastReviewedAt`.
 */
type RatingTotals = {
  sum: number; count: number; counts?: Record<string, number>; written?: number; lastReviewedAt?: string; scale?: number;
};
type FilmRating = { tmdbId: number; title: string; rating: number };
export type ReviewInput = FilmRating & { headline: string; comment: string; spoiler: boolean; authorName: string };
/**
 * A rating with text lives at filmReviews/{tmdbId}/reviews/{author}, and one without at .../ratings/{author},
 * so lists of reviews need no extra Firestore index. `uid` never leaves the server; it is missing from
 * reviews last saved before it was added. `scale` is 10 once a rating is on the 1–10 scale.
 */
export type StoredReview = ReviewInput & { createdAt: string; updatedAt: string; uid?: string; helpful?: number; scale?: number };

/** `nextCursor` is null on the last page. */
export type ReviewPage = { reviews: ReviewItem[]; nextCursor: string | null };
/** Totals over every rating, and the newest page of reviews with text. */
export type FilmReviews = RatingSummary & ReviewPage & { ratingCounts: RatingCounts; writtenCount: number };

/** What the home page shows. `filmKey` is the film's TMDB id (its local id for old films without one). */
export interface ReviewHighlights {
  /** The newest review with text of each recently reviewed film, newest first. */
  latest: Array<{
    id: number | string; filmKey: number; title: string; rating: number; headline: string; comment: string;
    spoiler: boolean; updatedAt: string; authorName: string; authorId: number | string;
  }>;
  mostReviewed: Array<RatingSummary & { filmKey: number; title: string }>;
}

/** What search engines are told about: films members rated and members who wrote reviews, most first. */
export type IndexablePages = {
  films: Array<{ slug: string; updatedAt: string | null }>;
  members: Array<{ id: number | string }>;
};

export type VoteResult = { status: 'saved'; helpful: number; voted: boolean } | { status: 'own' } | { status: 'missing' };

/** A member's public page. The caller looks up each film; `title` is what it was called when reviewed. */
export type MemberReviews = {
  member: MemberProfile; reviews: Array<{ review: ReviewItem; title: string }>; nextCursor: string | null;
};

export interface ReviewStore {
  getHighlights(latestLimit: number, filmLimit: number): Promise<ReviewHighlights>;
  getFilmReviews(tmdbId: number): Promise<FilmReviews>;
  listPage(tmdbId: number, sort: ReviewSort, cursor?: ReviewCursor): Promise<ReviewPage>;
  /** The signed-in person's rating of a film, with or without text. */
  getUserReview(tmdbId: number, uid: string): Promise<ReviewItem | null>;
  /** Ids of the reviews of a film this person found helpful. */
  listHelpfulVotes(tmdbId: number, uid: string): Promise<string[]>;
  /** One vote per person and review; repeats change nothing. */
  voteHelpful(uid: string, reviewId: string, helpful: boolean): Promise<VoteResult>;
  listRatedFilms(uid: string): Promise<FilmRating[]>;
  getSummaries(tmdbIds: number[]): Promise<Map<number, RatingSummary>>;
  save(uid: string, input: ReviewInput): Promise<RatingSummary & { review: ReviewItem }>;
  remove(uid: string, tmdbId: number): Promise<RatingSummary | null>;
  /** Deletes a review found by the author id it is shown with, for moderation. */
  removeByAuthor(tmdbId: number, authorId: string): Promise<RatingSummary | null>;
  /** Deletes everything the user wrote, every vote they gave, and their profile. Safe to repeat. Returns the films affected. */
  removeAll(uid: string): Promise<number[]>;
  /** A member's profile and a page of their reviews with text, newest first. Null if there is no such member. */
  getMember(memberId: string, cursor?: ReviewCursor): Promise<MemberReviews | null>;
  /** A member's name and counts, without reviews. Null if there is no such member. */
  getProfile(memberId: string): Promise<MemberProfile | null>;
  listIndexable(limit: number): Promise<IndexablePages>;
  /** A moderator stopped this person from rating, reviewing, voting and reporting. */
  isBlocked(uid: string): Promise<boolean>;
  /**
   * Blocks or unblocks a member, by the id their reviews are shown with. With `removeContent`, blocking also
   * removes every rating and review they made and every vote they gave. Null if there is no such member.
   */
  setBlocked(memberId: string, blocked: boolean, removeContent?: boolean): Promise<{ films: number[] } | null>;
  listBlocked(): Promise<BlockedMember[]>;
}

export function summarizeRatings(sum: number, count: number): RatingSummary {
  return { averageRating: count ? Number((sum / count).toFixed(1)) : null, reviewCount: count };
}

/** Position after a review in a sorted list: the sorted value, then the id to separate equal values. */
export type ReviewCursor = { value: string | number; id: string };

/** The id a member's profile and reviews are shown with, or null if this can't be one. */
export function parseMemberId(raw: string): string | null {
  return /^[a-f0-9]{64}$/.test(raw) ? raw : null;
}

export function encodeCursor({ value, id }: ReviewCursor): string {
  return `${value}|${id}`;
}

export function parseCursor(raw: unknown, sort: ReviewSort = 'newest'): ReviewCursor | null {
  if (typeof raw !== 'string') return null;
  if (sort === 'newest') {
    const match = raw.match(/^(\d{4}-[\d:.TZ -]{6,24})\|([a-f0-9]{1,64})$/);
    return match ? { value: match[1], id: match[2] } : null;
  }
  const match = raw.match(/^(\d{1,9})\|([a-f0-9]{1,64})$/);
  return match ? { value: Number(match[1]), id: match[2] } : null;
}

/** Newest first unless another order is asked for; null for an order that doesn't exist. */
export function parseSort(raw: unknown): ReviewSort | null {
  if (raw === undefined) return 'newest';
  return REVIEW_SORTS.find((sort) => sort === raw) ?? null;
}

export function emptyCounts(): RatingCounts {
  return Object.fromEntries(RATING_VALUES.map((rating) => [rating, 0])) as RatingCounts;
}

export function countRatings(ratings: number[]): RatingCounts {
  const counts = emptyCounts();
  for (const rating of ratings) if (rating in counts) counts[rating as keyof RatingCounts]++;
  return counts;
}

export function isRating(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= SCALE;
}

export function authorKey(uid: string): string {
  return createHash('sha256').update(uid).digest('hex');
}

/** Splits a Firestore review id, "550:<author>". */
export function parseReviewId(id: string): { tmdbId: number; authorId: string } | null {
  const match = id.match(/^([1-9]\d{0,9}):([a-f0-9]{64})$/);
  return match ? { tmdbId: Number(match[1]), authorId: match[2] } : null;
}

export function toReview(id: string, data: StoredReview, isOwner: boolean): ReviewItem {
  return {
    id: `${data.tmdbId}:${id}`,
    filmId: data.tmdbId,
    rating: data.rating,
    headline: data.headline ?? '',
    comment: data.comment ?? '',
    spoiler: Boolean(data.spoiler),
    helpful: data.helpful ?? 0,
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

function readCounts(totals: RatingTotals | undefined): RatingCounts {
  const counts = emptyCounts();
  for (const rating of RATING_VALUES) counts[rating] = Number(totals?.counts?.[rating] ?? 0);
  return counts;
}

function buildTotals(counts: RatingCounts, written: number, lastReviewedAt: string | undefined): RatingTotals {
  let sum = 0;
  let count = 0;
  for (const rating of RATING_VALUES) {
    sum += rating * counts[rating];
    count += counts[rating];
  }
  return {
    sum, count, counts: Object.fromEntries(RATING_VALUES.map((rating) => [rating, counts[rating]])),
    written: Math.max(0, written), scale: SCALE, ...(lastReviewedAt ? { lastReviewedAt } : {}),
  };
}

/**
 * members/{authorKey} is a member's public profile, keyed like their reviews so its address says nothing about
 * the account. `uid` never leaves the server, and is missing for members whose reviews all predate it.
 * members/{authorKey}/reviews/{tmdbId} lists the films they wrote about, so the profile needs no extra index.
 */
type StoredMember = {
  uid?: string;
  /** Missing once the account is deleted. Then only a block is left, so deleting an account can't undo it. */
  name?: string;
  since: string | null; ratingCount: number; reviewCount: number;
  blocked?: boolean; blockedAt?: string;
};
const MEMBERS_VERSION = 1;

function toProfile(id: string, member: StoredMember | undefined): MemberProfile | null {
  if (!member?.name) return null;
  return { id, name: member.name, since: member.since ?? null, ratingCount: member.ratingCount ?? 0, reviewCount: member.reviewCount ?? 0 };
}

/**
 * Builds every member's profile from the ratings already stored, once. From then on each save and removal
 * keeps it up to date in the same transaction. Returns the number of members found.
 */
export async function buildMemberProfiles(db: Firestore): Promise<number> {
  const marker = db.collection('meta').doc('members');
  if ((await marker.get()).get('version') === MEMBERS_VERSION) return 0;
  type Found = StoredMember & { nameAt: string; reviews: Array<{ tmdbId: number; title: string; updatedAt: string }> };
  const found = new Map<string, Found>();
  for (const film of await db.collection('filmReviews').listDocuments()) {
    const [written, ratingsOnly] = await Promise.all([film.collection('reviews').get(), film.collection('ratings').get()]);
    for (const doc of [...written.docs, ...ratingsOnly.docs]) {
      const data = doc.data() as StoredReview;
      const member: Found = found.get(doc.id)
        ?? { name: data.authorName, nameAt: '', since: data.createdAt, ratingCount: 0, reviewCount: 0, reviews: [] };
      member.ratingCount++;
      if (data.uid) member.uid = data.uid;
      if (data.updatedAt > member.nameAt) {
        member.name = data.authorName;
        member.nameAt = data.updatedAt;
      }
      if (!member.since || data.createdAt < member.since) member.since = data.createdAt;
      if (data.comment) {
        member.reviewCount++;
        member.reviews.push({ tmdbId: Number(film.id), title: data.title, updatedAt: data.updatedAt });
      }
      found.set(doc.id, member);
    }
  }
  const writes: Array<() => [DocumentReference, object]> = [];
  for (const [id, member] of found) {
    const ref = db.collection('members').doc(id);
    const profile: StoredMember = {
      name: member.name, since: member.since, ratingCount: member.ratingCount, reviewCount: member.reviewCount,
      ...(member.uid ? { uid: member.uid } : {}),
    };
    writes.push(() => [ref, profile]);
    for (const review of member.reviews) writes.push(() => [ref.collection('reviews').doc(String(review.tmdbId)), review]);
  }
  for (let start = 0; start < writes.length; start += 400) {
    const batch = db.batch();
    // Merging keeps a block set while this ran.
    for (const write of writes.slice(start, start + 400)) batch.set(...write(), { merge: true });
    await batch.commit();
  }
  await marker.set({ version: MEMBERS_VERSION, builtAt: new Date().toISOString(), members: found.size });
  return found.size;
}

const SORT_ORDER: Record<ReviewSort, [field: string, direction: 'asc' | 'desc']> = {
  newest: ['updatedAt', 'desc'],
  helpful: ['helpful', 'desc'],
  highest: ['rating', 'desc'],
  lowest: ['rating', 'asc'],
};

/**
 * Moves every rating from the 1–5 scale to 1–10 by doubling it, once. Each film is converted in one
 * transaction that first saves its old values to ratingBackups/{tmdbId}; a rating already marked
 * `scale: 10` is never doubled again, so running this twice, or on two servers at once, is safe.
 * Returns the number of films converted.
 */
export async function convertRatingsToTenScale(db: Firestore): Promise<number> {
  const marker = db.collection('meta').doc('ratingScale');
  if ((await marker.get()).get('scale') === SCALE) return 0;
  let converted = 0;
  for (const film of await db.collection('filmReviews').listDocuments()) {
    const changed = await db.runTransaction(async (tx) => {
      const backup = db.collection('ratingBackups').doc(film.id);
      const [totalsDoc, backupDoc] = await tx.getAll(film, backup);
      const written = await tx.get(film.collection('reviews'));
      const ratingsOnly = await tx.get(film.collection('ratings'));
      const docs = [...written.docs, ...ratingsOnly.docs];
      const old = docs.filter((doc) => doc.get('scale') !== SCALE);
      if (totalsDoc.get('scale') === SCALE && old.length === 0) return false;

      const savedAt = new Date().toISOString();
      if (!backupDoc.exists) {
        tx.set(backup, {
          totals: totalsDoc.data() ?? null,
          ratings: Object.fromEntries(old.map((doc) => [doc.id, doc.get('rating')])),
          savedAt,
        });
      }
      const counts = emptyCounts();
      let lastReviewedAt: string | undefined;
      for (const doc of docs) {
        const data = doc.data() as StoredReview;
        const rating = data.scale === SCALE ? data.rating : data.rating * 2;
        if (rating in counts) counts[rating as keyof RatingCounts]++;
        if (data.comment && (!lastReviewedAt || data.updatedAt > lastReviewedAt)) lastReviewedAt = data.updatedAt;
        if (data.scale !== SCALE) {
          tx.update(doc.ref, {
            rating, scale: SCALE, headline: data.headline ?? '', spoiler: data.spoiler ?? false, helpful: data.helpful ?? 0,
          });
        }
      }
      const totals = buildTotals(counts, written.size, lastReviewedAt);
      if (totals.count) tx.set(film, totals);
      else if (totalsDoc.exists) tx.delete(film);
      return true;
    });
    if (changed) converted++;
  }
  await marker.set({ scale: SCALE, convertedAt: new Date().toISOString(), films: converted });
  return converted;
}

export function createFirestoreReviewStore(db: Firestore): ReviewStore {
  const filmRef = (id: number) => db.collection('filmReviews').doc(String(id));
  const ratedFilms = (uid: string) => db.collection('users').doc(uid).collection('ratedFilms');
  // helpfulVotes/{film}_{author}_{voter}. Every query on it uses only equality filters, which need no extra index.
  const votes = db.collection('helpfulVotes');
  const members = db.collection('members');

  // Every read and write waits for the one-time moves: to the 1–10 scale, then to member profiles.
  // A failed attempt is tried again next time.
  let conversion: Promise<unknown> | undefined;
  const ready = () => (conversion ??= convertRatingsToTenScale(db).then(() => buildMemberProfiles(db)).catch((err) => {
    conversion = undefined;
    throw err;
  }));

  async function readPage(tmdbId: number, sort: ReviewSort, cursor?: ReviewCursor): Promise<ReviewPage> {
    const [field, direction] = SORT_ORDER[sort];
    let query = filmRef(tmdbId).collection('reviews')
      .orderBy(field, direction)
      .orderBy(FieldPath.documentId(), direction);
    if (cursor) query = query.startAfter(cursor.value, cursor.id);
    // One extra row shows whether another page exists.
    const { docs } = await query.limit(REVIEW_PAGE_SIZE + 1).get();
    const page = docs.slice(0, REVIEW_PAGE_SIZE);
    const last = page.at(-1);
    return {
      reviews: page.map((doc) => toReview(doc.id, doc.data() as StoredReview, false)),
      nextCursor: docs.length > page.length && last
        ? encodeCursor({ value: field === 'updatedAt' ? String(last.get(field)) : Number(last.get(field) ?? 0), id: last.id })
        : null,
    };
  }

  /** Votes for a review whose text is gone. Outside a transaction, as a popular review can have many. */
  async function removeVotesFor(tmdbId: number, authorId: string): Promise<void> {
    const { docs } = await votes.where('tmdbId', '==', tmdbId).where('authorId', '==', authorId).get();
    for (let start = 0; start < docs.length; start += 500) {
      const batch = db.batch();
      for (const doc of docs.slice(start, start + 500)) batch.delete(doc.ref);
      await batch.commit();
    }
  }

  /**
   * `keepCounts` leaves the member's own counts alone. Removing many at once needs it: every transaction would
   * change the same member document, and Firestore gives up on some of them.
   */
  async function removeReview(
    tmdbId: number, authorId: string, { uid, keepCounts = false }: { uid?: string; keepCounts?: boolean } = {},
  ): Promise<RatingSummary | null> {
    await ready();
    const film = filmRef(tmdbId);
    const review = film.collection('reviews').doc(authorId);
    const rating = film.collection('ratings').doc(authorId);
    const memberRef = members.doc(authorId);
    const result = await db.runTransaction(async (tx) => {
      const [writtenDoc, ratingDoc, summary, memberDoc] = await tx.getAll(
        review, rating, film, ...(keepCounts ? [] : [memberRef]),
      );
      const old = (writtenDoc.data() ?? ratingDoc.data()) as StoredReview | undefined;
      const owner = uid ?? old?.uid;
      if (owner) tx.delete(ratedFilms(owner).doc(String(tmdbId)));
      tx.delete(reportRef(db, tmdbId, authorId));
      if (!old) return null;
      const totals = summary.data() as RatingTotals | undefined;
      const counts = readCounts(totals);
      const key = old.rating as keyof RatingCounts;
      if (counts[key]) counts[key]--;
      const next = buildTotals(counts, (totals?.written ?? 0) - (writtenDoc.exists ? 1 : 0), totals?.lastReviewedAt);
      tx.delete(review);
      tx.delete(rating);
      if (next.count) tx.set(film, next);
      else tx.delete(film);
      tx.delete(memberRef.collection('reviews').doc(String(tmdbId)));
      const member = memberDoc?.data() as StoredMember | undefined;
      if (member) {
        const ratingCount = Math.max(0, (member.ratingCount ?? 0) - 1);
        tx.update(memberRef, {
          ratingCount,
          reviewCount: Math.max(0, (member.reviewCount ?? 0) - (writtenDoc.exists ? 1 : 0)),
          ...(ratingCount === 0 ? { since: null } : {}),
        });
      }
      return { summary: summarizeRatings(next.sum, next.count), hadText: writtenDoc.exists };
    });
    if (result?.hadText) await removeVotesFor(tmdbId, authorId);
    return result?.summary ?? null;
  }

  const store: ReviewStore = {
    async getHighlights(latestLimit, filmLimit) {
      await ready();
      const films = db.collection('filmReviews');
      const [recent, popular] = await Promise.all([
        films.orderBy('lastReviewedAt', 'desc').limit(latestLimit).get(),
        films.orderBy('count', 'desc').limit(filmLimit).get(),
      ]);
      // Starting from films needs no extra Firestore index. A film whose newest text was removed has none here.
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
            id: `${data.tmdbId}:${id}`, authorId: id, filmKey: data.tmdbId, title: data.title, rating: data.rating,
            headline: data.headline ?? '', comment: data.comment, spoiler: Boolean(data.spoiler),
            updatedAt: data.updatedAt, authorName: data.authorName,
          })),
        mostReviewed: popular.docs.map((doc) => {
          const { sum, count } = doc.data() as RatingTotals;
          return { filmKey: Number(doc.id), title: titles.get(Number(doc.id)) ?? '', ...summarizeRatings(sum, count) };
        }),
      };
    },
    async getFilmReviews(tmdbId) {
      await ready();
      const [first, summary] = await Promise.all([readPage(tmdbId, 'newest'), filmRef(tmdbId).get()]);
      const totals = summary.data() as RatingTotals | undefined;
      return {
        ...first,
        ...summarizeRatings(totals?.sum ?? 0, totals?.count ?? 0),
        ratingCounts: readCounts(totals),
        writtenCount: totals?.written ?? 0,
      };
    },
    async listPage(tmdbId, sort, cursor) {
      await ready();
      return readPage(tmdbId, sort, cursor);
    },
    async getUserReview(tmdbId, uid) {
      await ready();
      const id = authorKey(uid);
      const film = filmRef(tmdbId);
      const docs = await db.getAll(film.collection('reviews').doc(id), film.collection('ratings').doc(id));
      const own = docs.find((doc) => doc.exists);
      return own ? toReview(own.id, own.data() as StoredReview, true) : null;
    },
    async listHelpfulVotes(tmdbId, uid) {
      await ready();
      const { docs } = await votes.where('voterUid', '==', uid).where('tmdbId', '==', tmdbId).get();
      return docs.map((doc) => `${tmdbId}:${doc.get('authorId')}`);
    },
    async voteHelpful(uid, reviewId, helpful) {
      await ready();
      const target = parseReviewId(reviewId);
      if (!target) return { status: 'missing' };
      const voter = authorKey(uid);
      if (target.authorId === voter) return { status: 'own' };
      const review = filmRef(target.tmdbId).collection('reviews').doc(target.authorId);
      const vote = votes.doc(`${target.tmdbId}_${target.authorId}_${voter}`);
      return db.runTransaction<VoteResult>(async (tx) => {
        const [reviewDoc, voteDoc] = await tx.getAll(review, vote);
        if (!reviewDoc.exists) return { status: 'missing' };
        let count = Number(reviewDoc.get('helpful') ?? 0);
        if (helpful && !voteDoc.exists) {
          count++;
          tx.set(vote, { ...target, voterUid: uid, createdAt: new Date().toISOString() });
          tx.update(review, { helpful: count });
        } else if (!helpful && voteDoc.exists) {
          count = Math.max(0, count - 1);
          tx.delete(vote);
          tx.update(review, { helpful: count });
        }
        return { status: 'saved', helpful: count, voted: helpful };
      });
    },
    async listRatedFilms(uid) {
      await ready();
      const snap = await ratedFilms(uid).orderBy('updatedAt', 'desc').get();
      return snap.docs.map((doc) => {
        const data = doc.data() as FilmRating & { scale?: number };
        // Kept for recommendations only, so an old one is read on the new scale rather than converted.
        return { tmdbId: data.tmdbId, title: data.title, rating: data.scale === SCALE ? data.rating : data.rating * 2 };
      });
    },
    async getSummaries(tmdbIds) {
      await ready();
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
      await ready();
      const id = authorKey(uid);
      const film = filmRef(input.tmdbId);
      const hasText = input.comment !== '';
      const reviewRef = film.collection('reviews').doc(id);
      const ratingRef = film.collection('ratings').doc(id);
      const signal = ratedFilms(uid).doc(String(input.tmdbId));
      const memberRef = members.doc(id);
      const result = await db.runTransaction(async (tx) => {
        const [writtenDoc, ratingDoc, summary, memberDoc] = await tx.getAll(reviewRef, ratingRef, film, memberRef);
        const old = (writtenDoc.data() ?? ratingDoc.data()) as StoredReview | undefined;
        const totals = summary.data() as RatingTotals | undefined;
        const updatedAt = new Date().toISOString();
        const counts = readCounts(totals);
        const oldKey = old?.rating as keyof RatingCounts | undefined;
        if (oldKey && counts[oldKey]) counts[oldKey]--;
        counts[input.rating as keyof RatingCounts]++;
        const base = { uid, createdAt: old?.createdAt ?? updatedAt, updatedAt, scale: SCALE };
        const data: StoredReview = hasText
          ? { ...input, ...base, helpful: writtenDoc.exists ? Number(writtenDoc.get('helpful') ?? 0) : 0 }
          : { ...input, headline: '', comment: '', spoiler: false, ...base };
        tx.set(hasText ? reviewRef : ratingRef, data);
        tx.delete(hasText ? ratingRef : reviewRef);
        // Reports were about text that is now gone.
        if (writtenDoc.exists && !hasText) tx.delete(reportRef(db, input.tmdbId, id));
        const written = (totals?.written ?? 0) - (writtenDoc.exists ? 1 : 0) + (hasText ? 1 : 0);
        const next = buildTotals(counts, written, hasText ? updatedAt : totals?.lastReviewedAt);
        tx.set(film, next);
        tx.set(signal, { tmdbId: input.tmdbId, title: input.title, rating: input.rating, updatedAt, scale: SCALE });
        const member = memberDoc.data() as StoredMember | undefined;
        tx.set(memberRef, {
          uid, name: input.authorName, since: member?.since ?? data.createdAt,
          ratingCount: (member?.ratingCount ?? 0) + (old ? 0 : 1),
          reviewCount: Math.max(0, (member?.reviewCount ?? 0) + (hasText ? 1 : 0) - (writtenDoc.exists ? 1 : 0)),
        }, { merge: true });
        const listed = memberRef.collection('reviews').doc(String(input.tmdbId));
        if (hasText) tx.set(listed, { tmdbId: input.tmdbId, title: input.title, updatedAt });
        else tx.delete(listed);
        return {
          response: { ...summarizeRatings(next.sum, next.count), review: toReview(id, data, true) },
          lostText: writtenDoc.exists && !hasText,
        };
      });
      if (result.lostText) await removeVotesFor(input.tmdbId, id);
      return result.response;
    },
    remove: (uid, tmdbId) => removeReview(tmdbId, authorKey(uid), { uid }),
    removeByAuthor: (tmdbId, authorId) => removeReview(tmdbId, authorId),
    async removeAll(uid) {
      await ready();
      const films = await removeEverythingBy(authorKey(uid), uid);
      const ref = members.doc(authorKey(uid));
      const { blocked, blockedAt } = ((await ref.get()).data() ?? {}) as Partial<StoredMember>;
      await db.recursiveDelete(ref.collection('reviews'));
      if (blocked) await ref.set({ blocked, blockedAt });
      else await ref.delete();
      return films;
    },
    async getMember(memberId, cursor) {
      await ready();
      const ref = members.doc(memberId);
      let query = ref.collection('reviews').orderBy('updatedAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (cursor) query = query.startAfter(cursor.value, cursor.id);
      const [memberDoc, listed] = await Promise.all([ref.get(), query.limit(REVIEW_PAGE_SIZE + 1).get()]);
      const member = toProfile(memberId, memberDoc.data() as StoredMember | undefined);
      if (!member) return null;
      const page = listed.docs.slice(0, REVIEW_PAGE_SIZE);
      const docs = page.length ? await db.getAll(...page.map((doc) => filmRef(Number(doc.id)).collection('reviews').doc(memberId))) : [];
      const last = page.at(-1);
      return {
        member,
        reviews: docs.filter((doc) => doc.exists).map((doc) => {
          const data = doc.data() as StoredReview;
          return { review: toReview(doc.id, data, false), title: data.title };
        }),
        nextCursor: listed.docs.length > page.length && last
          ? encodeCursor({ value: String(last.get('updatedAt')), id: last.id })
          : null,
      };
    },
    async getProfile(memberId) {
      await ready();
      return toProfile(memberId, (await members.doc(memberId).get()).data() as StoredMember | undefined);
    },
    async listIndexable(limit) {
      await ready();
      // Single-field orders, which Firestore indexes by itself. Removed reviews can leave counts at 0.
      const [films, people] = await Promise.all([
        db.collection('filmReviews').orderBy('count', 'desc').limit(limit).select('count', 'lastReviewedAt').get(),
        members.orderBy('reviewCount', 'desc').limit(limit).select('reviewCount').get(),
      ]);
      return {
        films: films.docs.filter((doc) => Number(doc.get('count')) > 0)
          .map((doc) => ({ slug: doc.id, updatedAt: (doc.get('lastReviewedAt') as string | undefined) ?? null })),
        members: people.docs.filter((doc) => Number(doc.get('reviewCount')) > 0).map((doc) => ({ id: doc.id })),
      };
    },
    async isBlocked(uid) {
      await ready();
      return (await members.doc(authorKey(uid)).get()).get('blocked') === true;
    },
    async setBlocked(memberId, blocked, removeContent = false) {
      await ready();
      const ref = members.doc(memberId);
      const member = (await ref.get()).data() as StoredMember | undefined;
      if (!member) return null;
      if (!blocked && !member.name) {
        await ref.delete(); // a deleted account left nothing but its block
        return { films: [] };
      }
      // Blocked first, so nothing new can appear while the rest is removed.
      await ref.set(
        blocked ? { blocked: true, blockedAt: new Date().toISOString() } : { blocked: false, blockedAt: FieldValue.delete() },
        { merge: true },
      );
      if (!blocked || !removeContent) return { films: [] };
      const films = await removeEverythingBy(memberId, member.uid);
      await ref.update({ ratingCount: 0, reviewCount: 0, since: null });
      return { films };
    },
    async listBlocked() {
      await ready();
      const { docs } = await members.where('blocked', '==', true).limit(200).get();
      return docs
        .map((doc) => ({ id: doc.id, name: String(doc.get('name') ?? ''), blockedAt: String(doc.get('blockedAt') ?? '') }))
        .sort((a, b) => b.blockedAt.localeCompare(a.blockedAt));
    },
  };

  /**
   * Takes back every vote this person gave, then removes every rating they made. Returns the films affected.
   * Their profile's counts are left for the caller. Without `uid`, only reviews with text can be found.
   */
  async function removeEverythingBy(authorId: string, uid?: string): Promise<number[]> {
    // Votes this person gave come off the reviews they were given to.
    const given = uid ? (await votes.where('voterUid', '==', uid).get()).docs : [];
    for (let start = 0; start < given.length; start += 10) {
      await Promise.all(given.slice(start, start + 10).map((vote) => db.runTransaction(async (tx) => {
        const review = filmRef(Number(vote.get('tmdbId'))).collection('reviews').doc(String(vote.get('authorId')));
        const [reviewDoc, voteDoc] = await tx.getAll(review, vote.ref);
        if (!voteDoc.exists) return;
        if (reviewDoc.exists) tx.update(review, { helpful: Math.max(0, Number(reviewDoc.get('helpful') ?? 0) - 1) });
        tx.delete(vote.ref);
      })));
    }
    const [rated, written] = await Promise.all([
      uid ? ratedFilms(uid).listDocuments() : [],
      members.doc(authorId).collection('reviews').listDocuments(),
    ]);
    const tmdbIds = [...new Set([...rated, ...written].map((doc) => Number(doc.id)))];
    // One transaction per film keeps its average right. A few at a time is gentle on Firestore.
    for (let start = 0; start < tmdbIds.length; start += 10) {
      await Promise.all(tmdbIds.slice(start, start + 10).map((tmdbId) => removeReview(tmdbId, authorId, { uid, keepCounts: true })));
    }
    return tmdbIds;
  }
  return store;
}
