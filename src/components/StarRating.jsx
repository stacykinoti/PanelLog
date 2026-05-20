import { useState } from 'react';
import './StarRating.css';

export default function StarRating({ value = 0, onChange, readOnly = false, size = 'md' }) {
  const [hovered, setHovered] = useState(0);
  const active = hovered || value;

  if (readOnly) {
    return (
      <span className={`star-rating star-rating--${size}`} aria-label={`Rating: ${value} of 5`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={n <= value ? 'star star--filled' : 'star star--empty'}>
            ★
          </span>
        ))}
      </span>
    );
  }

  return (
    <span
      className={`star-rating star-rating--${size} star-rating--interactive`}
      role="radiogroup"
      aria-label="Rate this comic"
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={n === value}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={n <= active ? 'star star--filled' : 'star star--empty'}
          onMouseEnter={() => setHovered(n)}
          onMouseLeave={() => setHovered(0)}
          onClick={() => onChange && onChange(n)}
        >
          ★
        </button>
      ))}
    </span>
  );
}
