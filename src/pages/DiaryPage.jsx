import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/useAuth';
import { deleteLogEntry, subscribeToUserLogs } from '../firebase/services';
import ComicCard from '../components/ComicCard';
import PostDetailModal from '../components/PostDetailModal';
import './DiaryPage.css';

export default function DiaryPage({ onQuickLog, onEditLog }) {
  const { currentUser } = useAuth();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [ratingFilter, setRatingFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [selectedPost, setSelectedPost] = useState(null);

  useEffect(() => {
    if (!currentUser?.uid) return () => {};

    setLoading(true);
    setError('');

    const unsub = subscribeToUserLogs(currentUser.uid, (data) => {
      setLogs(data);
      setLoading(false);
    });

    return unsub;
  }, [currentUser?.uid]);

  const filteredLogs = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = logs.filter((entry) => {
      const matchesQuery = !term
        || (entry.comicTitle || '').toLowerCase().includes(term)
        || (entry.synopsis || '').toLowerCase().includes(term)
        || (entry.reflection || '').toLowerCase().includes(term)
        || (entry.issueNumber || '').toLowerCase().includes(term);

      const matchesRating = ratingFilter === 'all'
        || (ratingFilter === 'rated' && Number(entry.rating) > 0)
        || (ratingFilter === 'unrated' && !entry.rating)
        || (ratingFilter === '4plus' && Number(entry.rating) >= 4);

      const matchesGenre = genreFilter === 'all'
        || String(entry.genre || '') === genreFilter;

      return matchesQuery && matchesRating && matchesGenre;
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'highest-rated') {
        return Number(b.rating || 0) - Number(a.rating || 0);
      }
      if (sortBy === 'title') {
        return (a.comicTitle || '').localeCompare(b.comicTitle || '');
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [logs, query, ratingFilter, genreFilter, sortBy]);

  const removeLogEntry = async (logId) => {
    if (!currentUser || !logId) return;
    await deleteLogEntry(currentUser.uid, logId);
    setLogs((prev) => prev.filter((item) => item.id !== logId));
  };

  const handleDelete = async (logId) => {
    if (!currentUser || !logId) return;
    const confirmed = window.confirm('Remove this log entry from your diary?');
    if (!confirmed) return;

    try {
      await removeLogEntry(logId);
    } catch {
      setError('Could not delete that entry. Please try again.');
    }
  };

  const handleDeleteFromModal = async (entry) => {
    setError('');
    try {
      await removeLogEntry(entry?.id);
    } catch {
      setError('Could not delete that entry. Please try again.');
      throw new Error('delete-failed');
    }
  };

  const ratedCount = logs.filter((l) => Number(l.rating) > 0).length;

  return (
    <div className="diary-page container">
      <header className="diary-header fade-up">
        <div>
          <h1 className="section-title">My Diary</h1>
          <p className="section-subtitle">
            Your personal reading timeline with filters, sorting, and quick cleanup.
          </p>
        </div>
      </header>

      <section className="diary-stats fade-up">
        <div className="card diary-stat"><strong>{logs.length}</strong><span>Total logs</span></div>
        <div className="card diary-stat"><strong>{ratedCount}</strong><span>Rated issues</span></div>
        <div className="card diary-stat"><strong>{Math.max(logs.length - ratedCount, 0)}</strong><span>Unrated</span></div>
      </section>

      <section className="card diary-controls fade-up">
        <input
          className="form-control"
          type="text"
          placeholder="Search by title, issue, or reflection"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <select
          className="form-control"
          value={ratingFilter}
          onChange={(e) => setRatingFilter(e.target.value)}
        >
          <option value="all">All Ratings</option>
          <option value="rated">Rated Only</option>
          <option value="unrated">Unrated Only</option>
          <option value="4plus">4★ and Up</option>
        </select>

        <select
          className="form-control"
          value={genreFilter}
          onChange={(e) => setGenreFilter(e.target.value)}
        >
          <option value="all">All Genres</option>
          {['Superhero', 'Manga', 'Horror', 'Sci-Fi', 'Fantasy', 'Crime', 'Romance', 'Indie', 'Other'].map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>

        <select
          className="form-control"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
        >
          <option value="newest">Newest First</option>
          <option value="highest-rated">Highest Rated</option>
          <option value="title">Title (A-Z)</option>
        </select>
      </section>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="spinner" />
      ) : filteredLogs.length === 0 ? (
        <div className="empty-state card">
          <div className="empty-icon">📚</div>
          <h3>No matching entries</h3>
          <p>Try changing your filters or add a fresh comic log.</p>
        </div>
      ) : (
        <section className="diary-list">
          {filteredLogs.map((entry) => (
            <ComicCard
              key={entry.id}
              entry={entry}
              variant="row"
              onDelete={handleDelete}
              onEdit={onEditLog}
              onOpen={setSelectedPost}
            />
          ))}
        </section>
      )}

      {selectedPost && (
        <PostDetailModal
          item={selectedPost}
          onClose={() => setSelectedPost(null)}
          onDelete={handleDeleteFromModal}
        />
      )}
    </div>
  );
}