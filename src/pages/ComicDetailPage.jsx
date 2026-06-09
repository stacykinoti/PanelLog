import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  createComicKey,
  subscribeToComicRatingSummary,
  getCommunityLogsForTitle,
  addToPullList,
} from '../firebase/services';
import StarRating from '../components/StarRating';
import './ComicDetailPage.css';

function timeAgo(value) {
  if (!value) return '';
  const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60)    return 'just now';
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function ComicDetailPage({ onQuickLog }) {
  const { title: encodedTitle } = useParams();
  const { currentUser }         = useAuth();
  const navigate                = useNavigate();

  const comicTitle = decodeURIComponent(encodedTitle || '');
  const comicKey   = createComicKey(comicTitle);

  const [coverUrl, setCoverUrl]       = useState('');
  const [description, setDescription] = useState('');
  const [metaLoading, setMetaLoading] = useState(true);
  const [ratingSummary, setRatingSummary] = useState({ ratingsCount: 0, avgRating: null });
  const [communityLogs, setCommunityLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [addedToPull, setAddedToPull] = useState(false);
  const [expandedLogs, setExpandedLogs] = useState({});

  // Open Library metadata
  useEffect(() => {
    if (!comicTitle) return;
    setMetaLoading(true);
    const ctrl = new AbortController();
    fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(comicTitle)}&fields=key,title,cover_i,first_sentence&limit=1`,
      { signal: ctrl.signal }
    )
      .then((r) => r.json())
      .then((data) => {
        const doc = data.docs?.[0];
        if (!doc) return;
        if (doc.cover_i) setCoverUrl(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`);
        const sentence = doc.first_sentence?.value || doc.first_sentence || '';
        if (sentence) setDescription(String(sentence).slice(0, 400));
      })
      .catch(() => {})
      .finally(() => setMetaLoading(false));
    return () => ctrl.abort();
  }, [comicTitle]);

  // Real-time community rating summary
  useEffect(() => {
    if (!comicKey) return;
    return subscribeToComicRatingSummary(comicKey, setRatingSummary, currentUser?.uid);
  }, [comicKey, currentUser?.uid]);

  // Community logs for this title
  useEffect(() => {
    if (!comicTitle) return;
    setLogsLoading(true);
    getCommunityLogsForTitle(comicTitle, 20)
      .then(setCommunityLogs)
      .finally(() => setLogsLoading(false));
  }, [comicTitle]);

  const handleAddToPull = async () => {
    if (!currentUser) { navigate('/login'); return; }
    try {
      await addToPullList(currentUser.uid, { comicTitle, coverUrl, issueNumber: '', note: '' });
      setAddedToPull(true);
    } catch { /* silent */ }
  };

  const toggleExpand = (id) =>
    setExpandedLogs((p) => ({ ...p, [id]: !p[id] }));

  if (!comicTitle) return null;

  return (
    <div className="container comic-detail-page fade-up">
      <button type="button" className="btn btn-ghost btn-sm comic-detail-back" onClick={() => navigate(-1)}>
        ← Back
      </button>

      {/* ── Hero ── */}
      <section className="comic-detail-hero">
        <div className="comic-detail-cover">
          {metaLoading ? (
            <div className="comic-detail-cover__ph" />
          ) : coverUrl ? (
            <img src={coverUrl} alt={comicTitle} />
          ) : (
            <div className="comic-detail-cover__ph">
              <span>{comicTitle[0]?.toUpperCase()}</span>
            </div>
          )}
        </div>

        <div className="comic-detail-meta">
          <h1 className="comic-detail-title">{comicTitle}</h1>

          {ratingSummary.ratingsCount > 0 && (
            <div className="comic-detail-rating">
              <StarRating value={ratingSummary.avgRating || 0} readOnly size="sm" />
              <span className="comic-detail-rating__label">
                {ratingSummary.avgRating} avg · {ratingSummary.ratingsCount} rating{ratingSummary.ratingsCount !== 1 ? 's' : ''}
              </span>
            </div>
          )}

          {description && (
            <p className="comic-detail-desc">{description}</p>
          )}

          <div className="comic-detail-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onQuickLog && onQuickLog({ comicTitle, coverUrl })}
            >
              + Log This Comic
            </button>
            <button
              type="button"
              className={`btn ${addedToPull ? 'btn-ghost' : 'btn-ghost'} comic-detail-pull-btn`}
              onClick={handleAddToPull}
              disabled={addedToPull}
            >
              {addedToPull ? '✓ Added to Pull List' : '+ Add to Pull List'}
            </button>
          </div>
        </div>
      </section>

      {/* ── Community logs ── */}
      <section className="comic-detail-community">
        <h2 className="comic-detail-section-title">
          Community Logs
          {communityLogs.length > 0 && (
            <span className="comic-detail-count">{communityLogs.length}</span>
          )}
        </h2>

        {logsLoading ? (
          <div className="spinner" />
        ) : communityLogs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">📖</div>
            <p>No community logs yet. Be the first to log this comic!</p>
          </div>
        ) : (
          <ul className="comic-log-list">
            {communityLogs.map((log) => {
              const expanded = expandedLogs[log.id];
              const hasMore  = (log.reflection || log.synopsis || '').length > 200;
              return (
                <li key={log.id} className="card comic-log-item">
                  <div className="comic-log-item__head">
                    <div className="comic-log-item__user">
                      <div
                        className="comic-log-item__avatar"
                        style={{ background: `hsl(${Math.abs(String(log.displayName || 'R').charCodeAt(0) * 7) % 360}, 65%, 50%)` }}
                      >
                        {String(log.displayName || 'R')[0].toUpperCase()}
                      </div>
                      <div>
                        <span className="comic-log-item__name">{log.displayName || 'Reader'}</span>
                        <span className="comic-log-item__time">{timeAgo(log.createdAt)}</span>
                      </div>
                    </div>
                    {log.rating > 0 && (
                      <StarRating value={log.rating} readOnly size="sm" />
                    )}
                  </div>

                  {log.synopsis && (
                    <p className="comic-log-item__text">
                      {expanded || !hasMore ? log.synopsis : `${log.synopsis.slice(0, 200)}…`}
                    </p>
                  )}
                  {log.reflection && (
                    <p className="comic-log-item__reflection">
                      {expanded || !hasMore ? log.reflection : (!log.synopsis && `${log.reflection.slice(0, 200)}…`)}
                    </p>
                  )}
                  {hasMore && (
                    <button type="button" className="comic-log-item__expand" onClick={() => toggleExpand(log.id)}>
                      {expanded ? 'Show less' : 'Read more'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
