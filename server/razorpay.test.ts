import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayPaymentMatchesOrder,
  verifyRazorpayWebhookSignature,
} from './razorpay.ts';
import type { PaymentOrder } from '../src/shared/types.ts';

function hmacHex(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

const dummyOrder: PaymentOrder = {
  id: 'pay-test-1',
  orderCode: 'AA-2026-10001',
  studentId: 'stu-1',
  courseId: 'course-1',
  expectedAmount: 800,
  finalAmount: 800,
  currency: 'INR',
  razorpayOrderId: 'order_ABC123',
  status: 'WAITING_FOR_PAYMENT',
  utrReference: '',
  screenshotUrl: '',
  reviewerNotes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  logs: [],
};

test('verifyRazorpayCheckoutSignature accepts valid HMAC and rejects tampered payloads', () => {
  const secret = 'test_secret_key_123';
  const orderId = 'order_ABC123';
  const paymentId = 'pay_XYZ789';
  const validSig = hmacHex(`${orderId}|${paymentId}`, secret);

  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: validSig,
      keySecret: secret,
    }),
    true,
  );

  // Tampered payment ID
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: 'pay_TAMPERED',
      razorpaySignature: validSig,
      keySecret: secret,
    }),
    false,
  );

  // Wrong secret
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: validSig,
      keySecret: 'wrong_secret',
    }),
    false,
  );
});

test('verifyRazorpayWebhookSignature accepts valid webhook HMAC and rejects tampering', () => {
  const secret = 'whsec_test_456';
  const rawBody = JSON.stringify({ event: 'payment.captured', id: 'evt_1' });
  const sig = hmacHex(rawBody, secret);

  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody + ' ', sig, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, 'deadbeef', secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, undefined, secret), false);
});

test('verifyRazorpayPaymentMatchesOrder enforces exact order ID, amount, and INR currency', () => {
  const validPayment = {
    id: 'pay_1',
    entity: 'payment',
    amount: 80000,
    currency: 'INR',
    status: 'captured',
    order_id: 'order_ABC123',
  };
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: validPayment,
      expectedAmountPaise: 80000,
    }).ok,
    true,
  );

  // Amount mismatch
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, amount: 79900 },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Currency mismatch
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, currency: 'USD' },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Order ID mismatch
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, order_id: 'order_OTHER' },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
});
