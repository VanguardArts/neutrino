import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { cn } from '../lib/utils';
import { describeError } from '../lib/errors';
import { XIcon } from '../icons';

export type ToastTone = 'error' | 'info';

export interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  /** How many times the same message arrived while this toast was shown. */
  count: number;
}

interface ToastApi {
  notify: (message: string, tone?: ToastTone) => void;
  /** Logs `err` and shows "context: message" as an error toast. */
  reportError: (context: string, err: unknown) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Errors stay a little longer than info messages. */
const DURATION_MS: Record<ToastTone, number> = { error: 7000, info: 3500 };
const MAX_TOASTS = 4;

/** Provides a small, de-duplicating toast queue to the whole app. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    setToasts((list) => {
      const same = list.find((t) => t.message === message && t.tone === tone);
      if (same) {
        // Bump the existing toast (and restart its timer via a new id).
        const bumped = { ...same, id: nextId.current++, count: same.count + 1 };
        return list.map((t) => (t === same ? bumped : t));
      }
      const added = [...list, { id: nextId.current++, message, tone, count: 1 }];
      return added.slice(-MAX_TOASTS);
    });
  }, []);

  const reportError = useCallback(
    (context: string, err: unknown) => {
      console.error(`[neutrino] ${context}:`, err);
      notify(describeError(context, err), 'error');
    },
    [notify],
  );

  const api = useMemo(() => ({ notify, reportError }), [notify, reportError]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed bottom-24 left-1/2 z-[60] flex w-full max-w-md -translate-x-1/2 flex-col items-center gap-2 px-4"
        role="region"
        aria-label="Notifications"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (hovered) return;
    const timer = setTimeout(() => onDismiss(toast.id), DURATION_MS[toast.tone]);
    return () => clearTimeout(timer);
  }, [toast.id, toast.tone, hovered, onDismiss]);

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn(
        'pointer-events-auto flex max-w-full items-start gap-3 rounded-md border bg-card px-4 py-2 text-xs shadow-lg',
        toast.tone === 'error'
          ? 'border-destructive text-destructive-foreground'
          : 'text-foreground',
      )}
    >
      <span className="min-w-0 break-words">
        {toast.message}
        {toast.count > 1 && <span className="ml-1 tabular opacity-70">×{toast.count}</span>}
      </span>
      <button
        onClick={() => onDismiss(toast.id)}
        className="mt-0.5 shrink-0"
        aria-label="Dismiss notification"
      >
        <XIcon size={12} />
      </button>
    </div>
  );
}

/** Access the toast queue. Must be used under <ToastProvider>. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within <ToastProvider>');
  return ctx;
}
