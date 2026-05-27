import StarRating from './StarRating';
import './ComicCard.css';

/** Format a Firestore Timestamp or Date as a readable string. */
function formatDate(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ComicCard({ entry, onDelete, onEdit, onOpen }) {
  const { comicTitle, issueNumber, rating, synopsis, reflection, createdAt, coverUrl } = entry;
  const isInteractive = typeof onOpen === 'function';

  const handleCardKeyDown = (event) => {
    if (!isInteractive) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen(entry);
    }
  };

  return (
    <article
      className={`comic-card pop-in ${isInteractive ? 'comic-card--interactive' : ''}`}
      role={isInteractive ? 'button' : 'article'}
      tabIndex={isInteractive ? 0 : undefined}
      onClick={isInteractive ? () => onOpen(entry) : undefined}
      onKeyDown={handleCardKeyDown}
      aria-label={isInteractive ? `Open discussion for ${comicTitle || 'comic entry'}` : undefined}
    >
      {/* Cover art (placeholder if no URL) */}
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
          <h3 className="comic-card__title">{comicTitle || 'Untitled'}</h3>
        </div>
      </div>

      {/* Body */}
      <div className="comic-card__body">
        <div className="comic-card__meta">
          <span className="comic-card__date">{formatDate(createdAt)}</span>
          {rating > 0 && (
            <StarRating value={rating} readOnly size="sm" />
          )}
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
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit(entry);
                }}
                aria-label="Edit log entry"
              >
                ✏️ Edit
              </button>
            )}
            {onDelete && (
              <button
                className="btn btn-ghost btn-sm comic-card__delete"
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(entry.id);
                }}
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
