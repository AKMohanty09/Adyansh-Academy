import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  HeadphonesIcon,
  Loader2,
  Mail,
  MessageCircle,
  PencilLine,
  Phone,
  Tag,
  X,
} from 'lucide-react';
import { studentApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { SlideToBuyButton } from './SlideToBuyButton';
import { CheckoutTrustBadge } from './CheckoutTrustBadge';
import { PaymentCancelledBanner } from './PaymentCancelledBanner';
import { PaymentVerifyingScreen } from './PaymentVerifyingScreen';
import { resolveSupportOptions } from '../../utils/checkoutSupport';
import { computeCourseDiscount } from '../../utils/courseCard';
import { navigateToPath } from '../../utils/legalRoutes';
import type { AvailableCheckoutCoupon } from '../../utils/checkoutPricing';
import type { CheckoutBill, Course, PublicBrandInfo } from '../../shared/types';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (resp: Record<string, any>) => void) => void;
    };
  }
}

interface CheckoutCourseInfo extends Course {
  subjectCount: number;
  chapterCount: number;
  mcqSetCount: number;
  hasCommunity: boolean;
  communityName?: string;
}

interface CheckoutInitPayload {
  course: CheckoutCourseInfo;
  alreadyEnrolled: boolean;
  billingPrefill: { fullName: string; email: string; mobile: string };
  bill: CheckoutBill;
  availableCoupons?: AvailableCheckoutCoupon[];
  gateway: {
    razorpayConfigured: boolean;
    keyId: string;
    currency: 'INR';
  };
}

interface CheckoutPageProps {
  brand: PublicBrandInfo;
  courseId: string;
  onBackToCourse: (courseId: string) => void;
  onGoToCourse: (courseId: string) => void;
  onPaymentResolved: (orderId: string, outcome: 'verified' | 'pending' | 'failed') => void;
}

let razorpayScriptPromise: Promise<boolean> | null = null;

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => {
      razorpayScriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return razorpayScriptPromise;
}

function formatInr(amount: number): string {
  const num = Number(amount || 0);
  return Number.isInteger(num)
    ? num.toLocaleString('en-IN')
    : num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function resolveHttpsLogoUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://')) return trimmed;
  return undefined;
}

function formatCouponHeadline(c: AvailableCheckoutCoupon): string {
  if (c.discountType === 'percentage') {
    const pct = `${c.discountValue}% OFF`;
    return c.maxDiscountInr ? `${pct} (up to ₹${formatInr(c.maxDiscountInr)})` : pct;
  }
  return `₹${formatInr(c.discountValue)} OFF`;
}

