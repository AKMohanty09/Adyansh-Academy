import crypto from 'node:crypto';
import { store, uid } from './store.ts';
import {
  activateVerifiedPaymentOrder,
  dispatchVerifiedPaymentSideEffects,
} from './upiPayments.ts';
import { normalizePaymentStatus } from '../src/utils/upiReconciliation.ts';
import { razorpayCircuitBreaker, withExponentialBackoff } from './resilience.ts';
import type { PaymentOrder } from '../src/shared/types.ts';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

export const RAZORPAY_ORDER_ID_RE = /^order_[A-Za-z0-9]+$/;
export const RAZORPAY_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]+$/;
export const RAZORPAY_SIGNATURE_RE = /^[0-9a-f]{64}$/i;
export const RAZORPAY_ORDER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_WEBHOOK_EVENT_HISTORY = 2000;

export interface RazorpayConfigStatus {
  configured: boolean;
  keyIdPresent: boolean;
  keySecretPresent: boolean;
  webhookSecretPresent: boolean;
  mode: 'live' | 'test' | 'unconfigured';
}

export interface RazorpayOrderResponse {
  id: string;
  entity: string;
  amount: number;
  amount_paid: number;
  amount_due: number;
  currency: string;
  receipt?: string;
  status: string;
  created_at?: number;
}

export interface RazorpayPaymentResponse {
  id: string;
  entity: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed' | string;
  order_id: string | null;
  method?: string;
  email?: string;
  contact?: string;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
  captured?: boolean;
  created_at?: number;
}

/** Secure structured payment logger — strips any accidental secret/signature keys. */
export function logPaymentSecurityEvent(
  event: string,
  meta: Record<string, string | number | boolean | null | undefined> = {},
): void {
  const sanitized: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/secret|signature|authorization|token|password/i.test(k)) continue;
    if (v === undefined) continue;
    sanitized[k] = typeof v === 'string' ? v.slice(0, 180) : v;
  }
  console.log(
    JSON.stringify({
      scope: 'razorpay_security',
      event,
      at: new Date().toISOString(),
      ...sanitized,
    }),
  );
}

export function getPublicRazorpayKeyId(): string {
  return (process.env.RAZORPAY_KEY_ID || '').trim();
}

function getRazorpayKeySecret(): string {
  return (process.env.RAZORPAY_KEY_SECRET || '').trim();
}

function getRazorpayWebhookSecret(): string {
  return (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
}

export function isRazorpayConfigured(): boolean {
  return Boolean(getPublicRazorpayKeyId() && getRazorpayKeySecret());
}

export function getRazorpayConfigStatus(): RazorpayConfigStatus {
  const keyId = getPublicRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();
  const webhookSecret = getRazorpayWebhookSecret();
  const configured = Boolean(keyId && keySecret);
  let mode: RazorpayConfigStatus['mode'] = 'unconfigured';
  if (configured) {
    mode = keyId.startsWith('rzp_live_') ? 'live' : 'test';
  }
  return {
    configured,
    keyIdPresent: Boolean(keyId),
    keySecretPresent: Boolean(keySecret),
    webhookSecretPresent: Boolean(webhookSecret),
    mode,
  };
}

export function isRefundOrLockedOrderStatus(status: string | undefined): boolean {
  const norm = normalizePaymentStatus(status);
  return (
    norm === 'REFUNDED' ||
    norm === 'REFUND_APPROVED' ||
    norm === 'REFUND_PROCESSING'
  );
}

export function isRazorpayOrderExpired(order: Pick<PaymentOrder, 'createdAt'>, nowMs = Date.now()): boolean {
  const createdMs = new Date(order.createdAt || '').getTime();
  if (!Number.isFinite(createdMs)) return true;
  return nowMs - createdMs > RAZORPAY_ORDER_TTL_MS;
}

export function findOrderUsingRazorpayPaymentId(
  payments: PaymentOrder[],
  razorpayPaymentId: string,
  excludeOrderId: string,
): PaymentOrder | undefined {
  const cleanId = razorpayPaymentId.trim();
  if (!cleanId) return undefined;
  return payments.find(
    (p) =>
      p.id !== excludeOrderId &&
      typeof p.razorpayPaymentId === 'string' &&
      p.razorpayPaymentId.trim() === cleanId,
  );
}

function timingSafeHexEquals(expectedHex: string, receivedHex: string): boolean {
  const exp = expectedHex.trim().toLowerCase();
  const rec = receivedHex.trim().toLowerCase();
  if (!exp || !rec || exp.length !== rec.length) return false;
  if (!/^[0-9a-f]+$/.test(exp) || !/^[0-9a-f]+$/.test(rec)) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(exp, 'hex'), Buffer.from(rec, 'hex'));
  } catch {
    return false;
  }
}

export function verifyRazorpayCheckoutSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret?: string;
}): boolean {
  const secret = (params.keySecret ?? getRazorpayKeySecret()).trim();
  const orderId = (params.razorpayOrderId || '').trim();
  const paymentId = (params.razorpayPaymentId || '').trim();
  const signature = (params.razorpaySignature || '').trim();
  if (!secret) return false;
  if (
    !RAZORPAY_ORDER_ID_RE.test(orderId) ||
    !RAZORPAY_PAYMENT_ID_RE.test(paymentId) ||
    !RAZORPAY_SIGNATURE_RE.test(signature)
  ) {
    return false;
  }
  const payload = `${orderId}|${paymentId}`;
  const expected = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  return timingSafeHexEquals(expected, signature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  webhookSecret?: string,
): boolean {
  const secret = (webhookSecret ?? getRazorpayWebhookSecret()).trim();
  const signature = typeof signatureHeader === 'string' ? signatureHeader.trim() : '';
  if (!secret || !signature || !RAZORPAY_SIGNATURE_RE.test(signature)) return false;
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
  if (bodyBuf.length === 0) return false;
  const expected = crypto.createHmac('sha256', secret).update(bodyBuf).digest('hex');
  return timingSafeHexEquals(expected, signature);
}

/** Strict capture check: ONLY accept status === "captured" and captured !== false. */
export function isRazorpayPaymentCaptured(payment: RazorpayPaymentResponse | null | undefined): boolean {
  if (!payment || typeof payment !== 'object') return false;
  if (typeof payment.id !== 'string' || !RAZORPAY_PAYMENT_ID_RE.test(payment.id.trim())) return false;
  if (payment.entity && payment.entity !== 'payment') return false;
  if (String(payment.status || '').toLowerCase() !== 'captured') return false;
  if (payment.captured === false) return false;
  return true;
}

function buildBasicAuthHeader(): string {
  const keyId = getPublicRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();
  if (!keyId || !keySecret) {
    throw new Error('Razorpay API credentials are not configured on the server.');
  }
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
}

async function razorpayRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!razorpayCircuitBreaker.canExecute()) {
    throw new Error('Payment gateway temporarily paused due to upstream instability. Please retry in a few seconds.');
  }
  const method = (init.method || 'GET').toUpperCase();
  const isIdempotentRead = method === 'GET' || method === 'HEAD';

  const executeOnce = async (): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${RAZORPAY_API_BASE}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: buildBasicAuthHeader(),
          'Content-Type': 'application/json',
          ...(init.headers || {}),
        },
      });
      const text = await res.text();
      let json: Record<string, any> = {};
      try {
        json = text ? (JSON.parse(text) as Record<string, any>) : {};
      } catch {
        json = {};
      }
      if (!res.ok) {
        const apiMessage =
          typeof json?.error?.description === 'string' && json.error.description.trim()
            ? json.error.description.trim()
            : `Razorpay API returned HTTP ${res.status}.`;
        const err = new Error(apiMessage) as Error & { status?: number };
        err.status = res.status;
        // Only treat 5xx/429 upstream errors as circuit-breaker failures (not caller 4xx)
        if (res.status >= 500 || res.status === 429) {
          razorpayCircuitBreaker.recordFailure();
        }
        throw err;
      }
      razorpayCircuitBreaker.recordSuccess();
      return json as T;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === undefined) {
        // Network error / timeout
        razorpayCircuitBreaker.recordFailure();
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  if (!isIdempotentRead) {
    return executeOnce();
  }
  return withExponentialBackoff(() => executeOnce(), {
    retries: 2,
    baseDelayMs: 250,
    maxDelayMs: 1500,
    shouldRetry: (err) => {
      const status = (err as { status?: number })?.status;
      return status === undefined || status >= 500 || status === 429;
    },
  });
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  currency?: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}): Promise<RazorpayOrderResponse> {
  if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
    throw new Error('Invalid payment amount for Razorpay order.');
  }
  const currency = params.currency || 'INR';
  if (currency !== 'INR') {
    throw new Error('Only INR currency is supported.');
  }
  const created = await razorpayRequest<RazorpayOrderResponse>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      amount: params.amountPaise,
      currency,
      receipt: params.receipt.slice(0, 40),
      notes: params.notes || {},
    }),
  });
  if (
    !created ||
    typeof created.id !== 'string' ||
    !RAZORPAY_ORDER_ID_RE.test(created.id) ||
    Number(created.amount) !== params.amountPaise ||
    String(created.currency || '').toUpperCase() !== 'INR'
  ) {
    throw new Error('Razorpay returned an invalid order response.');
  }
  return created;
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentResponse> {
  const clean = (paymentId || '').trim();
  if (!clean || !RAZORPAY_PAYMENT_ID_RE.test(clean)) {
    throw new Error('Invalid Razorpay payment ID.');
  }
  return razorpayRequest<RazorpayPaymentResponse>(`/payments/${encodeURIComponent(clean)}`, {
    method: 'GET',
  });
}

