import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  createReadList,
  deleteReadList,
  getFirestoreErrorMessage,
  subscribeToUserReadLists,
  updateReadList,
} from '../firebase/services';
import './ReadListsPage.css';

const emptyForm = {
  name: '',
  description: '',
  isPublic: false,
  itemsText: '',
};

const toItems = (itemsText) => {
  return String(itemsText || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [comicTitle, issueNumber = ''] = line.split('#');
      return {
        comicTitle: String(comicTitle || '').trim(),
        issueNumber: String(issueNumber || '').trim(),
        completed: false,
      };
    })
    .filter((item) => item.comicTitle);
};

const itemsToText = (items = []) => (
  items
    .map((item) => {
      const title = String(item?.comicTitle || '').trim();
      const issue = String(item?.issueNumber || '').trim();
      return issue ? `${title} #${issue}` : title;
    })
    .join('\n')
);

export default function ReadListsPage({ showForm = false, onShowForm }) {
  const { currentUser } = useAuth();
  const [lists, setLists] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [error, setError] = useState('');
  const [showFormLocal, setShowFormLocal] = useState(showForm);
  const [savingCompletion, setSavingCompletion] = useState({});
  const [listToDelete, setListToDelete] = useState(null);

  useEffect(() => {
    setShowFormLocal(showForm);
  }, [showForm]);

  useEffect(() => {
    if (!currentUser?.uid) return () => {};

    return subscribeToUserReadLists(currentUser.uid, (rows) => {
      setLists(rows);
    });
  }, [currentUser?.uid]);

  const stats = useMemo(() => {
    const publicCount = lists.filter((l) => l.isPublic).length;
    const privateCount = Math.max(lists.length - publicCount, 0);
    const totalItems = lists.reduce((sum, row) => sum + (Array.isArray(row.items) ? row.items.length : 0), 0);
    return { publicCount, privateCount, totalItems };
  }, [lists]);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId('');
    setError('');
    setShowFormLocal(false);
    if (onShowForm) onShowForm(false);
  };

  const formatDateDetailed = (value) => {
    if (!value) return 'Recently created';
    const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (Number.isNaN(d.getTime())) return 'Recently created';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const getInitials = (name) => {
    const label = String(name || 'Reader').trim();
    if (!label) return 'R';
    const parts = label.split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() || '').join('') || 'R';
  };

  const toggleItemCompletion = async (listId, itemIndex) => {
    const list = lists.find((l) => l.id === listId);
    if (!list || !Array.isArray(list.items) || !list.items[itemIndex]) return;

    const key = `${listId}-${itemIndex}`;
    setSavingCompletion((prev) => ({ ...prev, [key]: true }));

    try {
      const updatedItems = list.items.map((item, idx) => {
        if (idx === itemIndex) {
          return { ...item, completed: !Boolean(item.completed) };
        }
        return item;
      });

      const payload = {
        name: list.name,
        description: list.description || '',
        isPublic: Boolean(list.isPublic),
        items: updatedItems,
      };

      await updateReadList(currentUser.uid, listId, payload);
    } catch (err) {
      console.error('Failed to save completion status:', err);
    } finally {
      setSavingCompletion((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!currentUser?.uid) return;

    if (!String(form.name || '').trim()) {
      setError('Read list name is required.');
      return;
    }

    setSubmitting(true);
    setError('');

    const payload = {
      name: form.name,
      description: form.description,
      isPublic: form.isPublic,
      items: toItems(form.itemsText),
    };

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
    setForm({
      name: list.name || '',
      description: list.description || '',
      isPublic: Boolean(list.isPublic),
      itemsText: itemsToText(list.items || []),
    });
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
        <Link to="/discover" className="btn btn-ghost">Explore Community</Link>
      </header>

      <section className="readlists-stats fade-up">
        <div className="card readlists-stat"><strong>{lists.length}</strong><span>Total lists</span></div>
        <div className="card readlists-stat"><strong>{stats.publicCount}</strong><span>Public</span></div>
        <div className="card readlists-stat"><strong>{stats.privateCount}</strong><span>Private</span></div>
        <div className="card readlists-stat"><strong>{stats.totalItems}</strong><span>Total books</span></div>
      </section>

      {showFormLocal && (
      <section className="card readlists-form-wrap fade-up">
        <h2>{editingId ? 'Edit Read List' : 'Create Read List'}</h2>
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
            placeholder="Short description"
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
          <textarea
            className="form-control"
            placeholder="One comic per line. Use optional issue with #, e.g. Saga #1"
            value={form.itemsText}
            onChange={(e) => setForm((f) => ({ ...f, itemsText: e.target.value }))}
          />

          <label className="readlists-visibility">
            <input
              type="checkbox"
              checked={form.isPublic}
              onChange={(e) => setForm((f) => ({ ...f, isPublic: e.target.checked }))}
            />
            <span>Make this list public and shareable</span>
          </label>

          {error && <div className="alert alert-error">{error}</div>}

          <div className="readlists-actions">
            <button className="btn btn-primary" disabled={submitting} type="submit">
              {submitting ? 'Saving...' : editingId ? 'Update List' : 'Create List'}
            </button>
            {editingId && (
              <button type="button" className="btn btn-ghost" onClick={resetForm}>Cancel Edit</button>
            )}
              {!editingId && (
                <button type="button" className="btn btn-ghost" onClick={resetForm}>Cancel</button>
              )}
            </div>
        </form>
      </section>
      )}

      <section className="readlists-grid fade-up">
        {lists.length === 0 ? (
          <div className="empty-state card">
            <div className="empty-icon">📚</div>
            <h3>No read lists yet</h3>
            <p>Create your first list to organize what you will read next.</p>
          </div>
        ) : (
          lists.map((list) => {
            const totalItems = (list.items || []).length;
            const completedItems = (list.items || []).filter((i) => i.completed).length;
            const progress = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;
            return (
            <article key={list.id} className="card readlist-card">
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
                        <p className="readlist-created-date">{formatDateDetailed(list.createdAt)}</p>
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
                    <li key={itemKey} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <input
                        type="checkbox"
                        checked={isCompleted}
                        onChange={() => toggleItemCompletion(list.id, index)}
                        disabled={isSaving}
                        style={{ cursor: isSaving ? 'not-allowed' : 'pointer', opacity: isSaving ? 0.6 : 1 }}
                        aria-label={`Mark ${item.comicTitle} as done`}
                      />
                      <span style={isCompleted ? { textDecoration: 'line-through', opacity: 0.6 } : {}}>
                        {item.comicTitle}{item.issueNumber ? ` #${item.issueNumber}` : ''}
                      </span>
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

              <div className="readlist-actions">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => startEdit(list)}>Edit</button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(list.id)}>Delete</button>
              </div>
            </article>
            );
          })
        )}
      </section>

      {listToDelete && (
        <div className="confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="del-list-title">
          <div className="confirm-modal">
            <h3 id="del-list-title">Delete Read List?</h3>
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
