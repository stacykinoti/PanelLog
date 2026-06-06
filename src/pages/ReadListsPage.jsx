import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  createReadList,
  deleteReadList,
  getCommunityComicHints,
  getFirestoreErrorMessage,
  searchComics,
  subscribeToUserReadLists,
  updateReadList,
} from '../firebase/services';
import './ReadListsPage.css';

const emptyForm = { name: '', description: '', isPublic: false };

const blankItem = () => ({ comicTitle: '', issueNumber: '', note: '', completed: false, coverUrl: '' });

export default function ReadListsPage({ showForm = false, onShowForm }) {
  const { currentUser } = useAuth();
  const [lists, setLists] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [formItems, setFormItems] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [error, setError] = useState('');
  const [showFormLocal, setShowFormLocal] = useState(showForm);
  const [savingCompletion, setSavingCompletion] = useState({});
  const [listToDelete, setListToDelete] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchTimerRef = useRef(null);

  useEffect(() => { setShowFormLocal(showForm); }, [showForm]);

  useEffect(() => {
    if (!currentUser?.uid) return () => {};
    return subscribeToUserReadLists(currentUser.uid, setLists);
  }, [currentUser?.uid]);

  const stats = useMemo(() => {
    const publicCount = lists.filter((l) => l.isPublic).length;
    const privateCount = Math.max(lists.length - publicCount, 0);
    const totalItems = lists.reduce((sum, row) => sum + (Array.isArray(row.items) ? row.items.length : 0), 0);
    return { publicCount, privateCount, totalItems };
  }, [lists]);

  const resetForm = () => {
    setForm(emptyForm);
    setFormItems([]);
    setSearchQuery('');
    setSearchSuggestions([]);
    setEditingId('');
    setError('');
    setShowFormLocal(false);
    if (onShowForm) onShowForm(false);
  };

  const formatDate = (value) => {
    if (!value) return 'Recently created';
    const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(d.getTime())) return 'Recently created';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const getInitials = (name) => {
    const label = String(name || 'Reader').trim();
    const parts = label.split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'R';
  };

  // ── Item editor helpers ────────────────────────────────────────────────────

  const handleSearchChange = (value) => {
    setSearchQuery(value);
    clearTimeout(searchTimerRef.current);
    if (value.trim().length < 2) { setSearchSuggestions([]); return; }
    searchTimerRef.current = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const results = await searchComics(value);
        setSearchSuggestions(results || []);
      } catch {
        setSearchSuggestions([]);
      } finally {
        setSearchLoading(false);
      }
    }, 300);
  };

  const pickSuggestion = (comic) => {
    const rawTitle = String(comic.title || '');
    const [titlePart, issuePart = ''] = rawTitle.split('#');
    const resolvedCover = comic.coverUrl || '';
    const newItem = {
      comicTitle: titlePart.trim() || rawTitle,
      issueNumber: issuePart.trim() || String(comic.issueNumber || ''),
      note: '',
      completed: false,
      coverUrl: resolvedCover,
    };
    if (!newItem.coverUrl && currentUser?.uid) {
      getCommunityComicHints(newItem.comicTitle, currentUser.uid)
        .then((hints) => {
          if (hints?.suggestedCoverUrl) {
            setFormItems((prev) => prev.map((it) =>
              it === newItem ? { ...it, coverUrl: hints.suggestedCoverUrl } : it
            ));
          }
        })
        .catch(() => {});
    }
    setFormItems((prev) => [...prev, newItem]);
    setSearchQuery('');
    setSearchSuggestions([]);
  };

  const addNewItemManual = () => {
    const line = searchQuery.trim();
    if (!line) return;
    const [comicTitle, issueNumber = ''] = line.split('#');
    if (!comicTitle.trim()) return;
    setFormItems((prev) => [...prev, { comicTitle: comicTitle.trim(), issueNumber: issueNumber.trim(), note: '', completed: false, coverUrl: '' }]);
    setSearchQuery('');
    setSearchSuggestions([]);
  };

  const removeFormItem = (index) =>
    setFormItems((prev) => prev.filter((_, i) => i !== index));

  const moveFormItem = (index, dir) => {
    setFormItems((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const updateFormItemField = (index, field, value) =>
    setFormItems((prev) => prev.map((item, i) => i === index ? { ...item, [field]: value } : item));

  // ── Card actions ───────────────────────────────────────────────────────────

  const toggleItemCompletion = async (listId, itemIndex) => {
    const list = lists.find((l) => l.id === listId);
    if (!list || !Array.isArray(list.items) || !list.items[itemIndex]) return;
    const key = `${listId}-${itemIndex}`;
    setSavingCompletion((prev) => ({ ...prev, [key]: true }));
    try {
      const updatedItems = list.items.map((item, idx) =>
        idx === itemIndex ? { ...item, completed: !Boolean(item.completed) } : item
      );
      await updateReadList(currentUser.uid, listId, { name: list.name, description: list.description || '', isPublic: Boolean(list.isPublic), items: updatedItems });
    } catch {
      // silent
    } finally {
      setSavingCompletion((prev) => { const n = { ...prev }; delete n[key]; return n; });
    }
  };

  // ── Form submit ────────────────────────────────────────────────────────────

  const submit = async (e) => {
    e.preventDefault();
    if (!currentUser?.uid) return;
    if (!String(form.name || '').trim()) { setError('Read list name is required.'); return; }
    setSubmitting(true);
    setError('');
    const payload = { name: form.name, description: form.description, isPublic: form.isPublic, items: formItems };
    try {
      if (editingId) {
        await updateReadList(currentUser.uid, editingId, payload);
      } else {
        await createReadList(currentUser.uid, currentUser.displayName || 'Reader', payload);
      }
      resetForm();
    } catch (err) {
      setError(getFirestoreErrorMessage(err, 'Could not save this read list. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (list) => {
    setEditingId(list.id);
    setForm({ name: list.name || '', description: list.description || '', isPublic: Boolean(list.isPublic) });
    setFormItems((list.items || []).map((item) => ({
      comicTitle: String(item.comicTitle || '').trim(),
      issueNumber: String(item.issueNumber || '').trim(),
      note: String(item.note || '').trim(),
      completed: Boolean(item.completed),
      coverUrl: String(item.coverUrl || ''),
    })));
    setShowFormLocal(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = (listId) => setListToDelete(listId);

  const confirmRemove = async () => {
    if (!listToDelete) return;
    try {
      await deleteReadList(listToDelete, currentUser?.uid || null);
      if (editingId === listToDelete) resetForm();
    } catch (err) {
      setError(getFirestoreErrorMessage(err, 'Could not delete this read list.'));
    } finally {
      setListToDelete(null);
    }
  };

  return (
    <div className="readlists-page container">
      <header className="readlists-header fade-up">
        <div>
          <h1 className="section-title">Read Lists</h1>
          <p className="section-subtitle">
            Build private planning lists or publish public lists your followers can browse.
          </p>
        </div>
        <Link to="/lists" className="btn btn-ghost">Discover Lists</Link>
      </header>

      <section className="readlists-stats fade-up">
        <div className="card readlists-stat"><strong>{lists.length}</strong><span>Total lists</span></div>
        <div className="card readlists-stat"><strong>{stats.publicCount}</strong><span>Public</span></div>
        <div className="card readlists-stat"><strong>{stats.privateCount}</strong><span>Private</span></div>
        <div className="card readlists-stat"><strong>{stats.totalItems}</strong><span>Total books</span></div>
      </section>

      {showFormLocal && (
        <section className="card readlists-form-wrap fade-up">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
            <h2 style={{ margin: 0 }}>{editingId ? 'Edit Read List' : 'Create Read List'}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>✕</button>
          </div>

          <form className="readlists-form" onSubmit={submit}>
            <input
              className="form-control"
              placeholder="List name (e.g., X-Men Essentials)"
              value={form.name}
              required
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            <textarea
              className="form-control"
              placeholder="Short description (optional)"
              value={form.description}
              rows={2}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            />

            {/* ── Per-item editor ── */}
            <div className="rl-item-editor">
              <p className="rl-item-editor__label">Comics in this list</p>

              {formItems.length === 0 && (
                <p className="rl-item-editor__empty">No items yet — add your first comic below.</p>
              )}

              <ul className="rl-item-list">
                {formItems.map((item, index) => (
                  <li key={index} className="rl-item-row">
                    {item.coverUrl && (
                      <div className="rl-item-cover-wrap">
                        <img src={item.coverUrl} alt="" className="rl-item-cover" loading="lazy" />
                      </div>
                    )}
                    <div className="rl-item-order">
                      <button type="button" className="rl-order-btn" onClick={() => moveFormItem(index, -1)} disabled={index === 0} aria-label="Move up">↑</button>
                      <button type="button" className="rl-order-btn" onClick={() => moveFormItem(index, 1)} disabled={index === formItems.length - 1} aria-label="Move down">↓</button>
                    </div>
                    <div className="rl-item-body">
                      <span className="rl-item-title">
                        {item.comicTitle}{item.issueNumber ? ` #${item.issueNumber}` : ''}
                      </span>
                      <input
                        className="rl-item-note-input"
                        placeholder="Add a note… (optional)"
                        value={item.note}
                        onChange={(e) => updateFormItemField(index, 'note', e.target.value)}
                      />
                    </div>
                    <button type="button" className="rl-item-remove" onClick={() => removeFormItem(index)} aria-label="Remove item">✕</button>
                  </li>
                ))}
              </ul>

              <div className="rl-add-item-row">
                <div className="rl-search-field-wrap">
                  <input
                    className="form-control"
                    placeholder="Search comic title — e.g. Saga"
                    value={searchQuery}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (searchSuggestions.length > 0) pickSuggestion(searchSuggestions[0]);
                        else addNewItemManual();
                      }
                      if (e.key === 'Escape') setSearchSuggestions([]);
                    }}
                    autoComplete="off"
                  />
                  {(searchLoading || searchSuggestions.length > 0) && (
                    <div className="rl-suggestions">
                      {searchLoading && (
                        <div className="rl-suggestion-item rl-suggestion-loading">Searching…</div>
                      )}
                      {!searchLoading && searchSuggestions.map((comic) => (
                        <button
                          key={comic.id}
                          type="button"
                          className="rl-suggestion-item"
                          onClick={() => pickSuggestion(comic)}
                        >
                          {comic.coverUrl && (
                            <img src={comic.coverUrl} alt="" className="rl-suggestion-thumb" loading="lazy" />
                          )}
                          <span>{comic.title}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={addNewItemManual}>+ Add</button>
              </div>
            </div>

            <label className="readlists-visibility">
              <input
                type="checkbox"
                checked={form.isPublic}
                onChange={(e) => setForm((f) => ({ ...f, isPublic: e.target.checked }))}
              />
              <span>Make this list public and discoverable</span>
            </label>

            {error && <div className="alert alert-error">{error}</div>}

            <div className="readlists-actions">
              <button className="btn btn-primary" disabled={submitting} type="submit">
                {submitting ? 'Saving...' : editingId ? 'Update List' : 'Create List'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={resetForm}>Cancel</button>
            </div>
          </form>
        </section>
      )}

      <section className="readlists-grid fade-up">
        {lists.length === 0 ? (
          <div className="empty-state card">
            <div className="empty-icon">📚</div>
            <h3>No read lists yet</h3>
            <p>Create your first list to organise what you want to read next.</p>
          </div>
        ) : (
          lists.map((list) => {
            const totalItems = (list.items || []).length;
            const completedItems = (list.items || []).filter((i) => i.completed).length;
            const progress = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;
            const likeCount = Number(list.likes) || 0;

            return (
              <article key={list.id} className="card readlist-card">
                {(list.items || []).some((i) => i.coverUrl) && (
                  <div className="readlist-cover-strip">
                    {(list.items || []).filter((i) => i.coverUrl).slice(0, 5).map((item, i) => (
                      <div key={i} className="readlist-cover-chip">
                        <img src={item.coverUrl} alt={item.comicTitle} loading="lazy" />
                      </div>
                    ))}
                  </div>
                )}
                <div className="readlist-card-top">
                  <div>
                    <h3>{list.name}</h3>
                    <div className="readlist-creator-info">
                      <span className="readlist-creator-avatar" style={{
                        backgroundColor: `hsl(${Math.abs(String(list.displayName || 'Reader').charCodeAt(0) * 7) % 360}, 70%, 55%)`,
                      }}>
                        {getInitials(list.displayName)}
                      </span>
                      <div>
                        <p className="readlist-creator-name">{list.displayName || 'Reader'}</p>
                        <p className="readlist-created-date">{formatDate(list.createdAt)}</p>
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${list.isPublic ? 'badge-accent' : 'badge-blue'}`}>
                    {list.isPublic ? 'Public' : 'Private'}
                  </span>
                </div>

                {list.description && <p className="readlist-description">{list.description}</p>}

                <ul className="readlist-items">
                  {(list.items || []).slice(0, 6).map((item, index) => {
                    const itemKey = `${list.id}-${index}`;
                    const isCompleted = Boolean(item.completed);
                    const isSaving = savingCompletion[itemKey];
                    return (
                      <li key={itemKey} className="readlist-item-entry-wrap">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <input
                            type="checkbox"
                            checked={isCompleted}
                            onChange={() => toggleItemCompletion(list.id, index)}
                            disabled={isSaving}
                            style={{ cursor: isSaving ? 'not-allowed' : 'pointer', opacity: isSaving ? 0.6 : 1 }}
                            aria-label={`Mark ${item.comicTitle} as done`}
                          />
                          <span style={isCompleted ? { textDecoration: 'line-through', opacity: 0.55 } : {}}>
                            {item.comicTitle}{item.issueNumber ? ` #${item.issueNumber}` : ''}
                          </span>
                        </div>
                        {item.note && (
                          <p className="readlist-item-note">{item.note}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {totalItems > 6 && (
                  <p className="readlist-overflow">+ {totalItems - 6} more</p>
                )}

                {totalItems > 0 && (
                  <div className="readlist-progress">
                    <div className="readlist-progress-bar">
                      <div className="readlist-progress-fill" style={{ width: `${progress}%` }} />
                    </div>
                    <span className="readlist-progress-label">{completedItems}/{totalItems} read</span>
                  </div>
                )}

                <div className="readlist-footer">
                  <div className="readlist-actions">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => startEdit(list)}>Edit</button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(list.id)}>Delete</button>
                  </div>
                  {list.isPublic && (
                    <span className="readlist-like-count" title="Total likes from other readers">
                      ♥ {likeCount}
                    </span>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      {listToDelete && (
        <div className="confirm-overlay" role="dialog" aria-modal="true">
          <div className="confirm-modal">
            <h3>Delete Read List?</h3>
            <p style={{ color: 'var(--clr-muted)', fontSize: '0.9rem' }}>
              This will permanently remove the list and all its items. This cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button className="btn btn-ghost" onClick={() => setListToDelete(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmRemove}>Delete List</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
