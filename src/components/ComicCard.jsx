import { useState } from 'react';
import { Link } from 'react-router-dom';
import StarRating from './StarRating';
import './ComicCard.css';

function formatDate(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ComicCard({ entry, onDelete, onEdit, onOpen, variant }) {
  const { comicTitle, issueNumber, rating, synopsis, reflection, createdAt, coverUrl, genre, publishYear } = entry;
  const isRow         = variant === 'row';
  const isInteractive = typeof onOpen === 'function';
  const [expanded, setExpanded] = useState(false);

  const hasExpandable = isRow && (synopsis || reflection);

  const handleCardKeyDown = (event) => {
    if (!isInteractive) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen(entry);
    }
  };

  const sharedProps = {
    role:         isInteractive ? 'button' : 'article',
    tabIndex:     isInteractive ? 0 : undefined,
    onClick:      isInteractive ? () => onOpen(entry) : undefined,
    onKeyDown:    handleCardKeyDown,
    'aria-label': isInteractive ? `Open discussion for ${comicTitle || 'comic entry'}` : undefined,
  };

  /* ── Row layout (Letterboxd-style) ───────────────────────────────────── */
  if (isRow) {
    return (
      <article
        className={`comic-card comic-card--row pop-in ${isInteractive ? 'comic-card--interactive' : ''}`}
        {...sharedProps}
      >
        {/* Left: portrait cover */}
        <div className="comic-card__cover comic-card__cover--portrait">
          {coverUrl ? (
            <img src={coverUrl} alt={`${comicTitle} cover`} loading="lazy" />
          ) : (
            <div className="comic-card__cover-placeholder">
              <span>{(comicTitle || '?')[0].toUpperCase()}</span>
            </div>
          )}
        </div>

        {/* Right: details */}
        <div className="comic-card__body">
          <div className="comic-card__row-head">
            <div className="comic-card__title-group">
              <h3 className="comic-card__title comic-card__title--dark">{comicTitle || 'Untitled'}</h3>
              {issueNumber && (
                <span className="comic-card__issue-badge">#{issueNumber}</span>
              )}
              {publishYear && <span className="comic-card__year">{publishYear}</span>}
            </div>
            <div className="comic-card__meta">
              <span className="comic-card__date">{formatDate(createdAt)}</span>
              {genre && <span className="badge badge-accent">{genre}</span>}
            </div>
          </div>

          {rating > 0 && <StarRating value={rating} readOnly size="sm" />}

          {synopsis && (
            <p className={`comic-card__synopsis ${!expanded ? 'comic-card__synopsis--clamped' : ''}`}>
              {synopsis}
            </p>
          )}

          {reflection && (
            <p className={`comic-card__reflection ${!expanded ? 'comic-card__reflection--clamped' : ''}`}>
              "{reflection}"
            </p>
          )}

          {hasExpandable && (
            <button
              className="comic-card__read-more"
              onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}
              type="button"
            >
              {expanded ? 'Show less ↑' : 'Read more ↓'}
            </button>
          )}

          {(onEdit || onDelete) && (
            <div className="comic-card__actions">
              {onEdit && (
                <button
                  className="btn btn-ghost btn-sm comic-card__edit"
                  onClick={(e) => { e.stopPropagation(); onEdit(entry); }}
                  aria-label="Edit log entry"
                >
                  ✏️ Edit
                </button>
              )}
              {onDelete && (
                <button
                  className="btn btn-ghost btn-sm comic-card__delete"
                  onClick={(e) => { e.stopPropagation(); onDelete(entry.id); }}
                  aria-label="Delete log entry"
                >
                  Remove
                </button>
              )}
            </div>
          )}
        </div>
      </article>
    );
  }

  /* ── Default grid card layout ────────────────────────────────────────── */
  return (
    <article
      className={`comic-card pop-in ${isInteractive ? 'comic-card--interactive' : ''}`}
      {...sharedProps}
    >
      <div className="comic-card__cover">
        {coverUrl ? (
          <img src={coverUrl} alt={`${comicTitle} cover`} loading="lazy" />
        ) : (
          <div className="comic-card__cover-placeholder">
            <span>{(comicTitle || '?')[0].toUpperCase()}</span>
          </div>
        )}
        <div className="comic-card__cover-info">
          {issueNumber && (
            <span className="comic-card__issue-badge">#{issueNumber}</span>
          )}
          <h3 className="comic-card__title">
            {comicTitle
              ? <Link to={`/comic/${encodeURIComponent(comicTitle)}`} className="comic-card__title-link" onClick={(e) => e.stopPropagation()}>{comicTitle}</Link>
              : 'Untitled'
            }
          </h3>
        </div>
      </div>

      <div className="comic-card__body">
        <div className="comic-card__meta">
          <span className="comic-card__date">{formatDate(createdAt)}</span>
          {publishYear && <span className="comic-card__year">{publishYear}</span>}
          {rating > 0 && <StarRating value={rating} readOnly size="sm" />}
        </div>

        {synopsis && (
          <p className="comic-card__synopsis">{synopsis}</p>
        )}
        {reflection && (
          <p className="comic-card__reflection">"{reflection}"</p>
        )}

        {(onEdit || onDelete) && (
          <div className="comic-card__actions">
            {onEdit && (
              <button
                className="btn btn-ghost btn-sm comic-card__edit"
                onClick={(e) => { e.stopPropagation(); onEdit(entry); }}
                aria-label="Edit log entry"
              >
                ✏️ Edit
              </button>
            )}
            {onDelete && (
              <button
                className="btn btn-ghost btn-sm comic-card__delete"
                onClick={(e) => { e.stopPropagation(); onDelete(entry.id); }}
                aria-label="Delete log entry"
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
