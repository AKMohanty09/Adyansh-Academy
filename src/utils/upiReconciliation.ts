import type {
  CanonicalPaymentStatus,
  PaymentOrder,
  PaymentStatus,
  UpiBankTransaction,
} from '../shared/types';

export const UNDER_VERIFICATION_MESSAGE =
  'Your payment details have been submitted successfully. We are verifying your transaction with the bank. Your course access will be activated automatically once your payment is confirmed. Please do not make another payment while this transaction is being checked.';

export const CANONICAL_PAYMENT_STATUSES: CanonicalPaymentStatus[] = [
  'INITIATED',
  'WAITING_FOR_PAYMENT',
  'RECEIPT_RECEIVED',
  'UNDER_VERIFICATION',
  'REVIEW_REQUIRED',
  'VERIFIED',
  'FAILED',
  'REFUND_REQUESTED',
  'REFUND_APPROVED',
  'REFUND_PROCESSING',
  'REFUNDED',
  'REFUND_REJECTED',
];

export function normalizePaymentStatus(status?: string | null): CanonicalPaymentStatus {
  const raw = String(status || '').trim().toUpperCase();
  switch (raw) {
    case 'INITIATED':
      return 'INITIATED';
    case 'WAITING_FOR_PAYMENT':
    case 'PENDING':
      return 'WAITING_FOR_PAYMENT';
    case 'RECEIPT_RECEIVED':
      return 'RECEIPT_RECEIVED';
    case 'UNDER_VERIFICATION':
    case 'SUBMITTED':
      return 'UNDER_VERIFICATION';
    case 'REVIEW_REQUIRED':
    case 'MANUAL_REVIEW':
    case 'REVIEW':
      return 'REVIEW_REQUIRED';
    case 'VERIFIED':
    case 'APPROVED':
    case 'PAID':
      return 'VERIFIED';
    case 'FAILED':
    case 'REJECTED':
    case 'EXPIRED':
      return 'FAILED';
    case 'REFUND_REQUESTED':
      return 'REFUND_REQUESTED';
    case 'REFUND_APPROVED':
      return 'REFUND_APPROVED';
    case 'REFUND_PROCESSING':
      return 'REFUND_PROCESSING';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'REFUND_REJECTED':
      return 'REFUND_REJECTED';
    default:
      return 'INITIATED';
  }
}

export function isPendingPaymentStatus(status?: PaymentStatus | string | null): boolean {
  const s = normalizePaymentStatus(status);
  return (
    s === 'INITIATED' ||
    s === 'WAITING_FOR_PAYMENT' ||
    s === 'RECEIPT_RECEIVED' ||
    s === 'UNDER_VERIFICATION' ||
    s === 'REVIEW_REQUIRED'
  );
}

export function isVerifiedPaymentStatus(status?: PaymentStatus | string | null): boolean {
  return normalizePaymentStatus(status) === 'VERIFIED';
}

export function isRefundPaymentStatus(status?: PaymentStatus | string | null): boolean {
  const s = normalizePaymentStatus(status);
  return (
    s === 'REFUND_REQUESTED' ||
    s === 'REFUND_APPROVED' ||
    s === 'REFUND_PROCESSING' ||
    s === 'REFUNDED' ||
    s === 'REFUND_REJECTED'
  );
}

export const ADMIN_VISIBLE_PAYMENT_STATUSES: CanonicalPaymentStatus[] = [
  'VERIFIED',
  'UNDER_VERIFICATION',
  'REVIEW_REQUIRED',
  'FAILED',
];

const RAZORPAY_PAYMENT_ID_PATTERN = /^pay_[A-Za-z0-9]+$/;

/**
 * Determines whether a payment order belongs in the Admin Panel
 * (Dashboard stats/recent purchases, Payments table, Student payment history, and Audit logs).
 *
 * Pre-verification drafts created when a student slides "Slide to Pay" (`INITIATED` /
 * `WAITING_FOR_PAYMENT`) or Razorpay orders without a gateway payment ID (`pay_*`) stay hidden
 * in the database for secure verification & webhooks, and only appear to admins once Razorpay
 * has actually received/verified the payment (or flagged a real gateway transaction for review).
 */
