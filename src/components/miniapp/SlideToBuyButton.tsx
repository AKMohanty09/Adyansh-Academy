import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, ChevronRight, ChevronsRight, Loader2 } from 'lucide-react';

interface SlideToBuyButtonProps {
  label: string;
  loadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'brand' | 'checkout';
  autoSlideSeq?: number;
  onConfirm: () => Promise<void> | void;
}

const HANDLE_SIZE = 48;
const TRACK_PADDING = 4;
const UNLOCK_THRESHOLD = 0.78;
const AUTO_SLIDE_MS = 520;

export function SlideToBuyButton({
  label,
  loadingLabel = 'Opening payment...',
  loading = false,
  disabled = false,
  variant = 'brand',
  autoSlideSeq = 0,
  onConfirm,
}: SlideToBuyButtonProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const startOffsetRef = useRef(0);
  const maxOffsetRef = useRef(0);
  const autoSlideRafRef = useRef<number | null>(null);
  const lastAutoSlideSeqRef = useRef(0);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const [offsetPx, setOffsetPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [autoSliding, setAutoSliding] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const progress =
    maxOffsetRef.current > 0 ? Math.min(1, Math.max(0, offsetPx / maxOffsetRef.current)) : 0;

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

  // Clean up any in-flight auto-slide frame on unmount
  useEffect(() => {
    return () => {
      if (autoSlideRafRef.current !== null) {
        window.cancelAnimationFrame(autoSlideRafRef.current);
      }
    };
  }, []);

  // Spring back cleanly after loading completes or validation rejects
  useEffect(() => {
    if (!loading && confirmed) {
      const t = window.setTimeout(() => {
        setConfirmed(false);
        setAutoSliding(false);
        setOffsetPx(0);
      }, 380);
      return () => window.clearTimeout(t);
    }
  }, [loading, confirmed]);

  const triggerConfirm = () => {
    setAutoSliding(false);
    setConfirmed(true);
    setOffsetPx(maxOffsetRef.current);
    void onConfirmRef.current();
  };

  // Smooth programmatic slide when triggered by "Complete My Purchase"
  useEffect(() => {
    if (!autoSlideSeq || autoSlideSeq === lastAutoSlideSeqRef.current) return;
    lastAutoSlideSeqRef.current = autoSlideSeq;
    if (disabled || loading || confirmed) return;

    const w = trackRef.current?.clientWidth || 0;
    const max = Math.max(0, w - HANDLE_SIZE - TRACK_PADDING * 2);
    maxOffsetRef.current = max;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || max <= 0) {
      triggerConfirm();
      return;
    }

    if (autoSlideRafRef.current !== null) {
      window.cancelAnimationFrame(autoSlideRafRef.current);
    }
    setAutoSliding(true);
    setOffsetPx(0);
    const startTs = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTs) / AUTO_SLIDE_MS);
      // Ease-out cubic for tactile momentum
      const eased = 1 - Math.pow(1 - t, 3);
      setOffsetPx(max * eased);
      if (t < 1) {
        autoSlideRafRef.current = window.requestAnimationFrame(step);
      } else {
        autoSlideRafRef.current = null;
        triggerConfirm();
      }
    };

    autoSlideRafRef.current = window.requestAnimationFrame(step);
  }, [autoSlideSeq, disabled, loading, confirmed]);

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

  const isCheckout = variant === 'checkout';

  const trackClass = disabled
    ? 'bg-slate-100 dark:bg-surface-container border-slate-200 dark:border-outline-variant opacity-60'
    : isCheckout
      ? 'bg-slate-900 dark:bg-surface-container border-slate-800 dark:border-surface-variant shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
      : 'bg-slate-100 dark:bg-surface-high border-slate-300/80 dark:border-outline-variant';

  const fillClass = isCheckout
    ? 'bg-emerald-500/25 dark:bg-success/20'
    : 'bg-[var(--brand-primary)]/20 dark:bg-[var(--brand-primary)]/25';

  const labelTextClass = isCheckout
    ? 'text-white dark:text-on-surface'
    : 'text-slate-800 dark:text-on-surface';

  const accentIconClass = isCheckout
    ? 'text-emerald-300 dark:text-success'
    : 'text-[var(--brand-text)]';

  const handleClass = isCheckout
    ? 'bg-white hover:bg-slate-50 text-slate-900 dark:bg-[var(--app-cta-bg)] dark:hover:bg-[var(--app-cta-hover)] dark:text-[var(--app-cta-text)] shadow-[0_4px_14px_rgba(0,0,0,0.28)]'
    : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)]';

  const disableTransition = dragging || autoSliding;

  return (
    <div
      ref={trackRef}
      className={`relative h-14 w-full rounded-full border select-none touch-none overflow-hidden ${trackClass}`}
    >
      {/* Dynamic left-to-right drag fill */}
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 rounded-full ${fillClass} ${
          disableTransition ? '' : 'transition-[width] duration-200 ease-out'
        }`}
        style={{ width: `${fillWidth}px` }}
      />

      {/* Centered instruction label */}
      <div
        className="absolute inset-0 flex items-center justify-center px-14 pointer-events-none transition-opacity duration-150"
        style={{ opacity: labelOpacity }}
      >
        <span
          className={`inline-flex items-center gap-1.5 font-display text-[15px] font-bold tracking-tight truncate ${labelTextClass}`}
        >
          {loading ? (
            <>
              <Loader2 className={`w-4 h-4 animate-spin shrink-0 ${accentIconClass}`} />
              <span className="truncate">{loadingLabel}</span>
            </>
          ) : confirmed ? (
            <>
              <Check className={`w-4 h-4 shrink-0 ${accentIconClass}`} />
              <span className="truncate">Opening Razorpay...</span>
            </>
          ) : (
            <>
              <span className="truncate">{label}</span>
              <ChevronsRight className={`w-4 h-4 shrink-0 opacity-85 ${accentIconClass}`} />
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
        disabled={disabled || loading || autoSliding}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (disabled || loading || confirmed || autoSliding) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerConfirm();
          }
        }}
        className={`absolute top-1 left-1 w-12 h-12 rounded-full inline-flex items-center justify-center cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] focus:ring-offset-2 focus:ring-offset-slate-900 dark:focus:ring-offset-surface-container ${handleClass} ${
          disableTransition ? '' : 'transition-transform duration-200 ease-out'
        }`}
        style={{ transform: `translateX(${offsetPx}px)` }}
      >
        {loading ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : confirmed ? (
          <Check className="w-5 h-5" />
        ) : (
          <ChevronRight className="w-5 h-5 stroke-[2.5]" />
        )}
      </button>
    </div>
  );
}
