import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
} from 'firebase/firestore';

export const isFirebaseEnabled = true;

const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
};

const isPlaceholder = (value) => {
  if (!value) return true;
  const v = String(value).trim().toUpperCase();
  return v.includes('YOUR_') || v.includes('PLACEHOLDER');
};

const firebaseSetupIssues = Object.entries(firebaseConfig)
  .filter(([, value]) => isPlaceholder(value))
  .map(([key]) => key);

export const getFirebaseSetupIssues = () => [...firebaseSetupIssues];

let app = null;
let auth = null;
let db = null;
const GLOBAL_FIREBASE_KEY = '__panellog_firebase_singleton__';

const getGlobalFirebaseState = () => {
  if (!globalThis[GLOBAL_FIREBASE_KEY]) {
    globalThis[GLOBAL_FIREBASE_KEY] = {
      app: null,
      auth: null,
      db: null,
      firestoreInitAttempted: false,
    };
  }
  return globalThis[GLOBAL_FIREBASE_KEY];
};

if (isFirebaseEnabled) {
  console.info(
    `[PanelLog] Firebase mode enabled (projectId: ${firebaseConfig.projectId || 'unknown'}).`
  );

  if (firebaseSetupIssues.length > 0) {
    console.error('Firebase setup is incomplete. Missing/placeholder config keys:', firebaseSetupIssues.join(', '));
  }

  const globalFirebase = getGlobalFirebaseState();

  if (!globalFirebase.app) {
    globalFirebase.app = initializeApp(firebaseConfig);
  }
  app = globalFirebase.app;

  if (!globalFirebase.auth) {
    globalFirebase.auth = getAuth(app);
  }
  auth = globalFirebase.auth;

  if (!globalFirebase.db) {
    if (!globalFirebase.firestoreInitAttempted) {
      globalFirebase.firestoreInitAttempted = true;
      try {
        // Local persistence allows quick writes and background sync when network is slow.
        globalFirebase.db = initializeFirestore(app, {
          localCache: persistentLocalCache({ tabManager: persistentSingleTabManager() }),
          experimentalAutoDetectLongPolling: true,
          ignoreUndefinedProperties: true,
        });
      } catch (err) {
        // During HMR or duplicate init scenarios, getFirestore returns the existing instance.
        console.warn('Firestore custom init unavailable; reusing existing Firestore instance.', err);
      }
    }

    if (!globalFirebase.db) {
      globalFirebase.db = getFirestore(app);
    }
  }

  db = globalFirebase.db;
}

export { auth, db };
export default app;
