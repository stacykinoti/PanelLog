import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import StarRating from './StarRating';
import {
  createComicKey,
  subscribeToComments,
  subscribeToComicRatingSummary,
} from '../firebase/services';
import './ActivityFeedCard.css';

function timeAgo(ts) {
  if (!ts) return '';
  const d    = ts.toDate ? ts.toDate() : new Date(ts);
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60)     return 'just now';
  if (diff < 3600)   return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400)  return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function ActivityFeedCard({ item, onClick }) {
  const { id, uid, displayName, comicTitle, issueNumber, rating, synopsis, reflection, createdAt, coverUrl } = item;
  const isInteractive = typeof onClick === 'function';
  const [commentCount, setCommentCount] = useState(0);
  const [communityRating, setCommunityRating] = useState({ avgRating: null, ratingsCount: 0 });
  const comicKey = item.comicKey || createComicKey(comicTitle, issueNumber);

  // Subscribe to live comment count
  useEffect(() => {
    if (!id) return;
    const unsub = subscribeToComments(id, (comments) => setCommentCount(comments.length));
    return unsub;
  }, [id]);

  useEffect(() => {
    if (!comicKey) return () => {};
    const unsub = subscribeToComicRatingSummary(comicKey, (summary) => {
      setCommunityRating({
        avgRating: summary.avgRating,
        ratingsCount: summary.ratingsCount,
      });
    });
    return unsub;
  }, [comicKey]);

  return (
    <div
      className={`afc fade-up ${isInteractive ? 'afc--clickable' : ''}`}
      onClick={isInteractive ? onClick : undefined}
      role={isInteractive ? 'button' : 'article'}
      tabIndex={isInteractive ? 0 : -1}
      onKeyDown={(e) => {
        if (!isInteractive) return;
        if (e.key === 'Enter' || e.key === ' ') onClick?.();
      }}
      aria-label={isInteractive
        ? `Open post by ${displayName || 'Anonymous'}: ${comicTitle}`
        : `Post by ${displayName || 'Anonymous'}: ${comicTitle}`}
    >
      {/* Cover thumbnail */}
      <div className="afc__thumb">
        {coverUrl
          ? <img src={coverUrl} alt={comicTitle} loading="lazy" />
          : <div className="afc__thumb-ph">{(comicTitle || '?')[0]}</div>
        }
      </div>

      {/* Content */}
      <div className="afc__content">
        <div className="afc__top">
          {/* Username → profile link (stop propagation so click doesn't also open modal) */}
          <Link
            to={`/profile/${uid}`}
            className="afc__user"
            aria-label={`Open ${displayName || 'Anonymous'} profile`}
            onClick={(e) => e.stopPropagation()}
          >
            {displayName || 'Anonymous'}
          </Link>
          <span className="afc__action"> logged </span>
          <span className="afc__title">{comicTitle}</span>
          {issueNumber && <span className="badge badge-accent afc__issue">#{issueNumber}</span>}
          <span className="afc__time">{timeAgo(createdAt)}</span>
        </div>

        {rating > 0 && <StarRating value={rating} readOnly size="sm" />}

        {synopsis && (
          <p className="afc__synopsis">{synopsis}</p>
        )}

        {reflection && (
          <p className="afc__reflection">"{reflection}"</p>
        )}

        <div className="afc__rating-meta">
          <span className="afc__rating-pill">
            {communityRating.avgRating ? `${communityRating.avgRating}★` : 'No community rating'}
          </span>
          <span className="afc__rating-count">
            {communityRating.ratingsCount} vote{communityRating.ratingsCount === 1 ? '' : 's'}
          </span>
        </div>

        {/* Comment count chip */}
        <div className="afc__footer">
          <span className="afc__comments">
            💬 {commentCount} comment{commentCount !== 1 ? 's' : ''}
          </span>
          <span className="afc__cta">Open discussion →</span>
        </div>
      </div>
    </div>
  );
}
