import { AlertCircle, ThumbsUp } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatDate } from '../lib/dates.ts';
import { filmPath } from '../lib/routes.ts';
import { memberName, pageTitle } from '../lib/titles.ts';
import type { MemberPage, MemberReview } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { FilmPoster } from './FilmPoster.tsx';
import { StarRatingDisplay } from './StarRating.tsx';

const SECONDARY_BUTTON = 'min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer';

// Shown at once on returning to the page, so Back keeps its place while a fresh copy loads.
let lastPage: MemberPage | null = null;

const count = (value: number, word: string) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`;

interface MemberViewProps {
  id: string;
  onOpenFilm: (slug: string) => void;
  onBrowse: () => void;
}

/** A member's public page: how much they have rated, and their reviews. */
export default function MemberView({ id, onOpenFilm, onBrowse }: MemberViewProps) {
  const { user, loading: authLoading } = useAuth();
  const own = user !== null && String(user.memberId) === id;
  const [page, setPage] = useState(() => (lastPage && String(lastPage.member.id) === id ? lastPage : null));
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    if (authLoading) return;
    const current = ++request.current;
    setError(null);
    setMissing(false);
    // Your own page skips the shared copy, so a review you just wrote is there.
    api.getMember(id, { fresh: own })
      .then((response) => {
        if (current !== request.current) return;
        lastPage = response;
        setPage(response);
      })
      .catch((err: unknown) => {
        if (current !== request.current) return;
        if (err instanceof ApiError && err.status === 404) {
          setPage(null);
          setMissing(true);
        } else {
          setError(err instanceof Error ? err.message : 'Unable to load this member.');
        }
      });
    return () => { request.current++; };
  }, [id, own, authLoading, attempt]);

  useEffect(() => {
    if (page) document.title = pageTitle(memberName(page.member.name));
  }, [page]);

  const loadMore = async () => {
    if (!page?.nextCursor) return;
    const current = request.current;
    setLoadingMore(true);
    setError(null);
    try {
      const more = await api.getMember(id, { cursor: page.nextCursor });
      if (current !== request.current) return;
      const shown = new Set(page.reviews.map((review) => review.id));
      const next = { ...page, reviews: [...page.reviews, ...more.reviews.filter((review) => !shown.has(review.id))], nextCursor: more.nextCursor };
      lastPage = next;
      setPage(next);
    } catch (err) {
      if (current === request.current) setError(err instanceof Error ? err.message : 'Unable to load more reviews.');
    } finally {
      setLoadingMore(false);
    }
  };

  if (!page) {
    return (
      <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
        {error ? (
          <div role="alert">
            <h1 className="font-display text-3xl font-semibold text-white">This page didn’t load</h1>
            <p className="mt-2 text-sm text-[#A1A1AA]">{error}</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)} className={`mt-5 ${SECONDARY_BUTTON}`}>Try Again</button>
          </div>
        ) : missing ? (
          <>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white">
              {own ? 'You haven’t rated anything yet' : 'We couldn’t find this member'}
            </h1>
            <p className="mt-3 text-sm text-[#A1A1AA]">
              {own ? 'Rate a film, and your reviews will be collected here.' : 'They may have deleted their account, or the address may have a typo.'}
            </p>
            <button type="button" onClick={onBrowse} className={`mt-6 ${SECONDARY_BUTTON}`}>Browse Movies</button>
          </>
        ) : (
          <div className="space-y-4 animate-pulse" role="status" aria-label="Loading member">
            <div className="h-12 w-60 rounded-lg bg-[#131720]" />
            {[0, 1, 2].map((row) => <div key={row} className="h-32 rounded-xl bg-[#131720] border border-white/10" />)}
          </div>
        )}
      </main>
    );
  }

  const { member, reviews, nextCursor } = page;
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
      <h1 className="font-display text-4xl sm:text-5xl font-bold text-white break-words">{member.name}</h1>
      <p className="mt-3 text-sm text-[#A1A1AA] tabular-nums">
        {count(member.ratingCount, 'rating')} · {count(member.reviewCount, 'review')}
        {member.since && ` · Rating films since ${formatDate(member.since)}`}
      </p>
      {own && <p className="mt-2 text-sm text-[#A1A1AA]">This is your public page. Anyone can see it.</p>}

      <h2 className="mt-10 pb-4 font-display text-2xl font-semibold text-white border-b border-white/10">Reviews</h2>
      {reviews.length === 0 ? (
        <p className="py-8 text-sm text-[#A1A1AA]">
          {own ? 'You haven’t written any reviews yet.' : `${member.name} hasn’t written any reviews yet.`}
        </p>
      ) : (
        <ul className="divide-y divide-white/10">
          {reviews.map((review) => (
            <li key={review.id}>
              <ReviewEntry review={review} own={own} onOpenFilm={onOpenFilm} />
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-4 text-sm text-[#FCA5A5]">{error}</p>}
      {nextCursor && (
        <button type="button" disabled={loadingMore} onClick={() => void loadMore()} className={`mt-4 ${SECONDARY_BUTTON}`}>
          {loadingMore ? 'Loading...' : 'Show More Reviews'}
        </button>
      )}
    </main>
  );
}

function ReviewEntry({ review, own, onOpenFilm }: { review: MemberReview; own: boolean; onOpenFilm: (slug: string) => void }) {
  const { film } = review;
  const textId = useId();
  const [revealed, setRevealed] = useState(false);
  const hidden = review.spoiler && !own && !revealed;
  const open = () => onOpenFilm(film.slug);
  return (
    <article className="py-6 flex gap-4 sm:gap-5">
      {/* The title beside it is the same link, so keyboards and screen readers get it once. */}
      <AppLink href={filmPath(film.slug)} onNavigate={open} tabIndex={-1} aria-hidden="true" className="group block shrink-0 w-16 sm:w-20">
        <FilmPoster small posterUrl={film.posterUrl} title={film.title} releaseYear={film.releaseYear} />
      </AppLink>
      <div className="min-w-0 flex-1">
        <h3 className="font-display text-lg font-semibold leading-snug">
          <AppLink
            href={filmPath(film.slug)}
            onNavigate={open}
            className="break-words text-[#F4F4F5] hover:text-[#E5A00D] transition-colors rounded-sm"
          >
            {film.title}
          </AppLink>
          {film.releaseYear > 0 && <span className="ml-2 text-sm font-normal text-[#A1A1AA] tabular-nums">{film.releaseYear}</span>}
        </h3>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A1A1AA]">
          <StarRatingDisplay rating={review.rating} />
          <span className="tabular-nums">{formatDate(review.updatedAt)}</span>
        </div>
        {review.headline && <p className="mt-3 text-base font-semibold text-white leading-snug break-words">{review.headline}</p>}
        {review.spoiler && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#FCA5A5]">
              <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              Contains spoilers
            </span>
            {!own && (
              <button
                type="button"
                aria-expanded={!hidden}
                aria-controls={textId}
                onClick={() => setRevealed((current) => !current)}
                className="min-h-[44px] text-sm font-medium text-[#F5B82E] hover:text-white underline-offset-4 hover:underline cursor-pointer"
              >
                {hidden ? 'Show spoiler' : 'Hide spoiler'}
              </button>
            )}
          </div>
        )}
        <div id={textId}>
          {!hidden && (
            <p className={`${review.headline || review.spoiler ? 'mt-1.5' : 'mt-3'} text-base text-[#E4E4E7] leading-relaxed whitespace-pre-line break-words`}>
              {review.comment}
            </p>
          )}
        </div>
        {review.helpful > 0 && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] tabular-nums">
            <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
            {review.helpful === 1 ? '1 member found this helpful' : `${review.helpful.toLocaleString('en-US')} members found this helpful`}
          </p>
        )}
      </div>
    </article>
  );
}
