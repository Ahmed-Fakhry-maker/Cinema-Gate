import { firebaseAuth } from './firebase.ts';
import type {
  BlockedMember, FilmChatResponse, FilmDetail, FilmRecommendation, FilmSummary, HomeResponse, MemberPage, ReportedReview, ReportReason,
  ReviewItem, ReviewSort, User, WatchlistEntry,
} from '../types/cinema.ts';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** `shared` requests are the same for everyone, so they go without the sign-in and can come from Vercel's copies. */
async function send(url: string, options?: RequestInit, shared = false): Promise<Response> {
  // The SDK returns a cached token and refreshes it shortly before expiry.
  const idToken = shared ? undefined : await firebaseAuth.currentUser?.getIdToken();
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      ...(options?.headers ?? {}),
    },
  });
}

async function request<T>(url: string, options?: RequestInit, shared = false): Promise<T> {
  const res = await send(url, options, shared).catch((err: unknown) => {
    // Browsers and Firebase describe a lost connection in developer terms.
    if (err instanceof TypeError || (err as { code?: string } | null)?.code === 'auth/network-request-failed') {
      throw new Error('We couldn’t reach Cinema Gate. Check your connection and try again.');
    }
    throw err;
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!res.ok) {
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.code);
  }
  return data;
}

export const api = {
  getHome: () => request<HomeResponse>('/api/home', undefined, true),
  chat: (message: string, signal: AbortSignal) =>
    request<FilmChatResponse>(`/api/chat?${new URLSearchParams({ message })}`, { signal }, true),
  getMe: () => request<{ user: User | null }>('/api/auth/me'),
  /** Deletes the reviews and watchlist. Needs a sign-in from the last few minutes. */
  deleteAccountData: () => request<{ ok: boolean }>('/api/account', { method: 'DELETE' }),
  getRecommendations: (signal: AbortSignal) =>
    request<{ recommendations: FilmRecommendation[] }>('/api/recommendations', { signal }),

  getFilms: (params?: { genre?: string; q?: string; sort?: string; page?: number }) => {
    const query = new URLSearchParams();
    if (params?.genre && params.genre !== 'All') query.set('genre', params.genre);
    if (params?.q) query.set('q', params.q);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page && params.page > 1) query.set('page', String(params.page));
    const qs = query.toString();
    return request<{ films: FilmSummary[]; genres: string[]; page: number; totalPages: number; maxPage?: number }>(
      `/api/films${qs ? `?${qs}` : ''}`,
      undefined,
      true,
    );
  },

  /** `fresh` skips the shared copy, to show a change this person just made. */
  getFilmDetail: (slug: string, fresh = false) =>
    request<{ film: FilmDetail }>(`/api/films/${encodeURIComponent(slug)}${fresh ? `?fresh=${Date.now()}` : ''}`, undefined, true),
  /** This person's own rating, and the reviews on this film they found helpful. */
  getMyReview: (slug: string) =>
    request<{ review: ReviewItem | null; helpfulVotes: Array<ReviewItem['id']> }>(`/api/films/${encodeURIComponent(slug)}/mine`),

  /** A page of reviews with text, in the order asked for; without a cursor, the first page. */
  getReviews: (slug: string, options: { sort: ReviewSort; cursor?: string | null }) =>
    request<{ reviews: ReviewItem[]; nextCursor: string | null }>(
      `/api/films/${encodeURIComponent(slug)}/reviews?${new URLSearchParams({
        sort: options.sort,
        ...(options.cursor ? { cursor: options.cursor } : {}),
      })}`,
      undefined,
      true,
    ),

  /** A rating on its own, or with a review: `comment` empty means no review. */
  saveReview: (slug: string, payload: { rating: number; headline: string; comment: string; spoiler: boolean }) =>
    request<{ averageRating: number | null; reviewCount: number; review: ReviewItem }>(
      `/api/films/${encodeURIComponent(slug)}/review`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),

  deleteReview: (slug: string) =>
    request<{ ok: boolean; averageRating: number | null; reviewCount: number }>(
      `/api/films/${encodeURIComponent(slug)}/review`,
      {
        method: 'DELETE',
      },
    ),

  /** Marks someone else's review helpful, or takes the vote back. */
  voteHelpful: (id: ReviewItem['id'], helpful: boolean) =>
    request<{ helpful: number; voted: boolean }>(`/api/reviews/${encodeURIComponent(id)}/helpful`, {
      method: helpful ? 'POST' : 'DELETE',
    }),

  reportReview: (id: ReviewItem['id'], reason: ReportReason) =>
    request<{ ok: boolean }>(`/api/reviews/${encodeURIComponent(id)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  /** A member's public page: their profile and reviews with text, newest first. `fresh` skips the shared copy. */
  getMember: (id: string, { cursor, fresh = false }: { cursor?: string; fresh?: boolean } = {}) => {
    const query = new URLSearchParams({ ...(cursor ? { cursor } : {}), ...(fresh ? { fresh: String(Date.now()) } : {}) }).toString();
    return request<MemberPage>(`/api/members/${encodeURIComponent(id)}${query ? `?${query}` : ''}`, undefined, true);
  },

  // For moderators only
  getReports: () => request<{ reports: ReportedReview[] }>('/api/moderation/reports'),
  keepReportedReview: (id: ReviewItem['id']) =>
    request<{ ok: boolean }>(`/api/moderation/reviews/${encodeURIComponent(id)}/keep`, { method: 'POST' }),
  removeReportedReview: (id: ReviewItem['id']) =>
    request<{ ok: boolean }>(`/api/moderation/reviews/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getBlockedMembers: () => request<{ blocked: BlockedMember[] }>('/api/moderation/blocked'),
  blockMember: (id: BlockedMember['id'], removeContent: boolean) =>
    request<{ ok: boolean }>(`/api/moderation/members/${encodeURIComponent(id)}/block`, {
      method: 'POST',
      body: JSON.stringify({ removeContent }),
    }),
  unblockMember: (id: BlockedMember['id']) =>
    request<{ ok: boolean }>(`/api/moderation/members/${encodeURIComponent(id)}/block`, { method: 'DELETE' }),

  getWatchlistKeys: () => request<{ keys: string[]; limit: number }>('/api/watchlist/keys'),
  getWatchlist: () => request<{ watchlist: WatchlistEntry[] }>('/api/watchlist'),

  /** `addedAt` puts a film back in its old place when undoing a removal. */
  addToWatchlist: (slug: string, addedAt?: string) =>
    request<{ inWatchlist: boolean }>(`/api/watchlist/${encodeURIComponent(slug)}`, {
      method: 'POST',
      body: addedAt ? JSON.stringify({ addedAt }) : undefined,
    }),

  removeFromWatchlist: (slug: string) =>
    request<{ inWatchlist: boolean }>(`/api/watchlist/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
    }),
};
