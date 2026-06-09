import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/useAuth';
import {
  addLogEntry,
  updateLogEntry,
  searchComics,
  seedComic,
  getCommunityComicHints,
  getFirestoreErrorMessage,
} from '../firebase/services';
import StarRating from './StarRating';
import './QuickLogModal.css';

const GENRE_OPTIONS = ['', 'Superhero', 'Manga', 'Horror', 'Sci-Fi', 'Fantasy', 'Crime', 'Romance', 'Indie', 'Other'];

const INITIAL = {
  comicTitle:   '',
  issueNumber:  '',
  rating:       0,
  synopsis:     '',
  reflection:   '',
  coverUrl:     '',
  genre:        '',
  publishYear:  '',
};

const SAVE_TIMEOUT_MS = 14000;

const withTimeout = (promise, timeoutMs, label) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out. Please check your internet and try again.`);
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

export default function QuickLogModal({ isOpen, onClose, onSuccess, initialDraft, editMode, logId }) {
  const { currentUser }           = useAuth();
  const [form, setForm]           = useState(INITIAL);
  const [suggestions, setSuggestions] = useState([]);
  const [step, setStep]           = useState(1);   // 1 · 2 · 3  (mini wizard)
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState('');
  const [done, setDone]           = useState(false);
  const [prefillNote, setPrefillNote] = useState('');
  const titleRef                  = useRef(null);

  // Focus title input when modal opens
  useEffect(() => {
    if (isOpen) {
      setForm({
        ...INITIAL,
        ...(initialDraft || {}),
      });
      setSuggestions([]);
      setStep(1);
      setError('');
      setDone(false);
      setPrefillNote('');
      setTimeout(() => titleRef.current?.focus(), 80);
    }
  }, [isOpen, initialDraft]);

  // Close on Escape key
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  // Live title search (debounced) — merge Firestore catalog + Open Library for year data
  useEffect(() => {
    const id = setTimeout(async () => {
      const q = form.comicTitle.trim();
      if (q.length >= 2) {
        try {
          const [firestoreResults, olJson] = await Promise.all([
            searchComics(q),
            fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=key,title,cover_i,first_publish_year&limit=6`)
              .then((r) => (r.ok ? r.json() : { docs: [] }))
              .catch(() => ({ docs: [] })),
          ]);

          const olResults = (olJson.docs || []).filter((d) => d.title).map((d) => ({
            id: d.key,
            title: d.title,
            coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
            publishYear: String(d.first_publish_year || ''),
          }));

          const seen = new Set(firestoreResults.map((r) => r.title.toLowerCase()));
          const merged = [
            ...firestoreResults,
            ...olResults.filter((r) => !seen.has(r.title.toLowerCase())),
          ].slice(0, 8);

          setSuggestions(merged);
        } catch {
          setSuggestions([]);
        }
      } else {
        setSuggestions([]);
      }
    }, 300);
    return () => clearTimeout(id);
  }, [form.comicTitle]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const pickSuggestion = (comic) => {
    setForm((prev) => ({
      ...prev,
      comicTitle:  comic.title,
      coverUrl:    comic.coverUrl || '',
      publishYear: comic.publishYear || prev.publishYear || '',
    }));
    setSuggestions([]);

    // Prefill missing details using community history for this title.
    getCommunityComicHints(comic.title, currentUser?.uid)
      .then((hints) => {
        if (!hints?.hasCommunityLogs) return;
        setForm((prev) => {
          const nextIssue = prev.issueNumber.trim() || hints.suggestedIssueNumber || '';
          const nextCover = prev.coverUrl.trim() || hints.suggestedCoverUrl || '';
          return {
            ...prev,
            issueNumber: nextIssue,
            coverUrl: nextCover,
          };
        });

        if (hints.suggestedIssueNumber || hints.suggestedCoverUrl) {
          setPrefillNote('Some fields were suggested from community logs.');
        }
      })
      .catch(() => {});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.comicTitle.trim()) return setError('Please enter the comic title.');
    if (form.rating === 0)       return setError('Please give this issue a star rating.');

    setLoading(true);
    setError('');
    try {
      if (editMode && logId) {
        // ── Edit existing entry ──
        await withTimeout(
          updateLogEntry(currentUser.uid, logId, {
            comicTitle:  form.comicTitle.trim(),
            issueNumber: form.issueNumber.trim(),
            rating:      form.rating,
            synopsis:    form.synopsis.trim(),
            reflection:  form.reflection.trim(),
            coverUrl:    form.coverUrl.trim(),
            genre:       form.genre,
            publishYear: form.publishYear,
          }),
          SAVE_TIMEOUT_MS,
          'Saving this log'
        );
      } else {
        // ── Create new entry ──
        await withTimeout(
          addLogEntry(currentUser.uid, currentUser.displayName, {
            comicTitle:  form.comicTitle.trim(),
            issueNumber: form.issueNumber.trim(),
            rating:      form.rating,
            synopsis:    form.synopsis.trim(),
            reflection:  form.reflection.trim(),
            coverUrl:    form.coverUrl.trim(),
            genre:       form.genre,
            publishYear: form.publishYear,
          }),
          SAVE_TIMEOUT_MS,
          'Saving this log'
        );

        // Seed comic into shared catalogue in background (non-blocking).
        seedComic(form.comicTitle, '', form.coverUrl, form.publishYear).catch(() => {});
      }

      setDone(true);
      onSuccess && onSuccess();
      setTimeout(onClose, 1800);
    } catch (err) {
      setError(getFirestoreErrorMessage(err, 'Could not save your log. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-box pop-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quicklog-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── Success state ── */}
        {done ? (
          <div className="modal-success">
            <div className="modal-success__icon">✓</div>
            <h3>{editMode ? 'Updated!' : 'Logged!'}</h3>
            <p>"{form.comicTitle}" has been {editMode ? 'updated in' : 'added to'} your diary.</p>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="modal-header">
              <h2 id="quicklog-title">{editMode ? 'Edit Log' : 'Quick Log'}</h2>
              <p className="modal-subtitle">
                {editMode ? 'Update the details for this entry.' : 'Add a comic you just read — in seconds.'}
              </p>
              <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
            </div>

            {/* Step indicator */}
            <div className="modal-steps">
              {[1, 2, 3].map((s) => (
                <div key={s} className={`modal-step ${step >= s ? 'modal-step--active' : ''}`}>
                  <div className="modal-step__dot">{s}</div>
                  <span>{s === 1 ? 'Title' : s === 2 ? 'Details' : 'Reflect'}</span>
                </div>
              ))}
            </div>

            {error && <div className="alert alert-error" style={{ margin: '0 0 1rem' }}>{error}</div>}
            {prefillNote && <div className="alert" style={{ margin: '0 0 1rem' }}>{prefillNote}</div>}

            <form onSubmit={handleSubmit} noValidate>
              {/* ── Step 1: Title ── */}
              {step === 1 && (
                <div className="fade-up">
                  <div className="form-group" style={{ position: 'relative' }}>
                    <label htmlFor="ql-title">Comic Title *</label>
                    <input
                      id="ql-title"
                      ref={titleRef}
                      name="comicTitle"
                      type="text"
                      className="form-control"
                      placeholder="e.g. Batman: Year One"
                      value={form.comicTitle}
                      onChange={handleChange}
                      autoComplete="off"
                      required
                    />

                    {/* Autocomplete suggestions */}
                    {suggestions.length > 0 && (
                      <ul className="ql-suggestions">
                        {suggestions.map((s) => (
                          <li key={s.id} onClick={() => pickSuggestion(s)}>
                            {s.title}
                            {(s.publishYear || s.publisher) && (
                              <span className="ql-suggestions__pub">
                                {[s.publishYear, s.publisher].filter(Boolean).join(' · ')}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="form-group">
                    <label htmlFor="ql-cover">Cover Image URL (optional)</label>
                    <input
                      id="ql-cover"
                      name="coverUrl"
                      type="url"
                      className="form-control"
                      placeholder="https://..."
                      value={form.coverUrl}
                      onChange={handleChange}
                    />
                  </div>

                  <div className="modal-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={async () => {
                        if (!form.comicTitle.trim()) return setError('Please enter a comic title.');
                        setError('');

                        // If user typed a title manually, still try to prefill from community history.
                        try {
                          const hints = await getCommunityComicHints(form.comicTitle.trim(), currentUser?.uid);
                          if (hints?.hasCommunityLogs) {
                            setForm((prev) => {
                              const nextIssue = prev.issueNumber.trim() || hints.suggestedIssueNumber || '';
                              const nextCover = prev.coverUrl.trim() || hints.suggestedCoverUrl || '';
                              return {
                                ...prev,
                                issueNumber: nextIssue,
                                coverUrl: nextCover,
                              };
                            });

                            if (hints.suggestedIssueNumber || hints.suggestedCoverUrl) {
                              setPrefillNote('Some fields were suggested from community logs.');
                            }
                          }
                        } catch {
                          // Ignore hint failures; user can continue logging.
                        }

                        setStep(2);
                      }}
                    >
                      Next →
                    </button>
                  </div>
                </div>
              )}

              {/* ── Step 2: Issue & Rating ── */}
              {step === 2 && (
                <div className="fade-up">
                  <div className="selected-title-chip">
                    <span className="badge badge-accent">{form.comicTitle}</span>
                  </div>

                  <div className="form-group">
                    <label htmlFor="ql-issue">Issue / Volume Number (optional)</label>
                    <input
                      id="ql-issue"
                      name="issueNumber"
                      type="text"
                      className="form-control"
                      placeholder="e.g. #42  or  Vol. 3"
                      value={form.issueNumber}
                      onChange={handleChange}
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="ql-genre">Genre (optional)</label>
                    <select
                      id="ql-genre"
                      name="genre"
                      className="form-control"
                      value={form.genre}
                      onChange={handleChange}
                    >
                      {GENRE_OPTIONS.map((g) => (
                        <option key={g} value={g}>{g || 'Select a genre…'}</option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Your Rating *</label>
                    <StarRating
                      value={form.rating}
                      onChange={(v) => setForm((p) => ({ ...p, rating: v }))}
                      size="lg"
                    />
                  </div>

                  <div className="modal-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>
                      ← Back
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        if (!form.rating) return setError('Please rate this issue.');
                        setError('');
                        setStep(3);
                      }}
                    >
                      Next →
                    </button>
                  </div>
                </div>
              )}

              {/* ── Step 3: Reflection ── */}
              {step === 3 && (
                <div className="fade-up">
                  <div className="selected-title-chip flex-gap">
                    <span className="badge badge-accent">{form.comicTitle}</span>
                    {form.issueNumber && (
                      <span className="badge badge-blue">#{form.issueNumber}</span>
                    )}
                    <StarRating value={form.rating} readOnly size="sm" />
                  </div>

                  <div className="form-group">
                    <label htmlFor="ql-synopsis">Book Synopsis (optional)</label>
                    <textarea
                      id="ql-synopsis"
                      name="synopsis"
                      className="form-control ql-textarea ql-textarea--synopsis"
                      placeholder="Give readers a quick overview without spoilers..."
                      value={form.synopsis}
                      onChange={handleChange}
                      rows={5}
                      maxLength={500}
                    />
                    <small style={{ color: 'var(--clr-muted)', fontSize: '0.75rem' }}>
                      {form.synopsis.length}/500
                    </small>
                  </div>

                  <div className="form-group">
                    <label htmlFor="ql-reflection">Quick Reflection (optional)</label>
                    <textarea
                      id="ql-reflection"
                      name="reflection"
                      className="form-control ql-textarea ql-textarea--reflection"
                      placeholder="What hit different about this one? Keep it real…"
                      value={form.reflection}
                      onChange={handleChange}
                      rows={7}
                      maxLength={800}
                    />
                    <small style={{ color: 'var(--clr-muted)', fontSize: '0.75rem' }}>
                      {form.reflection.length}/800
                    </small>
                  </div>

                  <div className="modal-actions">
                    <button type="button" className="btn btn-ghost" onClick={() => setStep(2)}>
                      ← Back
                    </button>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={loading}
                    >
                      {loading ? 'Saving…' : editMode ? '✓ Save Changes' : '✓ Log It'}
                    </button>
                  </div>
                </div>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}
