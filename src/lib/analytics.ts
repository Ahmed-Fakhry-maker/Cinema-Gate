import type { Analytics } from 'firebase/analytics';
import { app } from './firebase.ts';

export type AnalyticsChoice = 'accepted' | 'declined';

const STORAGE_KEY = 'cinema-gate-analytics';
let current: AnalyticsChoice | null = null;
let analytics: Analytics | null = null;

/** The visitor's saved answer, or null when they have not been asked yet. */
export function savedAnalyticsChoice(): AnalyticsChoice | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'accepted' || value === 'declined' ? value : null;
  } catch {
    return null; // storage is blocked, so ask on each visit
  }
}

/** Google Analytics is downloaded only once the visitor accepts, and stopped when they change their mind. */
export async function applyAnalyticsChoice(choice: AnalyticsChoice): Promise<void> {
  current = choice;
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The answer still applies to this visit.
  }
  if (choice === 'declined') clearAnalyticsCookies();
  if (choice === 'declined' && !analytics) return;
  try {
    const { getAnalytics, isSupported, setAnalyticsCollectionEnabled } = await import('firebase/analytics');
    if (!analytics) {
      // They may have declined while this was loading.
      if (!(await isSupported()) || current !== 'accepted') return;
      analytics = getAnalytics(app);
    }
    setAnalyticsCollectionEnabled(analytics, current === 'accepted');
  } catch {
    // Analytics is optional, and often blocked by browser extensions.
  }
}

function clearAnalyticsCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (!/^_ga(_|$)/.test(name)) continue;
    for (const domain of ['', `; domain=${location.hostname}`]) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
    }
  }
}
