import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { PASSWORD_MIN_LENGTH, useAuth, type AuthMode } from '../context/AuthContext.tsx';
import { ConfirmEmailPrompt } from './ConfirmEmailPrompt.tsx';
import { Modal } from './Modal.tsx';

const INPUT_CLASS = 'w-full min-h-[44px] px-3.5 py-2.5 text-base sm:text-sm bg-[#0B0D11] border border-white/15 rounded-lg text-white placeholder:text-[#8B8B95] focus:outline-none focus:border-[#E5A00D]';
const LABEL_CLASS = 'block text-sm font-medium text-[#E4E4E7] mb-1.5';
const LINK_CLASS = 'min-h-[44px] font-medium text-[#E5A00D] hover:text-[#F5B82E] hover:underline cursor-pointer whitespace-nowrap';

const TITLES: Record<AuthMode, string> = {
  login: 'Sign in to Cinema Gate',
  signup: 'Create your account',
  reset: 'Reset your password',
};

const SUBMIT_LABELS: Record<AuthMode, string> = {
  login: 'Sign In',
  signup: 'Create Account',
  reset: 'Send Reset Link',
};

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" className="w-[18px] h-[18px]" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Mounted only while open, so passwords and errors never linger. */
export default function AuthDialog() {
  const { authMode, unconfirmed, setAuthMode, closeAuthModal, login, signup, loginWithGoogle, resetPassword } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [waitingForGoogle, setWaitingForGoogle] = useState(false);
  const busy = submitting || waitingForGoogle;

  const switchMode = (mode: AuthMode) => {
    setAuthMode(mode);
    setError(null);
    setResetSentTo(null);
  };

  const handleGoogle = async () => {
    setError(null);
    setWaitingForGoogle(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setWaitingForGoogle(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (authMode === 'signup') await signup(name, email, password);
      else if (authMode === 'login') await login(email, password);
      else {
        await resetPassword(email);
        setResetSentTo(email.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal labelledBy="auth-modal-title" onClose={closeAuthModal}>
      <div className="flex items-start justify-between gap-4 pb-5 border-b border-white/10">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#A1A1AA] font-medium">Member Account</p>
          <h2 id="auth-modal-title" className="font-display text-2xl font-semibold text-white mt-1">
            {unconfirmed ? 'Confirm your email' : TITLES[authMode]}
          </h2>
        </div>
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign in dialog"
          className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {unconfirmed ? (
        <ConfirmEmailPrompt email={unconfirmed.email} link={unconfirmed.link} />
      ) : resetSentTo ? (
        <p role="status" className="mt-6 text-sm text-[#E4E4E7] leading-relaxed break-words">
          If <strong className="text-white">{resetSentTo}</strong> has an account, a link to choose a new password is on
          its way. It can take a few minutes, and may land in your spam folder.
        </p>
      ) : (
        // A new form for each mode lets its first field take focus and password managers notice the change.
        <form key={authMode} onSubmit={handleSubmit} className="mt-6 space-y-4">
          {authMode === 'reset' && (
            <p className="text-sm text-[#A1A1AA] leading-relaxed">
              Enter your email address and we’ll send you a link to choose a new password.
            </p>
          )}

          {authMode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className={LABEL_CLASS}>Display Name</label>
              <input
                id="auth-name"
                name="name"
                type="text"
                autoComplete="name"
                autoFocus
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Alex Rivera"
                className={INPUT_CLASS}
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className={LABEL_CLASS}>Email Address</label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="username"
              autoFocus={authMode !== 'signup'}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className={INPUT_CLASS}
            />
          </div>

          {authMode !== 'reset' && (
            <div>
              <label htmlFor="auth-password" className={LABEL_CLASS}>Password</label>
              <div className="relative">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  minLength={authMode === 'signup' ? PASSWORD_MIN_LENGTH : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={authMode === 'signup' ? `At least ${PASSWORD_MIN_LENGTH} characters` : undefined}
                  className={`${INPUT_CLASS} pr-16`}
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label="Show password"
                  onClick={() => setShowPassword((current) => !current)}
                  className="absolute inset-y-0 right-0 px-3.5 text-xs font-semibold text-[#A1A1AA] hover:text-white cursor-pointer"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
          )}

          {authMode === 'signup' && (
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Your name appears on reviews you publish.{' '}
              <a href="/privacy" target="_blank" className="text-[#E5A00D] hover:underline">How we handle your information</a>
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="text-sm text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#EF4444]/35 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] px-4 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] disabled:opacity-60 transition-colors duration-150 cursor-pointer"
          >
            {submitting ? 'Please wait...' : SUBMIT_LABELS[authMode]}
          </button>

          {authMode !== 'reset' && (
            <>
              <div className="flex items-center gap-3 text-xs text-[#A1A1AA]">
                <span aria-hidden="true" className="h-px flex-1 bg-white/10" />
                or
                <span aria-hidden="true" className="h-px flex-1 bg-white/10" />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogle()}
                className="w-full min-h-[44px] px-4 inline-flex items-center justify-center gap-3 text-sm font-semibold text-[#1F1F1F] bg-white rounded-lg hover:bg-[#E8EAED] disabled:opacity-60 transition-colors duration-150 cursor-pointer"
              >
                <GoogleLogo />
                {waitingForGoogle ? 'Waiting for Google...' : 'Continue with Google'}
              </button>
            </>
          )}

          {authMode === 'login' && (
            <button type="button" onClick={() => switchMode('reset')} className={`${LINK_CLASS} text-sm`}>
              Forgot password?
            </button>
          )}
        </form>
      )}

      <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-x-4 text-sm text-[#A1A1AA]">
        {unconfirmed || authMode === 'reset' ? (
          <button type="button" onClick={() => switchMode('login')} className={LINK_CLASS}>Back to sign in</button>
        ) : (
          <>
            <span>{authMode === 'login' ? 'New to Cinema Gate?' : 'Already have an account?'}</span>
            <button
              type="button"
              onClick={() => switchMode(authMode === 'login' ? 'signup' : 'login')}
              className={LINK_CLASS}
            >
              {authMode === 'login' ? 'Create an account' : 'Sign in instead'}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
