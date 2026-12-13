import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import type { FilmRecommendation } from '../types/cinema.ts';
import { filmPath } from '../lib/routes.ts';
import { AppLink } from './AppLink.tsx';
import { FilmPoster } from './FilmPoster.tsx';

export function Recommendations({ onOpenFilm }: { onOpenFilm: (slug: string) => void }) {
  const [movies, setMovies] = useState<FilmRecommendation[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void api.getRecommendations(controller.signal)
      .then(({ recommendations }) => {
        if (!controller.signal.aborted) setMovies(recommendations);
      })
      .catch(() => {
        // Recommendations are optional; the main catalogue remains available.
      });
    return () => controller.abort();
  }, []);

  if (!movies.length) return null;

  return (
    <section aria-labelledby="for-you-title" className="mb-8 pb-6 border-b border-white/10">
      <h2 id="for-you-title" className="font-display text-2xl sm:text-3xl font-semibold text-white">
        For You
      </h2>
      <ul className="mt-4 grid grid-flow-col auto-cols-[8rem] sm:auto-cols-[10rem] gap-4 overflow-x-auto px-1 py-1">
        {movies.map((film) => (
          <li key={film.tmdbId}>
            <AppLink
              href={filmPath(String(film.tmdbId))}
              onNavigate={() => onOpenFilm(String(film.tmdbId))}
              className="group block w-full rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A00D]"
            >
              <FilmPoster posterUrl={film.posterUrl} title={film.title} releaseYear={film.releaseYear} />
              <span className="mt-2 block font-semibold text-white group-hover:text-[#E5A00D]">{film.title}</span>
              <span className="mt-1 block text-xs text-[#A1A1AA]">{film.reason}</span>
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
