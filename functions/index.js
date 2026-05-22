const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();

async function deleteDocsByQuery(queryBuilder, chunkSize = 350) {
  let totalDeleted = 0;

  // Keep fetching and deleting in chunks until query is empty.
  while (true) {
    const snap = await queryBuilder(chunkSize).get();
    if (snap.empty) break;

    const batch = db.batch();
    snap.docs.forEach((row) => batch.delete(row.ref));
    await batch.commit();

    totalDeleted += snap.docs.length;
    if (snap.docs.length < chunkSize) break;
  }

  return totalDeleted;
}

async function deleteUserFirestoreData(uid) {
  const result = {
    uid,
    deleted: {
      userProfile: 0,
      logsTree: 0,
      activityFeedPosts: 0,
      comments: 0,
      followsAsFollower: 0,
      followsAsFollowee: 0,
      ratings: 0,
      ratingSummaries: 0,
    },
  };

  // 1) Remove entire personal logs subtree (logs/{uid}/entries/*).
  await db.recursiveDelete(db.collection('logs').doc(uid));
  result.deleted.logsTree = 1;

  // 2) Remove user's own feed posts and nested comments.
  while (true) {
    const feedSnap = await db.collection('activityFeed').where('uid', '==', uid).limit(100).get();
    if (feedSnap.empty) break;

    for (const row of feedSnap.docs) {
      await db.recursiveDelete(row.ref);
      result.deleted.activityFeedPosts += 1;
    }

    if (feedSnap.docs.length < 100) break;
  }

  // 3) Remove comments authored by user on other posts.
  result.deleted.comments = await deleteDocsByQuery(
    (chunk) => db.collectionGroup('comments').where('uid', '==', uid).limit(chunk),
    300
  );

  // 4) Remove follows where user is follower or followee.
  result.deleted.followsAsFollower = await deleteDocsByQuery(
    (chunk) => db.collection('follows').where('followerId', '==', uid).limit(chunk),
    300
  );
  result.deleted.followsAsFollowee = await deleteDocsByQuery(
    (chunk) => db.collection('follows').where('followeeId', '==', uid).limit(chunk),
    300
  );

  // 5) Remove per-user ratings and prune empty comic summaries.
  const touchedComicKeys = new Set();
  while (true) {
    const ratingsSnap = await db.collectionGroup('ratings').where('uid', '==', uid).limit(300).get();
    if (ratingsSnap.empty) break;

    const batch = db.batch();
    ratingsSnap.docs.forEach((row) => {
      const comicKey = row.ref.parent?.parent?.id;
      if (comicKey) touchedComicKeys.add(comicKey);
      batch.delete(row.ref);
    });
    await batch.commit();

    result.deleted.ratings += ratingsSnap.docs.length;
    if (ratingsSnap.docs.length < 300) break;
  }

  for (const comicKey of touchedComicKeys) {
    const leftSnap = await db.collection('comicRatings').doc(comicKey).collection('ratings').limit(1).get();
    if (leftSnap.empty) {
      await db.collection('comicRatings').doc(comicKey).delete();
      result.deleted.ratingSummaries += 1;
    }
  }

  // 6) Remove user profile document.
  await db.collection('users').doc(uid).delete();
  result.deleted.userProfile = 1;

  return result;
}

// ── Reddit Trending Comics ────────────────────────────────────────────────────

const COMIC_SUBREDDITS = ['comicbooks', 'Marvel', 'DCcomics'];
const REDDIT_POSTS_PER_SUB = 6;

async function fetchSubredditHot(subreddit) {
  const res = await fetch(
    `https://www.reddit.com/r/${subreddit}/hot.json?limit=${REDDIT_POSTS_PER_SUB}&raw_json=1`,
    { headers: { 'User-Agent': 'PanelLog/1.0 Academic-Project' } }
  );
  if (!res.ok) throw new Error(`r/${subreddit} returned HTTP ${res.status}`);
  const json = await res.json();
  return (json?.data?.children || []).map(({ data: p }) => ({
    id: p.id,
    title: p.title,
    url: `https://www.reddit.com${p.permalink}`,
    score: p.score,
    numComments: p.num_comments,
    subreddit: p.subreddit,
    createdUtc: p.created_utc,
  }));
}

exports.getComicTrends = functions.https.onCall(async () => {
  const results = await Promise.allSettled(
    COMIC_SUBREDDITS.map((sub) => fetchSubredditHot(sub))
  );

  const posts = [];
  results.forEach((r) => {
    if (r.status === 'fulfilled') posts.push(...r.value);
  });

  const seen = new Set();
  return {
    posts: posts
      .filter((p) => {
        if (seen.has(p.id)) return false;
        seen.add(p.id);
        return true;
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 12),
  };
});

// ── Auth Cleanup ──────────────────────────────────────────────────────────────

// Automatic cleanup whenever an Auth user is deleted.
// This covers manual deletions from Firebase Console Auth dashboard as well.
exports.onAuthUserDeleteCleanup = functions.auth.user().onDelete(async (user) => {
  await deleteUserFirestoreData(user.uid);
});

// Optional admin callable to clean one uid explicitly.
exports.adminCleanupUserDataByUid = functions.https.onCall(async (data, context) => {
  const isAdmin = Boolean(context.auth?.token?.admin);
  if (!isAdmin) {
    throw new functions.https.HttpsError('permission-denied', 'Admin privileges required.');
  }

  const uid = String(data?.uid || '').trim();
  if (!uid) {
    throw new functions.https.HttpsError('invalid-argument', 'uid is required.');
  }

  try {
    const result = await deleteUserFirestoreData(uid);
    return { ok: true, result };
  } catch (err) {
    throw new functions.https.HttpsError('internal', err?.message || 'Failed to cleanup user data.');
  }
});
