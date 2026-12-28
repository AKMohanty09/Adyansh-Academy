import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCheckoutSavingsBreakdown,
  formatAccessValidityLabel,
  formatCouponExpiryLabel,
  formatCouponHeadline,
  formatInrAmount,
  getVerificationStepStates,
  validateBillingDetails,
} from './checkoutFlow';

test('formatInrAmount formats integers and decimals with Indian grouping', () => {
  assert.equal(formatInrAmount(1499), '1,499');
  assert.equal(formatInrAmount(125000), '1,25,000');
  assert.equal(formatInrAmount(499.5), '499.50');
  assert.equal(formatInrAmount(0), '0');
});

test('formatCouponHeadline handles percentage, max cap, and fixed values', () => {
  assert.equal(
    formatCouponHeadline({ discountType: 'percentage', discountValue: 20 }),
    '20% OFF',
  );
  assert.equal(
    formatCouponHeadline({
      discountType: 'percentage',
      discountValue: 50,
      maxDiscountInr: 500,
    }),
    '50% OFF (up to ₹500)',
  );
  assert.equal(
    formatCouponHeadline({ discountType: 'fixed', discountValue: 300 }),
    '₹300 OFF',
  );
});

test('formatCouponExpiryLabel handles valid and invalid dates', () => {
  assert.equal(formatCouponExpiryLabel(undefined), null);
  assert.equal(formatCouponExpiryLabel('not-a-date'), null);
  const label = formatCouponExpiryLabel('2026-12-31T12:00:00Z');
  assert.ok(label && label.startsWith('Valid till '));
});

test('formatAccessValidityLabel formats years and days cleanly', () => {
  assert.equal(formatAccessValidityLabel(0), 'Full course access');
  assert.equal(formatAccessValidityLabel(365), '1 Year validity');
  assert.equal(formatAccessValidityLabel(730), '2 Years validity');
  assert.equal(formatAccessValidityLabel(180), '180 days validity');
});

test('validateBillingDetails reports field errors and accepts valid inputs', () => {
  const invalid = validateBillingDetails({
    fullName: 'A',
    email: 'bad-email',
    mobile: '123',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.fullName);
  assert.ok(invalid.errors.email);
  assert.ok(invalid.errors.mobile);
  assert.equal(invalid.firstError, invalid.errors.fullName);

  const valid = validateBillingDetails({
    fullName: 'Aarav Sharma',
    email: 'aarav@example.com',
    mobile: '+91 98765 43210',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.firstError, undefined);
});

test('computeCheckoutSavingsBreakdown combines batch and coupon discounts safely', () => {
  const result = computeCheckoutSavingsBreakdown({
    hasCourseDiscount: true,
    originalCoursePrice: 2999,
    billOriginalAmount: 1999,
    couponDiscountAmount: 250,
  });
  assert.equal(result.mrpPrice, 2999);
  assert.equal(result.batchDiscountAmount, 1000);
  assert.equal(result.couponDiscountAmount, 250);
  assert.equal(result.totalDiscountAmount, 1250);

  const noDiscount = computeCheckoutSavingsBreakdown({
    hasCourseDiscount: false,
    originalCoursePrice: null,
    billOriginalAmount: 999,
    couponDiscountAmount: 0,
  });
  assert.equal(noDiscount.mrpPrice, 999);
  assert.equal(noDiscount.batchDiscountAmount, 0);
  assert.equal(noDiscount.totalDiscountAmount, 0);
});

test('getVerificationStepStates marks done, active, and pending stages accurately', () => {
  assert.deepEqual(getVerificationStepStates(0, 3), ['active', 'pending', 'pending']);
  assert.deepEqual(getVerificationStepStates(1, 3), ['done', 'active', 'pending']);
  assert.deepEqual(getVerificationStepStates(3, 3), ['done', 'done', 'done']);
});
