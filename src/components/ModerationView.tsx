import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../context/ToastContext.tsx';
import { api } from '../lib/api.ts';
import { filmPath } from '../lib/routes.ts';
import { REPORT_REASONS, type ReportedReview, type ReportReason } from '../types/cinema.ts';
import { AppLink } from './AppLink.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { StarRatingDisplay } from './StarRating.tsx';

const SECONDARY_BUTTON = 'min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] disabled:opacity-60 transition-colors cursor-pointer';

interface ModerationViewProps {
  onOpenFilm: (slug: string) => void;
  onReviewRemoved: () => void;
}

/** Reported reviews waiting for a decision. The server refuses everyone but moderators. */
export default function ModerationView({ onOpenFilm, onReviewRemoved }: ModerationViewProps) {
  const showToast = useToast();
  const [reports, setReports] = useState<ReportedReview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ReportedReview | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    api.getReports()
      .then((res) => setReports(res.reports))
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

  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
      <h1 className="font-display text-4xl sm:text-5xl font-bold text-white">Reported reviews</h1>
      <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">
        Keep a review to settle its reports, or remove it from the site. Reported reviews stay visible until you decide.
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
                <strong className="text-white">{item.review.author.name}</strong> on{' '}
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
                  className="min-h-[44px] px-5 text-sm font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#DC2626] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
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
