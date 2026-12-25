import { useEffect } from 'react';
import {
  Clock,
  HeadphonesIcon,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';

interface PaymentCancelledBannerProps {
  courseName: string;
  finalAmountLabel: string;
  couponCode?: string;
  totalSavingsLabel?: string;
  retrying: boolean;
  verifyingLastOrder: boolean;
  hasLastOrderId: boolean;
  verificationNote?: string;
  onCompletePurchase: () => void;
  onContactSupport: () => void;
  onVerifyStatus?: () => void;
  onDismiss: () => void;
}

export function PaymentCancelledBanner({
  courseName,
  finalAmountLabel,
  couponCode,
  totalSavingsLabel,
  retrying,
  verifyingLastOrder,
  hasLastOrderId,
  verificationNote,
  onCompletePurchase,
  onContactSupport,
  onVerifyStatus,
  onDismiss,
}: PaymentCancelledBannerProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDismiss]);

  return (
    <div
      onClick={onDismiss}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancelled-payment-heading"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md overflow-hidden rounded-t-[26px] sm:rounded-[22px] border border-amber-300/80 dark:border-[var(--brand-border)] bg-gradient-to-br from-amber-50/95 via-white to-white dark:from-[#16120B] dark:via-surface-container dark:to-surface-container p-5 pb-[max(1.35rem,env(safe-area-inset-bottom))] sm:p-6 space-y-5 animate-surface-enter shadow-[0_24px_60px_-16px_rgba(15,23,42,0.35)] dark:shadow-[0_28px_70px_-18px_rgba(0,0,0,0.92)]"
      >
        {/* Subtle top amber hairline accent */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--brand-primary)]/80 to-transparent"
        />

        {/* Mobile sheet grab handle */}
        <div aria-hidden="true" className="sm:hidden flex justify-center -mt-2">
          <span className="w-10 h-1 rounded-full bg-slate-300/80 dark:bg-surface-variant" />
        </div>

        {/* Header Row */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-11 h-11 rounded-[13px] bg-amber-100/90 dark:bg-[var(--brand-soft)] border border-amber-300/70 dark:border-[var(--brand-border)] text-amber-800 dark:text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <h2
                id="cancelled-payment-heading"
                className="font-display text-[17px] sm:text-[18px] font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface leading-snug"
              >
                You&apos;re just one step away from starting
              </h2>
              <p className="text-[12.5px] sm:text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed">
                No worries — we kept your course, pricing
                {couponCode ? (
                  <>
                    {' '}
                    and coupon{' '}
                    <strong className="font-mono text-emerald-700 dark:text-success">
                      {couponCode}
                    </strong>
                  </>
                ) : null}{' '}
                ready right here. Nothing is charged or activated until payment is confirmed.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close payment reminder"
            className="w-8 h-8 rounded-[9px] text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-outline dark:hover:text-on-surface dark:hover:bg-surface-high inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Preserved Order Snapshot */}
        <div className="rounded-[14px] border border-slate-200/90 dark:border-outline-variant bg-white/85 dark:bg-surface-lowest/80 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-[13px] font-semibold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
              {courseName}
            </p>
            <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[11.5px]">
              {couponCode && (
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 dark:text-success whitespace-nowrap">
                  <Tag className="w-3 h-3" />
                  {couponCode} saved
                </span>
              )}
              {totalSavingsLabel && (
                <span className="text-slate-500 dark:text-outline whitespace-nowrap">
                  Saving {totalSavingsLabel}
                </span>
              )}
              {!couponCode && !totalSavingsLabel && (
                <span className="text-slate-500 dark:text-outline">
                  Selection preserved · Ready to retry
                </span>
              )}
            </div>
          </div>
          <span className="font-display text-[19px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
            {finalAmountLabel}
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            disabled={retrying}
            onClick={onCompletePurchase}
            className="w-full sm:flex-1 h-12 min-h-[48px] shrink-0 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-[14px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            {retrying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Opening Razorpay...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                <span>Complete My Purchase</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onContactSupport}
            className="w-full sm:w-auto h-12 min-h-[48px] shrink-0 px-4 rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[13px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <HeadphonesIcon className="w-4 h-4" />
            <span>Contact Support</span>
          </button>
        </div>

        {/* Safe server-side verification check for late UPI/bank completion */}
        {hasLastOrderId && onVerifyStatus && (
          <div className="pt-3 border-t border-slate-200/70 dark:border-outline-variant/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11.5px]">
            <span className="text-slate-500 dark:text-outline">
              {verificationNote || 'Completed payment in your UPI or bank app?'}
            </span>
            <button
              type="button"
              disabled={verifyingLastOrder}
              onClick={onVerifyStatus}
              className="self-start sm:self-auto font-semibold text-[var(--brand-text)] hover:underline inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {verifyingLastOrder ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{verifyingLastOrder ? 'Checking...' : 'Verify payment status'}</span>
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
