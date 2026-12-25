import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCheckoutBill,
  getAvailableCouponsForCourse,
  toPaise,
  validateCouponForCourse,
} from './checkoutPricing.ts';
import { buildMiniAppPath, getAdminSectionPath, parseAppRoute } from './appRoutes.ts';
import type { Coupon, PaymentOrder } from '../shared/types.ts';

const baseCourse = { id: 'course-1', isFree: false, priceInr: 1000 };

function makeCoupon(overrides: Partial<Coupon> = {}): Coupon {
  return {
    id: 'cpn-1',
    code: 'SAVE20',
    description: '20% off',
    discountType: 'percentage',
    discountValue: 20,
    minOrderAmountInr: 0,
    scope: 'all_courses',
    applicableCourseIds: [],
    usageLimitTotal: 0,
    usageLimitPerStudent: 0,
    usedCount: 0,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    id: 'ord-1',
    orderCode: 'AA-2026-10001',
    studentId: 'stu-1',
    courseId: 'course-1',
    expectedAmount: 800,
    status: 'VERIFIED',
    utrReference: 'pay_123',
    screenshotUrl: '',
    reviewerNotes: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    logs: [],
    ...overrides,
  };
}

test('computeCheckoutBill applies percentage discount with cap and tax accurately', () => {
  const coupon = makeCoupon({ discountType: 'percentage', discountValue: 25, maxDiscountInr: 200 });
  const bill = computeCheckoutBill({
    coursePriceInr: 1000,
    coupon,
    taxRatePercent: 18,
  });
  assert.equal(bill.originalAmount, 1000);
  assert.equal(bill.discountAmount, 200);
  assert.equal(bill.taxableAmount, 800);
  assert.equal(bill.taxAmount, 144);
  assert.equal(bill.finalAmount, 944);
  assert.equal(bill.finalAmountPaise, 94400);
  assert.equal(bill.currency, 'INR');
});

test('computeCheckoutBill caps fixed discount at course price without negative totals', () => {
  const coupon = makeCoupon({ discountType: 'fixed', discountValue: 5000 });
  const bill = computeCheckoutBill({ coursePriceInr: 999, coupon, taxRatePercent: 18 });
  assert.equal(bill.discountAmount, 999);
  assert.equal(bill.taxableAmount, 0);
  assert.equal(bill.taxAmount, 0);
  assert.equal(bill.finalAmount, 0);
  assert.equal(toPaise(bill.finalAmount), 0);
});

test('validateCouponForCourse rejects expired, inactive, scoped, and over-limit coupons', () => {
  const expired = makeCoupon({ code: 'EXP10', expiresAt: '2025-01-01T00:00:00.000Z' });
  assert.equal(
    validateCouponForCourse({
      code: 'exp10',
      course: baseCourse,
      coupons: [expired],
      studentId: 'stu-1',
      payments: [],
      nowMs: Date.parse('2026-06-01T00:00:00.000Z'),
    }).valid,
    false,
  );

  const inactive = makeCoupon({ code: 'OFF', isActive: false });
  assert.equal(
    validateCouponForCourse({
      code: 'OFF',
      course: baseCourse,
      coupons: [inactive],
      studentId: 'stu-1',
      payments: [],
    }).valid,
    false,
  );

  const scoped = makeCoupon({
    code: 'NDAONLY',
    scope: 'specific_courses',
    applicableCourseIds: ['course-2'],
  });
  assert.equal(
    validateCouponForCourse({
      code: 'NDAONLY',
      course: baseCourse,
      coupons: [scoped],
      studentId: 'stu-1',
      payments: [],
    }).valid,
    false,
  );

  const minOrder = makeCoupon({ code: 'BIG', minOrderAmountInr: 2000 });
  assert.equal(
    validateCouponForCourse({
      code: 'BIG',
      course: baseCourse,
      coupons: [minOrder],
      studentId: 'stu-1',
      payments: [],
    }).valid,
    false,
  );

  const totalLimit = makeCoupon({ code: 'TOP1', usageLimitTotal: 1, usedCount: 1 });
  assert.equal(
    validateCouponForCourse({
      code: 'TOP1',
      course: baseCourse,
      coupons: [totalLimit],
      studentId: 'stu-2',
      payments: [],
    }).valid,
    false,
  );

  const perStudent = makeCoupon({ code: 'ONCE', usageLimitPerStudent: 1 });
  const prior = makeOrder({ studentId: 'stu-1', couponId: perStudent.id, couponCode: 'ONCE' });
  assert.equal(
    validateCouponForCourse({
      code: 'ONCE',
      course: baseCourse,
      coupons: [perStudent],
      studentId: 'stu-1',
      payments: [prior],
    }).valid,
    false,
  );
  // Different student can still redeem
  assert.equal(
    validateCouponForCourse({
      code: 'ONCE',
      course: baseCourse,
      coupons: [perStudent],
      studentId: 'stu-2',
      payments: [prior],
    }).valid,
    true,
  );
});

