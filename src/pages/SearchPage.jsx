import { useEffect, useState } from 'react';
import { useAuth } from '../context/useAuth';
import { searchComics, subscribeToUserLogs, createComicKey } from '../firebase/services';
import './SearchPage.css';

export default function SearchPage({ onQuickLog }) {
  const { currentUser } = useAuth();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [loggedComicKeys, setLoggedComicKeys] = useState(new Set());

  useEffect(() => {
    if (!currentUser?.uid) {
      setLoggedComicKeys(new Set());
      return () => {};
    }

    const unsub = subscribeToUserLogs(currentUser.uid, (entries) => {
      const keys = new Set();
      (entries || []).forEach((entry) => {
        const exactKey = String(entry?.comicKey || createComicKey(entry?.comicTitle, entry?.issueNumber));
        const titleOnlyKey = String(createComicKey(entry?.comicTitle, ''));
        if (exactKey) keys.add(exactKey);
        if (titleOnlyKey) keys.add(titleOnlyKey);
      });
      setLoggedComicKeys(keys);
    }, { limitCount: 500 });

    return unsub;
  }, [currentUser?.uid]);

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    const id = setTimeout(async () => {
      setLoading(true);
      setHasSearched(true);
      try {
        const data = await searchComics(q);
        setResults(data);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 260);

    return () => clearTimeout(id);
  }, [term]);

  return (
    <div className="search-page container">
      <header className="search-header fade-up">
        <h1 className="section-title">Search Comics</h1>
        <p className="section-subtitle">
          Find titles from the shared catalogue and jump into Quick Log instantly.
        </p>
      </header>

      <section className="card search-box fade-up">
        <label htmlFor="search-comics" className="search-label">Title Search</label>
        <input
          id="search-comics"
          className="form-control"
          type="text"
          placeholder="Try: Batman, Saga, Invincible..."
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </section>

      {loading && <div className="spinner" />}

      {!loading && hasSearched && term.trim().length >= 2 && results.length === 0 && (
        <div className="empty-state card fade-up">
          <div className="empty-icon">🔎</div>
          <h3>No titles found</h3>
          <p>Try another keyword or log the comic manually from Quick Log.</p>
          <button className="btn btn-primary" onClick={() => onQuickLog()}>+ Open Quick Log</button>
        </div>
      )}

      {!loading && results.length > 0 && (
        <section className="search-results fade-up">
          {results.map((item) => {
            const resultComicKey = createComicKey(item.title, '');
            const alreadyLogged = loggedComicKeys.has(resultComicKey);

            return (
              <article key={item.id} className="card search-result">
              <div className="search-result__cover">
                {item.coverUrl
                  ? <img src={item.coverUrl} alt={item.title} loading="lazy" />
                  : <div className="search-result__ph">{(item.title || '?')[0]}</div>}
              </div>

              <div className="search-result__content">
                <h3>{item.title}</h3>
                <p>{item.publisher || 'Publisher unknown'}</p>
              </div>

              <button
                className="btn btn-primary btn-sm"
                disabled={alreadyLogged}
                onClick={() => onQuickLog({ comicTitle: item.title, coverUrl: item.coverUrl || '' })}
              >
                {alreadyLogged ? 'Already Logged' : 'Log This'}
              </button>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}