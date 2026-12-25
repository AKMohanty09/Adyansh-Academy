import { normalizePaymentStatus } from './upiReconciliation';
import type { PaymentOrder } from '../shared/types';

export interface PaymentCardFilterOptions {
  search: string;
  statusFilter: string;
  page: number;
  pageSize?: number;
}

export interface PaginatedPaymentsResult<T> {
  items: T[];
  filteredCount: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function filterAndPaginatePayments<
  T extends Pick<
    PaymentOrder,
    | 'orderCode'
    | 'paymentReference'
    | 'razorpayOrderId'
    | 'razorpayPaymentId'
    | 'couponCode'
    | 'billingEmail'
    | 'billingMobile'
    | 'studentMobile'
  > & {
    status: PaymentOrder['status'] | string;
    studentName?: string;
    studentTelegramId?: string;
    courseName?: string;
  },
>(payments: T[], options: PaymentCardFilterOptions): PaginatedPaymentsResult<T> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? 15));
  const q = options.search.trim().toLowerCase();
  const statusFilter = options.statusFilter || 'all';

  const filtered = payments.filter((p) => {
    const norm = normalizePaymentStatus(p.status);
    if (statusFilter !== 'all' && norm !== statusFilter) return false;
    if (!q) return true;
    return (
      p.orderCode.toLowerCase().includes(q) ||
      (p.paymentReference || '').toLowerCase().includes(q) ||
      (p.razorpayOrderId || '').toLowerCase().includes(q) ||
      (p.razorpayPaymentId || '').toLowerCase().includes(q) ||
      (p.couponCode || '').toLowerCase().includes(q) ||
      (p.studentName || '').toLowerCase().includes(q) ||
      (p.studentTelegramId || '').toLowerCase().includes(q) ||
      (p.billingEmail || '').toLowerCase().includes(q) ||
      (p.billingMobile || p.studentMobile || '').toLowerCase().includes(q) ||
      (p.courseName || '').toLowerCase().includes(q)
    );
  });

  const filteredCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const currentPage = Math.min(Math.max(1, Math.floor(options.page) || 1), totalPages);
  const startOffset = (currentPage - 1) * pageSize;
  const items = filtered.slice(startOffset, startOffset + pageSize);

  return {
    items,
    filteredCount,
    totalPages,
    currentPage,
    startIndex: filteredCount === 0 ? 0 : startOffset + 1,
    endIndex: Math.min(filteredCount, startOffset + items.length),
  };
}
