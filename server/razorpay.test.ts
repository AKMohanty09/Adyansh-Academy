import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  MAX_WEBHOOK_EVENT_HISTORY,
  RAZORPAY_ORDER_TTL_MS,
  findOrderUsingRazorpayPaymentId,
  isRazorpayOrderExpired,
  isRazorpayPaymentCaptured,
  isRefundOrLockedOrderStatus,
  recordProcessedWebhookEvent,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayPaymentMatchesOrder,
  verifyRazorpayWebhookSignature,
} from './razorpay.ts';
import { reconcileBankTransactions } from '../src/utils/upiReconciliation.ts';
import type { PaymentOrder } from '../src/shared/types.ts';

function hmacHex(payload: string | Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

const dummyOrder: PaymentOrder = {
  id: 'pay-test-1',
  orderCode: 'AA-2026-10001',
  studentId: 'stu-1',
  courseId: 'course-1',
  expectedAmount: 800,
  finalAmount: 800,
  currency: 'INR',
  paymentGateway: 'razorpay',
  razorpayOrderId: 'order_ABC123',
  status: 'WAITING_FOR_PAYMENT',
  utrReference: '',
  screenshotUrl: '',
  reviewerNotes: '',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  logs: [],
};

test('verifyRazorpayCheckoutSignature accepts valid HMAC and rejects fake, missing, malformed, or tampered payloads', () => {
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

  // Tampered order ID
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: 'order_OTHER99',
      razorpayPaymentId: paymentId,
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

  // Missing / malformed signature or IDs
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: 'not-a-hex-sig',
      keySecret: secret,
    }),
    false,
  );
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: 'bad_id',
      razorpayPaymentId: paymentId,
      razorpaySignature: validSig,
      keySecret: secret,
    }),
    false,
  );
  assert.equal(
    verifyRazorpayCheckoutSignature({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: validSig,
      keySecret: '',
    }),
    false,
  );
});

test('verifyRazorpayWebhookSignature verifies exact raw body bytes and rejects tampering', () => {
  const secret = 'whsec_test_456';
  const rawBody = Buffer.from(JSON.stringify({ event: 'payment.captured', id: 'evt_1' }), 'utf8');
  const sig = hmacHex(rawBody, secret);

  assert.equal(verifyRazorpayWebhookSignature(rawBody, sig, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody.toString('utf8'), sig, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.concat([rawBody, Buffer.from(' ')]), sig, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, 'deadbeef', secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, undefined, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.alloc(0), sig, secret), false);
});

test('isRazorpayPaymentCaptured ONLY accepts status=captured with captured!=false', () => {
  const base = {
    id: 'pay_CAP123',
    entity: 'payment',
    amount: 80000,
    currency: 'INR',
    order_id: 'order_ABC123',
  };

  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'captured', captured: true }), true);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'captured' }), true);

  // Must reject non-captured states and explicit captured: false
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'authorized', captured: false }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'authorized' }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'created' }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'failed' }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'refunded' }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, status: 'captured', captured: false }), false);
  assert.equal(isRazorpayPaymentCaptured({ ...base, id: 'invalid', status: 'captured' }), false);
  assert.equal(isRazorpayPaymentCaptured(null), false);
});

test('verifyRazorpayPaymentMatchesOrder enforces non-empty exact order ID, integer paise amount, and INR currency', () => {
  const validPayment = {
    id: 'pay_Valid1',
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

  // Missing DB order ID must be rejected (no bypass!)
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: { ...dummyOrder, razorpayOrderId: undefined },
      payment: validPayment,
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Missing payment order_id must be rejected (no bypass!)
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, order_id: null },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Mismatched order ID
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, order_id: 'order_OTHER' },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Amount mismatches (underpaid, overpaid, zero, negative, non-integer)
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, amount: 79900 },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, amount: 80100 },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, amount: 0 },
      expectedAmountPaise: 0,
    }).ok,
    false,
  );
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, amount: 80000.5 },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );

  // Currency mismatch or missing
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, currency: 'USD' },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: dummyOrder,
      payment: { ...validPayment, currency: '' },
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
  assert.equal(
    verifyRazorpayPaymentMatchesOrder({
      order: { ...dummyOrder, currency: 'USD' },
      payment: validPayment,
      expectedAmountPaise: 80000,
    }).ok,
    false,
  );
});

