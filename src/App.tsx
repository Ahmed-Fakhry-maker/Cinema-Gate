import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { CatalogueView } from './components/CatalogueView.tsx';
import { FilmDetailView } from './components/FilmDetailView.tsx';
import { FilmChatbot } from './components/FilmChatbot.tsx';
import { Header, type ActiveRoute } from './components/Header.tsx';
import { Recommendations } from './components/Recommendations.tsx';
import { WatchlistView } from './components/WatchlistView.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { api } from './lib/api.ts';
import type { FilmSummary } from './types/cinema.ts';

const SEARCH_DELAY_MS = 350;

function parseRoute(pathname: string): { view: 'catalogue' | 'watchlist' | 'film'; slug?: string } {
  if (pathname === '/watchlist') {
    return { view: 'watchlist' };
  }
  const filmMatch = pathname.match(/^\/films\/([^/]+)$/);
  if (filmMatch && filmMatch[1]) {
    try {
      return { view: 'film', slug: decodeURIComponent(filmMatch[1]) };
    } catch {
      // Malformed escape such as /films/%E0%A4: look it up as typed, which shows "Movie Unavailable".
      return { view: 'film', slug: filmMatch[1] };
    }
  }
  return { view: 'catalogue' };
}

function CinemaAppShell() {
  const { user, loading: authLoading, openAuthModal } = useAuth();
  const [pathname, setPathname] = useState(() => window.location.pathname);

  const [films, setFilms] = useState<FilmSummary[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedGenre, setSelectedGenre] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  // The query actually sent to the server, once typing pauses.
  const [appliedQuery, setAppliedQuery] = useState('');
  const searchPending = searchQuery.trim() !== appliedQuery;
  const [sortBy, setSortBy] = useState<'popular' | 'rating' | 'year' | 'title'>('popular');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [maxPage, setMaxPage] = useState(1);
  const catalogueRequest = useRef(0);
  const [topRatedHighlight, setTopRatedHighlight] = useState(false);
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
      setGenres(Array.isArray(res.genres) ? res.genres : []);
      setTotalPages(typeof res.totalPages === 'number' ? res.totalPages : 1);
      setMaxPage(res.maxPage ?? res.totalPages ?? 1);
      setPage(res.page);
    } catch (err) {
      if (requestId !== catalogueRequest.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load movies.');
    } finally {
      if (requestId === catalogueRequest.current) setLoading(false);
    }
  }, [selectedGenre, appliedQuery, sortBy, page]);

  useEffect(() => {
    if (!searchPending) return;
    const query = searchQuery.trim();
    const timer = setTimeout(() => {
      setAppliedQuery(query);
      setPage(1);
    }, query ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [searchQuery, searchPending]);

  useEffect(() => {
    if (authLoading) return;
    void fetchCatalogue();
    return () => { catalogueRequest.current++; };
  }, [fetchCatalogue, authLoading, user?.id]);

  const handleFilmChanged = () => {
    setRecommendationRevision((revision) => revision + 1);
    void fetchCatalogue();
  };

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback(
    (nextPath: string, forcedSort?: 'popular' | 'rating' | 'year' | 'title') => {
      if (forcedSort) {
        setSortBy(forcedSort);
        setPage(1);
        setTopRatedHighlight(forcedSort === 'rating');
      } else if (nextPath === '/') {
        setTopRatedHighlight(false);
      }
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, '', nextPath);
        setPathname(nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [],
  );

  const handleToggleWatchlist = useCallback(
    async (film: FilmSummary) => {
      if (!user) {
        openAuthModal('login', () => {
          void api.addToWatchlist(film.slug).then(() => {
            setRecommendationRevision((revision) => revision + 1);
            return fetchCatalogue();
          }).catch((err) => console.error('Failed to update watchlist:', err));
        });
        return;
      }

      try {
        if (film.inWatchlist) {
          await api.removeFromWatchlist(film.slug);
        } else {
          await api.addToWatchlist(film.slug);
        }
        setFilms((prev) =>
          prev.map((item) =>
            item.slug === film.slug ? { ...item, inWatchlist: !film.inWatchlist } : item,
          ),
        );
        setRecommendationRevision((revision) => revision + 1);
      } catch (err) {
        console.error('Failed to update watchlist:', err);
      }
    },
    [user, openAuthModal, fetchCatalogue],
  );

  const route = parseRoute(pathname);
  let activeNav: ActiveRoute = 'catalogue';
  if (route.view === 'watchlist') activeNav = 'watchlist';
  else if (route.view === 'film') activeNav = 'film';
  else if (topRatedHighlight) activeNav = 'top-rated';

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0D11] text-[#F4F4F5]">
      <Header activeRoute={activeNav} onNavigate={navigate} />

      <div className="flex-1">
        {route.view === 'watchlist' ? (
          <WatchlistView
            onOpenFilm={(slug) => navigate(`/films/${encodeURIComponent(slug)}`)}
            onBrowseCatalogue={() => navigate('/', 'popular')}
            onWatchlistChanged={handleFilmChanged}
          />
        ) : route.view === 'film' && route.slug ? (
          <FilmDetailView
            key={route.slug}
            slug={route.slug}
            onBack={() => navigate('/')}
            onFilmChanged={handleFilmChanged}
          />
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
                  onOpenFilm={(slug) => navigate(`/films/${encodeURIComponent(slug)}`)}
                />
              ) : null
            }
            onGenreChange={(nextGenre) => {
              setSelectedGenre(nextGenre);
              setPage(1);
            }}
            onSearchChange={setSearchQuery}
            onSortChange={(nextSort) => {
              setSortBy(nextSort);
              setPage(1);
              setTopRatedHighlight(nextSort === 'rating');
            }}
            onPageChange={(nextPage) => {
              setPage(nextPage);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onRetry={() => void fetchCatalogue()}
            onOpenFilm={(slug) => navigate(`/films/${encodeURIComponent(slug)}`)}
            onToggleWatchlist={handleToggleWatchlist}
          />
        )}
      </div>

      <footer className="border-t border-white/10 bg-[#0E1117]">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#A1A1AA]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display text-base font-bold text-white">Cinema Gate</span>
            <span aria-hidden="true">·</span>
            <span>Film data and imagery provided by TMDB</span>
          </div>
          <div className="flex items-center gap-6">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/', 'popular');
              }}
              className="hover:text-white transition-colors"
            >
              Browse
            </a>
            <a
              href="/watchlist"
              onClick={(e) => {
                e.preventDefault();
                navigate('/watchlist');
              }}
              className="hover:text-white transition-colors"
            >
              Watchlist
            </a>
          </div>
        </div>
      </footer>

      <AuthModal />
      <FilmChatbot genres={genres} onOpenFilm={(slug) => navigate(`/films/${encodeURIComponent(slug)}`)} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CinemaAppShell />
    </AuthProvider>
  );
}
