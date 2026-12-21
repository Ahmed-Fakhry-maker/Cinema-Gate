import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { firebaseAuth, preloadGoogleSignIn } from '../lib/firebase.ts';
import type { User } from '../types/cinema.ts';
import { useToast } from './ToastContext.tsx';

export type AuthMode = 'login' | 'signup' | 'reset';

interface Unconfirmed {
  email: string;
  /** What happened to the email at sign-up; signing in doesn't send one. */
  link: 'sent' | 'failed' | null;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /** Set while the dialog waits for someone to confirm their address. Until then they are not signed in. */
  unconfirmed: Unconfirmed | null;
  authModalOpen: boolean;
  authMode: AuthMode;
  openAuthModal: (mode?: AuthMode, onSuccess?: () => void) => void;
  closeAuthModal: () => void;
  setAuthMode: (mode: AuthMode) => void;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  /** Signs in, or creates an account, in a Google window. */
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  /** Emails a link to choose a new password. Never reveals whether the address has an account. */
  resetPassword: (email: string) => Promise<void>;
  /** Emails a link that confirms the waiting person's address and leads back to this page. */
  sendConfirmationEmail: () => Promise<void>;
  /** Asks Firebase whether the link has been opened since, and if so finishes signing in. */
  checkEmailConfirmed: () => Promise<boolean>;
  /** Confirms who is asking, with their password or (without one) a Google window, then deletes everything. */
  deleteAccount: (password?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** For new accounts. Older, shorter passwords still work. */
export const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_TOO_SHORT = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;

// Firebase drops an unconfirmed password once its owner signs in with Google, so point to that too.
const WRONG_PASSWORD = 'Invalid email or password. If you’ve signed in with Google before, use Continue with Google.';
const GOOGLE_CLOSED = 'The Google window closed before you finished signing in. Please try again.';

const GOOGLE_SLOW = 'Google took too long to load. Please try again.';

const FIREBASE_ERRORS: Record<string, string> = {
  'auth/invalid-credential': WRONG_PASSWORD,
  'auth/wrong-password': WRONG_PASSWORD,
  'auth/user-not-found': WRONG_PASSWORD,
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/weak-password': PASSWORD_TOO_SHORT,
  'auth/password-does-not-meet-requirements': PASSWORD_TOO_SHORT,
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/too-many-requests': 'Too many attempts. Please wait a few minutes and try again.',
  'auth/popup-closed-by-user': GOOGLE_CLOSED,
  'auth/cancelled-popup-request': GOOGLE_CLOSED,
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site, or open it in a regular browser tab, then try again.',
  'auth/account-exists-with-different-credential': 'You already have an account with this email. Sign in with your password.',
  'auth/operation-not-allowed': 'This way of signing in isn’t available right now. Please try another.',
  'auth/unauthorized-domain': 'This way of signing in isn’t available right now. Please try another.',
  'auth/user-mismatch': 'That’s a different Google account. Please choose the one you use for Cinema Gate.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
};

function friendlyAuthError(err: unknown): Error {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    // Browsers also block a window that opens too long after the click. Pop-up settings aren't at fault then.
    if (code === 'auth/popup-blocked' && navigator.userActivation?.isActive === false) return new Error(GOOGLE_SLOW);
    if (FIREBASE_ERRORS[code]) return new Error(FIREBASE_ERRORS[code]);
    // Other Firebase messages are written for developers.
    if (code.startsWith('auth/')) return new Error('Something went wrong. Please try again in a moment.');
  }
  return err instanceof Error ? err : new Error('Unable to sign in. Please try again.');
}

/** Our server reads the answer from the sign-in token, which can lag an hour behind the account. */
async function refreshConfirmation(): Promise<boolean> {
  const account = firebaseAuth.currentUser;
  if (!account?.emailVerified) return false;
  const { claims } = await account.getIdTokenResult();
  if (!claims.email_verified) await account.getIdToken(true);
  return true;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [unconfirmed, setUnconfirmed] = useState<Unconfirmed | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setMode] = useState<AuthMode>('login');
  // What to finish once the visitor signs in. Closing the dialog cancels it, even mid-request.
  const pendingCallback = useRef<(() => void) | null>(null);
  const showToast = useToast();

  // While a login/signup is in flight it syncs the user itself, so the listener must not race it
  // (a signup would otherwise provision the account before the display name is set).
  const authInFlight = useRef(false);
  // Firebase reports a closed Google window seconds late. By then a newer sign-in may have succeeded,
  // and the old one must not undo it.
  const latestAttempt = useRef(0);

  /** Resolves to false, leaving them signed out here, if their email address isn't confirmed. */
  const syncUser = useCallback(async () => {
    if (!(await refreshConfirmation())) {
      setUser(null);
      return false;
    }
    const { user: confirmed } = await api.getMe();
    // Firebase accepted the sign-in but our server did not.
    if (!confirmed) throw new Error('We couldn’t confirm your sign-in. Please try again.');
    setUser(confirmed);
    return true;
  }, []);

