import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';

/** Takes the place of the review form until the person's email address is confirmed. */
export function ConfirmEmailPrompt({ email }: { email: string }) {
  const { sendConfirmationEmail, checkEmailConfirmed } = useAuth();
  const showToast = useToast();
  const [busy, setBusy] = useState<'sending' | 'checking' | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  useEffect(() => {
    // The link opens in another tab or on a phone, so look again when they come back here.
    const check = () => {
      if (document.visibilityState === 'visible') void checkEmailConfirmed().catch(() => {});
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [checkEmailConfirmed]);

  const run = async (kind: 'sending' | 'checking', action: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await action();
    } catch (err) {
      setMessage({ error: true, text: err instanceof Error ? err.message : 'That didn’t work. Please try again.' });
    } finally {
      setBusy(null);
    }
  };

  const send = () => run('sending', async () => {
    await sendConfirmationEmail();
    setMessage({ error: false, text: 'Link sent. It can take a few minutes, and may land in your spam folder.' });
  });

  const check = () => run('checking', async () => {
    if (await checkEmailConfirmed()) showToast('Thanks, your email is confirmed.');
    else setMessage({ error: true, text: 'Your address isn’t confirmed yet. Open the link in the email first.' });
  });

  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold text-white">Confirm your email first</h3>
      <p className="mt-1.5 text-sm text-[#A1A1AA] leading-relaxed break-words">
        This keeps out fake reviews. Open the link in our confirmation email to <strong className="text-white">{email}</strong>,
        then come back here. If it hasn’t arrived, check your spam folder or send a new link.
      </p>
      {message && (
        <p role="status" className={`mt-4 text-sm px-3.5 py-2.5 rounded-lg border ${
          message.error ? 'text-[#FCA5A5] bg-[#7F1D1D]/30 border-[#EF4444]/35' : 'text-[#86EFAC] bg-[#14532D]/30 border-[#22C55E]/35'
        }`}
        >
          {message.text}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void check()}
          className="min-h-[44px] px-4 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] disabled:opacity-60 transition-colors cursor-pointer"
        >
          {busy === 'checking' ? 'Checking...' : 'I’ve Confirmed'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void send()}
          className="min-h-[44px] px-4 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer"
        >
          {busy === 'sending' ? 'Sending...' : 'Send a New Link'}
        </button>
      </div>
    </div>
  );
}
