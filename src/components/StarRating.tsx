import { Star } from 'lucide-react';
import { useId, useState } from 'react';

interface StarRatingDisplayProps {
  rating: number | null;
  /** Given for a film's average: how many members rated it. Left out for one member's rating. */
  reviewCount?: number;
  size?: 'sm' | 'md';
}

/** A rating out of 10: one star, then the number. */
export function StarRatingDisplay({ rating, reviewCount, size = 'sm' }: StarRatingDisplayProps) {
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const average = typeof reviewCount === 'number';
  const shown = rating === null ? null : average ? rating.toFixed(1) : String(rating);

  return (
    <div className="inline-flex items-center gap-2">
      <span
        className="inline-flex items-center gap-1"
        role="img"
        aria-label={shown !== null ? `${shown} out of 10` : 'Not yet rated'}
      >
        <Star
          aria-hidden="true"
          className={`${iconClass} ${shown !== null ? 'fill-[#E5A00D] text-[#E5A00D]' : 'fill-transparent text-[#71717A]'}`}
          strokeWidth={1.75}
        />
        <span aria-hidden="true" className="font-mono text-xs tabular-nums">
          <span className="text-[#F4F4F5] font-medium">{shown ?? '—'}</span>
          {shown !== null && <span className="text-[#A1A1AA]">/10</span>}
        </span>
      </span>
      {average && (
        <span className="text-xs text-[#A1A1AA] tabular-nums">
          ({reviewCount.toLocaleString('en-US')} {reviewCount === 1 ? 'rating' : 'ratings'})
        </span>
      )}
    </div>
  );
}

interface StarRatingInputProps {
  value: number;
  onChange: (rating: number) => void;
  disabled?: boolean;
}

const STARS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Ten stars. On a phone they share the width of the form; each stays 44 pixels tall. */
export function StarRatingInput({ value, onChange, disabled = false }: StarRatingInputProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const activeValue = hovered ?? value;
  const groupName = useId();

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div
        className="grid w-full max-w-[440px] grid-cols-10 sm:w-[440px]"
        role="radiogroup"
        aria-label="Your rating, from 1 to 10 stars"
        onMouseLeave={() => setHovered(null)}
      >
        {STARS.map((star) => {
          const active = star <= activeValue;
          return (
            // Real radio buttons give the arrow keys and screen readers the behaviour they expect.
            <label
              key={star}
              onMouseEnter={() => setHovered(star)}
              className="relative min-h-[44px] inline-flex items-center justify-center rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-[#E5A00D] has-[:disabled]:opacity-50 cursor-pointer"
            >
              <input
                type="radio"
                name={groupName}
                value={star}
                checked={value === star}
                disabled={disabled}
                onChange={() => onChange(star)}
                aria-label={`${star} ${star === 1 ? 'star' : 'stars'}`}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
              <Star
                aria-hidden="true"
                className={`w-5 h-5 sm:w-6 sm:h-6 transition-colors duration-150 ${
                  active ? 'fill-[#E5A00D] text-[#E5A00D]' : 'fill-transparent text-[#71717A]'
                }`}
                strokeWidth={1.75}
              />
            </label>
          );
        })}
      </div>
      <span className="font-mono text-sm text-[#A1A1AA] tabular-nums" aria-live="polite">
        {value > 0 ? `${value} / 10` : 'Select rating'}
      </span>
    </div>
  );
}
