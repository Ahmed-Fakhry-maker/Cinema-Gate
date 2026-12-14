// Import the functions you need from the SDKs you need
import { initializeApp } from 'firebase/app';
import { getAnalytics } from 'firebase/analytics';
import { connectAuthEmulator, getAuth } from 'firebase/auth';

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
export const firebaseConfig = {
  apiKey: "AIzaSyDW3cO_wUg43e8ZUUZqy_uB0ylCxw-_OGQ",
  authDomain: "cinema-gate-a0d5f.firebaseapp.com",
  projectId: "cinema-gate-a0d5f",
  storageBucket: "cinema-gate-a0d5f.firebasestorage.app",
  messagingSenderId: "806777671309",
  appId: "1:806777671309:web:558812ce9f4717d4db9cc4",
  measurementId: "G-X4SZ0LC16G"
};

// Initialize Firebase
export const app = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(app);

// Local testing with throwaway accounts; see README. Production builds leave this out.
if (import.meta.env.DEV && import.meta.env.VITE_AUTH_EMULATOR_URL) {
  connectAuthEmulator(firebaseAuth, import.meta.env.VITE_AUTH_EMULATOR_URL, { disableWarnings: true });
}

/**
 * Loads Firebase's Google sign-in script and frame ahead of time. Otherwise the first click waits for
 * them, and on a slow connection the browser then blocks the window because the click is too old.
 */
export async function preloadGoogleSignIn(): Promise<void> {
  // Firebase does this itself on phones but offers no public way to ask for it, hence the optional calls:
  // if an update renames these, sign-in still works and only loses the head start.
  const auth = firebaseAuth as unknown as {
    _popupRedirectResolver?: { _initialize?: (auth: unknown) => Promise<unknown> } | null;
  };
  try {
    await firebaseAuth.authStateReady();
    await auth._popupRedirectResolver?._initialize?.(firebaseAuth);
  } catch {
    // The click tries again and reports any failure.
  }
}

let analytics: ReturnType<typeof getAnalytics> | null = null;
if (typeof window !== 'undefined') {
  try {
    analytics = getAnalytics(app);
  } catch {
    // Analytics is optional or unsupported in this environment
  }
}
export { analytics };
