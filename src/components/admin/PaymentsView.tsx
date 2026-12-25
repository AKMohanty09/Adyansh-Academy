import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { adminApi, downloadProtectedPdf } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import {
  CANONICAL_PAYMENT_STATUSES,
  getPaymentStatusMeta,
  normalizePaymentStatus,
} from '../../utils/upiReconciliation';
import type { PaymentOrder } from '../../shared/types';

type TabKey = 'orders' | 'refunds' | 'audit';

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
  refundRequests: number;
  totalReceived: number;
}

interface RazorpayStatusInfo {
  configured: boolean;
  mode: 'live' | 'test' | 'unconfigured';
  webhookSecretPresent: boolean;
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

function statusDotClass(status: string): string {
  const tone = getPaymentStatusMeta(status).tone;
  if (tone === 'success') return 'bg-emerald-500';
  if (tone === 'danger') return 'bg-red-500';
  if (tone === 'warning') return 'bg-amber-500';
  if (tone === 'info') return 'bg-sky-500';
  return 'bg-slate-400';
}

function statusTextClass(status: string): string {
  const tone = getPaymentStatusMeta(status).tone;
  if (tone === 'success') return 'text-emerald-700 dark:text-emerald-400';
  if (tone === 'danger') return 'text-red-700 dark:text-red-400';
  if (tone === 'warning') return 'text-amber-800 dark:text-amber-300';
  if (tone === 'info') return 'text-sky-700 dark:text-sky-300';
  return 'text-slate-600 dark:text-slate-300';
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

const REFUND_STATUSES = new Set([
  'REFUND_REQUESTED',
  'REFUND_APPROVED',
  'REFUND_PROCESSING',
  'REFUNDED',
  'REFUND_REJECTED',
]);

export function PaymentsView({ refreshSignal }: { refreshSignal: number }) {
  const [tab, setTab] = useState<TabKey>('orders');
  const [payments, setPayments] = useState<EnrichedPayment[]>([]);
  const [overview, setOverview] = useState<PaymentOverview>({
    pending: 0,
    reviewRequired: 0,
    verified: 0,
    failed: 0,
    refundRequests: 0,
    totalReceived: 0,
  });
  const [razorpayStatus, setRazorpayStatus] = useState<RazorpayStatusInfo | null>(null);
  const [taxRatePercent, setTaxRatePercent] = useState(0);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Detail & Decision Drawer
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const selectedOrder = useMemo(
    () => (selectedOrderId ? payments.find((p) => p.id === selectedOrderId) || null : null),
    [selectedOrderId, payments],
  );

  const loadAll = async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [payRes, logRes] = await Promise.all([
        adminApi.get<{
          payments: EnrichedPayment[];
          overview: PaymentOverview;
          razorpayStatus?: RazorpayStatusInfo;
          taxRatePercent?: number;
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
          refundRequests: 0,
          totalReceived: 0,
        },
      );
      if (payRes.razorpayStatus) setRazorpayStatus(payRes.razorpayStatus);
      if (typeof payRes.taxRatePercent === 'number') setTaxRatePercent(payRes.taxRatePercent);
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
    setRefundReference(order.refundReference || '');
  };

  const closeOrder = () => {
    setSelectedOrderId(null);
    setDecisionReason('');
    setRefundReference('');
  };

  const submitDecision = async (
    decision:
      | 'VERIFIED'
      | 'REVIEW_REQUIRED'
      | 'FAILED'
      | 'REFUND_APPROVED'
      | 'REFUND_PROCESSING'
      | 'REFUNDED'
      | 'REFUND_REJECTED',
  ) => {
    if (!selectedOrder) return;
    const reason = decisionReason.trim();
    if (!reason) {
      toast.error('Please enter a decision reason or audit note.');
      return;
    }
    if (decision === 'REFUNDED' && !refundReference.trim()) {
      toast.error('Enter the Razorpay refund ID or reference before marking refunded.');
      return;
    }
    setDeciding(true);
    try {
      await adminApi.post(`/api/admin/payments/${selectedOrder.id}/decision`, {
        decision,
        notes: reason,
        reason,
        refundReference: refundReference.trim() || undefined,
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

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      const norm = normalizePaymentStatus(p.status);
      if (tab === 'refunds' && !REFUND_STATUSES.has(norm)) return false;
      if (statusFilter !== 'all' && norm !== statusFilter) return false;
      if (!q) return true;
      return (
        p.orderCode.toLowerCase().includes(q) ||
        (p.paymentReference || '').toLowerCase().includes(q) ||
        (p.razorpayOrderId || '').toLowerCase().includes(q) ||
        (p.razorpayPaymentId || '').toLowerCase().includes(q) ||
        (p.couponCode || '').toLowerCase().includes(q) ||
        p.studentName.toLowerCase().includes(q) ||
        (p.billingEmail || '').toLowerCase().includes(q) ||
        (p.billingMobile || p.studentMobile || '').toLowerCase().includes(q) ||
        p.courseName.toLowerCase().includes(q)
      );
    });
  }, [payments, tab, statusFilter, search]);

  const filteredAuditLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.orderCode.toLowerCase().includes(q) ||
        l.studentName.toLowerCase().includes(q) ||
        l.courseName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.actor.toLowerCase().includes(q) ||
        (l.note || '').toLowerCase().includes(q),
    );
  }, [auditLogs, search]);

  const refundCount = useMemo(
    () => payments.filter((p) => REFUND_STATUSES.has(normalizePaymentStatus(p.status))).length,
    [payments],
  );

  const statusOptions = useMemo(() => {
    if (tab === 'refunds') {
      return [
        { value: 'all', label: 'All Refund Statuses' },
        ...Array.from(REFUND_STATUSES).map((s) => ({
          value: s,
          label: getPaymentStatusMeta(s).label,
        })),
      ];
    }
    return [
      { value: 'all', label: 'All Order Statuses' },
      ...CANONICAL_PAYMENT_STATUSES.map((s) => ({
        value: s,
        label: getPaymentStatusMeta(s).label,
      })),
    ];
  }, [tab]);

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

  if (loading) {
    return (
      <div className="py-12">
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading Razorpay orders and audit logs..." />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-surface-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-on-surface">
            Payments &amp; Refunds
          </h2>
          <p className="text-xs text-slate-600 dark:text-outline flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  razorpayStatus?.configured
                    ? razorpayStatus.mode === 'live'
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                    : 'bg-red-500'
                }`}
              />
              {razorpayStatus?.configured
                ? `Razorpay ${razorpayStatus.mode === 'live' ? 'Live Mode' : 'Test Mode'}`
                : 'Razorpay Keys Pending'}
            </span>
            <span>·</span>
            <span>
              Webhook {razorpayStatus?.webhookSecretPresent ? 'Secured' : 'Secret Missing'}
            </span>
            {taxRatePercent > 0 && (
              <>
                <span>·</span>
                <span>Checkout Tax {taxRatePercent}%</span>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => loadAll(true)}
          className="self-start sm:self-auto h-10 px-4 rounded-[11px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface inline-flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3.5">
        <KpiCard label="Pending" value={overview.pending} icon={Clock} tone="default" />
        <KpiCard label="Review Required" value={overview.reviewRequired} icon={AlertTriangle} tone="warning" />
        <KpiCard label="Verified Orders" value={overview.verified} icon={CheckCircle2} tone="success" />
        <KpiCard label="Failed" value={overview.failed} icon={X} tone="danger" />
        <KpiCard label="Refund Queue" value={overview.refundRequests} icon={RotateCcw} tone="info" />
        <KpiCard
          label="Total Collected"
          value={`₹${formatInr(overview.totalReceived)}`}
          icon={CreditCard}
          tone="brand"
          mono
        />
      </div>

      {/* Tabs + Search/Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 dark:border-outline-variant pb-3">
        <div className="flex items-center gap-5 overflow-x-auto">
          {(
            [
              { key: 'orders', label: 'Orders', count: payments.length },
              { key: 'refunds', label: 'Refunds', count: refundCount },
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
                  setStatusFilter('all');
                }}
                className={`relative pb-2.5 -mb-3.5 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--brand-text)] border-b-2 border-[var(--brand-primary)]'
                    : 'text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface border-b-2 border-transparent'
                }`}
              >
                <span>{item.label}</span>
                <span className="ml-1.5 font-mono text-[11px] opacity-75 tabular-nums">{item.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                tab === 'audit'
                  ? 'Search order, student, action...'
                  : 'Search order, pay_id, student, coupon...'
              }
              className="w-full sm:w-64 h-9 pl-8.5 pr-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface placeholder:text-slate-400"
            />
          </div>
          {tab !== 'audit' && (
            <div className="sm:w-52">
              <CustomSelect
                value={statusFilter}
                onChange={setStatusFilter}
                options={statusOptions}
                ariaLabel="Filter by payment status"
              />
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {(tab === 'orders' || tab === 'refunds') && (
        <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[860px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-outline">
                  <th className="py-3 px-4">Order &amp; Date</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Course &amp; Coupon</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Razorpay Ref</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-outline-variant text-xs">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 px-4 text-center text-slate-500 dark:text-outline">
                      {tab === 'refunds'
                        ? 'No refund requests match your current filter.'
                        : 'No Razorpay orders match your current search or filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((p) => {
                    const norm = normalizePaymentStatus(p.status);
                    const finalAmt = Number(p.finalAmount ?? p.expectedAmount ?? 0);
                    const origAmt = Number(p.originalAmount ?? p.expectedAmount ?? finalAmt);
                    const hasDiscount = Number(p.discountAmount ?? 0) > 0 && origAmt > finalAmt;
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-surface-high/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-mono font-semibold text-slate-900 dark:text-on-surface">
                            {p.orderCode}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                            {formatDateTime(p.createdAt)}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-semibold text-slate-900 dark:text-on-surface">
                            {p.studentName}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 truncate max-w-[180px]">
                            {p.billingEmail || p.billingMobile || p.studentMobile || p.studentTelegramId || '—'}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-medium text-slate-800 dark:text-on-surface max-w-[200px] truncate">
                            {p.courseName}
                          </p>
                          {p.couponCode && (
                            <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                              {p.couponCode} · -₹{formatInr(p.discountAmount || 0)}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          <p className="font-mono font-bold text-slate-900 dark:text-on-surface tabular-nums">
                            ₹{formatInr(finalAmt)}
                          </p>
                          {hasDiscount && (
                            <p className="font-mono text-[10px] text-slate-400 line-through tabular-nums">
                              ₹{formatInr(origAmt)}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <p className="font-mono text-[11px] text-slate-800 dark:text-on-surface break-all max-w-[175px]">
                            {gatewayRefText(p)}
                          </p>
                          {p.paymentMethod && (
                            <p className="text-[11px] text-slate-500 dark:text-outline capitalize mt-0.5">
                              {p.paymentMethod}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top text-slate-600 dark:text-on-surface-variant whitespace-nowrap">
                          {verificationSourceLabel(p)}
                        </td>
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 font-semibold ${statusTextClass(norm)}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass(norm)}`} />
                            <span>{getPaymentStatusMeta(norm).label}</span>
                          </span>
                        </td>
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openOrder(p)}
                            className="h-8 px-3 rounded-[9px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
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
                {filteredAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 px-4 text-center text-slate-500 dark:text-outline">
                      No audit log entries recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredAuditLogs.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/60 dark:hover:bg-surface-high/30">
                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-outline tabular-nums">
                        {formatDateTime(row.at)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono font-semibold text-slate-900 dark:text-on-surface">
                        {row.orderCode}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-800 dark:text-on-surface">{row.studentName}</p>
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
      )}

      {/* Order Detail & Decision Slide-Over Drawer */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
          onClick={closeOrder}
        >
          <div
            className="w-full max-w-xl h-full bg-white dark:bg-surface-container border-l border-slate-200 dark:border-outline-variant shadow-2xl overflow-y-auto p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-outline-variant pb-4">
              <div className="space-y-1 min-w-0">
                <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:text-outline">
                  Order Record
                </p>
                <h3 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface flex flex-wrap items-center gap-2.5">
                  <span className="font-mono">{selectedOrder.orderCode}</span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusTextClass(
                      selectedOrder.status,
                    )}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass(selectedOrder.status)}`} />
                    <span>{getPaymentStatusMeta(selectedOrder.status).label}</span>
                  </span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-outline">
                  Created {formatDateTime(selectedOrder.createdAt)} · {verificationSourceLabel(selectedOrder)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeOrder}
                className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                aria-label="Close order details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Student Billing Details */}
            <section className="space-y-2">
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline">
                Student Billing Details
              </h4>
              <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-slate-500 dark:text-outline">Full Name</p>
                  <p className="font-semibold text-slate-900 dark:text-on-surface mt-0.5">
                    {selectedOrder.studentName}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-outline">Email</p>
                  <p className="font-medium text-slate-900 dark:text-on-surface mt-0.5 break-all">
                    {selectedOrder.billingEmail || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-outline">Mobile</p>
                  <p className="font-mono text-slate-900 dark:text-on-surface mt-0.5">
                    {selectedOrder.billingMobile || selectedOrder.studentMobile || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500 dark:text-outline">Telegram ID</p>
                  <p className="font-mono text-slate-900 dark:text-on-surface mt-0.5">
                    {selectedOrder.studentTelegramId || '—'}
                  </p>
                </div>
              </div>
            </section>

            {/* Course & Bill Breakdown */}
            <section className="space-y-2">
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline">
                Course &amp; Bill Breakdown
              </h4>
              <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant divide-y divide-slate-100 dark:divide-outline-variant text-xs">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Course</span>
                  <span className="font-semibold text-slate-900 dark:text-on-surface text-right">
                    {selectedOrder.courseName}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Original Price</span>
                  <span className="font-mono tabular-nums text-slate-800 dark:text-on-surface">
                    ₹{formatInr(selectedOrder.originalAmount ?? selectedOrder.expectedAmount)}
                  </span>
                </div>
                {Number(selectedOrder.discountAmount ?? 0) > 0 && (
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                    <span>
                      Coupon Discount {selectedOrder.couponCode ? `(${selectedOrder.couponCode})` : ''}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      -₹{formatInr(selectedOrder.discountAmount || 0)}
                    </span>
                  </div>
                )}
                {Number(selectedOrder.taxAmount ?? 0) > 0 && (
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-outline">
                      Tax ({selectedOrder.taxRatePercent ?? 0}%)
                    </span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-on-surface">
                      ₹{formatInr(selectedOrder.taxAmount || 0)}
                    </span>
                  </div>
                )}
                <div className="px-4 py-3 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-surface-low/60">
                  <span className="font-bold text-slate-900 dark:text-on-surface">Final Amount</span>
                  <span className="font-mono text-sm font-bold text-[var(--brand-text)] tabular-nums">
                    ₹{formatInr(selectedOrder.finalAmount ?? selectedOrder.expectedAmount)}
                  </span>
                </div>
              </div>
            </section>

            {/* Razorpay Verification Details */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline">
                  Razorpay Verification
                </h4>
                <button
                  type="button"
                  onClick={() => handleDownloadReceipt(selectedOrder)}
                  className="text-xs font-semibold text-[var(--brand-text)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF Receipt</span>
                </button>
              </div>
              <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low p-4 space-y-2.5 text-xs">
                <CopyFieldRow
                  label="Razorpay Order ID"
                  value={selectedOrder.razorpayOrderId}
                  copied={copiedKey === 'rzp_order'}
                  onCopy={() => selectedOrder.razorpayOrderId && handleCopy('rzp_order', selectedOrder.razorpayOrderId)}
                />
                <CopyFieldRow
                  label="Razorpay Payment ID"
                  value={selectedOrder.razorpayPaymentId}
                  copied={copiedKey === 'rzp_pay'}
                  onCopy={() => selectedOrder.razorpayPaymentId && handleCopy('rzp_pay', selectedOrder.razorpayPaymentId)}
                />
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-outline-variant">
                  <span className="text-slate-500 dark:text-outline">HMAC Signature Verified</span>
                  <span
                    className={`font-semibold inline-flex items-center gap-1 ${
                      selectedOrder.razorpaySignatureVerified
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-outline'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {selectedOrder.razorpaySignatureVerified ? 'Yes (Verified)' : 'Not Recorded'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Payment Method</span>
                  <span className="font-medium capitalize text-slate-900 dark:text-on-surface">
                    {selectedOrder.paymentMethod || selectedOrder.paymentGateway || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-outline">Verified At</span>
                  <span className="font-mono text-slate-700 dark:text-on-surface-variant tabular-nums">
                    {formatDateTime(selectedOrder.verificationTimestamp || selectedOrder.verifiedAt)}
                  </span>
                </div>
                {selectedOrder.failureReason && (
                  <div className="pt-2 border-t border-slate-200 dark:border-outline-variant text-red-700 dark:text-red-400">
                    <span className="font-semibold">Failure / Review Note:</span> {selectedOrder.failureReason}
                  </div>
                )}
              </div>
            </section>

            {/* Review & Refund Actions */}
            <section className="space-y-3 pt-2 border-t border-slate-200 dark:border-outline-variant">
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline">
                Review &amp; Refund Controls
              </h4>

              {selectedOrder.paymentGateway === 'razorpay' && !selectedOrder.razorpayPaymentId && (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-[10px] p-3">
                  This Razorpay order has no captured payment ID, so manual verification is blocked for payment integrity.
                </p>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                  Decision Reason / Audit Note (Required)
                </label>
                <textarea
                  rows={2}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Explain the review or refund action for the audit log..."
                  className="w-full px-3 py-2 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant mb-1">
                  Razorpay Refund Reference (Required only to mark Refunded)
                </label>
                <input
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  placeholder="rfnd_..."
                  className="w-full h-9 px-3 font-mono text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-slate-900 dark:text-on-surface"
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
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('REFUND_APPROVED')}
                  className="h-9 px-3.5 rounded-[10px] border border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/30 disabled:opacity-55 cursor-pointer"
                >
                  Approve Refund
                </button>
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('REFUND_PROCESSING')}
                  className="h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant text-slate-700 dark:text-on-surface text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-55 cursor-pointer"
                >
                  Refund Processing
                </button>
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('REFUNDED')}
                  className="h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold disabled:opacity-55 cursor-pointer"
                >
                  Mark Refunded
                </button>
                <button
                  type="button"
                  disabled={deciding}
                  onClick={() => submitDecision('REFUND_REJECTED')}
                  className="h-9 px-3.5 rounded-[10px] border border-slate-300 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high disabled:opacity-55 cursor-pointer"
                >
                  Reject Refund
                </button>
              </div>
            </section>

            {/* Audit Timeline */}
            <section className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-outline-variant">
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                <span>Order Audit Timeline ({(selectedOrder.logs || []).length})</span>
              </h4>
              <div className="space-y-2">
                {(selectedOrder.logs || []).length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-outline">No events recorded yet.</p>
                ) : (
                  [...(selectedOrder.logs || [])].reverse().map((log, idx) => (
                    <div
                      key={log.id || idx}
                      className="rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-low/60 px-3.5 py-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[var(--brand-text)]">{log.action}</span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-outline tabular-nums">
                          {formatDateTime(log.at)}
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-on-surface-variant">{log.reason || log.note}</p>
                      <p className="text-[10px] text-slate-400">Actor: {log.actor}</p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  tone,
  mono,
}: {
  label: string;
  value: string | number;
  icon: typeof Clock;
  tone: 'default' | 'warning' | 'success' | 'danger' | 'info' | 'brand';
  mono?: boolean;
}) {
  const toneIconClass =
    tone === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'danger'
        ? 'text-red-600 dark:text-red-400'
        : tone === 'warning'
          ? 'text-amber-700 dark:text-amber-300'
          : tone === 'info'
            ? 'text-sky-600 dark:text-sky-300'
            : tone === 'brand'
              ? 'text-[var(--brand-text)]'
              : 'text-slate-500 dark:text-outline';

  return (
    <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500 dark:text-outline">{label}</span>
        <Icon className={`w-4 h-4 shrink-0 ${toneIconClass}`} />
      </div>
      <p
        className={`text-xl font-bold tracking-tight text-slate-900 dark:text-on-surface tabular-nums ${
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
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
}
