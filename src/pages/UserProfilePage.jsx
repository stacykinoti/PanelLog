
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import {
  getUserProfile,
  getUserPublicLogs,
  computeProfileSummary,
  followUser,
  unfollowUser,
  isFollowing,
  getFollowers,
  getFollowing,
  saveFavoriteComics,
  saveProfile,
  subscribeToUserReadLists,
  subscribeToUserJournals,
  deleteJournalEntry,
  updateJournalEntry,
  getFirestoreErrorMessage,
} from '../firebase/services';
import ComicCard from '../components/ComicCard';
import PostDetailModal from '../components/PostDetailModal';
import './UserProfilePage.css';

const JOURNAL_PREVIEW_LIMIT = 340;

export default function UserProfilePage() {
  const { uid }            = useParams();
  const { currentUser, deleteAccount } = useAuth();
  const navigate           = useNavigate();

  const [profile,   setProfile]   = useState(null);
  const [logs,      setLogs]      = useState([]);
  const [summary,   setSummary]   = useState(null);
  const [following, setFollowing] = useState(false);
  const [followers, setFollowers] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [loading,   setLoading]   = useState(true);
  const [error,     setError]     = useState('');
  const [toggling,  setToggling]  = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [favoriteComics, setFavoriteComics] = useState([]);
  const [savingFavorites, setSavingFavorites] = useState(false);
  const [pickerSlot, setPickerSlot] = useState(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerResults, setPickerResults] = useState([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const pickerControllerRef = useRef(null);
  const [publicReadLists, setPublicReadLists] = useState([]);
  const [publicJournals, setPublicJournals] = useState([]);
  const [allUserJournals, setAllUserJournals] = useState([]);
  const [selectedPost, setSelectedPost] = useState(null);
  const [expandedJournals, setExpandedJournals] = useState({});
  const [editingJournal, setEditingJournal] = useState(null);
  const [journalError, setJournalError] = useState('');
  const [activeTab, setActiveTab] = useState('readLists');
  const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
  const [deleteStep, setDeleteStep] = useState('confirm');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [journalToDelete, setJournalToDelete] = useState(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editBio, setEditBio] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [editProfileError, setEditProfileError] = useState('');

  const isOwnProfile = currentUser?.uid === uid;

  const loadProfile = useCallback(async () => {
    if (!uid) return;
    setLoading(true);
    setError('');
    try {
      const [profileRes, logsRes, followersRes, followingRes] = await Promise.allSettled([
        getUserProfile(uid),
        getUserPublicLogs(uid),
        getFollowers(uid),
        getFollowing(uid),
      ]);

      const profileData = profileRes.status === 'fulfilled' ? profileRes.value : null;
      const logsData = logsRes.status === 'fulfilled' ? logsRes.value : [];
      const followersList = followersRes.status === 'fulfilled' ? followersRes.value : [];
      const followingList = followingRes.status === 'fulfilled' ? followingRes.value : [];

      setProfile(profileData);
      setLogs(logsData);
      setSummary(computeProfileSummary(logsData));
      setFollowers(followersList.length);
      setFollowingCount(followingList.length);
      setFavoriteComics(
        Array.isArray(profileData?.favoriteComics) ? profileData.favoriteComics.slice(0, 5) : []
      );

      if (currentUser && !isOwnProfile) {
        try {
          const alreadyFollowing = await isFollowing(currentUser.uid, uid);
          setFollowing(alreadyFollowing);
        } catch {
          setFollowing(false);
        }
      }

      const hasCriticalFailure = profileRes.status === 'rejected' && logsRes.status === 'rejected';
      if (hasCriticalFailure) {
        setError('You appear to be offline. Reconnect to load this profile.');
      }
    } catch (err) {
      console.error(err);
      setError('Could not load this profile. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [uid, currentUser, isOwnProfile]);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  useEffect(() => {
    if (!uid) return () => {};
    return subscribeToUserReadLists(uid, (rows) => setPublicReadLists(rows), { publicOnly: true });
  }, [uid]);

  useEffect(() => {
    if (!uid) return () => {};
    // For own profile: get all journals (public + private)
    // For other profiles: get only public journals
    return subscribeToUserJournals(
      uid,
      (rows) => {
        if (isOwnProfile) {
          setAllUserJournals(rows);
        }
        setPublicJournals(rows);
      },
      { publicOnly: !isOwnProfile }
    );
  }, [uid, isOwnProfile]);

  const openPicker = (slotIndex) => {
    setPickerSlot(slotIndex);
    setPickerSearch('');
    setPickerResults([]);
  };

  const closePicker = () => {
    if (pickerControllerRef.current) pickerControllerRef.current.abort();
    setPickerSlot(null);
    setPickerSearch('');
    setPickerResults([]);
    setPickerLoading(false);
  };

  const pickComic = async (item) => {
    const newFavs = [...favoriteComics, { comicTitle: item.title, coverUrl: item.coverUrl || '' }].slice(0, 5);
    setFavoriteComics(newFavs);
    closePicker();
    setSavingFavorites(true);
    try { await saveFavoriteComics(currentUser.uid, newFavs); } catch { /* silent */ }
    finally { setSavingFavorites(false); }
  };

  const removeFavorite = async (index) => {
    const newFavs = favoriteComics.filter((_, i) => i !== index);
    setFavoriteComics(newFavs);
    setSavingFavorites(true);
    try { await saveFavoriteComics(currentUser.uid, newFavs); } catch { /* silent */ }
    finally { setSavingFavorites(false); }
  };

  const openEditProfile = () => {
    setEditDisplayName(profile?.displayName || currentUser?.displayName || '');
    setEditBio(profile?.bio || '');
    setEditProfileError('');
    setEditProfileOpen(true);
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    const name = editDisplayName.trim();
    if (!name) { setEditProfileError('Display name is required.'); return; }
    setSavingProfile(true);
    setEditProfileError('');
    try {
      await saveProfile(uid, { displayName: name, bio: editBio.trim() });
      setProfile((p) => ({ ...p, displayName: name, bio: editBio.trim() }));
      setEditProfileOpen(false);
    } catch {
      setEditProfileError('Could not save profile. Please try again.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleFollowToggle = async () => {
    if (!currentUser) { navigate('/login'); return; }
    setToggling(true);
    try {
      if (following) {
        await unfollowUser(currentUser.uid, uid);
        setFollowing(false);
        setFollowers((n) => Math.max(0, n - 1));
      } else {
        await followUser(currentUser.uid, uid, currentUser.displayName || '');
        setFollowing(true);
        setFollowers((n) => n + 1);
      }
    } catch {
      // silent — UI state already reflects intent
    } finally {
      setToggling(false);
    }
  };

  useEffect(() => {
    if (pickerSlot === null) return;
    const q = pickerSearch.trim();
    if (q.length < 2) { setPickerResults([]); setPickerLoading(false); return; }
    const timer = setTimeout(() => {
      if (pickerControllerRef.current) pickerControllerRef.current.abort();
      const ctrl = new AbortController();
      pickerControllerRef.current = ctrl;
      setPickerLoading(true);
      const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=key,title,author_name,cover_i&limit=10`;
      fetch(url, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((json) => {
          if (ctrl.signal.aborted) return;
          setPickerResults(
            (json.docs || []).filter((d) => d.title).map((d) => ({
              id: d.key,
              title: d.title,
              author: d.author_name?.[0] || '',
              coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
            }))
          );
          setPickerLoading(false);
        })
        .catch((err) => { if (err?.name !== 'AbortError') setPickerLoading(false); });
    }, 350);
    return () => clearTimeout(timer);
  }, [pickerSearch, pickerSlot]);

  const openDeleteAccountModal = () => {
    setDeleteStep('confirm');
    setDeletePhrase('');
    setDeletePassword('');
    setDeleteError('');
    setShowDeleteAccountModal(true);
  };

  const closeDeleteAccountModal = () => {
    setShowDeleteAccountModal(false);
    setDeletePhrase('');
    setDeletePassword('');
    setDeleteError('');
  };

  const handleDeleteAccount = async () => {
    if (!isOwnProfile || !currentUser) return;
    setDeletingAccount(true);
    setDeleteError('');
    try {
      await deleteAccount(deletePassword);
      navigate('/', { replace: true });
    } catch (err) {
      if (err?.code === 'auth/password-required') {
        setDeleteError('Password is required to delete your account.');
      } else if (err?.code === 'auth/invalid-credential' || err?.code === 'auth/wrong-password') {
        setDeleteError('Incorrect password. Account was not deleted.');
      } else if (err?.code === 'auth/requires-recent-login') {
        setDeleteError('For security, please sign out and sign back in, then retry.');
      } else {
        setDeleteError('Could not delete your account right now. Please try again.');
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleDeleteJournal = (journalId) => {
    if (!isOwnProfile) return;
    setJournalToDelete(journalId);
  };

  const confirmDeleteJournal = async () => {
    if (!journalToDelete) return;
    try {
      await deleteJournalEntry(journalToDelete, currentUser?.uid || null);
      setEditingJournal(null);
      setJournalError('');
    } catch (err) {
      setJournalError(getFirestoreErrorMessage(err, 'Could not delete this journal entry.'));
    } finally {
      setJournalToDelete(null);
    }
  };

  const handleUpdateJournal = async (journalId, updates) => {
    if (!isOwnProfile || !currentUser?.uid) return;
    try {
      await updateJournalEntry(currentUser.uid, journalId, updates);
      setEditingJournal(null);
      setJournalError('');
    } catch (err) {
      setJournalError(getFirestoreErrorMessage(err, 'Could not update this journal entry.'));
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

  const toggleExpandJournal = (journalId) => {
    setExpandedJournals((prev) => ({
      ...prev,
      [journalId]: !prev[journalId],
    }));
  };

  const renderJournalPreview = (journal) => {
    const body = String(journal.body || '').trim();
    const hasLongBody = body.length > JOURNAL_PREVIEW_LIMIT;
    const isExpanded = Boolean(expandedJournals[journal.id]);
    const displayBody = hasLongBody && !isExpanded
      ? `${body.slice(0, JOURNAL_PREVIEW_LIMIT)}...`
      : body;

    return (
      <>
        <p className="journal-preview" style={{ marginBottom: hasLongBody ? '0.5rem' : '0' }}>
          {displayBody || 'No journal content provided.'}
        </p>
        {hasLongBody && (
          <button
            type="button"
            className="btn btn-ghost btn-sm journal-read-more"
            onClick={() => toggleExpandJournal(journal.id)}
            aria-expanded={isExpanded}
          >
            {isExpanded ? 'Show less' : 'Read more'}
          </button>
        )}
      </>
    );
  };

  if (loading) {
    return (
      <div className="profile-page container">
        <div className="spinner" style={{ marginTop: '4rem' }} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="profile-page container">
        <div className="alert alert-error" style={{ marginTop: '2rem' }}>{error}</div>
      </div>
    );
  }

  const displayName = profile?.displayName || 'Reader';
  const bio         = profile?.bio || '';
  const initials    = displayName.slice(0, 2).toUpperCase();

  return (
    <div className="profile-page container fade-up">
      {/* ── Profile header ── */}
      <header className="profile-header card">
        <div className="profile-avatar">{initials}</div>

        <div className="profile-info">
          <h1 className="profile-name">{displayName}</h1>
          {bio && <p className="profile-bio">{bio}</p>}

          <div className="profile-stats-row">
            <div className="profile-stat">
              <strong>{summary?.totalRead ?? 0}</strong>
              <span>Comic Books Logged</span>
            </div>
            <div className="profile-stat">
              <strong>{summary?.avgRating ?? '—'}</strong>
              <span>Avg Rating</span>
            </div>
            {(summary?.currentStreak ?? 0) > 0 && (
              <div className="profile-stat">
                <strong>{summary.currentStreak}d</strong>
                <span>Current Streak</span>
              </div>
            )}
            <div className="profile-stat">
              <strong>{followers}</strong>
              <span>Followers</span>
            </div>
            <div className="profile-stat">
              <strong>{followingCount}</strong>
              <span>Following</span>
            </div>
          </div>

          {summary?.topGenres?.length > 0 && (
            <div className="profile-genres">
              {summary.topGenres.map(({ genre }) => (
                <span key={genre} className="profile-genre-chip">{genre}</span>
              ))}
            </div>
          )}
        </div>

        {/* Follow / own-profile action */}
        <div className="profile-action">
          {isOwnProfile ? (
            <div style={{ display: 'grid', gap: '0.5rem', justifyItems: 'end' }}>
              <span className="badge badge-accent">Your Profile</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={openEditProfile}
              >
                Edit Profile
              </button>
              <button
                type="button"
                className="btn"
                onClick={openDeleteAccountModal}
                style={{ borderColor: '#d63b3b', color: '#d63b3b', backgroundColor: 'transparent' }}
              >
                Delete Account
              </button>
            </div>
          ) : (
            <button
              className={`btn ${following ? 'btn-ghost' : 'btn-primary'}`}
              onClick={handleFollowToggle}
              disabled={toggling}
            >
              {toggling ? '…' : following ? '✓ Following' : '+ Follow'}
            </button>
          )}
        </div>
      </header>

      {deleteError && (
        <div className="alert alert-error" style={{ marginTop: '1rem' }}>{deleteError}</div>
      )}

      {/* ── Tab Navigation ── */}
      <nav className="profile-tabs-nav">
        <button
          className={`profile-tab ${activeTab === 'favorite' ? 'active' : ''}`}
          onClick={() => setActiveTab('favorite')}
        >
          ⭐ Favourites
        </button>
        <button
          className={`profile-tab ${activeTab === 'readLists' ? 'active' : ''}`}
          onClick={() => setActiveTab('readLists')}
        >
          📚 Read Lists
          {publicReadLists.length > 0 && <span className="tab-badge">{publicReadLists.length}</span>}
        </button>
        <button
          className={`profile-tab ${activeTab === 'journals' ? 'active' : ''}`}
          onClick={() => setActiveTab('journals')}
        >
          ✍️ Journals
          {(isOwnProfile ? allUserJournals : publicJournals).length > 0 && <span className="tab-badge">{(isOwnProfile ? allUserJournals : publicJournals).length}</span>}
        </button>
        <button
          className={`profile-tab ${activeTab === 'logs' ? 'active' : ''}`}
          onClick={() => setActiveTab('logs')}
        >
          📖 Reading History
          {logs.length > 0 && <span className="tab-badge">{logs.length}</span>}
        </button>
      </nav>

      {/* ── Tab Content ── */}
      <div className="profile-tabs-content">
        {/* Favourites Tab */}
        {activeTab === 'favorite' && (
          <section className="card profile-favorite-comic">
            <div className="fav-section-head">
              <p className="fav-section-label">Favourite Comics</p>
              {savingFavorites && <span className="fav-saving-hint">Saving…</span>}
            </div>

            <div className="fav-grid">
              {Array.from({ length: 5 }).map((_, i) => {
                const item = favoriteComics[i];
                if (item) {
                  return (
                    <div key={i} className="fav-slot fav-slot--filled">
                      {item.coverUrl
                        ? <img src={item.coverUrl} alt={item.comicTitle} className="fav-slot__cover" loading="lazy" />
                        : <div className="fav-slot__ph"><span>{item.comicTitle[0]?.toUpperCase()}</span></div>
                      }
                      <div className="fav-slot__overlay">
                        <p className="fav-slot__title">{item.comicTitle}</p>
                      </div>
                      {isOwnProfile && (
                        <button
                          type="button"
                          className="fav-slot__remove"
                          onClick={() => removeFavorite(i)}
                          aria-label={`Remove ${item.comicTitle}`}
                        >✕</button>
                      )}
                    </div>
                  );
                }
                return (
                  <div
                    key={i}
                    className={`fav-slot${isOwnProfile ? ' fav-slot--empty' : ' fav-slot--ghost'}`}
                    onClick={isOwnProfile && favoriteComics.length <= i ? () => openPicker(i) : undefined}
                    role={isOwnProfile && favoriteComics.length <= i ? 'button' : undefined}
                    tabIndex={isOwnProfile && favoriteComics.length <= i ? 0 : undefined}
                    title={isOwnProfile ? 'Add a favourite comic' : undefined}
                    onKeyDown={isOwnProfile && favoriteComics.length <= i
                      ? (e) => e.key === 'Enter' && openPicker(i)
                      : undefined}
                  >
                    <div className="fav-slot__ph">
                      {isOwnProfile && favoriteComics.length <= i && <span className="fav-slot__add">+</span>}
                    </div>
                  </div>
                );
              })}
            </div>

            {favoriteComics.length === 0 && !isOwnProfile && (
              <p className="fav-empty-hint">{displayName} hasn't set any favourite comics yet.</p>
            )}
          </section>
        )}

        {/* Read Lists Tab */}
        {activeTab === 'readLists' && (
          <section className="card profile-public-block">
            <h3 style={{ marginBottom: '1rem' }}>Public Read Lists</h3>
            {publicReadLists.length === 0 ? (
              <p className="profile-public-empty">No public read lists yet.</p>
            ) : (
              <div className="profile-readlists-container">
                {publicReadLists.map((list) => (
                  <div key={list.id} className="profile-readlist-item">
                    <div className="readlist-header">
                      <h4 className="readlist-name">{list.name}</h4>
                      <span className="readlist-count">{(list.items || []).length} items</span>
                    </div>
                    {list.description && (
                      <p className="readlist-description">{list.description}</p>
                    )}
                    {(list.items || []).length > 0 && (
                      <ul className="readlist-items">
                        {(list.items || []).slice(0, 5).map((item, idx) => (
                          <li key={idx} className="readlist-item-entry">
                            <span className="item-title">{item.comicTitle}</span>
                            {item.issueNumber && <span className="item-issue">#{item.issueNumber}</span>}
                          </li>
                        ))}
                        {(list.items || []).length > 5 && (
                          <li className="readlist-item-more">
                            +{(list.items || []).length - 5} more items
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Journals Tab */}
        {activeTab === 'journals' && (
          <section className="card profile-public-block">
            <h3 style={{ marginBottom: '1rem' }}>
              {isOwnProfile ? 'My Journals' : 'Public Journals'}
            </h3>
            {journalError && <div className="alert alert-error" style={{ marginBottom: '1rem' }}>{journalError}</div>}
            {(isOwnProfile ? allUserJournals : publicJournals).length === 0 ? (
              <p className="profile-public-empty">
                {isOwnProfile ? 'No journals yet. Share your thoughts!' : 'No public journals yet.'}
              </p>
            ) : (
              <div style={{ display: 'grid', gap: '1rem' }}>
                {(isOwnProfile ? allUserJournals : publicJournals).map((entry) => (
                  <div key={entry.id} className="card" style={{ padding: '1rem', marginBottom: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'start', justifyContent: 'space-between', marginBottom: '0.75rem', paddingBottom: '0.75rem', borderBottom: '1px solid rgba(37, 51, 65, 0.6)' }}>
                      <div style={{ flex: 1 }}>
                        <h4 style={{ margin: '0 0 0.35rem', fontSize: '1rem', fontWeight: 700 }}>{entry.title}</h4>
                        <p style={{ margin: '0 0 0.25rem', color: '#b7c4cf', fontSize: '0.82rem' }}>
                          About {entry.comicTitle}{entry.issueNumber ? ` #${entry.issueNumber}` : ''}
                        </p>
                        <p style={{ margin: 0, color: '#8b98a5', fontSize: '0.78rem' }}>
                          {formatDateDetailed(entry.createdAt)}
                          {isOwnProfile && (
                            <>
                              <span style={{ margin: '0 0.4rem' }}>•</span>
                              <span>{entry.isPublic ? 'Public' : 'Private'}</span>
                            </>
                          )}
                        </p>
                      </div>
                      {isOwnProfile && (
                        <div style={{ display: 'flex', gap: '0.5rem', marginLeft: '1rem' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setEditingJournal(entry.id === editingJournal ? null : entry.id)}
                          >
                            {editingJournal === entry.id ? '×' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => handleDeleteJournal(entry.id)}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>

                    {entry.coverUrl && (
                      <div style={{ marginBottom: '0.75rem', borderRadius: '8px', overflow: 'hidden', maxHeight: '320px', backgroundColor: '#0b1117' }}>
                        <img
                          src={entry.coverUrl}
                          alt={entry.comicTitle || entry.title}
                          style={{ width: '100%', height: 'auto', maxHeight: '320px', objectFit: 'contain' }}
                        />
                      </div>
                    )}

                    {editingJournal === entry.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const formData = new FormData(e.currentTarget);
                          handleUpdateJournal(entry.id, {
                            title: formData.get('title'),
                            body: formData.get('body'),
                            isPublic: formData.get('isPublic') === 'on',
                          });
                        }}
                        style={{ display: 'grid', gap: '0.75rem' }}
                      >
                        <input
                          type="text"
                          name="title"
                          className="form-control"
                          defaultValue={entry.title}
                          placeholder="Journal title"
                          required
                        />
                        <textarea
                          name="body"
                          className="form-control"
                          defaultValue={entry.body}
                          placeholder="Journal content"
                          required
                          style={{ minHeight: '150px' }}
                        />
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem', color: '#8b98a5' }}>
                          <input type="checkbox" name="isPublic" defaultChecked={entry.isPublic} />
                          Make public
                        </label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button type="submit" className="btn btn-sm btn-primary">Save</button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setEditingJournal(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      renderJournalPreview(entry)
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab === 'logs' && (
          <section className="card profile-public-block">
            <h3 style={{ marginBottom: '1rem' }}>Reading History</h3>
            {logs.length === 0 ? (
              <p className="profile-public-empty">No public logs yet.</p>
            ) : (
              <div className="grid-auto">
                {logs.map((entry) => (
                  <ComicCard key={entry.id} entry={entry} onOpen={setSelectedPost} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {selectedPost && (
        <PostDetailModal item={selectedPost} onClose={() => setSelectedPost(null)} />
      )}

      {/* ── Favourite comic picker ── */}
      {pickerSlot !== null && (
        <div className="confirm-overlay" role="dialog" aria-modal="true" aria-label="Pick a favourite comic">
          <div className="confirm-modal fav-picker-modal">
            <div className="fav-picker-head">
              <h3>Pick Favourite #{pickerSlot + 1}</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={closePicker}>✕</button>
            </div>
            <input
              className="form-control"
              placeholder="Search comics or graphic novels…"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              autoFocus
            />
            {pickerLoading && <div className="spinner" style={{ marginTop: '0.75rem' }} />}
            {!pickerLoading && pickerResults.length > 0 && (
              <div className="fav-picker-results">
                {pickerResults.map((result) => (
                  <button
                    key={result.id}
                    type="button"
                    className="fav-picker-result"
                    onClick={() => pickComic(result)}
                  >
                    {result.coverUrl
                      ? <img src={result.coverUrl} alt={result.title} className="fav-picker-result__cover" loading="lazy" />
                      : <div className="fav-picker-result__ph">{result.title[0]?.toUpperCase()}</div>
                    }
                    <div className="fav-picker-result__info">
                      <p className="fav-picker-result__title">{result.title}</p>
                      {result.author && <p className="fav-picker-result__author">{result.author}</p>}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {!pickerLoading && pickerSearch.trim().length >= 2 && pickerResults.length === 0 && (
              <p style={{ color: 'var(--clr-muted)', fontSize: '0.88rem', marginTop: '0.75rem', textAlign: 'center' }}>
                No results — try a different title.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── Edit Profile modal ── */}
      {editProfileOpen && (
        <div className="confirm-overlay" role="dialog" aria-modal="true" aria-label="Edit profile">
          <div className="confirm-modal" style={{ maxWidth: '440px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0 }}>Edit Profile</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditProfileOpen(false)}>✕</button>
            </div>
            <form onSubmit={handleSaveProfile}>
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                <div>
                  <label style={{ fontSize: '0.82rem', color: 'var(--clr-muted)', display: 'block', marginBottom: '0.3rem' }}>
                    Display Name *
                  </label>
                  <input
                    className="form-control"
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    maxLength={50}
                    required
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.82rem', color: 'var(--clr-muted)', display: 'block', marginBottom: '0.3rem' }}>
                    Bio (optional)
                  </label>
                  <textarea
                    className="form-control"
                    rows={3}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    maxLength={200}
                    placeholder="Tell readers a bit about yourself..."
                    style={{ resize: 'vertical' }}
                  />
                  <small style={{ color: 'var(--clr-muted)', fontSize: '0.73rem' }}>{editBio.length}/200</small>
                </div>
                {editProfileError && <div className="alert alert-error">{editProfileError}</div>}
                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-ghost" onClick={() => setEditProfileOpen(false)}>Cancel</button>
                  <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                    {savingProfile ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Delete journal confirmation modal ── */}
      {journalToDelete && (
        <div className="confirm-overlay" role="dialog" aria-modal="true">
          <div className="confirm-modal">
            <div className="confirm-modal__icon">🗑️</div>
            <h3>Delete journal entry?</h3>
            <p>This journal entry will be permanently removed. This cannot be undone.</p>
            <div className="confirm-modal__actions">
              <button className="btn btn-ghost" onClick={() => setJournalToDelete(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmDeleteJournal}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete account multi-step modal ── */}
      {showDeleteAccountModal && (
        <div className="confirm-overlay" role="dialog" aria-modal="true">
          <div className="confirm-modal">
            {deleteStep === 'confirm' && (
              <>
                <div className="confirm-modal__icon">⚠️</div>
                <h3>Delete your account?</h3>
                <p>This will permanently delete your account, all your comic logs, journals, and read lists. This cannot be undone.</p>
                <div className="confirm-modal__actions">
                  <button className="btn btn-ghost" onClick={closeDeleteAccountModal}>Cancel</button>
                  <button className="btn btn-danger" onClick={() => setDeleteStep('phrase')}>Yes, continue</button>
                </div>
              </>
            )}
            {deleteStep === 'phrase' && (
              <>
                <div className="confirm-modal__icon">✍️</div>
                <h3>Type DELETE to confirm</h3>
                <p>To confirm you understand this is permanent, type <strong>DELETE</strong> in the box below.</p>
                <div className="form-group">
                  <input
                    className="form-control"
                    placeholder="Type DELETE"
                    value={deletePhrase}
                    onChange={(e) => setDeletePhrase(e.target.value)}
                    autoFocus
                  />
                </div>
                <div className="confirm-modal__actions">
                  <button className="btn btn-ghost" onClick={() => setDeleteStep('confirm')}>Back</button>
                  <button
                    className="btn btn-danger"
                    disabled={deletePhrase !== 'DELETE'}
                    onClick={() => setDeleteStep('password')}
                  >
                    Continue
                  </button>
                </div>
              </>
            )}
            {deleteStep === 'password' && (
              <>
                <div className="confirm-modal__icon">🔑</div>
                <h3>Enter your password</h3>
                <p>Re-enter your current password to complete account deletion.</p>
                <div className="form-group">
                  <input
                    className="form-control"
                    type="password"
                    placeholder="Your current password"
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    autoFocus
                  />
                </div>
                {deleteError && <div className="alert alert-error">{deleteError}</div>}
                <div className="confirm-modal__actions">
                  <button className="btn btn-ghost" onClick={() => setDeleteStep('phrase')} disabled={deletingAccount}>Back</button>
                  <button
                    className="btn btn-danger"
                    disabled={!deletePassword || deletingAccount}
                    onClick={handleDeleteAccount}
                  >
                    {deletingAccount ? 'Deleting…' : 'Delete Account'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
