import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { adminApi, downloadProtectedPdf } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { useDebounce } from '../../hooks/useDebounce';
import { CustomSelect } from '../CustomSelect';
import { filterAndPaginatePayments } from '../../utils/paymentCards';
import {
  ADMIN_VISIBLE_PAYMENT_STATUSES,
  getPaymentStatusMeta,
  normalizePaymentStatus,
} from '../../utils/upiReconciliation';
import type { AdminHeaderOverride } from './AdminLayout';
import type { PaymentOrder } from '../../shared/types';

type TabKey = 'orders' | 'audit';

const PAGE_SIZE = 15;
const AUDIT_PAGE_SIZE = 25;

interface EnrichedPayment extends PaymentOrder {
  studentName: string;
  studentTelegramId: string;
  courseName: string;
}

interface PaymentOverview {
  pending: number;
  reviewRequired: number;
  verified: number;
  failed: number;
  totalReceived: number;
}

interface AuditLogRow {
  id: string;
  orderId: string;
  orderCode: string;
  paymentReference: string;
  studentName: string;
  courseName: string;
  action: string;
  actor: string;
  note: string;
  reason?: string;
  at: string;
}

function statusTextClass(status: string): string {
  const tone = getPaymentStatusMeta(status).tone;
  if (tone === 'success') return 'text-emerald-700 dark:text-emerald-400';
  if (tone === 'danger') return 'text-red-700 dark:text-red-400';
  if (tone === 'warning') return 'text-amber-700 dark:text-amber-300';
  if (tone === 'info') return 'text-sky-700 dark:text-sky-300';
  return 'text-slate-600 dark:text-slate-300';
}

function StatusGlyph({ status }: { status: string }) {
  const tone = getPaymentStatusMeta(status).tone;
  if (tone === 'success') return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />;
  if (tone === 'danger') return <XCircle className="w-3.5 h-3.5 shrink-0" />;
  if (tone === 'warning') return <AlertTriangle className="w-3.5 h-3.5 shrink-0" />;
  return <Clock className="w-3.5 h-3.5 shrink-0" />;
}