export async function fetchRazorpayOrderPayments(
  orderId: string,
): Promise<{ items: RazorpayPaymentResponse[] }> {
  const clean = (orderId || '').trim();
  if (!clean || !RAZORPAY_ORDER_ID_RE.test(clean)) {
    throw new Error('Invalid Razorpay order ID.');
  }
  const data = await razorpayRequest<{ items?: RazorpayPaymentResponse[] }>(
    `/orders/${encodeURIComponent(clean)}/payments`,
    { method: 'GET' },
  );
  return { items: Array.isArray(data?.items) ? data.items : [] };
}

export function mapRazorpayMethod(
  method?: string,
): PaymentOrder['paymentMethod'] {
  const m = String(method || '').toLowerCase();
  if (m === 'upi') return 'upi';
  if (m === 'card') return 'card';
  if (m === 'netbanking') return 'netbanking';
  if (m === 'wallet') return 'wallet';
  return 'razorpay';
}

export function verifyRazorpayPaymentMatchesOrder(params: {
  order: PaymentOrder;
  payment: RazorpayPaymentResponse;
  expectedAmountPaise: number;
}): { ok: true } | { ok: false; reason: string } {
  const { order, payment, expectedAmountPaise } = params;

  if (!order.razorpayOrderId || !RAZORPAY_ORDER_ID_RE.test(order.razorpayOrderId.trim())) {
    return { ok: false, reason: 'Database order is missing a valid Razorpay order ID.' };
  }
  if (!payment || typeof payment !== 'object') {
    return { ok: false, reason: 'Invalid Razorpay payment payload.' };
  }
  if (!payment.id || !RAZORPAY_PAYMENT_ID_RE.test(String(payment.id).trim())) {
    return { ok: false, reason: 'Missing or invalid Razorpay payment ID.' };
  }
  if (!payment.order_id || !RAZORPAY_ORDER_ID_RE.test(String(payment.order_id).trim())) {
    return { ok: false, reason: 'Payment is missing its associated Razorpay order ID.' };
  }
  if (payment.order_id.trim() !== order.razorpayOrderId.trim()) {
    return { ok: false, reason: 'Payment order ID does not match this checkout order.' };
  }
  if (!Number.isInteger(expectedAmountPaise) || expectedAmountPaise <= 0) {
    return { ok: false, reason: 'Invalid expected order amount.' };
  }
  if (!Number.isInteger(Number(payment.amount)) || Number(payment.amount) !== expectedAmountPaise) {
    return {
      ok: false,
      reason: `Payment amount mismatch (expected ₹${(expectedAmountPaise / 100).toFixed(2)}, received ₹${(Number(payment.amount || 0) / 100).toFixed(2)}).`,
    };
  }
  const currency = String(payment.currency || '').toUpperCase();
  const expectedCurrency = String(order.currency || 'INR').toUpperCase();
  if (expectedCurrency !== 'INR' || currency !== 'INR') {
    return { ok: false, reason: `Payment currency mismatch (expected INR, got ${currency || 'unknown'}).` };
  }
  return { ok: true };
}

export function recordProcessedWebhookEvent(db: { processedWebhookEvents: string[] }, eventId: string): void {
  const clean = eventId.trim();
  if (!clean || db.processedWebhookEvents.includes(clean)) return;
  db.processedWebhookEvents.push(clean);
  if (db.processedWebhookEvents.length > MAX_WEBHOOK_EVENT_HISTORY) {
    db.processedWebhookEvents.splice(0, db.processedWebhookEvents.length - MAX_WEBHOOK_EVENT_HISTORY);
  }
}

