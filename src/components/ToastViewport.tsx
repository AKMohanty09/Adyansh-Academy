import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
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
    auraClass: string;
    topEdgeClass: string;
    iconWrapClass: string;
    labelClass: string;
    barClass: string;
    actionBtnClass: string;
    ringClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    role: 'status',
    label: 'Success',
    cardClass:
      'border-emerald-500/25 dark:border-emerald-400/25 bg-white/92 dark:bg-[#0c1411]/94',
    auraClass:
      'bg-[radial-gradient(circle_at_12%_28%,rgba(16,185,129,0.2),transparent_58%)] dark:bg-[radial-gradient(circle_at_12%_28%,rgba(52,211,153,0.22),transparent_60%)]',
    topEdgeClass:
      'bg-gradient-to-r from-transparent via-emerald-400/70 to-transparent',
    iconWrapClass:
      'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-[0_6px_18px_-4px_rgba(16,185,129,0.65)]',
    labelClass: 'text-emerald-700 dark:text-emerald-400',
    barClass:
      'bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.55)]',
    actionBtnClass:
      'bg-emerald-600 hover:bg-emerald-700 text-white border-transparent shadow-sm',
    ringClass: 'border-emerald-400/60',
  },
  error: {
    icon: AlertCircle,
    role: 'alert',
    label: 'Action Failed',
    cardClass:
      'border-rose-500/25 dark:border-rose-400/25 bg-white/92 dark:bg-[#170e11]/94',
    auraClass:
      'bg-[radial-gradient(circle_at_12%_28%,rgba(244,63,94,0.18),transparent_58%)] dark:bg-[radial-gradient(circle_at_12%_28%,rgba(251,113,133,0.22),transparent_60%)]',
    topEdgeClass:
      'bg-gradient-to-r from-transparent via-rose-400/70 to-transparent',
    iconWrapClass:
      'bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-[0_6px_18px_-4px_rgba(244,63,94,0.65)]',
    labelClass: 'text-rose-700 dark:text-rose-400',
    barClass:
      'bg-gradient-to-r from-rose-500 via-red-400 to-orange-400 shadow-[0_0_10px_rgba(244,63,94,0.55)]',
    actionBtnClass:
      'bg-rose-600 hover:bg-rose-700 text-white border-transparent shadow-sm',
    ringClass: 'border-rose-400/60',
  },
  warning: {
    icon: AlertTriangle,
    role: 'alert',
    label: 'Attention',
    cardClass:
      'border-amber-500/30 dark:border-amber-400/25 bg-white/92 dark:bg-[#16120a]/94',
    auraClass:
      'bg-[radial-gradient(circle_at_12%_28%,rgba(245,158,11,0.22),transparent_58%)] dark:bg-[radial-gradient(circle_at_12%_28%,rgba(251,191,36,0.2),transparent_60%)]',
    topEdgeClass:
      'bg-gradient-to-r from-transparent via-amber-400/75 to-transparent',
    iconWrapClass:
      'bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-[0_6px_18px_-4px_rgba(245,158,11,0.65)]',
    labelClass: 'text-amber-700 dark:text-amber-400',
    barClass:
      'bg-gradient-to-r from-amber-500 via-yellow-400 to-orange-400 shadow-[0_0_10px_rgba(245,158,11,0.55)]',
    actionBtnClass:
      'bg-amber-500 hover:bg-amber-600 text-slate-950 border-transparent shadow-sm',
    ringClass: 'border-amber-400/60',
  },
  info: {
    icon: Info,
    role: 'status',
    label: 'Update',
    cardClass:
      'border-[var(--brand-border)] dark:border-[var(--brand-border)] bg-white/92 dark:bg-[#101318]/94',
    auraClass:
      'bg-[radial-gradient(circle_at_12%_28%,rgba(245,166,35,0.18),transparent_58%)] dark:bg-[radial-gradient(circle_at_12%_28%,rgba(245,166,35,0.18),transparent_60%)]',
    topEdgeClass:
      'bg-gradient-to-r from-transparent via-[var(--brand-primary)]/75 to-transparent',
    iconWrapClass:
      'bg-gradient-to-br from-[var(--brand-primary)] to-amber-500 text-[var(--brand-on-primary)] shadow-[0_6px_18px_-4px_rgba(245,166,35,0.55)]',
    labelClass: 'text-[var(--brand-text)]',
    barClass:
      'bg-gradient-to-r from-[var(--brand-primary)] via-amber-300 to-[var(--brand-primary)] shadow-[0_0_10px_rgba(245,166,35,0.5)]',
    actionBtnClass:
      'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] border-transparent shadow-sm',
    ringClass: 'border-[var(--brand-primary)]/60',
  },
  loading: {
    icon: Info,
    role: 'status',
    label: 'In Progress',
    cardClass:
      'border-slate-200/90 dark:border-white/[0.12] bg-white/92 dark:bg-surface-container/95',
    auraClass:
      'bg-[radial-gradient(circle_at_12%_28%,rgba(245,166,35,0.16),transparent_58%)] dark:bg-[radial-gradient(circle_at_12%_28%,rgba(245,166,35,0.16),transparent_60%)]',
    topEdgeClass:
      'bg-gradient-to-r from-transparent via-[var(--brand-primary)]/70 to-transparent',
    iconWrapClass:
      'bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-primary)]',
    labelClass: 'text-[var(--brand-text)]',
    barClass:
      'bg-gradient-to-r from-transparent via-[var(--brand-primary)] to-amber-300 shadow-[0_0_10px_rgba(245,166,35,0.5)]',
    actionBtnClass:
      'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] border-transparent shadow-sm',
    ringClass: 'border-[var(--brand-primary)]/40',
  },
};

