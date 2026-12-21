import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../context/ToastContext.tsx';
import { api } from '../lib/api.ts';
import { formatDate } from '../lib/dates.ts';
import { filmPath, memberPath } from '../lib/routes.ts';
import { REPORT_REASONS, type BlockedMember, type ReportedReview, type ReportReason } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { StarRatingDisplay } from './StarRating.tsx';

const SECONDARY_BUTTON = 'min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer';

const DANGER_BUTTON = 'min-h-[44px] px-5 text-sm font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#DC2626] disabled:opacity-60 transition-colors cursor-pointer';

interface ModerationViewProps {
  onNavigate: (path: string) => void;
  onOpenFilm: (slug: string) => void;
  onReviewRemoved: () => void;
}

/** Reported reviews waiting for a decision, and the members who are blocked. The server refuses everyone but moderators. */
export default function ModerationView({ onNavigate, onOpenFilm, onReviewRemoved }: ModerationViewProps) {
  const showToast = useToast();
  const [reports, setReports] = useState<ReportedReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReportedReview | null>(null);
  const [blocking, setBlocking] = useState<ReportedReview['review']['author'] | null>(null);
  const [removeContent, setRemoveContent] = useState(true);
  const [blocked, setBlocked] = useState<BlockedMember[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    Promise.all([api.getReports(), api.getBlockedMembers()])
      .then(([waiting, members]) => {
        setReports(waiting.reports);
        setBlocked(members.blocked);
      })
      .catch((err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  const settle = async ({ review: { id } }: ReportedReview, action: 'keep' | 'remove') => {
    setBusy(true);
    try {
      if (action === 'keep') await api.keepReportedReview(id);
      else await api.removeReportedReview(id);
      setReports((current) => current && current.filter(({ review }) => review.id !== id));
      showToast(action === 'keep' ? 'Review kept.' : 'Review removed.');
      if (action === 'remove') onReviewRemoved();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'That didn’t work. Please try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const block = async (author: ReportedReview['review']['author']) => {
    setBusy(true);
    try {
      await api.blockMember(author.id, removeContent);
      showToast(`${author.name} is blocked.`);
      if (removeContent) onReviewRemoved();
      load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'That didn’t work. Please try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const unblock = async (member: BlockedMember) => {
    setBusy(true);
    try {
      await api.unblockMember(member.id);
      setBlocked((current) => current.filter(({ id }) => id !== member.id));
      showToast(`${member.name || 'The deleted account'} is no longer blocked.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'That didn’t work. Please try again.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
      <h1 className="font-display text-4xl sm:text-5xl font-bold text-white">Reported reviews</h1>
      <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">
        Keep a review to settle its reports, or remove it from the site. Reported reviews stay visible until you decide.
        Blocking a member stops them from rating, reviewing, voting and reporting.
      </p>

      {error ? (
        <div role="alert" className="mt-8">
          <p className="text-sm text-[#FCA5A5]">{error}</p>
          <button type="button" onClick={load} className={`mt-3 ${SECONDARY_BUTTON}`}>Try Again</button>
        </div>
      ) : reports === null ? (
        <p role="status" className="mt-8 text-sm text-[#A1A1AA]">Loading...</p>
      ) : reports.length === 0 ? (
        <p role="status" className="mt-8 text-sm text-[#E4E4E7]">Nothing to look at. You’re all caught up.</p>
      ) : (
        <ul className="mt-8 space-y-5">
          {reports.map((item) => (
            <li key={item.review.id} className="bg-[#131720] border border-white/10 rounded-xl p-5 sm:p-6">
              <p className="flex flex-wrap gap-2 text-xs font-medium text-[#FCA5A5]">
                {(Object.entries(item.reasons) as Array<[ReportReason, number]>).map(([reason, count]) => (
                  <span key={reason} className="px-2.5 py-1 rounded-full bg-[#7F1D1D]/30 border border-[#EF4444]/35">
                    {REPORT_REASONS[reason]}{count > 1 ? ` × ${count}` : ''}
                  </span>
                ))}
              </p>
              <p className="mt-4 text-sm text-[#A1A1AA]">
                <AppLink
                  href={memberPath(item.review.author.id)}
                  onNavigate={() => onNavigate(memberPath(item.review.author.id))}
                  className="font-semibold text-white hover:underline"
                >
                  {item.review.author.name}
                </AppLink>{' '}
                on{' '}
                <AppLink
                  href={filmPath(item.filmSlug)}
                  onNavigate={() => onOpenFilm(item.filmSlug)}
                  className="font-medium text-[#E5A00D] hover:underline"
                >
                  {item.filmTitle}
                </AppLink>
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3">
                <StarRatingDisplay rating={item.review.rating} />
                {item.review.spoiler && (
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#FCA5A5]">Marked as a spoiler</span>
                )}
              </div>
              {item.review.headline && (
                <p className="mt-3 text-base font-semibold text-white break-words">{item.review.headline}</p>
              )}
              <p className="mt-3 text-base text-[#E4E4E7] leading-relaxed whitespace-pre-line break-words">
                {item.review.comment}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button type="button" disabled={busy} onClick={() => void settle(item, 'keep')} className={SECONDARY_BUTTON}>
                  Keep
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRemoving(item)}
                  className={DANGER_BUTTON}
                >
                  Remove
                </button>
                {!blocked.some(({ id }) => id === item.review.author.id) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRemoveContent(true);
                      setBlocking(item.review.author);
                    }}
                    className={SECONDARY_BUTTON}
                  >
                    Block Member
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!error && blocked.length > 0 && (
        <section aria-labelledby="blocked-title" className="mt-14">
          <h2 id="blocked-title" className="font-display text-2xl font-semibold text-white">Blocked members</h2>
          <ul className="mt-3 divide-y divide-white/10">
            {blocked.map((member) => (
              <li key={member.id} className="py-3 flex items-center justify-between gap-4">
                <p className="min-w-0 text-sm text-[#A1A1AA] break-words">
                  <strong className="text-white">{member.name || 'Deleted account'}</strong>
                  {' '}since {formatDate(member.blockedAt)}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Unblock ${member.name || 'deleted account'}`}
                  onClick={() => void unblock(member)}
                  className={`shrink-0 ${SECONDARY_BUTTON}`}
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {blocking && (
        <ConfirmDialog
          title={`Block ${blocking.name}?`}
          message="They won’t be able to rate, review, vote or report. You can unblock them later."
          confirmLabel="Block Member"
          onCancel={() => setBlocking(null)}
          onConfirm={() => {
            setBlocking(null);
            void block(blocking);
          }}
        >
          <label className="mt-4 min-h-[44px] flex items-center gap-3 text-sm text-[#E4E4E7] cursor-pointer">
            <input
              type="checkbox"
              checked={removeContent}
              onChange={(event) => setRemoveContent(event.target.checked)}
              className="w-5 h-5 shrink-0 accent-[#E5A00D]"
            />
            Also delete their ratings, reviews and votes for good
          </label>
        </ConfirmDialog>
      )}
      {removing && (
        <ConfirmDialog
          title="Remove this review?"
          message={`${removing.review.author.name}’s review of ${removing.filmTitle} will be deleted for good.`}
          confirmLabel="Remove Review"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            setRemoving(null);
            void settle(removing, 'remove');
          }}
        />
      )}
    </main>
  );
}
