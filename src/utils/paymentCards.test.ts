import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndPaginatePayments } from './paymentCards.ts';

function makeOrder(idx: number, overrides: Record<string, string> = {}) {
  return {
    orderCode: `ADY-${1000 + idx}`,
    status: idx % 3 === 0 ? 'REVIEW_REQUIRED' : 'VERIFIED',
    paymentReference: `REF-${idx}`,
    razorpayOrderId: `order_${idx}`,
    razorpayPaymentId: `pay_${idx}`,
    couponCode: idx === 2 ? 'WIN50' : '',
    billingEmail: `student${idx}@example.com`,
    billingMobile: `98765432${String(idx).padStart(2, '0')}`,
    studentMobile: '',
    studentName: `Student ${idx}`,
    studentTelegramId: `tg_${idx}`,
    courseName: idx % 2 === 0 ? 'CDS Viraat 2.0' : 'NDA Sankalp',
    ...overrides,
  };
}

test('filterAndPaginatePayments paginates strictly 15 cards per page by default', () => {
  const rows = Array.from({ length: 34 }, (_, i) => makeOrder(i + 1));

  const page1 = filterAndPaginatePayments(rows, { search: '', statusFilter: 'all', page: 1 });
  assert.equal(page1.items.length, 15);
  assert.equal(page1.filteredCount, 34);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.currentPage, 1);
  assert.equal(page1.startIndex, 1);
  assert.equal(page1.endIndex, 15);
  assert.equal(page1.items[0].orderCode, 'ADY-1001');

  const page3 = filterAndPaginatePayments(rows, { search: '', statusFilter: 'all', page: 3 });
  assert.equal(page3.items.length, 4);
  assert.equal(page3.startIndex, 31);
  assert.equal(page3.endIndex, 34);

  const clamped = filterAndPaginatePayments(rows, { search: '', statusFilter: 'all', page: 99 });
  assert.equal(clamped.currentPage, 3);
});

test('filterAndPaginatePayments filters by status, order code, razorpay pay_id, coupon, and student name', () => {
  const rows = Array.from({ length: 20 }, (_, i) => makeOrder(i + 1));

  const byCoupon = filterAndPaginatePayments(rows, { search: 'win50', statusFilter: 'all', page: 1 });
  assert.equal(byCoupon.filteredCount, 1);
  assert.equal(byCoupon.items[0].orderCode, 'ADY-1002');

  const byPayId = filterAndPaginatePayments(rows, { search: 'pay_14', statusFilter: 'all', page: 1 });
  assert.equal(byPayId.filteredCount, 1);
  assert.equal(byPayId.items[0].orderCode, 'ADY-1014');

  const byStatus = filterAndPaginatePayments(rows, { search: '', statusFilter: 'REVIEW_REQUIRED', page: 1 });
  assert.equal(byStatus.filteredCount, 6);
  assert.ok(byStatus.items.every((o) => o.status === 'REVIEW_REQUIRED'));

  const empty = filterAndPaginatePayments(rows, { search: 'nonexistent-xyz', statusFilter: 'all', page: 1 });
  assert.equal(empty.filteredCount, 0);
  assert.equal(empty.startIndex, 0);
  assert.equal(empty.endIndex, 0);
  assert.equal(empty.totalPages, 1);
});
