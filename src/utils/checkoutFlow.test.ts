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

test('formatInrAmount formats Indian numbering and guards invalid/zero inputs', () => {
  assert.equal(formatInrAmount(0), '0');
  assert.equal(formatInrAmount(-50), '0');
  assert.equal(formatInrAmount(Number.NaN), '0');
  assert.equal(formatInrAmount(2999), '2,999');
  assert.equal(formatInrAmount(125000), '1,25,000');
  assert.equal(formatInrAmount(199.5), '199.50');
});

test('formatAccessValidityLabel produces clear validity strings', () => {
  assert.equal(formatAccessValidityLabel(undefined), 'Lifetime Access');
  assert.equal(formatAccessValidityLabel(0), 'Lifetime Access');
  assert.equal(formatAccessValidityLabel(1), '1 Day Access');
  assert.equal(formatAccessValidityLabel(180), '180 Days Access');
});

test('computeCheckoutSavingsBreakdown calculates batch + coupon discounts accurately', () => {
  const result = computeCheckoutSavingsBreakdown({
    hasCourseDiscount: true,
    originalCoursePrice: 4599,
    billOriginalAmount: 2999,
    couponDiscountAmount: 300,
  });
  assert.deepEqual(result, {
    mrpPrice: 4599,
    batchDiscountAmount: 1600,
    couponDiscountAmount: 300,
    totalDiscountAmount: 1900,
  });
});

test('validateBillingDetails rejects invalid fields and accepts valid Indian student info', () => {
  const bad = validateBillingDetails({ fullName: 'A', email: 'bad', mobile: '123' });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.fullName);
  assert.ok(bad.errors.email);
  assert.ok(bad.errors.mobile);
  assert.ok(bad.firstError);

  const ok = validateBillingDetails({
    fullName: 'Aarav Sharma',
    email: 'aarav@example.com',
    mobile: '+91 9876543210',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, {});
});

test('formatCouponHeadline and formatCouponExpiryLabel format coupon labels cleanly', () => {
  assert.equal(
    formatCouponHeadline({ discountType: 'percentage', discountValue: 20, maxDiscountInr: 500 }),
    '20% OFF (up to ₹500)',
  );
  assert.equal(
    formatCouponHeadline({ discountType: 'fixed', discountValue: 250 }),
    'Flat ₹250 OFF',
  );
  assert.equal(formatCouponExpiryLabel(undefined), '');
  assert.equal(formatCouponExpiryLabel('2020-01-01T00:00:00Z'), 'Expired');
});

test('getVerificationStepStates returns done/active/pending transitions', () => {
  assert.deepEqual(getVerificationStepStates(0, 3), ['active', 'pending', 'pending']);
  assert.deepEqual(getVerificationStepStates(1, 3), ['done', 'active', 'pending']);
  assert.deepEqual(getVerificationStepStates(2, 3), ['done', 'done', 'active']);
  assert.deepEqual(getVerificationStepStates(3, 3), ['done', 'done', 'done']);
});
