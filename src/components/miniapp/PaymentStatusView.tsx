import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { studentApi } from '../../lib/api';
import { normalizePaymentStatus } from '../../utils/upiReconciliation';
import { AppPreloader } from '../AppPreloader';
import type { PaymentOrder } from '../../shared/types';

interface PaymentStatusOrder extends PaymentOrder {
  courseName: string;
  courseThumbnailUrl?: string;
  courseValidityDays?: number;
}

interface PaymentStatusViewProps {
  orderId: string;
  onGoToMyCourses: () => void;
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

export function PaymentStatusView({
  orderId,
  onGoToMyCourses,
  onRetryPayment,
  onBackToAccount,
  onVerifiedRefresh,
}: PaymentStatusViewProps) {
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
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
    checkStatus(false);
  }, [orderId]);

  if (loading) {
    return (
      <div className="max-w-xl mx-auto py-12">
        <AppPreloader fullScreen={false} variant="courses" message="Checking payment confirmation..." />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="max-w-lg mx-auto py-10 px-4">
        <div className="p-6 rounded-[16px] border border-red-200 dark:border-red-900 bg-white dark:bg-surface-container text-center space-y-4">
          <AlertTriangle className="w-8 h-8 text-red-600 dark:text-red-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-on-surface">
            {error || 'Order not found.'}
          </p>
          <button
            type="button"
            onClick={onBackToAccount}
            className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold"
          >
            View Purchase History
          </button>
        </div>
      </div>
    );
  }

  const normStatus = normalizePaymentStatus(order.status);
  const isRazorpayOrder = order.paymentGateway === 'razorpay';
  const hasValidRzpPaymentId =
    typeof order.razorpayPaymentId === 'string' && /^pay_[A-Za-z0-9]+$/.test(order.razorpayPaymentId);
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

  // SUCCESS SCREEN (strictly when backend confirms VERIFIED + active enrollment + captured Razorpay payment ID)
  if (isVerified) {
    return (
      <div className="max-w-xl mx-auto py-6 sm:py-10 animate-surface-enter">
        <div className="p-6 sm:p-8 rounded-[20px] border border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-surface-container shadow-xl shadow-emerald-950/5 space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center ring-8 ring-emerald-50 dark:ring-emerald-950/30 animate-bounce">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-on-surface">
                {isFreeOrCoupon ? 'Enrollment Confirmed!' : 'Payment Successful!'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-on-surface-variant">
                {isFreeOrCoupon
                  ? 'Your course access has been activated.'
                  : 'Your payment has been verified and your course is now active.'}
              </p>
            </div>
          </div>

          {/* Course Card */}
          <div className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center gap-3.5">
            <div className="w-20 aspect-[16/10] rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
              {order.courseThumbnailUrl ? (
                <img
                  src={order.courseThumbnailUrl}
                  alt={order.courseName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-400">
                  <BookOpen className="w-5 h-5" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface leading-snug">
                {order.courseName}
              </p>
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                Enrollment Confirmed · Active Now
              </p>
            </div>
          </div>

          {/* Transaction Receipt Details */}
          <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant divide-y divide-slate-100 dark:divide-outline-variant text-xs">
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-outline">Amount Paid</span>
              <span className="font-mono font-bold text-sm text-slate-900 dark:text-on-surface tabular-nums">
                ₹{formatInr(amountPaid)}
              </span>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-outline">Transaction ID</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-on-surface break-all text-right">
                {transactionId}
              </span>
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-outline">Order Reference</span>
              <span className="font-mono text-slate-700 dark:text-on-surface-variant">
                {order.orderCode}
              </span>
            </div>
            {order.couponCode && (
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-outline">Coupon Applied</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {order.couponCode} (-₹{formatInr(order.discountAmount || 0)})
                </span>
              </div>
            )}
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-outline">Payment Date</span>
              <span className="font-mono text-slate-700 dark:text-on-surface-variant">
                {paymentDateLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onGoToMyCourses}
            className="w-full h-12 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Go to My Courses</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // FAILED SCREEN
  if (isFailed) {
    return (
      <div className="max-w-xl mx-auto py-6 sm:py-10 animate-surface-enter">
        <div className="p-6 sm:p-8 rounded-[20px] border border-red-200 dark:border-red-900/70 bg-white dark:bg-surface-container space-y-6 text-center">
          <div className="w-16 h-16 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-on-surface">
              Payment Unsuccessful
            </h1>
            <p className="text-sm text-slate-600 dark:text-on-surface-variant max-w-md mx-auto">
              {order.failureReason ||
                'Your payment could not be completed. Your course has not been activated and no successful charge was recorded for this order.'}
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-outline pt-1">
              Order {order.orderCode} · ₹{formatInr(amountPaid)}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => onRetryPayment(order.courseId)}
              className="flex-1 h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" /> Retry Payment
            </button>
            <button
              type="button"
              onClick={onBackToAccount}
              className="flex-1 h-11 rounded-[12px] border border-slate-300 dark:border-outline-variant text-sm font-semibold hover:bg-slate-50 dark:hover:bg-surface-high"
            >
              Purchase History
            </button>
          </div>
        </div>
      </div>
    );
  }

  // PENDING / UNDER VERIFICATION SCREEN
  return (
    <div className="max-w-xl mx-auto py-6 sm:py-10 animate-surface-enter">
      <div className="p-6 sm:p-8 rounded-[20px] border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-surface-container space-y-6 text-center">
        <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 mx-auto flex items-center justify-center">
          <Clock className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-on-surface">
            {normStatus === 'REVIEW_REQUIRED' ? 'Verification Under Review' : 'Payment Pending'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-on-surface-variant max-w-md mx-auto">
            {normStatus === 'REVIEW_REQUIRED'
              ? `We could not automatically verify this payment for ${order.courseName}. Your course remains locked while our team reviews the transaction.`
              : `We are awaiting final capture confirmation from Razorpay for ${order.courseName}. Your course remains locked until payment capture is confirmed.`}
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-outline pt-1">
            Order {order.orderCode} · ₹{formatInr(amountPaid)}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            disabled={checking}
            onClick={() => checkStatus(true)}
            className="flex-1 h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-55 text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2"
          >
            {checking ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            <span>{checking ? 'Checking Status...' : 'Check Status Now'}</span>
          </button>
          <button
            type="button"
            onClick={() => onRetryPayment(order.courseId)}
            className="flex-1 h-11 rounded-[12px] border border-slate-300 dark:border-outline-variant text-sm font-semibold hover:bg-slate-50 dark:hover:bg-surface-high"
          >
            Retry Payment
          </button>
        </div>
      </div>
    </div>
  );
}
