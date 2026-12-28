export function formatInrAmount(amount: number): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const rounded = Math.round(num * 100) / 100;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 0.001;
  return rounded.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
}

export function formatAccessValidityLabel(validityDays?: number): string {
  const days = Number(validityDays || 0);
  if (!Number.isFinite(days) || days <= 0) return 'Lifetime Access';
  const rounded = Math.round(days);
  if (rounded === 1) return '1 Day Access';
  return `${rounded} Days Access`;
}

export interface CheckoutSavingsBreakdownInput {
  hasCourseDiscount: boolean;
  originalCoursePrice: number | null;
  billOriginalAmount: number;
  couponDiscountAmount: number;
}

export interface CheckoutSavingsBreakdown {
  mrpPrice: number;
  batchDiscountAmount: number;
  couponDiscountAmount: number;
  totalDiscountAmount: number;
}

export function computeCheckoutSavingsBreakdown(
  input: CheckoutSavingsBreakdownInput,
): CheckoutSavingsBreakdown {
  const base = Math.max(0, Number(input.billOriginalAmount) || 0);
  const mrpPrice =
    input.hasCourseDiscount &&
    typeof input.originalCoursePrice === 'number' &&
    Number.isFinite(input.originalCoursePrice) &&
    input.originalCoursePrice > base
      ? Math.round(input.originalCoursePrice * 100) / 100
      : Math.round(base * 100) / 100;

  const batchDiscountAmount = Math.max(0, Math.round((mrpPrice - base) * 100) / 100);
  const couponDiscountAmount = Math.max(0, Math.round((Number(input.couponDiscountAmount) || 0) * 100) / 100);
  const totalDiscountAmount = Math.round((batchDiscountAmount + couponDiscountAmount) * 100) / 100;

  return {
    mrpPrice,
    batchDiscountAmount,
    couponDiscountAmount,
    totalDiscountAmount,
  };
}

export interface BillingDetailsInput {
  fullName: string;
  email: string;
  mobile: string;
}

export interface BillingDetailsValidationResult {
  valid: boolean;
  errors: {
    fullName?: string;
    email?: string;
    mobile?: string;
  };
  firstError?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateBillingDetails(
  input: BillingDetailsInput,
): BillingDetailsValidationResult {
  const errors: { fullName?: string; email?: string; mobile?: string } = {};
  const cleanName = String(input.fullName || '').trim();
  const cleanEmail = String(input.email || '').trim();
  const rawMobile = String(input.mobile || '').trim();
  const digits = rawMobile.replace(/\D/g, '');

  if (cleanName.length < 2) {
    errors.fullName = 'Enter your full name (at least 2 characters).';
  }
  if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
    errors.email = 'Enter a valid email address for your receipt.';
  }
  if (digits.length < 10 || digits.length > 13) {
    errors.mobile = 'Enter a valid 10-digit mobile number.';
  }

  const firstError = errors.fullName || errors.email || errors.mobile;
  return {
    valid: !firstError,
    errors,
    ...(firstError ? { firstError } : {}),
  };
}

export function formatCouponExpiryLabel(expiresAt?: string): string {
  if (!expiresAt) return '';
  const ts = new Date(expiresAt).getTime();
  if (!Number.isFinite(ts)) return '';
  const now = Date.now();
  if (ts < now) return 'Expired';
  const today = new Date(now);
  const exp = new Date(ts);
  if (
    today.getFullYear() === exp.getFullYear() &&
    today.getMonth() === exp.getMonth() &&
    today.getDate() === exp.getDate()
  ) {
    return 'Expires Today';
  }
  return `Expires ${exp.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  })}`;
}

export function formatCouponHeadline(coupon: {
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  maxDiscountInr?: number;
}): string {
  const value = Math.max(0, Number(coupon.discountValue) || 0);
  if (coupon.discountType === 'percentage') {
    const pct = Math.round(value * 100) / 100;
    const cap = Number(coupon.maxDiscountInr || 0);
    return cap > 0 ? `${pct}% OFF (up to ₹${formatInrAmount(cap)})` : `${pct}% OFF`;
  }
  return `Flat ₹${formatInrAmount(value)} OFF`;
}

export type VerificationStepState = 'done' | 'active' | 'pending';

export function getVerificationStepStates(
  activeStep: number,
  totalSteps: number,
): VerificationStepState[] {
  const count = Math.max(0, Math.floor(totalSteps));
  const clampedActive = Math.max(0, Math.floor(activeStep));
  const states: VerificationStepState[] = [];
  for (let i = 0; i < count; i++) {
    if (i < clampedActive) {
      states.push('done');
    } else if (i === clampedActive) {
      states.push('active');
    } else {
      states.push('pending');
    }
  }
  return states;
}
