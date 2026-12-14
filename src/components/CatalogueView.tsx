import { AlertCircle, Bookmark, Check, ChevronLeft, ChevronRight, RefreshCw, Search, Star } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { FilmSummary } from '../types/cinema.ts';
import { tmdbImage } from '../lib/images.ts';
import { filmPath } from '../lib/routes.ts';
import { AppLink } from './AppLink.tsx';
import { FilmPoster } from './FilmPoster.tsx';
import { StarRatingDisplay } from './StarRating.tsx';
import { CategorySlider } from './CategorySlider.tsx';
import { CATALOGUE_MIN_VOTES } from '../lib/catalogue.ts';

function getCardGenres(film: FilmSummary): string[] {
  const genres = (film.genres ?? []).map((genre) => genre.trim()).filter(Boolean);
  return [...new Set(genres.length ? genres : [film.genre.trim()].filter(Boolean))];
}

interface CatalogueViewProps {
  films: FilmSummary[];
  genres: string[];
  loading: boolean;
  error: string | null;
  selectedGenre: string;
  searchQuery: string;
  sortBy: 'popular' | 'rating' | 'year' | 'title';
  page: number;
  totalPages: number;
  maxPage?: number;
  recommendations?: ReactNode;
  onGenreChange: (genre: string) => void;
  onSearchChange: (q: string) => void;
  onSortChange: (sort: 'popular' | 'rating' | 'year' | 'title') => void;
  onPageChange: (page: number) => void;
  onRetry: () => void;
  onResetFilters: () => void;
  onOpenFilm: (slug: string) => void;
  onToggleWatchlist: (film: FilmSummary) => Promise<void>;
}

