import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  HeadphonesIcon,
  History,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { downloadProtectedPdf, studentApi } from '../../lib/api';
import { normalizePaymentStatus } from '../../utils/upiReconciliation';
import { resolveSupportOptions } from '../../utils/checkoutSupport';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import type { PaymentOrder, PublicBrandInfo } from '../../shared/types';

interface PaymentStatusOrder extends PaymentOrder {
  courseName: string;
  courseThumbnailUrl?: string;
  courseValidityDays?: number;
}

interface PaymentStatusViewProps {
  orderId: string;
  brand?: PublicBrandInfo;
  onGoToMyCourses: () => void;
  onStartLearning?: (courseId: string) => void;
  onRetryPayment: (courseId: string) => void;
  onBackToAccount: () => void;
  onVerifiedRefresh: () => Promise<void> | void;
}

function formatInr(amount: number): string {
  const num = Number(amount || 0);
  return Number.isInteger(num)
    ? num.toLocaleString('en-IN')
    : num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatValidityLabel(days?: number): string {
  if (!days || days <= 0) return 'Full course access';
  if (days >= 365 && days % 365 === 0) {
    const yrs = days / 365;
    return `${yrs} ${yrs === 1 ? 'Year' : 'Years'} validity`;
  }
  return `${days} days validity`;
}

export function PaymentStatusView({
  orderId,
  brand,
  onGoToMyCourses,
  onStartLearning,
  onRetryPayment,
  onBackToAccount,
  onVerifiedRefresh,
}: PaymentStatusViewProps) {
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [copiedTx, setCopiedTx] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<PaymentStatusOrder | null>(null);
  const [enrolled, setEnrolled] = useState(false);
  const [serverVerified, setServerVerified] = useState(false);

  const checkStatus = async (isManual = false) => {
    if (isManual) setChecking(true);
    setError('');
    try {
      const res = await studentApi.get<{
        order: PaymentStatusOrder;
        enrolled: boolean;
        verified?: boolean;
      }>(`/api/student/payments/${encodeURIComponent(orderId)}/status`);
      setOrder(res.order);
      const isEnrolled = Boolean(res.enrolled);
      const isAuthVerified = Boolean(
        res.verified &&
          isEnrolled &&
          normalizePaymentStatus(res.order.status) === 'VERIFIED' &&
          (res.order.paymentGateway !== 'razorpay' ||
            (typeof res.order.razorpayPaymentId === 'string' &&
              /^pay_[A-Za-z0-9]+$/.test(res.order.razorpayPaymentId))),
      );
      setEnrolled(isEnrolled);
      setServerVerified(isAuthVerified);
      if (isAuthVerified) {
        await onVerifiedRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check payment status.');
    } finally {
      setLoading(false);
      setChecking(false);
    }
  };

  useEffect(() => {
    setThumbLoaded(false);
    setThumbFailed(false);
    setCopiedTx(false);
    setSupportModalOpen(false);
    void checkStatus(false);
  }, [orderId]);

  useEffect(() => {
    if (!supportModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSupportModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [supportModalOpen]);

  const handleCopyTransactionId = async (txId: string) => {
    try {
      await navigator.clipboard.writeText(txId);
    } catch {
      // Clipboard may be restricted in some webviews
    }
    setCopiedTx(true);
    toast.success('Transaction ID copied.');
    window.setTimeout(() => setCopiedTx(false), 1800);
  };

  const handleDownloadReceipt = async (orderCode: string) => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadProtectedPdf(
        `/api/student/payments/${encodeURIComponent(orderId)}/receipt`,
        `${orderCode}_Receipt.pdf`,
        'student',
      );
      toast.success('Receipt downloaded.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to download receipt PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-xl mx-auto">
        <AppPreloader
          fullScreen={false}
          variant="payment_status"
          message="Checking payment confirmation..."
        />
      </div>
    );
  }

  const supportInfo = resolveSupportOptions(brand);
  const supportModal = supportModalOpen ? (
    <div
      onClick={() => setSupportModalOpen(false)}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Contact support"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-2xl overflow-hidden animate-surface-enter"
      >
        <div className="px-5 pt-5 pb-3.5 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
              <HeadphonesIcon className="w-4 h-4" />
            </span>
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Need help with payment?
              </h3>
              <p className="text-[12px] text-slate-500 dark:text-outline">
                {supportInfo.availability || `${brand?.platformName || 'ADYANSH ACADEMY'} Support`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSupportModalOpen(false)}
            aria-label="Close support dialog"
            className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-2.5">
          {supportInfo.channels.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-on-surface-variant text-center py-4">
              Support contact details are being updated. Please check back in a moment or review your purchase history.
            </p>
          ) : (
            supportInfo.channels.map((ch) => (
              <a
                key={ch.kind}
                href={ch.href}
                target={ch.kind === 'telegram' ? '_blank' : undefined}
                rel={ch.kind === 'telegram' ? 'noreferrer' : undefined}
                className="w-full px-4 py-3 rounded-[13px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 hover:border-[var(--brand-primary)]/60 flex items-center justify-between gap-3 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-[10px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant text-slate-800 dark:text-on-surface inline-flex items-center justify-center shrink-0">
                    {ch.kind === 'telegram' ? (
                      <MessageCircle className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    ) : ch.kind === 'email' ? (
                      <Mail className="w-4 h-4 text-amber-700 dark:text-[var(--brand-text)]" />
                    ) : (
                      <Phone className="w-4 h-4 text-emerald-700 dark:text-success" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      {ch.label}
                    </p>
                    <p className="text-xs font-medium text-slate-500 dark:text-outline truncate">
                      {ch.value}
                    </p>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-slate-400 dark:text-outline shrink-0" />
              </a>
            ))
          )}
          {order && (
            <p className="pt-2 text-[11px] text-slate-500 dark:text-outline text-center">
              Reference Order{' '}
              <strong className="font-semibold text-slate-700 dark:text-on-surface-variant">
                {order.orderCode}
              </strong>{' '}
              for faster help.
            </p>
          )}
        </div>
      </div>
    </div>
  ) : null;

  if (error || !order) {
    return (
      <>
        <div className="w-full max-w-lg mx-auto py-8 sm:py-12 px-4 animate-surface-enter">
          <div className="p-6 sm:p-8 rounded-[22px] border border-red-200 dark:border-red-900/70 bg-white dark:bg-surface-container text-center space-y-5 shadow-xl shadow-slate-900/5 dark:shadow-black/50">
            <div className="w-16 h-16 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 mx-auto flex items-center justify-center">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">
                Unable to Verify Order
              </h1>
              <p className="text-sm text-slate-600 dark:text-on-surface-variant">
                {error || 'Order not found.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => void checkStatus(true)}
                className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Try Again
              </button>
              <button
                type="button"
                onClick={onBackToAccount}
                className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-300 dark:border-surface-variant text-slate-800 dark:text-on-surface text-sm font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
              >
                Purchase History
              </button>
            </div>
          </div>
        </div>
        {supportModal}
      </>
    );
  }

  const normStatus = normalizePaymentStatus(order.status);
  const isRazorpayOrder = order.paymentGateway === 'razorpay';
  const hasValidRzpPaymentId =
    typeof order.razorpayPaymentId === 'string' &&
    /^pay_[A-Za-z0-9]+$/.test(order.razorpayPaymentId);
  const isVerified =
    serverVerified &&
    normStatus === 'VERIFIED' &&
    enrolled &&
    (!isRazorpayOrder || hasValidRzpPaymentId);
  const isFreeOrCoupon = order.paymentGateway === 'free' || order.paymentGateway === 'coupon_100';
  const isFailed = normStatus === 'FAILED';
  const amountPaid = order.finalAmount ?? order.expectedAmount;
  const transactionId = order.razorpayPaymentId || order.utrReference || order.orderCode;
  const paymentDateLabel = new Date(
    order.verificationTimestamp || order.verifiedAt || order.updatedAt || order.createdAt,
  ).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

  // SUCCESS SCREEN — strictly rendered ONLY when server confirms VERIFIED + active enrollment + captured Razorpay payment ID
  if (isVerified) {
    return (
      <>
        <div className="w-full max-w-xl mx-auto py-2 sm:py-6 animate-surface-enter">
          <div className="relative overflow-hidden rounded-[26px] border border-emerald-200/90 dark:border-success/30 bg-white dark:bg-surface-container shadow-[0_24px_60px_-20px_rgba(16,185,129,0.18)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.9)]">
            {/* Subtle top celebratory wash */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-emerald-50/90 via-emerald-50/20 to-transparent dark:from-[#0A2517] dark:via-[#0A2517]/20 dark:to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-500/70 to-transparent"
            />

            <div className="relative p-5 sm:p-8 space-y-6">
              {/* Animated SVG Checkmark Hero */}
              <div className="text-center space-y-3.5 pt-1">
                <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-emerald-500/15 dark:bg-success/15 animate-status-ring"
                  />
                  <svg
                    viewBox="0 0 80 80"
                    aria-hidden="true"
                    className="w-20 h-20 drop-shadow-[0_8px_20px_rgba(16,185,129,0.22)]"
                  >
                    <circle
                      cx="40"
                      cy="40"
                      r="36"
                      className="fill-emerald-50 dark:fill-success-container/70"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r="35"
                      fill="none"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      className="stroke-emerald-500 dark:stroke-success animate-circle-draw"
                    />
                    <path
                      d="M25 41.5L35 51.5L56 30"
                      fill="none"
                      strokeWidth="4.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="stroke-emerald-600 dark:stroke-success animate-check-draw"
                    />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700 dark:text-success">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {isFreeOrCoupon ? 'Enrollment Activated' : 'Verified by Razorpay'}
                  </span>
                  <h1 className="font-display text-[24px] sm:text-[28px] font-extrabold tracking-[-0.025em] text-slate-900 dark:text-on-surface leading-tight">
                    {isFreeOrCoupon ? 'Enrollment Confirmed!' : 'Payment Successful!'}
                  </h1>
                  <p className="text-[13.5px] text-slate-600 dark:text-on-surface-variant max-w-sm mx-auto leading-relaxed">
                    Welcome aboard! Your batch is now unlocked and ready for learning.
                  </p>
                </div>
              </div>

              {/* Course Preview Card with Shimmer Thumbnail */}
              <div className="p-3.5 sm:p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest/90 flex items-center gap-3.5">
                <div className="relative w-[92px] sm:w-[112px] aspect-[16/10] rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
                  {order.courseThumbnailUrl && !thumbFailed ? (
                    <>
                      {!thumbLoaded && (
                        <div aria-hidden="true" className="shimmer absolute inset-0 w-full h-full" />
                      )}
                      <img
                        src={order.courseThumbnailUrl}
                        alt={order.courseName}
                        referrerPolicy="no-referrer"
                        onLoad={() => setThumbLoaded(true)}
                        onError={() => setThumbFailed(true)}
                        className={`w-full h-full object-cover transition-opacity duration-300 ${
                          thumbLoaded ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                    </>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-outline">
                      <BookOpen className="w-5 h-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-display text-[14.5px] sm:text-[15.5px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                    {order.courseName}
                  </p>
                  <p className="text-[11.5px] text-slate-500 dark:text-outline">
                    {formatValidityLabel(order.courseValidityDays)}
                  </p>
                  <p className="text-[11.5px] font-semibold text-emerald-700 dark:text-success">
                    Active Now · Full access unlocked
                  </p>
                </div>
              </div>

              {/* Crisp Transaction Summary Card */}
              <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant overflow-hidden divide-y divide-slate-100 dark:divide-outline-variant text-[12.5px]">
                <div className="px-4 py-3.5 bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-on-surface-variant font-medium">
                    Amount Paid
                  </span>
                  <span className="font-display font-extrabold text-[19px] text-slate-900 dark:text-on-surface tabular-nums">
                    {amountPaid <= 0 ? 'FREE' : `₹${formatInr(amountPaid)}`}
                  </span>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-2.5">
                  <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                    Transaction ID
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[12px] font-semibold text-slate-900 dark:text-on-surface truncate tabular-nums">
                      {transactionId}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyTransactionId(transactionId)}
                      aria-label="Copy transaction ID"
                      className="w-7 h-7 rounded-[7px] border border-slate-200 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-100 dark:hover:bg-surface-highest text-slate-600 dark:text-on-surface-variant inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {copiedTx ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-success" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                    Order Reference
                  </span>
                  <span className="text-[12px] font-medium text-slate-800 dark:text-on-surface-variant whitespace-nowrap tabular-nums">
                    {order.orderCode}
                  </span>
                </div>

                {order.couponCode && (
                  <div className="px-4 py-3 flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                      Coupon Savings
                    </span>
                    <span className="text-[12px] font-semibold text-emerald-700 dark:text-success whitespace-nowrap tabular-nums">
                      {order.couponCode} (-₹{formatInr(order.discountAmount || 0)})
                    </span>
                  </div>
                )}

                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                    Payment Date
                  </span>
                  <span className="text-[12px] text-slate-800 dark:text-on-surface-variant whitespace-nowrap text-right tabular-nums">
                    {paymentDateLabel}
                  </span>
                </div>
              </div>

              {/* Telegram receipt note */}
              <div className="px-3.5 py-2.5 rounded-[12px] bg-sky-50/80 dark:bg-sky-950/25 border border-sky-200/80 dark:border-sky-800/40 flex items-center gap-2.5 text-[12px] text-sky-900 dark:text-sky-200">
                <MessageCircle className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Your official PDF receipt has also been sent to your Telegram chat.</span>
              </div>

              {/* Primary + Secondary Actions */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onStartLearning ? onStartLearning(order.courseId) : onGoToMyCourses()
                  }
                  className="w-full h-12 min-h-[48px] rounded-[13px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-[14.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_8px_22px_-8px_rgba(245,166,35,0.65)] cursor-pointer"
                >
                  <span>Start Learning Now</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadReceipt(order.orderCode)}
                    className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-55 cursor-pointer"
                  >
                    {downloadingPdf ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>{downloadingPdf ? 'Downloading...' : 'Download Receipt (PDF)'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onBackToAccount}
                    className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <History className="w-4 h-4" />
                    <span>Purchase History</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        {supportModal}
      </>
    );
  }

  // FAILED SCREEN — honest, reassuring, never false success
  if (isFailed) {
    return (
      <>
        <div className="w-full max-w-xl mx-auto py-2 sm:py-6 animate-surface-enter">
          <div className="relative overflow-hidden rounded-[26px] border border-red-200 dark:border-red-900/70 bg-white dark:bg-surface-container shadow-[0_24px_60px_-22px_rgba(220,38,38,0.16)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.9)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-red-50/80 via-transparent to-transparent dark:from-red-950/35 dark:via-transparent dark:to-transparent"
            />
            <div className="relative p-6 sm:p-8 space-y-6 text-center">
              <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
                <div className="w-20 h-20 rounded-full bg-red-50 dark:bg-red-950/55 border-2 border-red-300/80 dark:border-red-700/60 text-red-600 dark:text-red-400 flex items-center justify-center">
                  <AlertTriangle className="w-9 h-9" />
                </div>
              </div>

              <div className="space-y-2">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-red-600 dark:text-red-400">
                  Course Not Activated
                </span>
                <h1 className="font-display text-[23px] sm:text-[26px] font-bold tracking-[-0.02em] text-slate-900 dark:text-on-surface">
                  Payment Could Not Be Completed
                </h1>
                <p className="text-[13.5px] text-slate-600 dark:text-on-surface-variant max-w-md mx-auto leading-relaxed">
                  {order.failureReason ||
                    'Your payment was not verified for this order. Your course remains safely locked — if any amount was debited during checkout, your bank or payment gateway reverses it automatically within 3–5 business days.'}
                </p>
              </div>

              <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest px-4 py-3 flex items-center justify-between gap-3 text-left">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                    {order.courseName}
                  </p>
                  <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                    Order {order.orderCode}
                  </p>
                </div>
                <span className="font-display text-[17px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
                  ₹{formatInr(amountPaid)}
                </span>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onRetryPayment(order.courseId)}
                  className="w-full h-12 min-h-[48px] rounded-[13px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-[14px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry Payment</span>
                </button>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSupportModalOpen(true)}
                    className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <HeadphonesIcon className="w-4 h-4" />
                    <span>Contact Support</span>
                  </button>
                  <button
                    type="button"
                    onClick={onBackToAccount}
                    className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <History className="w-4 h-4" />
                    <span>Purchase History</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        {supportModal}
      </>
    );
  }

  // PENDING / UNDER VERIFICATION / REVIEW REQUIRED SCREEN
  const isReviewRequired = normStatus === 'REVIEW_REQUIRED';
  return (
    <>
      <div className="w-full max-w-xl mx-auto py-2 sm:py-6 animate-surface-enter">
        <div className="relative overflow-hidden rounded-[26px] border border-amber-200/90 dark:border-[var(--brand-border)] bg-white dark:bg-surface-container shadow-[0_24px_60px_-22px_rgba(245,166,35,0.2)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.9)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-amber-50/85 via-transparent to-transparent dark:from-[#1B1409] dark:via-transparent dark:to-transparent"
          />
          <div className="relative p-6 sm:p-8 space-y-6 text-center">
            <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full border border-amber-400/40 dark:border-[var(--brand-primary)]/40 animate-status-ring"
              />
              <div className="relative w-20 h-20 rounded-full bg-amber-50 dark:bg-[var(--brand-soft)] border-2 border-amber-300/80 dark:border-[var(--brand-border)] text-amber-700 dark:text-[var(--brand-text)] flex items-center justify-center">
                <Clock className="w-9 h-9" />
              </div>
            </div>

            <div className="space-y-2">
              <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-amber-700 dark:text-[var(--brand-text)]">
                {isReviewRequired ? 'Manual Review Active' : 'Awaiting Bank Confirmation'}
              </span>
              <h1 className="font-display text-[23px] sm:text-[26px] font-bold tracking-[-0.02em] text-slate-900 dark:text-on-surface">
                {isReviewRequired ? 'Verification Under Review' : 'Payment Confirmation Pending'}
              </h1>
              <p className="text-[13.5px] text-slate-600 dark:text-on-surface-variant max-w-md mx-auto leading-relaxed">
                {isReviewRequired
                  ? `We could not automatically verify this payment for ${order.courseName}. Your course stays locked while our team reviews the transaction safely.`
                  : `We are waiting for final settlement confirmation from Razorpay for ${order.courseName}. Your course activates automatically as soon as capture is confirmed.`}
              </p>
            </div>

            <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest px-4 py-3 flex items-center justify-between gap-3 text-left">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                  {order.courseName}
                </p>
                <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                  Order {order.orderCode}
                </p>
              </div>
              <span className="font-display text-[17px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
                ₹{formatInr(amountPaid)}
              </span>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={checking}
                onClick={() => void checkStatus(true)}
                className="w-full h-12 min-h-[48px] rounded-[13px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-[14px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {checking ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{checking ? 'Checking Status...' : 'Check Status Now'}</span>
              </button>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => setSupportModalOpen(true)}
                  className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <HeadphonesIcon className="w-4 h-4" />
                  <span>Contact Support</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRetryPayment(order.courseId)}
                  className="w-full sm:flex-1 h-11 min-h-[44px] rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry Payment</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      {supportModal}
    </>
  );
}

