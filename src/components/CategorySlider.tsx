import { Check, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface CategorySliderProps {
  genres: string[];
  selectedGenre: string;
  onGenreChange: (genre: string) => void;
}

// A slow, time-based drift stays consistent across different refresh rates.
const DRIFT_PIXELS_PER_SECOND = 28;

export function CategorySlider({ genres, selectedGenre, onGenreChange }: CategorySliderProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const loopWidth = useRef(0);
  const resumeAt = useRef(0);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const [edges, setEdges] = useState({ start: true, end: true });
  const categories = ['All', ...genres.filter((genre) => genre !== 'All')];
  const looping = overflowing && !reducedMotion;
  const held = focused || hovered || stopped;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    const group = groupRef.current;
    if (!rail || !group) return;
    const updateEdges = () => {
      const start = rail.scrollLeft <= 1;
      const end = rail.scrollLeft >= rail.scrollWidth - rail.clientWidth - 1;
      setEdges((previous) => previous.start === start && previous.end === end ? previous : { start, end });
    };
    const update = () => {
      const styles = getComputedStyle(rail);
      const width = group.getBoundingClientRect().width;
      loopWidth.current = width + parseFloat(styles.columnGap);
      setOverflowing(width > rail.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight));
      updateEdges();
    };
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    // Font loading and changing category names can resize the content independently.
    observer.observe(group);
    rail.addEventListener('scroll', updateEdges, { passive: true });
    update();
    return () => {
      observer.disconnect();
      rail.removeEventListener('scroll', updateEdges);
    };
  }, [genres]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail || held || !looping) return;
    let frame = 0;
    let previous = 0;
    let position = rail.scrollLeft;
    let visible = true;
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    observer.observe(rail);
    const tick = (time: number) => {
      const elapsed = previous ? Math.min(time - previous, 50) : 0;
      previous = time;
      if (time >= resumeAt.current && !document.hidden && visible && loopWidth.current > 0) {
        // The second copy fills the viewport while we wrap to the identical first copy.
        position = (position + DRIFT_PIXELS_PER_SECOND * elapsed / 1000) % loopWidth.current;
        rail.scrollLeft = position;
      } else {
        position = rail.scrollLeft;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [held, looping]);

  const rest = () => { resumeAt.current = performance.now() + 4000; };

  return (
    <div className="category-slider" role="group" aria-label="Movie categories"
      onFocusCapture={(event) => setFocused(event.target.matches(':focus-visible'))}
      onPointerDownCapture={() => setFocused(false)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); rest(); }
      }}>
      <div className="flex items-center justify-between gap-4 min-h-[44px]">
        <p className="category-slider-label">Browse by category</p>
        {looping && (
          <button type="button" className="category-motion" onClick={() => setStopped((current) => !current)}
            aria-label={stopped ? 'Play category movement' : 'Pause category movement'}>
            {stopped ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            {stopped ? 'Play' : 'Pause'}
          </button>
        )}
      </div>
      <div className="category-rail" ref={railRef} data-start={!looping && edges.start} data-end={!looping && edges.end}
        onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(true); }}
        onPointerLeave={() => setHovered(false)}
        onPointerDown={rest} onWheel={rest}>
        {[false, ...(looping ? [true] : [])].map((duplicate) => (
          <div className="category-group" key={String(duplicate)} ref={duplicate ? undefined : groupRef}
            aria-hidden={duplicate || undefined}>
            {categories.map((genre) => {
              const active = selectedGenre.toLowerCase() === genre.toLowerCase();
              return (
                <button key={genre} type="button" className="category-pill" aria-pressed={active}
                  tabIndex={duplicate ? -1 : undefined}
                  onClick={() => { rest(); onGenreChange(genre); }}
                  onFocus={(event) => {
                    const rail = railRef.current;
                    if (!rail) return;
                    const button = event.currentTarget;
                    if (button.offsetLeft < rail.scrollLeft || button.offsetLeft + button.offsetWidth > rail.scrollLeft + rail.clientWidth) {
                      rail.scrollTo({ left: button.offsetLeft - (rail.clientWidth - button.offsetWidth) / 2, behavior: 'instant' });
                      rest();
                    }
                  }}>
                  {active && <Check size={14} aria-hidden="true" />}
                  {genre === 'All' ? 'All movies' : genre}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
