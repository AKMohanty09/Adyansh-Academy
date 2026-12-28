import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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
import { formatAccessValidityLabel, formatInrAmount } from '../../utils/checkoutFlow';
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

const BURST_PARTICLES = [
  { angle: 0, dist: -62, delay: 140, color: '#10B981', shape: 'dot' },
  { angle: 32, dist: -54, delay: 180, color: '#F5A623', shape: 'bar' },
  { angle: 65, dist: -64, delay: 120, color: '#34D399', shape: 'dot' },
  { angle: 96, dist: -56, delay: 190, color: '#FFC880', shape: 'bar' },
  { angle: 128, dist: -66, delay: 150, color: '#10B981', shape: 'dot' },
  { angle: 160, dist: -52, delay: 200, color: '#F5A623', shape: 'bar' },
  { angle: 192, dist: -64, delay: 130, color: '#34D399', shape: 'dot' },
  { angle: 224, dist: -56, delay: 175, color: '#FFC880', shape: 'bar' },
  { angle: 256, dist: -62, delay: 145, color: '#10B981', shape: 'dot' },
  { angle: 290, dist: -54, delay: 195, color: '#F5A623', shape: 'bar' },
  { angle: 324, dist: -65, delay: 135, color: '#34D399', shape: 'dot' },
] as const;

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
        try {
          const haptic = (
            window as unknown as {
              Telegram?: {
                WebApp?: {
                  HapticFeedback?: { notificationOccurred?: (t: 'success') => void };
                };
              };
            }
          ).Telegram?.WebApp?.HapticFeedback;
          haptic?.notificationOccurred?.('success');
        } catch {
          // ignore
        }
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
      <div className="w-full px-4">
        <AppPreloader
          fullScreen={false}
          variant="payment_status"
          message="Checking payment confirmation..."
        />
      </div>
    );
  }

  const supportInfo = resolveSupportOptions(brand);
  const supportModal =
    supportModalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            onClick={() => setSupportModalOpen(false)}
            className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/65 backdrop-blur-[2px] animate-teacher-backdrop-in"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Contact support"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[430px] rounded-t-[28px] border-t border-x border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-2xl overflow-hidden animate-teacher-sheet-up"
            >
              <div aria-hidden="true" className="pt-2.5 flex justify-center">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-surface-variant" />
              </div>
              <div className="px-5 pt-3 pb-3.5 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-[11px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
                    <HeadphonesIcon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface truncate">
                      Need help with payment?
                    </h3>
                    <p className="text-[12px] text-slate-500 dark:text-outline truncate">
                      {supportInfo.availability || `${brand?.platformName || 'Adyansh Academy'} Support`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSupportModalOpen(false)}
                  aria-label="Close support dialog"
                  className="w-9 h-9 rounded-full border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-2.5">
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
                      className="w-full px-4 py-3 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 hover:border-[var(--brand-primary)]/60 flex items-center justify-between gap-3 transition-colors"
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
                    <strong className="font-semibold text-slate-700 dark:text-on-surface-variant tabular-nums">
                      {order.orderCode}
                    </strong>{' '}
                    for faster help.
                  </p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  if (error || !order) {
    return (
      <>
        <div className="w-full py-6 px-4 animate-surface-enter">
          <div className="p-6 rounded-[24px] border border-red-200 dark:border-red-900/70 bg-white dark:bg-surface-container text-center space-y-5 shadow-xl shadow-slate-900/5 dark:shadow-black/50">
            <div className="w-16 h-16 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 mx-auto flex items-center justify-center animate-error-shake">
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
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => void checkStatus(true)}
                className="w-full h-12 min-h-[48px] rounded-[13px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Try Again
              </button>
              <button
                type="button"
                onClick={onBackToAccount}
                className="w-full h-11 min-h-[44px] rounded-[12px] border border-slate-300 dark:border-surface-variant text-slate-800 dark:text-on-surface text-sm font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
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

  // SUCCESS SCREEN — celebratory geometric burst, spring checkmark draw, digital receipt pass
  if (isVerified) {
    return (
      <>
        <div className="w-full py-3 px-4">
          <div className="relative overflow-hidden rounded-[26px] border border-emerald-200/90 dark:border-success/30 bg-white dark:bg-surface-container shadow-[0_24px_60px_-20px_rgba(16,185,129,0.2)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.92)]">
            {/* Subtle top celebratory wash */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-emerald-50/95 via-emerald-50/25 to-transparent dark:from-[#0A2517] dark:via-[#0A2517]/25 dark:to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-emerald-500/80 to-transparent"
            />

            <div className="relative p-5 space-y-5">
              {/* Celebratory Burst + Animated SVG Checkmark Hero */}
              <div className="text-center space-y-3 pt-2">
                <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                  {/* Double concentric ripple rings */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-2 rounded-full bg-emerald-500/18 dark:bg-success/18 animate-success-ring"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-2 rounded-full border-2 border-emerald-400/50 dark:border-success/50 animate-success-ring-delayed"
                  />

                  {/* Geometric celebratory burst particles */}
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                    {BURST_PARTICLES.map((p, idx) => (
                      <span
                        key={idx}
                        style={{
                          backgroundColor: p.color,
                          ['--burst-angle' as string]: `${p.angle}deg`,
                          ['--burst-dist' as string]: `${p.dist}px`,
                          ['--burst-delay' as string]: `${p.delay}ms`,
                        }}
                        className={`absolute left-1/2 top-1/2 animate-success-burst ${
                          p.shape === 'bar'
                            ? 'w-1.5 h-3 rounded-full'
                            : 'w-2 h-2 rounded-full'
                        }`}
                      />
                    ))}
                  </div>

                  {/* Main Checkmark Seal */}
                  <svg
                    viewBox="0 0 80 80"
                    aria-hidden="true"
                    className="relative w-20 h-20 drop-shadow-[0_10px_24px_rgba(16,185,129,0.28)] animate-success-pop"
                  >
                    <circle
                      cx="40"
                      cy="40"
                      r="36"
                      className="fill-emerald-50 dark:fill-success-container/80"
                    />
                    <circle
                      cx="40"
                      cy="40"
                      r="34.5"
                      fill="none"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      className="stroke-emerald-500 dark:stroke-success animate-circle-draw"
                    />
                    <path
                      d="M25 41.5L35 51.5L56 30"
                      fill="none"
                      strokeWidth="4.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="stroke-emerald-600 dark:stroke-success animate-check-draw"
                    />
                  </svg>
                </div>

                <div
                  style={{ ['--stagger-delay' as string]: '180ms' }}
                  className="space-y-1.5 animate-success-fade-up"
                >
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-emerald-700 dark:text-success">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {isFreeOrCoupon ? 'Enrollment Activated' : 'Verified by Razorpay'}
                  </p>
                  <h1 className="font-display text-[25px] font-extrabold tracking-[-0.025em] text-slate-900 dark:text-on-surface leading-tight">
                    {isFreeOrCoupon ? 'Enrollment Confirmed!' : 'Payment Successful!'}
                  </h1>
                  <p className="text-[13px] text-slate-600 dark:text-on-surface-variant max-w-[280px] mx-auto leading-relaxed">
                    Welcome aboard. Your batch is unlocked and ready to start learning.
                  </p>
                </div>
              </div>

              {/* Course Preview Card with Shimmer Thumbnail */}
              <div
                style={{ ['--stagger-delay' as string]: '260ms' }}
                className="p-3 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-slate-50/85 dark:bg-surface-lowest/90 flex items-center gap-3 animate-success-fade-up"
              >
                <div className="relative w-[104px] aspect-[2/1] rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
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
                  <p className="font-display text-[14px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                    {order.courseName}
                  </p>
                  <p className="text-[11.5px] text-slate-500 dark:text-outline">
                    {formatAccessValidityLabel(order.courseValidityDays)} · Active Now
                  </p>
                </div>
              </div>

              {/* Digital Pass Receipt Card with Perforation Divider */}
              <div
                style={{ ['--stagger-delay' as string]: '340ms' }}
                className="relative rounded-[18px] border border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest/70 overflow-hidden animate-success-fade-up"
              >
                <div className="px-4 py-3.5 flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-slate-600 dark:text-on-surface-variant">
                    Amount Paid
                  </span>
                  <span className="font-display font-extrabold text-[21px] text-slate-900 dark:text-on-surface tabular-nums">
                    {amountPaid <= 0 ? 'FREE' : `₹${formatInrAmount(amountPaid)}`}
                  </span>
                </div>

                {/* Ticket perforation notch row */}
                <div className="relative flex items-center px-3" aria-hidden="true">
                  <span className="absolute -left-2.5 w-5 h-5 rounded-full bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant" />
                  <div className="w-full border-t border-dashed border-slate-300 dark:border-surface-variant" />
                  <span className="absolute -right-2.5 w-5 h-5 rounded-full bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant" />
                </div>

                <div className="px-4 py-3 space-y-2.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2.5">
                    <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                      Transaction ID
                    </span>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-on-surface truncate tabular-nums">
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

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                      Order Reference
                    </span>
                    <span className="font-medium text-slate-800 dark:text-on-surface-variant whitespace-nowrap tabular-nums">
                      {order.orderCode}
                    </span>
                  </div>

                  {order.couponCode && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                        Coupon Savings
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-success whitespace-nowrap tabular-nums">
                        {order.couponCode} (-₹{formatInrAmount(order.discountAmount || 0)})
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-outline shrink-0 whitespace-nowrap">
                      Payment Date
                    </span>
                    <span className="text-slate-800 dark:text-on-surface-variant whitespace-nowrap text-right tabular-nums">
                      {paymentDateLabel}
                    </span>
                  </div>
                </div>
              </div>

              {/* Telegram receipt note */}
              <div
                style={{ ['--stagger-delay' as string]: '410ms' }}
                className="px-3.5 py-2.5 rounded-[12px] bg-sky-50/85 dark:bg-sky-950/25 border border-sky-200/80 dark:border-sky-800/40 flex items-center gap-2.5 text-[12px] text-sky-900 dark:text-sky-200 animate-success-fade-up"
              >
                <MessageCircle className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Your official PDF receipt has also been sent to your Telegram chat.</span>
              </div>

              {/* Primary + Secondary Actions */}
              <div
                style={{ ['--stagger-delay' as string]: '480ms' }}
                className="space-y-2.5 pt-0.5 animate-success-fade-up"
              >
                <button
                  type="button"
                  onClick={() =>
                    onStartLearning ? onStartLearning(order.courseId) : onGoToMyCourses()
                  }
                  className="w-full h-12 min-h-[48px] rounded-[14px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-[14.5px] font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_10px_24px_-10px_rgba(245,166,35,0.7)] cursor-pointer"
                >
                  <span>Start Learning Now</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={downloadingPdf}
                    onClick={() => void handleDownloadReceipt(order.orderCode)}
                    className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-55 cursor-pointer whitespace-nowrap"
                  >
                    {downloadingPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{downloadingPdf ? 'Saving...' : 'Receipt PDF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onBackToAccount}
                    className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <History className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">History</span>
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
        <div className="w-full py-3 px-4 animate-surface-enter">
          <div className="relative overflow-hidden rounded-[26px] border border-red-200 dark:border-red-900/70 bg-white dark:bg-surface-container shadow-[0_24px_60px_-22px_rgba(220,38,38,0.18)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.9)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-red-50/85 via-transparent to-transparent dark:from-red-950/35 dark:via-transparent dark:to-transparent"
            />
            <div className="relative p-5 space-y-5 text-center">
              <div className="relative w-20 h-20 mx-auto flex items-center justify-center animate-error-shake">
                <div className="w-20 h-20 rounded-full bg-red-50 dark:bg-red-950/55 border-2 border-red-300/80 dark:border-red-700/60 text-red-600 dark:text-red-400 flex items-center justify-center">
                  <AlertTriangle className="w-9 h-9" />
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-red-600 dark:text-red-400">
                  Course Not Activated
                </p>
                <h1 className="font-display text-[22px] font-extrabold tracking-[-0.02em] text-slate-900 dark:text-on-surface">
                  Payment Could Not Complete
                </h1>
                <p className="text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed">
                  {order.failureReason ||
                    'Your payment was not verified for this order. Your course stays safely locked — any debited amount reverses automatically within 3–5 business days.'}
                </p>
              </div>

              <div className="rounded-[15px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest px-4 py-3 flex items-center justify-between gap-3 text-left">
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                    {order.courseName}
                  </p>
                  <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                    Order {order.orderCode}
                  </p>
                </div>
                <span className="font-display text-[17px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
                  ₹{formatInrAmount(amountPaid)}
                </span>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onRetryPayment(order.courseId)}
                  className="w-full h-12 min-h-[48px] rounded-[14px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-[14px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry Payment</span>
                </button>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSupportModalOpen(true)}
                    className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <HeadphonesIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Support</span>
                  </button>
                  <button
                    type="button"
                    onClick={onBackToAccount}
                    className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <History className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">History</span>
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
      <div className="w-full py-3 px-4 animate-surface-enter">
        <div className="relative overflow-hidden rounded-[26px] border border-amber-200/90 dark:border-[var(--brand-border)] bg-white dark:bg-surface-container shadow-[0_24px_60px_-22px_rgba(245,166,35,0.2)] dark:shadow-[0_28px_72px_-24px_rgba(0,0,0,0.9)]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-amber-50/85 via-transparent to-transparent dark:from-[#1B1409] dark:via-transparent dark:to-transparent"
          />
          <div className="relative p-5 space-y-5 text-center">
            <div className="relative w-22 h-22 mx-auto flex items-center justify-center">
              <span
                aria-hidden="true"
                className="absolute inset-1 rounded-full border border-amber-400/45 dark:border-[var(--brand-primary)]/45 animate-status-ring"
              />
              <span
                aria-hidden="true"
                className="absolute inset-1 rounded-full border border-amber-400/25 dark:border-[var(--brand-primary)]/25 animate-success-ring-delayed"
              />
              <div className="relative w-20 h-20 rounded-full bg-amber-50 dark:bg-[var(--brand-soft)] border-2 border-amber-300/80 dark:border-[var(--brand-border)] text-amber-700 dark:text-[var(--brand-text)] flex items-center justify-center animate-verify-shield">
                <Clock className="w-9 h-9" />
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-amber-700 dark:text-[var(--brand-text)]">
                {isReviewRequired ? 'Manual Review Active' : 'Awaiting Bank Confirmation'}
              </p>
              <h1 className="font-display text-[22px] font-extrabold tracking-[-0.02em] text-slate-900 dark:text-on-surface">
                {isReviewRequired ? 'Verification Under Review' : 'Confirmation Pending'}
              </h1>
              <p className="text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed">
                {isReviewRequired
                  ? `We could not automatically verify this payment for ${order.courseName}. Your course stays locked while our team reviews it safely.`
                  : `Waiting for final capture confirmation from Razorpay for ${order.courseName}. Access activates automatically once confirmed.`}
              </p>
            </div>

            <div className="rounded-[15px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest px-4 py-3 flex items-center justify-between gap-3 text-left">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
                  {order.courseName}
                </p>
                <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                  Order {order.orderCode}
                </p>
              </div>
              <span className="font-display text-[17px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
                ₹{formatInrAmount(amountPaid)}
              </span>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={checking}
                onClick={() => void checkStatus(true)}
                className="w-full h-12 min-h-[48px] rounded-[14px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-[14px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {checking ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{checking ? 'Checking Status...' : 'Check Status Now'}</span>
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSupportModalOpen(true)}
                  className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-high hover:bg-slate-50 dark:hover:bg-surface-highest text-slate-800 dark:text-on-surface text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <HeadphonesIcon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Support</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRetryPayment(order.courseId)}
                  className="h-11 min-h-[44px] px-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low hover:bg-slate-100 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface-variant text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Retry</span>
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
