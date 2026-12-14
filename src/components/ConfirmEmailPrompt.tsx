import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';

/** The last step of signing in, for people who haven't opened the link in their confirmation email. */
export function ConfirmEmailPrompt({ email, link }: { email: string; link: 'sent' | 'failed' | null }) {
  const { sendConfirmationEmail, checkEmailConfirmed } = useAuth();
  const [busy, setBusy] = useState<'sending' | 'checking' | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(
    link === 'failed' ? { error: true, text: 'Your account is ready, but we couldn’t send the email. Please send a new link.' } : null,
  );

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
    // Once confirmed, the dialog closes and takes this with it.
    if (!(await checkEmailConfirmed())) setMessage({ error: true, text: 'Your address isn’t confirmed yet. Open the link in the email first.' });
  });

  return (
    <div className="mt-6">
      <p className="text-sm text-[#E4E4E7] leading-relaxed break-words">
        {link === 'sent' ? 'We sent a link to ' : 'Before you can sign in, open the link in our confirmation email to '}
        <strong className="text-white">{email}</strong>.{link === 'sent' && ' Open it to finish signing in.'}{' '}
        If it hasn’t arrived, check your spam folder or send a new link.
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
          autoFocus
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