  const closeAndFinish = useCallback(() => {
    setAuthModalOpen(false);
    setUnconfirmed(null);
    const finish = pendingCallback.current;
    pendingCallback.current = null;
    finish?.();
  }, []);

  const setAuthMode = useCallback((mode: AuthMode) => {
    setMode(mode);
    setUnconfirmed(null);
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
    async (authenticate: () => Promise<Unconfirmed['link'] | void>) => {
      const attempt = ++latestAttempt.current;
      authInFlight.current = true;
      try {
        const link = await authenticate();
        if (!(await syncUser())) {
          // Firebase stays signed in, which sending another link needs. Nothing else treats them as signed in.
          if (attempt === latestAttempt.current) {
            setUnconfirmed({ email: firebaseAuth.currentUser?.email ?? '', link: link ?? null });
          }
          return;
        }
      } catch (err) {
        if (attempt === latestAttempt.current) {
          await signOut(firebaseAuth).catch(() => undefined);
          setUser(null);
        }
        throw friendlyAuthError(err);
      } finally {
        if (attempt === latestAttempt.current) authInFlight.current = false;
      }
      closeAndFinish();
    },
    [syncUser, closeAndFinish],
  );

  const openAuthModal = useCallback((mode: AuthMode = 'login', onSuccess?: () => void) => {
    setAuthMode(mode);
    pendingCallback.current = onSuccess ?? null;
    setAuthModalOpen(true);
    void preloadGoogleSignIn();
  }, [setAuthMode]);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
    setUnconfirmed(null);
    pendingCallback.current = null;
  }, []);

  const sendConfirmationEmail = useCallback(async () => {
    const account = firebaseAuth.currentUser;
    if (!account) throw new Error('Please sign in first.');
    try {
      await sendEmailVerification(account, { url: window.location.origin + window.location.pathname });
    } catch (err) {
      throw friendlyAuthError(err);
    }
  }, []);

  const checkEmailConfirmed = useCallback(async () => {
    const account = firebaseAuth.currentUser;
    if (!account) return false;
    try {
      await account.reload();
      if (!(await syncUser())) return false;
    } catch (err) {
      throw friendlyAuthError(err);
    }
    closeAndFinish();
    showToast('Thanks, your email is confirmed. You’re signed in.');
    return true;
  }, [syncUser, closeAndFinish, showToast]);

  const login = useCallback(
    (email: string, password: string) =>
      finishAuth(async () => {
        await signInWithEmailAndPassword(firebaseAuth, email, password);
      }),
    [finishAuth],
  );

  const signup = useCallback(
    async (name: string, email: string, password: string) => {
      if (password.length < PASSWORD_MIN_LENGTH) throw new Error(PASSWORD_TOO_SHORT);
      let created = false;
      try {
        await finishAuth(async () => {
          const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password);
          created = true;
          await updateProfile(cred.user, { displayName: name.trim() });
          await cred.user.getIdToken(true); // refresh so the token carries the new name
          // Not worth failing the sign-up: the next step can send another.
          return sendConfirmationEmail().then(() => 'sent' as const, () => 'failed' as const);
        });
      } catch (err) {
        if (!created) throw err;
        // Creating it again would only say the email is taken.
        setAuthMode('login');
        throw new Error('Your account was created, but signing in didn’t finish. Please sign in.');
      }
    },
    [finishAuth, sendConfirmationEmail, setAuthMode],
  );

  const loginWithGoogle = useCallback(
    () =>
      finishAuth(async () => {
        const provider = new GoogleAuthProvider();
        // Let people with several Google accounts pick one each time.
        provider.setCustomParameters({ prompt: 'select_account' });
        await signInWithPopup(firebaseAuth, provider);
      }),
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

  const deleteAccount = useCallback(async (password?: string) => {
    const account = firebaseAuth.currentUser;
    if (!account?.email) throw new Error('Please sign in again, then delete your account.');
    try {
      if (password === undefined) {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ login_hint: account.email });
        await reauthenticateWithPopup(account, provider);
      } else {
        await reauthenticateWithCredential(account, EmailAuthProvider.credential(account.email, password));
      }
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') throw new Error('That password isn’t right.');
      throw friendlyAuthError(err);
    }
    // The data goes first: without the sign-in, nobody could ask for it to be deleted.
    await api.deleteAccountData();
    try {
      await deleteUser(account);
    } catch {
      throw new Error('Your reviews and watchlist are deleted, but your sign-in isn’t yet. Please try again.');
    }
    setUser(null);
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
        unconfirmed,
        authModalOpen,
        authMode,
        openAuthModal,
        closeAuthModal,
        setAuthMode,
        login,
        signup,
        loginWithGoogle,
        logout,
        resetPassword,
        sendConfirmationEmail,
        checkEmailConfirmed,
        deleteAccount,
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