function ToastEmblem({ variant }: { variant: ToastVariant }) {
  const meta = VARIANT_META[variant];
  const Icon = meta.icon;

  if (variant === 'success') {
    return (
      <div className="relative shrink-0 mt-0.5">
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-[12px] border-2 ${meta.ringClass} animate-status-ring`}
        />
        <div
          className={`relative w-9 h-9 rounded-[12px] flex items-center justify-center animate-toast-icon ${meta.iconWrapClass}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="w-[18px] h-[18px]"
            fill="none"
          >
            <path
              d="M5 12.75l4.25 4.25L19 7.25"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="animate-toast-check"
            />
          </svg>
        </div>
      </div>
    );
  }

  if (variant === 'loading') {
    return (
      <div
        className={`relative w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 mt-0.5 ${meta.iconWrapClass}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-[18px] h-[18px] animate-loader-arc">
          <circle
            cx="12"
            cy="12"
            r="9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeOpacity="0.22"
          />
          <path
            d="M12 3a9 9 0 0 1 9 9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <div className="relative shrink-0 mt-0.5">
      {variant === 'error' && (
        <span
          aria-hidden="true"
          className={`absolute inset-0 rounded-[12px] border-2 ${meta.ringClass} animate-status-ring`}
        />
      )}
      <div
        className={`relative w-9 h-9 rounded-[12px] flex items-center justify-center animate-toast-icon ${
          variant === 'error' ? 'animate-toast-error-nudge' : ''
        } ${meta.iconWrapClass}`}
      >
        <Icon className="w-[18px] h-[18px] stroke-[2.3]" />
      </div>
    </div>
  );
}

interface ToastCardProps {
  item: ToastItem;
  indexFromTop: number;
  expanded: boolean;
  totalActive: number;
  onDismiss: (id: string) => void;
}

function ToastCard({ item, indexFromTop, expanded, totalActive, onDismiss }: ToastCardProps) {
  const meta = VARIANT_META[item.variant];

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
    setDragX(dx < 0 ? dx * 0.16 : dx);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    startXRef.current = null;
    setDragging(false);
    if (dx > 84) {
      onDismiss(item.id);
    } else {
      setDragX(0);
    }
  };

  const depth = Math.min(indexFromTop, 3);
  const isCollapsedHidden = !expanded && indexFromTop >= 3;
  const stackedTransform =
    !expanded && depth > 0
      ? `translate3d(${dragX}px, ${depth * 12}px, 0) scale(${1 - depth * 0.048})`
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
          ? `translate3d(${Math.max(dragX, 0) + 42}px, -8px, 0) scale(0.94)`
          : stackedTransform,
        opacity: isCollapsedHidden
          ? 0
          : item.exiting
            ? 0
            : !expanded && depth > 0
              ? Math.max(0.62, 1 - depth * 0.18)
              : Math.max(0.35, 1 - Math.max(0, dragX) / 220),
        zIndex: 40 - indexFromTop,
        transition: dragging
          ? 'none'
          : 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className={`group pointer-events-auto relative overflow-hidden rounded-[18px] border backdrop-blur-2xl shadow-[0_22px_50px_-16px_rgba(2,16,26,0.32),0_4px_14px_-4px_rgba(2,16,26,0.12),inset_0_1px_0_rgba(255,255,255,0.75)] dark:shadow-[0_26px_62px_-12px_rgba(0,0,0,0.82),0_6px_18px_-4px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)] px-3.5 py-3.5 flex items-start gap-3 select-none touch-pan-y ${
        !expanded && indexFromTop > 0 ? 'absolute inset-x-0 top-0 pointer-events-none' : 'relative'
      } ${!item.exiting ? 'animate-toast-enter' : ''} ${meta.cardClass}`}
    >
      {/* Colored radial accent aura behind emblem */}
      <div aria-hidden="true" className={`pointer-events-none absolute inset-0 ${meta.auraClass}`} />

      {/* Top specular highlight beam */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-5 top-0 h-[1.5px] opacity-85 ${meta.topEdgeClass}`}
      />

      <ToastEmblem variant={item.variant} />

      <div className="relative z-10 min-w-0 flex-1 pr-0.5">
        <div className="flex items-center gap-2">
          <p className={`font-display text-[10.5px] font-bold uppercase tracking-[0.09em] truncate ${meta.labelClass}`}>
            {item.title || meta.label}
          </p>
          {item.count > 1 && (
            <span className="font-mono text-[10px] font-bold px-1.5 py-[1px] rounded-[6px] bg-slate-900/[0.06] dark:bg-white/[0.09] text-slate-700 dark:text-on-surface tabular-nums shrink-0">
              ×{item.count}
            </span>
          )}
          {!expanded && indexFromTop === 0 && totalActive > 1 && (
            <span className="ml-auto font-mono text-[10px] font-semibold px-1.5 py-[1px] rounded-[6px] bg-slate-900/[0.05] dark:bg-white/[0.08] text-slate-500 dark:text-outline shrink-0">
              +{totalActive - 1}
            </span>
          )}
        </div>

        <p className="text-[13px] leading-[1.35] font-semibold text-slate-900 dark:text-on-surface break-words mt-0.5">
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
                className={`h-7 px-3 rounded-[9px] border text-[11px] font-semibold transition-all cursor-pointer active:scale-[0.97] ${meta.actionBtnClass}`}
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
                className="h-7 px-3 rounded-[9px] border border-slate-200 dark:border-white/[0.1] bg-slate-100/80 dark:bg-white/[0.05] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] text-[11px] font-semibold text-slate-700 dark:text-on-surface transition-all cursor-pointer active:scale-[0.97]"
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
          className="relative z-10 w-7 h-7 rounded-[9px] text-slate-400 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] inline-flex items-center justify-center shrink-0 transition-all cursor-pointer active:scale-90"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Luminous live countdown rail */}
      {showProgress && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-slate-900/[0.05] dark:bg-white/[0.06]"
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
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-slate-900/[0.05] dark:bg-white/[0.06] overflow-hidden"
        >
          <div className={`h-full w-2/5 animate-preloader-rail ${meta.barClass}`} />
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

  useEffect(() => {
    if (items.length <= 1) setExpanded(false);
  }, [items.length]);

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

  const ordered = [...items].reverse();
  const visibleActiveCount = items.filter((t) => !t.exiting).length;
  const stackedHeightExtra = !expanded && visibleActiveCount > 1 ? Math.min(visibleActiveCount - 1, 2) * 12 : 0;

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
      className="fixed top-3 inset-x-3 sm:top-5 sm:right-5 sm:left-auto sm:w-[396px] z-[180] pointer-events-none flex flex-col gap-2"
    >
      {expanded && visibleActiveCount > 1 && (
        <div className="flex items-center justify-end pointer-events-none">
          <button
            type="button"
            onClick={() => clearToasts()}
            className="pointer-events-auto h-7 px-3 rounded-[9px] border border-slate-200/90 dark:border-white/[0.12] bg-white/95 dark:bg-surface-container/95 backdrop-blur-xl shadow-lg text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface transition-all cursor-pointer active:scale-95"
          >
            Clear all ({visibleActiveCount})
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
            totalActive={visibleActiveCount}
            onDismiss={(id) => dismissToast(id)}
          />
        ))}
      </div>
    </div>
  );
}
