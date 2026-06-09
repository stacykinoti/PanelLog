import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  createReadList,
  deleteReadList,
  getCommunityComicHints,
  getFirestoreErrorMessage,
  getPublicReadLists,
  likeReadList,
  subscribeToUserReadLists,
  unlikeReadList,
  updateReadList,
  subscribeToPullList,
  addToPullList,
  removeFromPullList,
  togglePullListItem,
} from '../firebase/services';
import './ListsPage.css';

const emptyForm = { name: '', description: '', isPublic: false };
const blankItem = () => ({ comicTitle: '', issueNumber: '', note: '', completed: false, coverUrl: '', publishYear: '' });
const PAGE_SIZE = 12;

function getInitials(name) {
  const label = String(name || 'Reader').trim();
  const parts = label.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'R';
}

function formatDate(value) {
  if (!value) return 'Recently created';
  const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return 'Recently created';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ListsPage({ showForm = false, onShowForm }) {
  const { currentUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') || 'mine';
  const setActiveTab = (tab) => setSearchParams({ tab }, { replace: true });

  // ── My Lists state ──────────────────────────────────────────────────────────
  const [lists, setLists] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [formItems, setFormItems] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [formError, setFormError] = useState('');
  const [showFormLocal, setShowFormLocal] = useState(showForm);
  const [savingCompletion, setSavingCompletion] = useState({});
  const [listToDelete, setListToDelete] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchTimerRef = useRef(null);

  // ── Community state ─────────────────────────────────────────────────────────
  const [communityLists, setCommunityLists] = useState([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState('');
  const [sortBy, setSortBy] = useState('likes');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [liking, setLiking] = useState({});
  const communityFetchedRef = useRef(false);

  // ── Pull List state ──────────────────────────────────────────────────────────
  const [pullItems, setPullItems] = useState([]);
  const [pullSearch, setPullSearch] = useState('');
  const [pullSuggestions, setPullSuggestions] = useState([]);
  const [pullSearchLoading, setPullSearchLoading] = useState(false);
  const [pullAdding, setPullAdding] = useState(false);
  const [togglingPull, setTogglingPull] = useState({});
  const pullSearchTimer = useRef(null);

  // ── Sync showForm prop ───────────────────────────────────────────────────────
  useEffect(() => {
    if (showForm) {
      setShowFormLocal(true);
      setActiveTab('mine');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm]);

  // ── Subscribe to own lists ───────────────────────────────────────────────────
  useEffect(() => {
    if (!currentUser?.uid) return () => {};
    return subscribeToUserReadLists(currentUser.uid, setLists);
  }, [currentUser?.uid]);

  // ── Load community lists once when tab is opened ─────────────────────────────
  useEffect(() => {
    if (activeTab !== 'community' || communityFetchedRef.current) return;
    communityFetchedRef.current = true;
    setCommunityLoading(true);
    setCommunityError('');
    getPublicReadLists({ limitCount: 100 })
      .then((rows) => setCommunityLists(Array.isArray(rows) ? rows : []))
      .catch(() => setCommunityError('Could not load public lists right now.'))
      .finally(() => setCommunityLoading(false));
  }, [activeTab]);

  // ── Subscribe to pull list ───────────────────────────────────────────────────
  useEffect(() => {
    if (!currentUser?.uid) return () => {};
    return subscribeToPullList(currentUser.uid, setPullItems);
  }, [currentUser?.uid]);

  // ── Pull list search ─────────────────────────────────────────────────────────
  useEffect(() => {
    clearTimeout(pullSearchTimer.current);
    if (pullSearch.trim().length < 2) { setPullSuggestions([]); return; }
    pullSearchTimer.current = setTimeout(async () => {
      setPullSearchLoading(true);
      try {
        const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(pullSearch.trim())}&fields=key,title,cover_i,first_publish_year&limit=8`;
        const res = await fetch(url);
        const data = await res.json();
        setPullSuggestions(
          (data.docs || []).filter((d) => d.title).map((d) => ({
            id: d.key,
            title: d.title,
            coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
            publishYear: String(d.first_publish_year || ''),
          }))
        );
      } catch {
        setPullSuggestions([]);
      } finally {
        setPullSearchLoading(false);
      }
    }, 400);
  }, [pullSearch]);

  const addPullItem = async (comic) => {
    if (!currentUser?.uid || pullAdding) return;
    setPullAdding(true);
    try {
      await addToPullList(currentUser.uid, {
        comicTitle: comic.title,
        coverUrl: comic.coverUrl || '',
        issueNumber: '',
        note: '',
        publishYear: comic.publishYear || '',
      });
    } catch { /* silent */ }
    finally {
      setPullAdding(false);
      setPullSearch('');
      setPullSuggestions([]);
    }
  };

  const removePullItem = async (itemId) => {
    if (!currentUser?.uid) return;
    try { await removeFromPullList(currentUser.uid, itemId); } catch { /* silent */ }
  };

  const togglePullItem = async (item) => {
    const key = item.id;
    setTogglingPull((p) => ({ ...p, [key]: true }));
    try { await togglePullListItem(currentUser.uid, item.id, !item.completed); } catch { /* silent */ }
    finally { setTogglingPull((p) => ({ ...p, [key]: false })); }
  };

  // ── My Lists helpers ─────────────────────────────────────────────────────────

  const stats = useMemo(() => {
    const publicCount = lists.filter((l) => l.isPublic).length;
    const privateCount = Math.max(lists.length - publicCount, 0);
    const totalItems = lists.reduce((sum, r) => sum + (Array.isArray(r.items) ? r.items.length : 0), 0);
    return { publicCount, privateCount, totalItems };
  }, [lists]);

  const resetForm = () => {
    setForm(emptyForm);
    setFormItems([]);
    setSearchQuery('');
    setSearchSuggestions([]);
    setEditingId('');
    setFormError('');
    setShowFormLocal(false);
    if (onShowForm) onShowForm(false);
  };

  const handleSearchChange = (value) => {
    setSearchQuery(value);
    clearTimeout(searchTimerRef.current);
    if (value.trim().length < 2) { setSearchSuggestions([]); return; }
    searchTimerRef.current = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(value.trim())}&fields=key,title,cover_i,first_publish_year&limit=8`;
        const res = await fetch(url);
        if (!res.ok) throw new Error();
        const data = await res.json();
        const results = (data.docs || [])
          .filter((d) => d.title)
          .map((d) => ({
            id: d.key,
            title: d.title,
            coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
            publishYear: String(d.first_publish_year || ''),
          }));
        setSearchSuggestions(results);
      } catch {
        setSearchSuggestions([]);
      } finally {
        setSearchLoading(false);
      }
    }, 400);
  };

  const pickSuggestion = (comic) => {
    const rawTitle = String(comic.title || '');
    const [titlePart, issuePart = ''] = rawTitle.split('#');
    const newItem = {
      comicTitle: titlePart.trim() || rawTitle,
      issueNumber: issuePart.trim() || String(comic.issueNumber || ''),
      note: '',
      completed: false,
      coverUrl: comic.coverUrl || '',
      publishYear: comic.publishYear || '',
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

  const removeFormItem = (index) => setFormItems((prev) => prev.filter((_, i) => i !== index));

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

  const submit = async (e) => {
    e.preventDefault();
    if (!currentUser?.uid) return;
    if (!String(form.name || '').trim()) { setFormError('Read list name is required.'); return; }
    setSubmitting(true);
    setFormError('');
    const payload = { name: form.name, description: form.description, isPublic: form.isPublic, items: formItems };
    try {
      if (editingId) {
        await updateReadList(currentUser.uid, editingId, payload);
      } else {
        await createReadList(currentUser.uid, currentUser.displayName || 'Reader', payload);
      }
      resetForm();
    } catch (err) {
      setFormError(getFirestoreErrorMessage(err, 'Could not save this read list. Please try again.'));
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
      setFormError(getFirestoreErrorMessage(err, 'Could not delete this read list.'));
    } finally {
      setListToDelete(null);
    }
  };

  // ── Community helpers ────────────────────────────────────────────────────────

  const sortedCommunity = useMemo(() => [...communityLists].sort((a, b) => {
    if (sortBy === 'likes') return (Number(b.likes) || 0) - (Number(a.likes) || 0);
    const da = a.createdAt?.toDate ? a.createdAt.toDate() : new Date(a.createdAt || 0);
    const db_ = b.createdAt?.toDate ? b.createdAt.toDate() : new Date(b.createdAt || 0);
    return db_ - da;
  }), [communityLists, sortBy]);

  const visibleCommunity = sortedCommunity.slice(0, visibleCount);

  const handleLike = async (list) => {
    if (!currentUser) return;
    const uid = currentUser.uid;
    const alreadyLiked = Array.isArray(list.likedBy) && list.likedBy.includes(uid);
    setLiking((prev) => ({ ...prev, [list.id]: true }));
    setCommunityLists((prev) => prev.map((l) => {
      if (l.id !== list.id) return l;
      const likedBy = alreadyLiked
        ? (l.likedBy || []).filter((id) => id !== uid)
        : [...(l.likedBy || []), uid];
      return { ...l, likedBy, likes: Math.max(0, (Number(l.likes) || 0) + (alreadyLiked ? -1 : 1)) };
    }));
    try {
      if (alreadyLiked) await unlikeReadList(list.id, uid);
      else await likeReadList(list.id, uid);
    } catch {
      setCommunityLists((prev) => prev.map((l) => {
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

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="lists-page container">
      <header className="lists-page-header fade-up">
        <div>
          <h1 className="section-title">Lists</h1>
          <p className="section-subtitle">
            {activeTab === 'mine'
              ? 'Organise what you want to read and track your progress.'
              : 'Browse public reading lists from the community.'}
          </p>
        </div>
        {activeTab === 'mine' && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowFormLocal(true)}
          >
            + Create List
          </button>
        )}
      </header>

      {/* ── Tabs ── */}
      <div className="lists-tabs fade-up">
        <button
          type="button"
          className={`lists-tab ${activeTab === 'mine' ? 'lists-tab--active' : ''}`}
          onClick={() => setActiveTab('mine')}
        >
          My Lists
          {lists.length > 0 && <span className="lists-tab-count">{lists.length}</span>}
        </button>
        <button
          type="button"
          className={`lists-tab ${activeTab === 'community' ? 'lists-tab--active' : ''}`}
          onClick={() => setActiveTab('community')}
        >
          Community
          {communityLists.length > 0 && <span className="lists-tab-count">{communityLists.length}</span>}
        </button>
        <button
          type="button"
          className={`lists-tab ${activeTab === 'pull' ? 'lists-tab--active' : ''}`}
          onClick={() => setActiveTab('pull')}
        >
          Pull List
          {pullItems.length > 0 && <span className="lists-tab-count">{pullItems.length}</span>}
        </button>
      </div>

      {/* ══════════════════════════ MY LISTS TAB ══════════════════════════ */}
      {activeTab === 'mine' && (
        <>
          <section className="readlists-stats fade-up">
            <div className="card readlists-stat"><strong>{lists.length}</strong><span>Total lists</span></div>
            <div className="card readlists-stat"><strong>{stats.publicCount}</strong><span>Public</span></div>
            <div className="card readlists-stat"><strong>{stats.privateCount}</strong><span>Private</span></div>
            <div className="card readlists-stat"><strong>{stats.totalItems}</strong><span>Total comics</span></div>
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

                {formError && <div className="alert alert-error">{formError}</div>}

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

                const coverItems = (list.items || []).filter((i) => i.coverUrl);
                const hasCovers = coverItems.length > 0;

                return (
                  <article key={list.id} className="card readlist-card">
                    {hasCovers && (
                      <div className="readlist-card-covers">
                        {coverItems.slice(0, 4).map((item, i) => (
                          <div key={i} className="readlist-cover-slot">
                            <img src={item.coverUrl} alt={item.comicTitle} loading="lazy" />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="readlist-card-body">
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
                                  {item.publishYear && <span className="readlist-item-year"> · {item.publishYear}</span>}
                                </span>
                              </div>
                              {item.note && <p className="readlist-item-note">{item.note}</p>}
                            </li>
                          );
                        })}
                      </ul>

                      {totalItems > 6 && <p className="readlist-overflow">+ {totalItems - 6} more</p>}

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
                    </div>
                  </article>
                );
              })
            )}
          </section>
        </>
      )}

      {/* ══════════════════════════ COMMUNITY TAB ══════════════════════════ */}
      {activeTab === 'community' && (
        <>
          <div className="dlists-controls fade-up">
            <span className="dlists-count">{communityLists.length} public lists</span>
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

          {communityLoading && <div className="spinner" style={{ marginTop: '2rem' }} />}
          {!communityLoading && communityError && <div className="alert alert-error fade-up">{communityError}</div>}
          {!communityLoading && !communityError && communityLists.length === 0 && (
            <div className="empty-state card fade-up">
              <div className="empty-icon">📋</div>
              <h3>No public lists yet</h3>
              <p>Be the first to publish a reading list.</p>
              <button type="button" className="btn btn-primary" onClick={() => setActiveTab('mine')}>
                Create a List
              </button>
            </div>
          )}

          {!communityLoading && visibleCommunity.length > 0 && (
            <section className="dlists-grid fade-up">
              {visibleCommunity.map((list) => {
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
                      {totalItems > 0 && <span className="badge badge-blue">{totalItems} comics</span>}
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

                    {list.description && <p className="dlist-card__desc">{list.description}</p>}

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
                            <span className="dlist-card__item-dot" />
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
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setActiveTab('mine')}
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          )}

          {!communityLoading && sortedCommunity.length > visibleCount && (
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
        </>
      )}

      {/* ══════════════════════════ PULL LIST TAB ══════════════════════════ */}
      {activeTab === 'pull' && (
        <>
          <div className="pull-header fade-up">
            <div>
              <h2 className="pull-title">Pull List</h2>
              <p className="pull-subtitle">Comics you want to read next — check them off as you go.</p>
            </div>
            <span className="badge badge-accent">{pullItems.filter((i) => !i.completed).length} to read</span>
          </div>

          {/* Search to add */}
          <div className="card pull-add-wrap fade-up">
            <div className="pull-search-row">
              <div className="rl-search-field-wrap">
                <input
                  type="text"
                  className="form-control"
                  placeholder="Search for a comic to add…"
                  value={pullSearch}
                  onChange={(e) => setPullSearch(e.target.value)}
                  autoComplete="off"
                />
                {(pullSuggestions.length > 0 || pullSearchLoading) && (
                  <ul className="rl-suggestions">
                    {pullSearchLoading && (
                      <li className="rl-suggestion-item rl-suggestion-loading">Searching…</li>
                    )}
                    {pullSuggestions.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="rl-suggestion-item"
                          onClick={() => addPullItem(s)}
                          disabled={pullAdding}
                        >
                          {s.coverUrl && <img src={s.coverUrl} alt="" className="rl-suggestion-thumb" />}
                          {s.title}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          {/* Pull list items */}
          {pullItems.length === 0 ? (
            <div className="empty-state fade-up">
              <div className="empty-icon">📋</div>
              <p>Your pull list is empty. Search for comics above to add them.</p>
            </div>
          ) : (
            <ul className="pull-list fade-up">
              {pullItems.map((item) => (
                <li key={item.id} className={`pull-item card ${item.completed ? 'pull-item--done' : ''}`}>
                  {item.coverUrl && (
                    <div className="pull-item__cover">
                      <img src={item.coverUrl} alt={item.comicTitle} loading="lazy" />
                    </div>
                  )}
                  <div className="pull-item__body">
                    <p className="pull-item__title" style={item.completed ? { textDecoration: 'line-through', opacity: 0.5 } : {}}>
                      {item.comicTitle}
                      {item.issueNumber && <span className="pull-item__issue"> #{item.issueNumber}</span>}
                    </p>
                    {item.publishYear && <p className="pull-item__year">{item.publishYear}</p>}
                    {item.note && <p className="pull-item__note">{item.note}</p>}
                  </div>
                  <div className="pull-item__actions">
                    <input
                      type="checkbox"
                      checked={Boolean(item.completed)}
                      onChange={() => togglePullItem(item)}
                      disabled={togglingPull[item.id]}
                      aria-label={item.completed ? 'Mark as unread' : 'Mark as read'}
                      className="pull-item__check"
                    />
                    <button
                      type="button"
                      className="pull-item__remove"
                      onClick={() => removePullItem(item.id)}
                      aria-label="Remove from pull list"
                    >✕</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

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
