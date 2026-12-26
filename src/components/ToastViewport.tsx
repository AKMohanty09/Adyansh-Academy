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
    accentBarClass: string;
    iconClass: string;
    progressClass: string;
    actionBtnClass: string;
  }
> = {
  success: {
    icon: CheckCircle2,
    role: 'status',
    label: 'Success',
    accentBarClass: 'bg-emerald-600 dark:bg-emerald-500',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    progressClass: 'bg-emerald-600/80 dark:bg-emerald-500/80',
    actionBtnClass:
      'bg-emerald-700 hover:bg-emerald-800 text-white border-transparent',
  },
  error: {
    icon: AlertCircle,
    role: 'alert',
    label: 'Error',
    accentBarClass: 'bg-rose-600 dark:bg-rose-500',
    iconClass: 'text-rose-600 dark:text-rose-400',
    progressClass: 'bg-rose-600/80 dark:bg-rose-500/80',
    actionBtnClass:
      'bg-rose-700 hover:bg-rose-800 text-white border-transparent',
  },
  warning: {
    icon: AlertTriangle,
    role: 'alert',
    label: 'Notice',
    accentBarClass: 'bg-amber-600 dark:bg-amber-500',
    iconClass: 'text-amber-600 dark:text-amber-400',
    progressClass: 'bg-amber-600/80 dark:bg-amber-500/80',
    actionBtnClass:
      'bg-amber-600 hover:bg-amber-700 text-white border-transparent',
  },
  info: {
    icon: Info,
    role: 'status',
    label: 'Information',
    accentBarClass: 'bg-[#18324D] dark:bg-slate-400',
    iconClass: 'text-[#18324D] dark:text-slate-300',
    progressClass: 'bg-[#18324D]/75 dark:bg-slate-400/75',
    actionBtnClass:
      'bg-[#18324D] hover:bg-[#102438] text-white border-transparent',
  },
  loading: {
    icon: Info,
    role: 'status',
    label: 'In progress',
    accentBarClass: 'bg-slate-500 dark:bg-slate-400',
    iconClass: 'text-slate-600 dark:text-slate-300',
    progressClass: 'bg-[#18324D] dark:bg-slate-300',
    actionBtnClass:
      'bg-slate-900 hover:bg-slate-800 text-white border-transparent',
  },
};

interface ToastCardProps {
  item: ToastItem;
  indexFromTop: number;
  expanded: boolean;
  totalActive: number;
  onDismiss: (id: string) => void;
}

function ToastCard({ item, indexFromTop, expanded, totalActive, onDismiss }: ToastCardProps) {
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
    setDragX(dx < 0 ? dx * 0.14 : dx);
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
      ? `translate3d(${dragX}px, ${depth * 9}px, 0) scale(${1 - depth * 0.035})`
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
          ? `translate3d(${Math.max(dragX, 0) + 24}px, 0, 0)`
          : stackedTransform,
        opacity: isCollapsedHidden
          ? 0
          : item.exiting
            ? 0
            : !expanded && depth > 0
              ? Math.max(0.68, 1 - depth * 0.16)
              : Math.max(0.4, 1 - Math.max(0, dragX) / 220),
        zIndex: 40 - indexFromTop,
        transition: dragging
          ? 'none'
          : 'transform 220ms cubic-bezier(0.2, 0, 0, 1), opacity 180ms cubic-bezier(0.2, 0, 0, 1)',
      }}
      className={`pointer-events-auto relative overflow-hidden rounded-[10px] border border-slate-200 dark:border-[#2A303A] bg-white dark:bg-[#14171C] shadow-[0_10px_28px_-10px_rgba(15,23,42,0.14),0_2px_6px_-1px_rgba(15,23,42,0.06)] dark:shadow-[0_14px_34px_-10px_rgba(0,0,0,0.68)] pl-4 pr-3 py-3 flex items-start gap-2.5 select-none touch-pan-y ${
        !expanded && indexFromTop > 0 ? 'absolute inset-x-0 top-0 pointer-events-none' : 'relative'
      } ${!item.exiting ? 'animate-toast-enter' : ''}`}
    >
      {/* Clean 3px matte left institutional accent rule */}
      <span
        aria-hidden="true"
        className={`absolute left-0 inset-y-0 w-[3px] ${meta.accentBarClass}`}
      />

      {/* Understated flat status icon — no glowing boxes or rings */}
      <div className={`shrink-0 mt-[2px] ${meta.iconClass}`}>
        {item.variant === 'loading' ? (
          <span
            aria-hidden="true"
            className="block w-4 h-4 rounded-full border-[1.75px] border-slate-200 border-t-[#18324D] dark:border-white/15 dark:border-t-slate-100 animate-spin"
          />
        ) : (
          <Icon className="w-[17px] h-[17px] stroke-[2]" />
        )}
      </div>

      <div className="min-w-0 flex-1 pr-0.5">
        <div className="flex items-center gap-2">
          <p className="text-[12.5px] leading-[1.35] font-semibold text-slate-900 dark:text-slate-100 break-words">
            {item.message}
          </p>
          {item.count > 1 && (
            <span className="font-mono text-[10px] font-medium px-1.5 py-0.5 rounded-[4px] bg-slate-100 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
              ×{item.count}
            </span>
          )}
          {!expanded && indexFromTop === 0 && totalActive > 1 && (
            <span className="ml-auto font-mono text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
              +{totalActive - 1}
            </span>
          )}
        </div>

        {item.description && (
          <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400 break-words mt-0.5">
            {item.description}
          </p>
        )}

        {(item.action || item.cancel) && (
          <div className="flex flex-wrap items-center gap-2 mt-2">
            {item.action && (
              <button
                type="button"
                onClick={() => {
                  item.action?.onClick();
                  onDismiss(item.id);
                }}
                className={`h-7 px-2.5 rounded-[6px] border text-[11px] font-semibold transition-colors cursor-pointer ${meta.actionBtnClass}`}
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
                className="h-7 px-2.5 rounded-[6px] border border-slate-200 dark:border-[#2E3440] bg-transparent hover:bg-slate-50 dark:hover:bg-white/[0.05] text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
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
          className="w-6 h-6 rounded-[6px] text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Subtle 2px solid matte countdown line */}
      {showProgress && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-slate-100 dark:bg-white/[0.05]"
        >
          <div
            key={`${item.id}-${item.count}-${item.createdAt}-${item.paused ? 'p' : 'r'}`}
            className={`h-full w-full origin-left ${meta.progressClass}`}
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
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-slate-100 dark:bg-white/[0.05] overflow-hidden"
        >
          <div className={`h-full w-2/5 animate-preloader-rail ${meta.progressClass}`} />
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
  const stackedHeightExtra = !expanded && visibleActiveCount > 1 ? Math.min(visibleActiveCount - 1, 2) * 9 : 0;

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
      className="fixed top-3 inset-x-3 sm:top-5 sm:right-5 sm:left-auto sm:w-[376px] z-[180] pointer-events-none flex flex-col gap-2"
    >
      {expanded && visibleActiveCount > 1 && (
        <div className="flex items-center justify-end pointer-events-none">
          <button
            type="button"
            onClick={() => clearToasts()}
            className="pointer-events-auto h-6 px-2.5 rounded-[6px] border border-slate-200 dark:border-[#2A303A] bg-white dark:bg-[#14171C] shadow-sm text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            Clear all ({visibleActiveCount})
          </button>
        </div>
      )}

      <div
        className={expanded ? 'flex flex-col gap-2' : 'relative'}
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
