import { AlertCircle, ArrowLeft, Bookmark, Check, Flag, Star, ThumbsUp, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { useWatchlist } from '../context/WatchlistContext.tsx';
import { api } from '../lib/api.ts';
import { formatDate } from '../lib/dates.ts';
import { tmdbImage } from '../lib/images.ts';
import { memberPath } from '../lib/routes.ts';
import { filmName, pageTitle } from '../lib/titles.ts';
import type { FilmDetail, ReviewItem, ReviewSort } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { FilmPoster } from './FilmPoster.tsx';
import { FilmTrailer } from './FilmTrailer.tsx';
import { StarRatingDisplay, StarRatingInput } from './StarRating.tsx';

const ReportDialog = lazy(() => import('./ReportDialog.tsx'));

const SORT_LABELS: Record<ReviewSort, string> = {
  newest: 'Newest',
  helpful: 'Most helpful',
  highest: 'Highest rated',
  lowest: 'Lowest rated',
};
const HEADLINE_MAX_LENGTH = 100;

interface FilmDetailViewProps {
  slug: string;
  backLabel: string;
  onBack: () => void;
  onNavigate: (path: string) => void;
  onFilmChanged: () => void;
}

export default function FilmDetailView({ slug, backLabel, onBack, onNavigate, onFilmChanged }: FilmDetailViewProps) {
  const { user, openAuthModal } = useAuth();
  const showToast = useToast();
  const { isSaved, markSaved } = useWatchlist();
  const latestLoad = useRef(0);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [reporting, setReporting] = useState<ReviewItem | null>(null);
  const [film, setFilm] = useState<FilmDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const [rating, setRating] = useState(0);
  const [headline, setHeadline] = useState('');
  const [comment, setComment] = useState('');
  const commentField = useRef<HTMLTextAreaElement>(null);
  const [spoiler, setSpoiler] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [deletingReview, setDeletingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [watchlistBusy, setWatchlistBusy] = useState(false);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  // The film page's first page of reviews is the newest; other orders are loaded when chosen.
  const [sort, setSort] = useState<ReviewSort>('newest');
  const latestReviews = useRef(0);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [helpfulVotes, setHelpfulVotes] = useState<ReadonlySet<string>>(new Set());
  const [votingId, setVotingId] = useState<string | null>(null);

  // The signed-in person's own review and votes come separately, so the rest of the page can be a shared copy.
  const [myReview, setMyReview] = useState<ReviewItem | null>(null);
  const showMyReview = (review: ReviewItem | null) => {
    setMyReview(review);
    setRating(review?.rating ?? 0);
    setHeadline(review?.headline ?? '');
    setComment(review?.comment ?? '');
    setSpoiler(review?.spoiler ?? false);
  };
  useEffect(() => {
    showMyReview(null);
    setHelpfulVotes(new Set());
    if (!user) return;
    let active = true;
    api.getMyReview(slug)
      .then(({ review, helpfulVotes: votes }) => {
        if (!active) return;
        showMyReview(review);
        setHelpfulVotes(new Set(votes.map(String)));
      })
      .catch(() => {
        // They can still write one; saving replaces whatever is stored.
      });
    return () => { active = false; };
  }, [slug, user?.id]);

  /** `quiet` refreshes in place, keeping the page and its scroll position. `fresh` shows a change just made. */
  const loadFilm = async ({ quiet = false, fresh = false } = {}) => {
    const load = ++latestLoad.current;
    if (!quiet) {
      setLoading(true);
      setError(null);
      setBackdropFailed(false);
      setRevealed(new Set());
    }
    try {
      const res = await api.getFilmDetail(slug, fresh);
      if (load !== latestLoad.current) return;
      // The page comes with the newest reviews; a page of another order still on its way would mix them.
      latestReviews.current += 1;
      setLoadingReviews(false);
      setSort('newest');
      setFilm(res.film);
      setError(null);
    } catch (err) {
      if (load !== latestLoad.current) return;
      const message = err instanceof Error ? err.message : 'Unable to load film details.';
      if (quiet) showToast(message, { tone: 'error' });
      else setError(message);
    } finally {
      // A quiet refresh can overtake the first load, so it has to finish that one too.
      if (load === latestLoad.current) setLoading(false);
    }
  };

  useEffect(() => {
    void loadFilm();
  }, [slug]);

  useEffect(() => {
    if (film) document.title = pageTitle(filmName(film.title, film.releaseYear));
  }, [film]);

  const handleLoadMoreReviews = async () => {
    if (!film?.reviewsCursor) return;
    const request = ++latestReviews.current;
    setLoadingReviews(true);
    setReviewsError(null);
    try {
      const { reviews, nextCursor } = await api.getReviews(film.slug, { sort, cursor: film.reviewsCursor });
      if (request !== latestReviews.current) return;
      setFilm((current) => {
        if (!current) return current;
        // A review edited or voted on meanwhile can move between pages and come twice.
        const shown = new Set(current.reviews.map((review) => review.id));
        return {
          ...current,
          reviews: [...current.reviews, ...reviews.filter((review) => !shown.has(review.id))],
          reviewsCursor: nextCursor,
        };
      });
    } catch (err) {
      if (request === latestReviews.current) setReviewsError(err instanceof Error ? err.message : 'Unable to load more reviews.');
    } finally {
      if (request === latestReviews.current) setLoadingReviews(false);
    }
  };

  const handleSortChange = async (next: ReviewSort) => {
    if (!film) return;
    const request = ++latestReviews.current;
    const previous = sort;
    setSort(next);
    setLoadingReviews(true);
    setReviewsError(null);
    try {
      const { reviews, nextCursor } = await api.getReviews(film.slug, { sort: next });
      if (request !== latestReviews.current) return;
      setFilm((current) => (current ? { ...current, reviews, reviewsCursor: nextCursor } : current));
    } catch (err) {
      if (request !== latestReviews.current) return;
      // The list still shows the old order, so the menu says so too.
      setSort(previous);
      setReviewsError(err instanceof Error ? err.message : 'Unable to sort the reviews.');
    } finally {
      if (request === latestReviews.current) setLoadingReviews(false);
    }
  };

  const handleHelpful = async (review: ReviewItem) => {
    if (!user) {
      openAuthModal('login');
      return;
    }
    const key = String(review.id);
    setVotingId(key);
    try {
      const result = await api.voteHelpful(review.id, !helpfulVotes.has(key));
      setHelpfulVotes((current) => {
        const next = new Set(current);
        if (result.voted) next.add(key);
        else next.delete(key);
        return next;
      });
      setFilm((current) => current && {
        ...current,
        reviews: current.reviews.map((item) => (String(item.id) === key ? { ...item, helpful: result.helpful } : item)),
      });
    } catch (err) {
      showToast(`Your vote wasn’t saved. ${err instanceof Error ? err.message : 'Please try again.'}`, { tone: 'error' });
    } finally {
      setVotingId(null);
    }
  };

  const handleToggleWatchlist = async (signedIn = Boolean(user)) => {
    if (!film) return;
    if (!signedIn) {
      openAuthModal('login', () => void handleToggleWatchlist(true));
      return;
    }
    setWatchlistBusy(true);
    try {
      // Right after signing in, their saved films may still be loading, and the visitor asked to save it.
      const remove = user !== null && isSaved(film.tmdbId);
      if (remove) await api.removeFromWatchlist(film.slug);
      else await api.addToWatchlist(film.slug);
      markSaved(film.tmdbId, !remove);
      if (!user) showToast(`${film.title} is on your watchlist.`);
      onFilmChanged();
    } catch (err) {
      showToast(`Your watchlist wasn’t updated. ${err instanceof Error ? err.message : 'Please try again.'}`, { tone: 'error' });
    } finally {
      setWatchlistBusy(false);
    }
  };

  // Older browsers need an explicit height when the form appears or a saved review loads.
  useLayoutEffect(() => {
    const field = commentField.current;
    if (!field || CSS.supports('field-sizing', 'content')) return;
    const fit = () => {
      field.style.height = 'auto';
      const borders = field.offsetHeight - field.clientHeight;
      field.style.height = `${field.scrollHeight + borders}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [comment, user, loading, film?.reviewsUnavailable]);

  // Moves to the review form. Someone signing in first gets there once the form appears for them.
  const [goToForm, setGoToForm] = useState(false);
  const ratingForm = useRef<HTMLFormElement>(null);
  const handleRate = () => {
    if (user) setGoToForm(true);
    else openAuthModal('login', () => setGoToForm(true));
  };
  useEffect(() => {
    const form = ratingForm.current;
    if (!goToForm || loading || !form) return;
    // Signing in is about to replace this form with a freshly loaded one, which cancels this and starts it again.
    const timer = setTimeout(() => {
      setGoToForm(false);
      form.querySelector<HTMLInputElement>('input:checked, input')?.focus({ preventScroll: true });
      form.scrollIntoView({ block: 'center' });
    }, 50);
    return () => clearTimeout(timer);
  }, [goToForm, loading, film, user]);

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!film) return;
    if (!user) {
      openAuthModal('login');
      return;
    }
    const text = comment.trim();
    const title = headline.trim().replace(/\s+/g, ' ');
    if (rating < 1 || rating > 10) {
      setReviewFeedback({ type: 'error', text: 'Please choose a rating from 1 to 10 stars.' });
      return;
    }
    if (text && text.length < 3) {
      setReviewFeedback({ type: 'error', text: 'A review needs at least 3 characters. Leave it empty to save just your rating.' });
      return;
    }
    if (title && !text) {
      setReviewFeedback({ type: 'error', text: 'Add a few words of review to go with your headline.' });
      return;
    }

    setSavingReview(true);
    setReviewFeedback(null);
    try {
      const { review } = await api.saveReview(film.slug, { rating, headline: title, comment: text, spoiler: spoiler && text !== '' });
      showMyReview(review);
      await loadFilm({ quiet: true, fresh: true });
      onFilmChanged();
      setReviewFeedback({ type: 'success', text: text ? 'Your rating and review have been saved.' : 'Your rating has been saved.' });
    } catch (err) {
      setReviewFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save review.',
      });
    } finally {
      setSavingReview(false);
    }
  };

  const handleDeleteReview = async () => {
    if (!film || !myReview) return;
    setDeletingReview(true);
    setReviewFeedback(null);
    try {
      await api.deleteReview(film.slug);
      showMyReview(null);
      await loadFilm({ quiet: true, fresh: true });
      onFilmChanged();
      setReviewFeedback({ type: 'success', text: 'Your review has been removed.' });
    } catch (err) {
      setReviewFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete review.',
      });
    } finally {
      setDeletingReview(false);
    }
  };

  if (loading) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-10">
        <div className="animate-pulse space-y-8">
          <div className="h-64 sm:h-80 w-full rounded-xl bg-[#131720] border border-white/10" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-3 aspect-[2/3] rounded-xl bg-[#131720] border border-white/10" />
            <div className="lg:col-span-9 space-y-4">
              <div className="h-10 w-2/3 bg-[#181C26] rounded" />
              <div className="h-4 w-1/2 bg-[#181C26] rounded" />
              <div className="h-28 w-full bg-[#181C26] rounded" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (error || !film) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-8 py-12">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-[#A1A1AA] hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{backLabel}</span>
        </button>
        <div className="mt-8 p-8 sm:p-10 bg-[#131720] border border-white/10 rounded-xl max-w-xl">
          <AlertCircle className="w-8 h-8 text-[#E5A00D] mb-3" />
          <h1 className="font-display text-2xl font-semibold text-white">Movie Unavailable</h1>
          <p className="text-sm text-[#A1A1AA] mt-2 leading-relaxed">
            {error ?? 'The requested movie could not be loaded.'}
          </p>
        </div>
      </main>
    );
  }

  const feedback = reviewFeedback && (
    <p
      role="status"
      className={`text-sm px-3.5 py-2.5 rounded-lg border ${
        reviewFeedback.type === 'success'
          ? 'text-[#86EFAC] bg-[#14532D]/30 border-[#22C55E]/35'
          : 'text-[#FCA5A5] bg-[#7F1D1D]/30 border-[#EF4444]/35'
      }`}
    >
      {reviewFeedback.text}
    </p>
  );

  return (
    <main className="pb-16">
      {/* Full-Width Backdrop Stage */}
      <div className="relative h-64 sm:h-80 lg:h-[420px] w-full overflow-hidden bg-[#131720] border-b border-white/10">
        {film.backdropUrl && !backdropFailed ? (
          <picture>
            <source media="(max-width: 767px)" srcSet={tmdbImage(film.backdropUrl, 'w780')} />
            <img
              src={film.backdropUrl}
              alt={`${film.title} backdrop`}
              fetchPriority="high"
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="w-full h-full object-cover object-center opacity-60"
            />
          </picture>
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#1B2130] via-[#121620] to-[#0B0D11]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/55 to-black/25" />

        <div className="absolute top-6 left-0 right-0 max-w-7xl mx-auto px-4 sm:px-8">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0B0D11]/75 backdrop-blur-sm border border-white/15 text-sm font-medium text-white hover:border-white/40 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>
        </div>
      </div>

      {/* Poster & Details Overlap */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 -mt-24 sm:-mt-32 relative z-10">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <div className="lg:col-span-3 max-w-[160px] sm:max-w-[220px] lg:max-w-none w-full">
            <FilmPoster large posterUrl={film.posterUrl} title={film.title} releaseYear={film.releaseYear} />
          </div>

          <div className="lg:col-span-9 lg:pt-16">
            <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-widest text-[#A1A1AA] font-medium">
              <span>{(film.genres ?? [film.genre]).join(' / ')}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{film.releaseYear || 'TBA'}</span>
              {film.runtimeMinutes > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{film.runtimeMinutes} min</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{film.country}</span>
            </div>

            <h1 className="font-display text-4xl sm:text-5xl font-bold text-white mt-3 leading-tight">
              {film.title}
            </h1>

            {film.tagline && (
              <p className="mt-2 text-base sm:text-lg italic text-[#A1A1AA]">"{film.tagline}"</p>
            )}

            <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-5">
              <div>
                <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">Member rating</dt>
                <dd className="mt-1.5">
                  {film.averageRating !== null ? (
                    <>
                      <span className="flex items-center gap-2">
                        <Star className="w-6 h-6 fill-[#E5A00D] text-[#E5A00D]" aria-hidden="true" />
                        <span className="font-mono text-3xl font-semibold text-white tabular-nums">{film.averageRating.toFixed(1)}</span>
                        <span className="text-sm text-[#A1A1AA]">/ 10</span>
                      </span>
                      <span className="mt-1 block text-xs text-[#A1A1AA] tabular-nums">
                        {film.reviewCount.toLocaleString('en-US')} {film.reviewCount === 1 ? 'rating' : 'ratings'}
                      </span>
                    </>
                  ) : (
                    <span className="block py-1.5 text-base text-[#D4D4D8]">
                      {film.reviewsUnavailable ? 'Temporarily unavailable' : 'No ratings yet'}
                    </span>
                  )}
                </dd>
              </div>
              {film.tmdbRating !== null && (
                <div>
                  <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">TMDB rating</dt>
                  <dd className="mt-1.5">
                    <span className="flex items-baseline gap-2">
                      <span className="font-mono text-3xl font-semibold text-[#D4D4D8] tabular-nums">{film.tmdbRating.toFixed(1)}</span>
                      <span className="text-sm text-[#A1A1AA]">/ 10</span>
                    </span>
                    <span className="mt-1 block text-xs text-[#A1A1AA] tabular-nums">
                      {film.tmdbVoteCount.toLocaleString('en-US')} votes
                    </span>
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {!film.reviewsUnavailable && !user?.blocked && (
                <button
                  type="button"
                  onClick={handleRate}
                  className="min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Star className="w-4 h-4" aria-hidden="true" />
                  {myReview ? 'Edit your rating' : film.reviewCount === 0 ? 'Be the first to rate it' : 'Rate this film'}
                </button>
              )}
              <button
                type="button"
                disabled={watchlistBusy}
                onClick={() => void handleToggleWatchlist()}
                className={`min-h-[44px] px-4 py-2.5 text-sm font-medium rounded-lg border inline-flex items-center gap-2 transition-colors cursor-pointer ${
                  isSaved(film.tmdbId)
                    ? 'border-[#E5A00D]/50 text-[#F5B82E] hover:bg-[#E5A00D]/15'
                    : 'border-white/15 text-[#D4D4D8] hover:text-white hover:border-white/40'
                }`}
              >
                {isSaved(film.tmdbId) ? <Check className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                {isSaved(film.tmdbId) ? 'In Watchlist' : 'Add to Watchlist'}
              </button>
            </div>

            {/* Plot Brief */}
            <div className="mt-7">
              <h2 className="text-xs uppercase tracking-widest text-[#A1A1AA] font-medium">Overview</h2>
              <p className="mt-3 text-base sm:text-[17px] text-[#E4E4E7] leading-relaxed max-w-prose">
                {film.plotBrief}
              </p>
            </div>

            {/* Metadata Grid */}
            <dl className="mt-7 grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/10">
              <div>
                <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">Director</dt>
                <dd className="text-sm font-medium text-white mt-1">{film.director}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">Release Year</dt>
                <dd className="font-mono text-sm font-medium text-white mt-1 tabular-nums">
                  {film.releaseYear || 'TBA'}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">Genre</dt>
                <dd className="text-sm font-medium text-white mt-1">{(film.genres ?? [film.genre]).slice(0, 2).join(', ')}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wider text-[#A1A1AA]">Runtime</dt>
                <dd className="font-mono text-sm font-medium text-white mt-1 tabular-nums">
                  {film.runtimeMinutes > 0 ? `${film.runtimeMinutes} min` : '—'}
                </dd>
              </div>
            </dl>

            {film.trailerKey && (
              <div className="mt-3 sm:max-w-60">
                <FilmTrailer key={film.trailerKey} videoKey={film.trailerKey} title={film.title} />
              </div>
            )}
          </div>
        </section>

        {/* Ratings & Reviews Section */}
        <section id="reviews" aria-label="Ratings and reviews" className="mt-12 pt-10 border-t border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
          {/* Average Rating & Breakdown */}
          <div className="lg:col-span-4 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-semibold text-white">Rating breakdown</h2>
              <p className="text-sm text-[#A1A1AA] mt-1 tabular-nums">
                {film.reviewsUnavailable
                  ? 'Member ratings are temporarily unavailable.'
                  : `Based on ${film.reviewCount.toLocaleString('en-US')} ${film.reviewCount === 1 ? 'member rating' : 'member ratings'}`}
              </p>
            </div>

            {!film.reviewsUnavailable && (
            <div className="space-y-2 pt-4 border-t border-white/10">
              {([10, 9, 8, 7, 6, 5, 4, 3, 2, 1] as const).map((star) => {
                const count = film.ratingCounts[star] ?? 0;
                const pct = film.reviewCount > 0 ? Math.round((count / film.reviewCount) * 100) : 0;
                return (
                  <div key={star} className="flex items-center gap-3 text-xs">
                    <span className="w-9 font-mono text-[#A1A1AA] tabular-nums">{star} ★</span>
                    <div className="flex-1 h-2 bg-[#181C26] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#E5A00D] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-8 text-right font-mono text-[#A1A1AA] tabular-nums">{count}</span>
                  </div>
                );
              })}
            </div>
            )}
          </div>

          {/* Review Composer & Individual Reviews */}
          {film.reviewsUnavailable ? (
            <div role="status" className="lg:col-span-8 self-start bg-[#131720] border border-white/10 rounded-xl p-6 sm:p-7">
              <h2 className="font-display text-2xl font-semibold text-white">Reviews are temporarily unavailable</h2>
              <p className="mt-2 text-sm text-[#A1A1AA] leading-relaxed">
                Existing reviews are safe. Try again in a few minutes to read or write one.
              </p>
              <button
                type="button"
                onClick={() => void loadFilm({ quiet: true })}
                className="mt-5 min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors cursor-pointer"
              >
                Try Again
              </button>
            </div>
          ) : (
          <div className="lg:col-span-8 space-y-10">
            <div className="bg-[#131720] border border-white/10 rounded-xl p-6 sm:p-7">
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/10">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-white">
                    {myReview ? 'Update Your Rating' : 'Rate and Review'}
                  </h2>
                  <p className="text-xs text-[#A1A1AA] mt-1">
                    {user?.blocked
                      ? 'This account can’t post.'
                      : user
                      ? `Posting as ${user.name}`
                      : 'Sign in with a Cinema Gate account to rate and review this film.'}
                  </p>
                </div>

                {myReview && user && (
                  <button
                    type="button"
                    disabled={deletingReview}
                    onClick={() => setConfirmingDelete(true)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#7F1D1D]/30 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingReview ? 'Removing...' : 'Delete'}</span>
                  </button>
                )}
              </div>

              {user?.blocked ? (
                <p role="status" className="mt-5 text-sm text-[#E4E4E7] leading-relaxed">
                  A moderator has stopped this account from rating, reviewing, voting and reporting. You can still keep a
                  watchlist and delete what you’ve written.
                </p>
              ) : user ? (
                <form ref={ratingForm} onSubmit={handleSubmitReview} className="mt-5 space-y-5">
                  <div>
                    <span aria-hidden="true" className="block text-sm font-medium text-[#E4E4E7] mb-1.5">Your Rating</span>
                    <StarRatingInput value={rating} onChange={setRating} disabled={savingReview} />
                  </div>

                  <div>
                    <label htmlFor="review-headline" className="block text-sm font-medium text-[#E4E4E7] mb-1.5">
                      Headline <span className="font-normal text-[#A1A1AA]">(optional)</span>
                    </label>
                    <input
                      id="review-headline"
                      type="text"
                      maxLength={HEADLINE_MAX_LENGTH}
                      value={headline}
                      onChange={(e) => setHeadline(e.target.value)}
                      aria-describedby="review-headline-hint"
                      placeholder="Sum it up in a line"
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm bg-[#0B0D11] border border-white/15 rounded-lg text-white placeholder:text-[#A1A1AA] focus:outline-none focus:border-[#E5A00D]"
                    />
                    <p id="review-headline-hint" className="mt-1.5 text-xs text-[#A1A1AA]">
                      Headlines are always shown, so keep spoilers out of them.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="review-comment" className="block text-sm font-medium text-[#E4E4E7] mb-1.5">
                      Written Review <span className="font-normal text-[#A1A1AA]">(optional)</span>
                    </label>
                    <textarea
                      ref={commentField}
                      id="review-comment"
                      rows={4}
                      maxLength={2000}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Share your thoughts on direction, pacing, performances, or cinematography... or leave this empty to save just your rating."
                      className="w-full resize-none field-sizing-content min-h-[calc(4lh+1.25rem+2px)] px-3.5 py-2.5 text-base sm:text-sm bg-[#0B0D11] border border-white/15 rounded-lg text-white placeholder:text-[#A1A1AA] focus:outline-none focus:border-[#E5A00D] leading-relaxed"
                    />
                  </div>

                  <label className={`min-h-[44px] inline-flex items-center gap-3 text-sm text-[#E4E4E7] ${comment.trim() ? 'cursor-pointer' : 'opacity-50'}`}>
                    <input
                      type="checkbox"
                      checked={spoiler && comment.trim() !== ''}
                      disabled={!comment.trim() || savingReview}
                      onChange={(e) => setSpoiler(e.target.checked)}
                      className="w-5 h-5 accent-[#E5A00D] cursor-pointer disabled:cursor-default"
                    />
                    My review gives away the plot (hide it behind a spoiler warning)
                  </label>

                  {feedback}

                  <button
                    type="submit"
                    disabled={savingReview}
                    className="min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] disabled:opacity-60 transition-colors duration-150 cursor-pointer"
                  >
                    {savingReview
                      ? 'Saving...'
                      : myReview
                        ? 'Save Changes'
                        : comment.trim()
                          ? 'Publish Review'
                          : 'Save Rating'}
                  </button>
                </form>
              ) : (
                <div className="mt-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <p className="text-sm text-[#A1A1AA] leading-relaxed">
                    Join Cinema Gate to publish your star rating, write reviews, and build a personal watchlist.
                  </p>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAuthModal('login')}
                      className="min-h-[44px] px-4 py-2 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuthModal('signup')}
                      className="min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Create Account
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Individual Reviews List */}
            <div>
              <div className="flex flex-wrap items-end justify-between gap-3 pb-4 border-b border-white/10">
                <h2 className="font-display text-2xl font-semibold text-white">
                  Member Reviews
                  {film.writtenReviewCount > 0 && (
                    <span className="ml-2 font-sans text-base font-normal text-[#A1A1AA] tabular-nums">
                      {film.writtenReviewCount.toLocaleString('en-US')}
                    </span>
                  )}
                </h2>
                {film.writtenReviewCount > 1 && (
                  <label className="inline-flex items-center gap-2 text-sm text-[#A1A1AA]">
                    Sort by
                    <select
                      value={sort}
                      onChange={(e) => void handleSortChange(e.target.value as ReviewSort)}
                      className="min-h-[44px] px-3 text-sm text-white bg-[#181C26] border border-white/15 rounded-lg focus:outline-none focus:border-[#E5A00D] cursor-pointer"
                    >
                      {(Object.keys(SORT_LABELS) as ReviewSort[]).map((option) => (
                        <option key={option} value={option}>{SORT_LABELS[option]}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {film.reviews.length === 0 ? (
                <p className="py-8 text-sm text-[#A1A1AA]">
                  {loadingReviews
                    ? 'Loading reviews...'
                    : film.reviewCount > 0
                      ? `No written reviews yet. ${film.reviewCount.toLocaleString('en-US')} ${film.reviewCount === 1 ? 'member has' : 'members have'} rated it; add a few words of your own.`
                      : 'No member reviews yet. Be the first to share your take on Cinema Gate.'}
                </p>
              ) : (
                <div className={`divide-y divide-white/10 transition-opacity ${loadingReviews ? 'opacity-60' : ''}`} aria-busy={loadingReviews}>
                  {film.reviews.map((review) => {
                    const key = String(review.id);
                    const own = review.id === myReview?.id;
                    const hidden = review.spoiler && !own && !revealed.has(key);
                    const voted = helpfulVotes.has(key);
                    const textId = `review-text-${key}`;
                    return (
                    <article key={review.id} className="py-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                          <StarRatingDisplay rating={review.rating} />
                          <AppLink
                            href={memberPath(review.author.id)}
                            onNavigate={() => onNavigate(memberPath(review.author.id))}
                            className="inline-block py-2 -my-2 min-w-0 break-words font-semibold text-white hover:underline underline-offset-4 rounded-sm"
                          >
                            {review.author.name}
                          </AppLink>
                          {own && <span className="text-xs font-medium text-[#E5A00D]">Your review</span>}
                        </div>
                        <span className="font-mono text-xs text-[#A1A1AA] tabular-nums">
                          {formatDate(review.updatedAt)}
                        </span>
                      </div>

                      {review.headline && (
                        <h3 className="mt-3 text-lg font-semibold text-white leading-snug">{review.headline}</h3>
                      )}

                      {review.spoiler && (
                        <div className="mt-3 flex flex-wrap items-center gap-x-3">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#FCA5A5]">
                            <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            Contains spoilers
                          </span>
                          {!own && (
                            <button
                              type="button"
                              aria-expanded={!hidden}
                              aria-controls={textId}
                              onClick={() => setRevealed((current) => {
                                const next = new Set(current);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              })}
                              className="min-h-[44px] text-sm font-medium text-[#F5B82E] hover:text-white underline-offset-4 hover:underline cursor-pointer"
                            >
                              {hidden ? 'Show spoiler' : 'Hide spoiler'}
                            </button>
                          )}
                        </div>
                      )}

                      <div id={textId}>
                        {!hidden && (
                          <p className={`${review.spoiler ? 'mt-1' : 'mt-3'} text-base text-[#E4E4E7] leading-relaxed max-w-prose whitespace-pre-line`}>
                            {review.comment}
                          </p>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-x-5">
                        {own ? (
                          review.helpful > 0 && (
                            <span className="min-h-[44px] inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] tabular-nums">
                              <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
                              {review.helpful === 1 ? '1 member found this helpful' : `${review.helpful.toLocaleString('en-US')} members found this helpful`}
                            </span>
                          )
                        ) : (
                          <button
                            type="button"
                            aria-pressed={voted}
                            aria-label={`Helpful, ${review.helpful} ${review.helpful === 1 ? 'vote' : 'votes'}`}
                            disabled={votingId === key}
                            onClick={() => void handleHelpful(review)}
                            className={`min-h-[44px] inline-flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors disabled:opacity-60 cursor-pointer ${
                              voted ? 'text-[#F5B82E]' : 'text-[#A1A1AA] hover:text-white'
                            }`}
                          >
                            <ThumbsUp className={`w-3.5 h-3.5 ${voted ? 'fill-[#E5A00D]/30' : ''}`} aria-hidden="true" />
                            Helpful{review.helpful > 0 ? ` (${review.helpful.toLocaleString('en-US')})` : ''}
                          </button>
                        )}
                        {!own && (
                          <button
                            type="button"
                            aria-label={`Report ${review.author.name}’s review`}
                            onClick={() => {
                              if (user) setReporting(review);
                              else openAuthModal('login', () => setReporting(review));
                            }}
                            className="min-h-[44px] inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
                          >
                            <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                            Report
                          </button>
                        )}
                      </div>
                    </article>
                    );
                  })}
                </div>
              )}

              {reviewsError && <p role="alert" className="mt-4 text-sm text-[#FCA5A5]">{reviewsError}</p>}
              {film.reviewsCursor && (
                <button
                  type="button"
                  disabled={loadingReviews}
                  onClick={() => void handleLoadMoreReviews()}
                  className="mt-4 min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {loadingReviews ? 'Loading...' : 'Show More Reviews'}
                </button>
              )}
            </div>
          </div>
          )}
        </section>

        {film.cast?.length > 0 && (
          <section aria-labelledby="about-title" className="mt-14 pt-12 border-t border-white/10">
            <h2 id="about-title" className="font-display text-2xl font-semibold text-white">More about this film</h2>
            <div className="mt-6">
              <h3 className="text-xs uppercase tracking-widest text-[#A1A1AA] font-medium">Featured Cast</h3>
              <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
                {film.cast.map((member) => (
                  <div key={member.id} className="py-2 border-b border-white/10">
                    <p className="text-sm font-medium text-white truncate">{member.name}</p>
                    {member.character && (
                      <p className="text-xs text-[#A1A1AA] truncate mt-0.5">{member.character}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>
      <Suspense fallback={null}>
        {reporting && <ReportDialog review={reporting} onClose={() => setReporting(null)} />}
      </Suspense>
      {confirmingDelete && (
        <ConfirmDialog
          title="Delete your review?"
          message={`Your rating and review of ${film.title} will be removed for good.`}
          confirmLabel="Delete Review"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            void handleDeleteReview();
          }}
        />
      )}
    </main>
  );
}
