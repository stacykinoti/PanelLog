import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  onSnapshot,
  setDoc,
  writeBatch,
  arrayUnion,
  arrayRemove,
  increment,
} from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import { db, auth, isFirebaseEnabled, getFirebaseSetupIssues } from './config';

// ── Constants & Configuration ─────────────────────────────────────────────────
const LOGS_UPDATED_EVENT = 'panellog:logs:updated';
const FEED_MIRROR_QUEUE_KEY = 'panellog_pending_feed_mirrors';
const FIREBASE_TIMEOUT_MS = 8000;
const DEFAULT_READ_CACHE_TTL_MS = 12000;
const WRITE_RETRY_CODES = new Set([
  'deadline-exceeded',
  'unavailable',
  'resource-exhausted',
  'aborted',
  'internal',
]);
const READ_RETRY_CODES = new Set([
  'deadline-exceeded',
  'unavailable',
  'aborted',
  'internal',
]);
const FIREBASE_WRITE_TIMEOUT_MS = 12000;

// ── Timeout & Retry Helpers ───────────────────────────────────────────────────

const withFirebaseTimeout = async (task, label, options = {}) => {
  const {
    timeoutMs = FIREBASE_TIMEOUT_MS,
    retries = 0,
    fallbackValue,
  } = options;

  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    let timer;
    try {
      const operation = typeof task === 'function' ? task() : task;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      });

      // eslint-disable-next-line no-await-in-loop
      return await Promise.race([operation, timeout]);
    } catch (err) {
      lastError = err;
      const isTimeout = err instanceof Error && err.message.includes(`${label} timed out`);

      if (!isTimeout) throw err;
      if (attempt < retries) continue;
      if (fallbackValue !== undefined) return fallbackValue;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryableWriteError = (err) => {
  const code = err?.code ? String(err.code).replace('firestore/', '') : '';
  return WRITE_RETRY_CODES.has(code);
};

const runFirestoreWrite = async (task, label, retries = 2) => {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const operation = typeof task === 'function' ? task() : task;
      // eslint-disable-next-line no-await-in-loop
      return await operation;
    } catch (err) {
      lastError = err;
      if (!isRetryableWriteError(err) || attempt === retries) break;

      // eslint-disable-next-line no-await-in-loop
      await sleep(300 * (attempt + 1));
    }
  }

  if (lastError instanceof Error) {
    lastError.message = `${label} failed: ${lastError.message}`;
  }
  throw lastError;
};

const runFirestoreWriteWithTimeout = async (
  task,
  label,
  options = {}
) => {
  const {
    timeoutMs = FIREBASE_WRITE_TIMEOUT_MS,
    retries = 2,
  } = options;

  return withFirebaseTimeout(
    () => runFirestoreWrite(task, label, retries),
    label,
    { timeoutMs, retries: 0 }
  );
};

const isOfflineReadError = (err) => {
  const code = err?.code ? String(err.code).replace('firestore/', '') : '';
  const msg = err?.message ? String(err.message).toLowerCase() : '';
  return code === 'unavailable' || msg.includes('client is offline') || msg.includes('offline');
};

const isRetryableReadError = (err) => {
  const code = err?.code ? String(err.code).replace('firestore/', '') : '';
  return READ_RETRY_CODES.has(code);
};

const runFirestoreRead = async (task, label, fallbackValue, retries = 1) => {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const operation = typeof task === 'function' ? task() : task;
      // eslint-disable-next-line no-await-in-loop
      return await operation;
    } catch (err) {
      lastError = err;
      if (!isRetryableReadError(err) || attempt === retries) break;

      // eslint-disable-next-line no-await-in-loop
      await sleep(250 * (attempt + 1));
    }
  }

  if (isOfflineReadError(lastError)) {
    return fallbackValue;
  }

  throw lastError;
};

// ── Error Message Utilities ───────────────────────────────────────────────────

export const getFirestoreErrorMessage = (err, fallback = 'Could not complete that action.') => {
  const code = err?.code ? String(err.code).replace('firestore/', '') : '';

  if (code === 'already-exists') {
    return 'You already logged this comic. Edit your existing entry instead of logging it again.';
  }

  if (code === 'invalid-argument') {
    return err?.message || 'Invalid data sent to Firestore. Check required fields.';
  }

  if (code === 'permission-denied') {
    return 'Permission denied by Firestore rules. Check read/write rules for this collection.';
  }
  if (code === 'unauthenticated') {
    return 'You are not authenticated. Please sign in again and retry.';
  }
  if (code === 'failed-precondition') {
    return 'Firestore index/rule precondition failed. Check console logs and Firestore indexes.';
  }
  if (code === 'deadline-exceeded' || code === 'unavailable') {
    return 'Firestore is taking too long to respond. Please retry in a moment.';
  }
  if (code === 'resource-exhausted') {
    return 'Firestore quota or rate limit reached. Please retry shortly.';
  }

  if (err?.message) return err.message;
  return fallback;
};

// ── Cache & Event Bus Helpers ─────────────────────────────────────────────────

const readCache = new Map();

const getCachedRead = (key) => {
  const cached = readCache.get(key);
  if (!cached) return null;
  if (Date.now() > cached.expiresAt) {
    readCache.delete(key);
    return null;
  }
  return cached.value;
};

const getCachedReadAnyAge = (key) => {
  const cached = readCache.get(key);
  return cached ? cached.value : null;
};

const setCachedRead = (key, value, ttlMs = DEFAULT_READ_CACHE_TTL_MS) => {
  readCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
  return value;
};

const invalidateReadCache = (prefixes = []) => {
  if (!Array.isArray(prefixes) || prefixes.length === 0) return;
  [...readCache.keys()].forEach((key) => {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      readCache.delete(key);
    }
  });
};

const loadPendingFeedMirrors = () => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FEED_MIRROR_QUEUE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const savePendingFeedMirrors = (list) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FEED_MIRROR_QUEUE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors.
  }
};

const enqueuePendingFeedMirror = (entry) => {
  const next = [
    ...loadPendingFeedMirrors().filter((x) => x?.feedId !== entry?.feedId),
    entry,
  ];
  savePendingFeedMirrors(next.slice(-50));
};

const flushPendingFeedMirrors = async () => {
  if (!isFirebaseEnabled || !db) return;

  const queue = loadPendingFeedMirrors();
  if (!queue.length) return;

  const remaining = [];
  for (const item of queue) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await runFirestoreWriteWithTimeout(
        () => setDoc(doc(db, 'activityFeed', item.feedId), item.payload, { merge: true }),
        'flushPendingFeedMirror',
        { retries: 1, timeoutMs: 7000 }
      );
    } catch {
      remaining.push(item);
    }
  }

  savePendingFeedMirrors(remaining);
};

const emitLogUpdate = (uid) => {
  if (!uid) return;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(LOGS_UPDATED_EVENT, { detail: { uid } }));
};

export const subscribeToLogUpdates = (uid, callback) => {
  if (typeof window === 'undefined') return () => {};
  const handler = (event) => {
    const changedUid = event?.detail?.uid;
    if (!uid || changedUid === uid) callback?.(event);
  };

  window.addEventListener(LOGS_UPDATED_EVENT, handler);
  return () => window.removeEventListener(LOGS_UPDATED_EVENT, handler);
};

// ── Validation & Normalization ────────────────────────────────────────────────

const sanitizeDiagError = (err) => {
  if (err instanceof Error) {
    return getFirestoreErrorMessage(err, err.message);
  }
  return 'Unknown diagnostic error.';
};

const ensureFirebaseWriteReady = (opLabel) => {
  const setupIssues = getFirebaseSetupIssues();
  if (setupIssues.length > 0) {
    const err = new Error(`Firebase config is incomplete for ${opLabel}. Missing: ${setupIssues.join(', ')}`);
    err.code = 'invalid-argument';
    throw err;
  }
  if (!db) {
    const err = new Error(`Firestore is not initialized for ${opLabel}.`);
    err.code = 'failed-precondition';
    throw err;
  }
};

const normalizeLogEntry = (entry) => {
  const comicTitle = String(entry?.comicTitle || '').trim();
  if (!comicTitle) {
    const err = new Error('Comic title is required.');
    err.code = 'invalid-argument';
    throw err;
  }

  const ratingNumber = Number(entry?.rating);
  if (!Number.isFinite(ratingNumber) || ratingNumber <= 0) {
    const err = new Error('Rating must be a number greater than 0.');
    err.code = 'invalid-argument';
    throw err;
  }

  return {
    comicTitle,
    issueNumber: String(entry?.issueNumber || '').trim(),
    rating: Math.max(0, Math.min(5, ratingNumber)),
    synopsis: String(entry?.synopsis || '').trim().slice(0, 500),
    reflection: String(entry?.reflection || '').trim().slice(0, 800),
    coverUrl: String(entry?.coverUrl || '').trim(),
    publishYear: String(entry?.publishYear || '').trim(),
    genre: String(entry?.genre || '').trim(),
  };
};

// ── Comics & Comic Keys ───────────────────────────────────────────────────────

