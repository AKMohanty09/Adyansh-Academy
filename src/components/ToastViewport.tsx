import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
} from 'lucide-react';
import {
  clearToasts,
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
    icon: typeof CheckCircle2;
    role: 'status' | 'alert';
    label: string;
    cardClass: string;
    iconWrapClass: string;
    barClass: string;
    actionBtnClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    role: 'status',
    label: 'Success',
    cardClass:
      'border-emerald-200/90 dark:border-emerald-800/70 bg-white/95 dark:bg-surface-container/95',
    iconWrapClass:
      'bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400',
    barClass: 'bg-emerald-500 dark:bg-emerald-400',
    actionBtnClass:
      'bg-emerald-600 hover:bg-emerald-700 text-white border-transparent',
  },
  error: {
    icon: AlertCircle,
    role: 'alert',
    label: 'Error',
    cardClass:
      'border-red-200/90 dark:border-red-900/75 bg-white/95 dark:bg-surface-container/95',
    iconWrapClass:
      'bg-red-50 dark:bg-red-950/70 border border-red-200/80 dark:border-red-900/60 text-red-600 dark:text-red-400',
    barClass: 'bg-red-600 dark:bg-red-400',
    actionBtnClass:
      'bg-red-600 hover:bg-red-700 text-white border-transparent',
  },
  warning: {
    icon: AlertTriangle,
    role: 'alert',
    label: 'Attention',
    cardClass:
      'border-amber-200/90 dark:border-amber-800/70 bg-white/95 dark:bg-surface-container/95',
    iconWrapClass:
      'bg-amber-50 dark:bg-amber-950/70 border border-amber-200/80 dark:border-amber-800/60 text-amber-600 dark:text-amber-400',
    barClass: 'bg-amber-500 dark:bg-amber-400',
    actionBtnClass:
      'bg-amber-500 hover:bg-amber-600 text-slate-950 border-transparent',
  },
  info: {
    icon: Info,
    role: 'status',
    label: 'Update',
    cardClass:
      'border-slate-200/95 dark:border-outline-variant bg-white/95 dark:bg-surface-container/95',
    iconWrapClass:
      'bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)]',
    barClass: 'bg-[var(--brand-primary)]',
    actionBtnClass:
      'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] border-transparent',
  },
  loading: {
    icon: Loader2,
    role: 'status',
    label: 'In progress',
    cardClass:
      'border-slate-200/95 dark:border-outline-variant bg-white/95 dark:bg-surface-container/95',
    iconWrapClass:
      'bg-slate-100 dark:bg-surface-high border border-slate-200 dark:border-outline-variant text-[var(--brand-text)]',
    barClass: 'bg-[var(--brand-primary)]',
    actionBtnClass:
      'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] border-transparent',
  },
};

interface ToastCardProps {
  item: ToastItem;
  indexFromTop: number;
  expanded: boolean;
  onDismiss: (id: string) => void;
}

