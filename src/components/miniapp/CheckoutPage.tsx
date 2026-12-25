import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { studentApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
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
  // Relative or data URLs can stall or leave a blank white header inside Razorpay's cross-origin iframe.
  if (trimmed.startsWith('https://')) return trimmed;
  return undefined;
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

  // Billing details
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');

  // Coupon state
  const [couponInput, setCouponInput] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [appliedCode, setAppliedCode] = useState('');

  // Payment processing state
  const [payBusy, setPayBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const submitLockRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    setCheckoutError('');
    setCouponError('');
    setAppliedCode('');
    setCouponInput('');

    studentApi
      .get<CheckoutInitPayload>(`/api/student/checkout/${encodeURIComponent(courseId)}`)
      .then((res) => {
        if (!active) return;
        setCourse(res.course);
        setAlreadyEnrolled(res.alreadyEnrolled);
        setBill(res.bill);
        setGatewayReady(Boolean(res.gateway?.razorpayConfigured));
        setFullName(res.billingPrefill?.fullName || '');
        setEmail(res.billingPrefill?.email || '');
        setMobile(res.billingPrefill?.mobile || '');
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

  const handleApplyCoupon = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = couponInput.trim().toUpperCase();
    if (!cleaned) {
      setCouponError('Enter a coupon code to apply.');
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
      setAppliedCode(res.bill.appliedCoupon?.code || cleaned);
      setCouponInput(res.bill.appliedCoupon?.code || cleaned);
      toast.success(`Coupon ${cleaned} applied!`);
    } catch (err) {
      setCouponError(err instanceof Error ? err.message : 'Coupon could not be applied.');
    } finally {
      setCouponBusy(false);
    }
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

  const handlePayNow = async () => {
    if (submitLockRef.current || payBusy || verifying || !course || !bill) return;

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanMobile = mobile.trim();

    if (cleanName.length < 2) {
      setCheckoutError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setCheckoutError('Please enter a valid email address.');
      return;
    }
    if (!/^[0-9+\-\s()]{8,20}$/.test(cleanMobile)) {
      setCheckoutError('Please enter a valid mobile number.');
      return;
    }

    setCheckoutError('');
    submitLockRef.current = true;
    setPayBusy(true);

    try {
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
      const safeLogoUrl = resolveHttpsLogoUrl(brand.logoUrl);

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
          backdrop_color: 'rgba(2, 16, 26, 0.80)',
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
            setCheckoutError('Payment was cancelled before completion. Your course has not been activated.');
            studentApi
              .post(`/api/student/payments/${encodeURIComponent(created.order.id)}/mark-failed`, {
                reason: 'Checkout window closed by student before payment completed.',
              })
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
          // Never trust frontend checkout callback directly — verify HMAC & capture status on backend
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
            }>(`/api/student/payments/${encodeURIComponent(created.order.id)}/verify-razorpay`, {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });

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
        // Non-authoritative log only; server determines true payment state via Razorpay API/webhook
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
      <div className="max-w-4xl mx-auto py-10">
        <AppPreloader fullScreen={false} variant="courses" message="Loading secure checkout..." />
      </div>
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
          <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center">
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

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-surface-enter pb-12">
      {/* Top heading row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200 dark:border-outline-variant">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onBackToCourse(course.id)}
            className="text-xs font-medium text-slate-500 dark:text-outline hover:text-[var(--brand-text)] inline-flex items-center gap-1.5 transition-colors cursor-pointer mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Course</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-on-surface">
            Checkout
          </h1>
          <p className="text-xs text-slate-500 dark:text-outline inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Secured by Razorpay · Instant course activation once payment is confirmed</span>
          </p>
        </div>
        <p className="text-[11px] font-mono text-slate-500 dark:text-outline">
          INR · Encrypted TLS
        </p>
      </div>

      {modalOpen && (
        <div className="p-4 rounded-[14px] border border-[var(--brand-border)] bg-[var(--brand-soft)] flex items-center gap-3 text-sm font-medium text-[var(--brand-text)]">
          <Loader2 className="w-5 h-5 animate-spin shrink-0" />
          <span>Razorpay payment window is open. Complete your payment there and keep this page open.</span>
        </div>
      )}

      {verifying && (
        <div className="p-4 rounded-[14px] border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center gap-3 text-sm font-medium text-emerald-800 dark:text-emerald-300">
          <Loader2 className="w-5 h-5 animate-spin shrink-0" />
          <span>Verifying payment capture directly with Razorpay and activating your course...</span>
        </div>
      )}

      {!gatewayReady && bill.finalAmountPaise > 0 && (
        <div className="p-4 rounded-[14px] border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Payment gateway configuration pending</p>
            <p className="mt-0.5 opacity-90">
              Razorpay API keys have not been configured on the server yet. Please contact support or try again shortly.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: 01 Billing, 02 Coupon, 03 Payment Methods */}
        <div className="lg:col-span-7 space-y-5">
          {/* 01. Student Billing Details */}
          <section className="p-5 sm:p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-xs font-bold text-[var(--brand-text)]">01</span>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  Student Billing Details
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-outline">
                Used on receipt
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor="billing-name"
                  className="block text-xs font-medium mb-1.5 text-slate-700 dark:text-on-surface-variant"
                >
                  Full Name *
                </label>
                <input
                  id="billing-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full h-11 px-3.5 text-sm rounded-[11px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="billing-email"
                  className="block text-xs font-medium mb-1.5 text-slate-700 dark:text-on-surface-variant"
                >
                  Email Address *
                </label>
                <input
                  id="billing-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-11 px-3.5 text-sm rounded-[11px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="billing-mobile"
                  className="block text-xs font-medium mb-1.5 text-slate-700 dark:text-on-surface-variant"
                >
                  Mobile Number *
                </label>
                <input
                  id="billing-mobile"
                  type="tel"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full h-11 px-3.5 font-mono text-sm rounded-[11px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
              </div>
            </div>
          </section>

          {/* 02. Discount Coupon */}
          <section className="p-5 sm:p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-xs font-bold text-[var(--brand-text)]">02</span>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  Discount Coupon
                </h2>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-outline inline-flex items-center gap-1">
                <Tag className="w-3 h-3" /> Optional
              </span>
            </div>

            {appliedCode && bill.appliedCoupon ? (
              <div className="p-3.5 rounded-[12px] border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300 font-mono">
                    {bill.appliedCoupon.code} applied · Saved ₹{formatInr(bill.appliedCoupon.discountAmount)}
                  </p>
                  {bill.appliedCoupon.description && (
                    <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/80 mt-0.5 truncate">
                      {bill.appliedCoupon.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={couponBusy}
                  onClick={handleRemoveCoupon}
                  className="shrink-0 h-8 px-2.5 rounded-[8px] border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-100 dark:hover:bg-emerald-950 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" /> Remove
                </button>
              </div>
            ) : (
              <form onSubmit={handleApplyCoupon} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase().replace(/\s+/g, ''));
                    if (couponError) setCouponError('');
                  }}
                  placeholder="Enter coupon code"
                  className="flex-1 h-11 px-3.5 font-mono uppercase text-sm rounded-[11px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 focus:border-[var(--brand-primary)]"
                />
                <button
                  type="submit"
                  disabled={couponBusy || !couponInput.trim()}
                  className="h-11 px-5 rounded-[11px] border border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] text-xs font-bold hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {couponBusy ? 'Checking...' : 'Apply Coupon'}
                </button>
              </form>
            )}

            {couponError && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{couponError}</p>
            )}
          </section>

          {/* 03. Accepted Payment Methods */}
          <section className="p-5 sm:p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono text-xs font-bold text-[var(--brand-text)]">03</span>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Payment Method via Razorpay
              </h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { icon: Smartphone, label: 'UPI & QR' },
                { icon: CreditCard, label: 'Cards' },
                { icon: Landmark, label: 'Net Banking' },
                { icon: Wallet, label: 'Wallets' },
              ].map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low px-3 py-2.5 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-on-surface-variant"
                >
                  <Icon className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                  <span className="truncate">{label}</span>
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-500 dark:text-outline leading-relaxed">
              Clicking Pay opens Razorpay&apos;s secure checkout window where you can pick UPI (GPay, PhonePe, Paytm), debit/credit cards, net banking, or wallets. Your course unlocks automatically as soon as payment capture is verified by the server.
            </p>
          </section>
        </div>

        {/* Right Column: Course Summary, Bill Breakdown, Pay Button */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
          {/* Course Summary */}
          <section className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              Course Summary
            </h2>

            <div className="flex gap-3.5 items-start">
              <div className="w-24 aspect-[16/10] rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-high overflow-hidden shrink-0">
                {course.thumbnailUrl ? (
                  <img
                    src={course.thumbnailUrl}
                    alt={course.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400">
                    <BookOpen className="w-5 h-5" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface leading-snug">
                  {course.name}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-outline inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>
                    {course.validityDays} {course.validityDays === 1 ? 'Day' : 'Days'} validity
                  </span>
                </p>
                <p className="text-[11px] text-slate-500 dark:text-outline">
                  {course.subjectCount} Subjects · {course.chapterCount} Chapters · {course.mcqSetCount} Test Sets
                </p>
              </div>
            </div>

            {course.description && (
              <p className="text-xs text-slate-600 dark:text-on-surface-variant line-clamp-3 leading-relaxed">
                {course.description}
              </p>
            )}
          </section>

          {/* Order Bill Summary */}
          <section className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
              Order Bill Summary
            </h2>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-slate-600 dark:text-on-surface-variant">
                <span>Original Course Price</span>
                <span className="font-mono tabular-nums">₹{formatInr(bill.originalAmount)}</span>
              </div>

              {bill.discountAmount > 0 && (
                <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <span>
                    Coupon Discount
                    {bill.appliedCoupon ? ` (${bill.appliedCoupon.code})` : ''}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    -₹{formatInr(bill.discountAmount)}
                  </span>
                </div>
              )}

              {bill.taxRatePercent > 0 && (
                <div className="flex items-center justify-between text-slate-600 dark:text-on-surface-variant">
                  <span>Applicable Tax ({bill.taxRatePercent}%)</span>
                  <span className="font-mono tabular-nums">₹{formatInr(bill.taxAmount)}</span>
                </div>
              )}

              <div className="pt-3.5 border-t border-slate-200 dark:border-outline-variant flex items-center justify-between">
                <span className="font-display font-bold text-slate-900 dark:text-on-surface">
                  Final Payable Amount
                </span>
                <span className="font-mono text-xl font-bold text-[var(--brand-text)] tabular-nums">
                  ₹{formatInr(bill.finalAmount)}
                </span>
              </div>
            </div>

            {checkoutError && (
              <div className="p-3 rounded-[10px] border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{checkoutError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={payBusy || verifying || (!gatewayReady && bill.finalAmountPaise > 0)}
              onClick={handlePayNow}
              className="w-full h-12 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-55 text-[var(--brand-on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-lg shadow-black/15 cursor-pointer disabled:cursor-not-allowed"
            >
              {payBusy || verifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {verifying
                      ? 'Verifying Payment...'
                      : modalOpen
                        ? 'Awaiting Payment...'
                        : 'Opening Razorpay...'}
                  </span>
                </>
              ) : bill.finalAmountPaise === 0 ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Complete Free Enrollment</span>
                </>
              ) : (
                <>
                  <CreditCard className="w-4 h-4" />
                  <span>Pay ₹{formatInr(bill.finalAmount)} with Razorpay</span>
                </>
              )}
            </button>

            <div className="pt-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-outline">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Server-verified HMAC signature · No course unlock without capture</span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