export const createComicKey = (comicTitle, issueNumber = '') => {
  const title = String(comicTitle || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const issue = String(issueNumber || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!title) return '';
  return issue ? `${title}--${issue}` : title;
};

const nowIso = () => new Date().toISOString();
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ── User Profile ──────────────────────────────────────────────────────────────

/** Create or overwrite the user document on first login / registration. */
export const createUserProfile = async (uid, data) => {
  ensureFirebaseWriteReady('createUserProfile');

  const ref = doc(db, 'users', uid);
  await runFirestoreWrite(
    () => setDoc(ref, { ...data, createdAt: serverTimestamp() }, { merge: true }),
    'createUserProfile'
  );
};

/** Fetch a single user document. */
export const getUserProfile = async (uid) => {
  const snap = await runFirestoreRead(
    () => getDoc(doc(db, 'users', uid)),
    'getUserProfile',
    null,
    1
  );
  if (!snap) return null;
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
};

/** Update specific fields of a user document. */
export const updateUserProfile = async (uid, data) => {
  ensureFirebaseWriteReady('updateUserProfile');
  await runFirestoreWrite(() => updateDoc(doc(db, 'users', uid), data), 'updateUserProfile');
};

/** Save the user's annual reading goal (comics count). */
export const saveReadingGoal = async (uid, goal) => {
  ensureFirebaseWriteReady('saveReadingGoal');
  await runFirestoreWrite(
    () => setDoc(doc(db, 'users', uid), {
      readingGoal: Math.max(0, Math.floor(Number(goal) || 0)),
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'saveReadingGoal'
  );
};

/** Save the user's favorite comic in their profile document. */
export const saveFavoriteComic = async (uid, favoriteComic) => {
  ensureFirebaseWriteReady('saveFavoriteComic');

  await runFirestoreWrite(
    () => setDoc(doc(db, 'users', uid), {
      favoriteComic: String(favoriteComic || '').trim(),
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'saveFavoriteComic'
  );
};

/** Save the user's ordered list of up to 5 favourite comics. */
export const saveFavoriteComics = async (uid, items) => {
  ensureFirebaseWriteReady('saveFavoriteComics');
  const sanitized = (Array.isArray(items) ? items : [])
    .slice(0, 5)
    .map((item) => ({
      comicTitle: String(item?.comicTitle || '').trim(),
      coverUrl:   String(item?.coverUrl   || '').trim(),
    }))
    .filter((item) => item.comicTitle);
  await runFirestoreWrite(
    () => setDoc(doc(db, 'users', uid), {
      favoriteComics: sanitized,
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'saveFavoriteComics'
  );
};

const normalizeReadListPayload = (payload = {}) => {
  const name = String(payload?.name || '').trim();
  if (!name) {
    const err = new Error('Read list name is required.');
    err.code = 'invalid-argument';
    throw err;
  }

  const items = Array.isArray(payload?.items)
    ? payload.items
      .map((item) => ({
        comicTitle: String(item?.comicTitle || '').trim(),
        issueNumber: String(item?.issueNumber || '').trim(),
        note: String(item?.note || '').trim(),
        completed: Boolean(item?.completed),
      }))
      .filter((item) => item.comicTitle)
    : [];

  return {
    name,
    description: String(payload?.description || '').trim(),
    isPublic: Boolean(payload?.isPublic),
    items,
  };
};

const normalizeJournalPayload = (payload = {}) => {
  const title = String(payload?.title || '').trim();
  const comicTitle = String(payload?.comicTitle || '').trim();
  const body = String(payload?.body || '').trim();

  if (!title || !comicTitle || !body) {
    const err = new Error('Journal requires title, comic title, and body.');
    err.code = 'invalid-argument';
    throw err;
  }

  return {
    title,
    comicTitle,
    issueNumber: String(payload?.issueNumber || '').trim(),
    body,
    isPublic: Boolean(payload?.isPublic),
    coverUrl: String(payload?.coverUrl || '').trim(),
  };
};

const getFirestoreCode = (err) => String(err?.code || '').replace('firestore/', '');

const createOwnedDocPayload = (uid, displayName, normalized) => ({
  ...normalized,
  uid,
  displayName: String(displayName || 'Reader').trim() || 'Reader',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
});

const toSortedOwnedRows = (rows = [], publicOnly = false) => {
  return rows
    .filter((row) => (publicOnly ? Boolean(row?.isPublic) : true))
    .sort((a, b) => {
      const aMs = toJsDate(a?.updatedAt)?.getTime() || 0;
      const bMs = toJsDate(b?.updatedAt)?.getTime() || 0;
      return bMs - aMs;
    });
};

// ── Read Lists ───────────────────────────────────────────────────────────────

/** Create a new read list. */
export const createReadList = async (uid, displayName, payload) => {
  ensureFirebaseWriteReady('createReadList');
  const normalized = normalizeReadListPayload(payload);
  const ref = doc(collection(db, 'readLists'));
  const docPayload = createOwnedDocPayload(uid, displayName, normalized);

  try {
    await runFirestoreWrite(
      () => setDoc(ref, docPayload),
      'createReadList'
    );
  } catch (err) {
    // Fallback path for deployments where top-level readLists writes are blocked.
    if (getFirestoreCode(err) !== 'permission-denied') throw err;

    await runFirestoreWrite(
      () => setDoc(doc(db, 'users', uid, 'readLists', ref.id), docPayload),
      'createReadList:fallbackUserScoped'
    );
  }

  return ref.id;
};

/** Update an existing read list owned by uid. */
export const updateReadList = async (uid, readListId, payload) => {
  ensureFirebaseWriteReady('updateReadList');
  const normalized = normalizeReadListPayload(payload);

  const updatedPayload = {
    ...normalized,
    uid,
    updatedAt: serverTimestamp(),
  };

  try {
    await runFirestoreWrite(
      () => updateDoc(doc(db, 'readLists', readListId), updatedPayload),
      'updateReadList'
    );
  } catch (err) {
    if (getFirestoreCode(err) !== 'permission-denied') throw err;

    await runFirestoreWrite(
      () => setDoc(doc(db, 'users', uid, 'readLists', readListId), {
        ...updatedPayload,
        createdAt: serverTimestamp(),
      }, { merge: true }),
      'updateReadList:fallbackUserScoped'
    );
  }
};

/** Delete a read list. */
export const deleteReadList = async (readListId, uid = null) => {
  ensureFirebaseWriteReady('deleteReadList');

  const tasks = [
    () => runFirestoreWrite(() => deleteDoc(doc(db, 'readLists', readListId)), 'deleteReadList:topLevel'),
  ];

  if (uid) {
    tasks.push(() => runFirestoreWrite(() => deleteDoc(doc(db, 'users', uid, 'readLists', readListId)), 'deleteReadList:userScoped'));
  }

  const results = await Promise.allSettled(tasks.map((task) => task()));
  if (results.every((r) => r.status === 'rejected')) {
    throw results[0].reason;
  }
};

/** Realtime read lists owned by a specific user. */
export const subscribeToUserReadLists = (uid, callback, options = {}) => {
  const { publicOnly = false } = options;
  if (!uid) {
    callback([]);
    return () => {};
  }

  const merged = new Map();

  const emitMerged = () => {
    callback(toSortedOwnedRows([...merged.values()], publicOnly));
  };

  const topLevelQuery = query(collection(db, 'readLists'), where('uid', '==', uid), limit(100));
  const unsubscribeTopLevel = onSnapshot(topLevelQuery, (snap) => {
    [...merged.keys()].forEach((key) => {
      if (key.startsWith('top:')) merged.delete(key);
    });
    snap.docs.forEach((d) => merged.set(`top:${d.id}`, { id: d.id, ...d.data() }));
    emitMerged();
  }, () => {
    emitMerged();
  });

  const userScopedQuery = query(collection(db, 'users', uid, 'readLists'), limit(100));
  const unsubscribeUserScoped = onSnapshot(userScopedQuery, (snap) => {
    // Keep the map in sync without keeping stale fallback rows.
    [...merged.keys()].forEach((key) => {
      if (key.startsWith('user:')) merged.delete(key);
    });
    snap.docs.forEach((d) => merged.set(`user:${d.id}`, { id: d.id, ...d.data() }));
    emitMerged();
  }, () => {
    emitMerged();
  });

  return () => {
    unsubscribeTopLevel();
    unsubscribeUserScoped();
  };
};

const runFirstSuccessfulWrite = async (tasks = [], label = 'writeFallback') => {
  let firstError = null;

  for (const task of tasks) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await task();
      return;
    } catch (err) {
      if (!firstError) firstError = err;
    }
  }

  if (firstError) {
    if (firstError instanceof Error) {
      firstError.message = `${label} failed: ${firstError.message}`;
    }
    throw firstError;
  }

  throw new Error(`${label} failed with no write task.`);
};

/** List public read lists for community discovery. */
export const getPublicReadLists = async (options = {}) => {
  const { limitCount = 50 } = options;
  const q = query(collection(db, 'readLists'), where('isPublic', '==', true), limit(Math.max(1, Number(limitCount) || 50)));

  const snap = await runFirestoreRead(() => getDocs(q), 'getPublicReadLists', { docs: [] }, 1);
  return toSortedOwnedRows((snap?.docs || []).map((d) => ({ id: d.id, ...d.data() })), true);
};

export const likeReadList = async (readListId, uid) => {
  if (!readListId || !uid || !isFirebaseEnabled) return;
  ensureFirebaseWriteReady('likeReadList');
  await runFirestoreWrite(
    () => updateDoc(doc(db, 'readLists', readListId), {
      likedBy: arrayUnion(uid),
      likes: increment(1),
    }),
    'likeReadList',
    1
  );
};

export const unlikeReadList = async (readListId, uid) => {
  if (!readListId || !uid || !isFirebaseEnabled) return;
  ensureFirebaseWriteReady('unlikeReadList');
  await runFirestoreWrite(
    () => updateDoc(doc(db, 'readLists', readListId), {
      likedBy: arrayRemove(uid),
      likes: increment(-1),
    }),
    'unlikeReadList',
    1
  );
};

// ── Journals ─────────────────────────────────────────────────────────────────

/** Create a new long-form journal entry. */
export const createJournalEntry = async (uid, displayName, payload) => {
  ensureFirebaseWriteReady('createJournalEntry');
  const normalized = normalizeJournalPayload(payload);
  const ref = doc(collection(db, 'journals'));
  const docPayload = createOwnedDocPayload(uid, displayName, normalized);

  await runFirstSuccessfulWrite([
    () => runFirestoreWrite(
      () => setDoc(ref, docPayload),
      'createJournalEntry'
    ),
    () => runFirestoreWrite(
      () => setDoc(doc(db, 'users', uid, 'journals', ref.id), docPayload),
      'createJournalEntry:fallbackUserScoped'
    ),
    () => runFirestoreWrite(
      () => setDoc(doc(db, 'logs', uid, 'journals', ref.id), docPayload),
      'createJournalEntry:fallbackLogsScoped'
    ),
  ], 'createJournalEntry');

  return ref.id;
};

/** Update an existing journal entry. */
export const updateJournalEntry = async (uid, journalId, payload) => {
  ensureFirebaseWriteReady('updateJournalEntry');
  const normalized = normalizeJournalPayload(payload);
  const updatedPayload = {
    ...normalized,
    uid,
    updatedAt: serverTimestamp(),
  };

  await runFirstSuccessfulWrite([
    () => runFirestoreWrite(
      () => updateDoc(doc(db, 'journals', journalId), updatedPayload),
      'updateJournalEntry'
    ),
    () => runFirestoreWrite(
      () => setDoc(doc(db, 'users', uid, 'journals', journalId), {
        ...updatedPayload,
        createdAt: serverTimestamp(),
      }, { merge: true }),
      'updateJournalEntry:fallbackUserScoped'
    ),
    () => runFirestoreWrite(
      () => setDoc(doc(db, 'logs', uid, 'journals', journalId), {
        ...updatedPayload,
        createdAt: serverTimestamp(),
      }, { merge: true }),
      'updateJournalEntry:fallbackLogsScoped'
    ),
  ], 'updateJournalEntry');
};

/** Delete a journal entry. */
export const deleteJournalEntry = async (journalId, uid = null) => {
  ensureFirebaseWriteReady('deleteJournalEntry');

  const tasks = [
    () => runFirestoreWrite(() => deleteDoc(doc(db, 'journals', journalId)), 'deleteJournalEntry:topLevel'),
  ];

  if (uid) {
    tasks.push(() => runFirestoreWrite(() => deleteDoc(doc(db, 'users', uid, 'journals', journalId)), 'deleteJournalEntry:userScoped'));
    tasks.push(() => runFirestoreWrite(() => deleteDoc(doc(db, 'logs', uid, 'journals', journalId)), 'deleteJournalEntry:logsScoped'));
  }

  const results = await Promise.allSettled(tasks.map((task) => task()));
  if (results.every((r) => r.status === 'rejected')) {
    throw results[0].reason;
  }
};

/** Realtime journals for a specific user. */
export const subscribeToUserJournals = (uid, callback, options = {}) => {
  const { publicOnly = false } = options;
  if (!uid) {
    callback([]);
    return () => {};
  }

  const merged = new Map();

  const emitMerged = () => {
    callback(toSortedOwnedRows([...merged.values()], publicOnly));
  };

  const topLevelQuery = query(collection(db, 'journals'), where('uid', '==', uid), limit(100));
  const unsubscribeTopLevel = onSnapshot(topLevelQuery, (snap) => {
    [...merged.keys()].forEach((key) => {
      if (key.startsWith('top:')) merged.delete(key);
    });
    snap.docs.forEach((d) => merged.set(`top:${d.id}`, { id: d.id, ...d.data() }));
    emitMerged();
  }, () => {
    emitMerged();
  });

  const userScopedQuery = query(collection(db, 'users', uid, 'journals'), limit(100));
  const unsubscribeUserScoped = onSnapshot(userScopedQuery, (snap) => {
    [...merged.keys()].forEach((key) => {
      if (key.startsWith('user:')) merged.delete(key);
    });
    snap.docs.forEach((d) => merged.set(`user:${d.id}`, { id: d.id, ...d.data() }));
    emitMerged();
  }, () => {
    emitMerged();
  });

  const logsScopedQuery = query(collection(db, 'logs', uid, 'journals'), limit(100));
  const unsubscribeLogsScoped = onSnapshot(logsScopedQuery, (snap) => {
    [...merged.keys()].forEach((key) => {
      if (key.startsWith('logs:')) merged.delete(key);
    });
    snap.docs.forEach((d) => merged.set(`logs:${d.id}`, { id: d.id, ...d.data() }));
    emitMerged();
  }, () => {
    emitMerged();
  });

  return () => {
    unsubscribeTopLevel();
    unsubscribeUserScoped();
    unsubscribeLogsScoped();
  };
};

/** List public journals for community discovery. */
export const getPublicJournals = async (options = {}) => {
  const { limitCount = 50 } = options;
  const q = query(collection(db, 'journals'), where('isPublic', '==', true), limit(Math.max(1, Number(limitCount) || 50)));

  const snap = await runFirestoreRead(() => getDocs(q), 'getPublicJournals', { docs: [] }, 1);
  return toSortedOwnedRows((snap?.docs || []).map((d) => ({ id: d.id, ...d.data() })), true);
};

/** Get a user's public log entries (for their profile page). */
export const getUserPublicLogs = async (uid, options = {}) => {
  const { limitCount = 50 } = options;
  const cacheKey = `publicLogs:${uid}:${limitCount}`;
  const cached = getCachedRead(cacheKey);
  if (cached) return cached;

  const constraints = [orderBy('createdAt', 'desc')];
  if (typeof limitCount === 'number') constraints.push(limit(limitCount));

  const q = query(collection(db, 'logs', uid, 'entries'), ...constraints);
  try {
    const snap = await withFirebaseTimeout(() => getDocs(q), 'getUserPublicLogs', {
      retries: 0,
    });
    const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return setCachedRead(cacheKey, data, 15000);
  } catch (err) {
    // Fallback path: if cross-user reads on logs/{uid}/entries are restricted,
    // derive profile history from the shareable activity feed mirror.
    try {
      const feedQuery = query(
        collection(db, 'activityFeed'),
        where('uid', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(typeof limitCount === 'number' ? limitCount : 50)
      );

      const feedSnap = await withFirebaseTimeout(() => getDocs(feedQuery), 'getUserPublicLogs:fallbackFeed', {
        retries: 0,
      });

      const feedData = feedSnap.docs.map((d) => {
        const row = d.data() || {};
        return {
          id: row.logId || d.id,
          ...row,
        };
      });

      return setCachedRead(cacheKey, feedData, 15000);
    } catch (fallbackErr) {
      // Last-resort fallback that avoids composite-index requirements.
      try {
        const broadFeedQuery = query(
          collection(db, 'activityFeed'),
          orderBy('createdAt', 'desc'),
          limit(500)
        );
        const broadFeedSnap = await withFirebaseTimeout(() => getDocs(broadFeedQuery), 'getUserPublicLogs:fallbackFeedBroad', {
          retries: 0,
        });

        const filtered = [];
        broadFeedSnap.docs.forEach((d) => {
          const row = d.data() || {};
          if (String(row.uid || '') !== uid) return;
          if (filtered.length >= (typeof limitCount === 'number' ? limitCount : 50)) return;
          filtered.push({
            id: row.logId || d.id,
            ...row,
          });
        });

        return setCachedRead(cacheKey, filtered, 15000);
      } catch {
        const stale = getCachedReadAnyAge(cacheKey);
        if (stale) return stale;
        if (isOfflineReadError(err) || isOfflineReadError(fallbackErr)) return [];
        throw fallbackErr;
      }
    }
  }
};

/**
 * Discover similar users based on shared logged comic titles.
 * Returns rich user objects expected by DiscoverPage.
 */
export const discoverSimilarUsers = async (uid, myTitles = []) => {
  if (!isFirebaseEnabled || !db || !uid) return [];

  const myTitleSet = new Set(
    (Array.isArray(myTitles) ? myTitles : [])
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean)
  );

  try {
    // Build candidates from recent community activity so suggestions still work
    // even when cross-user logs/users reads are partially restricted.
    const feedSnap = await runFirestoreRead(
      () => getDocs(query(collection(db, 'activityFeed'), orderBy('createdAt', 'desc'), limit(500))),
      'discoverSimilarUsers:activityFeed',
      { docs: [] },
      1
    );

    const toMs = (value) => {
      if (!value) return 0;
      if (typeof value?.toDate === 'function') {
        const d = value.toDate();
        return Number.isNaN(d.getTime()) ? 0 : d.getTime();
      }
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    };

    const candidateMap = new Map();
    (feedSnap?.docs || []).forEach((d) => {
      const data = d.data() || {};
      const candidateUid = String(data.uid || '').trim();
      if (!candidateUid || candidateUid === uid) return;

      const title = String(data.comicTitle || '').trim().toLowerCase();
      const row = candidateMap.get(candidateUid) || {
        uid: candidateUid,
        displayName: String(data.displayName || 'Reader'),
        sharedTitles: new Set(),
        totalLogs: 0,
        latestMs: 0,
      };

      row.totalLogs += 1;
      row.latestMs = Math.max(row.latestMs, toMs(data.createdAt));
      if (title && myTitleSet.has(title)) row.sharedTitles.add(title);
      if (!row.displayName && data.displayName) row.displayName = String(data.displayName);

      candidateMap.set(candidateUid, row);
    });

    const candidates = [...candidateMap.values()];
    if (!candidates.length) return [];

    const rankedByTaste = candidates
      .map((c) => ({
        uid: c.uid,
        displayName: c.displayName || 'Reader',
        sharedCount: c.sharedTitles.size,
        topTitle: [...c.sharedTitles][0] || '',
        totalLogs: c.totalLogs,
        latestMs: c.latestMs,
      }))
      .filter((c) => c.sharedCount > 0)
      .sort((a, b) => {
        const byShared = b.sharedCount - a.sharedCount;
        if (byShared !== 0) return byShared;
        const byTotal = b.totalLogs - a.totalLogs;
        if (byTotal !== 0) return byTotal;
        return b.latestMs - a.latestMs;
      });

    const generalSuggestions = candidates
      .map((c) => ({
        uid: c.uid,
        displayName: c.displayName || 'Reader',
        sharedCount: 0,
        topTitle: '',
        totalLogs: c.totalLogs,
        latestMs: c.latestMs,
      }))
      .sort((a, b) => {
        const byTotal = b.totalLogs - a.totalLogs;
        if (byTotal !== 0) return byTotal;
        return b.latestMs - a.latestMs;
      });

    // Early-stage path: no personal history yet -> starter suggestions.
    if (myTitleSet.size === 0) {
      return generalSuggestions.slice(0, 12).map(({ totalLogs, latestMs, ...rest }) => rest);
    }

    // Mature path: prioritize taste matches, then backfill with strong active users.
    const used = new Set(rankedByTaste.map((u) => u.uid));
    const backfill = generalSuggestions.filter((u) => !used.has(u.uid));

    return [...rankedByTaste, ...backfill]
      .slice(0, 12)
      .map(({ totalLogs, latestMs, ...rest }) => rest);
  } catch {
    return [];
  }
};

// ── Account Deletion (7-Step Cascade) ─────────────────────────────────────────

/**
 * Delete all user data from Firestore (called during account deletion).
 * Performs a 7-step cascade with per-step error handling to ensure resilience.
 *
 * Returns { deletedCollections: [...], failedCollections: [...] }
 */
export const deleteUserData = async (uid) => {
  if (!uid) {
    throw new Error('uid is required for deleteUserData');
  }

  ensureFirebaseWriteReady('deleteUserData');

  const deletedCollections = [];
  const failedCollections = [];

  // Helper: safely delete a subcollection
  const deleteSubcollection = async (parentRef, subcollectionName, label) => {
    try {
      const snapshot = await getDocs(collection(parentRef, subcollectionName));
      const batch = writeBatch(db);
      let count = 0;

      snapshot.docs.forEach((doc) => {
        batch.delete(doc.ref);
        count++;
        // Firestore batch ops limit is 500
        if (count === 500) {
          batch.commit();
          count = 0;
        }
      });

      if (count > 0) await batch.commit();
      deletedCollections.push(label);
    } catch (err) {
      console.warn(`deleteUserData: Failed to delete ${label}:`, err.message);
      failedCollections.push({ collection: label, error: err.message });
    }
  };

  // Step 1: Delete user profile document
  try {
    await runFirestoreWriteWithTimeout(
      () => deleteDoc(doc(db, 'users', uid)),
      'deleteUserData:userProfile',
      { retries: 1 }
    );
    deletedCollections.push('users');
  } catch (err) {
    console.warn('deleteUserData: Failed to delete user profile:', err.message);
    failedCollections.push({ collection: 'users', error: err.message });
  }

  // Step 2: Delete logs/{uid}/entries subcollection
  try {
    const logsRef = doc(db, 'logs', uid);
    await deleteSubcollection(logsRef, 'entries', 'logs/{uid}/entries');
  } catch (err) {
    console.warn('deleteUserData: Failed to delete logs entries:', err.message);
    failedCollections.push({ collection: 'logs/{uid}/entries', error: err.message });
  }

  // Step 3: Delete logs/{uid} document itself
  try {
    await runFirestoreWriteWithTimeout(
      () => deleteDoc(doc(db, 'logs', uid)),
      'deleteUserData:logsDoc',
      { retries: 1 }
    );
    deletedCollections.push('logs/{uid}');
  } catch (err) {
    // Benign; only exists if user has logs
  }

  // Step 4: Delete user's posts from activityFeed
  try {
    const feedQuery = query(collection(db, 'activityFeed'), where('uid', '==', uid));
    const feedSnapshot = await getDocs(feedQuery);
    const batch = writeBatch(db);

    feedSnapshot.docs.forEach((doc) => {
      batch.delete(doc.ref);
    });

    if (feedSnapshot.docs.length > 0) {
      await batch.commit();
    }
    deletedCollections.push('activityFeed (user posts)');
  } catch (err) {
    console.warn('deleteUserData: Failed to delete activity feed posts:', err.message);
    failedCollections.push({ collection: 'activityFeed (user posts)', error: err.message });
  }

  // Step 5: Delete user's comments as author
  try {
    const feedSnapshot = await getDocs(collection(db, 'activityFeed'));
    let deletedCommentCount = 0;

    for (const feedDoc of feedSnapshot.docs) {
      try {
        const commentsQuery = query(
          collection(db, 'activityFeed', feedDoc.id, 'comments'),
          where('uid', '==', uid)
        );
        const commentsSnapshot = await getDocs(commentsQuery);
        const batch = writeBatch(db);

        commentsSnapshot.docs.forEach((doc) => {
          batch.delete(doc.ref);
        });

        if (commentsSnapshot.docs.length > 0) {
          await batch.commit();
          deletedCommentCount += commentsSnapshot.docs.length;
        }
      } catch {
        // Benign; feed item may not have comments subcollection
      }
    }

    if (deletedCommentCount > 0) {
      deletedCollections.push(`comments (${deletedCommentCount} entries)`);
    }
  } catch (err) {
    console.warn('deleteUserData: Failed to delete user comments:', err.message);
    failedCollections.push({ collection: 'comments', error: err.message });
  }

  // Step 6: Delete from follows (both as follower and followee)
  try {
    // Delete user's follows (where uid is the follower)
    const userFollowsRef = doc(db, 'follows', uid);
    await runFirestoreWriteWithTimeout(
      () => deleteDoc(userFollowsRef),
      'deleteUserData:follows:asFollower',
      { retries: 0 }
    ).catch(() => {
      // Document may not exist if user never followed anyone
    });

    // Delete references to user in other users' follows (where uid is the followee)
    const followsSnapshot = await getDocs(collection(db, 'follows'));
    const batch = writeBatch(db);
    let updates = 0;

    for (const followDoc of followsSnapshot.docs) {
      const data = followDoc.data() || {};
      const following = (data.following || []).filter((id) => id !== uid);

      if (following.length !== (data.following || []).length) {
        batch.update(followDoc.ref, { following });
        updates++;
      }
    }

    if (updates > 0) {
      await batch.commit();
    }
    deletedCollections.push('follows');
  } catch (err) {
    console.warn('deleteUserData: Failed to delete follows:', err.message);
    failedCollections.push({ collection: 'follows', error: err.message });
  }

  // Step 7: Delete from comicRatings/{key}/ratings subcollections
  try {
    const comicsSnapshot = await getDocs(collection(db, 'comicRatings'));
    let deletedRatingsCount = 0;

    for (const comicDoc of comicsSnapshot.docs) {
      try {
        const ratingRef = doc(db, 'comicRatings', comicDoc.id, 'ratings', uid);
        await runFirestoreWriteWithTimeout(
          () => deleteDoc(ratingRef),
          `deleteUserData:comicRating:${comicDoc.id}`,
          { retries: 0 }
        ).catch(() => {
          // Rating may not exist for this user
        });
        deletedRatingsCount++;
      } catch {
        // Continue with next comic
      }
    }

    if (deletedRatingsCount > 0) {
      deletedCollections.push('comicRatings');
    }
  } catch (err) {
    console.warn('deleteUserData: Failed to delete comic ratings:', err.message);
    failedCollections.push({ collection: 'comicRatings', error: err.message });
  }

  return {
    deletedCollections,
    failedCollections,
  };
};

// ── Reading Log ───────────────────────────────────────────────────────────────

/**
 * Add a new log entry for the authenticated user.
 * Also writes to the global activityFeed collection so other users can see it.
 *
 * @param {string}  uid           - Firebase Auth UID
 * @param {string}  displayName   - User's display name
 * @param {object}  entry         - { comicTitle, issueNumber, rating, synopsis, reflection, coverUrl }
 * @returns {string} New document ID
 */
export const addLogEntry = async (uid, displayName, entry) => {
  ensureFirebaseWriteReady('addLogEntry');
  const normalizedEntry = normalizeLogEntry(entry);
  const safeDisplayName = String(displayName || '').trim() || 'Reader';
  const comicKey = createComicKey(normalizedEntry.comicTitle, normalizedEntry.issueNumber);

  // Prevent duplicate logs for the same user and comic key.
  const duplicateQuery = query(
    collection(db, 'logs', uid, 'entries'),
    where('comicKey', '==', comicKey),
    limit(1)
  );
  const duplicateSnap = await runFirestoreRead(
    () => getDocs(duplicateQuery),
    'addLogEntry:duplicateCheck',
    { empty: true },
    1
  );
  if (duplicateSnap?.docs?.length) {
    const err = new Error('Duplicate log detected for this comic.');
    err.code = 'already-exists';
    throw err;
  }

  const payload = {
    ...normalizedEntry,
    comicKey,
    uid,
    displayName: safeDisplayName,
    createdAt: serverTimestamp(),
  };

  // Save personal log + community feed atomically to guarantee visibility.
  const logRef = doc(collection(db, 'logs', uid, 'entries'));
  const feedRef = doc(db, 'activityFeed', logRef.id);
  const feedPayload = {
    ...payload,
    logId: logRef.id,
  };

  await runFirestoreWriteWithTimeout(
    () => {
      const batch = writeBatch(db);
      batch.set(logRef, payload);
      batch.set(feedRef, feedPayload, { merge: true });
      return batch.commit();
    },
    'addLogEntry:logAndFeed',
    { retries: 1, timeoutMs: 10000 }
  );

  // Opportunistically flush any previously queued mirrors from older sessions.
  flushPendingFeedMirrors().catch(() => {});

  addOrUpdateComicRating({
    comicKey,
    comicTitle: normalizedEntry.comicTitle,
    issueNumber: normalizedEntry.issueNumber,
    coverUrl: normalizedEntry.coverUrl,
    uid,
    displayName: safeDisplayName,
    rating: normalizedEntry.rating,
  }).catch((err) => {
    if (err instanceof Error) {
      console.warn('addLogEntry:communityRating failed (non-blocking):', err.message);
    }
  });

  invalidateReadCache([
    `logs:${uid}:`,
    'trending:',
    'publicLogs:',
  ]);
  emitLogUpdate(uid);

  return logRef.id;
};

/**
 * Fetch all log entries for a user, ordered newest-first.
 */
export const getUserLogs = async (uid, options = {}) => {
  const {
    limitCount = null,
    forceRefresh = false,
  } = options;

  const cacheKey = `logs:${uid}:${limitCount ?? 'all'}`;
  if (!forceRefresh) {
    const cached = getCachedRead(cacheKey);
    if (cached) return cached;
  }

  const constraints = [orderBy('createdAt', 'desc')];
  if (typeof limitCount === 'number') constraints.push(limit(limitCount));

  const q = query(collection(db, 'logs', uid, 'entries'), ...constraints);
  try {
    const snap = await withFirebaseTimeout(() => getDocs(q), 'getUserLogs', {
      retries: 0,
    });
    const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return setCachedRead(cacheKey, data, 15000);
  } catch (err) {
    const stale = getCachedReadAnyAge(cacheKey);
    if (stale) return stale;
    if (isOfflineReadError(err)) return [];
    throw err;
  }
};

/**
 * Subscribe to a user's diary logs in real-time for instant UI updates.
 */
export const subscribeToUserLogs = (uid, callback, options = {}) => {
  const { limitCount = null } = options;

  if (!uid) {
    callback([]);
    return () => {};
  }

  const constraints = [orderBy('createdAt', 'desc')];
  if (typeof limitCount === 'number') constraints.push(limit(limitCount));

  const q = query(collection(db, 'logs', uid, 'entries'), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setCachedRead(`logs:${uid}:${limitCount ?? 'all'}`, data, 15000);
      callback(data);
    },
    () => {
      const stale = getCachedReadAnyAge(`logs:${uid}:${limitCount ?? 'all'}`);
      callback(stale || []);
    }
  );
};

/**
 * Update an existing log entry in the user's diary and mirror changes to the
 * global activity feed.
 */
export const updateLogEntry = async (uid, logId, data) => {
  ensureFirebaseWriteReady('updateLogEntry');
  const normalized = normalizeLogEntry(data);
  const comicKey = createComicKey(normalized.comicTitle, normalized.issueNumber);

  await runFirestoreWriteWithTimeout(
    () => updateDoc(doc(db, 'logs', uid, 'entries', logId), {
      ...normalized,
      comicKey,
    }),
    'updateLogEntry',
    { retries: 1 }
  );
  runFirestoreWriteWithTimeout(
    () => setDoc(doc(db, 'activityFeed', logId), {
      ...normalized,
      comicKey,
      logId,
      uid,
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'updateLogEntry:feedMirror',
    { retries: 0, timeoutMs: 6000 }
  ).catch(() => {});

  addOrUpdateComicRating({
    comicKey,
    comicTitle: normalized.comicTitle,
    issueNumber: normalized.issueNumber,
    coverUrl: normalized.coverUrl,
    uid,
    displayName: data?.displayName || 'Reader',
    rating: normalized.rating,
  }).catch(() => {});

  invalidateReadCache([
    `logs:${uid}:`,
    'trending:',
    `publicLogs:${uid}`,
  ]);
  emitLogUpdate(uid);
};

/**
 * Delete a single log entry (personal log only).
 */
export const deleteLogEntry = async (uid, logId) => {
  ensureFirebaseWriteReady('deleteLogEntry');

  await runFirestoreWriteWithTimeout(
    () => deleteDoc(doc(db, 'logs', uid, 'entries', logId)),
    'deleteLogEntry',
    { retries: 1 }
  );

  // Keep community feed consistent when a user deletes a diary log.
  runFirestoreWriteWithTimeout(
    () => deleteDoc(doc(db, 'activityFeed', logId)),
    'deleteLogEntry:feedMirrorDelete',
    { retries: 0, timeoutMs: 5000 }
  ).catch(() => {});

  invalidateReadCache([
    `logs:${uid}:`,
    'trending:',
    'publicLogs:',
  ]);
  emitLogUpdate(uid);
};

// ── Activity Feed ─────────────────────────────────────────────────────────────

/**
 * Subscribe to the real-time global activity feed (most recent 20 entries).
 * Returns an unsubscribe function to call on component unmount.
 */
export const subscribeToActivityFeed = (callback, options = {}) => {
  const { onError } = options;

  flushPendingFeedMirrors().catch(() => {});

  const q = query(
    collection(db, 'activityFeed'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      callback(items);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
      callback([]);
    }
  );
};

/**
 * Subscribe to activity feed from users you follow.
 */
export const subscribeToFollowingFeed = (currentUid, callback, options = {}) => {
  const { onError } = options;

  if (!currentUid) {
    callback([]);
    return () => {};
  }

  const followsRef = doc(db, 'follows', currentUid);
  const followsEdgesQuery = query(collection(db, 'follows'), where('uid', '==', currentUid));
  let feedUnsubscribers = [];
  const mergedFeedById = new Map();
  let edgeFollowingUids = [];
  let legacyFollowingUids = [];

  const getCombinedFollowing = () => [...new Set([...edgeFollowingUids, ...legacyFollowingUids])];

  const emitMerged = () => {
    const merged = [...mergedFeedById.values()]
      .sort((a, b) => {
        const toMs = (value) => {
          if (!value) return 0;
          if (typeof value?.toDate === 'function') {
            const d = value.toDate();
            return Number.isNaN(d.getTime()) ? 0 : d.getTime();
          }
          const d = new Date(value);
          return Number.isNaN(d.getTime()) ? 0 : d.getTime();
        };
        return toMs(b.createdAt) - toMs(a.createdAt);
      })
      .slice(0, 40);
    callback(merged);
  };

  const clearFeedSubscriptions = () => {
    feedUnsubscribers.forEach((unsub) => {
      try { unsub(); } catch {}
    });
    feedUnsubscribers = [];
    mergedFeedById.clear();
  };

  const rebuildFeedSubscriptions = () => {
    clearFeedSubscriptions();
    const following = getCombinedFollowing();

    if (following.length === 0) {
      callback([]);
      return;
    }

    const chunks = [];
    for (let i = 0; i < following.length; i += 10) {
      chunks.push(following.slice(i, i + 10));
    }

    feedUnsubscribers = chunks.map((uidsChunk) => {
      const q = query(
        collection(db, 'activityFeed'),
        where('uid', 'in', uidsChunk),
        limit(80)
      );

      return onSnapshot(
        q,
        (feedSnap) => {
          feedSnap.docs.forEach((d) => {
            mergedFeedById.set(d.id, { id: d.id, ...d.data() });
          });
          emitMerged();
        },
        (err) => {
          if (typeof onError === 'function') onError(err);
          emitMerged();
        }
      );
    });
  };

  const unsubscribeEdgeFollows = onSnapshot(
    followsEdgesQuery,
    (snap) => {
      edgeFollowingUids = [...new Set((snap.docs || []).map((d) => String(d.data()?.targetUid || '')).filter(Boolean))];
      rebuildFeedSubscriptions();
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
      edgeFollowingUids = [];
      rebuildFeedSubscriptions();
    }
  );

  const unsubscribeLegacyFollows = onSnapshot(
    followsRef,
    (snap) => {
      legacyFollowingUids = Array.isArray(snap.data()?.following)
        ? snap.data().following.map((x) => String(x)).filter(Boolean)
        : [];
      rebuildFeedSubscriptions();
    },
    () => {
      legacyFollowingUids = [];
      rebuildFeedSubscriptions();
    }
  );

  return () => {
    clearFeedSubscriptions();
    unsubscribeEdgeFollows();
    unsubscribeLegacyFollows();
  };
};

/**
 * Ensure user's existing diary logs are mirrored to community feed.
 * Useful for older data created before reliable feed mirroring was in place.
 */
export const backfillUserLogsToActivityFeed = async (uid, options = {}) => {
  if (!uid) return 0;
  const { limitCount = 40 } = options;

  const logsQuery = query(
    collection(db, 'logs', uid, 'entries'),
    orderBy('createdAt', 'desc'),
    limit(Math.max(1, Number(limitCount) || 40))
  );

  const logsSnap = await runFirestoreRead(() => getDocs(logsQuery), 'backfillUserLogsToActivityFeed', { docs: [] }, 1);
  if (!logsSnap?.docs?.length) return 0;

  let mirrored = 0;
  let batch = writeBatch(db);
  let ops = 0;

  for (const row of logsSnap.docs) {
    const data = row.data() || {};
    const feedRef = doc(db, 'activityFeed', row.id);
    batch.set(feedRef, {
      ...data,
      logId: row.id,
      uid: data.uid || uid,
    }, { merge: true });
    ops += 1;
    mirrored += 1;

    if (ops >= 350) {
      // eslint-disable-next-line no-await-in-loop
      await runFirestoreWriteWithTimeout(() => batch.commit(), 'backfillUserLogsToActivityFeed:commit', {
        retries: 1,
        timeoutMs: 10000,
      });
      batch = writeBatch(db);
      ops = 0;
    }
  }

  if (ops > 0) {
    await runFirestoreWriteWithTimeout(() => batch.commit(), 'backfillUserLogsToActivityFeed:commit', {
      retries: 1,
      timeoutMs: 10000,
    });
  }

  return mirrored;
};

// ── Trending Comics ───────────────────────────────────────────────────────────

/**
 * Fetch the 10 most-recently logged comics from the community activity feed.
 */
export const getTrendingComics = async () => {
  const cacheKey = 'trending:latest';
  const cached = getCachedRead(cacheKey);
  if (cached) return cached;

  const q = query(
    collection(db, 'activityFeed'),
    orderBy('createdAt', 'desc'),
    limit(60)
  );
  let snap;
  try {
    snap = await withFirebaseTimeout(() => getDocs(q), 'getTrendingComics', {
      retries: 0,
    });
  } catch (err) {
    const stale = getCachedReadAnyAge(cacheKey);
    if (stale) return stale;
    if (isOfflineReadError(err)) return [];
    throw err;
  }
  const counts = {};
  const ratings = {};

  snap.docs.forEach((d) => {
    const { comicTitle, rating } = d.data();
    if (!comicTitle) return;
    counts[comicTitle] = (counts[comicTitle] || 0) + 1;
    ratings[comicTitle] = (ratings[comicTitle] || []);
    if (rating) ratings[comicTitle].push(rating);
  });

  const data = Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10)
    .map(([title, logs]) => ({
      title,
      logs,
      avgRating: ratings[title].length
        ? (ratings[title].reduce((a, b) => a + b, 0) / ratings[title].length).toFixed(1)
        : null,
    }));

  return setCachedRead(cacheKey, data, 10000);
};

// ── Top Series ────────────────────────────────────────────────────────────────

const buildTopSeriesFromFeed = (items, topN = 5, metric = 'logs') => {
  const counts = {};
  const ratingSums = {};
  const ratingCounts = {};

  items.forEach((entry) => {
    const title = String(entry?.comicTitle || '').trim();
    if (!title) return;
    counts[title] = (counts[title] || 0) + 1;

    const numericRating = Number(entry?.rating);
    if (Number.isFinite(numericRating) && numericRating > 0) {
      ratingSums[title] = (ratingSums[title] || 0) + numericRating;
      ratingCounts[title] = (ratingCounts[title] || 0) + 1;
    }
  });

  const rows = Object.entries(counts).map(([title, count]) => {
    const votes = ratingCounts[title] || 0;
    const avgRating = votes > 0
      ? parseFloat(((ratingSums[title] || 0) / votes).toFixed(2))
      : null;

    return {
      title,
      count,
      avgRating,
      ratingVotes: votes,
      metricValue: metric === 'rating' ? (avgRating || 0) : count,
    };
  });

  return rows
    .sort((a, b) => {
      if (metric === 'rating') {
        const byRating = (b.avgRating || 0) - (a.avgRating || 0);
        if (byRating !== 0) return byRating;
      }
      return b.count - a.count;
    })
    .slice(0, topN)
    .map((row) => ({
      ...row,
      metricValue: metric === 'rating' ? (row.avgRating || 0) : row.count,
    }));
};

const trendWindowToDays = (windowKey) => {
  if (windowKey === 'weekly') return 7;
  if (windowKey === 'monthly') return 30;
  return 0;
};

const toJsDate = (value) => {
  if (!value) return null;
  if (value?.toDate) return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const filterFeedByWindow = (items, windowKey = 'weekly') => {
  const days = trendWindowToDays(windowKey);
  if (!days) return items;

  const cutoffMs = Date.now() - (days * 24 * 60 * 60 * 1000);
  return items.filter((entry) => {
    const date = toJsDate(entry?.createdAt);
    return date ? date.getTime() >= cutoffMs : false;
  });
};

/**
 * Subscribe to platform-wide Top Series aggregated from all activity feed logs.
 */
export const subscribeToGlobalTopSeries = (callback, topN = 5) => {
  const options = typeof topN === 'object' && topN !== null ? topN : { topN };
  const safeTopN = Math.max(1, Number(options.topN) || 5);
  const trendWindow = options.window === 'monthly' ? 'monthly' : options.window === 'weekly' ? 'weekly' : 'all';
  const rankBy = options.metric === 'rating' ? 'rating' : 'logs';
  const windowDays = trendWindowToDays(trendWindow);

  const constraints = [];
  if (windowDays > 0) {
    const cutoffDate = new Date(Date.now() - (windowDays * 24 * 60 * 60 * 1000));
    constraints.push(where('createdAt', '>=', cutoffDate));
    constraints.push(orderBy('createdAt', 'desc'));
    constraints.push(limit(500));
  }

  const q = constraints.length
    ? query(collection(db, 'activityFeed'), ...constraints)
    : query(collection(db, 'activityFeed'));

  return onSnapshot(q, (snap) => {
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const scopedItems = windowDays > 0 ? items : filterFeedByWindow(items, trendWindow);
    callback(buildTopSeriesFromFeed(scopedItems, safeTopN, rankBy));
  });
};

// ── Comic Search ──────────────────────────────────────────────────────────────

/**
 * Search the community comics catalogue for titles matching a query string.
 */
export const searchComics = async (searchTerm) => {
  if (!searchTerm || searchTerm.trim().length < 2) return [];

  const term = searchTerm.toLowerCase().trim();
  const q = query(
    collection(db, 'comics'),
    orderBy('titleLower'),
    where('titleLower', '>=', term),
    where('titleLower', '<=', term + '\uf8ff'),
    limit(10)
  );
  try {
    const snap = await withFirebaseTimeout(() => getDocs(q), 'searchComics', {
      retries: 0,
    });
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    if (isOfflineReadError(err)) return [];
    throw err;
  }
};

/**
 * Suggest likely issue number / cover URL for a title based on community logs.
 * Excludes the current user's logs when currentUid is provided.
 */
export const getCommunityComicHints = async (comicTitle, currentUid = null) => {
  const normalizedTitle = String(comicTitle || '').trim();
  if (!normalizedTitle) {
    return {
      hasCommunityLogs: false,
      suggestedIssueNumber: '',
      suggestedCoverUrl: '',
      sampleCount: 0,
    };
  }

  const q = query(
    collection(db, 'activityFeed'),
    where('comicTitle', '==', normalizedTitle),
    limit(40)
  );

  const snap = await runFirestoreRead(
    () => getDocs(q),
    'getCommunityComicHints',
    { docs: [] },
    1
  );

  const rows = (snap?.docs || [])
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((row) => {
      if (!currentUid) return true;
      return String(row?.uid || '') !== String(currentUid);
    });

  if (!rows.length) {
    return {
      hasCommunityLogs: false,
      suggestedIssueNumber: '',
      suggestedCoverUrl: '',
      sampleCount: 0,
    };
  }

  const toMs = (value) => {
    if (!value) return 0;
    if (typeof value?.toDate === 'function') {
      const d = value.toDate();
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  };

  const issueCounts = {};
  rows.forEach((row) => {
    const issue = String(row?.issueNumber || '').trim();
    if (!issue) return;
    issueCounts[issue] = (issueCounts[issue] || 0) + 1;
  });

  const suggestedIssueNumber = Object.entries(issueCounts)
    .sort((a, b) => {
      const byCount = b[1] - a[1];
      if (byCount !== 0) return byCount;
      return a[0].localeCompare(b[0]);
    })[0]?.[0] || '';

  const suggestedCoverUrl = [...rows]
    .sort((a, b) => toMs(b?.createdAt) - toMs(a?.createdAt))
    .map((row) => String(row?.coverUrl || '').trim())
    .find((url) => !!url) || '';

  return {
    hasCommunityLogs: true,
    suggestedIssueNumber,
    suggestedCoverUrl,
    sampleCount: rows.length,
  };
};

/**
 * Seed a comic into the shared catalogue.
 */
export const seedComic = async (title, publisher = '', coverUrl = '', publishYear = '') => {
  const normalizedTitle = (title || '').trim();
  if (!normalizedTitle) return null;

  const normalizedKey = normalizedTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120) || 'untitled';

  ensureFirebaseWriteReady('seedComic');

  const payload = {
    title: normalizedTitle,
    titleLower: normalizedTitle.toLowerCase(),
    publisher,
    coverUrl,
    createdAt: serverTimestamp(),
  };
  if (publishYear) payload.publishYear = String(publishYear);

  await runFirestoreWrite(
    () => setDoc(doc(db, 'comics', normalizedKey), payload, { merge: true }),
    'seedComic',
    1
  );
  return normalizedKey;
};

// ── Firestore Diagnostics ────────────────────────────────────────────────────

/**
 * Run read/write diagnostics against key Firestore paths used by the app.
 */
export const runFirestoreDiagnostics = async (uid) => {
  if (!uid) {
    throw new Error('Diagnostics require an authenticated user.');
  }

  const checks = [];
  const suiteStart = nowMs();

  const runCheck = async (key, label, task, options = {}) => {
    const { softFail = false } = options;
    const started = nowMs();

    try {
      await task();
      checks.push({
        key,
        label,
        status: 'pass',
        durationMs: Math.round(nowMs() - started),
        message: 'OK',
      });
    } catch (err) {
      checks.push({
        key,
        label,
        status: softFail ? 'warn' : 'fail',
        durationMs: Math.round(nowMs() - started),
        message: sanitizeDiagError(err),
      });
    }
  };

  const diagSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const logRef = doc(db, 'logs', uid, 'entries', `diag_${diagSuffix}`);
  const feedRef = doc(collection(db, 'activityFeed'));
  const comicRef = doc(db, 'comics', `diag-comic-${uid}`);

  await runCheck('logs-write-read-delete', 'Logs Write/Read/Delete', async () => {
    await runFirestoreWrite(() => setDoc(logRef, {
      comicTitle: '__DIAG__',
      issueNumber: '__DIAG__',
      rating: 5,
      reflection: 'diagnostic entry',
      coverUrl: '',
      uid,
      displayName: 'Diagnostics',
      createdAt: serverTimestamp(),
      __diag: true,
    }), 'diagnostics:logWrite', 1);

    const snap = await withFirebaseTimeout(() => getDoc(logRef), 'diagnostics:logRead', { timeoutMs: 10000 });
    if (!snap.exists()) {
      throw new Error('Log read check failed: written diagnostic document not found.');
    }

    await runFirestoreWrite(() => deleteDoc(logRef), 'diagnostics:logDelete', 1);
  });

  await runCheck('activity-feed-write-delete', 'Activity Feed Write/Delete', async () => {
    await runFirestoreWrite(() => setDoc(feedRef, {
      comicTitle: '__DIAG__',
      issueNumber: '__DIAG__',
      rating: 5,
      reflection: 'diagnostic feed entry',
      uid,
      displayName: 'Diagnostics',
      createdAt: serverTimestamp(),
      __diag: true,
    }), 'diagnostics:feedWrite', 0);

    await runFirestoreWrite(() => deleteDoc(feedRef), 'diagnostics:feedDelete', 0);
  }, { softFail: true });

  await runCheck('comics-upsert-read', 'Comics Upsert/Read', async () => {
    await runFirestoreWrite(() => setDoc(comicRef, {
      title: '__DIAG__ COMIC',
      titleLower: '__diag__ comic',
      publisher: 'diagnostics',
      coverUrl: '',
      createdAt: serverTimestamp(),
      __diag: true,
    }, { merge: true }), 'diagnostics:comicUpsert', 0);

    const snap = await withFirebaseTimeout(() => getDoc(comicRef), 'diagnostics:comicRead', { timeoutMs: 10000 });
    if (!snap.exists()) {
      throw new Error('Comics read check failed: diagnostic comic not found.');
    }
  }, { softFail: true });

  await runCheck('user-logs-query', 'User Logs Query', async () => {
    const q = query(collection(db, 'logs', uid, 'entries'), orderBy('createdAt', 'desc'), limit(10));
    await withFirebaseTimeout(() => getDocs(q), 'diagnostics:userLogsQuery', { timeoutMs: 12000 });
  });

  const totalMs = Math.round(nowMs() - suiteStart);
  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');

  return {
    overallStatus: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
    totalMs,
    checks,
    timestamp: new Date().toISOString(),
  };
};

// ── Profile Summary / Reports ─────────────────────────────────────────────────

/**
 * Compute all report data from a user's log entries array.
 */
export const computeProfileSummary = (logs) => {
  if (!logs || logs.length === 0) {
    return {
      totalRead: 0,
      avgRating: null,
      topSeries: [],
      mostActiveMonth: null,
      mostActiveDay: null,
      monthlyActivity: [],
      availableMonths: [],
      dailyActivityByMonth: {},
      defaultMonthKey: null,
    };
  }

  const totalRead = logs.length;

  const rated = logs.filter((l) => l.rating);
  const avgRating = rated.length
    ? parseFloat((rated.reduce((sum, l) => sum + l.rating, 0) / rated.length).toFixed(1))
    : null;

  const titleCounts = {};
  logs.forEach((l) => {
    if (!l.comicTitle) return;
    titleCounts[l.comicTitle] = (titleCounts[l.comicTitle] || 0) + 1;
  });
  const topSeries = Object.entries(titleCounts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([title, count]) => ({ title, count }));

  const toValidLogDate = (value) => {
    if (!value) return null;

    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : value;
    }

    if (typeof value?.toDate === 'function') {
      const d = value.toDate();
      return Number.isNaN(d?.getTime?.()) ? null : d;
    }

    if (typeof value === 'number') {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof value === 'string') {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    }

    const sec = Number(value?.seconds ?? value?._seconds);
    const nano = Number(value?.nanoseconds ?? value?._nanoseconds ?? 0);
    if (Number.isFinite(sec)) {
      const ms = (sec * 1000) + Math.floor(nano / 1e6);
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }

    return null;
  };

  const monthMap = {};
  const monthTotalsByKey = {};
  const monthTotalsByMonthIndex = {};
  const dayTotalsByIsoDate = {};
  logs.forEach((l) => {
    const date = toValidLogDate(l.createdAt);
    if (!date) return;
    const label = date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const monthIndex = date.getMonth();
    const isoDate = `${date.getFullYear()}-${String(monthIndex + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

    monthMap[label] = (monthMap[label] || 0) + 1;
    monthTotalsByKey[monthKey] = (monthTotalsByKey[monthKey] || 0) + 1;
    monthTotalsByMonthIndex[monthIndex] = (monthTotalsByMonthIndex[monthIndex] || 0) + 1;
    dayTotalsByIsoDate[isoDate] = (dayTotalsByIsoDate[isoDate] || 0) + 1;
  });

  // Most active month should represent the month name with most logs from real user data.
  const mostActiveMonthEntry = Object.entries(monthTotalsByMonthIndex)
    .sort((a, b) => {
      const byCount = b[1] - a[1];
      if (byCount !== 0) return byCount;
      return Number(a[0]) - Number(b[0]);
    })[0] || null;

  const mostActiveMonthLabel = mostActiveMonthEntry
    ? (() => {
      const d = new Date(2000, Number(mostActiveMonthEntry[0]), 1);
      return d.toLocaleDateString('en-US', { month: 'long' });
    })()
    : 'N/A';

  const mostActiveDayEntry = Object.entries(dayTotalsByIsoDate)
    .sort((a, b) => {
      const byCount = b[1] - a[1];
      if (byCount !== 0) return byCount;
      // If tied, prefer the more recent active date.
      return b[0].localeCompare(a[0]);
    })[0] || null;

  const mostActiveDay = mostActiveDayEntry
    ? {
      key: mostActiveDayEntry[0],
      label: new Date(`${mostActiveDayEntry[0]}T00:00:00`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
      count: Number(mostActiveDayEntry[1]) || 0,
    }
    : null;

  // Reading pace should use real months with user data, not synthetic empty months.
  const monthsWithDataCount = Object.keys(monthTotalsByKey).length;
  const readingPace = monthsWithDataCount > 0
    ? parseFloat((totalRead / monthsWithDataCount).toFixed(1))
    : 0;

  const monthlyActivity = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    monthlyActivity.push({ month: label, count: monthMap[label] || 0 });
  }

  const availableMonths = Object.keys(monthTotalsByKey)
    .sort((a, b) => b.localeCompare(a))
    .map((key) => {
      const [yearStr, monthStr] = key.split('-');
      const monthDate = new Date(Number(yearStr), Number(monthStr) - 1, 1);
      return {
        key,
        label: monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      };
    });

  const dailyActivityByMonth = {};
  availableMonths.forEach((month) => {
    const [yearStr, monthStr] = month.key.split('-');
    const year = Number(yearStr);
    const monthIndex = Number(monthStr) - 1;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const rows = Array.from({ length: daysInMonth }, (_, idx) => {
      const day = idx + 1;
      const date = new Date(year, monthIndex, day);
      return {
        day,
        dayLabel: String(day),
        fullDate: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
        count: 0,
      };
    });
    dailyActivityByMonth[month.key] = rows;
  });

  logs.forEach((l) => {
    const date = toValidLogDate(l.createdAt);
    if (!date) return;
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const dayIndex = date.getDate() - 1;
    if (dailyActivityByMonth[monthKey] && dailyActivityByMonth[monthKey][dayIndex]) {
      dailyActivityByMonth[monthKey][dayIndex].count += 1;
    }
  });

  const defaultMonthKey = availableMonths[0]?.key || null;

  // Reading streak — count consecutive days ending on today or yesterday
  const sortedDays = Object.keys(dayTotalsByIsoDate).sort();
  let currentStreak = 0;
  let longestStreak = 0;
  if (sortedDays.length > 0) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().slice(0, 10);

    // Build current streak walking back from today/yesterday
    const daySet = new Set(sortedDays);
    const startDay = daySet.has(todayStr) ? todayStr : daySet.has(yesterdayStr) ? yesterdayStr : null;
    if (startDay) {
      let cursor = new Date(`${startDay}T00:00:00`);
      while (daySet.has(cursor.toISOString().slice(0, 10))) {
        currentStreak += 1;
        cursor.setDate(cursor.getDate() - 1);
      }
    }

    // Build longest streak across all log dates
    let streak = 1;
    for (let i = 1; i < sortedDays.length; i++) {
      const prev = new Date(`${sortedDays[i - 1]}T00:00:00`);
      const curr = new Date(`${sortedDays[i]}T00:00:00`);
      const diffDays = Math.round((curr - prev) / 86400000);
      if (diffDays === 1) {
        streak += 1;
        longestStreak = Math.max(longestStreak, streak);
      } else {
        streak = 1;
      }
    }
    longestStreak = Math.max(longestStreak, streak, currentStreak);
  }

  // Top genres from log entries
  const genreCounts = {};
  logs.forEach((l) => {
    const g = String(l.genre || '').trim();
    if (g) genreCounts[g] = (genreCounts[g] || 0) + 1;
  });
  const topGenres = Object.entries(genreCounts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([genre, count]) => ({ genre, count }));

  return {
    totalRead,
    avgRating,
    topSeries,
    mostActiveMonth: mostActiveMonthLabel,
    mostActiveDay,
    monthlyActivity,
    readingPace,
    availableMonths,
    dailyActivityByMonth,
    defaultMonthKey,
    currentStreak,
    longestStreak,
    topGenres,
  };
};

// ── Comments ──────────────────────────────────────────────────────────────────

/**
 * Add a comment to a feed post.
 */
export const addComment = async (feedItemId, uid, displayName, text, parentId = null, postOwnerUid = null) => {
  ensureFirebaseWriteReady('addComment');

  const ref = doc(collection(db, 'activityFeed', feedItemId, 'comments'));
  await runFirestoreWrite(() => setDoc(ref, {
    uid,
    displayName,
    text,
    parentId: parentId || null,
    createdAt: serverTimestamp(),
  }), 'addComment');

  if (postOwnerUid && postOwnerUid !== uid) {
    writeNotification(postOwnerUid, {
      type: 'comment',
      fromUid: uid,
      fromName: displayName,
      postId: feedItemId,
      comicTitle: null,
    });
  }

  return ref.id;
};

/**
 * Real-time subscription to comments on a feed post.
 */
export const subscribeToComments = (feedItemId, callback, options = {}) => {
  const { onError } = options;

  const q = query(
    collection(db, 'activityFeed', feedItemId, 'comments'),
    orderBy('createdAt', 'asc')
  );
  return onSnapshot(
    q,
    (snap) => {
      callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
      callback([]);
    }
  );
};

/**
 * Get comment count for a feed item.
 */
export const getCommentCount = (feedItemId) => {
  // Counts are loaded per-subscription; this returns a placeholder
  return 0;
};

// ── Community Ratings ─────────────────────────────────────────────────────────

export const addOrUpdateComicRating = async ({
  comicKey,
  comicTitle,
  issueNumber,
  coverUrl,
  uid,
  displayName,
  rating,
}) => {
  const normalizedKey = String(comicKey || '').trim();
  const numericRating = Number(rating);
  if (!normalizedKey || !uid || !Number.isFinite(numericRating) || numericRating <= 0) {
    const err = new Error('Valid comicKey, uid, and rating are required.');
    err.code = 'invalid-argument';
    throw err;
  }

  const clampedRating = Math.max(1, Math.min(5, numericRating));

  ensureFirebaseWriteReady('addOrUpdateComicRating');

  const summaryRef = doc(db, 'comicRatings', normalizedKey);
  const userRef = doc(db, 'comicRatings', normalizedKey, 'ratings', uid);

  await runFirestoreWrite(
    () => setDoc(summaryRef, {
      comicKey: normalizedKey,
      comicTitle: String(comicTitle || ''),
      issueNumber: String(issueNumber || ''),
      coverUrl: String(coverUrl || ''),
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'addOrUpdateComicRating:summary',
    1
  );

  await runFirestoreWrite(
    () => setDoc(userRef, {
      uid,
      displayName: String(displayName || 'Reader'),
      rating: clampedRating,
      updatedAt: serverTimestamp(),
    }, { merge: true }),
    'addOrUpdateComicRating:user',
    1
  );
};

export const subscribeToComicRatingSummary = (comicKey, callback, viewerUid = null, options = {}) => {
  const { onError } = options;
  const normalizedKey = String(comicKey || '').trim();
  if (!normalizedKey) {
    callback({ comicKey: '', ratingsCount: 0, avgRating: null, myRating: 0 });
    return () => {};
  }

  const q = query(collection(db, 'comicRatings', normalizedKey, 'ratings'));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const ratings = rows
        .map((x) => Number(x.rating || 0))
        .filter((x) => Number.isFinite(x) && x > 0);
      const ratingsCount = ratings.length;
      const avgRating = ratingsCount
        ? parseFloat((ratings.reduce((sum, x) => sum + x, 0) / ratingsCount).toFixed(1))
        : null;
      const myRow = viewerUid ? rows.find((x) => x.uid === viewerUid) : null;
      const myRating = myRow ? Number(myRow.rating || 0) : 0;

      callback({
        comicKey: normalizedKey,
        ratingsCount,
        avgRating,
        myRating,
      });
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
      callback({
        comicKey: normalizedKey,
        ratingsCount: 0,
        avgRating: null,
        myRating: 0,
      });
    }
  );
};

// ── Follow System ─────────────────────────────────────────────────────────────

const buildFollowEdgeId = (currentUid, targetUid) => `f_${String(currentUid)}__${String(targetUid)}`;

/** Follow a user. */
export const followUser = async (currentUid, targetUid, fromName = '') => {
  if (!currentUid || !targetUid || currentUid === targetUid) return; // Can't follow yourself

  ensureFirebaseWriteReady('followUser');

  const edgeRef = doc(db, 'follows', buildFollowEdgeId(currentUid, targetUid));

  // Rule-compatible storage: one follow edge per document (create/delete only).
  try {
    const existingEdge = await runFirestoreRead(() => getDoc(edgeRef), 'followUser:edgeExists', null, 1);
    if (!existingEdge || !existingEdge.exists()) {
      await runFirestoreWrite(
        () => setDoc(edgeRef, {
          uid: currentUid,
          targetUid,
          createdAt: serverTimestamp(),
        }),
        'followUser:createEdge',
        1
      );
      writeNotification(targetUid, {
        type: 'follow',
        fromUid: currentUid,
        fromName: fromName || 'Someone',
        postId: null,
        comicTitle: null,
      });
    }
  } catch (err) {
    throw err;
  }

  // Legacy compatibility path (older array model). Ignore permission errors.
  const followRef = doc(db, 'follows', currentUid);
  try {
    await runFirestoreWrite(
      () => updateDoc(followRef, {
        following: arrayUnion(targetUid),
      }),
      'followUser:legacyUpdate',
      1
    );
  } catch (err) {
    const code = getFirestoreCode(err);
    if (code !== 'permission-denied') {
      try {
        await runFirestoreWrite(
          () => setDoc(followRef, { following: [targetUid] }),
          'followUser:legacyCreate',
          1
        );
      } catch {
        // Ignore legacy write failures; edge doc is the source of truth.
      }
    }
  }
};

/** Unfollow a user. */
export const unfollowUser = async (currentUid, targetUid) => {
  if (!currentUid || !targetUid) return;
  ensureFirebaseWriteReady('unfollowUser');

  const edgeRef = doc(db, 'follows', buildFollowEdgeId(currentUid, targetUid));
  try {
    await runFirestoreWrite(() => deleteDoc(edgeRef), 'unfollowUser:deleteEdge', 1);
  } catch {
    // Ignore if edge doesn't exist.
  }

  const followRef = doc(db, 'follows', currentUid);
  try {
    await runFirestoreWrite(
      () => updateDoc(followRef, {
        following: arrayRemove(targetUid),
      }),
      'unfollowUser:legacyUpdate',
      1
    );
  } catch {
    // Legacy document may not exist or be update-protected; ignore.
  }
};

/** Check if current user is following target user. */
export const isFollowing = async (currentUid, targetUid) => {
  if (!currentUid || !targetUid) return false;

  const edgeDoc = await runFirestoreRead(
    () => getDoc(doc(db, 'follows', buildFollowEdgeId(currentUid, targetUid))),
    'isFollowing:edge',
    null,
    1
  );
  if (edgeDoc?.exists?.()) return true;

  const followDoc = await runFirestoreRead(
    () => getDoc(doc(db, 'follows', currentUid)),
    'isFollowing:legacy',
    null,
    1
  );

  if (!followDoc || !followDoc.exists()) return false;
  const following = followDoc.data()?.following || [];
  return following.includes(targetUid);
};

/** Get list of users that current user is following. */
export const getFollowing = async (uid) => {
  if (!uid) return [];

  const edgeSnap = await runFirestoreRead(
    () => getDocs(query(collection(db, 'follows'), where('uid', '==', uid))),
    'getFollowing:edges',
    null,
    1
  );

  const edgeFollowing = edgeSnap
    ? [...new Set((edgeSnap.docs || []).map((d) => String(d.data()?.targetUid || '')).filter(Boolean))]
    : [];
  if (edgeFollowing.length > 0) return edgeFollowing;

  const followDoc = await runFirestoreRead(
    () => getDoc(doc(db, 'follows', uid)),
    'getFollowing:legacy',
    null,
    1
  );

  if (!followDoc || !followDoc.exists()) return [];
  return followDoc.data()?.following || [];
};

/** Get list of users following current user. */
export const getFollowers = async (uid) => {
  if (!uid) return [];

  const edgeSnap = await runFirestoreRead(
    () => getDocs(query(collection(db, 'follows'), where('targetUid', '==', uid))),
    'getFollowers:edges',
    null,
    1
  );

  if (edgeSnap) {
    const edgeFollowers = [...new Set((edgeSnap.docs || []).map((d) => String(d.data()?.uid || '')).filter(Boolean))];
    if (edgeFollowers.length > 0) return edgeFollowers;
  }

  const q = query(
    collection(db, 'follows'),
    where('following', 'array-contains', uid)
  );

  const snap = await runFirestoreRead(
    () => getDocs(q),
    'getFollowers:legacy',
    null,
    1
  );

  if (!snap) return [];
  return snap.docs.map((d) => d.id);
};

// ── Notifications ──────────────────────────────────────────────────────────────

const writeNotification = (targetUid, data) => {
  if (!targetUid || !isFirebaseEnabled) return;
  try {
    const ref = doc(collection(db, 'notifications', targetUid, 'items'));
    setDoc(ref, { ...data, read: false, createdAt: serverTimestamp() }).catch(() => {});
  } catch {
    // Non-blocking: notification write failures must never break caller
  }
};

export const subscribeToNotifications = (uid, callback) => {
  if (!uid || !isFirebaseEnabled) {
    callback([]);
    return () => {};
  }
  const q = query(
    collection(db, 'notifications', uid, 'items'),
    orderBy('createdAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    () => callback([])
  );
};

export const markAllNotificationsRead = async (uid) => {
  if (!uid || !isFirebaseEnabled) return;
  const snap = await getDocs(
    query(collection(db, 'notifications', uid, 'items'), where('read', '==', false))
  );
  if (snap.empty) return;
  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.update(d.ref, { read: true }));
  await batch.commit();
};

// ── User Search ────────────────────────────────────────────────────────────────

export const searchUsers = async (q) => {
  const trimmed = String(q || '').trim();
  if (!trimmed || !isFirebaseEnabled) return [];
  const snap = await runFirestoreRead(
    () => getDocs(
      query(
        collection(db, 'users'),
        where('displayName', '>=', trimmed),
        where('displayName', '<=', trimmed + ''),
        limit(10)
      )
    ),
    'searchUsers',
    null,
    1
  );
  if (!snap) return [];
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
};

// ── Edit Profile ───────────────────────────────────────────────────────────────

export const saveProfile = async (uid, { displayName, bio }) => {
  if (!uid || !isFirebaseEnabled) return;
  const updates = {};
  if (displayName !== undefined) updates.displayName = String(displayName || '').trim();
  if (bio !== undefined) updates.bio = String(bio || '').trim();
  if (Object.keys(updates).length === 0) return;

  await runFirestoreWrite(
    () => setDoc(doc(db, 'users', uid), updates, { merge: true }),
    'saveProfile',
    1
  );

  if (updates.displayName && auth?.currentUser) {
    try {
      await updateProfile(auth.currentUser, { displayName: updates.displayName });
    } catch {
      // Auth profile update is best-effort; Firestore is source of truth
    }
  }
};

// ── Pull List ─────────────────────────────────────────────────────────────────

export const subscribeToPullList = (uid, callback) => {
  if (!uid || !isFirebaseEnabled) { callback([]); return () => {}; }
  const q = query(
    collection(db, 'pullList', uid, 'items'),
    orderBy('addedAt', 'desc')
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, () => callback([]));
};

export const addToPullList = async (uid, item) => {
  if (!uid || !isFirebaseEnabled) return;
  const ref = doc(collection(db, 'pullList', uid, 'items'));
  await setDoc(ref, {
    comicTitle: String(item.comicTitle || '').trim(),
    issueNumber: String(item.issueNumber || '').trim(),
    coverUrl: String(item.coverUrl || '').trim(),
    note: String(item.note || '').trim(),
    completed: false,
    addedAt: serverTimestamp(),
  });
  return ref.id;
};

export const removeFromPullList = async (uid, itemId) => {
  if (!uid || !itemId || !isFirebaseEnabled) return;
  await deleteDoc(doc(db, 'pullList', uid, 'items', itemId));
};

export const togglePullListItem = async (uid, itemId, completed) => {
  if (!uid || !itemId || !isFirebaseEnabled) return;
  await updateDoc(doc(db, 'pullList', uid, 'items', itemId), { completed: Boolean(completed) });
};

// ── Journal comments ──────────────────────────────────────────────────────────

export const addJournalComment = async (journalId, uid, displayName, text) => {
  if (!journalId || !uid || !text?.trim() || !isFirebaseEnabled) return;
  ensureFirebaseWriteReady('addJournalComment');
  const ref = doc(collection(db, 'journals', journalId, 'comments'));
  await setDoc(ref, {
    uid,
    displayName: String(displayName || 'Reader'),
    text: String(text).trim().slice(0, 500),
    createdAt: serverTimestamp(),
  });
  return ref.id;
};

export const subscribeToJournalComments = (journalId, callback) => {
  if (!journalId || !isFirebaseEnabled) { callback([]); return () => {}; }
  const q = query(
    collection(db, 'journals', journalId, 'comments'),
    orderBy('createdAt', 'asc')
  );
  return onSnapshot(q, (snap) => {
    callback(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, () => callback([]));
};

export const deleteJournalComment = async (journalId, commentId) => {
  if (!journalId || !commentId || !isFirebaseEnabled) return;
  await deleteDoc(doc(db, 'journals', journalId, 'comments', commentId));
};

export const getJournalCommentCount = async (journalId) => {
  if (!journalId || !isFirebaseEnabled) return 0;
  try {
    const snap = await getDocs(collection(db, 'journals', journalId, 'comments'));
    return snap.size;
  } catch {
    return 0;
  }
};

// ── Comic detail ──────────────────────────────────────────────────────────────

export const getCommunityLogsForTitle = async (comicTitle, limitCount = 20) => {
  if (!comicTitle || !isFirebaseEnabled) return [];
  const title = String(comicTitle).trim().toLowerCase();
  const q = query(
    collection(db, 'activityFeed'),
    where('type', '==', 'log'),
    orderBy('createdAt', 'desc'),
    limit(limitCount)
  );
  try {
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((d) => String(d.comicTitle || '').trim().toLowerCase() === title);
  } catch {
    return [];
  }
};