export function isAdminVisiblePayment(order: {
  status?: PaymentStatus | string | null;
  paymentGateway?: string | null;
  razorpayPaymentId?: string | null;
}): boolean {
  const norm = normalizePaymentStatus(order.status);
  if (norm === 'INITIATED' || norm === 'WAITING_FOR_PAYMENT') {
    return false;
  }
  if (order.paymentGateway === 'razorpay') {
    if (norm === 'VERIFIED' || isRefundPaymentStatus(norm)) {
      return true;
    }
    return Boolean(
      typeof order.razorpayPaymentId === 'string' &&
        RAZORPAY_PAYMENT_ID_PATTERN.test(order.razorpayPaymentId.trim()),
    );
  }
  if (order.paymentGateway === 'free' || order.paymentGateway === 'coupon_100') {
    return norm === 'VERIFIED' || isRefundPaymentStatus(norm);
  }
  return true;
}

export function getPaymentStatusMeta(status?: PaymentStatus | string | null): {
  status: CanonicalPaymentStatus;
  label: string;
  tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
  shortText: string;
} {
  const s = normalizePaymentStatus(status);
  switch (s) {
    case 'INITIATED':
      return { status: s, label: 'INITIATED', tone: 'neutral', shortText: 'Order created' };
    case 'WAITING_FOR_PAYMENT':
      return {
        status: s,
        label: 'WAITING FOR PAYMENT',
        tone: 'info',
        shortText: 'Complete UPI payment & upload screenshot',
      };
    case 'RECEIPT_RECEIVED':
      return {
        status: s,
        label: 'RECEIPT RECEIVED',
        tone: 'info',
        shortText: 'Review extracted receipt details & submit',
      };
    case 'UNDER_VERIFICATION':
      return {
        status: s,
        label: 'UNDER VERIFICATION',
        tone: 'warning',
        shortText: 'Checking transaction against bank statement',
      };
    case 'REVIEW_REQUIRED':
      return {
        status: s,
        label: 'REVIEW REQUIRED',
        tone: 'warning',
        shortText: 'Flagged for manual verification',
      };
    case 'VERIFIED':
      return {
        status: s,
        label: 'VERIFIED',
        tone: 'success',
        shortText: 'Payment confirmed & course active',
      };
    case 'FAILED':
      return { status: s, label: 'FAILED', tone: 'danger', shortText: 'Payment not completed or declined' };
    case 'REFUND_REQUESTED':
      return {
        status: s,
        label: 'REFUND REQUESTED',
        tone: 'warning',
        shortText: 'Refund request pending admin review',
      };
    case 'REFUND_APPROVED':
      return {
        status: s,
        label: 'REFUND APPROVED',
        tone: 'info',
        shortText: 'Refund approved & queued',
      };
    case 'REFUND_PROCESSING':
      return {
        status: s,
        label: 'REFUND PROCESSING',
        tone: 'info',
        shortText: 'Refund transfer in progress',
      };
    case 'REFUNDED':
      return { status: s, label: 'REFUNDED', tone: 'neutral', shortText: 'Refund completed' };
    case 'REFUND_REJECTED':
      return { status: s, label: 'REFUND REJECTED', tone: 'danger', shortText: 'Refund request declined' };
  }
}

export function normalizeUtr(raw?: string | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim();
}

export function normalizeReference(raw?: string | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .trim();
}

export function generatePaymentReference(orderCode: string): string {
  const cleanCode = normalizeReference(orderCode).replace(/[^A-Z0-9]/g, '').slice(-8) || 'ORDER';
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ADYREF-${cleanCode}-${suffix}`;
}

export function buildUpiPaymentUri(input: {
  upiId: string;
  merchantName: string;
  amountInr: number;
  paymentReference: string;
  orderCode: string;
}): string {
  const pa = encodeURIComponent(String(input.upiId || '').trim());
  const pn = encodeURIComponent(String(input.merchantName || 'Adyansh Academy').trim().slice(0, 60));
  const am = Number(input.amountInr || 0).toFixed(2);
  const tr = encodeURIComponent(String(input.paymentReference || input.orderCode).trim());
  const tn = encodeURIComponent(`Adyansh ${input.orderCode} ${input.paymentReference}`.slice(0, 80));
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tr=${tr}&tn=${tn}`;
}

