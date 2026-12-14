import { Star } from 'lucide-react';
import { useId, useState } from 'react';

interface StarRatingDisplayProps {
  rating: number | null;
  reviewCount?: number;
  size?: 'sm' | 'md';
}

export function StarRatingDisplay({ rating, reviewCount, size = 'sm' }: StarRatingDisplayProps) {
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const filledCount = rating !== null ? Math.round(rating) : 0;

  return (
    <div className="inline-flex items-center gap-2">
      <div
        className="inline-flex items-center gap-0.5"
        role="img"
        aria-label={rating !== null ? `${rating} out of 5 stars` : 'Not yet reviewed'}
      >
        {[1, 2, 3, 4, 5].map((value) => (
          <Star
            key={value}
            className={`${iconClass} ${
              value <= filledCount ? 'fill-[#E5A00D] text-[#E5A00D]' : 'fill-transparent text-[#71717A]'
            }`}
            strokeWidth={1.75}
          />
        ))}
      </div>
      <span className="font-mono text-xs text-[#F4F4F5] tabular-nums font-medium">
        {rating !== null ? rating.toFixed(1) : '—'}
      </span>
      {typeof reviewCount === 'number' && (
        <span className="text-xs text-[#A1A1AA] tabular-nums">
          ({reviewCount} {reviewCount === 1 ? 'review' : 'reviews'})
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

export function StarRatingInput({ value, onChange, disabled = false }: StarRatingInputProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const activeValue = hovered ?? value;
  const groupName = useId();

  return (
    <div
      className="inline-flex items-center gap-1"
      role="radiogroup"
      aria-label="Select film rating from 1 to 5 stars"
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const active = star <= activeValue;
        return (
          // Real radio buttons give the arrow keys and screen readers the behaviour they expect.
          <label
            key={star}
            onMouseEnter={() => setHovered(star)}
            onMouseLeave={() => setHovered(null)}
            className="relative min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#E5A00D] has-[:disabled]:opacity-50 cursor-pointer"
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
              className={`w-6 h-6 transition-colors duration-150 ${
                active ? 'fill-[#E5A00D] text-[#E5A00D]' : 'fill-transparent text-[#71717A]'
              }`}
              strokeWidth={1.75}
            />
          </label>
        );
      })}
      <span className="ml-2 font-mono text-sm text-[#A1A1AA] tabular-nums">
        {value > 0 ? `${value} / 5` : 'Select rating'}
      </span>
    </div>
  );
}
