import { Search, Star } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { formatDate } from '../lib/dates.ts';
import { cataloguePath, filmPath, memberPath } from '../lib/routes.ts';
import type { HomeFilm, HomeResponse } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { FilmPoster } from './FilmPoster.tsx';
import { StarRatingDisplay } from './StarRating.tsx';

const TOP_RATED_PATH = cataloguePath({ genre: 'All', q: '', sort: 'rating', page: 1 });
const BROWSE_PATH = cataloguePath({ genre: 'All', q: '', sort: 'popular', page: 1 });

// Shown at once on returning to the page, so Back keeps its place while a fresh copy loads.
let lastHome: HomeResponse | null = null;

interface HomeViewProps {
  onNavigate: (path: string) => void;
  onOpenFilm: (slug: string) => void;
}

export function HomeView({ onNavigate, onOpenFilm }: HomeViewProps) {
  const [home, setHome] = useState(lastHome);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    setError(null);
    api.getHome()
      .then((response) => {
        lastHome = response;
        if (active) setHome(response);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load the latest reviews.');
      });
    return () => { active = false; };
  }, [attempt]);

  const retry = (
    <button
      type="button"
      onClick={() => setAttempt((current) => current + 1)}
      className="mt-5 min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors cursor-pointer"
    >
      Try Again
    </button>
  );

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-8 pb-16">
      <section className="py-10 sm:py-14 border-b border-white/10">
        <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white">
          Film reviews and ratings
        </h1>
        <p className="mt-3 max-w-2xl text-base text-[#D4D4D8] leading-relaxed">
          See what members thought, then rate the films you’ve watched.
        </p>
        <form
          role="search"
          className="mt-6 flex max-w-2xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            onNavigate(cataloguePath({ genre: 'All', q: search.trim(), sort: 'popular', page: 1 }));
          }}
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#A1A1AA] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a film to review"
              aria-label="Find a film to review"
              className="w-full min-h-[48px] pl-10 pr-3.5 py-2 text-base bg-[#131720] border border-white/15 rounded-lg text-white placeholder:text-[#A1A1AA] focus:outline-none focus:border-[#E5A00D]"
            />
          </div>
          <button
            type="submit"
            className="min-h-[48px] px-5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors cursor-pointer"
          >
            Search
          </button>
        </form>
      </section>

      {!home && error ? (
        <section role="alert" className="mt-10 p-6 sm:p-8 max-w-2xl bg-[#131720] border border-white/10 rounded-xl">
          <h2 className="font-display text-2xl font-semibold text-white">Reviews didn’t load</h2>
          <p className="mt-2 text-sm text-[#A1A1AA]">{error}</p>
          {retry}
        </section>
      ) : (
        <div className="pt-10 grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="min-w-0 lg:col-span-7 space-y-12">
          <section aria-labelledby="latest-title">
            <h2 id="latest-title" className="font-display text-2xl sm:text-3xl font-semibold text-white">Latest reviews</h2>
            {!home ? (
              <Placeholder rows={4} rowClass="h-32" label="Loading reviews" />
            ) : home.reviewsUnavailable ? (
              <div role="status" className="mt-5 p-6 bg-[#131720] border border-white/10 rounded-xl">
                <p className="text-sm text-[#D4D4D8]">Reviews are temporarily unavailable. They’re safe, so please check back in a few minutes.</p>
                {retry}
              </div>
            ) : home.latestReviews.length === 0 ? (
              <div className="mt-5 p-6 bg-[#131720] border border-white/10 rounded-xl">
                <p className="text-base font-medium text-white">No reviews yet. Be the first to write one.</p>
                <p className="mt-1 text-sm text-[#A1A1AA]">Search for a film you know, or pick one from the list.</p>
                <AppLink
                  href={BROWSE_PATH}
                  onNavigate={() => onNavigate(BROWSE_PATH)}
                  className="mt-3 min-h-[44px] inline-flex items-center text-sm font-medium text-[#E5A00D] hover:text-[#F5B82E] hover:underline"
                >
                  Choose a film
                </AppLink>
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-white/10">
                {home.latestReviews.map((review) => (
                  <li key={review.id}>
                    <article className="py-6 flex gap-4 sm:gap-5">
                      <PosterLink film={review.film} onOpenFilm={onOpenFilm} className="w-16 sm:w-20" />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display text-lg font-semibold leading-snug">
                          <FilmLink film={review.film} onOpenFilm={onOpenFilm} />
                          {review.film.releaseYear > 0 && (
                            <span className="ml-2 text-sm font-normal text-[#A1A1AA] tabular-nums">{review.film.releaseYear}</span>
                          )}
                        </h3>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A1A1AA]">
                          <StarRatingDisplay rating={review.rating} />
                          <span className="break-words min-w-0">
                            by{' '}
                            <AppLink
                              href={memberPath(review.authorId)}
                              onNavigate={() => onNavigate(memberPath(review.authorId))}
                              className="inline-block py-2 -my-2 font-medium text-[#E4E4E7] hover:text-white hover:underline underline-offset-4 rounded-sm"
                            >
                              {review.authorName}
                            </AppLink>
                          </span>
                          <span className="tabular-nums">{formatDate(review.updatedAt)}</span>
                        </div>
                        {review.headline && (
                          <p className="mt-3 text-base font-semibold text-white leading-snug break-words">{review.headline}</p>
                        )}
                        {review.spoiler ? (
                          <p className={`${review.headline ? 'mt-1.5' : 'mt-3'} text-sm text-[#A1A1AA]`}>
                            <span className="text-xs font-semibold uppercase tracking-wider text-[#FCA5A5]">Contains spoilers</span>
                            {' '}· Open the film to read it.
                          </p>
                        ) : (
                          <p className={`${review.headline ? 'mt-1.5' : 'mt-3'} text-base text-[#E4E4E7] leading-relaxed break-words line-clamp-4`}>
                            {review.comment}
                          </p>
                        )}
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {home && home.mostReviewed.length > 0 && (
              <Chart title="Most rated">
                {home.mostReviewed.map((film, index) => (
                  <ChartRow key={film.tmdbId} rank={index + 1} film={film} onOpenFilm={onOpenFilm}>
                    <StarRatingDisplay rating={film.averageRating} reviewCount={film.reviewCount} />
                  </ChartRow>
                ))}
              </Chart>
            )}
          </div>

          <div className="min-w-0 lg:col-span-5">
            {!home ? (
              <section>
                <h2 className="font-display text-2xl font-semibold text-white">Top rated on TMDB</h2>
                <Placeholder rows={6} rowClass="h-16" label="Loading top rated films" />
              </section>
            ) : home.topRated.length > 0 && (
              <Chart
                title="Top rated on TMDB"
                action={(
                  <AppLink
                    href={TOP_RATED_PATH}
                    onNavigate={() => onNavigate(TOP_RATED_PATH)}
                    aria-label="See all top rated films"
                    className="min-h-[44px] inline-flex items-center text-sm font-medium text-[#E5A00D] hover:text-[#F5B82E] hover:underline whitespace-nowrap"
                  >
                    See all
                  </AppLink>
                )}
              >
                {home.topRated.map((film, index) => (
                  <ChartRow key={film.tmdbId} rank={index + 1} film={film} onOpenFilm={onOpenFilm}>
                    {film.tmdbRating !== null && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] tabular-nums">
                        <Star className="w-3.5 h-3.5 fill-[#E5A00D] text-[#E5A00D]" aria-hidden="true" />
                        <span className="font-mono font-medium text-[#F4F4F5]">{film.tmdbRating.toFixed(1)}</span>
                        ({film.tmdbVoteCount.toLocaleString('en-US')} votes)
                      </span>
                    )}
                  </ChartRow>
                ))}
              </Chart>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function FilmLink({ film, onOpenFilm }: { film: HomeFilm; onOpenFilm: (slug: string) => void }) {
  return (
    <AppLink
      href={filmPath(film.slug)}
      onNavigate={() => onOpenFilm(film.slug)}
      className="break-words text-[#F4F4F5] hover:text-[#E5A00D] transition-colors rounded-sm"
    >
      {film.title}
    </AppLink>
  );
}

/** The film's title beside it is the same link, so keyboards and screen readers get it once. */
function PosterLink({ film, onOpenFilm, className }: { film: HomeFilm; onOpenFilm: (slug: string) => void; className: string }) {
  return (
    <AppLink
      href={filmPath(film.slug)}
      onNavigate={() => onOpenFilm(film.slug)}
      tabIndex={-1}
      aria-hidden="true"
      className={`group block shrink-0 ${className}`}
    >
      <FilmPoster small posterUrl={film.posterUrl} title={film.title} releaseYear={film.releaseYear} />
    </AppLink>
  );
}

function Chart({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-display text-2xl font-semibold text-white">{title}</h2>
        {action}
      </div>
      <ol className="mt-2 divide-y divide-white/10">{children}</ol>
    </section>
  );
}

function ChartRow({ rank, film, onOpenFilm, children }: {
  rank: number; film: HomeFilm; onOpenFilm: (slug: string) => void; children: ReactNode;
}) {
  return (
    <li className="py-3 flex items-center gap-4">
      <span aria-hidden="true" className="w-6 shrink-0 text-right font-mono text-base font-semibold text-[#A1A1AA] tabular-nums">{rank}</span>
      <PosterLink film={film} onOpenFilm={onOpenFilm} className="w-10" />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm sm:text-base font-semibold leading-snug">
          <FilmLink film={film} onOpenFilm={onOpenFilm} />
          {film.releaseYear > 0 && <span className="ml-2 text-xs font-normal text-[#A1A1AA] tabular-nums">{film.releaseYear}</span>}
        </h3>
        <div className="mt-1">{children}</div>
      </div>
    </li>
  );
}

function Placeholder({ rows, rowClass, label }: { rows: number; rowClass: string; label: string }) {
  return (
    <div className="mt-5 space-y-4 animate-pulse" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={`${rowClass} rounded-xl bg-[#131720] border border-white/10`} />
      ))}
    </div>
  );
}
