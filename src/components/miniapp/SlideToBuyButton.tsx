import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, ChevronRight, ChevronsRight, Loader2 } from 'lucide-react';

interface SlideToBuyButtonProps {
  label: string;
  loadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onConfirm: () => Promise<void> | void;
}

const HANDLE_SIZE = 48;
const TRACK_PADDING = 4;
const UNLOCK_THRESHOLD = 0.8;

export function SlideToBuyButton({
  label,
  loadingLabel = 'Opening checkout...',
  loading = false,
  disabled = false,
  onConfirm,
}: SlideToBuyButtonProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const startOffsetRef = useRef(0);
  const maxOffsetRef = useRef(0);

  const [offsetPx, setOffsetPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const progress = maxOffsetRef.current > 0 ? Math.min(1, Math.max(0, offsetPx / maxOffsetRef.current)) : 0;

  useEffect(() => {
    const updateBounds = () => {
      const w = trackRef.current?.clientWidth || 0;
      maxOffsetRef.current = Math.max(0, w - HANDLE_SIZE - TRACK_PADDING * 2);
      setOffsetPx((prev) => (confirmed ? maxOffsetRef.current : Math.min(prev, maxOffsetRef.current)));
    };
    updateBounds();
    window.addEventListener('resize', updateBounds);
    return () => window.removeEventListener('resize', updateBounds);
  }, [confirmed]);

  // Reset slider cleanly after loading finishes so user can try again if modal closed
  useEffect(() => {
    if (!loading && confirmed) {
      const t = window.setTimeout(() => {
        setConfirmed(false);
        setOffsetPx(0);
      }, 350);
      return () => window.clearTimeout(t);
    }
  }, [loading, confirmed]);

  const triggerConfirm = () => {
    setConfirmed(true);
    setOffsetPx(maxOffsetRef.current);
    void onConfirm();
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || loading || confirmed) return;
    const w = trackRef.current?.clientWidth || 0;
    maxOffsetRef.current = Math.max(0, w - HANDLE_SIZE - TRACK_PADDING * 2);
    draggingRef.current = true;
    setDragging(true);
    startXRef.current = e.clientX;
    startOffsetRef.current = offsetPx;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!draggingRef.current) return;
    const delta = e.clientX - startXRef.current;
    const next = Math.max(0, Math.min(maxOffsetRef.current, startOffsetRef.current + delta));
    setOffsetPx(next);
  };

  const finishDrag = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    const max = maxOffsetRef.current;
    if (max > 0 && offsetPx >= max * UNLOCK_THRESHOLD) {
      triggerConfirm();
    } else {
      setOffsetPx(0);
    }
  };

  const fillWidth = HANDLE_SIZE + offsetPx + TRACK_PADDING * 2;
  const labelOpacity = confirmed || loading ? 1 : Math.max(0, 1 - progress * 1.35);

  return (
    <div
      ref={trackRef}
      className={`relative h-14 w-full rounded-full border select-none touch-none overflow-hidden ${
        disabled
          ? 'bg-slate-100 dark:bg-surface-container border-slate-200 dark:border-outline-variant opacity-60'
          : 'bg-slate-100 dark:bg-surface-high border-slate-300/80 dark:border-outline-variant'
      }`}
    >
      {/* Dynamic left-to-right drag fill */}
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 rounded-full bg-[var(--brand-primary)]/20 dark:bg-[var(--brand-primary)]/25 ${
          dragging ? '' : 'transition-[width] duration-200 ease-out'
        }`}
        style={{ width: `${fillWidth}px` }}
      />

      {/* Centered instruction label */}
      <div
        className="absolute inset-0 flex items-center justify-center px-14 pointer-events-none transition-opacity duration-150"
        style={{ opacity: labelOpacity }}
      >
        <span className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-slate-800 dark:text-on-surface truncate">
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-text)] shrink-0" />
              <span className="truncate">{loadingLabel}</span>
            </>
          ) : confirmed ? (
            <>
              <Check className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
              <span className="truncate">Confirmed</span>
            </>
          ) : (
            <>
              <span className="truncate">{label}</span>
              <ChevronsRight className="w-4 h-4 text-[var(--brand-text)] shrink-0 opacity-80" />
            </>
          )}
        </span>
      </div>

      {/* Draggable circular handle */}
      <button
        type="button"
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        disabled={disabled || loading}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (disabled || loading || confirmed) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerConfirm();
          }
        }}
        className={`absolute top-1 left-1 w-12 h-12 rounded-full bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] inline-flex items-center justify-center cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:ring-offset-2 focus:ring-offset-white dark:focus:ring-offset-surface-high ${
          dragging ? '' : 'transition-transform duration-200 ease-out'
        }`}
        style={{ transform: `translateX(${offsetPx}px)` }}
      >
        {loading ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : confirmed ? (
          <Check className="w-5 h-5" />
        ) : (
          <ChevronRight className="w-5 h-5" />
        )}
      </button>
    </div>
  );
}