function ToastCard({ item, indexFromTop, expanded, onDismiss }: ToastCardProps) {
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
    // Allow crisp rightward swipe and gentle resistance leftward
    setDragX(dx < 0 ? dx * 0.18 : dx);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    startXRef.current = null;
    setDragging(false);
    if (dx > 88) {
      onDismiss(item.id);
    } else {
      setDragX(0);
    }
  };

  // Stacked depth offset when collapsed (desktop/mobile)
  const depth = Math.min(indexFromTop, 3);
  const isCollapsedHidden = !expanded && indexFromTop >= 3;
  const stackedTransform =
    !expanded && depth > 0
      ? `translate3d(${dragX}px, ${depth * 11}px, 0) scale(${1 - depth * 0.045})`
      : `translate3d(${dragX}px, 0, 0) scale(1)`;

  const showProgress = item.durationMs > 0 && item.variant !== 'loading';
  const progressFraction =
    showProgress && item.durationMs > 0
      ? Math.max(0, Math.min(1, item.remainingMs / item.durationMs))
      : 0;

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
          ? `translate3d(${Math.max(dragX, 0) + 28}px, -6px, 0) scale(0.96)`
          : stackedTransform,
        opacity: isCollapsedHidden ? 0 : item.exiting ? 0 : !expanded && depth > 0 ? Math.max(0.72, 1 - depth * 0.12) : 1,
        zIndex: 40 - indexFromTop,
        transition: dragging
          ? 'none'
          : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 210ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className={`pointer-events-auto relative overflow-hidden rounded-[15px] border backdrop-blur-xl shadow-[0_18px_42px_-12px_rgba(2,16,26,0.28),0_4px_12px_-4px_rgba(2,16,26,0.12)] dark:shadow-[0_22px_50px_-10px_rgba(0,0,0,0.72),0_4px_14px_-4px_rgba(0,0,0,0.45)] ring-1 ring-black/[0.03] dark:ring-white/[0.05] px-3.5 py-3 flex items-start gap-3 select-none touch-pan-y ${
        !expanded && indexFromTop > 0 ? 'absolute inset-x-0 top-0 pointer-events-none' : 'relative'
      } ${!item.exiting ? 'animate-toast-enter' : ''} ${meta.cardClass}`}
    >
      <div
        className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 mt-0.5 ${meta.iconWrapClass}`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${item.variant === 'loading' ? 'animate-spin' : ''}`}
        />
      </div>

      <div className="min-w-0 flex-1 pr-0.5">
        <div className="flex items-center gap-2">
          <p className="font-display text-[11px] font-bold tracking-wide text-slate-500 dark:text-outline truncate">
            {item.title || meta.label}
          </p>
          {item.count > 1 && (
            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded-[5px] bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant tabular-nums shrink-0">
              ×{item.count}
            </span>
          )}
        </div>

        <p className="text-[12.5px] leading-snug font-semibold text-slate-900 dark:text-on-surface break-words mt-0.5">
          {item.message}
        </p>

        {item.description && (
          <p className="text-[11.5px] leading-relaxed text-slate-600 dark:text-on-surface-variant break-words mt-0.5">
            {item.description}
          </p>
        )}

        {(item.action || item.cancel) && (
          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            {item.action && (
              <button
                type="button"
                onClick={() => {
                  item.action?.onClick();
                  onDismiss(item.id);
                }}
                className={`h-7 px-2.5 rounded-[8px] border text-[11px] font-semibold transition-colors cursor-pointer ${meta.actionBtnClass}`}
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
                className="h-7 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high hover:bg-slate-100 dark:hover:bg-surface-highest text-[11px] font-semibold text-slate-700 dark:text-on-surface transition-colors cursor-pointer"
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
          className="w-7 h-7 rounded-[9px] text-slate-400 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Smooth live countdown progress rail */}
      {showProgress && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-slate-900/[0.05] dark:bg-white/[0.06]"
        >
          <div
            key={`${item.id}-${item.count}-${item.createdAt}-${item.paused ? 'p' : 'r'}`}
            className={`h-full w-full origin-left ${meta.barClass}`}
            style={
              item.paused
                ? { transform: `scaleX(${progressFraction})` }
                : {
                    transform: `scaleX(${progressFraction})`,
                    animation: `toastCountdown ${item.remainingMs}ms linear forwards`,
                  }
            }
          />
        </div>
      )}

      {item.variant === 'loading' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-slate-900/[0.05] dark:bg-white/[0.06] overflow-hidden"
        >
          <div className="h-full w-1/3 animate-preloader-rail bg-[var(--brand-primary)]" />
        </div>
      )}
    </div>
  );
}

export function ToastViewport() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    return subscribeToasts(setItems);
  }, []);

  // Automatically collapse when down to 0 or 1 toast
  useEffect(() => {
    if (items.length <= 1) setExpanded(false);
  }, [items.length]);

  // Keyboard Escape dismisses the newest dismissible toast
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

  // Render newest first on top
  const ordered = [...items].reverse();
  const visibleActiveCount = items.filter((t) => !t.exiting).length;
  const stackedHeightExtra = !expanded && visibleActiveCount > 1 ? Math.min(visibleActiveCount - 1, 2) * 11 : 0;

  return (
    <div
      aria-live="polite"
      aria-relevant="additions removals"
      data-testid="toast-viewport"
      onMouseEnter={() => {
        setExpanded(true);
        pauseAllToasts();
      }}
      onMouseLeave={() => {
        setExpanded(false);
        resumeAllToasts();
      }}
      onFocusCapture={() => {
        setExpanded(true);
        pauseAllToasts();
      }}
      onBlurCapture={() => {
        setExpanded(false);
        resumeAllToasts();
      }}
      className="fixed top-3 inset-x-3 sm:top-4 sm:right-4 sm:left-auto sm:w-[410px] z-[140] pointer-events-none flex flex-col gap-2"
    >
      {expanded && visibleActiveCount > 1 && (
        <div className="flex items-center justify-end pointer-events-none">
          <button
            type="button"
            onClick={() => clearToasts()}
            className="pointer-events-auto h-7 px-2.5 rounded-[9px] border border-slate-200 dark:border-outline-variant bg-white/95 dark:bg-surface-container/95 backdrop-blur-md shadow-md text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface transition-colors cursor-pointer"
          >
            Dismiss all ({visibleActiveCount})
          </button>
        </div>
      )}

      <div
        className={expanded ? 'flex flex-col gap-2.5' : 'relative'}
        style={!expanded && stackedHeightExtra > 0 ? { paddingBottom: `${stackedHeightExtra}px` } : undefined}
      >
        {ordered.map((item, idx) => (
          <ToastCard
            key={item.id}
            item={item}
            indexFromTop={idx}
            expanded={expanded}
            onDismiss={(id) => dismissToast(id)}
          />
        ))}
      </div>
    </div>
  );
}
