import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth, type AuthMode } from '../context/AuthContext.tsx';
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

export function AuthModal() {
  const { authModalOpen } = useAuth();
  // Mounted only while open, so passwords and errors never linger.
  return authModalOpen ? <AuthDialog /> : null;
}

function AuthDialog() {
  const { authMode, setAuthMode, closeAuthModal, login, signup, resetPassword } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (mode: AuthMode) => {
    setAuthMode(mode);
    setError(null);
    setResetSentTo(null);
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
            {TITLES[authMode]}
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

      {resetSentTo ? (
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
                  minLength={authMode === 'signup' ? 6 : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={authMode === 'signup' ? 'At least 6 characters' : undefined}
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
            disabled={submitting}
            className="w-full min-h-[44px] px-4 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] disabled:opacity-60 transition-colors duration-150 cursor-pointer"
          >
            {submitting ? 'Please wait...' : SUBMIT_LABELS[authMode]}
          </button>

          {authMode === 'login' && (
            <button type="button" onClick={() => switchMode('reset')} className={`${LINK_CLASS} text-sm`}>
              Forgot password?
            </button>
          )}
        </form>
      )}

      <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-x-4 text-sm text-[#A1A1AA]">
        {authMode === 'reset' ? (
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
