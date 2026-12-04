export interface User {
  id: number | string;
  name: string;
  email: string;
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
  inWatchlist: boolean;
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
  reviews: ReviewItem[];
  userReview: ReviewItem | null;
}

export interface FilmRecommendation {
  tmdbId: number;
  title: string;
  releaseYear: number;
  posterUrl: string;
  reason: string;
}

export interface WatchlistEntry extends FilmSummary {
  addedAt: string;
}

export type ChatFilm = Pick<FilmSummary,
  'tmdbId' | 'slug' | 'title' | 'releaseYear' | 'posterUrl' | 'plotBrief' | 'tmdbRating' | 'tmdbVoteCount'>;

export interface FilmChatResponse {
  reply: string;
  genres: string[];
  groups: Array<{ category: string; films: ChatFilm[] }>;
}
