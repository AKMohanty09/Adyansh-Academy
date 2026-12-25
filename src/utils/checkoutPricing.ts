import type { CheckoutBill, Coupon, Course, PaymentOrder } from '../shared/types.ts';

export function normalizeCouponCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function toPaise(amountInr: number): number {
  return Math.max(0, Math.round(roundCurrency(amountInr) * 100));
}

export interface CouponValidationInput {
  code: string;
  course: Pick<Course, 'id' | 'isFree' | 'priceInr'>;
  coupons: Coupon[];
  studentId: string;
  payments: PaymentOrder[];
  nowMs?: number;
}

export interface CouponValidationResult {
  valid: boolean;
  coupon?: Coupon;
  error?: string;
}

const CONFIRMED_PAYMENT_STATUSES = new Set([
  'VERIFIED',
  'verified',
  'REFUND_REQUESTED',
  'REFUND_APPROVED',
  'REFUND_PROCESSING',
  'REFUNDED',
  'refunded',
  'REFUND_REJECTED',
]);

export function countCouponUsage(
  coupon: Coupon,
  payments: PaymentOrder[],
  studentId?: string,
): number {
  const code = normalizeCouponCode(coupon.code);
  const matchingOrders = payments.filter((p) => {
    const matchesCoupon =
      p.couponId === coupon.id ||
      (p.couponCode && normalizeCouponCode(p.couponCode) === code);
    if (!matchesCoupon) return false;
    if (studentId && p.studentId !== studentId) return false;
    return CONFIRMED_PAYMENT_STATUSES.has(p.status);
  });
  if (studentId) return matchingOrders.length;
  return Math.max(Number(coupon.usedCount || 0), matchingOrders.length);
}

export function validateCouponForCourse(input: CouponValidationInput): CouponValidationResult {
  const normalized = normalizeCouponCode(input.code);
  if (!normalized) {
    return { valid: false, error: 'Enter a coupon code to apply.' };
  }
  if (input.course.isFree || Number(input.course.priceInr) <= 0) {
    return { valid: false, error: 'Coupons are not applicable to free courses.' };
  }

  const coupon = input.coupons.find((c) => normalizeCouponCode(c.code) === normalized);
  if (!coupon) {
    return { valid: false, error: `Coupon "${normalized}" was not found.` };
  }
  if (!coupon.isActive) {
    return { valid: false, error: `Coupon "${normalized}" is currently inactive.` };
  }

  const nowMs = input.nowMs ?? Date.now();
  if (coupon.startsAt) {
    const startMs = new Date(coupon.startsAt).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) {
      return {
        valid: false,
        error: `Coupon "${normalized}" will be active from ${new Date(startMs).toLocaleDateString('en-IN')}.`,
      };
    }
  }
  if (coupon.expiresAt) {
    const endMs = new Date(coupon.expiresAt).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return { valid: false, error: `Coupon "${normalized}" has expired.` };
    }
  }

  const orderPrice = roundCurrency(Math.max(0, Number(input.course.priceInr || 0)));
  const minOrder = roundCurrency(Math.max(0, Number(coupon.minOrderAmountInr || 0)));
  if (minOrder > 0 && orderPrice < minOrder) {
    return {
      valid: false,
      error: `Minimum order value of ₹${minOrder} is required for "${normalized}".`,
    };
  }

  if (coupon.scope === 'specific_courses') {
    const allowed = new Set(coupon.applicableCourseIds || []);
    if (!allowed.has(input.course.id)) {
      return {
        valid: false,
        error: `Coupon "${normalized}" is not applicable to this course.`,
      };
    }
  }

  const totalLimit = Number(coupon.usageLimitTotal || 0);
  if (totalLimit > 0) {
    const totalUsed = countCouponUsage(coupon, input.payments);
    if (totalUsed >= totalLimit) {
      return {
        valid: false,
        error: `Coupon "${normalized}" has reached its maximum usage limit.`,
      };
    }
  }

  const perStudentLimit = Number(coupon.usageLimitPerStudent || 0);
  if (perStudentLimit > 0) {
    const studentUsed = countCouponUsage(coupon, input.payments, input.studentId);
    if (studentUsed >= perStudentLimit) {
      return {
        valid: false,
        error: `You have already used coupon "${normalized}" the maximum allowed number of times.`,
      };
    }
  }

  return { valid: true, coupon };
}

export function computeCouponDiscountAmount(originalAmount: number, coupon: Coupon): number {
  const base = roundCurrency(Math.max(0, originalAmount));
  if (base <= 0) return 0;

  let rawDiscount = 0;
  if (coupon.discountType === 'percentage') {
    const pct = Math.min(100, Math.max(0, Number(coupon.discountValue || 0)));
    rawDiscount = (base * pct) / 100;
    if (typeof coupon.maxDiscountInr === 'number' && coupon.maxDiscountInr > 0) {
      rawDiscount = Math.min(rawDiscount, coupon.maxDiscountInr);
    }
  } else {
    rawDiscount = Math.max(0, Number(coupon.discountValue || 0));
  }

  return roundCurrency(Math.min(base, rawDiscount));
}