test('parseAppRoute handles legal, student, checkout, payment status, and admin URLs', () => {
  assert.deepEqual(parseAppRoute('/about'), { kind: 'legal', slug: 'about' });
  assert.deepEqual(parseAppRoute('/admin/coupons'), { kind: 'admin', section: 'coupons' });
  assert.equal(getAdminSectionPath('coupons'), '/admin/coupons');
  assert.deepEqual(parseAppRoute('/miniapp/courses/c-123'), {
    kind: 'miniapp',
    route: { view: 'course_detail', courseId: 'c-123' },
  });
  assert.deepEqual(parseAppRoute('/checkout/c-123'), {
    kind: 'miniapp',
    route: { view: 'checkout', courseId: 'c-123' },
  });
  assert.deepEqual(parseAppRoute('/miniapp/checkout/c-123'), {
    kind: 'miniapp',
    route: { view: 'checkout', courseId: 'c-123' },
  });
  assert.deepEqual(parseAppRoute('/miniapp/payment/pay-99'), {
    kind: 'miniapp',
    route: { view: 'payment_status', orderId: 'pay-99' },
  });
  assert.equal(
    buildMiniAppPath({ view: 'checkout', courseId: 'c 1' }),
    '/miniapp/checkout/c%201',
  );
});

test('getAvailableCouponsForCourse returns only global or matching-course active coupons', () => {
  const nowMs = Date.parse('2026-06-01T00:00:00.000Z');
  const coupons: Coupon[] = [
    makeCoupon({ id: 'g1', code: 'APP100', scope: 'all_courses', discountType: 'fixed', discountValue: 100 }),
    makeCoupon({ id: 'c1', code: 'THIS25', scope: 'specific_courses', applicableCourseIds: ['course-1'], discountType: 'percentage', discountValue: 25 }),
    makeCoupon({ id: 'other', code: 'OTHERBATCH', scope: 'specific_courses', applicableCourseIds: ['course-2'], discountType: 'fixed', discountValue: 500 }),
    makeCoupon({ id: 'exp', code: 'EXPIRED', expiresAt: '2026-05-01T00:00:00.000Z' }),
    makeCoupon({ id: 'off', code: 'DISABLED', isActive: false }),
    makeCoupon({ id: 'maxed', code: 'USEDUP', usageLimitTotal: 2, usedCount: 2 }),
    makeCoupon({ id: 'min', code: 'BIGORDER', scope: 'all_courses', discountType: 'fixed', discountValue: 400, minOrderAmountInr: 2000 }),
  ];

  const available = getAvailableCouponsForCourse({
    course: baseCourse,
    coupons,
    studentId: 'stu-1',
    payments: [],
    nowMs,
  });

  const codes = available.map((c) => c.code);
  assert.deepEqual(codes, ['THIS25', 'APP100', 'BIGORDER']);
  assert.equal(available[0].eligibleForOrder, true);
  assert.equal(available[0].estimatedSavingsInr, 250);
  assert.equal(available[1].eligibleForOrder, true);
  assert.equal(available[1].estimatedSavingsInr, 100);
  assert.equal(available[2].eligibleForOrder, false);
  assert.ok(available[2].ineligibleReason?.includes('₹1000'));
});