export async function activateRazorpayVerifiedOrder(params: {
  order: PaymentOrder;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paymentMethod?: string;
  actorName: string;
  matchMethod: 'razorpay_signature' | 'razorpay_webhook' | 'razorpay_api';
  note?: string;
  signatureVerified: boolean;
  broadcast: (event: string, payload: unknown) => void;
  additionalWebhookEventId?: string;
}): Promise<{ activated: boolean; alreadyVerified: boolean; enrollmentId?: string }> {
  const { order } = params;
  const db = store.read();
  const nowIso = new Date().toISOString();
  const cleanOrderId = (params.razorpayOrderId || '').trim();
  const cleanPaymentId = (params.razorpayPaymentId || '').trim();

  if (order.paymentGateway !== 'razorpay') {
    throw new Error('Order is not a Razorpay checkout order.');
  }
  if (!order.razorpayOrderId || !RAZORPAY_ORDER_ID_RE.test(order.razorpayOrderId)) {
    throw new Error('Order is missing a valid server-created Razorpay order ID.');
  }
  if (!RAZORPAY_ORDER_ID_RE.test(cleanOrderId) || cleanOrderId !== order.razorpayOrderId) {
    throw new Error('Razorpay order ID mismatch.');
  }
  if (!RAZORPAY_PAYMENT_ID_RE.test(cleanPaymentId)) {
    throw new Error('Invalid Razorpay payment ID.');
  }
  if (isRefundOrLockedOrderStatus(order.status)) {
    throw new Error(`Order cannot be activated in status ${order.status}.`);
  }

  // Prevent replaying a captured Razorpay payment ID across two different orders
  const duplicateOrder = findOrderUsingRazorpayPaymentId(db.payments, cleanPaymentId, order.id);
  if (duplicateOrder) {
    logPaymentSecurityEvent('duplicate_payment_id_rejected', {
      orderId: order.id,
      orderCode: order.orderCode,
      duplicateOrderCode: duplicateOrder.orderCode,
      razorpayPaymentId: cleanPaymentId,
    });
    throw new Error('This Razorpay payment ID is already linked to another order.');
  }

  // Strictly idempotent when already verified with active enrollment
  if (order.status === 'VERIFIED' && order.enrollmentStatus === 'active') {
    if (order.razorpayPaymentId && order.razorpayPaymentId !== cleanPaymentId) {
      throw new Error('Order is already verified with a different payment ID.');
    }
    if (params.additionalWebhookEventId) {
      recordProcessedWebhookEvent(db, params.additionalWebhookEventId);
      await store.saveNow();
    }
    return {
      activated: false,
      alreadyVerified: true,
      enrollmentId: db.enrollments.find(
        (e) => e.studentId === order.studentId && e.courseId === order.courseId && e.status === 'active',
      )?.id,
    };
  }

  // Snapshot state for atomic rollback if persistence fails
  const orderSnapshot = JSON.parse(JSON.stringify(order)) as PaymentOrder;
  const coupon = order.couponId ? (db.coupons || []).find((c) => c.id === order.couponId) : undefined;
  const prevCouponUsed = coupon ? coupon.usedCount : undefined;
  const prevCouponUpdatedAt = coupon ? coupon.updatedAt : undefined;
  const student = db.students.find((s) => s.id === order.studentId);
  const prevStudentEmail = student?.email;
  const prevStudentMobile = student?.mobile;
  const prevEnrollmentSnapshot = db.enrollments.find(
    (e) => e.studentId === order.studentId && e.courseId === order.courseId,
  );
  const enrollmentBackup = prevEnrollmentSnapshot
    ? JSON.parse(JSON.stringify(prevEnrollmentSnapshot))
    : null;
  const prevWebhookCount = db.processedWebhookEvents.length;
  const prevAuditCount = db.auditLogs.length;

  let createdEnrollmentId: string | undefined;
  let expiresAt = nowIso;

  try {
    order.paymentGateway = 'razorpay';
    order.razorpayOrderId = cleanOrderId;
    order.razorpayPaymentId = cleanPaymentId;
    order.utrReference = cleanPaymentId;
    order.paymentMethod = mapRazorpayMethod(params.paymentMethod);
    order.razorpaySignatureVerified = Boolean(order.razorpaySignatureVerified || params.signatureVerified);
    order.verificationTimestamp = nowIso;
    order.failureReason = undefined;
    order.enrollmentStatus = 'active';
    order.paidDate = nowIso.slice(0, 10);
    order.paidTime = new Date(nowIso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
    order.displayedStatus = 'captured';

    // Record coupon usage exactly once
    if (coupon && !order.couponUsageRecorded) {
      coupon.usedCount = Number(coupon.usedCount || 0) + 1;
      coupon.updatedAt = nowIso;
      order.couponUsageRecorded = true;
    }

    // Persist student billing info if missing on student record
    if (student) {
      if (!student.email && order.billingEmail) {
        student.email = order.billingEmail;
      }
      if (!student.mobile && order.billingMobile) {
        student.mobile = order.billingMobile;
      }
    }

    const res = await activateVerifiedPaymentOrder({
      order,
      actorName: params.actorName,
      matchMethod: params.matchMethod,
      note:
        params.note ||
        `Razorpay payment ${cleanPaymentId} captured and verified server-side. Course activated.`,
      deferSideEffects: true,
    });

    createdEnrollmentId = res.enrollmentId;
    expiresAt = res.expiresAt || nowIso;

    if (!res.alreadyVerified) {
      order.logs.push({
        id: uid('plog'),
        action: 'ENROLLMENT_ACTIVATED',
        actor: params.actorName,
        note: `Course enrollment activated for order ${order.orderCode}.`,
        metadata: {
          razorpayOrderId: cleanOrderId,
          razorpayPaymentId: cleanPaymentId,
          matchMethod: params.matchMethod,
          signatureVerified: Boolean(params.signatureVerified),
          couponCode: order.couponCode || null,
        },
        at: nowIso,
      });
    }

    if (params.additionalWebhookEventId) {
      recordProcessedWebhookEvent(db, params.additionalWebhookEventId);
    }

    const saved = await store.saveNow();
    if (!saved.ok) {
      throw new Error(saved.error || 'Failed to persist verified payment and enrollment.');
    }

    logPaymentSecurityEvent('payment_verified_and_activated', {
      orderId: order.id,
      orderCode: order.orderCode,
      razorpayOrderId: cleanOrderId,
      razorpayPaymentId: cleanPaymentId,
      matchMethod: params.matchMethod,
      signatureVerified: Boolean(params.signatureVerified),
      alreadyVerified: res.alreadyVerified,
    });

    const course = db.courses.find((c) => c.id === order.courseId);
    if (!res.alreadyVerified && course && student) {
      await dispatchVerifiedPaymentSideEffects({
        order,
        course,
        student,
        nowIso,
        expiresAt,
        actorName: params.actorName,
        matchMethod: params.matchMethod,
        broadcast: params.broadcast,
      });
    } else if (!res.alreadyVerified) {
      params.broadcast('payment:updated', { orderId: order.id, status: order.status });
      params.broadcast('enrollment:granted', {
        studentId: order.studentId,
        courseId: order.courseId,
        orderId: order.id,
      });
      params.broadcast('course:updated', { courseId: order.courseId });
      params.broadcast('student:updated', { studentId: order.studentId });
    }

    return {
      activated: !res.alreadyVerified,
      alreadyVerified: res.alreadyVerified,
      enrollmentId: createdEnrollmentId,
    };
  } catch (err) {
    // Roll back in-memory mutations so failed DB persistence never leaves ghost enrollments or verified orders
    Object.assign(order, orderSnapshot);
    if (coupon && prevCouponUsed !== undefined) {
      coupon.usedCount = prevCouponUsed;
      coupon.updatedAt = prevCouponUpdatedAt || nowIso;
    }
    if (student) {
      student.email = prevStudentEmail;
      if (prevStudentMobile !== undefined) {
        student.mobile = prevStudentMobile;
      }
    }
    if (enrollmentBackup && prevEnrollmentSnapshot) {
      Object.assign(prevEnrollmentSnapshot, enrollmentBackup);
    } else if (createdEnrollmentId) {
      db.enrollments = db.enrollments.filter((e) => e.id !== createdEnrollmentId);
    }
    if (db.processedWebhookEvents.length > prevWebhookCount) {
      db.processedWebhookEvents.length = prevWebhookCount;
    }
    if (db.auditLogs.length > prevAuditCount) {
      db.auditLogs.splice(0, db.auditLogs.length - prevAuditCount);
    }
    logPaymentSecurityEvent('activation_rolled_back', {
      orderId: order.id,
      orderCode: order.orderCode,
      reason: err instanceof Error ? err.message : 'unknown_error',
    });
    throw err;
  }
}
