import { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  onAuthStateChanged,
  updateProfile,
  sendEmailVerification,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { auth } from '../firebase/config';
import { createUserProfile, deleteUserData } from '../firebase/services';
import AuthContext from './authContextStore';

function getActionCodeSettings() {
  const redirectUrl = import.meta.env.VITE_AUTH_ACTION_REDIRECT_URL?.trim();

  if (!redirectUrl) {
    return undefined;
  }

  return {
    url: redirectUrl,
    handleCodeInApp: false,
  };
}

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const register = async (email, password, displayName) => {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const safeDisplayName = String(displayName || '').trim();

    const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);

    await updateProfile(cred.user, { displayName: safeDisplayName });

    await createUserProfile(cred.user.uid, {
      displayName: safeDisplayName,
      email: normalizedEmail,
      photoURL: '',
      bio: '',
      emailVerified: false,
    });

    const actionCodeSettings = getActionCodeSettings();
    if (actionCodeSettings) {
      await sendEmailVerification(cred.user, actionCodeSettings);
    } else {
      await sendEmailVerification(cred.user);
    }
    return { user: cred.user, verificationPending: true };
  };

  const login = async (email, password) => {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const result = await signInWithEmailAndPassword(auth, normalizedEmail, password);

    await result.user.reload();
    if (!result.user.emailVerified) {
      const err = new Error('Please verify your email before logging in.');
      err.code = 'auth/email-not-verified';
      throw err;
    }

    return result;
  };

  const logout = () => signOut(auth);

  const resendVerificationEmail = async () => {
    if (!currentUser) {
      const err = new Error('No user is currently signed in.');
      err.code = 'auth/no-current-user';
      throw err;
    }

    await currentUser.reload();
    if (currentUser.emailVerified) {
      const err = new Error('Email is already verified.');
      err.code = 'auth/email-already-verified';
      throw err;
    }

    const actionCodeSettings = getActionCodeSettings();
    if (actionCodeSettings) {
      return sendEmailVerification(currentUser, actionCodeSettings);
    }

    return sendEmailVerification(currentUser);
  };

  const sendPasswordReset = async (email) => {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const actionCodeSettings = getActionCodeSettings();

    if (actionCodeSettings) {
      return sendPasswordResetEmail(auth, normalizedEmail, actionCodeSettings);
    }

    return sendPasswordResetEmail(auth, normalizedEmail);
  };

  const deleteAccount = async (password = '') => {
    const user = auth.currentUser;
    if (!user) {
      const err = new Error('No authenticated user found.');
      err.code = 'auth/no-current-user';
      throw err;
    }

    const providerIds = (user.providerData || []).map((p) => p.providerId);
    const isPasswordUser = providerIds.includes('password') || user.providerId === 'password';

    if (isPasswordUser) {
      const email = String(user.email || '').trim().toLowerCase();
      const normalizedPassword = String(password || '').trim();
      if (!email || !normalizedPassword) {
        const err = new Error('Password is required to delete this account.');
        err.code = 'auth/password-required';
        throw err;
      }

      const credential = EmailAuthProvider.credential(email, normalizedPassword);
      await reauthenticateWithCredential(user, credential);
    }

    let dataDeletionResult = null;
    let dataDeletionError = null;

    try {
      dataDeletionResult = await deleteUserData(user.uid);
    } catch (err) {
      dataDeletionError = err;
    }

    await deleteUser(user);
    setCurrentUser(null);

    return {
      deletedAuth: true,
      dataDeletionResult,
      dataDeletionError,
    };
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setLoading(false);
    });

    return unsubscribe;
  }, []);

  const value = {
    currentUser,
    register,
    login,
    logout,
    loading,
    resendVerificationEmail,
    sendPasswordReset,
    deleteAccount,
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
}
