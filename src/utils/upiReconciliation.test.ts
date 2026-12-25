import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiPaymentUri,
  isAdminVisiblePayment,
  normalizePaymentStatus,
  parseBankStatementCsv,
  reconcileBankTransactions,
  extractTextBankTransactions,
} from './upiReconciliation.ts';
import type { PaymentOrder } from '../shared/types.ts';

function makeOrder(overrides: Partial<PaymentOrder> = {}): PaymentOrder {
  return {
    id: overrides.id || 'ord_1',
    orderCode: overrides.orderCode || 'ADY-1001',
    paymentReference: overrides.paymentReference || 'ADYREF-1001-ABCD',
    studentId: overrides.studentId || 'stu_1',
    courseId: overrides.courseId || 'crs_1',
    expectedAmount: overrides.expectedAmount ?? 999,
    status: overrides.status || 'UNDER_VERIFICATION',
    utrReference: overrides.utrReference || '',
    screenshotUrl: '',
    payerUpiId: overrides.payerUpiId || '',
    studentMobile: overrides.studentMobile || '',
    paidDate: overrides.paidDate || '2026-12-20',
    reviewerNotes: '',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:05:00.000Z',
    logs: [],
    ...overrides,
  };
}

test('normalizePaymentStatus maps legacy and canonical statuses cleanly', () => {
  assert.equal(normalizePaymentStatus('awaiting_payment'), 'INITIATED');
  assert.equal(normalizePaymentStatus('created'), 'INITIATED');
  assert.equal(normalizePaymentStatus('pending'), 'WAITING_FOR_PAYMENT');
  assert.equal(normalizePaymentStatus('submitted'), 'UNDER_VERIFICATION');
  assert.equal(normalizePaymentStatus('approved'), 'VERIFIED');
  assert.equal(normalizePaymentStatus('manual_review'), 'REVIEW_REQUIRED');
  assert.equal(normalizePaymentStatus('rejected'), 'FAILED');
  assert.equal(normalizePaymentStatus('REFUND_REQUESTED'), 'REFUND_REQUESTED');
});

test('buildUpiPaymentUri encodes payee, amount, ref, and note properly', () => {
  const uri = buildUpiPaymentUri({
    upiId: 'adyansh@okaxis',
    merchantName: 'Adyansh Academy',
    amountInr: 499,
    paymentReference: 'ADYREF-1001-XYZ9',
    orderCode: 'ADY-1001',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.ok(uri.includes('pa=adyansh%40okaxis'));
  assert.ok(uri.includes('pn=Adyansh%20Academy'));
  assert.ok(uri.includes('am=499.00'));
  assert.ok(uri.includes('cu=INR'));
  assert.ok(uri.includes('tr=ADYREF-1001-XYZ9'));
});

test('parseBankStatementCsv keeps credit rows only and extracts UTR + payment ref', () => {
  const csv = [
    'Txn Date,Narration,Ref No,Debit,Credit,Balance',
    '20/12/2026,"UPI/CR/435612345678/rohit@oksbi/ADYREF-1001-ABCD",435612345678,,999.00,15000.00',
    '20/12/2026,"UPI/DR/999888777666/vendor@ybl/rent",999888777666,5000.00,,10000.00',
    '21/12/2026,"Opening Balance",,,0.00,10000.00',
  ].join('\n');

  const parsed = parseBankStatementCsv(csv);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.skippedDebits, 1);
  assert.equal(parsed.rows[0].amountInr, 999);
  assert.equal(parsed.rows[0].utr, '435612345678');
  assert.equal(parsed.rows[0].paymentReference, 'ADYREF-1001-ABCD');
  assert.equal(parsed.rows[0].payerUpiId, 'rohit@oksbi');
  assert.equal(parsed.rows[0].txDate, '2026-12-20');
});

test('reconcileBankTransactions enforces 3-level duplicate protection and priority matching', () => {
  const csv = [
    'Date,Description,UTR,Credit,Debit',
    '20/12/2026,"UPI/CR/111222333444/rohit@oksbi",111222333444,999.00,',
    '20/12/2026,"UPI/CR/555666777888/ADYREF-2002-WXYZ",555666777888,1499.00,',
    '20/12/2026,"UPI/CR/999000111222/unknown@ybl",999000111222,999.00,',
  ].join('\n');
  const parsed = parseBankStatementCsv(csv);
  const orders = [
    makeOrder({ id: 'o1', orderCode: 'ADY-1001', utrReference: '111222333444', expectedAmount: 999 }),
    makeOrder({
      id: 'o2',
      orderCode: 'ADY-2002',
      paymentReference: 'ADYREF-2002-WXYZ',
      utrReference: '',
      expectedAmount: 1499,
    }),
    makeOrder({
      id: 'o3',
      orderCode: 'ADY-3003',
      paymentReference: 'ADYREF-3003-QWER',
      utrReference: '',
      expectedAmount: 999,
    }),
  ];

  let seq = 0;
  const r1 = reconcileBankTransactions({
    statementId: 'stmt_1',
    statementHash: 'hash_1',
    incomingRows: parsed.rows,
    existingStatementHashes: new Set(),
    existingTxFingerprints: new Set(),
    existingTxUtrs: new Set(),
    orders,
    makeId: () => `tx_${++seq}`,
    nowIso: '2026-12-20T12:00:00.000Z',
  });

  assert.equal(r1.statementDuplicate, false);
  assert.equal(r1.summary.matchedCount, 2);
  assert.equal(r1.summary.unmatchedCount, 1);
  assert.equal(r1.actions[0].matchMethod, 'exact_utr_amount');
  assert.equal(r1.actions[1].matchMethod, 'exact_reference_amount');

  // Re-uploading the EXACT SAME statement triggers Level 1 dedup
  const r2 = reconcileBankTransactions({
    statementId: 'stmt_2',
    statementHash: 'hash_1',
    incomingRows: parsed.rows,
    existingStatementHashes: new Set(['hash_1']),
    existingTxFingerprints: new Set(r1.importedTransactions.map((t) => t.transactionFingerprint)),
    existingTxUtrs: new Set(r1.importedTransactions.map((t) => t.utrReference)),
    orders,
    makeId: () => `tx_${++seq}`,
    nowIso: '2026-12-20T13:00:00.000Z',
  });
  assert.equal(r2.statementDuplicate, true);
  assert.equal(r2.summary.newlyImported, 0);

  // Overlapping statement with NEW hash skips already imported UTRs (Level 2)
  const r3 = reconcileBankTransactions({
    statementId: 'stmt_3',
    statementHash: 'hash_2',
    incomingRows: parsed.rows,
    existingStatementHashes: new Set(['hash_1']),
    existingTxFingerprints: new Set(r1.importedTransactions.map((t) => t.transactionFingerprint)),
    existingTxUtrs: new Set(r1.importedTransactions.map((t) => t.utrReference)),
    orders,
    makeId: () => `tx_${++seq}`,
    nowIso: '2026-12-20T14:00:00.000Z',
  });
  assert.equal(r3.statementDuplicate, false);
  assert.equal(r3.summary.newlyImported, 0);
  assert.equal(r3.summary.skippedDuplicateTransactions, 3);
});

test('reconcileBankTransactions sends UTR amount mismatch to REVIEW_REQUIRED', () => {
  const rows = parseBankStatementCsv(
    'Date,Narration,UTR,Credit,Debit\n20/12/2026,UPI/CR/444555666777,444555666777,800.00,'
  ).rows;
  const orders = [makeOrder({ id: 'o_mismatch', utrReference: '444555666777', expectedAmount: 999 })];

  const res = reconcileBankTransactions({
    statementId: 'stmt_m',
    statementHash: 'hash_m',
    incomingRows: rows,
    existingStatementHashes: new Set(),
    existingTxFingerprints: new Set(),
    existingTxUtrs: new Set(),
    orders,
    makeId: () => 'tx_m',
    nowIso: '2026-12-20T12:00:00.000Z',
  });

  assert.equal(res.summary.matchedCount, 0);
  assert.equal(res.summary.reviewRequiredCount, 1);
  assert.equal(res.actions[0].action, 'review_required');
});

test('extractTextBankTransactions parses PDF text credit lines', () => {
  const raw = [
    '20-12-2026 UPI/CR/123456789012/amit@paytm/ADYREF-9001-ZZAA 499.00 CR',
    '20-12-2026 UPI/DR/987654321098/shop@ybl 250.00 DR',
  ].join('\n');
  const parsed = extractTextBankTransactions(raw);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].utr, '123456789012');
  assert.equal(parsed.rows[0].amountInr, 499);
  assert.equal(parsed.skippedDebits, 1);
});

