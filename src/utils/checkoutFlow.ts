import type { AvailableCheckoutCoupon } from './checkoutPricing';

export interface BillingDetailsInput {
  fullName: string;
  email: string;
  mobile: string;
}

export interface BillingValidationResult {
  valid: boolean;
  errors: {
    fullName?: string;
    email?: string;
    mobile?: string;
  };
  firstError?: string;
}

export function formatInrAmount(amount: number): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num)
    ? num.toLocaleString('en-IN')
    : num.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

export function formatCouponHeadline(coupon: Pick<AvailableCheckoutCoupon, 'discountType' | 'discountValue' | 'maxDiscountInr'>): string {
  if (coupon.discountType === 'percentage') {
    const pct = `${coupon.discountValue}% OFF`;
    return coupon.maxDiscountInr
      ? `${pct} (up to ₹${formatInrAmount(coupon.maxDiscountInr)})`
      : pct;
  }
  return `₹${formatInrAmount(coupon.discountValue)} OFF`;
}

export function formatCouponExpiryLabel(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return null;
  return `Valid till ${date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  })}`;
}

export function formatAccessValidityLabel(days?: number): string {
  if (!days || days <= 0) return 'Full course access';
  if (days >= 365 && days % 365 === 0) {
    const years = days / 365;
    return `${years} ${years === 1 ? 'Year' : 'Years'} validity`;
  }
  return `${days} days validity`;
}

export function validateBillingDetails(input: BillingDetailsInput): BillingValidationResult {
  const cleanName = (input.fullName || '').trim();
  const cleanEmail = (input.email || '').trim();
  const cleanMobile = (input.mobile || '').trim();
  const errors: BillingValidationResult['errors'] = {};

  if (cleanName.length < 2) {
    errors.fullName = 'Please enter your full name before paying.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    errors.email = 'Please enter a valid email address before paying.';
  }
  if (!/^[0-9+\-\s()]{8,20}$/.test(cleanMobile)) {
    errors.mobile = 'Please enter a valid mobile number before paying.';
  }

  const firstError = errors.fullName || errors.email || errors.mobile;
  return {
    valid: !firstError,
    errors,
    firstError,
  };
}

export function computeCheckoutSavingsBreakdown(params: {
  hasCourseDiscount: boolean;
  originalCoursePrice: number | null;
  billOriginalAmount: number;
  couponDiscountAmount: number;
}): {
  mrpPrice: number;
  batchDiscountAmount: number;
  couponDiscountAmount: number;
  totalDiscountAmount: number;
} {
  const mrpPrice =
    params.hasCourseDiscount && params.originalCoursePrice !== null
      ? params.originalCoursePrice
      : params.billOriginalAmount;

  const batchDiscountAmount =
    params.hasCourseDiscount && params.originalCoursePrice !== null
      ? Math.max(0, Math.round((params.originalCoursePrice - params.billOriginalAmount) * 100) / 100)
      : 0;

  const couponDiscountAmount =
    params.couponDiscountAmount > 0
      ? Math.round(params.couponDiscountAmount * 100) / 100
      : 0;

  const totalDiscountAmount =
    Math.round((batchDiscountAmount + couponDiscountAmount) * 100) / 100;

  return {
    mrpPrice,
    batchDiscountAmount,
    couponDiscountAmount,
    totalDiscountAmount,
  };
}

export type VerificationStageState = 'done' | 'active' | 'pending';

export function getVerificationStepStates(
  activeStep: number,
  totalSteps: number,
): VerificationStageState[] {
  const states: VerificationStageState[] = [];
  for (let i = 0; i < totalSteps; i += 1) {
    if (i < activeStep) {
      states.push('done');
    } else if (i === activeStep) {
      states.push('active');
    } else {
      states.push('pending');
    }
  }
  return states;
}