function formatExpiryLabel(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return `Valid till ${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
}

export function CheckoutPage({
  brand,
  courseId,
  onBackToCourse,
  onGoToCourse,
  onPaymentResolved,
}: CheckoutPageProps) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [course, setCourse] = useState<CheckoutCourseInfo | null>(null);
  const [alreadyEnrolled, setAlreadyEnrolled] = useState(false);
  const [gatewayReady, setGatewayReady] = useState(false);
  const [bill, setBill] = useState<CheckoutBill | null>(null);
  const [availableCoupons, setAvailableCoupons] = useState<AvailableCheckoutCoupon[]>([]);

  // Billing details (prefilled from student account)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [editingBilling, setEditingBilling] = useState(false);
  const billingSectionRef = useRef<HTMLElement | null>(null);

  // Coupon overlay state
  const [couponModalOpen, setCouponModalOpen] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [appliedCode, setAppliedCode] = useState('');
  const [copiedCode, setCopiedCode] = useState('');
  const couponInputRef = useRef<HTMLInputElement | null>(null);

  // Payment processing & cancellation recovery state
  const [payBusy, setPayBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [paymentCancelled, setPaymentCancelled] = useState(false);
  const [lastAttemptOrderId, setLastAttemptOrderId] = useState<string | null>(null);
  const [verifyingLastOrder, setVerifyingLastOrder] = useState(false);
  const [verificationNote, setVerificationNote] = useState('');
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [autoSlideSeq, setAutoSlideSeq] = useState(0);
  const autoSlideTimerRef = useRef<number | null>(null);
  const submitLockRef = useRef(false);
  const idempotencyKeyRef = useRef<string>('');
  const idempotencyScopeRef = useRef<string>('');

  useEffect(() => {
    return () => {
      if (autoSlideTimerRef.current !== null) {
        window.clearTimeout(autoSlideTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    setCheckoutError('');
    setPaymentCancelled(false);
    setLastAttemptOrderId(null);
    setVerificationNote('');
    setSupportModalOpen(false);
    setThumbLoaded(false);
    setThumbFailed(false);
    setCouponError('');
    setAppliedCode('');
    setCouponInput('');
    setCouponModalOpen(false);

    studentApi
      .get<CheckoutInitPayload>(`/api/student/checkout/${encodeURIComponent(courseId)}`)
      .then((res) => {
        if (!active) return;
        setCourse(res.course);
        setAlreadyEnrolled(res.alreadyEnrolled);
        setBill(res.bill);
        setAvailableCoupons(Array.isArray(res.availableCoupons) ? res.availableCoupons : []);
        setGatewayReady(Boolean(res.gateway?.razorpayConfigured));
        const preName = res.billingPrefill?.fullName || '';
        const preEmail = res.billingPrefill?.email || '';
        const preMobile = res.billingPrefill?.mobile || '';
        setFullName(preName);
        setEmail(preEmail);
        setMobile(preMobile);
        const missingBilling =
          preName.trim().length < 2 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(preEmail.trim()) ||
          !/^[0-9+\-\s()]{8,20}$/.test(preMobile.trim());
        setEditingBilling(missingBilling);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load checkout details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [courseId]);

  // Escape closes coupon or support overlay
  useEffect(() => {
    if (!couponModalOpen && !supportModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCouponModalOpen(false);
        setSupportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [couponModalOpen, supportModalOpen]);

  const handleVerifyLastOrderStatus = async () => {
    if (!lastAttemptOrderId || verifyingLastOrder) return;
    setVerifyingLastOrder(true);
    setVerificationNote('');
    try {
      const res = await studentApi.get<{
        order: { status: string; razorpayPaymentId?: string; paymentGateway?: string };
        enrolled: boolean;
        verified?: boolean;
      }>(`/api/student/payments/${encodeURIComponent(lastAttemptOrderId)}/status`);

      const isRazorpay = res.order.paymentGateway === 'razorpay';
      const hasRzpId =
        typeof res.order.razorpayPaymentId === 'string' &&
        /^pay_[A-Za-z0-9]+$/.test(res.order.razorpayPaymentId);
      if (
        res.verified &&
        res.enrolled &&
        res.order.status === 'VERIFIED' &&
        (!isRazorpay || hasRzpId)
      ) {
        toast.success('Payment verified! Opening your course.');
        onPaymentResolved(lastAttemptOrderId, 'verified');
        return;
      }
      if (res.order.status === 'UNDER_VERIFICATION') {
        setVerificationNote('Razorpay is still confirming this payment. Please check again shortly.');
        return;
      }
      setVerificationNote('No completed payment found yet. You can safely complete your purchase below.');
    } catch {
      setVerificationNote('Could not verify status right now. Please retry or contact support.');
    } finally {
      setVerifyingLastOrder(false);
    }
  };

  const applyCouponCode = async (rawCode: string) => {
    const cleaned = rawCode.trim().toUpperCase().replace(/\s+/g, '');
    if (!cleaned) {
      setCouponError('Enter or paste a coupon code to apply.');
      return;
    }
    setCouponBusy(true);
    setCouponError('');
    try {
      const res = await studentApi.post<{ valid: boolean; bill: CheckoutBill; error?: string }>(
        `/api/student/checkout/${encodeURIComponent(courseId)}/quote`,
        { couponCode: cleaned },
      );
      setBill(res.bill);
      const finalCode = res.bill.appliedCoupon?.code || cleaned;
      setAppliedCode(finalCode);
      setCouponInput(finalCode);
      setCouponModalOpen(false);
      toast.success(`Coupon ${finalCode} applied!`);
    } catch (err) {
      setCouponError(err instanceof Error ? err.message : 'Coupon could not be applied.');
    } finally {
      setCouponBusy(false);
    }
  };

  const handleApplyCouponSubmit = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    await applyCouponCode(couponInput);
  };

  const handleRemoveCoupon = async () => {
    setCouponBusy(true);
    setCouponError('');
    try {
      const res = await studentApi.post<{ valid: boolean; bill: CheckoutBill }>(
        `/api/student/checkout/${encodeURIComponent(courseId)}/quote`,
        { couponCode: '' },
      );
      setBill(res.bill);
      setAppliedCode('');
      setCouponInput('');
      toast.info('Coupon removed.');
    } catch {
      // ignore
    } finally {
      setCouponBusy(false);
    }
  };

  const handleCopyCoupon = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Clipboard may be restricted in some webviews; still populate input cleanly
    }
    setCopiedCode(code);
    setCouponInput(code);
    setCouponError('');
    toast.success(`Copied ${code}. Tap Apply to use it.`);
    couponInputRef.current?.focus();
    window.setTimeout(() => {
      setCopiedCode((curr) => (curr === code ? '' : curr));
    }, 1800);
  };

  const handlePayNow = async () => {
    if (submitLockRef.current || payBusy || verifying || !course || !bill) return;

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanMobile = mobile.trim();

    if (
      cleanName.length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      !/^[0-9+\-\s()]{8,20}$/.test(cleanMobile)
    ) {
      setEditingBilling(true);
      const msg =
        cleanName.length < 2
          ? 'Please enter your full name before paying.'
          : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)
            ? 'Please enter a valid email address before paying.'
            : 'Please enter a valid mobile number before paying.';
      setCheckoutError(msg);
      toast.error(msg);
      billingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setCheckoutError('');
    setPaymentCancelled(false);
    setVerificationNote('');
    submitLockRef.current = true;
    setPayBusy(true);

    try {
      const scopeKey = `${course.id}:${appliedCode}:${bill.finalAmountPaise}`;
      if (!idempotencyKeyRef.current || idempotencyScopeRef.current !== scopeKey) {
        const rand =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        idempotencyKeyRef.current = `idem_${course.id.slice(0, 8)}_${rand}`;
        idempotencyScopeRef.current = scopeKey;
      }

      const created = await studentApi.post<{
        freeActivated: boolean;
        order: { id: string; orderCode: string };
        bill: CheckoutBill;
        razorpay?: {
          keyId: string;
          orderId: string;
          amountPaise: number;
          currency: string;
          name: string;
          description: string;
          prefill: { name: string; email: string; contact: string };
        };
      }>(`/api/student/checkout/${encodeURIComponent(course.id)}/create-order`, {
        fullName: cleanName,
        email: cleanEmail,
        mobile: cleanMobile,
        couponCode: appliedCode,
        idempotencyKey: idempotencyKeyRef.current,
      });

      setBill(created.bill);

      // Free / 100% coupon-discounted course activated directly on server
      if (created.freeActivated) {
        onPaymentResolved(created.order.id, 'verified');
        return;
      }

      if (!created.razorpay) {
        throw new Error('Payment gateway session could not be initialized.');
      }

      const sdkLoaded = await loadRazorpayCheckoutScript();
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error('Unable to load Razorpay Checkout. Check your internet connection and retry.');
      }

      let handlerSettled = false;
      const safeLogoUrl = resolveHttpsLogoUrl(brand.logoUrlLight || brand.logoUrl || brand.logoUrlDark);

      const rzp = new window.Razorpay({
        key: created.razorpay.keyId,
        amount: created.razorpay.amountPaise,
        currency: created.razorpay.currency,
        name: created.razorpay.name || brand.platformName,
        description: created.razorpay.description,
        ...(safeLogoUrl ? { image: safeLogoUrl } : {}),
        order_id: created.razorpay.orderId,
        prefill: created.razorpay.prefill,
        notes: {
          orderCode: created.order.orderCode,
          courseId: course.id,
        },
        retry: {
          enabled: true,
          max_count: 3,
        },
        theme: {
          color: brand.brandColor || '#F5A623',
          backdrop_color: 'rgba(5, 6, 8, 0.82)',
        },
        modal: {
          confirm_close: true,
          escape: true,
          backdropclose: false,
          ondismiss: () => {
            setModalOpen(false);
            if (handlerSettled) return;
            submitLockRef.current = false;
            setPayBusy(false);
            setCheckoutError('');
            setLastAttemptOrderId(created.order.id);
            setVerificationNote('');
            setPaymentCancelled(true);
            studentApi
              .post(
                `/api/student/payments/${encodeURIComponent(created.order.id)}/mark-failed`,
                {
                  reason: 'Checkout window closed by student before payment completed.',
                },
                { silent: true },
              )
              .catch(() => {});
          },
        },
        handler: async (response: {
          razorpay_order_id?: string;
          razorpay_payment_id?: string;
          razorpay_signature?: string;
        }) => {
          handlerSettled = true;
          setModalOpen(false);
          if (!response.razorpay_order_id || !response.razorpay_payment_id || !response.razorpay_signature) {
            setCheckoutError(
              'Payment could not be verified because gateway confirmation details were incomplete. Your course remains locked.',
            );
            setPayBusy(false);
            submitLockRef.current = false;
            return;
          }
          setVerifying(true);
          try {
            const verifiedRes = await studentApi.post<{
              verified: boolean;
              enrolled?: boolean;
              pending?: boolean;
              status: string;
              error?: string;
              message?: string;
            }>(
              `/api/student/payments/${encodeURIComponent(created.order.id)}/verify-razorpay`,
              {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
              { silent: true },
            );

            if (verifiedRes.verified && verifiedRes.enrolled !== false && verifiedRes.status === 'VERIFIED') {
              onPaymentResolved(created.order.id, 'verified');
            } else if (verifiedRes.pending) {
              onPaymentResolved(created.order.id, 'pending');
            } else {
              setCheckoutError(
                verifiedRes.error ||
                  verifiedRes.message ||
                  'Payment verification failed. Your course has not been activated.',
              );
              onPaymentResolved(created.order.id, 'failed');
            }
          } catch (verifyErr) {
            const message =
              verifyErr instanceof Error
                ? verifyErr.message
                : 'Payment verification could not be completed.';
            setCheckoutError(`${message} Your course has not been activated.`);
            toast.error(message);
            onPaymentResolved(created.order.id, 'failed');
          } finally {
            setVerifying(false);
            setPayBusy(false);
            submitLockRef.current = false;
          }
        },
      });

      rzp.on('payment.failed', (failureResp: Record<string, any>) => {
        handlerSettled = true;
        setModalOpen(false);
        const reason =
          failureResp?.error?.description ||
          failureResp?.error?.reason ||
          'Payment failed. Please try another payment method.';
        studentApi
          .post(`/api/student/payments/${encodeURIComponent(created.order.id)}/mark-failed`, {
            reason,
          })
          .catch(() => {});
        submitLockRef.current = false;
        setPayBusy(false);
        setCheckoutError(reason);
        onPaymentResolved(created.order.id, 'failed');
      });

      setModalOpen(true);
      rzp.open();
    } catch (err) {
      setModalOpen(false);
      setCheckoutError(err instanceof Error ? err.message : 'Unable to start payment. Please retry.');
      submitLockRef.current = false;
      setPayBusy(false);
    }
  };

  if (loading) {
    return (
      <AppPreloader fullScreen={false} variant="checkout" message="Loading secure checkout..." />
    );
  }

  if (loadError || !course || !bill) {
    return (
      <div className="max-w-lg mx-auto py-10 px-4">
        <div className="p-6 rounded-[16px] border border-red-200 dark:border-red-900 bg-white dark:bg-surface-container text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-red-600 dark:text-red-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-on-surface">
            {loadError || 'Unable to load checkout.'}
          </p>
          <button
            type="button"
            onClick={() => onBackToCourse(courseId)}
            className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Go Back
          </button>
        </div>
      </div>
    );
  }

  if (alreadyEnrolled) {
    return (
      <div className="max-w-lg mx-auto py-10 px-4">
        <div className="p-6 sm:p-8 rounded-[18px] border border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-surface-container text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-success mx-auto flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">
              You&apos;re Already Enrolled
            </h1>
            <p className="text-sm text-slate-600 dark:text-on-surface-variant">
              You already have active access to <strong>{course.name}</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onGoToCourse(course.id)}
            className="w-full h-11 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            Go to Course
          </button>
        </div>
      </div>
    );
  }

  const courseDiscount = computeCourseDiscount(course.isFree, course.priceInr, course.originalPriceInr);
  const mrpPrice =
    courseDiscount.hasDiscount && courseDiscount.originalPrice !== null
      ? courseDiscount.originalPrice
      : bill.originalAmount;
  const batchDiscountAmount =
    courseDiscount.hasDiscount && courseDiscount.originalPrice !== null
      ? Math.max(0, courseDiscount.originalPrice - bill.originalAmount)
      : 0;
  const couponDiscountAmount = bill.discountAmount > 0 ? bill.discountAmount : 0;
  const totalDiscountAmount = Math.round((batchDiscountAmount + couponDiscountAmount) * 100) / 100;
  const hasBillingComplete =
    fullName.trim().length >= 2 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    /^[0-9+\-\s()]{8,20}$/.test(mobile.trim());

  const slideLabel =
    bill.finalAmountPaise === 0
      ? 'Slide to Enroll Free'
      : `Slide to Pay ₹${formatInr(bill.finalAmount)}`;

  const supportInfo = resolveSupportOptions(brand);

  return (
    <>
    <div className="max-w-2xl mx-auto space-y-4 animate-surface-enter pb-28">
      {/* Status banners */}
      {modalOpen && (
        <div className="p-3.5 rounded-[14px] border border-[var(--brand-border)] bg-[var(--brand-soft)] flex items-center gap-3 text-xs sm:text-sm font-medium text-[var(--brand-text)]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>Razorpay payment window is open. Complete payment there to activate your batch.</span>
        </div>
      )}

      {verifying && (
        <PaymentVerifyingScreen
          courseName={course.name}
          amountLabel={bill.finalAmountPaise === 0 ? 'FREE' : `₹${formatInr(bill.finalAmount)}`}
          brandName={brand.platformName}
        />
      )}

      {!gatewayReady && bill.finalAmountPaise > 0 && (
        <div className="p-3.5 rounded-[14px] border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p>
            <strong className="font-semibold">Payment gateway pending:</strong> Razorpay keys are not configured on the server yet.
          </p>
        </div>
      )}

      {/* 1. Horizontal Course Card (Image left, Title + Price / MRP / % OFF right) */}
      <section className="p-3.5 sm:p-4 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center gap-3.5 sm:gap-4">
        <div className="relative w-[116px] sm:w-[140px] aspect-[16/9] rounded-[12px] overflow-hidden border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-lowest shrink-0">
          {course.thumbnailUrl && !thumbFailed ? (
            <>
              {!thumbLoaded && (
                <div aria-hidden="true" className="shimmer absolute inset-0 w-full h-full" />
              )}
              <img
                src={course.thumbnailUrl}
                alt={course.name}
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
              <BookOpen className="w-6 h-6" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="font-display text-[15px] sm:text-[17px] font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface leading-snug line-clamp-2">
            {course.name}
          </h2>
          <div className="flex items-baseline gap-2 flex-wrap leading-none">
            <span className="font-display text-[19px] sm:text-[21px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums tracking-[-0.02em]">
              ₹{formatInr(course.isFree ? 0 : course.priceInr)}
            </span>
            {courseDiscount.hasDiscount && courseDiscount.originalPrice !== null && (
              <>
                <span className="font-mono text-[13px] font-medium text-slate-400 dark:text-outline line-through tabular-nums">
                  ₹{formatInr(courseDiscount.originalPrice)}
                </span>
                <span className="text-[13px] font-bold text-emerald-700 dark:text-success tabular-nums">
                  {courseDiscount.discountPercent}% OFF
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 2. Coupon Card Trigger (opens Coupons Overlay) */}
      {!course.isFree && course.priceInr > 0 && (
        <section>
          {appliedCode && bill.appliedCoupon ? (
            <div className="w-full px-4 py-3.5 rounded-[16px] border border-emerald-300/80 dark:border-success/40 bg-emerald-50/70 dark:bg-surface-container flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setCouponError('');
                  setCouponModalOpen(true);
                }}
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className="w-9 h-9 rounded-[10px] bg-emerald-100 dark:bg-success/15 text-emerald-700 dark:text-success flex items-center justify-center shrink-0">
                  <Tag className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="font-display text-[14px] font-bold text-emerald-800 dark:text-success truncate">
                    {bill.appliedCoupon.code} applied
                  </p>
                  <p className="text-[12px] text-emerald-700/90 dark:text-outline truncate">
                    Saved ₹{formatInr(bill.appliedCoupon.discountAmount)} · Tap to change
                  </p>
                </div>
              </button>
              <button
                type="button"
                disabled={couponBusy}
                onClick={handleRemoveCoupon}
                className="shrink-0 h-8 px-2.5 rounded-[8px] border border-emerald-300 dark:border-surface-variant text-emerald-800 dark:text-on-surface-variant text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCouponError('');
                setCouponModalOpen(true);
              }}
              className="w-full px-4 py-3.5 rounded-[16px] border border-slate-200 dark:border-surface-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)]/60 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-[10px] bg-emerald-50 dark:bg-success/15 text-emerald-600 dark:text-success flex items-center justify-center shrink-0">
                  <Tag className="w-[18px] h-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface">
                    Have a coupon code?
                  </p>
                  <p className="text-[12.5px] text-slate-500 dark:text-outline">
                    {availableCoupons.some((c) => c.eligibleForOrder)
                      ? `Click here to apply · ${availableCoupons.filter((c) => c.eligibleForOrder).length} available`
                      : 'Click here to apply'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-400 dark:text-on-surface-variant shrink-0" />
            </button>
          )}
        </section>
      )}

      {/* 3. Order Summary Card (Exact reference layout) */}
      <section className="relative overflow-hidden p-4 sm:p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
        {couponBusy && (
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-slate-100 dark:bg-surface-high">
            <div className="h-full w-1/3 bg-[var(--brand-primary)] animate-preloader-rail" />
          </div>
        )}
        <h2 className="font-display text-[18px] font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface">
          Order Summary
        </h2>

        <div className="space-y-3 text-[14px]">
          <div className="flex items-start justify-between gap-3">
            <span className="text-slate-600 dark:text-on-surface-variant min-w-0 truncate">
              {course.name}
            </span>
            <span className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
              ₹{formatInr(mrpPrice)}
            </span>
          </div>

          {batchDiscountAmount > 0 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-600 dark:text-on-surface-variant">Discount</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-success tabular-nums shrink-0">
                - ₹{formatInr(batchDiscountAmount)}
              </span>
            </div>
          )}

          {couponDiscountAmount > 0 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-600 dark:text-on-surface-variant">
                Coupon{bill.appliedCoupon ? ` (${bill.appliedCoupon.code})` : ''}
              </span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-success tabular-nums shrink-0">
                - ₹{formatInr(couponDiscountAmount)}
              </span>
            </div>
          )}

          {bill.taxRatePercent > 0 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-600 dark:text-on-surface-variant">
                Applicable Tax ({bill.taxRatePercent}%)
              </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
                ₹{formatInr(bill.taxAmount)}
              </span>
            </div>
          )}

          <div className="pt-3.5 border-t border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
            <span className="font-display text-[17px] font-bold text-slate-900 dark:text-on-surface">
              Grand Total
            </span>
            <span className="font-display text-[20px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums">
              ₹{formatInr(bill.finalAmount)}
            </span>
          </div>
        </div>

        {/* Green savings banner strip */}
        {totalDiscountAmount > 0 && (
          <div className="rounded-[10px] px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-[#0D4A2B] dark:border-emerald-500/25 dark:text-[#E2F9EC] flex items-center gap-2.5 text-[13px] font-semibold">
            <Tag className="w-4 h-4 text-emerald-600 dark:text-success shrink-0" />
            <span>You&apos;re saving ₹{formatInr(totalDiscountAmount)} on this purchase!</span>
          </div>
        )}
      </section>

      {/* Compact Student Receipt Details (auto-prefilled; expands smoothly if incomplete or Edit clicked) */}
      <section
        ref={billingSectionRef}
        className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden"
      >
        {!editingBilling && hasBillingComplete ? (
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-outline">
                Receipt Details
              </p>
              <p className="text-[13px] font-semibold text-slate-900 dark:text-on-surface truncate">
                {fullName} · {mobile}
              </p>
              <p className="text-[12px] text-slate-500 dark:text-on-surface-variant truncate">
                {email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingBilling(true)}
              className="shrink-0 h-8 px-3 rounded-[9px] border border-slate-300 dark:border-surface-variant text-xs font-semibold text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PencilLine className="w-3.5 h-3.5" />
              Edit
            </button>
          </div>
        ) : (
          <div className="p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Student Receipt Details
              </p>
              {hasBillingComplete && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBilling(false);
                    setCheckoutError('');
                  }}
                  className="text-xs font-semibold text-[var(--brand-text)] cursor-pointer"
                >
                  Done
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="billing-name"
                  className="block text-[11px] font-medium mb-1 text-slate-600 dark:text-on-surface-variant"
                >
                  Full Name *
                </label>
                <input
                  id="billing-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (checkoutError) setCheckoutError('');
                  }}
                  placeholder="Enter your full name"
                  className="w-full h-10 px-3 text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="billing-email"
                  className="block text-[11px] font-medium mb-1 text-slate-600 dark:text-on-surface-variant"
                >
                  Email Address *
                </label>
                <input
                  id="billing-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (checkoutError) setCheckoutError('');
                  }}
                  placeholder="you@example.com"
                  className="w-full h-10 px-3 text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="billing-mobile"
                  className="block text-[11px] font-medium mb-1 text-slate-600 dark:text-on-surface-variant"
                >
                  Mobile Number *
                </label>
                <input
                  id="billing-mobile"
                  type="tel"
                  required
                  value={mobile}
                  onChange={(e) => {
                    setMobile(e.target.value);
                    if (checkoutError) setCheckoutError('');
                  }}
                  placeholder="+91 98765 43210"
                  className="w-full h-10 px-3 font-mono text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {checkoutError && (
        <div className="p-3 rounded-[12px] border border-red-200 dark:border-red-900/80 bg-red-50/80 dark:bg-red-950/35 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{checkoutError}</span>
        </div>
      )}

      {/* 4. Bespoke 3-Pillar Trust Badge Banner */}
      <CheckoutTrustBadge />

      <p className="text-center text-[11px] leading-relaxed text-slate-500 dark:text-outline px-2">
        All courses are 100% digital with instant activation after payment.{' '}
        <a
          href="/refund-policy"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            navigateToPath('/refund-policy');
          }}
          className="text-[var(--brand-text)] font-semibold hover:underline"
        >
          Purchases are final &amp; non-refundable
        </a>
        .
      </p>
    </div>

      {/* 5. Sticky Bottom Bar with Slide to Pay → opens Razorpay */}
      <div className="fixed bottom-0 inset-x-0 z-40 px-4 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-surface-lowest/95 backdrop-blur border-t border-slate-200 dark:border-outline-variant">
        <div className="max-w-2xl mx-auto">
          <SlideToBuyButton
            variant="checkout"
            label={slideLabel}
            loadingLabel={
              verifying
                ? 'Verifying Payment...'
                : modalOpen
                  ? 'Awaiting Payment...'
                  : 'Opening Razorpay...'
            }
            loading={payBusy || verifying}
            disabled={!gatewayReady && bill.finalAmountPaise > 0}
            autoSlideSeq={autoSlideSeq}
            onConfirm={handlePayNow}
          />
        </div>
      </div>

      {/* Persuasive, calm payment cancellation recovery overlay (stays right on checkout!) */}
      {paymentCancelled && !modalOpen && !verifying && (
        <PaymentCancelledBanner
          courseName={course.name}
          finalAmountLabel={bill.finalAmountPaise === 0 ? 'FREE' : `₹${formatInr(bill.finalAmount)}`}
          couponCode={bill.appliedCoupon?.code || appliedCode || undefined}
          totalSavingsLabel={totalDiscountAmount > 0 ? `₹${formatInr(totalDiscountAmount)}` : undefined}
          retrying={payBusy}
          verifyingLastOrder={verifyingLastOrder}
          hasLastOrderId={Boolean(lastAttemptOrderId)}
          verificationNote={verificationNote}
          onCompletePurchase={() => {
            setPaymentCancelled(false);
            if (autoSlideTimerRef.current !== null) {
              window.clearTimeout(autoSlideTimerRef.current);
            }
            autoSlideTimerRef.current = window.setTimeout(() => {
              autoSlideTimerRef.current = null;
              setAutoSlideSeq((seq) => seq + 1);
            }, 120);
          }}
          onContactSupport={() => setSupportModalOpen(true)}
          onVerifyStatus={() => void handleVerifyLastOrderStatus()}
          onDismiss={() => setPaymentCancelled(false)}
        />
      )}

      {/* Coupon Overlay Modal / Bottom Sheet */}
      {couponModalOpen && (
        <div
          onClick={() => setCouponModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Apply coupon code"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[85vh] flex flex-col rounded-t-[24px] sm:rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-2xl overflow-hidden animate-surface-enter"
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-3.5 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  Apply Coupon Code
                </h3>
                <p className="text-[12px] text-slate-500 dark:text-outline mt-0.5">
                  Copy &amp; paste or enter any eligible coupon below
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCouponModalOpen(false)}
                aria-label="Close coupon dialog"
                className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Paste / Input Form */}
            <form
              onSubmit={handleApplyCouponSubmit}
              className="p-5 pb-4 border-b border-slate-100 dark:border-outline-variant space-y-2.5 shrink-0"
            >
              <div className="flex gap-2">
                <input
                  ref={couponInputRef}
                  type="text"
                  autoFocus
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase().replace(/\s+/g, ''));
                    if (couponError) setCouponError('');
                  }}
                  placeholder="Enter or paste coupon code"
                  className="flex-1 h-11 px-3.5 font-mono uppercase text-sm rounded-[11px] border border-slate-300 dark:border-surface-variant bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
                <button
                  type="submit"
                  disabled={couponBusy || !couponInput.trim()}
                  className="h-11 px-5 rounded-[11px] bg-slate-900 hover:bg-slate-800 text-white dark:bg-[var(--app-cta-bg)] dark:hover:bg-[var(--app-cta-hover)] dark:text-[var(--app-cta-text)] disabled:opacity-45 text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {couponBusy ? 'Applying...' : 'Apply'}
                </button>
              </div>
              {couponError && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400">{couponError}</p>
              )}
            </form>

            {/* Available Coupons List (ONLY this course or all-app coupons) */}
            <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] overflow-y-auto space-y-3 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-outline">
                Available Coupons ({availableCoupons.length})
              </p>

              {availableCoupons.length === 0 ? (
                <div className="p-6 rounded-[14px] border border-dashed border-slate-300 dark:border-surface-variant text-center space-y-1.5">
                  <Tag className="w-6 h-6 text-slate-400 dark:text-outline mx-auto" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-on-surface">
                    No active coupons available
                  </p>
                  <p className="text-xs text-slate-500 dark:text-outline">
                    If you received a private code, paste it above and tap Apply.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {availableCoupons.map((cpn) => {
                    const isApplied = appliedCode === cpn.code;
                    const expiry = formatExpiryLabel(cpn.expiresAt);
                    return (
                      <div
                        key={cpn.id}
                        className={`p-3.5 rounded-[14px] border transition-colors ${
                          isApplied
                            ? 'border-emerald-400 dark:border-success/60 bg-emerald-50/60 dark:bg-success/10'
                            : 'border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2.5 py-0.5 rounded-[6px] border border-dashed border-emerald-500/60 dark:border-success/50 bg-white dark:bg-surface-container font-mono text-xs font-bold tracking-[0.04em] text-slate-900 dark:text-on-surface">
                                {cpn.code}
                              </span>
                              <span className="text-xs font-bold text-emerald-700 dark:text-success">
                                {formatCouponHeadline(cpn)}
                              </span>
                            </div>
                            {cpn.description && (
                              <p className="text-xs text-slate-600 dark:text-on-surface-variant leading-snug">
                                {cpn.description}
                              </p>
                            )}
                            <p className="text-[11px] text-slate-500 dark:text-outline">
                              {cpn.scope === 'all_courses' ? 'Valid on all courses' : 'Valid for this course'}
                              {cpn.minOrderAmountInr ? ` · Min ₹${formatInr(cpn.minOrderAmountInr)}` : ''}
                              {expiry ? ` · ${expiry}` : ''}
                            </p>
                            {!cpn.eligibleForOrder && cpn.ineligibleReason && (
                              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                {cpn.ineligibleReason}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-col gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={!cpn.eligibleForOrder || couponBusy || isApplied}
                              onClick={() => void applyCouponCode(cpn.code)}
                              className="h-8 px-3 rounded-[8px] bg-slate-900 hover:bg-slate-800 text-white dark:bg-[var(--app-cta-bg)] dark:hover:bg-[var(--app-cta-hover)] dark:text-[var(--app-cta-text)] disabled:opacity-45 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                            >
                              {isApplied ? 'Applied' : 'Apply'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyCoupon(cpn.code)}
                              className="h-7 px-2.5 rounded-[7px] border border-slate-300 dark:border-surface-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface-variant text-[10.5px] font-semibold inline-flex items-center justify-center gap-1 hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer whitespace-nowrap"
                            >
                              {copiedCode === cpn.code ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-success" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Contact Support Modal */}
      {supportModalOpen && (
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
                    {supportInfo.availability || `${brand.platformName} Support Team`}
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
                  Support contact details are being updated. Please check back in a moment or retry your payment.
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
                        <p className="text-xs font-mono text-slate-500 dark:text-outline truncate">
                          {ch.value}
                        </p>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-slate-400 dark:text-outline shrink-0" />
                  </a>
                ))
              )}

              <p className="pt-2 text-[11px] text-slate-500 dark:text-outline text-center">
                Share course <strong className="text-slate-700 dark:text-on-surface-variant">{course.name}</strong> for faster help.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