test('isAdminVisiblePayment hides unverified pre-checkout drafts and shows verified or Razorpay-received payments', () => {
  // Pre-verification drafts created when sliding "Slide to Pay" must stay hidden
  assert.equal(
    isAdminVisiblePayment({ status: 'WAITING_FOR_PAYMENT', paymentGateway: 'razorpay' }),
    false,
  );
  assert.equal(
    isAdminVisiblePayment({ status: 'INITIATED', paymentGateway: 'razorpay' }),
    false,
  );
  assert.equal(
    isAdminVisiblePayment({ status: 'WAITING_FOR_PAYMENT', paymentGateway: 'razorpay', razorpayPaymentId: 'pay_AbC123' }),
    false,
  );
  // Razorpay orders without a real pay_* ID should not appear in admin even if pending/failed
  assert.equal(
    isAdminVisiblePayment({ status: 'UNDER_VERIFICATION', paymentGateway: 'razorpay', razorpayPaymentId: '' }),
    false,
  );
  assert.equal(
    isAdminVisiblePayment({ status: 'FAILED', paymentGateway: 'razorpay' }),
    false,
  );
  // Verified Razorpay payment and refund lifecycle must appear
  assert.equal(
    isAdminVisiblePayment({ status: 'VERIFIED', paymentGateway: 'razorpay', razorpayPaymentId: 'pay_Pz9kL4mNq82' }),
    true,
  );
  assert.equal(
    isAdminVisiblePayment({ status: 'REFUND_REQUESTED', paymentGateway: 'razorpay', razorpayPaymentId: 'pay_Pz9kL4mNq82' }),
    true,
  );
  // Real Razorpay payment ID awaiting capture or under review must appear for reconciliation
  assert.equal(
    isAdminVisiblePayment({ status: 'UNDER_VERIFICATION', paymentGateway: 'razorpay', razorpayPaymentId: 'pay_Pz9kL4mNq82' }),
    true,
  );
  assert.equal(
    isAdminVisiblePayment({ status: 'REVIEW_REQUIRED', paymentGateway: 'razorpay', razorpayPaymentId: 'pay_Pz9kL4mNq82' }),
    true,
  );
  // Free / 100% coupon confirmed orders appear only when VERIFIED
  assert.equal(isAdminVisiblePayment({ status: 'VERIFIED', paymentGateway: 'coupon_100' }), true);
  assert.equal(isAdminVisiblePayment({ status: 'FAILED', paymentGateway: 'coupon_100' }), false);
});