export function CatalogueView({
  films = [],
  genres = [],
  loading,
  error,
  selectedGenre = 'All',
  searchQuery = '',
  sortBy = 'popular',
  page = 1,
  totalPages = 1,
  maxPage = totalPages,
  recommendations,
  onGenreChange,
  onSearchChange,
  onSortChange,
  onPageChange,
  onRetry,
  onResetFilters,
  onOpenFilm,
  onToggleWatchlist,
}: CatalogueViewProps) {
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [heroBackdropFailed, setHeroBackdropFailed] = useState(false);

  const safeFilms = Array.isArray(films) ? films : [];
  const cardGenres = useMemo(
    () => new Map(safeFilms.map((film) => [film.slug, getCardGenres(film)])),
    [safeFilms],
  );

  const featuredFilm = useMemo(() => {
    if (page !== 1 || selectedGenre !== 'All' || searchQuery.trim() !== '' || safeFilms.length === 0) {
      return null;
    }
    return safeFilms.find((f) => Boolean(f.backdropUrl)) ?? safeFilms[0];
  }, [safeFilms, page, selectedGenre, searchQuery]);

  useEffect(() => {
    setHeroBackdropFailed(false);
  }, [featuredFilm?.backdropUrl]);

  const showFeatured = featuredFilm !== null && !loading && !error;
  // The page's main heading is the featured film when there is one, otherwise the list's own.
  const ListHeading = showFeatured ? 'h2' : 'h1';

  // Keep the spotlight title in the catalogue so every full page fills its rows.
  const gridFilms = safeFilms;

  const handleWatchlistClick = async (film: FilmSummary) => {
    setBusySlug(film.slug);
    try {
      await onToggleWatchlist(film);
    } finally {
      setBusySlug(null);
    }
  };

  return (
    <main className="pb-16">
      {/* Full-Bleed Backdrop Spotlight */}
      {showFeatured && (
        <section className="relative overflow-hidden border-b border-white/10 bg-[#0B0D11]">
          {featuredFilm.backdropUrl && !heroBackdropFailed ? (
            <picture>
              <source media="(max-width: 767px)" srcSet={tmdbImage(featuredFilm.backdropUrl, 'w780')} />
              <img
                src={featuredFilm.backdropUrl}
                alt={`${featuredFilm.title} film backdrop`}
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onError={() => setHeroBackdropFailed(true)}
                className="absolute inset-0 w-full h-full object-cover object-center opacity-55"
              />
            </picture>
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#181D29] via-[#0E1118] to-[#0B0D11]" />
          )}

          {/* Measured directional scrims for >=4.5:1 text contrast */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D11] via-[#0B0D11]/65 to-[#0B0D11]/30" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0D11]/95 via-[#0B0D11]/70 to-transparent" />

          <div className="relative max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-8">
              <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-widest text-[#D4D4D8] font-medium">
                <span className="text-[#E5A00D]">Featured</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{featuredFilm.releaseYear || 'TBA'}</span>
                <span aria-hidden="true">·</span>
                <span>{(featuredFilm.genres ?? [featuredFilm.genre]).slice(0, 2).join(' / ')}</span>
                {featuredFilm.tmdbRating !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[#F4F4F5]">
                      <Star className="w-3.5 h-3.5 fill-[#E5A00D] text-[#E5A00D]" />
                      {featuredFilm.tmdbRating.toFixed(1)} TMDB
                    </span>
                  </>
                )}
              </div>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-white mt-3">
                {featuredFilm.title}
              </h1>

              <p className="mt-4 text-sm sm:text-base text-[#D4D4D8] leading-relaxed max-w-2xl line-clamp-3">
                {featuredFilm.plotBrief}
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <AppLink
                  href={filmPath(featuredFilm.slug)}
                  onNavigate={() => onOpenFilm(featuredFilm.slug)}
                  className="min-h-[44px] inline-flex items-center px-5 py-2.5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors duration-150 whitespace-nowrap"
                >
                  Explore Film
                </AppLink>
                <button
                  type="button"
                  disabled={busySlug === featuredFilm.slug}
                  onClick={() => void handleWatchlistClick(featuredFilm)}
                  className={`min-h-[44px] px-4 py-2.5 text-sm font-medium rounded-lg border inline-flex items-center gap-2 transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                    featuredFilm.inWatchlist
                      ? 'bg-[#E5A00D]/15 border-[#E5A00D]/50 text-[#F5B82E]'
                      : 'bg-[#131720]/85 border-white/20 text-white hover:border-white/50'
                  }`}
                >
                  {featuredFilm.inWatchlist ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>In Watchlist</span>
                    </>
                  ) : (
                    <>
                      <Bookmark className="w-4 h-4" />
                      <span>Add to Watchlist</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="hidden lg:block lg:col-span-4">
              <AppLink
                href={filmPath(featuredFilm.slug)}
                onNavigate={() => onOpenFilm(featuredFilm.slug)}
                tabIndex={-1}
                aria-hidden="true"
                className="group block w-56 ml-auto"
              >
                <FilmPoster
                  posterUrl={featuredFilm.posterUrl}
                  title={featuredFilm.title}
                  releaseYear={featuredFilm.releaseYear}
                />
              </AppLink>
            </div>
          </div>
        </section>
      )}

      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10">
        {recommendations}
        {/* Filter, Search, and Sort Toolbar */}
        <section className="pb-6 border-b border-white/10 flex flex-col gap-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <ListHeading className="font-display text-2xl sm:text-3xl font-semibold text-white">
                {searchQuery.trim()
                  ? `Results for “${searchQuery.trim()}”`
                  : selectedGenre !== 'All'
                    ? `${selectedGenre} Movies`
                    : sortBy === 'rating'
                      ? 'Top Rated Movies'
                      : 'Popular Movies'}
              </ListHeading>
              <p className="mt-2 text-sm text-[#A1A1AA]">
                Films with at least {CATALOGUE_MIN_VOTES} TMDB votes.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#A1A1AA] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Search movies..."
                  aria-label="Search movies"
                  className="w-full sm:w-64 min-h-[44px] pl-10 pr-3.5 py-2 text-base sm:text-sm bg-[#131720] border border-white/15 rounded-lg text-white placeholder:text-[#A1A1AA] focus:outline-none focus:border-[#E5A00D]"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-[#A1A1AA]">
                <span className="whitespace-nowrap">Sort</span>
                <select
                  value={sortBy}
                  onChange={(e) =>
                    onSortChange(e.target.value as 'popular' | 'rating' | 'year' | 'title')
                  }
                  className="min-h-[44px] flex-1 sm:flex-none px-3 py-2 text-base sm:text-sm bg-[#131720] border border-white/15 rounded-lg text-white focus:outline-none focus:border-[#E5A00D] cursor-pointer"
                >
                  <option value="popular">{searchQuery.trim() ? 'Best Match' : 'Most Popular'}</option>
                  <option value="rating">Top Rated</option>
                  <option value="year">Newest Releases</option>
                  <option value="title">Title A–Z</option>
                </select>
              </label>
            </div>
          </div>

          {/* Keep every category available when the movie results are filtered. */}
          <CategorySlider genres={genres} selectedGenre={selectedGenre} onGenreChange={onGenreChange} />
        </section>

        {/* Loading / Error / Empty / Poster Grid */}
        <section className="pt-8">
          {loading ? (
            <div className="film-grid" aria-label="Loading movies" aria-busy="true">
              {Array.from({ length: 12 }, (_, idx) => (
                <div key={idx} className="min-w-0 animate-pulse">
                  <div className="aspect-[2/3] w-full rounded-xl bg-[#131720] border border-white/10" />
                  <div className="h-3 w-24 bg-[#181C26] mt-3 rounded" />
                  <div className="h-5 w-3/4 bg-[#181C26] mt-2 rounded" />
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="py-12 px-6 sm:px-10 bg-[#131720] border border-white/10 rounded-xl max-w-2xl mx-auto text-center">
              <AlertCircle className="w-9 h-9 text-[#E5A00D] mx-auto mb-3" strokeWidth={1.75} />
              <h3 className="font-display text-2xl font-semibold text-white">
                Unable to Load Movies
              </h3>
              <p className="text-sm sm:text-base text-[#A1A1AA] mt-2 leading-relaxed">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-6 min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Try Again</span>
              </button>
            </div>
          ) : gridFilms.length === 0 && !featuredFilm ? (
            <div className="py-16 px-6 text-center bg-[#131720] border border-white/10 rounded-xl">
              <h3 className="font-display text-2xl font-semibold text-white">No matching movies</h3>
              <p className="text-sm text-[#A1A1AA] mt-2">
                Check the spelling, try another title, or reset your filters.
              </p>
              <button
                type="button"
                onClick={onResetFilters}
                className="mt-5 min-h-[44px] px-4 py-2 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <>
              <div className="film-grid" aria-label="Movies">
                {gridFilms.map((film) => (
                  <article key={film.tmdbId} className="group min-w-0 flex flex-col">
                    {/* The title below is the same link, so keyboards and screen readers get it once. */}
                    <AppLink
                      href={filmPath(film.slug)}
                      onNavigate={() => onOpenFilm(film.slug)}
                      tabIndex={-1}
                      aria-hidden="true"
                      className="block w-full rounded-xl"
                    >
                      <FilmPoster
                        posterUrl={film.posterUrl}
                        title={film.title}
                        releaseYear={film.releaseYear}
                      />
                    </AppLink>

                    <div className="mt-3.5 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-[#A1A1AA]">
                          <span className="font-mono tabular-nums shrink-0">
                            {film.releaseYear > 0 ? film.releaseYear : 'TBA'}
                          </span>
                          <span aria-hidden="true">·</span>
                          {cardGenres.get(film.slug)?.map((genre, index) => (
                            <span key={genre} className="inline-flex items-center gap-1.5">
                              {index > 0 && <span aria-hidden="true">/</span>}
                              <button
                                type="button"
                                onClick={() => onGenreChange(genre)}
                                aria-label={`Browse ${genre} movies`}
                                className="min-h-[24px] min-w-[24px] text-left hover:text-[#E5A00D] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5A00D] rounded-sm cursor-pointer"
                              >
                                {genre}
                              </button>
                            </span>
                          ))}
                        </div>

                        <h3 className="font-display text-lg font-semibold text-[#F4F4F5] mt-1 leading-snug line-clamp-2">
                          <AppLink
                            href={filmPath(film.slug)}
                            onNavigate={() => onOpenFilm(film.slug)}
                            className="hover:text-[#E5A00D] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5A00D] rounded-sm"
                          >
                            {film.title}
                          </AppLink>
                        </h3>
                      </div>

                      <div className="mt-3 pt-1 border-t border-white/10 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        {film.reviewCount > 0 ? (
                          <StarRatingDisplay rating={film.averageRating} reviewCount={film.reviewCount} />
                        ) : film.tmdbRating !== null ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#D4D4D8] tabular-nums">
                            <Star className="w-3.5 h-3.5 fill-[#E5A00D] text-[#E5A00D]" />
                            {film.tmdbRating.toFixed(1)}
                            <span className="text-[#A1A1AA] font-sans">TMDB</span>
                          </span>
                        ) : (
                          <span className="text-xs text-[#A1A1AA]">Unrated</span>
                        )}

                        <button
                          type="button"
                          disabled={busySlug === film.slug}
                          onClick={() => void handleWatchlistClick(film)}
                          aria-label={
                            film.inWatchlist
                              ? `Remove ${film.title} from watchlist`
                              : `Add ${film.title} to watchlist`
                          }
                          className={`min-h-[44px] px-2 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            film.inWatchlist
                              ? 'text-[#F5B82E] bg-[#E5A00D]/15 hover:bg-[#E5A00D]/25'
                              : 'text-[#A1A1AA] hover:text-white hover:bg-white/10'
                          }`}
                        >
                          {film.inWatchlist ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Saved</span>
                            </>
                          ) : (
                            <>
                              <Bookmark className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              {totalPages > 1 && (
                <div className="mt-12 pt-8 border-t border-white/10">
                  <div className="flex items-center justify-between gap-4">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => onPageChange(page - 1)}
                      className="min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-[#131720] border border-white/15 rounded-lg hover:border-white/35 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Previous</span>
                    </button>

                    <span className="font-mono text-xs sm:text-sm text-[#A1A1AA] tabular-nums">
                      Page {page} of {totalPages}
                    </span>

                    <button
                      type="button"
                      disabled={page >= maxPage}
                      onClick={() => onPageChange(page + 1)}
                      className="min-h-[44px] px-4 py-2 text-sm font-medium text-white bg-[#131720] border border-white/15 rounded-lg hover:border-white/35 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                  {maxPage < totalPages && (
                    <p className="mt-3 text-center text-xs text-[#A1A1AA]">
                      TMDB allows browsing the first {maxPage} pages of these results.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
