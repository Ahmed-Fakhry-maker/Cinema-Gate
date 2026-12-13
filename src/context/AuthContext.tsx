import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { firebaseAuth } from '../lib/firebase.ts';
import type { User } from '../types/cinema.ts';
import { useToast } from './ToastContext.tsx';

export type AuthMode = 'login' | 'signup' | 'reset';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authModalOpen: boolean;
  authMode: AuthMode;
  openAuthModal: (mode?: AuthMode, onSuccess?: () => void) => void;
  closeAuthModal: () => void;
  setAuthMode: (mode: AuthMode) => void;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Emails a link to choose a new password. Never reveals whether the address has an account. */
  resetPassword: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/invalid-credential': 'Invalid email or password.',
  'auth/wrong-password': 'Invalid email or password.',
  'auth/user-not-found': 'Invalid email or password.',
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/weak-password': 'Password must be at least 6 characters.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Please wait a few minutes and try again.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
};

function friendlyAuthError(err: unknown): Error {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    if (FIREBASE_ERRORS[code]) return new Error(FIREBASE_ERRORS[code]);
    // Other Firebase messages are written for developers.
    if (code.startsWith('auth/')) return new Error('Something went wrong. Please try again in a moment.');
  }
  return err instanceof Error ? err : new Error('Unable to sign in. Please try again.');
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  // What to finish once the visitor signs in. Closing the dialog cancels it, even mid-request.
  const pendingCallback = useRef<(() => void) | null>(null);
  const showToast = useToast();

  // While a login/signup is in flight it syncs the user itself, so the listener must not race it
  // (a signup would otherwise provision the account before the display name is set).
  const authInFlight = useRef(false);

  const syncUser = useCallback(async () => {
    const { user: confirmed } = await api.getMe();
    // Firebase accepted the sign-in but our server did not.
    if (!confirmed) throw new Error('We couldn’t confirm your sign-in. Please try again.');
    setUser(confirmed);
  }, []);

  useEffect(() => {
    return onAuthStateChanged(firebaseAuth, (fbUser) => {
      if (authInFlight.current) return;
      if (!fbUser) {
        setUser(null);
        setLoading(false);
        return;
      }
      syncUser()
        .catch(() => {
          setUser(null);
          showToast('We couldn’t load your account. Refresh the page to try again.', { tone: 'error' });
        })
        .finally(() => setLoading(false));
    });
  }, [syncUser, showToast]);

  const finishAuth = useCallback(
    async (authenticate: () => Promise<void>) => {
      authInFlight.current = true;
      try {
        await authenticate();
        await syncUser();
      } catch (err) {
        await signOut(firebaseAuth).catch(() => undefined);
        setUser(null);
        throw friendlyAuthError(err);
      } finally {
        authInFlight.current = false;
      }
      setAuthModalOpen(false);
      const finish = pendingCallback.current;
      pendingCallback.current = null;
      finish?.();
    },
    [syncUser],
  );

  const openAuthModal = useCallback((mode: AuthMode = 'login', onSuccess?: () => void) => {
    setAuthMode(mode);
    pendingCallback.current = onSuccess ?? null;
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    pendingCallback.current = null;
  }, []);

  const login = useCallback(
    (email: string, password: string) =>
      finishAuth(async () => {
        await signInWithEmailAndPassword(firebaseAuth, email, password);
      }),
    [finishAuth],
  );

  const signup = useCallback(
    async (name: string, email: string, password: string) => {
      let created = false;
      try {
        await finishAuth(async () => {
          const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
          created = true;
          await updateProfile(cred.user, { displayName: name.trim() });
          await cred.user.getIdToken(true); // refresh so the token carries the new name
        });
      } catch (err) {
        if (!created) throw err;
        // Creating it again would only say the email is taken.
        setAuthMode('login');
        throw new Error('Your account was created, but signing in didn’t finish. Please sign in.');
      }
    },
    [finishAuth],
  );

  const resetPassword = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(firebaseAuth, email.trim());
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'auth/user-not-found') return;
      throw friendlyAuthError(err);
    }
  }, []);

  const logout = useCallback(async () => {
    await signOut(firebaseAuth);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authModalOpen,
        authMode,
        openAuthModal,
        closeAuthModal,
        setAuthMode,
        login,
        signup,
        logout,
        resetPassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
