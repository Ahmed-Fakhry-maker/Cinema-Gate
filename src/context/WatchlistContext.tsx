import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { useAuth } from './AuthContext.tsx';

interface WatchlistContextValue {
  /** Whether the signed-in person saved this film, by its TMDB id. */
  isSaved: (filmKey: string | number) => boolean;
  /** Records a save or removal that the server has accepted. */
  markSaved: (filmKey: string | number, saved: boolean) => void;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

/** The films someone saved, fetched once when they sign in rather than with every page. */
export function WatchlistProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  // Changes made while the list is loading, applied on top of what arrives.
  const pending = useRef(new Map<string, boolean>());

  useEffect(() => {
    setSaved(new Set());
    pending.current.clear();
    if (!user) return;
    let active = true;
    api.getWatchlistKeys()
      .then(({ keys }) => {
        if (!active) return;
        const next = new Set(keys);
        for (const [key, isSaved] of pending.current) {
          if (isSaved) next.add(key);
          else next.delete(key);
        }
        setSaved(next);
      })
      .catch(() => {
        // Saving still works; the bookmarks simply start empty until the next visit.
      });
    return () => { active = false; };
  }, [user?.id]);

  const isSaved = useCallback((filmKey: string | number) => saved.has(String(filmKey)), [saved]);
  const markSaved = useCallback((filmKey: string | number, isSaved: boolean) => {
    const key = String(filmKey);
    pending.current.set(key, isSaved);
    setSaved((current) => {
      const next = new Set(current);
      if (isSaved) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  return <WatchlistContext.Provider value={{ isSaved, markSaved }}>{children}</WatchlistContext.Provider>;
}

export function useWatchlist(): WatchlistContextValue {
  const ctx = useContext(WatchlistContext);
  if (!ctx) throw new Error('useWatchlist must be used within WatchlistProvider');
  return ctx;
}
