import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { getPublicReadLists, likeReadList, unlikeReadList } from '../firebase/services';
import './DiscoverListsPage.css';

const PAGE_SIZE = 12;

function getInitials(name) {
  const label = String(name || 'Reader').trim();
  const parts = label.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'R';
}

function formatDate(value) {
  if (!value) return '';
  const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function DiscoverListsPage() {
  const { currentUser } = useAuth();
  const [lists, setLists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sortBy, setSortBy] = useState('likes');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [liking, setLiking] = useState({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    getPublicReadLists({ limitCount: 100 })
      .then((rows) => { if (active) setLists(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (active) setError('Could not load public lists right now.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const sorted = [...lists].sort((a, b) => {
    if (sortBy === 'likes') return (Number(b.likes) || 0) - (Number(a.likes) || 0);
    const da = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
    const db_ = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
    return db_ - da;
  });

  const visible = sorted.slice(0, visibleCount);

  const handleLike = async (list) => {
    if (!currentUser) return;
    const uid = currentUser.uid;
    const alreadyLiked = Array.isArray(list.likedBy) && list.likedBy.includes(uid);
    setLiking((prev) => ({ ...prev, [list.id]: true }));

    // Optimistic update
    setLists((prev) => prev.map((l) => {
      if (l.id !== list.id) return l;
      const likedBy = alreadyLiked
        ? (l.likedBy || []).filter((id) => id !== uid)
        : [...(l.likedBy || []), uid];
      return { ...l, likedBy, likes: Math.max(0, (Number(l.likes) || 0) + (alreadyLiked ? -1 : 1)) };
    }));

    try {
      if (alreadyLiked) {
        await unlikeReadList(list.id, uid);
      } else {
        await likeReadList(list.id, uid);
      }
    } catch {
      // Revert optimistic update on failure
      setLists((prev) => prev.map((l) => {
        if (l.id !== list.id) return l;
        const likedBy = alreadyLiked
          ? [...(l.likedBy || []), uid]
          : (l.likedBy || []).filter((id) => id !== uid);
        return { ...l, likedBy, likes: Math.max(0, (Number(l.likes) || 0) + (alreadyLiked ? 1 : -1)) };
      }));
    } finally {
      setLiking((prev) => { const n = { ...prev }; delete n[list.id]; return n; });
    }
  };

  return (
    <div className="dlists-page container">
      <header className="dlists-header fade-up">
        <div>
          <h1 className="section-title">Discover Lists</h1>
          <p className="section-subtitle">
            Browse public reading lists from the community — like the ones that inspire you.
          </p>
        </div>
        <Link to="/readlists" className="btn btn-ghost">My Lists</Link>
      </header>

      <div className="dlists-controls fade-up">
        <span className="dlists-count">{lists.length} public lists</span>
        <div className="dlists-sort">
          <span>Sort by</span>
          <button
            type="button"
            className={`dlists-sort-btn ${sortBy === 'likes' ? 'dlists-sort-btn--active' : ''}`}
            onClick={() => setSortBy('likes')}
          >
            Most liked
          </button>
          <button
            type="button"
            className={`dlists-sort-btn ${sortBy === 'recent' ? 'dlists-sort-btn--active' : ''}`}
            onClick={() => setSortBy('recent')}
          >
            Most recent
          </button>
        </div>
      </div>

      {loading && <div className="spinner" style={{ marginTop: '2rem' }} />}
      {!loading && error && <div className="alert alert-error fade-up">{error}</div>}
      {!loading && !error && lists.length === 0 && (
        <div className="empty-state card fade-up">
          <div className="empty-icon">📋</div>
          <h3>No public lists yet</h3>
          <p>Be the first to publish a reading list.</p>
          <Link to="/readlists" className="btn btn-primary">Create a List</Link>
        </div>
      )}

      {!loading && visible.length > 0 && (
        <section className="dlists-grid fade-up">
          {visible.map((list) => {
            const totalItems = (list.items || []).length;
            const completedItems = (list.items || []).filter((i) => i.completed).length;
            const likeCount = Number(list.likes) || 0;
            const isLiked = Array.isArray(list.likedBy) && currentUser && list.likedBy.includes(currentUser.uid);
            const isOwn = currentUser?.uid === list.uid;
            const isLiking = liking[list.id];

            return (
              <article key={list.id} className="card dlist-card">
                <div className="dlist-card__head">
                  <h3 className="dlist-card__name">{list.name}</h3>
                  {totalItems > 0 && (
                    <span className="badge badge-blue">{totalItems} comics</span>
                  )}
                </div>

                <div className="dlist-card__creator">
                  <div className="dlist-card__avatar">{getInitials(list.displayName)}</div>
                  <div>
                    <Link to={`/profile/${list.uid}`} className="dlist-card__creator-name">
                      {list.displayName || 'Reader'}
                    </Link>
                    <p className="dlist-card__date">{formatDate(list.createdAt)}</p>
                  </div>
                </div>

                {list.description && (
                  <p className="dlist-card__desc">{list.description}</p>
                )}

                {totalItems > 0 && (
                  <ul className="dlist-card__items">
                    {(list.items || []).slice(0, 4).map((item, idx) => (
                      <li key={idx} className="dlist-card__item">
                        <span className="dlist-card__item-dot" />
                        <span>{item.comicTitle}{item.issueNumber ? ` #${item.issueNumber}` : ''}</span>
                        {item.note && <span className="dlist-card__item-note"> — {item.note}</span>}
                      </li>
                    ))}
                    {totalItems > 4 && (
                      <li className="dlist-card__item dlist-card__item--more">
                        +{totalItems - 4} more
                      </li>
                    )}
                  </ul>
                )}

                {totalItems > 0 && (
                  <div className="dlist-card__progress">
                    <div className="dlist-card__progress-bar">
                      <div
                        className="dlist-card__progress-fill"
                        style={{ width: `${totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0}%` }}
                      />
                    </div>
                    <span className="dlist-card__progress-label">{completedItems}/{totalItems} read</span>
                  </div>
                )}

                <div className="dlist-card__footer">
                  <button
                    type="button"
                    className={`dlist-like-btn ${isLiked ? 'dlist-like-btn--liked' : ''}`}
                    onClick={() => handleLike(list)}
                    disabled={isOwn || isLiking}
                    title={isOwn ? "You can't like your own list" : isLiked ? 'Unlike' : 'Like this list'}
                  >
                    {isLiked ? '♥' : '♡'} {likeCount}
                  </button>
                  {isOwn && (
                    <Link to="/readlists" className="btn btn-ghost btn-sm">Edit</Link>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {!loading && sorted.length > visibleCount && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
          >
            Load more lists
          </button>
        </div>
      )}
    </div>
  );
}
