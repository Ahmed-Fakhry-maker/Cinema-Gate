import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { movedPath } from './lib/routes.ts';
import './index.css';

// After an update, a page that was already open asks for files that no longer exist. Reloading gets the
// new ones; the timestamp stops a lasting problem from reloading forever.
window.addEventListener('vite:preloadError', (event) => {
  try {
    if (Date.now() - Number(sessionStorage.getItem('reloaded-at') ?? 0) < 60_000) return;
    sessionStorage.setItem('reloaded-at', String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

const moved = movedPath(window.location.pathname, window.location.search);
if (moved) window.history.replaceState(window.history.state, '', moved);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