test('findOrderUsingRazorpayPaymentId prevents cross-order replay of a captured payment ID', () => {
  const existing: PaymentOrder[] = [
    { ...dummyOrder, id: 'pay-order-A', orderCode: 'AA-1', razorpayPaymentId: 'pay_USED123' },
    { ...dummyOrder, id: 'pay-order-B', orderCode: 'AA-2', razorpayPaymentId: undefined },
  ];

  // Same payment ID attempted on Order B -> detected!
  const dup = findOrderUsingRazorpayPaymentId(existing, 'pay_USED123', 'pay-order-B');
  assert.equal(dup?.id, 'pay-order-A');

  // Same order checking its own payment ID -> allowed
  assert.equal(findOrderUsingRazorpayPaymentId(existing, 'pay_USED123', 'pay-order-A'), undefined);

  // Fresh payment ID -> allowed
  assert.equal(findOrderUsingRazorpayPaymentId(existing, 'pay_FRESH999', 'pay-order-B'), undefined);
});

test('isRazorpayOrderExpired and isRefundOrLockedOrderStatus enforce lifecycle guards', () => {
  const now = Date.now();
  assert.equal(isRazorpayOrderExpired({ createdAt: new Date(now - 60_000).toISOString() }, now), false);
  assert.equal(isRazorpayOrderExpired({ createdAt: new Date(now - RAZORPAY_ORDER_TTL_MS - 1000).toISOString() }, now), true);
  assert.equal(isRazorpayOrderExpired({ createdAt: 'not-a-date' }, now), true);

  assert.equal(isRefundOrLockedOrderStatus('REFUNDED'), true);
  assert.equal(isRefundOrLockedOrderStatus('REFUND_APPROVED'), true);
  assert.equal(isRefundOrLockedOrderStatus('REFUND_PROCESSING'), true);
  assert.equal(isRefundOrLockedOrderStatus('WAITING_FOR_PAYMENT'), false);
  assert.equal(isRefundOrLockedOrderStatus('UNDER_VERIFICATION'), false);
});

test('recordProcessedWebhookEvent deduplicates idempotently and bounds history length', () => {
  const db = { processedWebhookEvents: [] as string[] };
  recordProcessedWebhookEvent(db, 'evt_1');
  recordProcessedWebhookEvent(db, 'evt_1');
  assert.equal(db.processedWebhookEvents.length, 1);

  for (let i = 0; i < MAX_WEBHOOK_EVENT_HISTORY + 50; i++) {
    recordProcessedWebhookEvent(db, `evt_bulk_${i}`);
  }
  assert.equal(db.processedWebhookEvents.length, MAX_WEBHOOK_EVENT_HISTORY);
});

test('legacy bank statement reconciliation never matches Razorpay orders', () => {
  const recon = reconcileBankTransactions({
    statementId: 'stmt-1',
    statementHash: 'hash-1',
    incomingRows: [
      {
        txDate: '2026-01-01',
        txTime: '12:00',
        amountInr: 800,
        direction: 'credit',
        narration: 'UPI AA-2026-10001',
        utr: '123456789012',
        paymentReference: 'AA-2026-10001',
        payerUpiId: 'student@upi',
        rawRowText: '2026-01-01,12:00,UPI AA-2026-10001,800,CR',
        fingerprint: 'fp-1',
      },
    ],
    existingStatementHashes: new Set(),
    existingTxFingerprints: new Set(),
    existingTxUtrs: new Set(),
    orders: [{ ...dummyOrder, paymentGateway: 'razorpay', paymentReference: 'AA-2026-10001' }],
    makeId: () => 'btx-1',
    nowIso: '2026-01-01T12:00:00.000Z',
  });
  assert.equal(recon.summary.matchedCount, 0);
  assert.equal(recon.summary.unmatchedCount, 1);
});
