import { Check, ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface CategorySliderProps {
  genres: string[];
  selectedGenre: string;
  onGenreChange: (genre: string) => void;
}

// A slow, time-based drift stays consistent across different refresh rates.
const DRIFT_PIXELS_PER_SECOND = 14;

export function CategorySlider({ genres, selectedGenre, onGenreChange }: CategorySliderProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const resumeAt = useRef(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [edges, setEdges] = useState({ start: true, end: true });
  const overflowing = !edges.start || !edges.end;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      const start = rail.scrollLeft <= 1;
      const end = rail.scrollLeft >= rail.scrollWidth - rail.clientWidth - 1;
      setEdges((previous) => previous.start === start && previous.end === end ? previous : { start, end });
    };
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    // Font loading and changing category names can resize the content independently.
    for (const child of rail.children) observer.observe(child);
    rail.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      rail.removeEventListener('scroll', update);
    };
  }, [genres]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || paused || hovered || focused || reducedMotion || !overflowing) return;
    let frame = 0;
    let previous = 0;
    let direction = 1;
    let position = rail.scrollLeft;
    const tick = (time: number) => {
      const elapsed = previous ? Math.min(time - previous, 50) : 0;
      previous = time;
      if (time >= resumeAt.current && !document.hidden) {
        const limit = rail.scrollWidth - rail.clientWidth;
        position = Math.max(0, Math.min(limit, position + direction * DRIFT_PIXELS_PER_SECOND * elapsed / 1000));
        rail.scrollLeft = position;
        if (position >= limit || position <= 0) {
          direction *= -1;
          resumeAt.current = time + 1800;
        }
      } else {
        position = rail.scrollLeft;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paused, hovered, focused, reducedMotion, overflowing]);

  const rest = () => { resumeAt.current = performance.now() + 4000; };
  const move = (direction: number) => {
    const rail = railRef.current;
    if (!rail) return;
    rest();
    rail.scrollBy({ left: direction * rail.clientWidth * 0.65, behavior: reducedMotion ? 'instant' : 'smooth' });
  };

  return (
    <div className="category-slider" role="group" aria-label="Movie categories"
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={() => { setHovered(false); rest(); }}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); rest(); }
      }}>
      <div className="category-slider-header">
        <span className="category-slider-label">Browse by category</span>
        {overflowing && (
          <div className="category-slider-controls">
            {!reducedMotion && (
              <button type="button" className="category-motion" onClick={() => setPaused(!paused)}
                aria-label={paused ? 'Resume category movement' : 'Pause category movement'} aria-pressed={paused}>
                {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                <span>{paused ? 'Resume' : 'Pause'}</span>
              </button>
            )}
            <button type="button" className="category-arrow" aria-label="Previous categories" disabled={edges.start} onClick={() => move(-1)}>
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" className="category-arrow" aria-label="Next categories" disabled={edges.end} onClick={() => move(1)}>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div className="category-rail" ref={railRef} data-start={edges.start} data-end={edges.end}
        onPointerDown={rest} onWheel={rest}>
        {['All', ...genres.filter((genre) => genre !== 'All')].map((genre) => {
          const active = selectedGenre.toLowerCase() === genre.toLowerCase();
          return (
            <button key={genre} type="button" className="category-pill" aria-pressed={active}
              onClick={() => { rest(); onGenreChange(genre); }}
              onFocus={(event) => {
                const rail = railRef.current;
                if (!rail) return;
                const button = event.currentTarget;
                if (button.offsetLeft < rail.scrollLeft || button.offsetLeft + button.offsetWidth > rail.scrollLeft + rail.clientWidth) {
                  rail.scrollTo({ left: button.offsetLeft - (rail.clientWidth - button.offsetWidth) / 2, behavior: 'instant' });
                }
              }}>
              {active && <Check size={14} aria-hidden="true" />}
              {genre === 'All' ? 'All movies' : genre}
            </button>
          );
        })}
      </div>
    </div>
  );
}
