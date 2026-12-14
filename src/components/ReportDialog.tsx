import { useState, type FormEvent } from 'react';
import { useToast } from '../context/ToastContext.tsx';
import { api } from '../lib/api.ts';
import { REPORT_REASONS, type ReportReason, type ReviewItem } from '../types/cinema.ts';
import { Modal } from './Modal.tsx';

export default function ReportDialog({ review, onClose }: { review: ReviewItem; onClose: () => void }) {
  const showToast = useToast();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason) return;
    setError(null);
    setBusy(true);
    try {
      await api.reportReview(review.id, reason);
      showToast('Thanks. We’ll take a look at this review.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your report wasn’t sent. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Modal labelledBy="report-title" onClose={onClose}>
      <h2 id="report-title" className="font-display text-2xl font-semibold text-white">Report this review</h2>
      <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">
        What’s wrong with {review.author.name}’s review? They won’t be told who reported it.
      </p>
      <form onSubmit={handleSubmit} className="mt-4">
        <fieldset>
          <legend className="sr-only">Reason</legend>
          {(Object.entries(REPORT_REASONS) as Array<[ReportReason, string]>).map(([value, label]) => (
            <label key={value} className="min-h-[44px] flex items-center gap-3 text-sm text-[#E4E4E7] cursor-pointer">
              <input
                type="radio"
                name="reason"
                required
                checked={reason === value}
                onChange={() => setReason(value)}
                className="w-4 h-4 accent-[#E5A00D]"
              />
              {label}
            </label>
          ))}
        </fieldset>
        {error && (
          <p role="alert" className="mt-4 text-sm text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#EF4444]/35 rounded-lg px-3.5 py-2.5">
            {error}
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {busy ? 'Sending...' : 'Send Report'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
