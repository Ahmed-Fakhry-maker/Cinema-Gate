import { useId, type ReactNode } from 'react';
import { Modal } from './Modal.tsx';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  /** Extra choices, shown under the message. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, message, confirmLabel, children, onConfirm, onCancel }: ConfirmDialogProps) {
  const headingId = useId();
  return (
    <Modal labelledBy={headingId} onClose={onCancel}>
      <h2 id={headingId} className="font-display text-2xl font-semibold text-white">{title}</h2>
      <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">{message}</p>
      {children}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] px-5 text-sm font-medium text-white bg-[#181C26] border border-white/15 rounded-lg hover:bg-[#222736] transition-colors cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-[44px] px-5 text-sm font-semibold text-white bg-[#B91C1C] rounded-lg hover:bg-[#DC2626] transition-colors cursor-pointer"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