function formatInr(amount: number): string {
  const num = Number(amount || 0);
  return Number.isInteger(num)
    ? num.toLocaleString('en-IN')
    : num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function verificationSourceLabel(order: EnrichedPayment): string {
  if (order.paymentGateway === 'free') return 'Free Enrollment';
  if (order.paymentGateway === 'coupon_100') return '100% Coupon';
  if (order.matchMethod === 'razorpay_webhook') return 'Webhook';
  if (order.matchMethod === 'razorpay_api') return 'Razorpay API';
  if (order.matchMethod === 'razorpay_signature' || order.razorpaySignatureVerified) {
    return 'Signature + API';
  }
  if (order.matchMethod === 'manual_review') return 'Manual Review';
  if (order.paymentGateway === 'razorpay') return 'Razorpay';
  return 'Legacy';
}

function gatewayRefText(order: EnrichedPayment): string {
  if (order.razorpayPaymentId) return order.razorpayPaymentId;
  if (order.razorpayOrderId) return order.razorpayOrderId;
  if (order.paymentGateway === 'coupon_100' && order.couponCode) return `COUPON-${order.couponCode}`;
  if (order.paymentGateway === 'free') return 'FREE-ENROLLMENT';
  return order.utrReference || '—';
}

export function PaymentsView({
  refreshSignal,
  onHeaderChange,
}: {
  refreshSignal: number;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
}) {
  const [tab, setTab] = useState<TabKey>('orders');
  const [payments, setPayments] = useState<EnrichedPayment[]>([]);
  const [overview, setOverview] = useState<PaymentOverview>({
    pending: 0,
    reviewRequired: 0,
    verified: 0,
    failed: 0,
    totalReceived: 0,
  });
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 200);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);

  // Full-Screen Detail & Decision State
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;

  const selectedOrder = useMemo(
    () => (selectedOrderId ? payments.find((p) => p.id === selectedOrderId) || null : null),
    [selectedOrderId, payments],
  );

  const closeOrder = useCallback(() => {
    setSelectedOrderId(null);
    setDecisionReason('');
  }, []);

  // Sync top bar back button & Order ID heading with AdminLayout
  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (selectedOrder) {
      updateHeader({
        parent: 'Payment Management',
        title: selectedOrder.orderCode,
        onBack: closeOrder,
      });
    } else {
      updateHeader(null);
    }
  }, [selectedOrder, closeOrder]);

  useEffect(() => {
    return () => {
      onHeaderChangeRef.current?.(null);
    };
  }, []);

  useEffect(() => {
    if (!selectedOrder) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeOrder();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedOrder, closeOrder]);

  const loadAll = async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [payRes, logRes] = await Promise.all([
        adminApi.get<{
          payments: EnrichedPayment[];
          overview: PaymentOverview;
        }>('/api/admin/payments'),
        adminApi.get<{ logs: AuditLogRow[] }>('/api/admin/payments/audit-logs'),
      ]);
      setPayments(payRes.payments || []);
      setOverview(
        payRes.overview || {
          pending: 0,
          reviewRequired: 0,
          verified: 0,
          failed: 0,
          totalReceived: 0,
        },
      );
      setAuditLogs(logRes.logs || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load payment records.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadAll(false);
  }, [refreshSignal]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success('Copied to clipboard.');
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      toast.error('Unable to copy text.');
    }
  };

  const openOrder = (order: EnrichedPayment) => {
    setSelectedOrderId(order.id);
    setDecisionReason('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submitDecision = async (decision: 'VERIFIED' | 'REVIEW_REQUIRED' | 'FAILED') => {
    if (!selectedOrder) return;
    const reason = decisionReason.trim();
    if (!reason) {
      toast.error('Please enter a decision reason or audit note.');
      return;
    }
    setDeciding(true);
    try {
      await adminApi.post(`/api/admin/payments/${selectedOrder.id}/decision`, {
        decision,
        notes: reason,
        reason,
      });
      toast.success(`Order ${selectedOrder.orderCode} updated to ${getPaymentStatusMeta(decision).label}.`);
      setDecisionReason('');
      await loadAll(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update order status.');
    } finally {
      setDeciding(false);
    }
  };

  const handleDownloadReceipt = async (order: EnrichedPayment) => {
    try {
      await downloadProtectedPdf(
        `/api/admin/payments/${order.id}/receipt`,
        `${order.orderCode}_Receipt.pdf`,
        'admin',
      );
      toast.success(`Receipt downloaded for ${order.orderCode}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to download receipt.');
    }
  };

  const paginatedOrders = useMemo(
    () =>
      filterAndPaginatePayments(payments, {
        search: debouncedSearch,
        statusFilter,
        page,
        pageSize: PAGE_SIZE,
      }),
    [payments, debouncedSearch, statusFilter, page],
  );

  const paginatedAudit = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const filtered = !q
      ? auditLogs
      : auditLogs.filter(
          (l) =>
            l.orderCode.toLowerCase().includes(q) ||
            l.studentName.toLowerCase().includes(q) ||
            l.courseName.toLowerCase().includes(q) ||
            l.action.toLowerCase().includes(q) ||
            l.actor.toLowerCase().includes(q) ||
            (l.note || '').toLowerCase().includes(q),
        );
    const totalPages = Math.max(1, Math.ceil(filtered.length / AUDIT_PAGE_SIZE));
    const currentPage = Math.min(Math.max(1, auditPage), totalPages);
    const startOffset = (currentPage - 1) * AUDIT_PAGE_SIZE;
    const items = filtered.slice(startOffset, startOffset + AUDIT_PAGE_SIZE);
    return {
      items,
      filteredCount: filtered.length,
      totalPages,
      currentPage,
      startIndex: filtered.length === 0 ? 0 : startOffset + 1,
      endIndex: Math.min(filtered.length, startOffset + items.length),
    };
  }, [auditLogs, debouncedSearch, auditPage]);

  const statusOptions = useMemo(
    () => [
      { value: 'all', label: 'All Order Statuses' },
      ...ADMIN_VISIBLE_PAYMENT_STATUSES.map((s) => ({
        value: s,
        label: getPaymentStatusMeta(s).label,
      })),
    ],
    [],
  );

  const canManuallyVerify = (order: EnrichedPayment): boolean => {
    const norm = normalizePaymentStatus(order.status);
    if (
      norm === 'VERIFIED' ||
      norm === 'REFUNDED' ||
      norm === 'REFUND_APPROVED' ||
      norm === 'REFUND_PROCESSING'
    ) {
      return false;
    }
    if (order.paymentGateway === 'razorpay' && !order.razorpayPaymentId) {
      return false;
    }
    return true;
  };

  if (loading && payments.length === 0) {
    return <AppPreloader variant="admin_payments" fullScreen={false} message="Loading payment records..." />;
  }

  // ---- Full-Screen Payment Detail View (Order ID heading + Back button in AdminLayout header) ----
  if (selectedOrder) {
    const norm = normalizePaymentStatus(selectedOrder.status);
    const statusMeta = getPaymentStatusMeta(norm);
    const finalAmt = Number(selectedOrder.finalAmount ?? selectedOrder.expectedAmount ?? 0);
    const origAmt = Number(selectedOrder.originalAmount ?? selectedOrder.expectedAmount ?? finalAmt);
    const hasDiscount = Number(selectedOrder.discountAmount ?? 0) > 0 && origAmt > finalAmt;
    const eventTimestamp =
      selectedOrder.verificationTimestamp ||
      selectedOrder.verifiedAt ||
      selectedOrder.submittedAt ||
      selectedOrder.createdAt;

    return (
      <div className="space-y-5 animate-surface-enter">
        {/* Top Hero Summary Card */}
        <section className="rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className={`inline-flex items-center gap-1.5 font-semibold ${statusTextClass(norm)}`}>
                <StatusGlyph status={norm} />
                <span>{statusMeta.label}</span>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-outline-variant">·</span>
              <span className="font-mono text-slate-500 dark:text-outline tabular-nums">
                {verificationSourceLabel(selectedOrder)}
              </span>
              {selectedOrder.paymentMethod && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-outline-variant">·</span>
                  <span className="capitalize text-slate-600 dark:text-on-surface-variant">
                    {selectedOrder.paymentMethod}
                  </span>
                </>
              )}
            </div>

            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-on-surface truncate">
              {selectedOrder.courseName}
            </h2>

            <p className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{selectedOrder.studentName}</span>
              <span aria-hidden="true">·</span>
              <span>Ordered {formatDateTime(selectedOrder.createdAt)}</span>
              {eventTimestamp && eventTimestamp !== selectedOrder.createdAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Verified {formatDateTime(eventTimestamp)}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-3 shrink-0 pt-4 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-outline-variant">
            <div className="lg:text-right">
              <p className="font-mono text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-on-surface tabular-nums">
                ₹{formatInr(finalAmt)}
              </p>
              {hasDiscount && (
                <p className="text-xs font-mono text-slate-400 dark:text-outline line-through tabular-nums">
                  ₹{formatInr(origAmt)}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleDownloadReceipt(selectedOrder)}
              className="h-9 px-4 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF Receipt</span>
            </button>
          </div>
        </section>

        {/* Full-Screen 2-Column Detail Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Student & Enrollment + Bill Breakdown + Audit Timeline */}
          <div className="lg:col-span-7 space-y-5">
            {/* Student & Enrollment Details */}
            <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface flex items-center gap-2">
                <User className="w-4 h-4 text-[var(--brand-text)]" />
                <span>Student &amp; Enrollment Details</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-3 border-t border-slate-100 dark:border-outline-variant">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Student Name</p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5">
                    {selectedOrder.studentName}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Course Enrolled</p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5">
                    {selectedOrder.courseName}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Billing Email</p>
                  <p className="font-medium text-slate-900 dark:text-on-surface mt-0.5 break-all">
                    {selectedOrder.billingEmail || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Mobile Number</p>
                  <p className="font-mono text-slate-900 dark:text-on-surface mt-0.5 tabular-nums">
                    {selectedOrder.billingMobile || selectedOrder.studentMobile || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Telegram ID</p>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="font-mono text-slate-900 dark:text-on-surface tabular-nums">
                      {selectedOrder.studentTelegramId || '—'}
                    </span>
                    {selectedOrder.studentTelegramId && (
                      <button
                        type="button"
                        onClick={() => handleCopy('tg_id', selectedOrder.studentTelegramId)}
                        className="text-slate-400 hover:text-[var(--brand-text)] cursor-pointer"
                        aria-label="Copy Telegram ID"
                      >
                        {copiedKey === 'tg_id' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-outline">Order Created</p>
                  <p className="font-mono text-slate-900 dark:text-on-surface mt-0.5 tabular-nums">
                    {formatDateTime(selectedOrder.createdAt)}
                  </p>
                </div>
              </div>
            </section>

            {/* Bill Breakdown */}
            <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[var(--brand-text)]" />
                  <span>Course &amp; Bill Breakdown</span>
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-outline tabular-nums">
                  {selectedOrder.orderCode}
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-outline-variant text-xs">
                <div className="px-5 py-3 flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-outline">Course Fee (Original)</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-on-surface">
                    ₹{formatInr(origAmt)}
                  </span>
                </div>
                {Number(selectedOrder.discountAmount ?? 0) > 0 && (
                  <div className="px-5 py-3 flex items-center justify-between gap-3 text-emerald-700 dark:text-emerald-400">
                    <span>
                      Coupon Discount {selectedOrder.couponCode ? `(${selectedOrder.couponCode})` : ''}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      -₹{formatInr(selectedOrder.discountAmount || 0)}
                    </span>
                  </div>
                )}
                {Number(selectedOrder.taxAmount ?? 0) > 0 && (
                  <div className="px-5 py-3 flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-outline">
                      Tax ({selectedOrder.taxRatePercent ?? 0}%)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-on-surface">
                      ₹{formatInr(selectedOrder.taxAmount || 0)}
                    </span>
                  </div>
                )}
                <div className="px-5 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-surface-low/60">
                  <span className="font-bold text-slate-900 dark:text-on-surface">Total Paid</span>
                  <span className="font-mono text-base font-bold text-[var(--brand-text)] tabular-nums">
                    ₹{formatInr(finalAmt)}
                  </span>
                </div>
              </div>
            </section>

            {/* Audit Timeline */}
            <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--brand-text)]" />
                <span>Order Audit Timeline ({(selectedOrder.logs || []).length})</span>
              </h3>

              {(selectedOrder.logs || []).length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-outline pt-2 border-t border-slate-100 dark:border-outline-variant">
                  No events recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-outline-variant border-t border-slate-100 dark:border-outline-variant">
                  {[...(selectedOrder.logs || [])].reverse().map((log, idx) => (
                    <div key={log.id || idx} className="py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[var(--brand-text)]">
                          {log.action}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-outline tabular-nums">
                          {formatDateTime(log.at)}
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-on-surface-variant">
                        {log.reason || log.note}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-outline">
                        Actor: {log.actor}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Razorpay Verification & Review Controls */}
          <div className="lg:col-span-5 space-y-5">
            <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-3.5">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-text)]" />
                <span>Gateway &amp; Signature Verification</span>
              </h3>

              <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-outline-variant text-xs">
                <CopyFieldRow
                  label="Order Code"
                  value={selectedOrder.orderCode}
                  copied={copiedKey === 'order_code'}
                  onCopy={() => handleCopy('order_code', selectedOrder.orderCode)}
                />
                <CopyFieldRow
                  label="Razorpay Order ID"
                  value={selectedOrder.razorpayOrderId}
                  copied={copiedKey === 'rzp_order'}
                  onCopy={() =>
                    selectedOrder.razorpayOrderId &&
                    handleCopy('rzp_order', selectedOrder.razorpayOrderId)
                  }
                />
                <CopyFieldRow
                  label="Razorpay Payment ID"
                  value={selectedOrder.razorpayPaymentId}
                  copied={copiedKey === 'rzp_pay'}
                  onCopy={() =>
                    selectedOrder.razorpayPaymentId &&
                    handleCopy('rzp_pay', selectedOrder.razorpayPaymentId)
                  }
                />

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-outline-variant">
                  <span className="text-slate-500 dark:text-outline">HMAC Signature</span>
                  <span
                    className={`font-semibold inline-flex items-center gap-1 ${
                      selectedOrder.razorpaySignatureVerified
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-outline'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {selectedOrder.razorpaySignatureVerified ? 'Verified' : 'Not Recorded'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Payment Method</span>
                  <span className="font-medium capitalize text-slate-900 dark:text-on-surface">
                    {selectedOrder.paymentMethod || selectedOrder.paymentGateway || '—'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Verification Source</span>
                  <span className="font-medium text-slate-900 dark:text-on-surface">
                    {verificationSourceLabel(selectedOrder)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Verified Timestamp</span>
                  <span className="font-mono text-slate-700 dark:text-on-surface-variant tabular-nums">
                    {formatDateTime(
                      selectedOrder.verificationTimestamp || selectedOrder.verifiedAt,
                    )}
                  </span>
                </div>

                {selectedOrder.failureReason && (
                  <div className="pt-2.5 border-t border-slate-100 dark:border-outline-variant text-red-700 dark:text-red-400">
                    <span className="font-semibold">Failure / Review Note:</span>{' '}
                    {selectedOrder.failureReason}
                  </div>
                )}
              </div>
            </section>

            {/* Review & Verification Controls */}
            <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-5 space-y-3.5">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                Review &amp; Verification Controls
              </h3>

              {selectedOrder.paymentGateway === 'razorpay' && !selectedOrder.razorpayPaymentId && (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-[10px] p-3">
                  This Razorpay order has no captured payment ID, so manual verification is blocked for payment integrity.
                </p>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1.5">
                  Decision Reason / Audit Note (Required)
                </label>
                <textarea
                  rows={3}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Explain the review or verification decision for the audit log..."
                  className="w-full px-3 py-2.5 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {canManuallyVerify(selectedOrder) && (
                  <button
                    type="button"
                    disabled={deciding}
                    onClick={() => submitDecision('VERIFIED')}
                    className="h-9 px-3.5 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-55 cursor-pointer"
                  >
                    Mark Verified
                  </button>
                )}
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('REVIEW_REQUIRED')}
                  className="h-9 px-3.5 rounded-[10px] border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-55 cursor-pointer"
                >
                  Flag Review
                </button>
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('FAILED')}
                  className="h-9 px-3.5 rounded-[10px] border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-55 cursor-pointer"
                >
                  Mark Failed
                </button>
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ---- Main Payments List View (Cards Grid, 15 per page, No Redundant Page Heading) ----
  return (
    <div className="space-y-5 animate-surface-enter">
      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <KpiCard label="Pending" value={overview.pending} icon={Clock} tone="default" />
        <KpiCard
          label="Review Required"
          value={overview.reviewRequired}
          icon={AlertTriangle}
          tone="warning"
        />
        <KpiCard
          label="Verified Orders"
          value={overview.verified}
          icon={CheckCircle2}
          tone="success"
        />
        <KpiCard label="Failed" value={overview.failed} icon={X} tone="danger" />
        <KpiCard
          label="Total Collected"
          value={`₹${formatInr(overview.totalReceived)}`}
          icon={CreditCard}
          tone="brand"
          mono
          className="col-span-2 sm:col-span-1"
        />
      </div>

      {/* Search + Custom Filter + Tabs + Refresh Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Segmented Tabs */}
        <div className="inline-flex items-center p-1 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container self-start">
          {(
            [
              { key: 'orders', label: 'Orders', count: payments.length },
              { key: 'audit', label: 'Audit Logs', count: auditLogs.length },
            ] as const
          ).map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setTab(item.key);
                  setPage(1);
                  setAuditPage(1);
                }}
                className={`h-8 px-3.5 rounded-[9px] text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                    : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
                }`}
              >
                <span>{item.label}</span>
                <span className="font-mono text-[11px] opacity-80 tabular-nums">{item.count}</span>
              </button>
            );
          })}
        </div>

        {/* Search, Status Dropdown, Refresh */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 lg:max-w-2xl lg:justify-end">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label={tab === 'audit' ? 'Search audit logs' : 'Search payments'}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
                setAuditPage(1);
              }}
              placeholder={
                tab === 'audit'
                  ? 'Search order ID, student, course, actor...'
                  : 'Search order ID, student, course, pay_id, coupon...'
              }
              className="w-full h-10 pl-10 pr-8 text-xs rounded-[11px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                  setAuditPage(1);
                }}
                aria-label="Clear search"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {tab === 'orders' && (
            <div className="sm:w-52 shrink-0">
              <CustomSelect
                size="sm"
                value={statusFilter}
                onChange={(val) => {
                  setStatusFilter(val);
                  setPage(1);
                }}
                options={statusOptions}
                ariaLabel="Filter by payment status"
                buttonClassName="h-10 rounded-[11px] border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container"
              />
            </div>
          )}

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadAll(true)}
            className="h-10 px-3.5 rounded-[11px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface inline-flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Purchase Cards Grid (15 cards per page) */}
      {tab === 'orders' && (
        <>
          {paginatedOrders.items.length === 0 ? (
            <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
              <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                No matching payment records found
              </p>
              <p className="text-xs text-slate-500 dark:text-outline">
                {search || statusFilter !== 'all'
                  ? 'Try clearing your search or status filter.'
                  : 'Verified and gateway-received student enrollments will appear here.'}
              </p>
              {(search || statusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                    setPage(1);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                >
                  Clear search &amp; filter
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {paginatedOrders.items.map((p) => {
                const norm = normalizePaymentStatus(p.status);
                const statusMeta = getPaymentStatusMeta(norm);
                const finalAmt = Number(p.finalAmount ?? p.expectedAmount ?? 0);
                const origAmt = Number(p.originalAmount ?? p.expectedAmount ?? finalAmt);
                const hasDiscount = Number(p.discountAmount ?? 0) > 0 && origAmt > finalAmt;
                const displayIso =
                  p.verificationTimestamp || p.verifiedAt || p.submittedAt || p.createdAt;
                const dateLabel = formatShortDate(displayIso);
                const timeLabel = formatShortTime(displayIso);
                const methodText = p.paymentMethod
                  ? p.paymentMethod.toUpperCase()
                  : verificationSourceLabel(p);

                return (
                  <article
                    key={p.id}
                    className="rounded-[15px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 flex flex-col justify-between gap-3.5 hover:border-[var(--brand-border)] transition-colors duration-[120ms]"
                  >
                    {/* Header: Order ID + Unboxed Status */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-on-surface truncate">
                        {p.orderCode}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${statusTextClass(
                          norm,
                        )}`}
                      >
                        <StatusGlyph status={norm} />
                        <span>{statusMeta.label}</span>
                      </span>
                    </div>

                    {/* Student & Course Identity */}
                    <div className="min-w-0 space-y-0.5">
                      <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface truncate">
                        {p.studentName}
                      </h3>
                      <p className="text-xs font-medium text-slate-600 dark:text-on-surface-variant truncate">
                        {p.courseName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-outline font-mono truncate">
                        {gatewayRefText(p)}
                      </p>
                    </div>

                    {/* Compact Purchase Metadata Grid */}
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/80 text-xs">
                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500 dark:text-outline">Amount</p>
                        <p className="font-mono font-bold text-slate-900 dark:text-on-surface tabular-nums mt-0.5 truncate">
                          ₹{formatInr(finalAmt)}
                        </p>
                        {hasDiscount && (
                          <p className="font-mono text-[10px] text-slate-400 line-through tabular-nums">
                            ₹{formatInr(origAmt)}
                          </p>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500 dark:text-outline">Date &amp; Time</p>
                        <p className="font-mono font-semibold text-slate-800 dark:text-on-surface tabular-nums mt-0.5 truncate">
                          {dateLabel}
                        </p>
                        {timeLabel && (
                          <p className="font-mono text-[10px] text-slate-500 dark:text-outline tabular-nums">
                            {timeLabel}
                          </p>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-[10px] text-slate-500 dark:text-outline">Method</p>
                        <p className="font-medium text-slate-800 dark:text-on-surface capitalize mt-0.5 truncate">
                          {methodText}
                        </p>
                        {p.couponCode && (
                          <p className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 truncate inline-flex items-center gap-0.5 max-w-full">
                            <Tag className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{p.couponCode}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions Footer */}
                    <div className="pt-3 border-t border-slate-100 dark:border-outline-variant flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openOrder(p)}
                        className="flex-1 h-9 px-3 rounded-[10px] bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)] text-[var(--brand-text)] hover:text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-[120ms] cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>View Details</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadReceipt(p)}
                        aria-label={`Download receipt for ${p.orderCode}`}
                        className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Bottom Pagination Bar (15 cards per page) */}
          <PaginationBar
            startIndex={paginatedOrders.startIndex}
            endIndex={paginatedOrders.endIndex}
            filteredCount={paginatedOrders.filteredCount}
            currentPage={paginatedOrders.currentPage}
            totalPages={paginatedOrders.totalPages}
            unitSingular="payment"
            unitPlural="payments"
            onPageChange={setPage}
          />
        </>
      )}

      {/* Audit Logs Tab */}
      {tab === 'audit' && (
        <>
          <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[760px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Order</th>
                    <th className="py-3 px-4">Student &amp; Course</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Note / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-outline-variant text-xs">
                  {paginatedAudit.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-12 px-4 text-center text-slate-500 dark:text-outline"
                      >
                        No audit log entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    paginatedAudit.items.map((row) => (
                      <tr
                        key={row.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-surface-high/30"
                      >
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-outline tabular-nums">
                          {formatDateTime(row.at)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono font-semibold text-slate-900 dark:text-on-surface">
                          {row.orderCode}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-800 dark:text-on-surface">
                            {row.studentName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-outline truncate max-w-[180px]">
                            {row.courseName}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] font-semibold text-[var(--brand-text)]">
                          {row.action}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-on-surface-variant">
                          {row.actor}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-on-surface-variant max-w-[280px]">
                          {row.reason || row.note || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <PaginationBar
            startIndex={paginatedAudit.startIndex}
            endIndex={paginatedAudit.endIndex}
            filteredCount={paginatedAudit.filteredCount}
            currentPage={paginatedAudit.currentPage}
            totalPages={paginatedAudit.totalPages}
            unitSingular="entry"
            unitPlural="entries"
            onPageChange={setAuditPage}
          />
        </>
      )}
    </div>
  );
}

function PaginationBar({
  startIndex,
  endIndex,
  filteredCount,
  currentPage,
  totalPages,
  unitSingular,
  unitPlural,
  onPageChange,
}: {
  startIndex: number;
  endIndex: number;
  filteredCount: number;
  currentPage: number;
  totalPages: number;
  unitSingular: string;
  unitPlural: string;
  onPageChange: (nextPage: number) => void;
}) {
  if (filteredCount <= 0) return null;
  return (
    <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200/80 dark:border-outline-variant">
      <p className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums">
        Showing {startIndex}–{endIndex} of {filteredCount}{' '}
        {filteredCount === 1 ? unitSingular : unitPlural}
      </p>

      <div className="flex items-center gap-1.5 self-start sm:self-auto">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          className="inline-flex items-center gap-1 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Previous</span>
        </button>

        <div className="flex items-center gap-1">
          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter(
              (num) =>
                num === 1 || num === totalPages || Math.abs(num - currentPage) <= 1,
            )
            .map((num, idx, arr) => {
              const prevNum = arr[idx - 1];
              const showGap = prevNum && num - prevNum > 1;
              const isCurrent = num === currentPage;
              return (
                <span key={num} className="inline-flex items-center gap-1">
                  {showGap && (
                    <span className="px-1.5 text-xs text-slate-400 dark:text-outline">
                      ...
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onPageChange(num)}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={`h-9 min-w-9 px-2.5 rounded-[10px] text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                    }`}
                  >
                    {num}
                  </button>
                </span>
              );
            })}
        </div>

        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          className="inline-flex items-center gap-1 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  tone,
  mono,
  className = '',
}: {
  label: string;
  value: string | number;
  icon: typeof Clock;
  tone: 'default' | 'warning' | 'success' | 'danger' | 'brand';
  mono?: boolean;
  className?: string;
}) {
  const toneIconClass =
    tone === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'danger'
        ? 'text-red-600 dark:text-red-400'
        : tone === 'warning'
          ? 'text-amber-700 dark:text-amber-300'
          : tone === 'brand'
            ? 'text-[var(--brand-text)]'
            : 'text-slate-500 dark:text-outline';

  return (
    <div
      className={`rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-3.5 sm:p-4 space-y-1.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500 dark:text-outline truncate">
          {label}
        </span>
        <Icon className={`w-4 h-4 shrink-0 ${toneIconClass}`} />
      </div>
      <p
        className={`text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-on-surface tabular-nums truncate ${
          mono ? 'font-mono' : 'font-display'
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function CopyFieldRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value?: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-slate-500 dark:text-outline shrink-0">{label}</span>
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-mono font-semibold text-slate-900 dark:text-on-surface truncate">
          {value || '—'}
        </span>
        {value && (
          <button
            type="button"
            onClick={onCopy}
            className="shrink-0 text-slate-400 hover:text-[var(--brand-text)] cursor-pointer"
            aria-label={`Copy ${label}`}
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
