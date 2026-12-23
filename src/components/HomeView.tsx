import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { cataloguePath } from '../lib/routes.ts';
import type { HomeResponse } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { FilmGates, FilmGatesPlaceholder } from './FilmGates.tsx';

const TOP_RATED_PATH = cataloguePath({ genre: 'All', q: '', sort: 'rating', page: 1 });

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
        if (active) setError(err instanceof Error ? err.message : 'Unable to load the home page.');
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
    <main className="relative isolate pb-14">
      <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-8 lg:pt-10 grid gap-5 lg:grid-cols-2 lg:gap-8 lg:items-end">
        <h1 className="max-w-[7em] font-display text-[clamp(2.75rem,14.5vw,4.5rem)] lg:text-[clamp(4rem,6.6vw,6rem)] leading-[0.98] font-bold tracking-[-0.03em] text-white">
          What did you just watch?
        </h1>
        <div className="lg:pb-3">
          <p className="max-w-md lg:max-w-none text-base sm:text-lg leading-relaxed text-balance text-[#F4F4F5]">
            Find it, rate it, and read what other members thought.
          </p>
          <form
            role="search"
            className="mt-4 flex items-center gap-2 p-1.5 bg-[#0B0D11]/90 border border-white/30 rounded-xl focus-within:border-[#E5A00D] focus-within:ring-1 focus-within:ring-[#E5A00D]"
            onSubmit={(event) => {
              event.preventDefault();
              onNavigate(cataloguePath({ genre: 'All', q: search.trim(), sort: 'popular', page: 1 }));
            }}
          >
            <Search className="w-5 h-5 ml-3 shrink-0 text-[#D4D4D8] pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a film to review"
              aria-label="Find a film to review"
              className="flex-1 min-w-0 min-h-[50px] px-1 text-base sm:text-lg bg-transparent text-white placeholder:text-[#A1A1AA] outline-none"
            />
            <button
              type="submit"
              className="min-h-[50px] px-5 sm:px-7 text-base font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors cursor-pointer"
            >
              Search
            </button>
          </form>
        </div>
      </section>

      {!home && error ? (
        <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-10">
          <section role="alert" className="p-6 sm:p-8 max-w-2xl bg-[#131720] border border-white/10 rounded-xl">
            <h2 className="font-display text-2xl font-semibold text-white">Films didn’t load</h2>
            <p className="mt-2 text-sm text-[#A1A1AA]">{error}</p>
            {retry}
          </section>
        </div>
      ) : (
        // Members' reviews and ratings are on each film's own page, so the home page shows only TMDB's chart.
        <section className="pt-6">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 min-h-[44px] flex items-center justify-between gap-4">
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">Top rated on TMDB</h2>
            {home && home.topRated.length > 0 && (
              <AppLink
                href={TOP_RATED_PATH}
                onNavigate={() => onNavigate(TOP_RATED_PATH)}
                aria-label="See all top rated films"
                className="min-h-[44px] inline-flex items-center text-base font-medium text-white underline underline-offset-4 decoration-white/60 hover:decoration-white whitespace-nowrap"
              >
                See all
              </AppLink>
            )}
          </div>
          {home?.topRated.length === 0 ? (
            <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-3">
              <div role="status" className="p-6 max-w-2xl bg-[#131720] border border-white/10 rounded-xl">
                <p className="text-sm text-[#D4D4D8]">Top rated films are temporarily unavailable. Please check back in a few minutes.</p>
                {retry}
              </div>
            </div>
          ) : (
            <div className="max-w-[1648px] mx-auto px-3 lg:px-6 pt-3">
              {home ? <FilmGates films={home.topRated} onOpenFilm={onOpenFilm} /> : <FilmGatesPlaceholder />}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
