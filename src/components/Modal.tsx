import { useEffect, useRef, type ReactNode } from 'react';

interface ModalProps {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Shows its children in a native dialog while mounted. The browser keeps focus inside, closes it on
 * Escape, and hides the page behind it from screen readers.
 */
export function Modal({ labelledBy, onClose, children }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    const root = document.documentElement;
    // Keep the page from scrolling behind the dialog, without it shifting as the scrollbar goes.
    const scrollbar = window.innerWidth - root.clientWidth;
    root.style.overflow = 'hidden';
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
    element.showModal();
    // React's autoFocus runs before the dialog is open, so start in the first field here.
    element.querySelector('input')?.focus();
    return () => {
      root.style.overflow = '';
      document.body.style.paddingRight = '';
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // Close only when the whole click is on the backdrop, not when a text selection ends there.
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border border-white/15 bg-[#131720] p-0 text-white shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="p-6 sm:p-8">{children}</div>
    </dialog>
  );
}
