export interface User {
  id: number | string;
  name: string;
  email: string;
  /** May see and act on reported reviews. */
  moderator?: boolean;
  /** A moderator stopped them from rating, reviewing, voting and reporting. */
  blocked?: boolean;
  /** Where their public profile is: /members/{memberId}. */
  memberId?: number | string;
}

export interface GenreOption {
  id: number;
  name: string;
}

export interface FilmSummary {
  id: number;
  tmdbId: number;
  slug: string;
  title: string;
  releaseYear: number;
  genre: string;
  genres: string[];
  director: string;
  runtimeMinutes: number;
  country: string;
  plotBrief: string;
  posterUrl: string;
  backdropUrl: string | null;
  tagline: string | null;
  tmdbRating: number | null;
  tmdbVoteCount: number;
  averageRating: number | null;
  reviewCount: number;
}

export interface ReviewItem {
  id: number | string;
  filmId: number;
  /** 1 to 10. */
  rating: number;
  /** Empty when there is none. */
  headline: string;
  /** Empty for a rating without a review. */
  comment: string;
  /** The author says the review gives away the plot, so it starts hidden. */
  spoiler: boolean;
  /** How many members found it helpful. */
  helpful: number;
  createdAt: string;
  updatedAt: string;
  author: {
    /** Public: the address of their profile is /members/{id}. Never their account id or email. */
    id: number | string;
    name: string;
  };
  isOwner: boolean;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
}

export interface FilmDetail extends FilmSummary {
  cast: CastMember[];
  trailerKey: string | null;
  /** Newest reviews first; `reviewsCursor` fetches the next page, or is null when there are no more. */
  reviews: ReviewItem[];
  reviewsCursor: string | null;
  ratingCounts: RatingCounts;
  /** Ratings that come with a written review; `reviewCount` counts every rating. */
  writtenReviewCount: number;
  /** Review storage did not respond, so the review fields above are empty rather than known. */
  reviewsUnavailable: boolean;
}

export const REPORT_REASONS = {
  abuse: 'Abusive or hateful',
  spam: 'Spam or advertising',
  spoiler: 'Spoils the film',
  other: 'Something else',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

/** A review people complained about. Who reported it is never shown. */
export interface ReportedReview {
  review: ReviewItem;
  filmTitle: string;
  filmSlug: string;
  reasons: Partial<Record<ReportReason, number>>;
  lastReportedAt: string;
}

/** Number of members who gave each rating, 1 to 10. */
export type RatingCounts = Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10, number>;

/** Orders for a film's reviews. */
export type ReviewSort = 'newest' | 'helpful' | 'highest' | 'lowest';

export interface FilmRecommendation {
  tmdbId: number;
  title: string;
  releaseYear: number;
  posterUrl: string;
  reason: string;
}

export interface WatchlistEntry extends FilmSummary {
  addedAt: string;
  /** TMDB didn't send this film's details just now; only its id is known. */
  detailsMissing?: boolean;
}

export type ChatFilm = Pick<FilmSummary,
  'tmdbId' | 'slug' | 'title' | 'releaseYear' | 'posterUrl' | 'plotBrief' | 'tmdbRating' | 'tmdbVoteCount'>;

export interface FilmChatResponse {
  reply: string;
  genres: string[];
  groups: Array<{ category: string; films: ChatFilm[] }>;
}

export type HomeFilm = Pick<FilmSummary, 'tmdbId' | 'slug' | 'title' | 'releaseYear' | 'posterUrl'>;

export interface HomeResponse {
  /** One review per film, newest first. Long ones are shortened, and the text of spoilers is left out. */
  latestReviews: Array<Pick<ReviewItem, 'id' | 'rating' | 'headline' | 'comment' | 'spoiler' | 'updatedAt'> & {
    authorName: string; authorId: ReviewItem['author']['id']; film: HomeFilm;
  }>;
  mostReviewed: Array<HomeFilm & Pick<FilmSummary, 'averageRating' | 'reviewCount'>>;
  topRated: Array<HomeFilm & Pick<FilmSummary, 'tmdbRating' | 'tmdbVoteCount'>>;
  /** Review storage did not respond, so the lists of reviews are empty rather than known. */
  reviewsUnavailable: boolean;
}

/** A member's public page. Ratings without text are counted, not listed. */
export interface MemberProfile {
  id: ReviewItem['author']['id'];
  name: string;
  /** When they first rated a film, or null if they have no ratings left. */
  since: string | null;
  ratingCount: number;
  reviewCount: number;
}

export type MemberReview = ReviewItem & { film: HomeFilm };

export interface MemberPage {
  member: MemberProfile;
  /** Their reviews with text, newest first. */
  reviews: MemberReview[];
  nextCursor: string | null;
}

/** For moderators. */
export interface BlockedMember {
  id: ReviewItem['author']['id'];
  name: string;
  blockedAt: string;
}
