import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const POSITIONS_KEY = 'cinema-gate:scroll';
const RESTORE_WAIT_MS = 5000;

/** What we keep in history.state: an id for the entry, and the list a film was opened from. */
interface EntryState {
  key: string;
  from?: 'home' | 'catalogue' | 'watchlist' | 'member';
}

interface HistoryEntry extends EntryState {
  pathname: string;
  search: string;
  /** Scroll position to apply once this entry is on screen, or null to leave the page where it is. */
  scrollTo: number | null;
}

interface NavigateOptions {
  replace?: boolean;
  /** Start at the top of the page (the default), or stay put. */
  scroll?: boolean;
  from?: EntryState['from'];
}

function newKey(): string {
  return Math.random().toString(36).slice(2);
}

function readPositions(): Map<string, number> {
  try {
    return new Map(JSON.parse(sessionStorage.getItem(POSITIONS_KEY) ?? '[]') as Array<[string, number]>);
  } catch {
    return new Map();
  }
}

/** The current address, with Back, Forward, and reload returning to the previous scroll position. */
export function useNavigation() {
  const [positions] = useState(readPositions);

  const readEntry = (): HistoryEntry => {
    const state = window.history.state as Partial<EntryState> | null;
    const key = state?.key ?? newKey();
    if (!state?.key) window.history.replaceState({ ...state, key }, '');
    return {
      key,
      from: state?.from,
      pathname: window.location.pathname,
      search: window.location.search,
      scrollTo: positions.get(key) ?? 0,
    };
  };

  const [entry, setEntry] = useState(readEntry);
  const currentKey = useRef(entry.key);

  useEffect(() => {
    // Films load after navigation, so the browser's own restoration would run too early.
    window.history.scrollRestoration = 'manual';
    const onScroll = () => positions.set(currentKey.current, window.scrollY);
    const onPopState = () => {
      const next = readEntry();
      currentKey.current = next.key;
      setEntry(next);
    };
    const onPageHide = () => {
      try {
        sessionStorage.setItem(POSITIONS_KEY, JSON.stringify([...positions].slice(-50)));
      } catch {
        // Storage can be full or blocked; only the position after a reload is lost.
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('popstate', onPopState);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  const navigate = useCallback((url: string, { replace = false, scroll = true, from }: NavigateOptions = {}) => {
    const unchanged = url === window.location.pathname + window.location.search;
    if (unchanged) {
      if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const state: EntryState = replace
      ? { key: currentKey.current, from }
      : { key: newKey(), from };
    if (!replace) positions.set(currentKey.current, window.scrollY);
    window.history[replace ? 'replaceState' : 'pushState'](state, '', url);
    currentKey.current = state.key;
    setEntry({
      ...state,
      pathname: window.location.pathname,
      search: window.location.search,
      scrollTo: scroll ? 0 : null,
    });
  }, [positions]);

  return { entry, navigate };
}

/** Applies an entry's scroll position once its content is `ready` and tall enough to reach it. */
export function useScrollRestoration(entry: HistoryEntry, ready: boolean): void {
  const applied = useRef<HistoryEntry | null>(null);

  useLayoutEffect(() => {
    const top = entry.scrollTo;
    if (top === null || applied.current === entry || (top > 0 && !ready)) return;

    const apply = () => {
      if (document.documentElement.scrollHeight - window.innerHeight < top) return false;
      window.scrollTo({ top, behavior: 'instant' });
      applied.current = entry;
      return true;
    };
    if (apply()) return;

    const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const input of inputs) window.removeEventListener(input, giveUp);
    };
    // Never pull the page away from someone who has started using it.
    const giveUp = () => {
      applied.current = entry;
      stop();
    };
    const observer = new ResizeObserver(() => { if (apply()) stop(); });
    observer.observe(document.body);
    const timer = setTimeout(giveUp, RESTORE_WAIT_MS);
    for (const input of inputs) window.addEventListener(input, giveUp, { passive: true });
    return stop;
  }, [entry, ready]);
}
