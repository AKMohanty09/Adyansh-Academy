import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { adminApi, downloadProtectedPdf, getAdminToken } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import {
  CANONICAL_PAYMENT_STATUSES,
  getPaymentStatusMeta,
  normalizePaymentStatus,
} from '../../utils/upiReconciliation';
import type {
  PaymentOrder,
  UpiBankStatement,
  UpiBankTransaction,
} from '../../shared/types';

type TabKey = 'orders' | 'statements' | 'refunds' | 'audit';

interface EnrichedPayment extends PaymentOrder {
  studentName: string;
  studentTelegramId: string;
  courseName: string;
  hasReceiptImage?: boolean;
  matchedTransaction?: UpiBankTransaction | null;
}

interface PaymentOverview {
  pending: number;
  reviewRequired: number;
  verified: number;
  failed: number;
  refundRequests: number;
  totalReceived: number;
}

interface StatementUploadSummary {
  duplicateStatement: boolean;
  message: string;
  statement: UpiBankStatement;
  summary: {
    totalRowsParsed: number;
    newlyImported: number;
    skippedDuplicateTransactions: number;
    skippedDebits?: number;
    matchedCount: number;
    reviewRequiredCount: number;
    unmatchedCount: number;
    parserUsed?: string;
    autoActivatedOrders?: string[];
  };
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

function statusBadgeClass(status: string): string {
  const tone = getPaymentStatusMeta(status).tone;
  if (tone === 'success') {
    return 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900';
  }
  if (tone === 'danger') {
    return 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900';
  }
  if (tone === 'warning') {
    return 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900';
  }
  if (tone === 'info') {
    return 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-900';
  }
  return 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant';
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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
  const [bankTransactions, setBankTransactions] = useState<UpiBankTransaction[]>([]);
  const [statements, setStatements] = useState<UpiBankStatement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [upiConfig, setUpiConfig] = useState<{
    upiId: string;
    upiMerchantName: string;
    upiReceiptRetentionDays: number;
  }>({ upiId: '', upiMerchantName: '', upiReceiptRetentionDays: 30 });

  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | string>('ALL');
  const [filterOpen, setFilterOpen] = useState(false);
  const [txFilter, setTxFilter] = useState<'all' | 'matched' | 'review_required' | 'unmatched'>('all');

  // Statement upload state
  const [uploadingStmt, setUploadingStmt] = useState(false);
  const [lastUploadResult, setLastUploadResult] = useState<StatementUploadSummary | null>(null);
  const stmtInputRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);

  // Manual Review Drawer state
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [selectedBankTxId, setSelectedBankTxId] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [receiptBlobUrl, setReceiptBlobUrl] = useState<string>('');
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState('');

  const selectedOrder = useMemo(
    () => (selectedOrderId ? payments.find((p) => p.id === selectedOrderId) || null : null),
    [selectedOrderId, payments],
  );

  const loadAll = async () => {
    const [payRes, stmtRes, logRes] = await Promise.all([
      adminApi.get<{
        payments: EnrichedPayment[];
        overview: PaymentOverview;
        bankTransactions: UpiBankTransaction[];
        upiConfig: { upiId: string; upiMerchantName: string; upiReceiptRetentionDays: number };
      }>('/api/admin/payments'),
      adminApi.get<{ statements: UpiBankStatement[]; transactions: UpiBankTransaction[] }>(
        '/api/admin/payments/statements',
      ),
      adminApi.get<{ logs: AuditLogRow[] }>('/api/admin/payments/audit-logs'),
    ]);
    setPayments(payRes.payments);
    setOverview(payRes.overview);
    setBankTransactions(stmtRes.transactions || payRes.bankTransactions || []);
    setStatements(stmtRes.statements || []);
    setAuditLogs(logRes.logs || []);
    if (payRes.upiConfig) setUpiConfig(payRes.upiConfig);
  };

  useEffect(() => {
    loadAll().catch(() => {}).finally(() => setLoading(false));
  }, [refreshSignal]);

