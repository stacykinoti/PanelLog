import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import ActivityFeedCard from '../components/ActivityFeedCard';
import PostDetailModal from '../components/PostDetailModal';
import {
  getTrendingComics,
  subscribeToActivityFeed,
  subscribeToFollowingFeed,
  getFollowing,
  getUserLogs,
  discoverSimilarUsers,
  followUser,
  getPublicReadLists,
  getPublicJournals,
} from '../firebase/services';
import './DiscoverPage.css';

const formatScore = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const formatAge = (utc) => {
  if (!utc) return '';
  const diff = Math.floor((Date.now() / 1000) - utc);
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
};

export default function DiscoverPage({ onQuickLog }) {
  const { currentUser }          = useAuth();
  const [trending,   setTrending]    = useState([]);
  const [globalFeed, setGlobalFeed]  = useState([]);
  const [myFeed,     setMyFeed]      = useState([]);
  const [similar,    setSimilar]     = useState([]);
  const [tab,        setTab]         = useState('all');   // 'all' | 'foryou' | 'people'
  const [loadingTrending,  setLoadingTrending]  = useState(true);
  const [loadingPeople,    setLoadingPeople]    = useState(false);
  const [feedError, setFeedError] = useState('');
  const [selectedPost,     setSelectedPost]     = useState(null);
  const [followStates,     setFollowStates]     = useState({});   // uid => bool
  const [followingCount,   setFollowingCount]   = useState(0);
  const [followedUidSet,   setFollowedUidSet]   = useState(new Set());
  const [publicReadLists, setPublicReadLists] = useState([]);
  const [publicJournals, setPublicJournals] = useState([]);
  const [redditPosts,    setRedditPosts]    = useState([]);
  const [loadingReddit,  setLoadingReddit]  = useState(true);
  const [redditError,    setRedditError]    = useState('');
  const redditControllerRef = useRef(null);

    const formatDate = useCallback((value) => {
      if (!value) return 'Recently';
      const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
      if (Number.isNaN(d.getTime())) return 'Recently';
      return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    }, []);

  // Load trending titles
  const loadTrending = useCallback(async () => {
    setLoadingTrending(true);
    try { setTrending(await getTrendingComics()); }
    finally { setLoadingTrending(false); }
  }, []);

  useEffect(() => { loadTrending(); }, [loadTrending]);

  const loadReddit = useCallback(() => {
    if (redditControllerRef.current) redditControllerRef.current.abort();
    const controller = new AbortController();
    redditControllerRef.current = controller;
    setLoadingReddit(true);
    setRedditError('');

    Promise.allSettled(
      ['comicbooks', 'Marvel', 'DCcomics'].map((sub) =>
        fetch(`https://www.reddit.com/r/${sub}/hot.json?limit=6&raw_json=1`, { signal: controller.signal })
          .then((res) => (res.ok ? res.json() : Promise.reject()))
          .then((json) =>
            (json?.data?.children || []).map(({ data: p }) => ({
              id: p.id,
              title: p.title,
              url: `https://www.reddit.com${p.permalink}`,
              score: p.score,
              numComments: p.num_comments,
              subreddit: p.subreddit,
              createdUtc: p.created_utc,
            }))
          )
      )
    ).then((results) => {
      if (controller.signal.aborted) return;
      const posts = [];
      results.forEach((r) => { if (r.status === 'fulfilled') posts.push(...r.value); });
      const seen = new Set();
      setRedditPosts(
        posts
          .filter((p) => { if (seen.has(p.id)) return false; seen.add(p.id); return true; })
          .sort((a, b) => b.score - a.score)
          .slice(0, 12)
      );
      setLoadingReddit(false);
    }).catch((err) => {
      if (err?.name === 'AbortError') return;
      setRedditError('Could not load Reddit trends right now. Try refreshing.');
      setLoadingReddit(false);
    });
  }, []);

  useEffect(() => { loadReddit(); }, [loadReddit]);

  useEffect(() => {
    Promise.all([
      getPublicReadLists({ limitCount: 8 }).catch(() => []),
      getPublicJournals({ limitCount: 8 }).catch(() => []),
    ]).then(([lists, journals]) => {
      setPublicReadLists(Array.isArray(lists) ? lists : []);
      setPublicJournals(Array.isArray(journals) ? journals : []);
    });
  }, []);

  // Global activity feed (always subscribe)
  useEffect(() => {
    const unsub = subscribeToActivityFeed(
      (items) => {
        setGlobalFeed(items);
        if (items.length > 0) setFeedError('');
      },
      {
        onError: (err) => {
          const message = err?.code === 'permission-denied'
            ? 'Community feed access is blocked by Firestore rules. Please allow authenticated reads on activityFeed.'
            : 'Could not load community feed right now. Please retry shortly.';
          setFeedError(message);
        },
      }
    );
    return unsub;
  }, []);

  // "For You" feed — posts from people the current user follows
  useEffect(() => {
    if (!currentUser || tab !== 'foryou') {
      setMyFeed([]);
      return () => {};
    }

    let isActive = true;
    let unsub = () => {};

    getFollowing(currentUser.uid)
      .then((followingUids) => {
        if (!isActive) return;
        const followed = new Set((Array.isArray(followingUids) ? followingUids : []).map((x) => String(x)));
        setFollowingCount(followed.size);
        setFollowedUidSet(followed);
        if (!followingUids?.length) {
          setMyFeed([]);
          return;
        }
        unsub = subscribeToFollowingFeed(
          currentUser.uid,
          (items) => setMyFeed(items),
          {
            onError: (err) => {
              const code = String(err?.code || '').replace('firestore/', '');
              if (code === 'permission-denied') {
                setFeedError('For You feed access is blocked by Firestore rules for follows/activityFeed.');
                return;
              }
              // For transient/index errors, keep fallback feed without a hard-blocking banner.
              setFeedError('');
            },
          }
        );
      })
      .catch((err) => {
        if (!isActive) return;
        setMyFeed([]);
        setFollowingCount(0);
        setFollowedUidSet(new Set());
        const message = err?.code === 'permission-denied'
          ? 'Following list access is blocked by Firestore rules.'
          : 'Could not load your following list right now.';
        setFeedError(message);
      });

    return () => {
      isActive = false;
      unsub();
    };
  }, [currentUser, tab]);

  // Discover similar users — loaded on demand when tab switches to 'people'
  useEffect(() => {
    if (tab !== 'people' || !currentUser) return;
    setLoadingPeople(true);
    Promise.all([
      getUserLogs(currentUser.uid, { limitCount: 150 }),
      getFollowing(currentUser.uid).catch(() => []),
    ])
      .then(async ([logs, followingUids]) => {
        const followed = new Set((Array.isArray(followingUids) ? followingUids : []).map((x) => String(x)));
        setFollowedUidSet(followed);
        setFollowingCount(followed.size);

        const titles = [...new Set((logs || []).map((l) => l.comicTitle).filter(Boolean))];
        const users  = await discoverSimilarUsers(currentUser.uid, titles);
        const filteredUsers = (users || []).filter((u) => u?.uid && !followed.has(String(u.uid)));

        setSimilar(filteredUsers);

        const states = {};
        filteredUsers.forEach((u) => {
          states[u.uid] = false;
        });
        setFollowStates(states);
      })
      .catch(() => {
        setSimilar([]);
        setFollowStates({});
        setFollowedUidSet(new Set());
      })
      .finally(() => setLoadingPeople(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, currentUser]);

  const handleFollowToggle = async (targetUid) => {
    if (!currentUser || !targetUid) return;
    const alreadyFollowing = followedUidSet.has(String(targetUid)) || Boolean(followStates[targetUid]);
    if (alreadyFollowing) return;

    setFollowStates((s) => ({ ...s, [targetUid]: true }));
    try {
      await followUser(currentUser.uid, targetUid);
      setFollowedUidSet((prev) => {
        const next = new Set(prev);
        next.add(String(targetUid));
        return next;
      });
      setSimilar((prev) => prev.filter((u) => String(u?.uid) !== String(targetUid)));
      setFollowingCount((n) => n + 1);
    } catch {
      setFollowStates((s) => ({ ...s, [targetUid]: false })); // revert
    }
  };

  const fallbackTrendingLogs = useMemo(() => {
    const toMs = (value) => {
      if (!value) return 0;
      if (typeof value?.toDate === 'function') {
        const d = value.toDate();
        return Number.isNaN(d.getTime()) ? 0 : d.getTime();
      }
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    };

    return [...globalFeed]
      .filter((item) => item?.uid !== currentUser?.uid)
      .sort((a, b) => {
        const byRating = Number(b?.rating || 0) - Number(a?.rating || 0);
        if (byRating !== 0) return byRating;
        return toMs(b?.createdAt) - toMs(a?.createdAt);
      })
      .slice(0, 5);
  }, [globalFeed, currentUser?.uid]);

  const trendingPreviewByTitle = useMemo(() => {
    const map = new Map();
    [...globalFeed]
      .filter((item) => item?.id && item?.comicTitle)
      .forEach((item) => {
        if (!map.has(item.comicTitle)) {
          map.set(item.comicTitle, item);
        }
      });
    return map;
  }, [globalFeed]);

  const activeFeed = (tab === 'foryou'
    ? (followingCount > 0
      ? (myFeed.length > 0 ? myFeed : fallbackTrendingLogs)
      : fallbackTrendingLogs)
    : globalFeed)
    .filter((item) => item.uid !== currentUser?.uid);

  const hasTasteMatches = similar.some((u) => Number(u?.sharedCount || 0) > 0);

  return (
    <div className="discover-page container">
      <header className="discover-header fade-up">
        <div>
          <h1 className="section-title">Discover</h1>
          <p className="section-subtitle">
            Track what the community is reading and find readers who share your taste.
          </p>
        </div>
        <div className="discover-actions">
          <button className="btn btn-ghost" onClick={loadTrending}>Refresh Trends</button>
        </div>
      </header>

      {/* ── Feed tabs ── */}
      <div className="discover-tabs fade-up">
        <button
          className={`discover-tab ${tab === 'all' ? 'active' : ''}`}
          onClick={() => setTab('all')}
        >
          🌍 All
        </button>
        <button
          className={`discover-tab ${tab === 'foryou' ? 'active' : ''}`}
          onClick={() => setTab('foryou')}
        >
          ⭐ For You
        </button>
        <button
          className={`discover-tab ${tab === 'people' ? 'active' : ''}`}
          onClick={() => setTab('people')}
        >
          👥 Discover People
        </button>
      </div>

      {/* ── People tab ── */}
      {tab === 'people' && (
        <section className="discover-people fade-up">
          <p className="discover-people-hint">
            {hasTasteMatches
              ? 'Readers with comic tastes similar to yours are ranked first.'
              : 'Starter suggestions from existing readers while your personal taste graph grows.'}
          </p>

          {loadingPeople ? (
            <div className="spinner" />
          ) : similar.length === 0 ? (
            <div className="empty-state card">
              <div className="empty-icon">🔍</div>
              <h3>No similar readers found yet</h3>
              <p>Log more comics to unlock personalised peer recommendations.</p>
            </div>
          ) : (
            <div className="similar-list">
              {similar.map((u) => (
                <div key={u.uid || u.id || u.displayName || String(similar.indexOf(u))} className="similar-card card">
                  <div className="similar-avatar">
                    {String(u?.displayName || 'Reader').slice(0, 2).toUpperCase()}
                  </div>
                  <div className="similar-info">
                    <Link to={`/profile/${u.uid || ''}`} className="similar-name">
                      {String(u?.displayName || 'Reader')}
                    </Link>
                    <p className="similar-meta">
                      {Number(u?.sharedCount || 0) > 0
                        ? `${Number(u?.sharedCount || 0)} shared title${Number(u?.sharedCount || 0) !== 1 ? 's' : ''}${u?.topTitle ? ` · started with "${u.topTitle}"` : ''}`
                        : 'Suggested reader to follow'}
                    </p>
                  </div>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => u?.uid && handleFollowToggle(u.uid)}
                    disabled={!u?.uid}
                  >
                    + Follow
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── Feed + Trending layout (All & For You) ── */}
      {tab !== 'people' && (
        <section className="discover-panels">
          {feedError && (
            <div className="alert alert-error" style={{ marginBottom: '0.8rem' }}>
              {feedError}
            </div>
          )}

          {/* Trending */}
          <div className="card discover-trending fade-up">
            <h2 className="discover-subtitle">Trending Titles</h2>

            {loadingTrending ? (
              <div className="spinner" />
            ) : trending.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📈</div>
                <p>Not enough logs yet to calculate trends.</p>
              </div>
            ) : (
              <ol className="trending-list">
                {trending.map((item) => (
                  <li key={item.title} className="trending-item">
                    <button
                      type="button"
                      className="trending-item-button"
                      onClick={() => {
                        const preview = trendingPreviewByTitle.get(item.title);
                        if (preview) setSelectedPost(preview);
                      }}
                      disabled={!trendingPreviewByTitle.has(item.title)}
                      aria-label={`Open discussion for ${item.title}`}
                    >
                      <div>
                        <h3>{item.title}</h3>
                        <p>{item.logs} community logs</p>
                      </div>
                      <div className="trending-meta">
                        {item.avgRating ? `${item.avgRating}★` : '—'}
                      </div>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* Live feed */}
          <aside className="card discover-feed fade-up">
            <h2 className="discover-subtitle">
              {tab === 'foryou'
                ? (followingCount > 0 ? 'From People You Follow' : 'Trending Picks For You')
                : 'Live Community Feed'}
              <span className="live-dot" title="Real-time" />
            </h2>

            <div className="discover-feed-list">
              {activeFeed.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon">🌍</div>
                  <p>
                    {tab === 'foryou'
                      ? (followingCount > 0
                        ? 'Follow more readers to see their logs here.'
                        : 'No trending logs available yet. Log comics to help grow recommendations.')
                      : 'No recent community activity yet.'}
                  </p>
                </div>
              ) : (
                activeFeed.map((item) => (
                  <ActivityFeedCard
                    key={item.id}
                    item={item}
                    onClick={() => setSelectedPost(item)}
                  />
                ))
              )}
            </div>
          </aside>
        </section>
      )}

      {tab !== 'people' && (
        <section className="discover-community-extensions fade-up">
          <article className="card discover-extension-card">
            <h2 className="discover-subtitle">Public Read Lists</h2>
            {publicReadLists.length === 0 ? (
              <p className="discover-extension-empty">No public read lists shared yet.</p>
            ) : (
              <ul className="discover-extension-list">
                {publicReadLists.slice(0, 4).map((list) => (
                  <li key={list.id}>
                      <div className="discover-public-meta">
                        <Link to={`/profile/${list.uid}`}>{list.name}</Link>
                        <span>
                          by {list.displayName || 'Reader'} • {formatDate(list.createdAt)}
                        </span>
                      </div>
                      <span>{(list.items || []).length} items</span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="card discover-extension-card">
            <h2 className="discover-subtitle">Public Journals</h2>
            {publicJournals.length === 0 ? (
              <p className="discover-extension-empty">No journals published yet.</p>
            ) : (
              <ul className="discover-extension-list">
                {publicJournals.slice(0, 4).map((entry) => (
                  <li key={entry.id}>
                    <Link to={`/profile/${entry.uid}`}>{entry.title}</Link>
                    <span>{entry.comicTitle}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        </section>
      )}

      {/* ── Reddit Trending Comics ── */}
      {tab !== 'people' && (
        <section className="card reddit-trending fade-up">
          <div className="reddit-trending-header">
            <h2 className="discover-subtitle">
              <svg className="reddit-logo" width="22" height="22" viewBox="0 0 20 20" fill="none">
                <circle cx="10" cy="10" r="10" fill="#FF4500"/>
                <path d="M16.67 10a1.47 1.47 0 0 0-2.48-1.06 7.24 7.24 0 0 0-3.9-1.23l.66-3.1 2.14.45a1.04 1.04 0 1 0 .11-.5l-2.38-.5a.25.25 0 0 0-.3.19l-.74 3.47a7.26 7.26 0 0 0-3.9 1.22A1.47 1.47 0 1 0 4.1 11.3a2.85 2.85 0 0 0 0 .36c0 1.83 2.13 3.32 4.76 3.32s4.76-1.49 4.76-3.32a2.85 2.85 0 0 0 0-.36A1.47 1.47 0 0 0 16.67 10zM7.5 11.04a1.04 1.04 0 1 1 1.04 1.04 1.04 1.04 0 0 1-1.04-1.04zm5.82 2.75a3.6 3.6 0 0 1-2.82.9 3.6 3.6 0 0 1-2.82-.9.17.17 0 0 1 .24-.24 3.27 3.27 0 0 0 2.58.74 3.27 3.27 0 0 0 2.58-.74.17.17 0 0 1 .24.24zm-.19-1.71a1.04 1.04 0 1 1 1.04-1.04 1.04 1.04 0 0 1-1.04 1.04z" fill="white"/>
              </svg>
              Trending on Reddit
            </h2>
            <div className="reddit-trending-actions">
              <span className="reddit-source-label">r/comicbooks · r/Marvel · r/DCcomics</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={loadReddit}
                disabled={loadingReddit}
              >
                {loadingReddit ? '...' : '↻ Refresh'}
              </button>
            </div>
          </div>

          {loadingReddit && <div className="spinner" />}

          {!loadingReddit && redditError && (
            <div className="alert alert-error">{redditError}</div>
          )}

          {!loadingReddit && !redditError && redditPosts.length === 0 && (
            <div className="empty-state">
              <p>No Reddit posts found right now. Try refreshing.</p>
            </div>
          )}

          {!loadingReddit && redditPosts.length > 0 && (
            <ol className="reddit-post-list">
              {redditPosts.map((post) => (
                <li key={post.id}>
                  <a
                    href={post.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="reddit-post"
                  >
                    <div className="reddit-post__score">
                      <span>▲</span>
                      <span>{formatScore(post.score)}</span>
                    </div>
                    <div className="reddit-post__body">
                      <p className="reddit-post__title">{post.title}</p>
                      <div className="reddit-post__meta">
                        <span className="reddit-badge">r/{post.subreddit}</span>
                        <span>💬 {post.numComments.toLocaleString()}</span>
                        <span>{formatAge(post.createdUtc)}</span>
                      </div>
                    </div>
                  </a>
                </li>
              ))}
            </ol>
          )}

          <p className="reddit-attribution">Sourced from Reddit's public API · Links open in Reddit</p>
        </section>
      )}

      {/* ── Post detail modal ── */}
      {selectedPost && (
        <PostDetailModal item={selectedPost} onClose={() => setSelectedPost(null)} />
      )}
    </div>
  );
}