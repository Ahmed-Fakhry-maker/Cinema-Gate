import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import tmdbLogo from './assets/tmdb.svg';
import { AnalyticsBanner } from './components/AnalyticsBanner.tsx';
import { CatalogueView } from './components/CatalogueView.tsx';
import { AppLink } from './components/AppLink.tsx';
import FilmDetailView from './components/FilmDetailView.tsx';
import { HomeView } from './components/HomeView.tsx';
import { Header, type ActiveRoute } from './components/Header.tsx';
import { NotFoundView } from './components/NotFoundView.tsx';
import { Recommendations } from './components/Recommendations.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ToastProvider, useToast } from './context/ToastContext.tsx';
import { useWatchlist, WatchlistProvider } from './context/WatchlistContext.tsx';
import { applyAnalyticsChoice, savedAnalyticsChoice } from './lib/analytics.ts';
import { api } from './lib/api.ts';
import { useNavigation, useScrollRestoration } from './lib/navigation.ts';
import { cataloguePath, filmPath, parseCatalogueQuery, parseRoute, type CatalogueQuery } from './lib/routes.ts';
import type { FilmSummary } from './types/cinema.ts';

const SEARCH_DELAY_MS = 350;

// Loaded when first needed, so the first page opens sooner.
const loadAuthDialog = () => import('./components/AuthDialog.tsx');
const AuthDialog = lazy(loadAuthDialog);
const WatchlistView = lazy(() => import('./components/WatchlistView.tsx'));
const ModerationView = lazy(() => import('./components/ModerationView.tsx'));
const MemberView = lazy(() => import('./components/MemberView.tsx'));
const PrivacyView = lazy(() => import('./components/PrivacyView.tsx'));
const FilmChatbot = lazy(() => import('./components/FilmChatbot.tsx'));