  // Close custom filter dropdown on outside click
  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [filterOpen]);

  // Load private receipt preview via authenticated Bearer fetch
  useEffect(() => {
    let activeUrl = '';
    const abort = new AbortController();

    if (!selectedOrder || !selectedOrder.hasReceiptImage) {
      setReceiptBlobUrl('');
      setReceiptError('');
      setReceiptLoading(false);
      return;
    }

    setReceiptLoading(true);
    setReceiptError('');
    const token = getAdminToken();
    const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
    if (token) headers.Authorization = `Bearer ${token}`;
    fetch(`/api/admin/payments/${selectedOrder.id}/receipt-image`, {
      credentials: 'same-origin',
      headers,
      signal: abort.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(res.status === 404 ? 'Receipt image expired or unavailable.' : 'Could not load receipt preview.');
        }
        return res.blob();
      })
      .then((blob) => {
        activeUrl = URL.createObjectURL(blob);
        setReceiptBlobUrl(activeUrl);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setReceiptError(err instanceof Error ? err.message : 'Unable to load receipt preview.');
        setReceiptBlobUrl('');
      })
      .finally(() => {
        if (!abort.signal.aborted) setReceiptLoading(false);
      });

    return () => {
      abort.abort();
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [selectedOrder?.id, selectedOrder?.hasReceiptImage]);

  const openOrderDrawer = (p: EnrichedPayment) => {
    setSelectedOrderId(p.id);
    setDecisionReason('');
    setSelectedBankTxId(p.matchedBankTransactionId || '');
    setRefundReference(p.refundReference || '');
  };

  const handleStatementUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error('Bank statement must be 15 MB or smaller.');
      return;
    }
    setUploadingStmt(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed reading selected file.'));
        reader.readAsDataURL(file);
      });
      const res = await adminApi.post<StatementUploadSummary>('/api/admin/payments/statements/upload', {
        fileName: file.name,
        fileDataUrl: dataUrl,
      });
      setLastUploadResult(res);
      if (res.duplicateStatement) {
        toast.info(res.message);
      } else if (res.summary.matchedCount > 0) {
        toast.success(res.message);
      } else {
        toast.info(res.message);
      }
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload bank statement.');
    } finally {
      setUploadingStmt(false);
    }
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
      toast.error('Please enter a mandatory decision reason for the audit trail.');
      return;
    }
    if (decision === 'REFUNDED' && !refundReference.trim()) {
      toast.error('Enter the refund transaction reference number before marking REFUNDED.');
      return;
    }
    setDeciding(true);
    try {
      await adminApi.post(`/api/admin/payments/${selectedOrder.id}/decision`, {
        decision,
        reason,
        notes: reason,
        bankTransactionId: decision === 'VERIFIED' && selectedBankTxId ? selectedBankTxId : undefined,
        refundReference: decision === 'REFUNDED' ? refundReference.trim() : undefined,
      });
      toast.success(`Order ${selectedOrder.orderCode} updated to ${getPaymentStatusMeta(decision).label}.`);
      setDecisionReason('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to apply decision.');
    } finally {
      setDeciding(false);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      const norm = normalizePaymentStatus(p.status);
      if (statusFilter !== 'ALL' && norm !== statusFilter) return false;
      if (!q) return true;
      return (
        p.orderCode.toLowerCase().includes(q) ||
        (p.paymentReference || '').toLowerCase().includes(q) ||
        (p.utrReference || '').toLowerCase().includes(q) ||
        p.studentName.toLowerCase().includes(q) ||
        p.courseName.toLowerCase().includes(q) ||
        (p.studentMobile || '').toLowerCase().includes(q)
      );
    });
  }, [payments, search, statusFilter]);

  const refundOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      const norm = normalizePaymentStatus(p.status);
      const isRefundItem =
        norm === 'REFUND_REQUESTED' ||
        norm === 'REFUND_APPROVED' ||
        norm === 'REFUND_PROCESSING' ||
        norm === 'REFUNDED' ||
        norm === 'REFUND_REJECTED';
      if (!isRefundItem) return false;
      if (!q) return true;
      return (
        p.orderCode.toLowerCase().includes(q) ||
        p.studentName.toLowerCase().includes(q) ||
        p.courseName.toLowerCase().includes(q) ||
        (p.refundReference || '').toLowerCase().includes(q)
      );
    });
  }, [payments, search]);

  const visibleTransactions = useMemo(() => {
    return bankTransactions.filter((t) => txFilter === 'all' || t.matchStatus === txFilter);
  }, [bankTransactions, txFilter]);

  const availableCreditsForOrder = useMemo(() => {
    if (!selectedOrder) return [];
    return bankTransactions.filter(
      (t) => !t.matchedPaymentOrderId || t.matchedPaymentOrderId === selectedOrder.id,
    );
  }, [bankTransactions, selectedOrder]);

  const kpiCards = [
    { label: 'Pending Verification', value: String(overview.pending), tone: 'text-amber-700 dark:text-amber-400', icon: Clock },
    { label: 'Review Required', value: String(overview.reviewRequired), tone: 'text-orange-700 dark:text-orange-400', icon: AlertTriangle },
    { label: 'Verified Orders', value: String(overview.verified), tone: 'text-emerald-700 dark:text-emerald-400', icon: CheckCircle2 },
    { label: 'Failed / Rejected', value: String(overview.failed), tone: 'text-red-700 dark:text-red-400', icon: X },
    { label: 'Refund Queue', value: String(overview.refundRequests), tone: 'text-sky-700 dark:text-sky-400', icon: RotateCcw },
    { label: 'Total Received', value: `₹${overview.totalReceived.toLocaleString('en-IN')}`, tone: 'text-slate-900 dark:text-slate-100', icon: ShieldCheck },
  ];

  const tabs: Array<{ key: TabKey; label: string; count?: number }> = [
    { key: 'orders', label: 'Orders', count: payments.length },
    { key: 'statements', label: 'Bank Statements', count: statements.length },
    { key: 'refunds', label: 'Refunds', count: overview.refundRequests },
    { key: 'audit', label: 'Audit Logs', count: auditLogs.length },
  ];

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-on-surface">
            UPI Payments &amp; Bank Verification
          </h2>
          <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-0.5 truncate">
            {upiConfig.upiId ? (
              <>Receiving UPI: <span className="font-mono font-semibold">{upiConfig.upiId}</span> ({upiConfig.upiMerchantName}) · Retention: {upiConfig.upiReceiptRetentionDays}d</>
            ) : (
              'Configure your receiving UPI ID in Settings before accepting course payments.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={stmtInputRef}
            type="file"
            accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleStatementUpload}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingStmt}
            onClick={() => stmtInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-55 text-[var(--brand-on-primary)] text-xs font-semibold transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            {uploadingStmt ? 'Processing Statement...' : 'Upload Bank Statement'}
          </button>
          <button
            type="button"
            onClick={() => loadAll().then(() => toast.success('Payments refreshed.')).catch(() => toast.error('Refresh failed.'))}
            aria-label="Refresh payments"
            className="inline-flex items-center justify-center h-9 w-9 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-50 dark:hover:bg-surface-high text-slate-700 dark:text-on-surface"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-outline">
                <span className="truncate">{kpi.label}</span>
                <Icon className="w-3.5 h-3.5 shrink-0" />
              </div>
              <p className={`font-mono text-xl font-bold tabular-nums ${kpi.tone}`}>{kpi.value}</p>
            </div>
          );
        })}
      </div>

      {/* Latest Bank Statement Upload Result Summary */}
      {lastUploadResult && (
        <div
          className={`p-4 rounded-[14px] border text-xs space-y-2 ${
            lastUploadResult.duplicateStatement
              ? 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/25 text-amber-900 dark:text-amber-200'
              : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/25 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <p className="font-semibold">
                {lastUploadResult.duplicateStatement ? 'Duplicate Statement Skipped' : 'Bank Statement Processed'}
                {' · '}
                <span className="font-mono">{lastUploadResult.statement.fileName}</span>
              </p>
              <p className="opacity-90">{lastUploadResult.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setLastUploadResult(null)}
              aria-label="Dismiss summary"
              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {!lastUploadResult.duplicateStatement && (
            <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] pt-1">
              <span>Parsed: {lastUploadResult.summary.totalRowsParsed}</span>
              <span>Imported: {lastUploadResult.summary.newlyImported}</span>
              <span>Dupes Skipped: {lastUploadResult.summary.skippedDuplicateTransactions}</span>
              <span>Auto-Verified: {lastUploadResult.summary.matchedCount}</span>
              <span>Review Required: {lastUploadResult.summary.reviewRequiredCount}</span>
              <span>Unmatched: {lastUploadResult.summary.unmatchedCount}</span>
            </div>
          )}
        </div>
      )}

      {/* Tabs + Search & Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-100/80 dark:bg-surface-low">
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`h-8 px-3 rounded-[9px] text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface border border-slate-200 dark:border-outline-variant'
                    : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
                }`}
              >
                {t.label}
                {typeof t.count === 'number' && (
                  <span className="ml-1.5 font-mono text-[10px] opacity-70">{t.count}</span>
                )}
              </button>
            );
          })}
        </div>

        {(tab === 'orders' || tab === 'refunds') && (
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order, UTR, ref, student..."
                className="w-full h-9 pl-9 pr-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface"
              />
            </div>

            {tab === 'orders' && (
              <div ref={filterRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setFilterOpen((o) => !o)}
                  className={`h-9 px-3 rounded-[10px] border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                    statusFilter !== 'ALL'
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                      : 'border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{statusFilter === 'ALL' ? 'All Statuses' : getPaymentStatusMeta(statusFilter).label}</span>
                </button>
                {filterOpen && (
                  <div className="absolute right-0 top-[calc(100%+6px)] z-40 w-60 max-h-80 overflow-y-auto rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low p-1.5 shadow-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter('ALL');
                        setFilterOpen(false);
                      }}
                      className={`w-full h-8 px-2.5 rounded-[8px] text-xs font-medium flex items-center justify-between ${
                        statusFilter === 'ALL'
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                          : 'hover:bg-slate-100 dark:hover:bg-surface-high'
                      }`}
                    >
                      <span>All Statuses</span>
                      {statusFilter === 'ALL' && <Check className="w-3.5 h-3.5" />}
                    </button>
                    {CANONICAL_PAYMENT_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          setStatusFilter(st);
                          setFilterOpen(false);
                        }}
                        className={`w-full h-8 px-2.5 rounded-[8px] text-xs font-medium flex items-center justify-between ${
                          statusFilter === st
                            ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                            : 'hover:bg-slate-100 dark:hover:bg-surface-high'
                        }`}
                      >
                        <span>{getPaymentStatusMeta(st).label}</span>
                        {statusFilter === st && <Check className="w-3.5 h-3.5" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {loading && payments.length === 0 ? (
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading payments and bank statements..." />
      ) : (
        <>
          {/* ORDERS TAB */}
          {tab === 'orders' && (
            <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline border-b border-slate-200 dark:border-outline-variant">
                    <tr>
                      <th className="text-left font-semibold px-4 py-3">Order &amp; Reference</th>
                      <th className="text-left font-semibold px-3 py-3">Student</th>
                      <th className="text-left font-semibold px-3 py-3">Course</th>
                      <th className="text-right font-semibold px-3 py-3">Amount</th>
                      <th className="text-left font-semibold px-3 py-3">UTR / Evidence</th>
                      <th className="text-left font-semibold px-3 py-3">Status</th>
                      <th className="text-right font-semibold px-4 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                    {filteredOrders.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-outline">
                          No payment orders match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredOrders.map((p) => {
                        const norm = normalizePaymentStatus(p.status);
                        return (
                          <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-surface-low/60">
                            <td className="px-4 py-3">
                              <p className="font-mono font-semibold text-slate-900 dark:text-on-surface">{p.orderCode}</p>
                              <p className="font-mono text-[11px] text-slate-500 dark:text-outline">
                                {p.razorpayOrderId || p.paymentReference || p.orderCode}
                              </p>
                              {p.paymentGateway === 'razorpay' && (
                                <span className="inline-block mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                                  Razorpay
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <p className="font-medium text-slate-900 dark:text-on-surface">{p.billingName || p.studentName}</p>
                              <p className="font-mono text-[11px] text-slate-500 dark:text-outline">
                                {p.billingEmail || p.billingMobile || p.studentMobile || p.studentTelegramId || '—'}
                              </p>
                            </td>
                            <td className="px-3 py-3 text-slate-700 dark:text-on-surface-variant">
                              <p>{p.courseName}</p>
                              {p.couponCode && (
                                <p className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                  Coupon {p.couponCode} (-₹{p.discountAmount || 0})
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                              <p>₹{p.finalAmount ?? p.expectedAmount}</p>
                              {typeof p.taxAmount === 'number' && p.taxAmount > 0 && (
                                <p className="text-[10px] font-normal text-slate-500 dark:text-outline">
                                  incl. ₹{p.taxAmount} tax
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <p className="font-mono text-slate-800 dark:text-on-surface">
                                {p.razorpayPaymentId || p.utrReference || 'Not submitted'}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-outline inline-flex items-center gap-1">
                                {p.hasReceiptImage && <><ImageIcon className="w-3 h-3" /> Receipt uploaded</>}
                                {p.matchMethod ? ` · ${p.matchMethod.replace(/_/g, ' ')}` : ''}
                              </p>
                            </td>
                            <td className="px-3 py-3">
                              <span className={`inline-block px-2 py-0.5 rounded-[6px] border text-[11px] font-semibold whitespace-nowrap ${statusBadgeClass(norm)}`}>
                                {getPaymentStatusMeta(norm).label}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openOrderDrawer(p)}
                                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[8px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-[11px] font-semibold"
                                >
                                  <Eye className="w-3 h-3" /> Review
                                </button>
                                {norm === 'VERIFIED' && (
                                  <button
                                    type="button"
                                    aria-label={`Download receipt ${p.orderCode}`}
                                    onClick={() =>
                                      downloadProtectedPdf(`/api/admin/payments/${p.id}/receipt`, `${p.orderCode}_Receipt.pdf`, 'admin')
                                        .catch((err) => toast.error(err instanceof Error ? err.message : 'Receipt download failed.'))
                                    }
                                    className="inline-flex items-center gap-1 h-7 px-2 rounded-[8px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-[11px] font-semibold"
                                  >
                                    <Download className="w-3 h-3" /> PDF
                                  </button>
                                )}
                              </div>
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

          {/* BANK STATEMENTS TAB */}
          {tab === 'statements' && (
            <div className="space-y-5">
              {/* Anytime Upload Drop Panel */}
              <div className="p-5 rounded-[14px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-[10px] bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      Upload Bank Statement Anytime (CSV, XLSX, or PDF)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
                      No fixed schedule required. Processes incoming UPI credits immediately with 3-level duplicate protection (file hash, transaction fingerprint/UTR, and single-order allocation).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={uploadingStmt}
                  onClick={() => stmtInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-55 text-[var(--brand-on-primary)] text-xs font-semibold shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingStmt ? 'Processing...' : 'Select File'}
                </button>
              </div>

              {/* Statement Upload History */}
              <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold">Statement Import History</h3>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-outline">{statements.length} file(s)</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline">
                      <tr>
                        <th className="text-left font-semibold px-4 py-2.5">File</th>
                        <th className="text-left font-semibold px-3 py-2.5">Uploaded</th>
                        <th className="text-right font-semibold px-3 py-2.5">Parsed</th>
                        <th className="text-right font-semibold px-3 py-2.5">Imported</th>
                        <th className="text-right font-semibold px-3 py-2.5">Dupes Skipped</th>
                        <th className="text-right font-semibold px-3 py-2.5">Matched</th>
                        <th className="text-right font-semibold px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                      {statements.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-6 text-center text-slate-500 dark:text-outline">
                            No bank statements uploaded yet.
                          </td>
                        </tr>
                      ) : (
                        statements.map((s) => (
                          <tr key={s.id}>
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-slate-900 dark:text-on-surface truncate max-w-[260px]">{s.fileName}</p>
                              <p className="font-mono text-[10px] text-slate-500 dark:text-outline uppercase">
                                {s.fileType} · {formatBytes(s.fileSizeBytes)} · {s.fileHash.slice(0, 10)}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 dark:text-on-surface-variant whitespace-nowrap">
                              {formatDateTime(s.uploadedAt)}
                              <span className="block text-[10px] text-slate-500">{s.uploadedBy}</span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">{s.totalRowsParsed}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">{s.newlyImportedCount}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">{s.skippedDuplicateCount}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{s.matchedCount}</td>
                            <td className="px-4 py-2.5 text-right capitalize font-medium text-slate-700 dark:text-on-surface-variant">
                              {s.processingStatus.replace(/_/g, ' ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Imported Bank Credits Table */}
              <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-outline-variant flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold">Imported Bank Credit Transactions</h3>
                  <div className="flex items-center gap-1 text-[11px]">
                    {(['all', 'matched', 'review_required', 'unmatched'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setTxFilter(k)}
                        className={`h-7 px-2.5 rounded-[7px] font-semibold capitalize ${
                          txFilter === k
                            ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                            : 'border border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                        }`}
                      >
                        {k.replace(/_/g, ' ')}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline">
                      <tr>
                        <th className="text-left font-semibold px-4 py-2.5">Date</th>
                        <th className="text-left font-semibold px-3 py-2.5">UTR / Ref</th>
                        <th className="text-right font-semibold px-3 py-2.5">Credit</th>
                        <th className="text-left font-semibold px-3 py-2.5">Narration</th>
                        <th className="text-left font-semibold px-4 py-2.5">Match Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                      {visibleTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-outline">
                            No imported credit transactions in this view.
                          </td>
                        </tr>
                      ) : (
                        visibleTransactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                              {tx.creditDate}{tx.creditTime ? ` ${tx.creditTime}` : ''}
                            </td>
                            <td className="px-3 py-2.5 font-mono">
                              <p>{tx.utrReference || '—'}</p>
                              {tx.paymentReference && <p className="text-[10px] text-slate-500">{tx.paymentReference}</p>}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                              ₹{tx.amount}
                            </td>
                            <td className="px-3 py-2.5 max-w-[320px] truncate text-slate-600 dark:text-on-surface-variant" title={tx.narration}>
                              {tx.narration || '—'}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span className="font-semibold capitalize">{tx.matchStatus.replace(/_/g, ' ')}</span>
                              {tx.matchMethod && (
                                <span className="block text-[10px] text-slate-500">{tx.matchMethod.replace(/_/g, ' ')}</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* REFUNDS TAB */}
          {tab === 'refunds' && (
            <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline border-b border-slate-200 dark:border-outline-variant">
                    <tr>
                      <th className="text-left font-semibold px-4 py-3">Order</th>
                      <th className="text-left font-semibold px-3 py-3">Student &amp; Course</th>
                      <th className="text-right font-semibold px-3 py-3">Amount</th>
                      <th className="text-left font-semibold px-3 py-3">Reason / Refund Ref</th>
                      <th className="text-left font-semibold px-3 py-3">Status</th>
                      <th className="text-right font-semibold px-4 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                    {refundOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-slate-500 dark:text-outline">
                          No refund requests in the queue.
                        </td>
                      </tr>
                    ) : (
                      refundOrders.map((p) => {
                        const norm = normalizePaymentStatus(p.status);
                        return (
                          <tr key={p.id}>
                            <td className="px-4 py-3 font-mono font-semibold">{p.orderCode}</td>
                            <td className="px-3 py-3">
                              <p className="font-medium">{p.studentName}</p>
                              <p className="text-[11px] text-slate-500">{p.courseName}</p>
                            </td>
                            <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">₹{p.expectedAmount}</td>
                            <td className="px-3 py-3 max-w-[300px]">
                              <p className="truncate text-slate-700 dark:text-on-surface-variant">{p.refundReason || p.refundRejectedReason || '—'}</p>
                              {p.refundReference && <p className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">Ref: {p.refundReference}</p>}
                            </td>
                            <td className="px-3 py-3">
                              <span className={`inline-block px-2 py-0.5 rounded-[6px] border text-[11px] font-semibold whitespace-nowrap ${statusBadgeClass(norm)}`}>
                                {getPaymentStatusMeta(norm).label}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openOrderDrawer(p)}
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[8px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-[11px] font-semibold"
                              >
                                Manage Refund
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

          {/* AUDIT LOGS TAB */}
          {tab === 'audit' && (
            <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-outline-variant flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--brand-text)]" />
                <h3 className="font-display text-sm font-semibold">Payment Verification &amp; Refund Audit Trail</h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-outline-variant max-h-[540px] overflow-y-auto text-xs">
                {auditLogs.length === 0 ? (
                  <p className="px-4 py-8 text-center text-slate-500 dark:text-outline">No audit entries yet.</p>
                ) : (
                  auditLogs.map((l) => (
                    <div key={l.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium text-slate-900 dark:text-on-surface">
                          <span className="font-mono text-[11px] mr-1.5 text-[var(--brand-text)]">{l.orderCode}</span>
                          {l.action}
                        </p>
                        <p className="text-slate-600 dark:text-on-surface-variant break-words">{l.reason || l.note}</p>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-outline whitespace-nowrap shrink-0">
                        {l.actor} · {formatDateTime(l.at)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* MANUAL REVIEW & REFUND SLIDE-OVER DRAWER */}
      {selectedOrder && (() => {
        const normStatus = normalizePaymentStatus(selectedOrder.status);
        const isRefundStage =
          normStatus === 'REFUND_REQUESTED' ||
          normStatus === 'REFUND_APPROVED' ||
          normStatus === 'REFUND_PROCESSING' ||
          normStatus === 'REFUNDED' ||
          normStatus === 'REFUND_REJECTED';

        return (
          <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-xs">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Review order ${selectedOrder.orderCode}`}
              className="w-full max-w-xl h-full bg-white dark:bg-surface-container border-l border-slate-200 dark:border-outline-variant flex flex-col shadow-2xl"
            >
              {/* Drawer Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-outline-variant flex items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-on-surface">{selectedOrder.orderCode}</span>
                    <span className={`px-2 py-0.5 rounded-[6px] border text-[11px] font-semibold ${statusBadgeClass(normStatus)}`}>
                      {getPaymentStatusMeta(normStatus).label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-outline truncate">
                    {selectedOrder.studentName} · {selectedOrder.courseName} · ₹{selectedOrder.expectedAmount}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrderId(null)}
                  aria-label="Close review drawer"
                  className="w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-on-surface shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
                {/* Order Summary Grid */}
                <div className="grid grid-cols-2 gap-3 p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Payment Reference</p>
                    <p className="font-mono font-semibold mt-0.5 break-all">{selectedOrder.paymentReference || selectedOrder.orderCode}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Submitted UTR / RRN</p>
                    <p className="font-mono font-semibold mt-0.5 break-all">{selectedOrder.utrReference || 'Not submitted'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Student Mobile</p>
                    <p className="font-mono mt-0.5">{selectedOrder.studentMobile || '—'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Payment Date / Time</p>
                    <p className="font-mono mt-0.5">{selectedOrder.paidDate || '—'} {selectedOrder.paidTime || ''}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Payer UPI ID</p>
                    <p className="font-mono mt-0.5 break-all">{selectedOrder.payerUpiId || selectedOrder.ocrData?.payerUpiId || '—'}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">UPI App / Status</p>
                    <p className="mt-0.5">{selectedOrder.upiAppName || selectedOrder.ocrData?.upiAppName || '—'} {selectedOrder.displayedStatus ? `(${selectedOrder.displayedStatus})` : ''}</p>
                  </div>
                </div>

                {/* Private Receipt Preview */}
                <div className="space-y-2">
                  <p className="font-semibold text-slate-900 dark:text-on-surface">Payment Screenshot Evidence</p>
                  {!selectedOrder.hasReceiptImage ? (
                    <div className="p-4 rounded-[12px] border border-dashed border-slate-300 dark:border-outline-variant text-slate-500 dark:text-outline text-center">
                      No screenshot uploaded (or expired per retention policy).
                    </div>
                  ) : receiptLoading ? (
                    <div className="p-6 rounded-[12px] border border-slate-200 dark:border-outline-variant text-center text-slate-500">
                      Loading private receipt image...
                    </div>
                  ) : receiptError ? (
                    <div className="p-4 rounded-[12px] border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300">
                      {receiptError}
                    </div>
                  ) : receiptBlobUrl ? (
                    <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant overflow-hidden bg-slate-100 dark:bg-surface-low">
                      <img src={receiptBlobUrl} alt={`Receipt for ${selectedOrder.orderCode}`} className="w-full max-h-80 object-contain" />
                    </div>
                  ) : null}
                  {selectedOrder.ocrData && (
                    <p className="text-[11px] text-slate-500 dark:text-outline font-mono">
                      OCR confidence: {selectedOrder.ocrData.confidence}
                      {selectedOrder.ocrData.amount != null ? ` · Detected ₹${selectedOrder.ocrData.amount}` : ''}
                      {selectedOrder.ocrData.rawSummary ? ` · ${selectedOrder.ocrData.rawSummary}` : ''}
                    </p>
                  )}
                </div>

                {/* Match to Imported Bank Credit (Optional for Manual Verify) */}
                {!isRefundStage && normStatus !== 'VERIFIED' && (
                  <div className="space-y-1.5">
                    <label htmlFor="manual-btx-select" className="block font-semibold text-slate-900 dark:text-on-surface">
                      Link to Unmatched Bank Credit (Recommended)
                    </label>
                    <CustomSelect
                      id="manual-btx-select"
                      size="sm"
                      value={selectedBankTxId}
                      onChange={setSelectedBankTxId}
                      options={[
                        { value: '', label: 'No bank credit linked', sublabel: 'Manual override with reason' },
                        ...availableCreditsForOrder.map((t) => ({
                          value: t.id,
                          label: `₹${t.amount} · ${t.creditDate} · UTR: ${t.utrReference || 'none'}`,
                          sublabel: t.narration.slice(0, 56),
                        })),
                      ]}
                      searchable={availableCreditsForOrder.length >= 6}
                      searchPlaceholder="Search UTR or amount..."
                      ariaLabel="Link to unmatched bank credit"
                    />
                  </div>
                )}

                {/* Refund Reference Input (for completing refunds) */}
                {isRefundStage && (
                  <div className="space-y-1.5">
                    <label htmlFor="refund-ref-input" className="block font-semibold text-slate-900 dark:text-on-surface">
                      Refund Transaction Reference (required to mark REFUNDED)
                    </label>
                    <input
                      id="refund-ref-input"
                      value={refundReference}
                      onChange={(e) => setRefundReference(e.target.value)}
                      placeholder="e.g. RFD-UTR-1234567890"
                      className="w-full h-9 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low font-mono text-xs"
                    />
                  </div>
                )}

                {/* Mandatory Decision Reason */}
                <div className="space-y-1.5">
                  <label htmlFor="decision-reason-input" className="block font-semibold text-slate-900 dark:text-on-surface">
                    Decision Reason / Audit Note (Required)
                  </label>
                  <textarea
                    id="decision-reason-input"
                    rows={2}
                    value={decisionReason}
                    onChange={(e) => setDecisionReason(e.target.value)}
                    placeholder="Document evidence checked or reason for status change..."
                    className="w-full p-2.5 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-low text-xs"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-2">
                  {!isRefundStage ? (
                    <>
                      <button
                        type="button"
                        disabled={deciding || normStatus === 'VERIFIED'}
                        onClick={() => submitDecision('VERIFIED')}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white font-semibold"
                      >
                        <Check className="w-3.5 h-3.5" /> Verify &amp; Activate
                      </button>
                      <button
                        type="button"
                        disabled={deciding || normStatus === 'VERIFIED'}
                        onClick={() => submitDecision('REVIEW_REQUIRED')}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-semibold disabled:opacity-45"
                      >
                        Flag Review
                      </button>
                      <button
                        type="button"
                        disabled={deciding || normStatus === 'VERIFIED'}
                        onClick={() => submitDecision('FAILED')}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 font-semibold disabled:opacity-45"
                      >
                        <X className="w-3.5 h-3.5" /> Mark Failed
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={deciding}
                        onClick={() => submitDecision('REFUND_APPROVED')}
                        className="h-9 px-3 rounded-[10px] border border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300 font-semibold disabled:opacity-45"
                      >
                        Approve Refund
                      </button>
                      <button
                        type="button"
                        disabled={deciding}
                        onClick={() => submitDecision('REFUND_PROCESSING')}
                        className="h-9 px-3 rounded-[10px] border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold disabled:opacity-45"
                      >
                        Mark Processing
                      </button>
                      <button
                        type="button"
                        disabled={deciding}
                        onClick={() => submitDecision('REFUNDED')}
                        className="h-9 px-3.5 rounded-[10px] bg-emerald-700 hover:bg-emerald-800 text-white font-semibold disabled:opacity-45"
                      >
                        Complete Refund
                      </button>
                      <button
                        type="button"
                        disabled={deciding}
                        onClick={() => submitDecision('REFUND_REJECTED')}
                        className="h-9 px-3 rounded-[10px] border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 font-semibold disabled:opacity-45"
                      >
                        Reject Refund
                      </button>
                    </>
                  )}
                </div>

                {/* Per-Order Audit Trail */}
                <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-outline-variant">
                  <p className="font-semibold text-slate-900 dark:text-on-surface">Order Audit Trail</p>
                  <div className="space-y-2">
                    {(selectedOrder.logs || []).slice().reverse().map((l, idx) => (
                      <div key={l.id || idx} className="p-2.5 rounded-[10px] bg-slate-50 dark:bg-surface-low border border-slate-200/80 dark:border-outline-variant space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-[11px]">{l.action}</span>
                          <span className="font-mono text-[10px] text-slate-500">{formatDateTime(l.at)}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-on-surface-variant">{l.reason || l.note}</p>
                        <p className="text-[10px] text-slate-400">By {l.actor}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
