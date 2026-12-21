import { ChevronDown, Flag, KeyRound, LogOut, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useToast } from '../context/ToastContext.tsx';
import { api } from '../lib/api.ts';
import { firebaseAuth } from '../lib/firebase.ts';
import { memberPath } from '../lib/routes.ts';
import type { User } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';

const DeleteAccountDialog = lazy(() => import('./DeleteAccountDialog.tsx'));

const ITEM_CLASS = 'w-full min-h-[44px] px-3 inline-flex items-center gap-2.5 rounded-lg text-sm text-[#E4E4E7] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#E5A00D] transition-colors cursor-pointer';

export function AccountMenu({ user, onNavigate }: { user: User; onNavigate: (path: string) => void }) {
  const { logout, resetPassword } = useAuth();
  const showToast = useToast();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reportCount, setReportCount] = useState(0);
  // Checked again as the menu opens and closes, so settled reports stop counting.
  useEffect(() => {
    if (!user.moderator) return;
    api.getReports().then(({ reports }) => setReportCount(reports.length), () => {});
  }, [user.moderator, open]);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const hasPassword = firebaseAuth.currentUser?.providerData.some(({ providerId }) => providerId === 'password') ?? false;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const changePassword = () => {
    setOpen(false);
    resetPassword(user.email)
      .then(() => showToast(`We sent a link to change your password to ${user.email}.`))
      .catch((err: Error) => showToast(err.message, { tone: 'error' }));
  };

  const signOut = () => {
    setOpen(false);
    logout()
      .then(() => showToast('You’re signed out.'))
      .catch(() => showToast('Signing out didn’t work. Please try again.', { tone: 'error' }));
  };

  return (
    <div
      ref={container}
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={`Account: ${user.name}${reportCount > 0 ? `, reviews reported: ${reportCount}` : ''}`}
        onClick={() => setOpen((current) => !current)}
        className="min-h-[44px] px-3 sm:px-4 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#F4F4F5] bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A00D]"
      >
        <span className="max-w-[5rem] sm:max-w-[9rem] truncate">{user.name.split(' ')[0]}</span>
        {reportCount > 0 && (
          <span className="min-w-5 px-1.5 py-0.5 rounded-full bg-[#B91C1C] text-white text-xs font-semibold text-center">
            {reportCount}
          </span>
        )}
        <ChevronDown aria-hidden="true" className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div id={panelId} className="absolute right-0 top-full mt-2 w-64 p-2 rounded-xl bg-[#131720] border border-white/15 shadow-2xl">
          <div className="px-3 pt-2 pb-3 mb-2 border-b border-white/10">
            <p className="text-sm font-semibold text-white truncate">{user.name}</p>
            <p className="mt-0.5 text-xs text-[#A1A1AA] truncate" title={user.email}>{user.email}</p>
          </div>
          {user.memberId !== undefined && (
            <AppLink
              href={memberPath(user.memberId)}
              className={ITEM_CLASS}
              onNavigate={() => {
                setOpen(false);
                onNavigate(memberPath(user.memberId!));
              }}
            >
              <UserRound className="w-4 h-4" aria-hidden="true" />
              Your reviews
            </AppLink>
          )}
          {user.moderator && (
            <AppLink
              href="/moderation"
              className={ITEM_CLASS}
              onNavigate={() => {
                setOpen(false);
                onNavigate('/moderation');
              }}
            >
              <Flag className="w-4 h-4" aria-hidden="true" />
              Reported reviews
            </AppLink>
          )}
          {hasPassword && (
            <button type="button" className={ITEM_CLASS} onClick={changePassword}>
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              Change password
            </button>
          )}
          <AppLink
            href="/privacy"
            className={ITEM_CLASS}
            onNavigate={() => {
              setOpen(false);
              onNavigate('/privacy');
            }}
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            Privacy
          </AppLink>
          <button type="button" className={ITEM_CLASS} onClick={signOut}>
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Sign out
          </button>
          <div className="mt-2 pt-2 border-t border-white/10">
            <button
              type="button"
              className={`${ITEM_CLASS} text-[#FCA5A5]`}
              onClick={() => {
                // Focus comes back here when the dialog closes.
                trigger.current?.focus();
                setOpen(false);
                setDeleting(true);
              }}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              Delete account
            </button>
          </div>
        </div>
      )}
      <Suspense fallback={null}>
        {deleting && <DeleteAccountDialog hasPassword={hasPassword} onClose={() => setDeleting(false)} />}
      </Suspense>
    </div>
  );
}
