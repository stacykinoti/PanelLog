import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  addComment,
  addOrUpdateComicRating,
  createComicKey,
  subscribeToComments,
  subscribeToComicRatingSummary,
} from '../firebase/services';
import StarRating from './StarRating';
import './PostDetailModal.css';

function timeAgo(ts) {
  if (!ts) return '';
  const d    = ts.toDate ? ts.toDate() : new Date(ts);
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60)    return 'just now';
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function PostDetailModal({ item, onClose, onDelete }) {
  const { currentUser } = useAuth();
  const [comments, setComments] = useState([]);
  const [text, setText] = useState('');
  const [posting, setPosting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [activeReplyTarget, setActiveReplyTarget] = useState(null);
  const [expandedReplies, setExpandedReplies] = useState({});
  const [replyDrafts, setReplyDrafts] = useState({});
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [ratingPending, setRatingPending] = useState(false);
  const [ratingError, setRatingError] = useState('');
  const [communityRating, setCommunityRating] = useState({
    avgRating: null,
    ratingsCount: 0,
    myRating: 0,
  });
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const comicKey = item?.comicKey || createComicKey(item?.comicTitle, item?.issueNumber);

  // Close on Escape
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  // Subscribe to real-time comments
  useEffect(() => {
    if (!item?.id) return;
    const unsub = subscribeToComments(item.id, (data) => {
      setComments(data);
    });
    return unsub;
  }, [item?.id]);

  useEffect(() => {
    if (!comicKey) return () => {};
    const unsub = subscribeToComicRatingSummary(comicKey, (summary) => {
      setCommunityRating(summary);
    }, currentUser?.uid || null);
    return unsub;
  }, [comicKey, currentUser?.uid]);

  // Auto-scroll to bottom when new comments arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [comments.length]);

  // Focus input on open
  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 120);
  }, []);

  useEffect(() => {
    setActiveReplyTarget(null);
    setExpandedReplies({});
    setReplyDrafts({});
    setDetailsExpanded(false);
    setRatingError('');
  }, [item?.id]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim() || !currentUser) return;
    setPosting(true);
    setError('');
    try {
      await addComment(
        item.id,
        currentUser.uid,
        currentUser.displayName || 'Anonymous',
        text.trim(),
        null,
        item.uid || null
      );
      setText('');
    } catch {
      setError('Could not post comment. Please try again.');
    } finally {
      setPosting(false);
    }
  };

  const submitReply = async (rootId, replyToName = '') => {
    const draftKey = `root:${rootId}`;
    const draft = (replyDrafts[draftKey] || '').trim();
    if (!draft || !currentUser || posting) return;

    const message = replyToName && !draft.startsWith('@')
      ? `@${replyToName} ${draft}`
      : draft;

    setPosting(true);
    setError('');
    try {
      await addComment(
        item.id,
        currentUser.uid,
        currentUser.displayName || 'Anonymous',
        message,
        rootId,
        item.uid || null
      );
      setReplyDrafts((prev) => ({ ...prev, [draftKey]: '' }));
      setExpandedReplies((prev) => ({ ...prev, [rootId]: true }));
      setActiveReplyTarget(null);
    } catch {
      setError('Could not post reply. Please try again.');
    } finally {
      setPosting(false);
    }
  };

  const handleRateComic = async (nextRating) => {
    if (!currentUser || !comicKey || ratingPending) return;
    setRatingPending(true);
    setRatingError('');
    try {
      await addOrUpdateComicRating({
        comicKey,
        comicTitle: item.comicTitle,
        issueNumber: item.issueNumber,
        coverUrl: item.coverUrl || '',
        uid: currentUser.uid,
        displayName: currentUser.displayName || 'Reader',
        rating: nextRating,
      });
    } catch {
      setRatingError('Could not save your community rating right now.');
    } finally {
      setRatingPending(false);
    }
  };

  const handleDeletePost = async () => {
    if (!item?.id || !onDelete || !currentUser || currentUser.uid !== item.uid || deleting) return;
    const confirmed = window.confirm('Delete this comic log? This action cannot be undone.');
    if (!confirmed) return;

    setDeleteError('');
    setDeleting(true);
    try {
      await onDelete(item);
      onClose?.();
    } catch {
      setDeleteError('Could not delete this comic entry right now. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const commentThreads = useMemo(() => {
    const commentsById = new Map();
    comments.forEach((c) => commentsById.set(c.id, c));

    const topLevel = [];
    const repliesByRoot = new Map();
    const rootCache = new Map();

    const resolveRootId = (comment) => {
      if (rootCache.has(comment.id)) return rootCache.get(comment.id);

      const seen = new Set([comment.id]);
      let node = comment;
      let guard = 0;

      while (node?.parentId && commentsById.has(node.parentId) && guard < 32) {
        const parent = commentsById.get(node.parentId);
        if (!parent || seen.has(parent.id)) break;
        seen.add(parent.id);
        node = parent;
        guard += 1;
      }

      const rootId = node?.id || comment.id;
      rootCache.set(comment.id, rootId);
      return rootId;
    };

    comments.forEach((c) => {
      if (!c.parentId || !commentsById.has(c.parentId)) {
        topLevel.push(c);
        return;
      }

      const rootId = resolveRootId(c);
      if (rootId === c.id) {
        topLevel.push(c);
        return;
      }

      if (!repliesByRoot.has(rootId)) repliesByRoot.set(rootId, []);
      repliesByRoot.get(rootId).push(c);
    });

    const byAscDate = (a, b) => {
      const aMs = (a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt)).getTime();
      const bMs = (b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt)).getTime();
      return aMs - bMs;
    };

    topLevel.sort(byAscDate);
    repliesByRoot.forEach((rows, key) => {
      repliesByRoot.set(key, rows.sort(byAscDate));
    });

    return { topLevel, repliesByRoot };
  }, [comments]);

  if (!item) return null;

  const { displayName, uid, comicTitle, issueNumber, rating, synopsis, reflection, createdAt, coverUrl } = item;
  const canDelete = Boolean(onDelete && currentUser?.uid && currentUser.uid === uid);

  return (
    <div className="pdm-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="pdm-box pop-in" onClick={(e) => e.stopPropagation()}>
        {/* Close button */}
        <button className="pdm-close" onClick={onClose} aria-label="Close">✕</button>

        {/* ── Post section ── */}
        <div className="pdm-post">
          {/* Cover */}
          <div className="pdm-cover">
            {coverUrl
              ? <img src={coverUrl} alt={comicTitle} loading="lazy" />
              : <div className="pdm-cover-ph">{(comicTitle || '?')[0]}</div>
            }
          </div>

          <div className="pdm-meta">
            {/* Author */}
            <div className="pdm-author">
              <Link
                to={`/profile/${uid}`}
                className="pdm-username"
                onClick={onClose}
              >
                {displayName || 'Anonymous'}
              </Link>
              <span className="pdm-time">{timeAgo(createdAt)}</span>
            </div>

            {/* Title + issue */}
            <h2 className="pdm-title">{comicTitle}</h2>
            {issueNumber && (
              <span className="badge badge-accent pdm-issue">Issue #{issueNumber}</span>
            )}

            {canDelete && (
              <div className="pdm-owner-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm pdm-delete-btn"
                  onClick={handleDeletePost}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting...' : 'Delete Entry'}
                </button>
              </div>
            )}

            {(synopsis || reflection) && (
              <button
                type="button"
                className="pdm-details-toggle"
                onClick={() => setDetailsExpanded((prev) => !prev)}
              >
                {detailsExpanded ? 'Hide log details' : 'Show full log details'}
              </button>
            )}

            {!detailsExpanded && (synopsis || reflection) && (
              <p className="pdm-details-preview">
                {String(synopsis || reflection || '').slice(0, 160)}
                {String(synopsis || reflection || '').length > 160 ? '...' : ''}
              </p>
            )}

            {detailsExpanded && synopsis && (
              <p className="pdm-synopsis">{synopsis}</p>
            )}

            {/* Rating */}
            {rating > 0 && (
              <div className="pdm-rating">
                <StarRating value={rating} readOnly size="sm" />
              </div>
            )}

            {detailsExpanded && (
              <div className="pdm-community-rating">
                <div className="pdm-community-meta">
                  <strong>
                    {communityRating.avgRating ? `${communityRating.avgRating}/5` : 'No rating yet'}
                  </strong>
                  <span>
                    Community rating from {communityRating.ratingsCount} vote{communityRating.ratingsCount === 1 ? '' : 's'}
                  </span>
                </div>

                {currentUser && (
                  <div className="pdm-rate-controls">
                    <span>Your rating</span>
                    <StarRating
                      value={communityRating.myRating || 0}
                      onChange={handleRateComic}
                      size="sm"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Reflection */}
            {detailsExpanded && reflection && (
              <blockquote className="pdm-reflection">"{reflection}"</blockquote>
            )}
          </div>
        </div>

        <hr className="pdm-divider" />

        {/* ── Comments section ── */}
        <div className="pdm-comments">
          <h3 className="pdm-comments-title">
            Comments <span className="pdm-count">{comments.length}</span>
          </h3>

          <div className="pdm-comments-list">
            {comments.length === 0 ? (
              <p className="pdm-no-comments">No comments yet — be the first!</p>
            ) : (
              commentThreads.topLevel.map((comment) => {
                const replyRows = commentThreads.repliesByRoot.get(comment.id) || [];
                const replyCount = replyRows.length;
                const isExpanded = !!expandedReplies[comment.id];
                const activeOnRoot = activeReplyTarget?.anchorId === comment.id;
                const rootDraftKey = `root:${comment.id}`;

                return (
                  <div key={comment.id} className="pdm-comment-stack">
                    <div className="pdm-comment">
                      <div className="pdm-comment-avatar">
                        {(comment.displayName || '?')[0].toUpperCase()}
                      </div>
                      <div className="pdm-comment-body">
                        <div className="pdm-comment-header">
                          <Link to={`/profile/${comment.uid}`} className="pdm-comment-user" onClick={onClose}>
                            {comment.displayName || 'Anonymous'}
                          </Link>
                          <span className="pdm-comment-time">{timeAgo(comment.createdAt)}</span>
                        </div>
                        <p className="pdm-comment-text">{comment.text}</p>

                        <div className="pdm-reply-actions">
                          {currentUser && (
                            <button
                              type="button"
                              className="pdm-comment-reply-btn"
                              onClick={() => setActiveReplyTarget({
                                rootId: comment.id,
                                anchorId: comment.id,
                                replyToName: comment.displayName || 'Anonymous',
                              })}
                            >
                              Reply
                            </button>
                          )}

                          {replyCount > 0 && (
                            <button
                              type="button"
                              className="pdm-view-replies-btn"
                              onClick={() => {
                                setExpandedReplies((prev) => ({ ...prev, [comment.id]: !prev[comment.id] }));
                              }}
                            >
                              {isExpanded
                                ? 'Hide replies'
                                : `View ${replyCount} repl${replyCount === 1 ? 'y' : 'ies'}`}
                            </button>
                          )}
                        </div>

                        {activeOnRoot && currentUser && (
                          <div className="pdm-reply-row">
                            <input
                              className="pdm-reply-input"
                              type="text"
                              placeholder={`Reply to ${activeReplyTarget.replyToName || 'user'}...`}
                              value={replyDrafts[rootDraftKey] || ''}
                              onChange={(e) => {
                                const value = e.target.value;
                                setReplyDrafts((prev) => ({ ...prev, [rootDraftKey]: value }));
                              }}
                              maxLength={280}
                              disabled={posting}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => submitReply(comment.id, activeReplyTarget.replyToName || '')}
                              disabled={posting || !(replyDrafts[rootDraftKey] || '').trim()}
                            >
                              {posting ? '...' : 'Reply'}
                            </button>
                          </div>
                        )}

                        {isExpanded && replyCount > 0 && (
                          <div className="pdm-replies-wrap">
                            {replyRows.map((reply) => {
                              const activeOnReply = activeReplyTarget?.anchorId === reply.id;
                              return (
                                <div key={reply.id} className="pdm-comment pdm-comment--reply">
                                  <div className="pdm-comment-avatar">
                                    {(reply.displayName || '?')[0].toUpperCase()}
                                  </div>
                                  <div className="pdm-comment-body pdm-comment-body--reply">
                                    <div className="pdm-comment-header">
                                      <Link to={`/profile/${reply.uid}`} className="pdm-comment-user" onClick={onClose}>
                                        {reply.displayName || 'Anonymous'}
                                      </Link>
                                      <span className="pdm-comment-time">{timeAgo(reply.createdAt)}</span>
                                    </div>
                                    <p className="pdm-comment-text">{reply.text}</p>

                                    {currentUser && (
                                      <div className="pdm-reply-actions">
                                        <button
                                          type="button"
                                          className="pdm-comment-reply-btn"
                                          onClick={() => setActiveReplyTarget({
                                            rootId: comment.id,
                                            anchorId: reply.id,
                                            replyToName: reply.displayName || 'Anonymous',
                                          })}
                                        >
                                          Reply
                                        </button>
                                      </div>
                                    )}

                                    {activeOnReply && currentUser && (
                                      <div className="pdm-reply-row">
                                        <input
                                          className="pdm-reply-input"
                                          type="text"
                                          placeholder={`Reply to ${activeReplyTarget.replyToName || 'user'}...`}
                                          value={replyDrafts[rootDraftKey] || ''}
                                          onChange={(e) => {
                                            const value = e.target.value;
                                            setReplyDrafts((prev) => ({ ...prev, [rootDraftKey]: value }));
                                          }}
                                          maxLength={280}
                                          disabled={posting}
                                        />
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          onClick={() => submitReply(comment.id, activeReplyTarget.replyToName || '')}
                                          disabled={posting || !(replyDrafts[rootDraftKey] || '').trim()}
                                        >
                                          {posting ? '...' : 'Reply'}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          <div className="pdm-composer">
            {/* Comment input */}
            {currentUser ? (
              <form className="pdm-input-row" onSubmit={handleSubmit}>
                <div className="pdm-input-avatar">
                  {(currentUser.displayName || '?')[0].toUpperCase()}
                </div>
                <textarea
                  ref={inputRef}
                  className="pdm-input pdm-input--multiline"
                  placeholder="Add a comment..."
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={2}
                  maxLength={280}
                  disabled={posting}
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={posting || !text.trim()}
                >
                  {posting ? '...' : 'Post'}
                </button>
              </form>
            ) : (
              <p className="pdm-login-hint">Sign in to leave a comment.</p>
            )}

            {error && <p className="pdm-error">{error}</p>}
            {deleteError && <p className="pdm-error">{deleteError}</p>}
            {ratingError && <p className="pdm-error">{ratingError}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
