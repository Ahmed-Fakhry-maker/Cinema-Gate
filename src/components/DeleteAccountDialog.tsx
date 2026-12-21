import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { preloadGoogleSignIn } from '../lib/firebase.ts';
import { Modal } from './Modal.tsx';

/** Accounts without a password confirm through a Google window instead. */
export default function DeleteAccountDialog({ hasPassword, onClose }: { hasPassword: boolean; onClose: () => void }) {
  const { deleteAccount } = useAuth();
  const showToast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hasPassword) void preloadGoogleSignIn();
  }, [hasPassword]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await deleteAccount(hasPassword ? password : undefined);
      showToast('Your account and everything in it are deleted.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your account wasn’t deleted. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Modal labelledBy="delete-account-title" onClose={() => { if (!busy) onClose(); }}>
      <h2 id="delete-account-title" className="font-display text-2xl font-semibold text-white">Delete your account?</h2>
      <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">
        This permanently deletes your sign-in, your watchlist, and every rating and review you’ve given. It can’t be undone.
      </p>
      <form onSubmit={handleSubmit} className="mt-5">
        {hasPassword ? (
          <>
            <label htmlFor="delete-account-password" className="block text-sm font-medium text-[#E4E4E7] mb-1.5">
              Enter your password to confirm
            </label>
            <input
              id="delete-account-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm bg-[#0B0D11] border border-white/15 rounded-lg text-white focus:outline-none focus:border-[#E5A00D]"
            />
          </>
        ) : (
          <p className="text-sm text-[#E4E4E7] leading-relaxed">
            To confirm it’s you, a Google window will open. Choose the account you use for Cinema Gate.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#EF4444]/35 rounded-lg px-3.5 py-2.5">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 text-sm font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#DC2626] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {busy ? 'Deleting...' : 'Delete Account'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