export interface AvailableCheckoutCoupon {
  id: string;
  code: string;
  description: string;
  scope: 'all_courses' | 'specific_courses';
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  maxDiscountInr?: number;
  minOrderAmountInr?: number;
  expiresAt?: string;
  eligibleForOrder: boolean;
  ineligibleReason?: string;
  estimatedSavingsInr: number;
}

/**
 * Returns only active, non-expired coupons that apply to the given course OR the entire app.
 * Coupons allotted strictly to other batches are never returned.
 */
export function getAvailableCouponsForCourse(input: {
  course: Pick<Course, 'id' | 'isFree' | 'priceInr'>;
  coupons: Coupon[];
  studentId: string;
  payments: PaymentOrder[];
  nowMs?: number;
}): AvailableCheckoutCoupon[] {
  if (input.course.isFree || Number(input.course.priceInr) <= 0) {
    return [];
  }

  const nowMs = input.nowMs ?? Date.now();
  const orderPrice = roundCurrency(Math.max(0, Number(input.course.priceInr || 0)));
  const results: AvailableCheckoutCoupon[] = [];

  for (const coupon of input.coupons || []) {
    if (!coupon.isActive) continue;

    // Exclude coupons scoped strictly to other batches
    if (coupon.scope === 'specific_courses') {
      const allowed = new Set(coupon.applicableCourseIds || []);
      if (!allowed.has(input.course.id)) continue;
    }

    // Exclude coupons not yet started or already expired
    if (coupon.startsAt) {
      const startMs = new Date(coupon.startsAt).getTime();
      if (Number.isFinite(startMs) && nowMs < startMs) continue;
    }
    if (coupon.expiresAt) {
      const endMs = new Date(coupon.expiresAt).getTime();
      if (Number.isFinite(endMs) && nowMs > endMs) continue;
    }

    // Exclude globally exhausted or student-exhausted coupons
    const totalLimit = Number(coupon.usageLimitTotal || 0);
    if (totalLimit > 0 && countCouponUsage(coupon, input.payments) >= totalLimit) {
      continue;
    }
    const perStudentLimit = Number(coupon.usageLimitPerStudent || 0);
    if (perStudentLimit > 0 && countCouponUsage(coupon, input.payments, input.studentId) >= perStudentLimit) {
      continue;
    }

    const minOrder = roundCurrency(Math.max(0, Number(coupon.minOrderAmountInr || 0)));
    const meetsMinOrder = minOrder <= 0 || orderPrice >= minOrder;
    const estimatedSavingsInr = computeCouponDiscountAmount(orderPrice, coupon);

    results.push({
      id: coupon.id,
      code: normalizeCouponCode(coupon.code),
      description: coupon.description || '',
      scope: coupon.scope,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      ...(typeof coupon.maxDiscountInr === 'number' && coupon.maxDiscountInr > 0
        ? { maxDiscountInr: coupon.maxDiscountInr }
        : {}),
      ...(minOrder > 0 ? { minOrderAmountInr: minOrder } : {}),
      ...(coupon.expiresAt ? { expiresAt: coupon.expiresAt } : {}),
      eligibleForOrder: meetsMinOrder,
      ...(!meetsMinOrder
        ? { ineligibleReason: `Add ₹${roundCurrency(minOrder - orderPrice)} more to use this code` }
        : {}),
      estimatedSavingsInr,
    });
  }

  // Show usable coupons first, sorted by highest savings
  results.sort((a, b) => {
    if (a.eligibleForOrder !== b.eligibleForOrder) return a.eligibleForOrder ? -1 : 1;
    return b.estimatedSavingsInr - a.estimatedSavingsInr;
  });

  return results;
}

export function computeCheckoutBill(params: {
  coursePriceInr: number;
  coupon?: Coupon | null;
  taxRatePercent?: number;
}): CheckoutBill {
  const originalAmount = roundCurrency(Math.max(0, Number(params.coursePriceInr || 0)));
  const discountAmount = params.coupon
    ? computeCouponDiscountAmount(originalAmount, params.coupon)
    : 0;
  const taxableAmount = roundCurrency(Math.max(0, originalAmount - discountAmount));
  const taxRate =
    taxableAmount > 0
      ? roundCurrency(Math.min(100, Math.max(0, Number(params.taxRatePercent || 0))))
      : 0;
  const taxAmount = taxRate > 0 ? roundCurrency((taxableAmount * taxRate) / 100) : 0;
  const finalAmount = roundCurrency(Math.max(0, taxableAmount + taxAmount));

  return {
    originalAmount,
    discountAmount,
    taxableAmount,
    taxRatePercent: taxRate,
    taxAmount,
    finalAmount,
    finalAmountPaise: toPaise(finalAmount),
    currency: 'INR',
    appliedCoupon: params.coupon
      ? {
          id: params.coupon.id,
          code: normalizeCouponCode(params.coupon.code),
          description: params.coupon.description || '',
          discountType: params.coupon.discountType,
          discountValue: params.coupon.discountValue,
          discountAmount,
        }
      : null,
  };
}
