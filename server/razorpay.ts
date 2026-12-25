import crypto from 'node:crypto';
import { store, uid } from './store.ts';
import { activateVerifiedPaymentOrder } from './upiPayments.ts';
import type { PaymentOrder } from '../src/shared/types.ts';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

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
  if (!secret) return false;
  if (!params.razorpayOrderId || !params.razorpayPaymentId || !params.razorpaySignature) {
    return false;
  }
  const payload = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expected = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  return timingSafeHexEquals(expected, params.razorpaySignature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  webhookSecret?: string,
): boolean {
  const secret = (webhookSecret ?? getRazorpayWebhookSecret()).trim();
  if (!secret || !rawBody || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return timingSafeHexEquals(expected, signatureHeader);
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
      throw new Error(apiMessage);
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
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
  return razorpayRequest<RazorpayOrderResponse>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: params.currency || 'INR',
      receipt: params.receipt.slice(0, 40),
      notes: params.notes || {},
    }),
  });
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentResponse> {
  if (!paymentId || !/^pay_[A-Za-z0-9]+$/.test(paymentId.trim())) {
    throw new Error('Invalid Razorpay payment ID.');
  }
  return razorpayRequest<RazorpayPaymentResponse>(`/payments/${encodeURIComponent(paymentId.trim())}`, {
    method: 'GET',
  });
}

export async function fetchRazorpayOrderPayments(
  orderId: string,
): Promise<{ items: RazorpayPaymentResponse[] }> {
  if (!orderId || !/^order_[A-Za-z0-9]+$/.test(orderId.trim())) {
    throw new Error('Invalid Razorpay order ID.');
  }
  const data = await razorpayRequest<{ items?: RazorpayPaymentResponse[] }>(
    `/orders/${encodeURIComponent(orderId.trim())}/payments`,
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
  if (order.razorpayOrderId && payment.order_id && payment.order_id !== order.razorpayOrderId) {
    return { ok: false, reason: 'Payment order ID does not match this checkout order.' };
  }
  if (Number(payment.amount) !== Number(expectedAmountPaise)) {
    return {
      ok: false,
      reason: `Payment amount mismatch (expected ₹${(expectedAmountPaise / 100).toFixed(2)}, received ₹${(Number(payment.amount || 0) / 100).toFixed(2)}).`,
    };
  }
  const currency = String(payment.currency || '').toUpperCase();
  const expectedCurrency = String(order.currency || 'INR').toUpperCase();
  if (currency !== expectedCurrency) {
    return { ok: false, reason: `Payment currency mismatch (expected ${expectedCurrency}, got ${currency}).` };
  }
  return { ok: true };
}

export async function activateRazorpayVerifiedOrder(params: {
  order: PaymentOrder;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paymentMethod?: string;
  actorName: string;
  matchMethod: 'razorpay_signature' | 'razorpay_webhook';
  note?: string;
  signatureVerified?: boolean;
  broadcast: (event: string, payload: unknown) => void;
}): Promise<{ activated: boolean; alreadyVerified: boolean; enrollmentId?: string }> {
  const { order } = params;
  const db = store.read();
  const nowIso = new Date().toISOString();

  // Strictly idempotent when already verified
  if (order.status === 'VERIFIED' && order.enrollmentStatus === 'active') {
    if (!order.razorpayPaymentId) order.razorpayPaymentId = params.razorpayPaymentId;
    if (!order.razorpayOrderId) order.razorpayOrderId = params.razorpayOrderId;
    return {
      activated: false,
      alreadyVerified: true,
      enrollmentId: db.enrollments.find(
        (e) => e.studentId === order.studentId && e.courseId === order.courseId && e.status === 'active',
      )?.id,
    };
  }

  order.paymentGateway = 'razorpay';
  order.razorpayOrderId = params.razorpayOrderId || order.razorpayOrderId;
  order.razorpayPaymentId = params.razorpayPaymentId;
  order.utrReference = params.razorpayPaymentId;
  order.paymentMethod = mapRazorpayMethod(params.paymentMethod);
  order.razorpaySignatureVerified = Boolean(params.signatureVerified ?? true);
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
  if (order.couponId && !order.couponUsageRecorded) {
    const coupon = (db.coupons || []).find((c) => c.id === order.couponId);
    if (coupon) {
      coupon.usedCount = Number(coupon.usedCount || 0) + 1;
      coupon.updatedAt = nowIso;
    }
    order.couponUsageRecorded = true;
  }

  // Persist student billing info if missing on student record
  const student = db.students.find((s) => s.id === order.studentId);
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
      `Razorpay payment ${params.razorpayPaymentId} captured and verified server-side. Course activated.`,
  });

  const wasActivated = !res.alreadyVerified;
  if (wasActivated) {
    order.logs.push({
      id: uid('plog'),
      action: 'ENROLLMENT_ACTIVATED',
      actor: params.actorName,
      note: `Course enrollment activated for order ${order.orderCode}.`,
      metadata: {
        razorpayOrderId: params.razorpayOrderId,
        razorpayPaymentId: params.razorpayPaymentId,
        couponCode: order.couponCode || null,
      },
      at: nowIso,
    });
  }

  await store.saveNow();
  params.broadcast('payment:updated', { orderId: order.id, status: order.status });
  params.broadcast('enrollment:granted', {
    studentId: order.studentId,
    courseId: order.courseId,
    orderId: order.id,
  });
  params.broadcast('course:updated', { courseId: order.courseId });
  params.broadcast('student:updated', { studentId: order.studentId });
  params.broadcast('community:updated', { courseId: order.courseId });

  return {
    activated: wasActivated,
    alreadyVerified: res.alreadyVerified,
    enrollmentId: res.enrollmentId,
  };
}
