import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Info,
  X,
} from 'lucide-react';
import {
  dismissToast,
  pauseAllToasts,
  resumeAllToasts,
  subscribeToasts,
  type ToastItem,
  type ToastVariant,
} from '../utils/toastStore';

const VARIANT_META: Record<
  ToastVariant,
  {
    icon: typeof Check;
    role: 'status' | 'alert';
    iconClass: string;
  }
> = {
  success: {
    icon: Check,
    role: 'status',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
  },
  error: {
    icon: AlertCircle,
    role: 'alert',
    iconClass: 'text-rose-600 dark:text-rose-400',
  },
  warning: {
    icon: AlertTriangle,
    role: 'alert',
    iconClass: 'text-amber-600 dark:text-amber-400',
  },
  info: {
    icon: Info,
    role: 'status',
    iconClass: 'text-slate-500 dark:text-slate-400',
  },
  loading: {
    icon: Info,
    role: 'status',
    iconClass: 'text-slate-500 dark:text-slate-400',
  },
};

interface ToastCardProps {
  item: ToastItem;
  onDismiss: (id: string) => void;
}

function ToastCard({ item, onDismiss }: ToastCardProps) {
  const meta = VARIANT_META[item.variant];
  const Icon = meta.icon;

  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef<number | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!item.dismissible) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    startXRef.current = e.clientX;
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    setDragX(dx < 0 ? dx * 0.15 : dx);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    startXRef.current = null;
    setDragging(false);
    if (dx > 72) {
      onDismiss(item.id);
    } else {
      setDragX(0);
    }
  };

  return (
    <div
      role={meta.role}
      data-toast-id={item.id}
      data-toast-variant={item.variant}
      data-exiting={item.exiting ? 'true' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        transform: item.exiting
          ? `translate3d(${Math.max(dragX, 0) + 12}px, 0, 0)`
          : `translate3d(${dragX}px, 0, 0)`,
        opacity: item.exiting ? 0 : Math.max(0.35, 1 - Math.max(0, dragX) / 180),
        transition: dragging
          ? 'none'
          : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
      className={`pointer-events-auto w-full sm:w-auto sm:min-w-[260px] sm:max-w-[360px] rounded-[10px] border border-slate-200 dark:border-white/[0.1] bg-white/95 dark:bg-[#171A21]/95 backdrop-blur-md shadow-[0_6px_20px_-8px_rgba(15,23,42,0.16),0_1px_2px_rgba(15,23,42,0.04)] dark:shadow-[0_10px_28px_-10px_rgba(0,0,0,0.65)] px-3.5 py-2.5 flex items-start gap-2.5 select-none touch-pan-y ${
        !item.exiting ? 'animate-toast-enter' : ''
      }`}
    >
      <span className={`shrink-0 mt-[2px] flex items-center justify-center ${meta.iconClass}`}>
        {item.variant === 'loading' ? (
          <span
            aria-hidden="true"
            className="block w-3.5 h-3.5 rounded-full border-[1.5px] border-slate-300 border-t-slate-700 dark:border-white/20 dark:border-t-slate-200 animate-spin"
          />
        ) : (
          <Icon className="w-4 h-4 stroke-[2.1]" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1.5">
          <p className="text-[13px] leading-[1.35] font-medium text-slate-900 dark:text-slate-100 break-words">
            {item.message}
          </p>
          {item.count > 1 && (
            <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
              ×{item.count}
            </span>
          )}
        </div>

        {item.description && (
          <p className="text-[12px] leading-[1.4] text-slate-500 dark:text-slate-400 break-words mt-0.5">
            {item.description}
          </p>
        )}

        {(item.action || item.cancel) && (
          <div className="flex items-center gap-3 mt-1.5">
            {item.action && (
              <button
                type="button"
                onClick={() => {
                  item.action?.onClick();
                  onDismiss(item.id);
                }}
                className="text-[12px] font-semibold text-slate-900 dark:text-slate-100 hover:underline underline-offset-2 cursor-pointer"
              >
                {item.action.label}
              </button>
            )}
            {item.cancel && (
              <button
                type="button"
                onClick={() => {
                  item.cancel?.onClick();
                  onDismiss(item.id);
                }}
                className="text-[12px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {item.cancel.label}
              </button>
            )}
          </div>
        )}
      </div>

      {item.dismissible && (
        <button
          type="button"
          onClick={() => onDismiss(item.id)}
          aria-label="Dismiss notification"
          className="-mr-1 mt-[1px] w-5 h-5 rounded-[6px] text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function ToastViewport() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToasts(setItems);
  }, []);

  useEffect(() => {
    if (items.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const newest = [...items].reverse().find((t) => !t.exiting && t.dismissible);
        if (newest) dismissToast(newest.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items]);

  if (items.length === 0) return null;

  const visible = [...items].slice(-3);

  return (
    <div
      aria-live="polite"
      aria-relevant="additions removals"
      data-testid="toast-viewport"
      onMouseEnter={() => pauseAllToasts()}
      onMouseLeave={() => resumeAllToasts()}
      onFocusCapture={() => pauseAllToasts()}
      onBlurCapture={() => resumeAllToasts()}
      className="fixed top-4 inset-x-4 sm:top-auto sm:bottom-6 sm:right-6 sm:left-auto z-[180] pointer-events-none flex flex-col sm:items-end gap-2"
    >
      {visible.map((item) => (
        <ToastCard
          key={item.id}
          item={item}
          onDismiss={(id) => dismissToast(id)}
        />
      ))}
    </div>
  );
}
