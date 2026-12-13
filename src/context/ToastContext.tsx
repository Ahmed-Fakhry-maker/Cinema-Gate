import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

interface ToastOptions {
  tone?: 'success' | 'error';
  action?: { label: string; onClick: () => void };
}

interface Toast extends ToastOptions {
  id: number;
  text: string;
}

type ShowToast = (text: string, options?: ToastOptions) => void;

const ToastContext = createContext<ShowToast | null>(null);
const MAX_TOASTS = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback<ShowToast>((text, options) => {
    const id = nextId.current++;
    // Repeating the same message replaces it rather than stacking copies.
    setToasts((current) => [...current.filter((toast) => toast.text !== text), { id, text, ...options }].slice(-MAX_TOASTS));
  }, []);

  return (
    <ToastContext.Provider value={showToast}>
      {children}
      <div role="region" aria-label="Messages" className="toast-region">
        <div aria-live="polite" className="flex flex-col gap-2">
          {toasts.map((toast) => <ToastMessage key={toast.id} toast={toast} onDismiss={dismiss} />)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

function ToastMessage({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  const error = toast.tone === 'error';
  // Errors and anything with a button need longer to read and reach.
  const duration = error || toast.action ? 10_000 : 5000;

  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => onDismiss(toast.id), duration);
    return () => clearTimeout(timer);
  }, [held, duration, toast.id, onDismiss]);

  const Icon = error ? AlertCircle : CheckCircle2;
  return (
    <div
      className="toast"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Icon aria-hidden="true" className={`w-5 h-5 shrink-0 ${error ? 'text-[#FCA5A5]' : 'text-[#E5A00D]'}`} />
      <p className="flex-1 min-w-0 text-sm text-white">{toast.text}</p>
      {toast.action && (
        <button
          type="button"
          onClick={() => { onDismiss(toast.id); toast.action!.onClick(); }}
          className="min-h-[44px] px-2 text-sm font-semibold text-[#F5B82E] hover:underline cursor-pointer"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss message"
        onClick={() => onDismiss(toast.id)}
        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white cursor-pointer"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast(): ShowToast {
  const showToast = useContext(ToastContext);
  if (!showToast) throw new Error('useToast must be used within ToastProvider');
  return showToast;
}
