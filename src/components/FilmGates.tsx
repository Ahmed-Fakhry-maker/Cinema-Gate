import { Star } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { tmdbImage } from '../lib/images.ts';
import { filmPath } from '../lib/routes.ts';
import type { HomeResponse } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';

type GateFilm = HomeResponse['topRated'][number];

const HOVER_DELAY_MS = 100;
// The same width as in index.css, where the gates stand side by side.
const SIDE_BY_SIDE = '(min-width: 1024px)';

// The gate last opened, so Back from a film returns to it. Loading the site starts at the first film.
let lastOpenId: number | null = null;

const gateCount = (count: number) => ({ '--closed-gates': count - 1 }) as CSSProperties;

interface FilmGatesProps {
  films: GateFilm[];
  onOpenFilm: (slug: string) => void;
}

/** A ranked list of films as gates. One is always open, and its still lights the page. */
export function FilmGates({ films, onOpenFilm }: FilmGatesProps) {
  const [openId, setOpenId] = useState(lastOpenId);
  const openIndex = Math.max(0, films.findIndex((film) => film.tmdbId === openId));

  const open = (id: number) => {
    lastOpenId = id;
    setOpenId(id);
  };

  return (
    <>
      <GateLight films={films} openIndex={openIndex} />
      <div className="gates">
        <ol className="gates-list" style={gateCount(films.length)}>
          {films.map((film, index) => (
            <Gate
              key={film.tmdbId}
              film={film}
              rank={index + 1}
              open={index === openIndex}
              onOpen={() => open(film.tmdbId)}
              onOpenFilm={onOpenFilm}
            />
          ))}
        </ol>
      </div>
    </>
  );
}

/** Takes the same space as the gates, so the page doesn't move when they arrive. */
export function FilmGatesPlaceholder({ count = 10 }: { count?: number }) {
  return (
    <div className="gates animate-pulse" role="status" aria-label="Loading top rated films">
      <div className="gates-list" style={gateCount(count)}>
        {Array.from({ length: count }, (_, index) => <div key={index} className="gate" data-open={index === 0} />)}
      </div>
    </div>
  );
}

function Gate({ film, rank, open, onOpen, onOpenFilm }: {
  film: GateFilm; rank: number; open: boolean; onOpen: () => void; onOpenFilm: (slug: string) => void;
}) {
  const panelId = useId();
  const gate = useRef<HTMLLIElement>(null);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopHover = () => {
    clearTimeout(hover.current);
    hover.current = undefined;
  };
  useEffect(() => stopHover, []);

  // Only a moving mouse counts: gates also pass under a still one when the page scrolls or another gate opens.
  // Stacked gates open by clicking, because opening one there moves the others up or down.
  const handlePointerMove = (event: PointerEvent) => {
    if (open || hover.current !== undefined || event.pointerType !== 'mouse' || !window.matchMedia(SIDE_BY_SIDE).matches) return;
    hover.current = setTimeout(() => {
      hover.current = undefined;
      onOpen();
    }, HOVER_DELAY_MS);
  };

  const facts = [
    film.tmdbVoteCount > 0 && `${film.tmdbVoteCount.toLocaleString('en-US')} votes on TMDB`,
    film.releaseYear > 0 && `released ${film.releaseYear}`,
  ].filter(Boolean).join(', ');

  return (
    <li
      ref={gate}
      className="gate"
      data-open={open}
      onPointerMove={handlePointerMove}
      onPointerLeave={stopHover}
      onTransitionEnd={(event) => {
        // On phones the gate above closes as this one opens, which can carry it off the top of the screen.
        if (open && event.target === gate.current && event.propertyName === 'height') gate.current.scrollIntoView({ block: 'nearest' });
      }}
    >
      <GateStill film={film} open={open} first={rank === 1} />
      <button
        type="button"
        className="gate-button"
        aria-label={`${rank}. ${film.title}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-disabled={open}
        onClick={() => {
          stopHover();
          if (!open) onOpen();
        }}
      >
        <span className="gate-rank">{rank}</span>
        <span className="gate-name">{film.title}</span>
      </button>
      <div id={panelId} className="gate-panel" inert={!open}>
        <span className="gate-panel-rank" aria-hidden="true">{rank}</span>
        <div className="gate-panel-text">
          <h3 className="gate-title">
            <AppLink href={filmPath(film.slug)} onNavigate={() => onOpenFilm(film.slug)} className="gate-title-link">
              {film.title}
            </AppLink>
          </h3>
          <p className="gate-facts">
            {film.tmdbRating !== null && (
              <span className="gate-rating">
                <Star className="w-4 h-4 fill-[#E5A00D] text-[#E5A00D]" aria-hidden="true" />
                {film.tmdbRating.toFixed(1)}
              </span>
            )}
            {facts}
          </p>
          <AppLink
            href={filmPath(film.slug)}
            onNavigate={() => onOpenFilm(film.slug)}
            aria-label={`Rate this film: ${film.title}`}
            className="gate-rate"
          >
            Rate this film
          </AppLink>
        </div>
      </div>
    </li>
  );
}

/** The film's still, else its poster, else nothing, which leaves the plain dark gate. */
function GateStill({ film, open, first }: { film: GateFilm; open: boolean; first: boolean }) {
  const [failed, setFailed] = useState<string[]>([]);
  // Full size only once it has been open, and kept from then on, so closing doesn't download again.
  const full = useRef(open);
  if (open) full.current = true;

  const still = film.backdropUrl && !failed.includes(film.backdropUrl) ? film.backdropUrl : null;
  const picture = still ?? (film.posterUrl && !failed.includes(film.posterUrl) ? film.posterUrl : null);
  if (!picture) return null;

  return (
    <picture key={picture}>
      {still && <source media="(max-width: 767px)" srcSet={tmdbImage(still, 'w780')} />}
      <img
        src={still && !full.current ? tmdbImage(still, 'w780') : picture}
        alt=""
        loading={first ? 'eager' : 'lazy'}
        fetchPriority={first ? 'high' : 'auto'}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed((urls) => [...urls, picture])}
        className="gate-still"
      />
    </picture>
  );
}

/**
 * The open film's still, blurred behind the page. Decoration only. It fills the nearest positioned parent,
 * which is the home page itself.
 */
function GateLight({ films, openIndex }: { films: GateFilm[]; openIndex: number }) {
  // Films stay once shown, so one can fade out while the next fades in.
  const shown = useRef(new Set<number>());
  shown.current.add(films[openIndex].tmdbId);

  return (
    <div className="gate-light" aria-hidden="true">
      {films.map((film, index) => {
        const url = film.backdropUrl || film.posterUrl;
        return url && shown.current.has(film.tmdbId) && (
          <LightLayer key={film.tmdbId} url={tmdbImage(url, film.backdropUrl ? 'w300' : 'w185')} on={index === openIndex} />
        );
      })}
    </div>
  );
}

function LightLayer({ url, on }: { url: string; on: boolean }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <img
      src={url}
      alt=""
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      data-on={on && loaded}
      className="gate-light-layer"
    />
  );
}
