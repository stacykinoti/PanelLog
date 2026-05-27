
import { useCallback, useEffect, useState } from 'react';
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
  saveFavoriteComic,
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
  const [favoriteComic, setFavoriteComic] = useState('');
  const [savingFavorite, setSavingFavorite] = useState(false);
  const [favoriteMessage, setFavoriteMessage] = useState('');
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
      setFavoriteComic(String(profileData?.favoriteComic || ''));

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

  const handleSaveFavoriteComic = async () => {
    if (!isOwnProfile || !currentUser?.uid) return;
    setSavingFavorite(true);
    setFavoriteMessage('');
    try {
      await saveFavoriteComic(currentUser.uid, favoriteComic);
      setFavoriteMessage('Favorite comic updated.');
    } catch {
      setFavoriteMessage('Could not save favorite comic right now.');
    } finally {
      setSavingFavorite(false);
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
        await followUser(currentUser.uid, uid);
        setFollowing(true);
        setFollowers((n) => n + 1);
      }
    } catch {
      // silent — UI state already reflects intent
    } finally {
      setToggling(false);
    }
  };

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
            <div className="profile-stat">
              <strong>{followers}</strong>
              <span>Followers</span>
            </div>
            <div className="profile-stat">
              <strong>{followingCount}</strong>
              <span>Following</span>
            </div>
          </div>
        </div>

        {/* Follow / own-profile action */}
        <div className="profile-action">
          {isOwnProfile ? (
            <div style={{ display: 'grid', gap: '0.5rem', justifyItems: 'end' }}>
              <span className="badge badge-accent">Your Profile</span>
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
          ⭐ Favorite Comic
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
        {/* Favorite Comic Tab */}
        {activeTab === 'favorite' && (
          <section className="card profile-favorite-comic">
            <h2 className="section-title" style={{ fontSize: '1.15rem', marginBottom: '0.75rem' }}>Favorite Comic</h2>
            {isOwnProfile ? (
              <div className="profile-favorite-edit">
                <input
                  className="form-control"
                  value={favoriteComic}
                  placeholder="Your all-time favorite comic"
                  onChange={(event) => setFavoriteComic(event.target.value)}
                />
                <button type="button" className="btn btn-primary" onClick={handleSaveFavoriteComic} disabled={savingFavorite}>
                  {savingFavorite ? 'Saving...' : 'Save'}
                </button>
              </div>
            ) : (
              <p className="profile-favorite-view">{profile?.favoriteComic || `${displayName} has not set a favorite comic yet.`}</p>
            )}
            {favoriteMessage && <p className="profile-favorite-message">{favoriteMessage}</p>}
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
