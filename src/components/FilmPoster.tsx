import { Film } from 'lucide-react';
import { useEffect, useState } from 'react';
import { tmdbImage } from '../lib/images.ts';

interface FilmPosterProps {
  posterUrl: string;
  title: string;
  releaseYear: number;
  className?: string;
  /** The main poster of a page: loaded at once and in full size. */
  large?: boolean;
  /** A thumbnail beside text: downloaded small, with no title on the placeholder. */
  small?: boolean;
}

export function FilmPoster({ posterUrl, title, releaseYear, className = '', large = false, small = false }: FilmPosterProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [posterUrl]);

  if (small) {
    return (
      <div className="aspect-[2/3] w-full overflow-hidden rounded-md bg-[#1A1F2B] border border-white/10 group-hover:border-[#E5A00D] transition-colors flex items-center justify-center">
        {failed || !posterUrl ? (
          <Film className="w-4 h-4 text-[#71717A]" strokeWidth={1.5} />
        ) : (
          <img
            src={tmdbImage(posterUrl, 'w185')}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="w-full h-full object-cover"
          />
        )}
      </div>
    );
  }

  if (failed || !posterUrl) {
    return (
      <div
        className={`aspect-[2/3] w-full rounded-xl bg-gradient-to-b from-[#1A1F2B] to-[#11141C] border border-white/10 group-hover:border-[#E5A00D] transition-colors duration-200 flex flex-col items-center justify-center p-6 text-center select-none ${className}`}
        role="img"
        aria-label={`${title} (${releaseYear || 'TBA'}) poster unavailable`}
      >
        <Film className="w-8 h-8 text-[#71717A] mb-3" strokeWidth={1.5} />
        <span className="font-display text-base font-semibold text-[#F4F4F5] leading-snug line-clamp-3">
          {title}
        </span>
        {releaseYear > 0 && (
          <span className="font-mono text-xs text-[#A1A1AA] mt-1.5 tabular-nums">{releaseYear}</span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#131720] border border-white/10 group-hover:border-[#E5A00D] transition-colors duration-200 shadow-lg shadow-black/40 ${className}`}
    >
      <picture>
        {/* Phones show posters about 170px wide, so 342px stays sharp at half the download. */}
        {!large && <source media="(max-width: 639px)" srcSet={tmdbImage(posterUrl, 'w342')} />}
        <img
          srcSet={large ? undefined : `${tmdbImage(posterUrl, 'w342')} 342w, ${tmdbImage(posterUrl, 'w500')} 500w`}
          sizes={large ? undefined : '260px'}
          src={posterUrl}
          alt={`${title}${releaseYear > 0 ? ` (${releaseYear})` : ''} movie poster`}
          loading={large ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
        />
      </picture>
    </div>
  );
}
