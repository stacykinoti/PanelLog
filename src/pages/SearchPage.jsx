import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { subscribeToUserLogs, createComicKey, searchUsers } from '../firebase/services';
import './SearchPage.css';

function fetchOpenLibrary(q, signal) {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=key,title,author_name,publisher,cover_i,first_publish_year&limit=18`;
  return fetch(url, { signal })
    .then((res) => (res.ok ? res.json() : Promise.reject()))
    .then((json) =>
      (json.docs || [])
        .filter((d) => d.title)
        .map((d) => ({
          id: d.key,
          title: d.title,
          author: d.author_name?.[0] || '',
          publisher: d.publisher?.[0] || '',
          year: d.first_publish_year || '',
          coverUrl: d.cover_i
            ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg`
            : '',
        }))
    );
}

function getInitials(name) {
  const label = String(name || 'U').trim();
  const parts = label.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'U';
}

export default function SearchPage({ onQuickLog }) {
  const { currentUser } = useAuth();
  const [searchTab, setSearchTab] = useState('comics');
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [error, setError] = useState('');
  const [loggedComicKeys, setLoggedComicKeys] = useState(new Set());
  const [peopleResults, setPeopleResults] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleError, setPeopleError] = useState('');
  const controllerRef = useRef(null);

  useEffect(() => {
    if (!currentUser?.uid) {
      setLoggedComicKeys(new Set());
      return () => {};
    }
    const unsub = subscribeToUserLogs(currentUser.uid, (entries) => {
      const keys = new Set();
      (entries || []).forEach((entry) => {
        const exactKey = String(entry?.comicKey || createComicKey(entry?.comicTitle, entry?.issueNumber));
        const titleKey  = String(createComicKey(entry?.comicTitle, ''));
        if (exactKey) keys.add(exactKey);
        if (titleKey)  keys.add(titleKey);
      });
      setLoggedComicKeys(keys);
    }, { limitCount: 500 });
    return unsub;
  }, [currentUser?.uid]);

  // Comics search effect
  useEffect(() => {
    if (searchTab !== 'comics') return;
    const q = term.trim();
    if (q.length < 2) {
      setResults([]);
      setError('');
      setLoading(false);
      return;
    }

    const timer = setTimeout(() => {
      if (controllerRef.current) controllerRef.current.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setLoading(true);
      setHasSearched(true);
      setError('');

      fetchOpenLibrary(q, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setResults(data);
          setLoading(false);
        })
        .catch((err) => {
          if (err?.name === 'AbortError') return;
          setError('Could not reach the comic database right now. Try again shortly.');
          setResults([]);
          setLoading(false);
        });
    }, 350);

    return () => clearTimeout(timer);
  }, [term, searchTab]);

  // People search effect
  useEffect(() => {
    if (searchTab !== 'people') return;
    const q = term.trim();
    if (q.length < 2) {
      setPeopleResults([]);
      setPeopleError('');
      setPeopleLoading(false);
      return;
    }

    const timer = setTimeout(async () => {
      setPeopleLoading(true);
      setPeopleError('');
      try {
        const users = await searchUsers(q);
        setPeopleResults(users.filter((u) => u.uid !== currentUser?.uid));
      } catch {
        setPeopleError('Could not search users right now.');
        setPeopleResults([]);
      } finally {
        setPeopleLoading(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [term, searchTab, currentUser?.uid]);

  const handleTabChange = (tab) => {
    setSearchTab(tab);
    setTerm('');
    setResults([]);
    setPeopleResults([]);
    setError('');
    setPeopleError('');
    setHasSearched(false);
  };

  return (
    <div className="search-page container">
      <header className="search-header fade-up">
        <h1 className="section-title">Search</h1>
        <p className="section-subtitle">
          Find comics from Open Library or discover other readers on PanelLog.
        </p>
      </header>

      {/* Tab toggle */}
      <div className="search-tabs fade-up">
        <button
          type="button"
          className={`search-tab ${searchTab === 'comics' ? 'search-tab--active' : ''}`}
          onClick={() => handleTabChange('comics')}
        >
          Comics
        </button>
        <button
          type="button"
          className={`search-tab ${searchTab === 'people' ? 'search-tab--active' : ''}`}
          onClick={() => handleTabChange('people')}
        >
          People
        </button>
      </div>

      <section className="card search-box fade-up">
        <label htmlFor="search-input" className="search-label">
          {searchTab === 'comics' ? 'Title Search' : 'Search Readers'}
        </label>
        <input
          id="search-input"
          className="form-control"
          type="text"
          placeholder={searchTab === 'comics' ? 'Try: Batman, Saga, Watchmen...' : 'Search by display name...'}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          autoComplete="off"
        />
      </section>

      {/* ── Comics tab ── */}
      {searchTab === 'comics' && (
        <>
          {loading && <div className="spinner" />}

          {!loading && error && (
            <div className="alert alert-error fade-up">{error}</div>
          )}

          {!loading && !error && hasSearched && term.trim().length >= 2 && results.length === 0 && (
            <div className="empty-state card fade-up">
              <div className="empty-icon">🔎</div>
              <h3>No titles found</h3>
              <p>Try a different keyword, or log the comic manually.</p>
              <button className="btn btn-primary" onClick={() => onQuickLog()}>+ Open Quick Log</button>
            </div>
          )}

          {!loading && results.length > 0 && (
            <section className="search-results fade-up">
              {results.map((item) => {
                const alreadyLogged = loggedComicKeys.has(String(createComicKey(item.title, '')));
                return (
                  <article key={item.id} className="search-result-card">
                    <div className="src__cover">
                      {item.coverUrl
                        ? <img src={item.coverUrl} alt={item.title} loading="lazy" />
                        : (
                          <div className="src__cover-ph">
                            <span>{(item.title || '?')[0].toUpperCase()}</span>
                          </div>
                        )
                      }
                      <div className="src__cover-info">
                        <h3 className="src__title">{item.title}</h3>
                      </div>
                    </div>

                    <div className="src__body">
                      <p className="src__meta">
                        {[item.author, item.year].filter(Boolean).join(' · ')}
                      </p>
                      <p className="src__publisher">{item.publisher}</p>
                      <button
                        className={`btn btn-sm ${alreadyLogged ? 'btn-ghost' : 'btn-primary'} src__btn`}
                        disabled={alreadyLogged}
                        onClick={() => onQuickLog({ comicTitle: item.title, coverUrl: item.coverUrl || '', publishYear: item.year || '' })}
                      >
                        {alreadyLogged ? '✓ Logged' : '+ Log This'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}

      {/* ── People tab ── */}
      {searchTab === 'people' && (
        <>
          {peopleLoading && <div className="spinner" />}

          {!peopleLoading && peopleError && (
            <div className="alert alert-error fade-up">{peopleError}</div>
          )}

          {!peopleLoading && !peopleError && term.trim().length >= 2 && peopleResults.length === 0 && (
            <div className="empty-state card fade-up">
              <div className="empty-icon">👤</div>
              <h3>No readers found</h3>
              <p>Try a different name.</p>
            </div>
          )}

          {!peopleLoading && peopleResults.length > 0 && (
            <section className="people-results fade-up">
              {peopleResults.map((user) => (
                <Link key={user.uid} to={`/profile/${user.uid}`} className="people-card">
                  <div className="people-card__avatar">{getInitials(user.displayName)}</div>
                  <div className="people-card__info">
                    <p className="people-card__name">{user.displayName || 'Reader'}</p>
                    {user.bio && <p className="people-card__bio">{user.bio}</p>}
                  </div>
                  <span className="btn btn-ghost btn-sm people-card__cta">View Profile</span>
                </Link>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
