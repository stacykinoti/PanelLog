import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  createJournalEntry,
  getFirestoreErrorMessage,
  getPublicJournals,
  updateJournalEntry,
} from '../firebase/services';
import './JournalsPage.css';

const blankDraft = {
  title: '',
  comicTitle: '',
  issueNumber: '',
  coverUrl: '',
  body: '',
  isPublic: true,
};

const JOURNAL_PREVIEW_LIMIT = 340;
const JOURNAL_PAGE_SIZE = 8;

function fetchCBRNews(signal) {
  const rssUrl = encodeURIComponent('https://www.cbr.com/feed/');
  const url = `https://api.rss2json.com/v1/api.json?rss_url=${rssUrl}`;
  return fetch(url, { signal })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((json) => {
      if (json.status !== 'ok') return [];
      return (json.items || []).map((item) => ({
        id:        item.guid || item.link,
        title:     item.title || '',
        link:      item.link  || '',
        thumbnail: item.thumbnail || '',
        author:    item.author || 'CBR',
        pubDate:   item.pubDate || '',
      }));
    });
}

export default function JournalsPage({ showEditor = false, onShowEditor }) {
  const { currentUser } = useAuth();
  const [communityEntries, setCommunityEntries] = useState([]);
  const [newsArticles, setNewsArticles] = useState([]);
  const [loadingNews, setLoadingNews] = useState(true);
  const [newsError, setNewsError] = useState('');
  const [draft, setDraft] = useState(blankDraft);
  const [editingId, setEditingId] = useState('');
  const [showEditorLocal, setShowEditorLocal] = useState(showEditor);
  const [loadingCommunity, setLoadingCommunity] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [expandedEntries, setExpandedEntries] = useState({});
  const [communityVisibleCount, setCommunityVisibleCount] = useState(JOURNAL_PAGE_SIZE);

  useEffect(() => {
    let active = true;

    const loadCommunity = async () => {
      setLoadingCommunity(true);
      try {
        const rows = await getPublicJournals({ limitCount: 40 });
        setCommunityEntries(Array.isArray(rows) ? rows : []);
      } catch {
        if (active) setError('Could not load community journals right now.');
      } finally {
        if (active) setLoadingCommunity(false);
      }
    };

    loadCommunity();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    setLoadingNews(true);
    fetchCBRNews(ctrl.signal)
      .then((articles) => { if (active) setNewsArticles(articles); })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        if (active) setNewsError('Could not load comics news right now.');
      })
      .finally(() => { if (active) setLoadingNews(false); });
    return () => { active = false; ctrl.abort(); };
  }, []);

  const communityOnlyEntries = useMemo(() => {
    if (!currentUser?.uid) return communityEntries;
    return communityEntries.filter((entry) => String(entry.uid || '') !== String(currentUser.uid));
  }, [communityEntries, currentUser?.uid]);

  const visibleCommunityEntries = useMemo(
    () => communityOnlyEntries.slice(0, communityVisibleCount),
    [communityOnlyEntries, communityVisibleCount]
  );

  const resetDraft = () => {
    setDraft(blankDraft);
    setEditingId('');
    setError('');
    setShowEditorLocal(false);
    if (onShowEditor) onShowEditor(false);
  };

  const save = async (event) => {
    event.preventDefault();
    if (!currentUser?.uid) return;

    if (!String(draft.title || '').trim() || !String(draft.comicTitle || '').trim() || !String(draft.body || '').trim()) {
      setError('Title, comic title, and journal body are required.');
      return;
    }

    setSaving(true);
    setError('');

    try {
      if (editingId) {
        await updateJournalEntry(currentUser.uid, editingId, draft);
      } else {
        await createJournalEntry(currentUser.uid, currentUser.displayName || 'Reader', draft);
      }
      try {
        const rows = await getPublicJournals({ limitCount: 40 });
        setCommunityEntries(Array.isArray(rows) ? rows : []);
      } catch {
        // Non-blocking: writer experience should remain successful.
      }
      resetDraft();
    } catch (err) {
      setError(getFirestoreErrorMessage(err, 'Could not save this journal entry. Fill all required fields and retry.'));
    } finally {
      setSaving(false);
    }
  };

  const formatDate = (value) => {
    if (!value) return 'Recently';
    const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(d.getTime())) return 'Recently';
    return d.toLocaleDateString();
  };

  const formatDateDetailed = (value) => {
    if (!value) return 'Recently posted';
    const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(d.getTime())) return 'Recently posted';
    return d.toLocaleString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const getInitials = (name) => {
    const label = String(name || 'Reader').trim();
    if (!label) return 'R';
    const parts = label.split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() || '').join('') || 'R';
  };

  const toggleExpanded = (entryKey) => {
    setExpandedEntries((prev) => ({
      ...prev,
      [entryKey]: !prev[entryKey],
    }));
  };

  const renderJournalBody = (entry, entryKey) => {
    const body = String(entry.body || '').trim();
    const hasLongBody = body.length > JOURNAL_PREVIEW_LIMIT;
    const isExpanded = Boolean(expandedEntries[entryKey]);
    const displayBody = hasLongBody && !isExpanded
      ? `${body.slice(0, JOURNAL_PREVIEW_LIMIT)}...`
      : body;

    return (
      <>
        <p className={`journal-preview ${isExpanded ? 'journal-preview--expanded' : ''}`}>
          {displayBody || 'No journal content provided.'}
        </p>
        {hasLongBody && (
          <button
            type="button"
            className="btn btn-ghost btn-sm journal-read-more"
            onClick={() => toggleExpanded(entryKey)}
            aria-expanded={isExpanded}
            aria-label={isExpanded ? 'Show less journal text' : 'Read full journal text'}
          >
            {isExpanded ? 'Show less' : 'Read more'}
          </button>
        )}
      </>
    );
  };

  return (
    <div className="journals-page container">
      <header className="journals-header fade-up">
        <div>
          <h1 className="section-title">Comic Journals</h1>
          <p className="section-subtitle">
            Discover what other readers are thinking, then add your own perspective.
          </p>
        </div>
      </header>

      {showEditorLocal && (
        <section className="card journals-editor fade-up">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.7rem' }}>
            <h2>{editingId ? 'Edit Journal' : 'Write New Journal'}</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={resetDraft}
              title="Close editor"
            >
              ✕
            </button>
          </div>

          <form className="journals-form" onSubmit={save}>
            <input
              className="form-control"
              placeholder="Journal title"
              value={draft.title}
              required
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />

            <input
              className="form-control"
              placeholder="Comic title"
              value={draft.comicTitle}
              required
              onChange={(e) => setDraft((d) => ({ ...d, comicTitle: e.target.value }))}
            />

            <div className="journals-meta-row">
              <input
                className="form-control"
                placeholder="Issue #"
                value={draft.issueNumber}
                onChange={(e) => setDraft((d) => ({ ...d, issueNumber: e.target.value }))}
              />

              <input
                className="form-control"
                placeholder="Optional cover image URL"
                value={draft.coverUrl}
                onChange={(e) => setDraft((d) => ({ ...d, coverUrl: e.target.value }))}
              />
            </div>

            <textarea
              className="form-control journals-body"
              placeholder="Write your long-form reflection..."
              value={draft.body}
              required
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
            />

            <label className="journals-visibility">
              <input
                type="checkbox"
                checked={draft.isPublic}
                onChange={(e) => setDraft((d) => ({ ...d, isPublic: e.target.checked }))}
              />
              <span>Publish publicly to your profile and community readers</span>
            </label>

            {error && <div className="alert alert-error">{error}</div>}

            <div className="journals-actions">
              <button className="btn btn-primary" type="submit" disabled={saving}>
                {saving ? 'Saving...' : editingId ? 'Update Journal' : 'Publish Journal'}
              </button>
              <button className="btn btn-ghost" type="button" onClick={resetDraft}>Cancel</button>
            </div>
          </form>
        </section>
      )}

      <section className="journals-section fade-up">
        <div className="journals-section-head">
          <h2>Community Journals</h2>
          <span className="badge badge-accent">{communityOnlyEntries.length}</span>
        </div>

        <div className="journals-grid">
          {loadingCommunity ? (
            <div className="spinner" />
          ) : communityOnlyEntries.length === 0 ? (
            <div className="empty-state card">
              <div className="empty-icon">🌍</div>
              <h3>No public community journals yet</h3>
              <p>Be the first to share your comic thoughts.</p>
            </div>
          ) : (
            visibleCommunityEntries.map((entry) => {
              const entryKey = `community-${entry.id}`;
              const isExpanded = Boolean(expandedEntries[entryKey]);
              const authorName = entry.displayName || 'Reader';

              return (
                <article className={`card journal-card ${isExpanded ? 'journal-card--expanded' : ''}`} key={entryKey}>
                  <header className="journal-author-row">
                    <div className="journal-author-avatar" aria-hidden="true">
                      {getInitials(authorName)}
                    </div>
                    <div className="journal-author-block">
                      <p className="journal-author-name">
                        <Link to={`/profile/${entry.uid}`}>{authorName}</Link>
                      </p>
                      <p className="journal-author-context">
                        Posted about {entry.comicTitle}{entry.issueNumber ? ` #${entry.issueNumber}` : ''}
                      </p>
                      <p className="journal-author-meta-line">
                        <span>{formatDateDetailed(entry.createdAt)}</span>
                        <span className="journal-meta-dot" aria-hidden="true">•</span>
                        <span>Public Journal</span>
                      </p>
                    </div>
                  </header>

                  <div className="journal-content-row">
                    {entry.coverUrl && (
                      <div className="journal-thumb">
                        <img src={entry.coverUrl} alt={entry.comicTitle || entry.title} loading="lazy" />
                      </div>
                    )}
                    <div className="journal-content-body">
                      <div className="journal-card-head">
                        <h3>{entry.title}</h3>
                        <span className="badge badge-blue">Community</span>
                      </div>
                      {renderJournalBody(entry, entryKey)}
                    </div>
                  </div>
                </article>
              );
            })
          )}

          {!loadingCommunity && communityOnlyEntries.length > communityVisibleCount && (
            <div className="journals-load-more">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setCommunityVisibleCount((n) => n + JOURNAL_PAGE_SIZE)}
              >
                Load more community journals
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ── Comics in the News ── */}
      <section className="journals-section news-section fade-up">
        <div className="journals-section-head">
          <h2>Comics in the News</h2>
          <span className="badge news-badge-cbr">CBR</span>
        </div>

        {loadingNews ? (
          <div className="spinner" />
        ) : newsError ? (
          <p className="news-error">{newsError}</p>
        ) : newsArticles.length === 0 ? null : (
          <div className="news-scroll">
            {newsArticles.map((article) => (
              <a
                key={article.id}
                href={article.link}
                target="_blank"
                rel="noopener noreferrer"
                className="news-card"
                aria-label={article.title}
              >
                <div className="news-card__thumb">
                  {article.thumbnail
                    ? <img src={article.thumbnail} alt="" loading="lazy" />
                    : <div className="news-card__thumb-ph">CBR</div>
                  }
                </div>
                <div className="news-card__body">
                  <p className="news-card__source">CBR</p>
                  <h3 className="news-card__title">{article.title}</h3>
                  <p className="news-card__date">{formatDate(article.pubDate)}</p>
                </div>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
