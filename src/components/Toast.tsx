import { CloseIcon } from './Icons';

export interface ToastItem {
  id: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-[calc(56px+16px+env(safe-area-inset-bottom))] left-4 right-4 z-[80] flex flex-col-reverse gap-2 sm:right-auto md:bottom-5 md:left-5"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex animate-pop-in items-center gap-3 rounded-md bg-inverse px-4 py-3 text-sm font-medium text-white shadow-toast"
        >
          <span role="status" aria-live="polite" className="min-w-0 flex-1">
            {toast.message}
          </span>
          {toast.actionLabel && (
            <button
              type="button"
              onClick={() => {
                toast.onAction?.();
                onDismiss(toast.id);
              }}
              className="shrink-0 rounded px-1.5 py-1 font-semibold text-brand-ring underline-offset-2 hover:underline"
            >
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss"
            className="-mr-1 grid size-8 shrink-0 place-items-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
