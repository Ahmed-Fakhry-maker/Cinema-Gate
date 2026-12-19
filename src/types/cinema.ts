export interface User {
  id: number | string;
  name: string;
  email: string;
  /** May see and act on reported reviews. */
  moderator?: boolean;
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
  rating: number;
  comment: string;
  createdAt: string;
  updatedAt: string;
  author: {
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

/** Number of reviews for each star rating. */
export type RatingCounts = Record<1 | 2 | 3 | 4 | 5, number>;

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
  /** One review per film, newest first. Long ones are shortened. */
  latestReviews: Array<Pick<ReviewItem, 'id' | 'rating' | 'comment' | 'updatedAt'> & { authorName: string; film: HomeFilm }>;
  mostReviewed: Array<HomeFilm & Pick<FilmSummary, 'averageRating' | 'reviewCount'>>;
  topRated: Array<HomeFilm & Pick<FilmSummary, 'tmdbRating' | 'tmdbVoteCount'>>;
  /** Review storage did not respond, so the lists of reviews are empty rather than known. */
  reviewsUnavailable: boolean;
}