export interface ParsedBankTransactionRow {
  utr: string;
  paymentReference: string;
  amountInr: number;
  direction: 'credit' | 'debit';
  txDate: string;
  txTime: string;
  narration: string;
  payerUpiId: string;
  rawRowText: string;
  fingerprint: string;
}

export function extractUtrFromText(text: string): string {
  const s = String(text || '').toUpperCase();
  // Common Indian UPI bank statement narration patterns
  const patterns = [
    /\bUPI[\/\-:\s]*(?:CR|DR)?[\/\-:\s]*(\d{12})\b/,
    /\b(?:UTR|RRN|REF(?:\s*NO\.?)?|TXN(?:\s*ID)?|IMPS|NEFT)[\s:\/#\-]*([A-Z0-9]{12,22})\b/,
    /\b(\d{12})\b/,
  ];
  for (const rx of patterns) {
    const m = s.match(rx);
    if (m && m[1]) {
      const cleaned = normalizeUtr(m[1]);
      if (cleaned.length >= 10 && cleaned.length <= 24) return cleaned;
    }
  }
  return '';
}

export function extractPaymentReferenceFromText(text: string): string {
  const s = String(text || '').toUpperCase();
  const match = s.match(/\b(ADYREF-[A-Z0-9]{4,12}-[A-Z0-9]{3,8}|ADY-[A-Z0-9]{3,16}|ADY[A-Z0-9]{6,18})\b/);
  return match ? normalizeReference(match[1]) : '';
}

export function extractPayerUpiFromText(text: string): string {
  const m = String(text || '').match(/\b([a-zA-Z0-9._\-]{2,64}@[a-zA-Z0-9.\-]{2,32})\b/);
  return m ? m[1].toLowerCase() : '';
}

export function parseCurrencyAmount(raw?: string | number | null): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  const cleaned = String(raw || '')
    .replace(/,/g, '')
    .replace(/INR|RS\.?|₹|\s/gi, '')
    .replace(/\(?(CR|DR)\)?$/i, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(Math.abs(num) * 100) / 100;
}

export function parseNormalizedDate(raw?: string | null): { txDate: string; txTime: string } {
  const s = String(raw || '').trim();
  if (!s) return { txDate: '', txTime: '' };

  let txTime = '';
  const timeMatch = s.match(/\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\b/i);
  if (timeMatch) txTime = timeMatch[1].toUpperCase();

  // YYYY-MM-DD
  let m = s.match(/\b(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
  if (m) {
    return {
      txDate: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`,
      txTime,
    };
  }
  // DD-MM-YYYY or DD/MM/YYYY
  m = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/);
  if (m) {
    return {
      txDate: `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`,
      txTime,
    };
  }
  // DD-MM-YY or DD/MM/YY
  m = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})\b/);
  if (m) {
    const year = Number(m[3]) >= 70 ? `19${m[3]}` : `20${m[3]}`;
    return {
      txDate: `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`,
      txTime,
    };
  }
  // DD Mon YYYY
  const months: Record<string, string> = {
    JAN: '01',
    FEB: '02',
    MAR: '03',
    APR: '04',
    MAY: '05',
    JUN: '06',
    JUL: '07',
    AUG: '08',
    SEP: '09',
    OCT: '10',
    NOV: '11',
    DEC: '12',
  };
  m = s.toUpperCase().match(/\b(\d{1,2})[\s\-\/](JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-\/](\d{2,4})\b/);
  if (m) {
    const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
    return { txDate: `${yr}-${months[m[2]]}-${m[1].padStart(2, '0')}`, txTime };
  }
  return { txDate: s.slice(0, 20), txTime };
}

/** Deterministic non-crypto string hash suitable for browser + Node unit tests */
export function computeTransactionFingerprint(row: {
  utr?: string;
  amountInr: number;
  txDate?: string;
  txTime?: string;
  narration?: string;
  direction?: string;
}): string {
  const utrNorm = normalizeUtr(row.utr);
  const key = [
    row.direction || 'credit',
    row.amountInr.toFixed(2),
    row.txDate || '',
    utrNorm || '',
    String(row.narration || '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 120),
  ].join('|');
  // FNV-1a 64-bit hex using BigInt for zero collision risk on short keys
  let hash = 14695981039346656037n;
  for (let i = 0; i < key.length; i++) {
    hash ^= BigInt(key.charCodeAt(i));
    hash = (hash * 1099511628211n) & 0xffffffffffffffffn;
  }
  return `tx_${hash.toString(16).padStart(16, '0')}`;
}

/** RFC 4180 CSV parser supporting quoted fields, commas, and CRLF/LF newlines */
export function parseCsvMatrix(csvText: string): string[][] {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function extractTransactionsFromMatrix(matrix: string[][]): {
  rows: ParsedBankTransactionRow[];
  skippedDebits: number;
  skippedInvalid: number;
} {
  if (!matrix.length) return { rows: [], skippedDebits: 0, skippedInvalid: 0 };

  // Locate header row within first 20 lines
  let headerIdx = -1;
  const headerMatches = (line: string[]) => {
    const joined = line.join(' ').toLowerCase();
    return (
      (joined.includes('date') || joined.includes('txn')) &&
      (joined.includes('credit') ||
        joined.includes('deposit') ||
        joined.includes('amount') ||
        joined.includes('narration') ||
        joined.includes('description') ||
        joined.includes('particular'))
    );
  };
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    if (headerMatches(matrix[i])) {
      headerIdx = i;
      break;
    }
  }

  const headers = (headerIdx >= 0 ? matrix[headerIdx] : matrix[0]).map((h) => h.toLowerCase().trim());
  const dataRows = headerIdx >= 0 ? matrix.slice(headerIdx + 1) : matrix;

  const findCol = (pred: (h: string) => boolean) => headers.findIndex(pred);
  const dateCol = findCol((h) => h.includes('date') || h.includes('value dt'));
  const timeCol = findCol((h) => h.includes('time'));
  const narrationCol = findCol(
    (h) => h.includes('narration') || h.includes('description') || h.includes('particular') || h.includes('remark')
  );
  const refCol = findCol(
    (h) =>
      h.includes('utr') ||
      h.includes('rrn') ||
      h.includes('chq') ||
      h.includes('ref') ||
      h.includes('txn id') ||
      h.includes('transaction id')
  );
  const creditCol = findCol((h) => h.includes('credit') || h.includes('deposit') || h === 'cr');
  const debitCol = findCol((h) => h.includes('debit') || h.includes('withdrawal') || h === 'dr');
  const amountCol = findCol((h) => h === 'amount' || h.includes('txn amount') || h.includes('transaction amount'));
  const typeCol = findCol((h) => h.includes('type') || h.includes('cr/dr') || h.includes('dr/cr'));
  const payerCol = findCol((h) => h.includes('payer') || h.includes('upi id') || h.includes('vpa'));

  const out: ParsedBankTransactionRow[] = [];
  let skippedDebits = 0;
  let skippedInvalid = 0;

  for (const r of dataRows) {
    const rawRowText = r.join(' | ').trim();
    if (!rawRowText) continue;

    // Ignore summary/footer rows
    const lowerJoined = rawRowText.toLowerCase();
    if (lowerJoined.includes('opening balance') || lowerJoined.includes('closing balance') || lowerJoined.startsWith('total')) {
      continue;
    }

    let amountInr = 0;
    let direction: 'credit' | 'debit' = 'credit';

    if (creditCol >= 0 || debitCol >= 0) {
      const creditVal = creditCol >= 0 ? parseCurrencyAmount(r[creditCol]) : 0;
      const debitVal = debitCol >= 0 ? parseCurrencyAmount(r[debitCol]) : 0;
      if (creditVal > 0 && debitVal === 0) {
        amountInr = creditVal;
        direction = 'credit';
      } else if (debitVal > 0 && creditVal === 0) {
        amountInr = debitVal;
        direction = 'debit';
      } else if (creditVal > 0) {
        amountInr = creditVal;
        direction = 'credit';
      } else {
        skippedInvalid++;
        continue;
      }
    } else if (amountCol >= 0) {
      const amtCell = String(r[amountCol] || '').trim();
      amountInr = parseCurrencyAmount(amtCell);
      const typeCell = typeCol >= 0 ? String(r[typeCol] || '').toUpperCase() : '';
      if (/\bDR\b|DEBIT|WITHDRAW/i.test(typeCell) || /\bDR\b/i.test(amtCell) || amtCell.startsWith('-')) {
        direction = 'debit';
      } else if (/\bCR\b|CREDIT|DEPOSIT/i.test(typeCell) || /\bCR\b/i.test(amtCell)) {
        direction = 'credit';
      }
    } else {
      skippedInvalid++;
      continue;
    }

    if (amountInr <= 0) {
      skippedInvalid++;
      continue;
    }

    if (direction === 'debit') {
      skippedDebits++;
      continue;
    }

    const narration = narrationCol >= 0 ? String(r[narrationCol] || '').trim() : rawRowText;
    const explicitRef = refCol >= 0 ? String(r[refCol] || '').trim() : '';
    const dateRaw = dateCol >= 0 ? String(r[dateCol] || '').trim() : '';
    const timeRaw = timeCol >= 0 ? String(r[timeCol] || '').trim() : '';
    const { txDate, txTime: parsedTime } = parseNormalizedDate(dateRaw);
    const txTime = timeRaw || parsedTime;

    const combinedSearchText = `${explicitRef} ${narration} ${rawRowText}`;
    const utr = normalizeUtr(explicitRef.length >= 10 ? explicitRef : '') || extractUtrFromText(combinedSearchText);
    const paymentReference = extractPaymentReferenceFromText(combinedSearchText);
    const payerUpiId =
      (payerCol >= 0 ? extractPayerUpiFromText(String(r[payerCol] || '')) : '') ||
      extractPayerUpiFromText(combinedSearchText);

    // Filter out rows that are clearly non-UPI bank interest/cash only if there's no UTR and no ADY ref
    // (Keep all credit rows that carry UPI/IMPS/UTR/ADY signals or valid credit entries so admin sees unmatched credits too)
    out.push({
      utr,
      paymentReference,
      amountInr,
      direction: 'credit',
      txDate,
      txTime,
      narration,
      payerUpiId,
      rawRowText,
      fingerprint: computeTransactionFingerprint({
        utr,
        amountInr,
        txDate,
        txTime,
        narration,
        direction: 'credit',
      }),
    });
  }

  return { rows: out, skippedDebits, skippedInvalid };
}

export function parseBankStatementCsv(csvText: string) {
  const matrix = parseCsvMatrix(csvText);
  return extractTransactionsFromMatrix(matrix);
}

/** Fallback parser for extracted PDF text lines when rows aren't structured CSV */
export function extractTextBankTransactions(rawText: string): {
  rows: ParsedBankTransactionRow[];
  skippedDebits: number;
  skippedInvalid: number;
} {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const rows: ParsedBankTransactionRow[] = [];
  let skippedDebits = 0;

  for (const line of lines) {
    if (!/(UPI|ADYREF|IMPS|CR|CREDIT)/i.test(line)) continue;
    if (/(OPENING BALANCE|CLOSING BALANCE|STATEMENT OF ACCOUNT)/i.test(line)) continue;

    // Skip explicit debit lines unless credit marker is clearly present
    if (/\b(DR|DEBIT|WITHDRAWAL)\b/i.test(line) && !/\b(CR|CREDIT)\b/i.test(line)) {
      skippedDebits++;
      continue;
    }

    const amountMatches = [...line.matchAll(/(?:₹|RS\.?|INR)?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})|\d+\.\d{2})/gi)];
    if (!amountMatches.length) continue;

    // Prefer first decimal amount before running balance
    const amountInr = parseCurrencyAmount(amountMatches[0][1]);
    if (amountInr <= 0) continue;

    const { txDate, txTime } = parseNormalizedDate(line);
    const utr = extractUtrFromText(line);
    const paymentReference = extractPaymentReferenceFromText(line);
    const payerUpiId = extractPayerUpiFromText(line);

    if (!utr && !paymentReference && !/UPI/i.test(line)) continue;

    rows.push({
      utr,
      paymentReference,
      amountInr,
      direction: 'credit',
      txDate,
      txTime,
      narration: line,
      payerUpiId,
      rawRowText: line,
      fingerprint: computeTransactionFingerprint({
        utr,
        amountInr,
        txDate,
        txTime,
        narration: line,
        direction: 'credit',
      }),
    });
  }

  return { rows, skippedDebits, skippedInvalid: 0 };
}

export type ReconciliationMatchMethod =
  | 'exact_utr_amount'
  | 'exact_reference_amount'
  | 'amount_datetime_narration';

export interface ReconciliationAction {
  bankTransaction: UpiBankTransaction;
  action: 'matched' | 'review_required' | 'unmatched' | 'duplicate_skipped';
  orderId?: string;
  matchMethod?: ReconciliationMatchMethod;
  reason?: string;
}

export interface ReconciliationResult {
  statementDuplicate: boolean;
  importedTransactions: UpiBankTransaction[];
  actions: ReconciliationAction[];
  summary: {
    totalRowsParsed: number;
    newlyImported: number;
    skippedDuplicateTransactions: number;
    matchedCount: number;
    reviewRequiredCount: number;
    unmatchedCount: number;
  };
}

function datesWithinDays(a?: string, b?: string, maxDays = 3): boolean {
  if (!a || !b) return false;
  const da = new Date(a.includes('T') ? a : `${a}T00:00:00Z`).getTime();
  const db = new Date(b.includes('T') ? b : `${b}T00:00:00Z`).getTime();
  if (Number.isNaN(da) || Number.isNaN(db)) return false;
  const diffDays = Math.abs(da - db) / (1000 * 60 * 60 * 24);
  return diffDays <= maxDays;
}

/**
 * Core duplicate-safe reconciliation engine enforcing:
 * 1. Statement-level SHA-256 deduplication
 * 2. Bank transaction-level deduplication (fingerprint + normalized UTR)
 * 3. Allocation deduplication (1 bank credit -> max 1 payment order; already VERIFIED untouched)
 *
 * Matching priority:
 * 1. Exact UTR/RRN + exact credit amount
 * 2. Exact payment reference + exact credit amount
 * 3. Exact amount + date proximity + corroborating payer UPI / mobile / OCR UTR evidence
 *
 * Never verifies using amount alone. Ambiguous multi-matches go to REVIEW_REQUIRED.
 */
export function reconcileBankTransactions(params: {
  statementId: string;
  statementHash: string;
  incomingRows: ParsedBankTransactionRow[];
  existingStatementHashes: Set<string>;
  existingTxFingerprints: Set<string>;
  existingTxUtrs: Set<string>;
  orders: PaymentOrder[];
  makeId: () => string;
  nowIso: string;
}): ReconciliationResult {
  const {
    statementId,
    statementHash,
    incomingRows,
    existingStatementHashes,
    existingTxFingerprints,
    existingTxUtrs,
    orders,
    makeId,
    nowIso,
  } = params;

  if (existingStatementHashes.has(statementHash)) {
    return {
      statementDuplicate: true,
      importedTransactions: [],
      actions: [],
      summary: {
        totalRowsParsed: incomingRows.length,
        newlyImported: 0,
        skippedDuplicateTransactions: incomingRows.length,
        matchedCount: 0,
        reviewRequiredCount: 0,
        unmatchedCount: 0,
      },
    };
  }

  const seenFingerprints = new Set<string>(existingTxFingerprints);
  const seenUtrs = new Set<string>([...existingTxUtrs].map(normalizeUtr).filter(Boolean));
  const allocatedOrderIds = new Set<string>();

  // Eligible orders: pending legacy/UPI orders only (NEVER re-verify VERIFIED / REFUNDED / Razorpay orders)
  const eligibleOrders = orders.filter(
    (o) => isPendingPaymentStatus(o.status) && o.paymentGateway !== 'razorpay',
  );

  const importedTransactions: UpiBankTransaction[] = [];
  const actions: ReconciliationAction[] = [];

  let skippedDuplicateTransactions = 0;
  let matchedCount = 0;
  let reviewRequiredCount = 0;
  let unmatchedCount = 0;

  for (const row of incomingRows) {
    const utrNorm = normalizeUtr(row.utr);
    const isDuplicateFp = seenFingerprints.has(row.fingerprint);
    const isDuplicateUtr = Boolean(utrNorm && seenUtrs.has(utrNorm));

    if (isDuplicateFp || isDuplicateUtr) {
      skippedDuplicateTransactions++;
      const dupTx: UpiBankTransaction = {
        id: makeId(),
        statementId,
        transactionFingerprint: row.fingerprint,
        utrReference: utrNorm,
        paymentReference: normalizeReference(row.paymentReference) || undefined,
        amount: row.amountInr,
        creditDate: row.txDate,
        creditTime: row.txTime || undefined,
        narration: row.narration,
        payerUpiId: row.payerUpiId || undefined,
        matchStatus: 'duplicate',
        reviewReason: isDuplicateUtr ? `Duplicate UTR ${utrNorm}` : 'Duplicate bank transaction fingerprint',
        importedAt: nowIso,
      };
      actions.push({
        bankTransaction: dupTx,
        action: 'duplicate_skipped',
        reason: dupTx.reviewReason,
      });
      continue;
    }

    seenFingerprints.add(row.fingerprint);
    if (utrNorm) seenUtrs.add(utrNorm);

    const tx: UpiBankTransaction = {
      id: makeId(),
      statementId,
      transactionFingerprint: row.fingerprint,
      utrReference: utrNorm,
      paymentReference: normalizeReference(row.paymentReference) || undefined,
      amount: row.amountInr,
      creditDate: row.txDate,
      creditTime: row.txTime || undefined,
      narration: row.narration,
      payerUpiId: row.payerUpiId || undefined,
      matchStatus: 'unmatched',
      importedAt: nowIso,
    };

    const availableOrders = eligibleOrders.filter((o) => !allocatedOrderIds.has(o.id));
    const exactAmountOrders = availableOrders.filter(
      (o) => Math.abs(Number(o.expectedAmount) - row.amountInr) < 0.01
    );

    // Priority 1: Exact UTR/RRN + exact credit amount
    const p1Matches = utrNorm
      ? exactAmountOrders.filter(
          (o) => normalizeUtr(o.utrReference) === utrNorm && normalizeUtr(o.utrReference).length >= 10
        )
      : [];

    if (p1Matches.length === 1) {
      const target = p1Matches[0];
      allocatedOrderIds.add(target.id);
      tx.matchStatus = 'matched';
      tx.matchedPaymentOrderId = target.id;
      tx.matchMethod = 'exact_utr_amount';
      tx.reviewReason = `Matched by exact UTR (${utrNorm}) and amount (₹${row.amountInr.toFixed(2)})`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'matched',
        orderId: target.id,
        matchMethod: 'exact_utr_amount',
        reason: tx.reviewReason,
      });
      matchedCount++;
      continue;
    }

    if (p1Matches.length > 1) {
      tx.matchStatus = 'review_required';
      tx.reviewReason = `Multiple pending orders share UTR ${utrNorm} and amount ₹${row.amountInr.toFixed(2)}`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'review_required',
        orderId: p1Matches[0].id,
        reason: tx.reviewReason,
      });
      reviewRequiredCount++;
      continue;
    }

    // Check if UTR matches a pending order with a DIFFERENT amount -> manual review!
    if (utrNorm) {
      const utrWrongAmt = availableOrders.filter((o) => normalizeUtr(o.utrReference) === utrNorm);
      if (utrWrongAmt.length > 0) {
        tx.matchStatus = 'review_required';
        tx.reviewReason = `UTR ${utrNorm} matched order ${utrWrongAmt[0].orderCode}, but amount mismatch (bank ₹${row.amountInr.toFixed(
          2
        )} vs order ₹${Number(utrWrongAmt[0].expectedAmount).toFixed(2)})`;
        importedTransactions.push(tx);
        actions.push({
          bankTransaction: tx,
          action: 'review_required',
          orderId: utrWrongAmt[0].id,
          reason: tx.reviewReason,
        });
        reviewRequiredCount++;
        continue;
      }
    }

    // Priority 2: Exact payment reference + exact credit amount
    const refNorm = normalizeReference(row.paymentReference);
    const narrationUpper = row.narration.toUpperCase();
    const p2Matches = exactAmountOrders.filter((o) => {
      const oRef = normalizeReference(o.paymentReference);
      const oCode = normalizeReference(o.orderCode);
      if (refNorm && oRef && refNorm === oRef) return true;
      if (oRef && oRef.length >= 6 && narrationUpper.includes(oRef)) return true;
      if (oCode && oCode.length >= 6 && narrationUpper.includes(oCode)) return true;
      return false;
    });

    if (p2Matches.length === 1) {
      const target = p2Matches[0];
      allocatedOrderIds.add(target.id);
      tx.matchStatus = 'matched';
      tx.matchedPaymentOrderId = target.id;
      tx.matchMethod = 'exact_reference_amount';
      tx.reviewReason = `Matched by payment reference (${target.paymentReference || target.orderCode}) and amount (₹${row.amountInr.toFixed(
        2
      )})`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'matched',
        orderId: target.id,
        matchMethod: 'exact_reference_amount',
        reason: tx.reviewReason,
      });
      matchedCount++;
      continue;
    }

    if (p2Matches.length > 1) {
      tx.matchStatus = 'review_required';
      tx.reviewReason = `Multiple orders matched payment reference and amount ₹${row.amountInr.toFixed(2)}`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'review_required',
        orderId: p2Matches[0].id,
        reason: tx.reviewReason,
      });
      reviewRequiredCount++;
      continue;
    }

    // Priority 3: Amount + date proximity + strong corroborating evidence
    const p3Matches = exactAmountOrders.filter((o) => {
      const orderDate = o.paidDate || o.submittedAt || o.createdAt;
      const closeDate = datesWithinDays(row.txDate, orderDate, 3);
      if (!closeDate) return false;

      const payerMatch =
        Boolean(row.payerUpiId && o.payerUpiId && row.payerUpiId.toLowerCase() === o.payerUpiId.toLowerCase());
      const mobileDigits = String(o.studentMobile || '').replace(/\D/g, '').slice(-10);
      const mobileMatch = Boolean(
        mobileDigits.length === 10 && row.narration.replace(/\D/g, '').includes(mobileDigits)
      );
      const ocrUtrMatch = Boolean(
        utrNorm && o.ocrData?.utrReference && normalizeUtr(o.ocrData.utrReference) === utrNorm
      );

      return payerMatch || mobileMatch || ocrUtrMatch;
    });

    if (p3Matches.length === 1) {
      const target = p3Matches[0];
      allocatedOrderIds.add(target.id);
      tx.matchStatus = 'matched';
      tx.matchedPaymentOrderId = target.id;
      tx.matchMethod = 'amount_datetime_narration';
      tx.reviewReason = `Matched by amount (₹${row.amountInr.toFixed(2)}), date proximity, and corroborating payer/reference evidence`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'matched',
        orderId: target.id,
        matchMethod: 'amount_datetime_narration',
        reason: tx.reviewReason,
      });
      matchedCount++;
      continue;
    }

    if (p3Matches.length > 1) {
      tx.matchStatus = 'review_required';
      tx.reviewReason = `Ambiguous corroboration across ${p3Matches.length} pending orders for ₹${row.amountInr.toFixed(
        2
      )}`;
      importedTransactions.push(tx);
      actions.push({
        bankTransaction: tx,
        action: 'review_required',
        orderId: p3Matches[0].id,
        reason: tx.reviewReason,
      });
      reviewRequiredCount++;
      continue;
    }

    // Never auto-verify on amount alone!
    tx.matchStatus = 'unmatched';
    tx.reviewReason = 'No reliable UTR, payment reference, or corroborating match found';
    importedTransactions.push(tx);
    actions.push({
      bankTransaction: tx,
      action: 'unmatched',
      reason: tx.reviewReason,
    });
    unmatchedCount++;
  }

  return {
    statementDuplicate: false,
    importedTransactions,
    actions,
    summary: {
      totalRowsParsed: incomingRows.length,
      newlyImported: importedTransactions.length,
      skippedDuplicateTransactions,
      matchedCount,
      reviewRequiredCount,
      unmatchedCount,
    },
  };
}
