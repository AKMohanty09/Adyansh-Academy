import { z } from 'zod';
import type { JsonApiContext } from '../types.ts';
import {
  clearLoginFailures,
  checkLoginLockout,
  createPersistedSession,
  hasInitialAdmin,
  recordLoginFailure,
  revokeAllUserSessions,
  revokeSessionByJti,
  ROLE_COOKIE_NAMES,
  verifyActiveSession,
  writeAuditLog,
} from '../lib/auth.ts';
import {
  constantTimeEqualStrings,
  generateId,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
  verifyTurnstileToken,
} from '../lib/crypto.ts';
import { buildPasswordResetEmailHtml, buildVerificationEmailHtml } from '../lib/email.ts';
import {
  buildSessionCookie,
  checkKvRateLimit,
  errorResponse,
  getClientIp,
  jsonResponse,
  parseJsonBody,
  verifyCookieMutationOrigin,
} from '../lib/http.ts';

const emailSchema = z.string().trim().email().max(180).transform((s) => s.toLowerCase());
const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128)
  .refine((v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v), {
    message: 'Password must include uppercase, lowercase, and at least one number.',
  });

export async function handleAuthRoutes(c: JsonApiContext): Promise<Response | null> {
  const { request, env, url, requestId } = c;
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const ip = getClientIp(request);
  const turnstileOn = env.TURNSTILE_ENABLED?.toLowerCase() === 'true';

  if (method === 'POST' && path.startsWith('/api/auth/')) {
    const rl = await checkKvRateLimit(env.CACHE_KV, `auth:${ip}`, 30, 900);
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Too many authentication requests. Please try again later.' },
        429,
        { 'Retry-After': String(rl.retryAfterSeconds) },
      );
    }
  }

  // ---- Student Registration (blocked until the first Admin account is created) ----
  if (method === 'POST' && path === '/api/auth/student/register') {
    const adminReady = await hasInitialAdmin(env);
    if (!adminReady) {
      return errorResponse(
        'Initial administrator setup must be completed before student accounts can be created.',
        403,
        requestId,
      );
    }
    const body = await parseJsonBody(request, 16_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120),
        email: emailSchema,
        mobile: z.string().trim().max(24).optional().default(''),
        password: strongPasswordSchema,
        turnstileToken: z.string().optional(),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid registration data.', 400, requestId);

    const botCheck = await verifyTurnstileToken(parsed.data.turnstileToken, env.TURNSTILE_SECRET_KEY, turnstileOn, ip);
    if (!botCheck.ok) return errorResponse(botCheck.error || 'Bot check failed.', 403, requestId);

    const exists = await env.DB.prepare(`SELECT id FROM users WHERE email = ? LIMIT 1`).bind(parsed.data.email).first();
    if (exists) return errorResponse('An account with this email already exists.', 409, requestId);

    const userId = generateId('usr');
    const studentId = generateId('stu');
    const verifyToken = generateOpaqueToken(24);
    const verifyHash = await sha256Hex(verifyToken);
    const pwHash = await hashPassword(parsed.data.password);
    const expiresIso = new Date(Date.now() + 24 * 60 * 60_000).toISOString();

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (id, email, password_hash, role, full_name, mobile)
         VALUES (?, ?, ?, 'student', ?, ?)`,
      ).bind(userId, parsed.data.email, pwHash, parsed.data.fullName, parsed.data.mobile),
      env.DB.prepare(`INSERT INTO students (id, user_id, status) VALUES (?, ?, 'active')`).bind(studentId, userId),
      env.DB.prepare(
        `INSERT INTO verification_tokens (id, user_id, token_hash, purpose, expires_at)
         VALUES (?, ?, ?, 'email_verify', ?)`,
      ).bind(generateId('vtok'), userId, verifyHash, expiresIso),
    ]);

    const verifyUrl = `${url.origin}/miniapp/verify-email?token=${encodeURIComponent(verifyToken)}`;
    c.ctx.waitUntil(
      env.JOBS_QUEUE.send({
        jobId: generateId('job'),
        type: 'send_email',
        to: parsed.data.email,
        subject: `Verify your ${env.APP_NAME || 'Adyansh Academy'} email`,
        html: buildVerificationEmailHtml(parsed.data.fullName, verifyUrl, env.APP_NAME || 'Adyansh Academy'),
      }).catch(() => {}),
    );

    const created = await createPersistedSession(
      env,
      { id: userId, role: 'student', name: parsed.data.fullName, email: parsed.data.email, studentId },
      request,
      7 * 24 * 60,
    );
    return jsonResponse(
      {
        token: created.token,
        student: { id: studentId, userId, fullName: parsed.data.fullName, email: parsed.data.email, emailVerified: false },
        verificationEmailQueued: true,
      },
      201,
      { 'Set-Cookie': created.cookie },
    );
  }

  // ---- Student Verify Email ----
  if (method === 'POST' && path === '/api/auth/student/verify-email') {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ token: z.string().min(16).max(200) }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Verification token is required.', 400, requestId);

    const tokenHash = await sha256Hex(parsed.data.token);
    const row = await env.DB.prepare(
      `SELECT id, user_id, expires_at, consumed_at FROM verification_tokens
       WHERE token_hash = ? AND purpose = 'email_verify' LIMIT 1`,
    )
      .bind(tokenHash)
      .first<{ id: string; user_id: string; expires_at: string; consumed_at: string | null }>();
    if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return errorResponse('Verification link is invalid or expired.', 400, requestId);
    }
    const nowIso = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(`UPDATE verification_tokens SET consumed_at = ? WHERE id = ?`).bind(nowIso, row.id),
      env.DB.prepare(`UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?`).bind(nowIso, nowIso, row.user_id),
    ]);
    return jsonResponse({ ok: true, verified: true });
  }

  // ---- Student Login ----
  if (method === 'POST' && path === '/api/auth/student/login') {
    const body = await parseJsonBody(request, 16_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        email: emailSchema,
        password: z.string().min(1).max(128),
        turnstileToken: z.string().optional(),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse('Valid email and password are required.', 400, requestId);

    const lockKeys = [`student:email:${parsed.data.email}`, `student:ip:${ip}`];
    const lock = await checkLoginLockout(env, lockKeys);
    if (lock.locked) {
      return jsonResponse({ error: 'Account temporarily locked. Try again later.' }, 429, {
        'Retry-After': String(lock.retryAfterSeconds),
      });
    }
    const botCheck = await verifyTurnstileToken(parsed.data.turnstileToken, env.TURNSTILE_SECRET_KEY, turnstileOn, ip);
    if (!botCheck.ok) return errorResponse(botCheck.error || 'Bot check failed.', 403, requestId);

    const row = await env.DB.prepare(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.is_active, u.email_verified_at,
              s.id AS student_id, s.status AS student_status
       FROM users u JOIN students s ON s.user_id = u.id
       WHERE u.email = ? AND u.role = 'student' LIMIT 1`,
    )
      .bind(parsed.data.email)
      .first<{
        id: string;
        email: string;
        password_hash: string;
        full_name: string;
        is_active: number;
        email_verified_at: string | null;
        student_id: string;
        student_status: string;
      }>();

    if (!row || !(await verifyPassword(parsed.data.password, row.password_hash))) {
      await recordLoginFailure(env, lockKeys);
      return errorResponse('Invalid email or password.', 401, requestId);
    }
    if (!row.is_active || row.student_status === 'blocked') {
      return errorResponse('Your student account has been suspended. Contact support.', 403, requestId);
    }
    await clearLoginFailures(env, lockKeys);
    const nowIso = new Date().toISOString();
    await env.DB.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).bind(nowIso, nowIso, row.id).run();

    const created = await createPersistedSession(
      env,
      { id: row.id, role: 'student', name: row.full_name, email: row.email, studentId: row.student_id },
      request,
      7 * 24 * 60,
    );
    return jsonResponse(
      {
        token: created.token,
        student: {
          id: row.student_id,
          userId: row.id,
          fullName: row.full_name,
          email: row.email,
          emailVerified: Boolean(row.email_verified_at),
        },
      },
      200,
      { 'Set-Cookie': created.cookie },
    );
  }

  // ---- Forgot & Reset Password (uniform response prevents account enumeration) ----
  if (method === 'POST' && (path === '/api/auth/student/forgot-password' || path === '/api/auth/forgot-password')) {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ email: emailSchema }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Enter a valid email address.', 400, requestId);

    const user = await env.DB.prepare(`SELECT id, full_name, email FROM users WHERE email = ? AND is_active = 1 LIMIT 1`)
      .bind(parsed.data.email)
      .first<{ id: string; full_name: string; email: string }>();
    if (user) {
      const resetToken = generateOpaqueToken(24);
      const tokenHash = await sha256Hex(resetToken);
      const expiresIso = new Date(Date.now() + 60 * 60_000).toISOString();
      await env.DB.prepare(
        `INSERT INTO verification_tokens (id, user_id, token_hash, purpose, expires_at)
         VALUES (?, ?, ?, 'password_reset', ?)`,
      )
        .bind(generateId('vtok'), user.id, tokenHash, expiresIso)
        .run();
      const resetUrl = `${url.origin}/reset-password?token=${encodeURIComponent(resetToken)}`;
      c.ctx.waitUntil(
        env.JOBS_QUEUE.send({
          jobId: generateId('job'),
          type: 'send_email',
          to: user.email,
          subject: `Reset your ${env.APP_NAME || 'Adyansh Academy'} password`,
          html: buildPasswordResetEmailHtml(user.full_name, resetUrl, env.APP_NAME || 'Adyansh Academy'),
        }).catch(() => {}),
      );
    }
    return jsonResponse({ ok: true, message: 'If an account matches that email, a password reset link has been sent.' });
  }

  if (method === 'POST' && (path === '/api/auth/student/reset-password' || path === '/api/auth/reset-password')) {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        token: z.string().min(16).max(200),
        newPassword: strongPasswordSchema,
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid reset request.', 400, requestId);

    const tokenHash = await sha256Hex(parsed.data.token);
    const row = await env.DB.prepare(
      `SELECT id, user_id, expires_at, consumed_at FROM verification_tokens
       WHERE token_hash = ? AND purpose = 'password_reset' LIMIT 1`,
    )
      .bind(tokenHash)
      .first<{ id: string; user_id: string; expires_at: string; consumed_at: string | null }>();
    if (!row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return errorResponse('Password reset link is invalid or expired.', 400, requestId);
    }
    const nowIso = new Date().toISOString();
    const newHash = await hashPassword(parsed.data.newPassword);
    await env.DB.batch([
      env.DB.prepare(`UPDATE verification_tokens SET consumed_at = ? WHERE id = ?`).bind(nowIso, row.id),
      env.DB.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`).bind(
        newHash,
        nowIso,
        row.user_id,
      ),
    ]);
    await revokeAllUserSessions(env, row.user_id);
    return jsonResponse({ ok: true, message: 'Password updated. Please sign in again.' });
  }

  // ---- Admin Auth (First-run atomic claim + env override) ----
  if (method === 'GET' && path === '/api/auth/admin/status') {
    const adminRow = await env.DB.prepare(`SELECT u.id, u.full_name, u.email, a.admin_role FROM users u JOIN administrators a ON a.user_id = u.id LIMIT 1`).first<{
      id: string;
      full_name: string;
      email: string;
      admin_role: string;
    }>();
    const envPassSet = Boolean(env.ADMIN_PASSCODE?.trim());
    const { session } = await verifyActiveSession(request, env, 'admin');
    return jsonResponse({
      setupRequired: !envPassSet && !adminRow,
      envConfigured: envPassSet,
      authenticated: Boolean(session),
      admin: session ? { name: session.name, email: session.email, role: 'Super Admin' } : null,
    });
  }

  if (method === 'POST' && path === '/api/auth/admin/setup') {
    const existing = await env.DB.prepare(`SELECT id FROM administrators LIMIT 1`).first();
    if (existing || env.ADMIN_PASSCODE?.trim()) {
      return errorResponse('Admin account is already configured.', 409, requestId);
    }
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        email: emailSchema,
        password: strongPasswordSchema,
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid setup data.', 400, requestId);

    const userId = generateId('usr');
    const adminId = generateId('adm');
    const pwHash = await hashPassword(parsed.data.password);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (id, email, password_hash, role, full_name, email_verified_at)
         VALUES (?, ?, ?, 'admin', ?, ?)`,
      ).bind(userId, parsed.data.email, pwHash, parsed.data.name, new Date().toISOString()),
      env.DB.prepare(`INSERT INTO administrators (id, user_id, admin_role) VALUES (?, ?, 'Super Admin')`).bind(adminId, userId),
    ]);
    await writeAuditLog(env, {
      actorUserId: userId,
      actorName: parsed.data.name,
      actorRole: 'admin',
      action: 'Admin Account Claimed',
      entityType: 'admin',
      entityId: adminId,
      ipAddress: ip,
    });
    const created = await createPersistedSession(
      env,
      { id: userId, role: 'admin', name: parsed.data.name, email: parsed.data.email, adminId },
      request,
      480,
    );
    return jsonResponse(
      { token: created.token, admin: { name: parsed.data.name, email: parsed.data.email, role: 'Super Admin' } },
      201,
      { 'Set-Cookie': created.cookie },
    );
  }

  if (method === 'POST' && path === '/api/auth/admin/login') {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        email: emailSchema,
        password: z.string().min(1).max(128),
        rememberMe: z.boolean().optional().default(false),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse('Valid email and password are required.', 400, requestId);

    const lockKeys = [`admin:email:${parsed.data.email}`, `admin:ip:${ip}`];
    const lock = await checkLoginLockout(env, lockKeys);
    if (lock.locked) {
      return jsonResponse({ error: 'Too many failed attempts. Try again later.' }, 429, {
        'Retry-After': String(lock.retryAfterSeconds),
      });
    }

    // Env override check (constant-time)
    const envPass = env.ADMIN_PASSCODE?.trim();
    const envEmail = (env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
    if (envPass && (!envEmail || envEmail === parsed.data.email) && constantTimeEqualStrings(parsed.data.password, envPass)) {
      await clearLoginFailures(env, lockKeys);
      let row = await env.DB.prepare(
        `SELECT u.id, u.full_name, u.email, a.id AS admin_id FROM users u JOIN administrators a ON a.user_id = u.id WHERE u.role = 'admin' LIMIT 1`,
      ).first<{ id: string; full_name: string; email: string; admin_id: string }>();
      if (!row) {
        const uid = generateId('usr');
        const aid = generateId('adm');
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO users (id, email, password_hash, role, full_name, email_verified_at)
             VALUES (?, ?, ?, 'admin', 'Administrator', ?)`,
          ).bind(uid, parsed.data.email, await hashPassword(envPass), new Date().toISOString()),
          env.DB.prepare(`INSERT INTO administrators (id, user_id, admin_role) VALUES (?, ?, 'Super Admin')`).bind(aid, uid),
        ]);
        row = { id: uid, full_name: 'Administrator', email: parsed.data.email, admin_id: aid };
      }
      const created = await createPersistedSession(
        env,
        { id: row.id, role: 'admin', name: row.full_name, email: row.email, adminId: row.admin_id },
        request,
        parsed.data.rememberMe ? 30 * 24 * 60 : 480,
      );
      return jsonResponse(
        { token: created.token, admin: { name: row.full_name, email: row.email, role: 'Super Admin' } },
        200,
        { 'Set-Cookie': created.cookie },
      );
    }

    const row = await env.DB.prepare(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.is_active, a.id AS admin_id, a.admin_role
       FROM users u JOIN administrators a ON a.user_id = u.id
       WHERE u.email = ? AND u.role = 'admin' LIMIT 1`,
    )
      .bind(parsed.data.email)
      .first<{
        id: string;
        email: string;
        password_hash: string;
        full_name: string;
        is_active: number;
        admin_id: string;
        admin_role: string;
      }>();
    if (!row || !row.is_active || !(await verifyPassword(parsed.data.password, row.password_hash))) {
      await recordLoginFailure(env, lockKeys);
      return errorResponse('Invalid email or password.', 401, requestId);
    }
    await clearLoginFailures(env, lockKeys);
    const created = await createPersistedSession(
      env,
      { id: row.id, role: 'admin', name: row.full_name, email: row.email, adminId: row.admin_id },
      request,
      parsed.data.rememberMe ? 30 * 24 * 60 : 480,
    );
    return jsonResponse(
      { token: created.token, admin: { name: row.full_name, email: row.email, role: row.admin_role } },
      200,
      { 'Set-Cookie': created.cookie },
    );
  }

  // ---- Teacher Login & Password Change ----
  if (method === 'POST' && path === '/api/auth/teacher/login') {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Valid email and password are required.', 400, requestId);

    const lockKeys = [`teacher:email:${parsed.data.email}`, `teacher:ip:${ip}`];
    const lock = await checkLoginLockout(env, lockKeys);
    if (lock.locked) {
      return jsonResponse({ error: 'Too many failed attempts. Try again later.' }, 429, {
        'Retry-After': String(lock.retryAfterSeconds),
      });
    }
    const row = await env.DB.prepare(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.is_active, u.must_change_password, t.id AS teacher_id
       FROM users u JOIN teachers t ON t.user_id = u.id
       WHERE u.email = ? AND u.role = 'teacher' LIMIT 1`,
    )
      .bind(parsed.data.email)
      .first<{
        id: string;
        email: string;
        password_hash: string;
        full_name: string;
        is_active: number;
        must_change_password: number;
        teacher_id: string;
      }>();
    if (!row || !(await verifyPassword(parsed.data.password, row.password_hash))) {
      await recordLoginFailure(env, lockKeys);
      return errorResponse('Invalid email or password.', 401, requestId);
    }
    if (!row.is_active) return errorResponse('Your teacher account has been deactivated.', 403, requestId);
    await clearLoginFailures(env, lockKeys);

    const mustChange = Boolean(row.must_change_password);
    const created = await createPersistedSession(
      env,
      {
        id: row.id,
        role: 'teacher',
        name: row.full_name,
        email: row.email,
        teacherId: row.teacher_id,
        mustChangePassword: mustChange,
      },
      request,
      mustChange ? 60 : 480,
    );
    return jsonResponse(
      {
        token: created.token,
        mustChangePassword: mustChange,
        teacher: { id: row.teacher_id, fullName: row.full_name, email: row.email, mustChangePassword: mustChange },
      },
      200,
      { 'Set-Cookie': created.cookie },
    );
  }

  if (method === 'POST' && path === '/api/auth/teacher/change-password') {
    const auth = await verifyActiveSession(request, env, 'teacher');
    if (!auth.session) return errorResponse('Teacher authentication required.', 401, requestId);
    if (auth.viaCookie && !verifyCookieMutationOrigin(request, env)) {
      return errorResponse('Cross-origin request blocked.', 403, requestId);
    }
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({ currentPassword: z.string().min(1), newPassword: strongPasswordSchema })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid password.', 400, requestId);

    const user = await env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
      .bind(auth.session.sub)
      .first<{ password_hash: string }>();
    if (!user || !(await verifyPassword(parsed.data.currentPassword, user.password_hash))) {
      return errorResponse('Current password is incorrect.', 400, requestId);
    }
    const nowIso = new Date().toISOString();
    await env.DB.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?`)
      .bind(await hashPassword(parsed.data.newPassword), nowIso, auth.session.sub)
      .run();
    await revokeAllUserSessions(env, auth.session.sub);

    const created = await createPersistedSession(
      env,
      {
        id: auth.session.sub,
        role: 'teacher',
        name: auth.session.name,
        email: auth.session.email,
        teacherId: auth.session.teacherId,
        mustChangePassword: false,
      },
      request,
      480,
    );
    return jsonResponse({ ok: true, token: created.token, mustChangePassword: false }, 200, {
      'Set-Cookie': created.cookie,
    });
  }

  // ---- Shared Status / Logout Endpoints ----
  for (const role of ['admin', 'teacher', 'student'] as const) {
    if (method === 'GET' && path === `/api/auth/${role}/status`) {
      const { session } = await verifyActiveSession(request, env, role);
      const setupRequired = !(await hasInitialAdmin(env));
      return jsonResponse({
        setupRequired,
        authenticated: Boolean(session),
        user: session ? { id: session.sub, name: session.name, email: session.email, role: session.role } : null,
      });
    }
    if (method === 'POST' && path === `/api/auth/${role}/logout`) {
      const { session, viaCookie } = await verifyActiveSession(request, env, role);
      if (viaCookie && !verifyCookieMutationOrigin(request, env)) {
        return errorResponse('Cross-origin request blocked.', 403, requestId);
      }
      if (session) await revokeSessionByJti(env, session.jti, session.exp);
      const isHttps = url.protocol === 'https:';
      return jsonResponse({ ok: true }, 200, {
        'Set-Cookie': buildSessionCookie(ROLE_COOKIE_NAMES[role], '', 0, isHttps),
      });
    }
  }

  return null;
}