function CinemaAppShell() {
  const { user, loading: authLoading, authModalOpen, openAuthModal } = useAuth();
  const showToast = useToast();
  const { isSaved, markSaved } = useWatchlist();
  const { entry, navigate } = useNavigation();
  const route = parseRoute(entry.pathname);
  const onCatalogue = route.view === 'catalogue';
  // The list of films loads on the first visit to it, and stays up to date from then on.
  const catalogueOpened = useRef(false);
  if (onCatalogue) catalogueOpened.current = true;

  // Filters live in the address. Other pages keep the last ones, so the list is intact on return.
  const lastQuery = useRef<CatalogueQuery>(parseCatalogueQuery(''));
  if (onCatalogue) lastQuery.current = parseCatalogueQuery(entry.search);
  const query = lastQuery.current;
  const { genre: selectedGenre, q: appliedQuery, sort: sortBy, page } = query;

  const [films, setFilms] = useState<FilmSummary[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  // The filters that `films` belongs to.
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Typed text reaches the address, as `appliedQuery`, once typing pauses. It belongs to the history entry
  // it was typed on, so Back, Forward, and links show their own search. Spaces alone are not a difference,
  // which keeps the box untouched while typing "spider man".
  const [draft, setDraft] = useState({ entry, text: appliedQuery });
  const searchQuery = draft.entry === entry || draft.text.trim() === appliedQuery ? draft.text : appliedQuery;
  const searchPending = onCatalogue && searchQuery.trim() !== appliedQuery;
  const [totalPages, setTotalPages] = useState(1);
  const [maxPage, setMaxPage] = useState(1);
  const catalogueRequest = useRef(0);
  const [recommendationRevision, setRecommendationRevision] = useState(0);

  const fetchCatalogue = useCallback(async () => {
    const requestId = ++catalogueRequest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getFilms({
        genre: selectedGenre,
        q: appliedQuery,
        sort: sortBy,
        page,
      });
      if (requestId !== catalogueRequest.current) return;
      setFilms(Array.isArray(res.films) ? res.films : []);
      setLoadedPath(cataloguePath(query));
      setGenres(Array.isArray(res.genres) ? res.genres : []);
      setTotalPages(typeof res.totalPages === 'number' ? res.totalPages : 1);
      setMaxPage(res.maxPage ?? res.totalPages ?? 1);
      // The server moves a page number past the end to the last page.
      if (res.page !== page && parseRoute(window.location.pathname).view === 'catalogue') {
        navigate(cataloguePath({ ...query, page: res.page }), { replace: true, scroll: false });
      }
    } catch (err) {
      if (requestId !== catalogueRequest.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load movies.');
    } finally {
      if (requestId === catalogueRequest.current) setLoading(false);
    }
  }, [selectedGenre, appliedQuery, sortBy, page]);

  const updateQuery = (changes: Partial<CatalogueQuery>, options?: { replace?: boolean; scroll?: boolean }) => {
    // Include text that is still waiting for the typing pause.
    navigate(cataloguePath({ ...query, q: searchQuery.trim(), page: 1, ...changes }), { scroll: false, ...options });
  };

  useEffect(() => {
    if (!searchPending) return;
    const text = searchQuery.trim();
    // Back should leave a search in one step, so refining one replaces its address.
    const timer = setTimeout(
      () => updateQuery({ q: text }, { replace: appliedQuery !== '' }),
      text ? SEARCH_DELAY_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [searchQuery, searchPending]);

  useScrollRestoration(entry, !onCatalogue || (!loading && loadedPath === cataloguePath(query)));

  useEffect(() => {
    if (authLoading || !catalogueOpened.current) return;
    void fetchCatalogue();
    return () => { catalogueRequest.current++; };
  }, [fetchCatalogue, authLoading, catalogueOpened.current]);

  const handleFilmChanged = () => {
    setRecommendationRevision((revision) => revision + 1);
    if (catalogueOpened.current) void fetchCatalogue();
  };

  const openFilm = (slug: string) => {
    const from = route.view === 'home' || route.view === 'catalogue' || route.view === 'watchlist' || route.view === 'member'
      ? route.view : undefined;
    navigate(filmPath(slug), { from });
  };

  const closeFilm = () => {
    // Going back restores the list's scroll position. Without a list behind us, open the last one used.
    if (entry.from) window.history.back();
    else navigate(cataloguePath(query));
  };

  const catalogueTitle = appliedQuery ? `“${appliedQuery}”`
    : selectedGenre !== 'All' ? `${selectedGenre} Movies`
    : sortBy === 'rating' ? 'Top Rated Movies' : '';
  // Extras wait until the films and their first images are in, so they don't slow them down.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if ((onCatalogue && loading) || settled) return;
    const timer = setTimeout(() => {
      setSettled(true);
      void loadAuthDialog().catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [onCatalogue, loading, settled]);

  const [analyticsBanner, setAnalyticsBanner] = useState<'hidden' | 'first' | 'reopened'>(
    () => (savedAnalyticsChoice() ? 'hidden' : 'first'),
  );
  useEffect(() => {
    if (savedAnalyticsChoice() === 'accepted') void applyAnalyticsChoice('accepted');
  }, []);

  const moderating = route.view === 'moderation' && user?.moderator;
  const pageTitle = route.view === 'watchlist' ? 'Your Watchlist'
    : route.view === 'privacy' ? 'Privacy'
    : moderating ? 'Reported Reviews'
    : route.view === 'not-found' ? 'Page not found'
    : route.view === 'catalogue' ? catalogueTitle || 'Browse Films' : '';
  useEffect(() => {
    // Film and member pages set their own title once they load.
    document.title = pageTitle ? `${pageTitle} – Cinema Gate` : 'Cinema Gate – Film Reviews and Ratings';
  }, [pageTitle, entry.pathname]);

  const handleToggleWatchlist = useCallback(
    async (film: FilmSummary) => {
      const reportError = (err: unknown) => {
        const reason = err instanceof Error ? err.message : 'Please try again.';
        showToast(`Your watchlist wasn’t updated. ${reason}`, { tone: 'error' });
      };
      if (!user) {
        openAuthModal('login', () => {
          void api.addToWatchlist(film.slug).then(() => {
            markSaved(film.tmdbId, true);
            showToast(`${film.title} is on your watchlist.`);
            setRecommendationRevision((revision) => revision + 1);
          }).catch(reportError);
        });
        return;
      }

      try {
        const saved = isSaved(film.tmdbId);
        if (saved) await api.removeFromWatchlist(film.slug);
        else await api.addToWatchlist(film.slug);
        markSaved(film.tmdbId, !saved);
        setRecommendationRevision((revision) => revision + 1);
      } catch (err) {
        reportError(err);
      }
    },
    [user, openAuthModal, showToast, isSaved, markSaved],
  );

  let activeNav: ActiveRoute = 'catalogue';
  if (route.view === 'home') activeNav = 'home';
  else if (route.view === 'watchlist') activeNav = 'watchlist';
  else if (route.view === 'film') activeNav = 'film';
  else if (route.view !== 'catalogue') activeNav = 'none';
  else if (sortBy === 'rating') activeNav = 'top-rated';

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0D11] text-[#F4F4F5]">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-3 focus:rounded-lg focus:bg-[#E5A00D] focus:text-sm focus:font-semibold focus:text-[#0B0D11]"
        onClick={(event) => {
          // Move focus without adding #content to the address.
          event.preventDefault();
          document.getElementById('content')?.focus();
        }}
      >
        Skip to content
      </a>
      <Header activeRoute={activeNav} animateLogo={settled} onNavigate={navigate} />

      <div id="content" tabIndex={-1} className="flex-1 outline-none">
        <Suspense fallback={<div className="min-h-screen" aria-busy="true" />}>
        {route.view === 'home' ? (
          <HomeView onNavigate={navigate} onOpenFilm={openFilm} />
        ) : route.view === 'watchlist' ? (
          <WatchlistView
            onOpenFilm={openFilm}
            onBrowseCatalogue={() => navigate('/browse')}
            onWatchlistChanged={handleFilmChanged}
          />
        ) : route.view === 'film' ? (
          <FilmDetailView
            key={route.slug}
            slug={route.slug}
            backLabel={entry.from === 'watchlist' ? 'Back to Watchlist' : entry.from === 'home' ? 'Back to Home' : entry.from === 'member' ? 'Back to Member' : 'Back to Browse'}
            onBack={closeFilm}
            onNavigate={navigate}
            onFilmChanged={handleFilmChanged}
          />
        ) : route.view === 'member' ? (
          <MemberView key={route.id} id={route.id} onOpenFilm={openFilm} onBrowse={() => navigate('/browse')} />
        ) : route.view === 'privacy' ? (
          <PrivacyView onOpenCookieSettings={() => setAnalyticsBanner('reopened')} />
        ) : moderating ? (
          <ModerationView onNavigate={navigate} onOpenFilm={openFilm} onReviewRemoved={handleFilmChanged} />
        ) : route.view === 'moderation' && authLoading ? (
          <div className="min-h-screen" aria-busy="true" />
        ) : route.view === 'not-found' || route.view === 'moderation' ? (
          <NotFoundView onBrowse={() => navigate('/browse')} />
        ) : (
          <CatalogueView
            films={films}
            genres={genres}
            loading={loading || searchPending}
            error={error}
            selectedGenre={selectedGenre}
            searchQuery={searchQuery}
            sortBy={sortBy}
            page={page}
            totalPages={totalPages}
            maxPage={maxPage}
            recommendations={
              user && !authLoading && page === 1 && sortBy === 'popular' && selectedGenre === 'All' &&
              !searchQuery.trim() ? (
                <Recommendations
                  key={`${user.id}:${recommendationRevision}`}
                  onOpenFilm={openFilm}
                />
              ) : null
            }
            onGenreChange={(genre) => updateQuery({ genre })}
            onSearchChange={(text) => setDraft({ entry, text })}
            onSortChange={(sort) => updateQuery({ sort })}
            onPageChange={(nextPage) => updateQuery({ page: nextPage }, { scroll: true })}
            onResetFilters={() => navigate('/browse', { scroll: false })}
            onRetry={() => void fetchCatalogue()}
            onOpenFilm={openFilm}
            onToggleWatchlist={handleToggleWatchlist}
          />
        )}
        </Suspense>
      </div>

      <footer className="border-t border-white/10 bg-[#0E1117]">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-8 pb-24 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#A1A1AA]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display text-base font-bold text-white">Cinema Gate</span>
            <a
              href="https://www.themoviedb.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center"
            >
              <img src={tmdbLogo} alt="The Movie Database (TMDB)" width="92" height="12" />
            </a>
            <p className="basis-full leading-relaxed">
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6">
            {[['Home', '/'], ['Browse', '/browse'], ['Top Rated', '/browse?sort=rating'], ['Watchlist', '/watchlist'], ['Privacy', '/privacy']].map(([label, path]) => (
              <AppLink
                key={path}
                href={path}
                onNavigate={() => navigate(path)}
                className="min-h-[44px] inline-flex items-center hover:text-white transition-colors"
              >
                {label}
              </AppLink>
            ))}
            <button
              type="button"
              onClick={() => setAnalyticsBanner('reopened')}
              className="min-h-[44px] hover:text-white transition-colors cursor-pointer"
            >
              Cookie settings
            </button>
          </div>
        </div>
      </footer>

      <Suspense fallback={null}>{authModalOpen && <AuthDialog />}</Suspense>
      <Suspense fallback={null}>{settled && <FilmChatbot genres={genres} onOpenFilm={openFilm} />}</Suspense>
      {analyticsBanner !== 'hidden' && (
        <AnalyticsBanner
          reopened={analyticsBanner === 'reopened'}
          onChoose={(choice) => {
            setAnalyticsBanner('hidden');
            void applyAnalyticsChoice(choice);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <WatchlistProvider>
          <CinemaAppShell />
        </WatchlistProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
