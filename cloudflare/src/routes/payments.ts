import { z } from 'zod';
import type { JsonApiContext } from '../types.ts';
import { verifyActiveSession, writeAuditLog } from '../lib/auth.ts';
import { generateId, sha256Hex, verifyHmacSha256Hex } from '../lib/crypto.ts';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.ts';
import { broadcastToHub } from '../durable/ClassroomHub.ts';

function computeDiscountPaise(
  originalPaise: number,
  coupon: { discount_type: string; discount_value: number; max_discount_inr: number | null },
): number {
  if (coupon.discount_type === 'percentage') {
    const raw = Math.round((originalPaise * coupon.discount_value) / 100);
    const cap = coupon.max_discount_inr ? Math.round(coupon.max_discount_inr * 100) : raw;
    return Math.min(originalPaise, Math.max(0, Math.min(raw, cap)));
  }
  return Math.min(originalPaise, Math.max(0, Math.round(coupon.discount_value * 100)));
}

export async function handlePaymentRoutes(c: JsonApiContext): Promise<Response | null> {
  const { request, env, url, requestId } = c;
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // ---- Razorpay Server-Verified Webhook (idempotent via payment_webhook_events) ----
  if (method === 'POST' && path === '/api/webhooks/razorpay') {
    const secret = env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!secret) return errorResponse('Razorpay webhook secret is not configured.', 503, requestId);
    const rawBody = await request.text();
    const signature = request.headers.get('X-Razorpay-Signature') || '';
    if (!(await verifyHmacSha256Hex(rawBody, signature, secret))) {
      return errorResponse('Invalid webhook signature.', 401, requestId);
    }

    let event: {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; status?: string; amount?: number } } };
    } = {};
    try {
      event = JSON.parse(rawBody);
    } catch {
      return errorResponse('Malformed webhook JSON.', 400, requestId);
    }
    const eventId = request.headers.get('X-Razorpay-Event-Id') || (await sha256Hex(rawBody));
    const already = await env.DB.prepare(`SELECT 1 FROM payment_webhook_events WHERE event_id = ? LIMIT 1`).bind(eventId).first();
    if (already) return jsonResponse({ ok: true, duplicate: true });

    const paymentEntity = event.payload?.payment?.entity;
    const nowIso = new Date().toISOString();
    const payloadHash = await sha256Hex(rawBody);

    if (event.event === 'payment.captured' && paymentEntity?.order_id && paymentEntity?.id) {
      const order = await env.DB.prepare(
        `SELECT p.id, p.student_id, p.course_id, p.final_amount_paise, p.status, c.validity_days
         FROM payments p JOIN courses c ON c.id = p.course_id
         WHERE p.gateway_order_id = ? LIMIT 1`,
      )
        .bind(paymentEntity.order_id)
        .first<{ id: string; student_id: string; course_id: string; final_amount_paise: number; status: string; validity_days: number }>();

      if (order && order.status !== 'VERIFIED' && paymentEntity.amount === order.final_amount_paise) {
        const expiresAt = new Date(Date.now() + Math.max(1, order.validity_days) * 86_400_000).toISOString();
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO payment_webhook_events (event_id, gateway, event_type, payload_hash) VALUES (?, 'razorpay', ?, ?)`,
          ).bind(eventId, event.event, payloadHash),
          env.DB.prepare(
            `UPDATE payments SET status = 'VERIFIED', gateway_payment_id = ?, signature_verified = 1, verified_at = ?, updated_at = ? WHERE id = ?`,
          ).bind(paymentEntity.id, nowIso, nowIso, order.id),
          env.DB.prepare(
            `INSERT INTO enrollments (id, student_id, course_id, source, payment_id, granted_at, expires_at, status)
             VALUES (?, ?, ?, 'payment', ?, ?, ?, 'active')
             ON CONFLICT(student_id, course_id) DO UPDATE SET
               source = 'payment', payment_id = excluded.payment_id, granted_at = excluded.granted_at,
               expires_at = excluded.expires_at, status = 'active'`,
          ).bind(generateId('enr'), order.student_id, order.course_id, order.id, nowIso, expiresAt),
        ]);
        c.ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, 'global', 'payment:verified', { orderId: order.id }));
        return jsonResponse({ ok: true, activated: true });
      }
    }

    await env.DB.prepare(
      `INSERT OR IGNORE INTO payment_webhook_events (event_id, gateway, event_type, payload_hash) VALUES (?, 'razorpay', ?, ?)`,
    )
      .bind(eventId, String(event.event || 'unknown'), payloadHash)
      .run();
    return jsonResponse({ ok: true });
  }

  // ---- Student: Create Order (with server-side coupon validation) ----
  const createMatch = path.match(/^\/api\/student\/checkout\/([^/]+)\/create-order$/);
  if (method === 'POST' && createMatch) {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const courseId = decodeURIComponent(createMatch[1]);
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ couponCode: z.string().trim().max(40).optional() }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Invalid checkout payload.', 400, requestId);

    const course = await env.DB.prepare(
      `SELECT id, name, is_free, price_inr, validity_days FROM courses WHERE id = ? AND status = 'published' LIMIT 1`,
    )
      .bind(courseId)
      .first<{ id: string; name: string; is_free: number; price_inr: number; validity_days: number }>();
    if (!course) return errorResponse('Course not found.', 404, requestId);

    const originalPaise = course.is_free ? 0 : Math.round(course.price_inr * 100);
    let discountPaise = 0;
    let couponId: string | null = null;
    let appliedCode: string | null = null;

    if (parsed.data.couponCode && originalPaise > 0) {
      const coupon = await env.DB.prepare(
        `SELECT id, code, discount_type, discount_value, max_discount_inr, min_order_amount_inr,
                usage_limit_total, used_count, expires_at, is_active
         FROM coupons WHERE code = ? LIMIT 1`,
      )
        .bind(parsed.data.couponCode.toUpperCase())
        .first<{
          id: string;
          code: string;
          discount_type: string;
          discount_value: number;
          max_discount_inr: number | null;
          min_order_amount_inr: number;
          usage_limit_total: number;
          used_count: number;
          expires_at: string | null;
          is_active: number;
        }>();
      if (!coupon || !coupon.is_active) return errorResponse('Coupon is invalid or inactive.', 400, requestId);
      if (coupon.expires_at && new Date(coupon.expires_at).getTime() <= Date.now()) return errorResponse('Coupon has expired.', 400, requestId);
      if (coupon.usage_limit_total > 0 && coupon.used_count >= coupon.usage_limit_total) {
        return errorResponse('Coupon usage limit reached.', 400, requestId);
      }
      if (originalPaise < Math.round(coupon.min_order_amount_inr * 100)) {
        return errorResponse('Order does not meet minimum amount for this coupon.', 400, requestId);
      }
      discountPaise = computeDiscountPaise(originalPaise, coupon);
      couponId = coupon.id;
      appliedCode = coupon.code;
    }

    const finalPaise = Math.max(0, originalPaise - discountPaise);
    const paymentId = generateId('pay');
    const orderCode = `ORD-${Date.now().toString(36).toUpperCase()}`;
    const nowIso = new Date().toISOString();

    // Free or 100% coupon course activates atomically without hitting Razorpay
    if (finalPaise === 0) {
      const expiresAt = new Date(Date.now() + Math.max(1, course.validity_days) * 86_400_000).toISOString();
      const stmts = [
        env.DB.prepare(
          `INSERT INTO payments (id, order_code, student_id, course_id, gateway, coupon_id, coupon_code,
             original_amount_paise, discount_amount_paise, final_amount_paise, status, verified_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'VERIFIED', ?)`,
        ).bind(paymentId, orderCode, auth.session.studentId, course.id, course.is_free ? 'free' : 'coupon_100', couponId, appliedCode, originalPaise, discountPaise, nowIso),
        env.DB.prepare(
          `INSERT INTO enrollments (id, student_id, course_id, source, payment_id, granted_at, expires_at, status)
           VALUES (?, ?, ?, 'free', ?, ?, ?, 'active')
           ON CONFLICT(student_id, course_id) DO UPDATE SET status = 'active', expires_at = excluded.expires_at, payment_id = excluded.payment_id`,
        ).bind(generateId('enr'), auth.session.studentId, course.id, paymentId, nowIso, expiresAt),
      ];
      if (couponId) {
        stmts.push(env.DB.prepare(`UPDATE coupons SET used_count = used_count + 1 WHERE id = ?`).bind(couponId));
      }
      await env.DB.batch(stmts);
      return jsonResponse({ orderId: paymentId, orderCode, activated: true, finalAmountPaise: 0 });
    }

    if (!env.RAZORPAY_KEY_ID?.trim() || !env.RAZORPAY_KEY_SECRET?.trim()) {
      return errorResponse('Razorpay credentials are not configured on the server.', 503, requestId);
    }

    const rzpAuth = btoa(`${env.RAZORPAY_KEY_ID.trim()}:${env.RAZORPAY_KEY_SECRET.trim()}`);
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${rzpAuth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: finalPaise, currency: 'INR', receipt: orderCode }),
    });
    if (!rzpRes.ok) return errorResponse('Unable to create Razorpay order.', 502, requestId);
    const rzpOrder = (await rzpRes.json()) as { id: string };

    await env.DB.prepare(
      `INSERT INTO payments (id, order_code, student_id, course_id, gateway, gateway_order_id, coupon_id, coupon_code,
         original_amount_paise, discount_amount_paise, final_amount_paise, status)
       VALUES (?, ?, ?, ?, 'razorpay', ?, ?, ?, ?, ?, ?, 'WAITING_FOR_PAYMENT')`,
    )
      .bind(paymentId, orderCode, auth.session.studentId, course.id, rzpOrder.id, couponId, appliedCode, originalPaise, discountPaise, finalPaise)
      .run();

    return jsonResponse({
      orderId: paymentId,
      orderCode,
      razorpayOrderId: rzpOrder.id,
      razorpayKeyId: env.RAZORPAY_KEY_ID.trim(),
      amountPaise: finalPaise,
      currency: 'INR',
    });
  }

  // ---- Student: Verify Razorpay Checkout Signature (NEVER activates on frontend success alone) ----
  if (method === 'POST' && path === '/api/student/payments/verify') {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const secret = env.RAZORPAY_KEY_SECRET?.trim();
    if (!secret) return errorResponse('Razorpay is not configured.', 503, requestId);

    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        razorpayOrderId: z.string().min(6),
        razorpayPaymentId: z.string().min(6),
        razorpaySignature: z.string().min(16),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse('Invalid payment verification payload.', 400, requestId);

    const ok = await verifyHmacSha256Hex(
      `${parsed.data.razorpayOrderId}|${parsed.data.razorpayPaymentId}`,
      parsed.data.razorpaySignature,
      secret,
    );
    if (!ok) return errorResponse('Payment signature verification failed.', 400, requestId);

    const order = await env.DB.prepare(
      `SELECT p.id, p.student_id, p.course_id, p.coupon_id, p.status, c.validity_days
       FROM payments p JOIN courses c ON c.id = p.course_id
       WHERE p.gateway_order_id = ? AND p.student_id = ? LIMIT 1`,
    )
      .bind(parsed.data.razorpayOrderId, auth.session.studentId)
      .first<{ id: string; student_id: string; course_id: string; coupon_id: string | null; status: string; validity_days: number }>();
    if (!order) return errorResponse('Payment order not found.', 404, requestId);
    if (order.status === 'VERIFIED') return jsonResponse({ ok: true, alreadyVerified: true, orderId: order.id });

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + Math.max(1, order.validity_days) * 86_400_000).toISOString();
    const stmts = [
      env.DB.prepare(
        `UPDATE payments SET status = 'VERIFIED', gateway_payment_id = ?, signature_verified = 1, verified_at = ?, updated_at = ? WHERE id = ?`,
      ).bind(parsed.data.razorpayPaymentId, nowIso, nowIso, order.id),
      env.DB.prepare(
        `INSERT INTO enrollments (id, student_id, course_id, source, payment_id, granted_at, expires_at, status)
         VALUES (?, ?, ?, 'payment', ?, ?, ?, 'active')
         ON CONFLICT(student_id, course_id) DO UPDATE SET status = 'active', expires_at = excluded.expires_at, payment_id = excluded.payment_id`,
      ).bind(generateId('enr'), order.student_id, order.course_id, order.id, nowIso, expiresAt),
    ];
    if (order.coupon_id) {
      stmts.push(env.DB.prepare(`UPDATE coupons SET used_count = used_count + 1 WHERE id = ?`).bind(order.coupon_id));
      stmts.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO coupon_redemptions (id, coupon_id, student_id, payment_id) VALUES (?, ?, ?, ?)`,
        ).bind(generateId('cred'), order.coupon_id, order.student_id, order.id),
      );
    }
    await env.DB.batch(stmts);
    await writeAuditLog(env, {
      actorUserId: auth.session.sub,
      actorName: auth.session.name,
      actorRole: 'student',
      action: 'Payment Verified',
      entityType: 'payment',
      entityId: order.id,
    });
    return jsonResponse({ ok: true, activated: true, orderId: order.id });
  }

  return null;
}
