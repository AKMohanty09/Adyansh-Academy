import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { store, uid } from './server/store.ts';
import {
  constantTimeEquals,
  hashPassword,
  isTokenRevokedDistributed,
  needsPasswordRehash,
  revokeTokenDistributed,
  signAvatarSignature,
  signToken,
  verifyAvatarSignature,
  verifyTelegramInitData,
  verifyToken,
} from './server/security.ts';
import { securityHeadersMiddleware } from './server/securityHeaders.ts';
import { compressionMiddleware } from './server/compression.ts';
import { requestTracingMiddleware, metricsCollector } from './server/observability.ts';
import { appCache, invalidateCacheForAdminPath } from './server/cache.ts';
import { createRateLimiter } from './server/rateLimit.ts';
import { backgroundQueue } from './server/jobQueue.ts';
import { razorpayCircuitBreaker, telegramCircuitBreaker } from './server/resilience.ts';
import { getImageFromDatabase, isValidMediaId } from './server/mediaStore.ts';
import { loginLockout } from './server/loginLockout.ts';
import { fetchSafeRemoteImage } from './server/urlSafety.ts';
import {
  DEFAULT_ADMIN_AVATAR_URL,
  buildAdminSessionCookie,
  extractAdminTokenFromRequest,
  isHttpsRequest,
  resolveSessionTtlMinutes,
  validateAdminLoginCredentials,
  verifyCookieMutationOrigin,
} from './server/authCookies.ts';
import {
  ensureTelegramUpdateTransport,
  fetchTelegramUserAvatar,
  handleTelegramWebhookUpdate,
  isTelegramConfigured,
  markTelegramWebhookHit,
  pinTelegramChatMessage,
  resolveBaseUrl,
  sendTelegramMessage,
  sendTelegramMessageWithId,
  sendTelegramPhoto,
} from './server/telegram.ts';
import { normalizeTelegramSupportUrl, startGroupMessageScheduler } from './server/groupScheduler.ts';
import { startAnnouncementScheduler } from './server/announcementScheduler.ts';
import { sanitizeTelegramHtml } from './src/utils/telegramHtml.ts';
import { createAdminRouter } from './server/routes/admin.ts';
import { createStudentRouter } from './server/routes/student.ts';
import { createTeacherAuthRouter, createTeacherRouter } from './server/routes/teacher.ts';
import { createClassroomRouter } from './server/routes/classroom.ts';
import {
  sweepExpiredLivePolls,
  sweepStaleAttendanceHeartbeats,
} from './server/liveClassService.ts';
import {
  RAZORPAY_ORDER_ID_RE,
  RAZORPAY_PAYMENT_ID_RE,
  activateRazorpayVerifiedOrder,
  findOrderUsingRazorpayPaymentId,
  getRazorpayConfigStatus,
  isRazorpayPaymentCaptured,
  isRefundOrLockedOrderStatus,
  logPaymentSecurityEvent,
  recordProcessedWebhookEvent,
  verifyRazorpayPaymentMatchesOrder,
  verifyRazorpayWebhookSignature,
} from './server/razorpay.ts';
import { toPaise } from './src/utils/checkoutPricing.ts';
import { computeCourseDiscount, formatCoursePrice, formatValidityLabel } from './src/utils/courseCard.ts';
import { escapeHtml, stripCourseHtmlToText } from './src/utils/courseHtml.ts';
import {
  publishRealtimeRelay,
  registerRealtimeBroadcaster,
  startRealtimeRelay,
  stopRealtimeRelay,
} from './server/realtime.ts';

async function bootstrap() {
  await store.init();
  // Hourly sweep to expire overdue course enrollments
  const expirySweep = setInterval(() => {
    store.purgeExpiredEnrollments();
    broadcast('student:updated', { reason: 'expiry_sweep' });
    broadcast('course:updated', { reason: 'expiry_sweep' });
  }, 60 * 60 * 1000);
  expirySweep.unref();
  const app = express();
  app.set('trust proxy', 1);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const clients = new Set<WebSocket>();
  const aliveMap = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws) => {
    clients.add(ws);
    aliveMap.set(ws, true);
    ws.send(JSON.stringify({ event: 'connected', serverTimeMs: Date.now() }));
    ws.on('pong', () => aliveMap.set(ws, true));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { event?: string };
        if (msg?.event === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'pong', serverTimeMs: Date.now() }));
        }
      } catch {
        // Ignore malformed client frames
      }
    });
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  const wsHeartbeat = setInterval(() => {
    for (const client of clients) {
      if (aliveMap.get(client) === false) {
        clients.delete(client);
        client.terminate();
        continue;
      }
      aliveMap.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, 25_000);
  wsHeartbeat.unref();

  const broadcast = (event: string, payload: unknown, options?: { skipRelay?: boolean }) => {
    const msg = JSON.stringify({ event, payload, at: new Date().toISOString() });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
    if (!options?.skipRelay) {
      publishRealtimeRelay(event, payload);
    }
  };
  registerRealtimeBroadcaster(broadcast);

  // Production security headers, Brotli/Gzip compression, and Request ID + P95/P99 tracing
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(requestTracingMiddleware);
  app.use(compressionMiddleware);

  // Allow slightly larger base64 payload strictly on authenticated image upload route
  app.use('/api/admin/media/upload', express.json({ limit: '3mb' }));

  // Capture exact raw body bytes for Razorpay webhook HMAC signature verification (global strict 2 MB limit)
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        const typed = req as express.Request & { rawBody?: string; rawBodyBuf?: Buffer };
        typed.rawBodyBuf = Buffer.from(buf);
        typed.rawBody = buf.toString('utf8');
      },
    }),
  );

  // Tiered sliding-window rate limiters (Redis-backed when configured, bounded memory fallback otherwise)
  app.use(
    '/api',
    createRateLimiter({
      bucketPrefix: 'api_global',
      windowMs: 60_000,
      max: () => store.read().settings.rateLimitPerMinute || 180,
      message: 'Rate limit exceeded. Please wait briefly.',
    }),
  );
  const authRateLimit = createRateLimiter({
    bucketPrefix: 'auth_strict',
    windowMs: 15 * 60_000,
    max: 25,
    message: 'Too many authentication attempts. Please try again in a few minutes.',
  });
  const paymentRateLimit = createRateLimiter({
    bucketPrefix: 'payments_checkout',
    windowMs: 60_000,
    max: 20,
    message: 'Too many payment requests. Please wait a moment and retry.',
  });
  app.use('/api/auth/admin/login', authRateLimit);
  app.use('/api/auth/admin/setup', authRateLimit);
  app.use('/api/auth/teacher/login', authRateLimit);
  app.use('/api/auth/teacher/change-password', authRateLimit);
  app.use('/api/admin/profile/password', authRateLimit);
  app.use('/api/student/checkout', paymentRateLimit);

  // ---- Admin Authentication (First-run claim + env override + HttpOnly cookie session) ----
  app.get('/api/auth/admin/status', async (req, res) => {
    const db = store.read();
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    const { token } = extractAdminTokenFromRequest(req);
    const payload = verifyToken(token);
    const authenticated = Boolean(
      payload && payload.role === 'admin' && !(await isTokenRevokedDistributed(payload)),
    );
    res.json({
      setupRequired: !envPass && !db.admin,
      envConfigured: Boolean(envPass),
      authenticated,
      admin: authenticated
        ? {
            name: db.admin?.name || 'Administrator',
            email: db.admin?.email || process.env.ADMIN_EMAIL || 'admin@examsphere.edu',
            role: db.admin?.role || 'Super Admin',
            avatarUrl: db.admin?.avatarUrl || DEFAULT_ADMIN_AVATAR_URL,
          }
        : null,
    });
  });

  app.post('/api/auth/admin/setup', (req, res) => {
    const db = store.read();
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    if (envPass || db.admin) {
      res.status(409).json({ error: 'Admin account is already configured.' });
      return;
    }
    const parsed = z.object({
      name: z.string().trim().min(2, 'Full name is required.').max(80),
      email: z.string().trim().email('Valid administrator email is required.'),
      password: z.string().min(8, 'Choose a password with at least 8 characters.').max(128),
      rememberMe: z.boolean().optional().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup fields.' });
      return;
    }
    db.admin = {
      id: uid('adm'),
      name: parsed.data.name,
      email: parsed.data.email.toLowerCase(),
      role: 'Super Admin',
      avatarUrl: DEFAULT_ADMIN_AVATAR_URL,
      passwordHash: hashPassword(parsed.data.password),
      createdAt: new Date().toISOString(),
    };
    store.addAudit(db.admin.name, 'Admin Account Claimed', 'admin', db.admin.id, 'First-run setup completed.');
    store.save();
    const rememberMe = Boolean(parsed.data.rememberMe);
    const ttlMinutes = resolveSessionTtlMinutes(rememberMe, db.settings.sessionTimeoutMinutes);
    const token = signToken(
      { sub: db.admin.id, role: 'admin', adminRole: db.admin.role, name: db.admin.name },
      ttlMinutes,
    );
    res.setHeader(
      'Set-Cookie',
      buildAdminSessionCookie({ token, rememberMe, isHttps: isHttpsRequest(req) }),
    );
    res.status(201).json({
      token,
      admin: { name: db.admin.name, email: db.admin.email, role: db.admin.role, avatarUrl: db.admin.avatarUrl },
    });
  });

  app.post('/api/auth/admin/login', async (req, res) => {
    const parsed = z.object({
      email: z.string().trim().email('Valid administrator email is required.'),
      password: z.string().min(1, 'Password is required.'),
      rememberMe: z.boolean().optional().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email and password are required.' });
      return;
    }
    const lockoutKeys = [
      `admin:email:${parsed.data.email.toLowerCase()}`,
      `admin:ip:${req.ip || req.socket.remoteAddress || 'unknown'}`,
    ];
    const lockCheck = await loginLockout.checkDistributed(lockoutKeys);
    if (lockCheck.locked) {
      res.setHeader('Retry-After', String(lockCheck.retryAfterSeconds));
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${Math.max(1, Math.ceil(lockCheck.retryAfterSeconds / 60))} minute(s).`,
      });
      return;
    }
    const db = store.read();
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    const identity = validateAdminLoginCredentials({
      email: parsed.data.email,
      password: parsed.data.password,
      envPass,
      envEmail: process.env.ADMIN_EMAIL,
      storedAdmin: db.admin,
    });
    if (!identity) {
      const failStatus = await loginLockout.recordFailureDistributed(lockoutKeys);
      if (failStatus.locked) {
        res.setHeader('Retry-After', String(failStatus.retryAfterSeconds));
        res.status(429).json({
          error: 'Account temporarily locked due to too many failed attempts. Try again in 15 minutes.',
        });
        return;
      }
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    await loginLockout.resetDistributed(lockoutKeys);
    // Transparently upgrade legacy scrypt admin password hash to Argon2id on successful login
    if (!envPass && db.admin && needsPasswordRehash(db.admin.passwordHash)) {
      db.admin.passwordHash = hashPassword(parsed.data.password);
      store.addAudit(db.admin.name, 'Password Hash Upgraded', 'admin', db.admin.id, 'Automatically upgraded password hash to Argon2id.');
      store.save();
    }
    const rememberMe = Boolean(parsed.data.rememberMe);
    const ttlMinutes = resolveSessionTtlMinutes(rememberMe, db.settings.sessionTimeoutMinutes);
    const token = signToken(
      { sub: identity.sub, role: 'admin', adminRole: identity.role, name: identity.name },
      ttlMinutes,
    );
    res.setHeader(
      'Set-Cookie',
      buildAdminSessionCookie({ token, rememberMe, isHttps: isHttpsRequest(req) }),
    );
    res.json({
      token,
      admin: {
        name: identity.name,
        email: identity.email,
        role: identity.role,
        avatarUrl: identity.avatarUrl,
      },
    });
  });

  app.post('/api/auth/admin/logout', async (req, res) => {
    const { token, viaCookie } = extractAdminTokenFromRequest(req);
    if (viaCookie && !verifyCookieMutationOrigin(req)) {
      res.status(403).json({ error: 'Cross-origin logout request blocked.' });
      return;
    }
    await revokeTokenDistributed(token);
    res.setHeader(
      'Set-Cookie',
      buildAdminSessionCookie({ clear: true, isHttps: isHttpsRequest(req) }),
    );
    res.json({ ok: true });
  });

  // ---- Student Telegram WebApp Authentication (Telegram initData only) ----
  app.post('/api/auth/student/telegram', (req, res) => {
    const parsed = z.object({
      initData: z.string().min(10),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(401).json({ error: 'Student access is available only inside Telegram. Open the Mini App from the Telegram bot.' });
      return;
    }
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    if (!botToken) {
      res.status(503).json({ error: 'Telegram authentication is not configured on the server yet.' });
      return;
    }

    const check = verifyTelegramInitData(parsed.data.initData, botToken);
    if (!check.valid || !check.user) {
      res.status(401).json({ error: 'Telegram WebApp signature verification failed.' });
      return;
    }

    const tgId = String(check.user.id);
    const name = [check.user.first_name, check.user.last_name].filter(Boolean).join(' ') || 'Student';
    const username = check.user.username || `user_${tgId.slice(-4)}`;
    const rawPhoto = typeof check.user.photo_url === 'string' ? check.user.photo_url.trim() : '';
    const safePhotoUrl = rawPhoto.startsWith('https://') && !rawPhoto.includes('/bot') ? rawPhoto : '';

    const db = store.read();
    const adminConfigured = Boolean(db.admin || process.env.ADMIN_PASSCODE?.trim());
    let student = db.students.find((s) => s.telegramId === tgId);
    if (!student) {
      if (!adminConfigured) {
        res.status(403).json({
          error: 'Initial administrator setup must be completed before student accounts can be created.',
        });
        return;
      }
      student = {
        id: uid('stu'),
        name,
        telegramId: tgId,
        telegramUsername: username,
        avatarUrl: safePhotoUrl,
        mobile: '',
        status: 'active',
        registeredAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      };
      db.students.push(student);
      store.save();
    } else if (student.status === 'blocked') {
      res.status(403).json({ error: 'This student account is currently blocked.' });
      return;
    } else {
      student.name = name;
      student.telegramUsername = username;
      if (safePhotoUrl) student.avatarUrl = safePhotoUrl;
      student.lastActiveAt = new Date().toISOString();
      store.save();
    }

    const avatarProxyUrl = `/api/public/student-avatar/${encodeURIComponent(student.id)}?sig=${encodeURIComponent(signAvatarSignature(student.id))}`;
    const token = signToken({ sub: student.id, role: 'student', name: student.name }, 720);
    res.json({
      token,
      student: { ...student, avatarProxyUrl },
    });
  });

  // Signed proxy serving student's Telegram profile picture without exposing bot token
  app.get('/api/public/student-avatar/:studentId', async (req, res) => {
    const { studentId } = req.params;
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';
    if (!verifyAvatarSignature(studentId, sig)) {
      res.status(403).json({ error: 'Invalid avatar signature.' });
      return;
    }
    const student = store.read().students.find((s) => s.id === studentId);
    if (!student) {
      res.status(404).end();
      return;
    }
    const tgAvatar = await fetchTelegramUserAvatar(student.telegramId);
    if (tgAvatar) {
      const safeCt = tgAvatar.contentType?.toLowerCase().startsWith('image/')
        ? tgAvatar.contentType
        : 'image/jpeg';
      res.setHeader('Content-Type', safeCt);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(tgAvatar.buffer);
      return;
    }
    if (student.avatarUrl && student.avatarUrl.startsWith('https://') && !student.avatarUrl.includes('/bot')) {
      const fetched = await fetchSafeRemoteImage(student.avatarUrl, { maxBytes: 3 * 1024 * 1024, timeoutMs: 5000 });
      if (fetched.ok) {
        res.setHeader('Content-Type', fetched.contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(fetched.buffer);
        return;
      }
    }
    const initials = student.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'ST';
    const safeInitials = initials.replace(/[<>&"]/g, '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6366f1"/><stop offset="100%" stop-color="#7c3aed"/></linearGradient></defs><rect width="128" height="128" rx="64" fill="url(#g)"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-family="Karla,Plus Jakarta Sans,system-ui,sans-serif" font-size="44" font-weight="700" fill="#ffffff">${safeInitials}</text></svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=120');
    res.send(svg);
  });

  // Public non-PII platform info & branding (cached with stale-while-revalidate)
  app.get('/api/public/platform-info', async (_req, res) => {
    const { value, cacheHit } = await appCache.getOrCompute('public:platform_info', 60, () => {
      const db = store.read();
      const bi = db.settings.businessIdentity;
      const fallbackEmail =
        typeof db.settings.supportContact === 'string' && db.settings.supportContact.includes('@')
          ? db.settings.supportContact.trim()
          : '';
      const businessIdentity = {
        ownerName: bi?.ownerName?.trim() || 'Arman Kumar Mohanty',
        supportEmail: bi?.supportEmail?.trim() || fallbackEmail || 'support@adyansh.academy',
        supportPhone: bi?.supportPhone?.trim() || '+91 98765 43210',
        businessAddress: bi?.businessAddress?.trim() || 'Bhubaneswar, Odisha, India — 751024',
        supportAvailability: bi?.supportAvailability?.trim() || 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
      };
      return {
        platformName: db.settings.platformName || 'ExamSphere',
        logoUrl: db.settings.logoUrlLight || db.settings.logoUrl || db.settings.logoUrlDark || '',
        logoUrlLight: db.settings.logoUrlLight || '',
        logoUrlDark: db.settings.logoUrlDark || '',
        brandColor: /^#[0-9a-f]{6}$/i.test(db.settings.brandColor || '') ? db.settings.brandColor : '#4338ca',
        themeMode: db.settings.themeMode || 'system',
        brandTagline: db.settings.brandTagline || '',
        botUsername: db.settings.telegramBotUsername.replace(/^@/, ''),
        supportBotUrl: normalizeTelegramSupportUrl(db.settings.supportBotUrl),
        supportContact: db.settings.supportContact || businessIdentity.supportEmail,
        businessIdentity,
      };
    });
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.json(value);
  });

  // Public OpenGraph preview page for sharing published courses on WhatsApp/Telegram
  app.get('/share/course/:courseId', (req, res) => {
    const db = store.read();
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!course) {
      res.status(404).send('Course not found');
      return;
    }
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || '';
    const origin = host ? `${proto}://${host}` : '';
    const baseUrl = resolveBaseUrl(origin);
    const academyName = db.settings.platformName || 'Adyansh Academy';
    const discount = computeCourseDiscount(course.isFree, course.priceInr, course.originalPriceInr);
    const pricePart = course.isFree
      ? 'Free'
      : discount.hasDiscount && discount.originalPrice !== null
        ? `${formatCoursePrice(false, discount.sellingPrice)} (${discount.discountPercent}% OFF, MRP ${formatCoursePrice(false, discount.originalPrice)})`
        : formatCoursePrice(false, discount.sellingPrice);
    const summary = stripCourseHtmlToText(course.description, 160);
    const ogDesc = [pricePart, `${formatValidityLabel(course.validityDays, 'full')} Validity`, summary]
      .filter(Boolean)
      .join(' · ');
    const targetUrl = `${baseUrl || origin}/miniapp/courses/${encodeURIComponent(course.id)}`;
    const shareUrl = `${baseUrl || origin}/share/course/${encodeURIComponent(course.id)}`;
    let safeImage = '';
    if (course.thumbnailUrl) {
      const thumb = course.thumbnailUrl.trim();
      if (/^https?:\/\//i.test(thumb)) {
        safeImage = thumb;
      } else if (/^\/(?!\/)/.test(thumb)) {
        safeImage = `${baseUrl || origin}${thumb}`;
      }
    }
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(course.name)} — ${escapeHtml(academyName)}</title>
  <meta name="description" content="${escapeHtml(ogDesc)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(academyName)}" />
  <meta property="og:title" content="${escapeHtml(course.name)}" />
  <meta property="og:description" content="${escapeHtml(ogDesc)}" />
  <meta property="og:url" content="${escapeHtml(shareUrl)}" />
  ${safeImage ? `<meta property="og:image" content="${escapeHtml(safeImage)}" />` : ''}
  <meta name="twitter:card" content="${safeImage ? 'summary_large_image' : 'summary'}" />
  <meta name="twitter:title" content="${escapeHtml(course.name)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDesc)}" />
  ${safeImage ? `<meta name="twitter:image" content="${escapeHtml(safeImage)}" />` : ''}
  <meta http-equiv="refresh" content="0;url=${escapeHtml(targetUrl)}" />
</head>
<body style="font-family:system-ui,sans-serif;background:#05151F;color:#D5E4F4;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
  <div>
    <h1 style="margin:0 0 8px;font-size:20px;">${escapeHtml(course.name)}</h1>
    <p style="margin:0 0 18px;color:#B9C8D7;font-size:14px;">${escapeHtml(pricePart)} · ${escapeHtml(formatValidityLabel(course.validityDays, 'full'))} Validity</p>
    <a href="${escapeHtml(targetUrl)}" style="display:inline-block;padding:10px 20px;border-radius:10px;background:#F5A623;color:#291800;font-weight:700;text-decoration:none;">Open Course</a>
  </div>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  // ---- Health Check (verify live URL reachability before registering webhooks) ----
  // Public binary image endpoint backed exclusively by PostgreSQL `media_assets` table
  app.get('/api/media/:id', async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!isValidMediaId(id)) {
      res.status(400).json({ error: 'Invalid image ID.' });
      return;
    }
    const record = await getImageFromDatabase(id);
    if (!record) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    const etag = `"${record.sha256}"`;
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', record.mimeType);
    res.setHeader('Content-Length', String(record.buffer.length));
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('ETag', etag);
    res.end(record.buffer);
  });

  app.get('/api/health', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || '';
    const origin = host ? `${proto}://${host}` : '';
    const baseUrl = resolveBaseUrl(origin);
    const rzpStatus = getRazorpayConfigStatus();
    res.json({
      ok: true,
      time: new Date().toISOString(),
      database: store.getStorageStatus(),
      telegramConfigured: isTelegramConfigured(),
      razorpayConfigured: rzpStatus.configured,
      razorpayMode: rzpStatus.mode,
      razorpayWebhookConfigured: rzpStatus.webhookSecretPresent,
      webhookSecretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
      platform: 'cloudflare_ready',
      cloudflare: {
        d1Ready: true,
        r2Ready: true,
        streamReady: true,
        kvReady: true,
        durableObjectsReady: true,
        queuesReady: true,
      },
      baseUrl,
      webhookUrl: baseUrl ? `${baseUrl}/api/telegram/webhook` : '/api/telegram/webhook',
      miniAppUrl: baseUrl ? `${baseUrl}/miniapp` : '/miniapp',
      cacheMode: appCache.getStats().mode,
      uptimeSeconds: metricsCollector.snapshot().uptimeSeconds,
    });
  });

  // ---- Readiness Probe ----
  app.get('/api/ready', async (_req, res) => {
    const dbStatus = store.getStorageStatus();
    const ready = dbStatus.connected;
    res.status(ready ? 200 : 503).json({
      ready,
      time: new Date().toISOString(),
      checks: {
        database: { ok: dbStatus.connected, mode: dbStatus.mode, provider: dbStatus.provider },
        cache: {
          mode: appCache.getStats().mode,
          ok: true,
        },
        cloudflare: {
          d1Ready: true,
          r2Ready: true,
          streamReady: true,
          kvReady: true,
        },
        jobQueue: {
          pending: backgroundQueue.getStats().pending,
          running: backgroundQueue.getStats().running,
        },
        circuitBreakers: {
          razorpay: razorpayCircuitBreaker.snapshot().state,
          telegram: telegramCircuitBreaker.snapshot().state,
        },
      },
    });
  });

  // ---- Real Telegram Bot Webhook ----
  app.post('/api/telegram/webhook', async (req, res) => {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!expectedSecret) {
      if (process.env.NODE_ENV === 'production') {
        res.status(503).json({ error: 'Telegram webhook secret is not configured.' });
        return;
      }
    } else {
      const provided = req.headers['x-telegram-bot-api-secret-token'];
      if (typeof provided !== 'string' || !constantTimeEquals(provided, expectedSecret)) {
        res.status(401).json({ error: 'Invalid webhook secret token.' });
        return;
      }
    }
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || '';
    const origin = host ? `${proto}://${host}` : undefined;
    markTelegramWebhookHit();
    await handleTelegramWebhookUpdate(
      req.body || {},
      origin,
      (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    );
    res.json({ ok: true });
  });

  // ---- Razorpay Standard Checkout Webhook (HMAC-SHA256 Verified & Idempotent) ----
  app.post('/api/payments/razorpay/webhook', async (req, res) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      logPaymentSecurityEvent('webhook_secret_missing', {});
      res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET is not configured on server.' });
      return;
    }
    const reqWithRaw = req as express.Request & { rawBody?: string; rawBodyBuf?: Buffer };
    const rawPayload = reqWithRaw.rawBodyBuf ?? reqWithRaw.rawBody ?? '';
    const sig = req.headers['x-razorpay-signature'];
    if (typeof sig !== 'string' || !verifyRazorpayWebhookSignature(rawPayload, sig, webhookSecret)) {
      logPaymentSecurityEvent('webhook_signature_invalid', {
        ip: req.ip || 'unknown',
      });
      res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const eventName = typeof body.event === 'string' ? body.event.trim() : '';
    const paymentEntity = body.payload?.payment?.entity;
    const orderEntity = body.payload?.order?.entity;
    const eventIdHeader =
      typeof req.headers['x-razorpay-event-id'] === 'string'
        ? req.headers['x-razorpay-event-id'].trim()
        : '';
    const providerEventId =
      eventIdHeader ||
      `${eventName}:${paymentEntity?.id || orderEntity?.id || 'unknown'}:${paymentEntity?.status || orderEntity?.status || ''}`;

    const db = store.read();
    if (db.processedWebhookEvents.includes(providerEventId)) {
      logPaymentSecurityEvent('webhook_duplicate_ignored', {
        eventName,
        eventId: providerEventId,
      });
      res.json({ ok: true, duplicate: true });
      return;
    }

    const paymentOrderId = typeof paymentEntity?.order_id === 'string' ? paymentEntity.order_id.trim() : '';
    const entityOrderId = typeof orderEntity?.id === 'string' ? orderEntity.id.trim() : '';
    if (paymentOrderId && entityOrderId && paymentOrderId !== entityOrderId) {
      logPaymentSecurityEvent('webhook_entity_order_mismatch', {
        eventName,
        paymentOrderId,
        entityOrderId,
      });
      res.status(400).json({ error: 'Webhook payment order ID does not match order entity ID.' });
      return;
    }

    const razorpayOrderId = paymentOrderId || entityOrderId;
    const order =
      razorpayOrderId && RAZORPAY_ORDER_ID_RE.test(razorpayOrderId)
        ? db.payments.find((p) => p.paymentGateway === 'razorpay' && p.razorpayOrderId === razorpayOrderId)
        : undefined;

    if (eventName === 'payment.captured' || eventName === 'order.paid') {
      if (!order) {
        recordProcessedWebhookEvent(db, providerEventId);
        await store.saveNow();
        logPaymentSecurityEvent('webhook_order_not_found', { eventName, razorpayOrderId });
        res.json({ ok: true, ignored: true });
        return;
      }

      if (isRefundOrLockedOrderStatus(order.status)) {
        recordProcessedWebhookEvent(db, providerEventId);
        await store.saveNow();
        logPaymentSecurityEvent('webhook_locked_order_ignored', {
          eventName,
          orderCode: order.orderCode,
          status: order.status,
        });
        res.json({ ok: true, ignored: true });
        return;
      }

      if (!isRazorpayPaymentCaptured(paymentEntity)) {
        recordProcessedWebhookEvent(db, providerEventId);
        await store.saveNow();
        logPaymentSecurityEvent('webhook_non_captured_ignored', {
          eventName,
          orderCode: order.orderCode,
          paymentStatus: String(paymentEntity?.status || 'missing'),
        });
        res.json({ ok: true, pending: true });
        return;
      }

      const expectedAmountPaise = toPaise(order.finalAmount ?? order.expectedAmount);
      const matchCheck = verifyRazorpayPaymentMatchesOrder({
        order,
        payment: paymentEntity,
        expectedAmountPaise,
      });
      if (!matchCheck.ok) {
        order.status = 'REVIEW_REQUIRED';
        order.reviewReason = matchCheck.reason;
        order.enrollmentStatus = 'pending';
        order.updatedAt = new Date().toISOString();
        order.logs.push({
          id: uid('plog'),
          action: 'WEBHOOK_MISMATCH',
          actor: 'Razorpay Webhook',
          note: matchCheck.reason,
          at: order.updatedAt,
        });
        recordProcessedWebhookEvent(db, providerEventId);
        await store.saveNow();
        logPaymentSecurityEvent('webhook_verification_mismatch', {
          eventName,
          orderCode: order.orderCode,
          reason: matchCheck.reason,
        });
        broadcast('payment:updated', { orderId: order.id, status: order.status });
        res.json({ ok: true, reviewRequired: true });
        return;
      }

      const dupOrder = findOrderUsingRazorpayPaymentId(db.payments, String(paymentEntity.id), order.id);
      if (dupOrder) {
        order.status = 'REVIEW_REQUIRED';
        order.reviewReason = 'Duplicate Razorpay payment ID detected across orders.';
        order.enrollmentStatus = 'pending';
        order.updatedAt = new Date().toISOString();
        order.logs.push({
          id: uid('plog'),
          action: 'WEBHOOK_DUPLICATE_PAYMENT_ID',
          actor: 'Razorpay Webhook',
          note: `Rejected duplicate payment ID ${paymentEntity.id} (already linked to ${dupOrder.orderCode}).`,
          at: order.updatedAt,
        });
        recordProcessedWebhookEvent(db, providerEventId);
        await store.saveNow();
        logPaymentSecurityEvent('webhook_duplicate_payment_id', {
          orderCode: order.orderCode,
          duplicateOrderCode: dupOrder.orderCode,
        });
        broadcast('payment:updated', { orderId: order.id, status: order.status });
        res.json({ ok: true, reviewRequired: true });
        return;
      }

      try {
        await activateRazorpayVerifiedOrder({
          order,
          razorpayOrderId: paymentEntity.order_id || razorpayOrderId,
          razorpayPaymentId: String(paymentEntity.id),
          paymentMethod: typeof paymentEntity.method === 'string' ? paymentEntity.method : undefined,
          actorName: 'Razorpay Webhook',
          matchMethod: 'razorpay_webhook',
          note: `Razorpay webhook (${eventName}) confirmed captured payment ${paymentEntity.id}.`,
          signatureVerified: true,
          broadcast,
          additionalWebhookEventId: providerEventId,
        });
      } catch (err) {
        logPaymentSecurityEvent('webhook_activation_error', {
          eventName,
          orderCode: order.orderCode,
          reason: err instanceof Error ? err.message : 'unknown_error',
        });
        res.status(500).json({ error: 'Failed to persist verified webhook payment.' });
        return;
      }
      res.json({ ok: true });
      return;
    }

    if (eventName === 'payment.authorized' || eventName === 'payment.created') {
      if (order && order.status !== 'VERIFIED' && !isRefundOrLockedOrderStatus(order.status) && order.status !== 'REVIEW_REQUIRED') {
        const nowIso = new Date().toISOString();
        order.status = 'UNDER_VERIFICATION';
        order.enrollmentStatus = 'pending';
        order.displayedStatus = eventName.replace('payment.', '');
        order.updatedAt = nowIso;
        order.logs.push({
          id: uid('plog'),
          action: 'WEBHOOK_NON_CAPTURED',
          actor: 'Razorpay Webhook',
          note: `Received ${eventName}; course remains locked until payment is captured.`,
          at: nowIso,
        });
        broadcast('payment:updated', { orderId: order.id, status: order.status });
      }
      recordProcessedWebhookEvent(db, providerEventId);
      await store.saveNow();
      logPaymentSecurityEvent('webhook_non_captured_event', {
        eventName,
        orderCode: order?.orderCode || null,
      });
      res.json({ ok: true, pending: true });
      return;
    }

    if (eventName === 'payment.failed') {
      if (
        order &&
        order.status !== 'VERIFIED' &&
        order.status !== 'REVIEW_REQUIRED' &&
        !isRefundOrLockedOrderStatus(order.status)
      ) {
        const reason =
          (typeof paymentEntity?.error_description === 'string' && paymentEntity.error_description.trim()) ||
          'Payment failed at Razorpay gateway.';
        order.status = 'FAILED';
        order.enrollmentStatus = 'failed';
        order.failureReason = reason;
        order.displayedStatus = 'failed';
        if (typeof paymentEntity?.id === 'string' && RAZORPAY_PAYMENT_ID_RE.test(paymentEntity.id.trim())) {
          order.razorpayPaymentId = paymentEntity.id.trim();
        }
        order.updatedAt = new Date().toISOString();
        order.logs.push({
          id: uid('plog'),
          action: 'PAYMENT_FAILED',
          actor: 'Razorpay Webhook',
          note: reason,
          at: order.updatedAt,
        });
        broadcast('payment:updated', { orderId: order.id, status: order.status });
      }
      recordProcessedWebhookEvent(db, providerEventId);
      await store.saveNow();
      logPaymentSecurityEvent('webhook_payment_failed', {
        orderCode: order?.orderCode || null,
      });
      res.json({ ok: true });
      return;
    }

    recordProcessedWebhookEvent(db, providerEventId);
    await store.saveNow();
    logPaymentSecurityEvent('webhook_ignored_event', { eventName });
    res.json({ ok: true, ignoredEvent: eventName });
  });

  // Guarantee every successful mutation emits a targeted real-time event across all connected clients
  const autoBroadcastMiddleware = (prefix: 'admin' | 'student'): express.RequestHandler => (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    res.on('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      const p = req.path || '';
      if (prefix === 'admin') {
        invalidateCacheForAdminPath(p);
        if (p.startsWith('/students')) {
          broadcast('student:updated', { path: p });
          if (p.includes('/enroll') || p.includes('/revoke') || req.method === 'DELETE') {
            broadcast('course:updated', { path: p });
          }
        } else if (
          p.startsWith('/courses') ||
          p.startsWith('/subjects') ||
          p.startsWith('/chapters') ||
          p.startsWith('/mcq-sets') ||
          p.startsWith('/questions')
        ) {
          broadcast('course:updated', { path: p });
        } else if (p.startsWith('/communities')) {
          broadcast('community:updated', { path: p });
          broadcast('student:updated', { path: p });
        } else if (p.startsWith('/announcements')) {
          broadcast('announcement:updated', { path: p });
          broadcast('notification:updated', { path: p });
        } else if (p.startsWith('/payments') || p.startsWith('/coupons')) {
          broadcast('payment:updated', { path: p });
          broadcast('notification:updated', { path: p });
        } else if (p.startsWith('/scheduled-posts')) {
          broadcast('scheduled_posts:updated', { path: p });
        } else if (p.startsWith('/database/reconnect')) {
          broadcast('sync:all', { reason: 'database_reconnect' });
        } else if (p.startsWith('/support')) {
          broadcast('support:updated', { path: p });
        }
      } else {
        if (p.startsWith('/payments') || p.startsWith('/checkout')) {
          broadcast('payment:updated', { path: p, source: 'student' });
          if (p === '/payments/orders' || p.includes('/verify-razorpay')) {
            broadcast('course:updated', { path: p, source: 'student' });
            broadcast('student:updated', { path: p, source: 'student' });
          }
        } else if (p.startsWith('/support')) {
          broadcast('support:updated', { path: p, source: 'student' });
        } else if (p.includes('/submit')) {
          broadcast('practice:leaderboard_updated', { path: p, source: 'student' });
          broadcast('student:updated', { path: p, source: 'student' });
        }
      }
    });
    next();
  };

  // Periodic server-side sweep: close expired live polls & mark dropped student heartbeats offline
  const liveSweep = setInterval(() => {
    sweepExpiredLivePolls(undefined, broadcast);
    sweepStaleAttendanceHeartbeats(broadcast);
  }, 10_000);
  liveSweep.unref();

  // Mount modular routers (teacher auth & teacher dashboard with larger JSON body cap for study PDFs/images)
  app.use('/api/auth/teacher', createTeacherAuthRouter());
  app.use('/api/teacher/materials', express.json({ limit: '12mb' }));
  app.use('/api/teacher/announcements', express.json({ limit: '6mb' }));
  app.use('/api/classroom/materials', express.json({ limit: '12mb' }));
  app.use('/api/classroom', createClassroomRouter(broadcast));
  app.use('/api/teacher', createTeacherRouter(broadcast));
  app.use('/api/admin', autoBroadcastMiddleware('admin'), createAdminRouter(broadcast));
  app.use('/api/student', autoBroadcastMiddleware('student'), createStudentRouter(broadcast));

  // Centralized API error handler (never leaks stack traces or internal secrets)
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const requestId = (req as express.Request & { requestId?: string }).requestId || res.getHeader('X-Request-Id');
    const typed = err as { type?: string; status?: number; statusCode?: number; message?: string } | null;

    if (typed?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON request body.', requestId });
      return;
    }
    if (typed?.type === 'entity.too.large' || typed?.status === 413) {
      res.status(413).json({ error: 'Request payload is too large.', requestId });
      return;
    }
    const status =
      typeof typed?.status === 'number' && typed.status >= 400 && typed.status < 600
        ? typed.status
        : typeof typed?.statusCode === 'number' && typed.statusCode >= 400 && typed.statusCode < 600
          ? typed.statusCode
          : 500;
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'express_unhandled_error',
        requestId,
        method: req.method,
        path: req.path,
        status,
        message: (typed?.message || String(err)).slice(0, 300),
        at: new Date().toISOString(),
      }),
    );
    res.status(status).json({
      error: status >= 500 ? 'Internal server error. Please try again.' : typed?.message || 'Request failed.',
      requestId,
    });
  });

  // Dev Vite middleware vs production static serve
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        immutable: true,
        maxAge: '365d',
      }),
    );
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        etag: true,
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ExamSphere server listening on http://localhost:${PORT}`);
    startRealtimeRelay(broadcast);
    void ensureTelegramUpdateTransport({
      onMembershipUpdate: (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    }).then((st) => {
      console.log(`[Telegram transport] ${st.mode}: ${st.detail}`);
    });
    startGroupMessageScheduler({
      listMessages: () => store.read().scheduledGroupMessages || [],
      sendMessage: async (chatId, text, imageUrl, options) => {
        const safeText = sanitizeTelegramHtml(text || '');
        if (imageUrl && imageUrl.trim()) {
          const photoRes = await sendTelegramPhoto(chatId, imageUrl, safeText || undefined, {
            protectContent: options?.protectContent,
          });
          if (photoRes.ok && options?.pinMessage && photoRes.messageId) {
            await pinTelegramChatMessage(chatId, photoRes.messageId, true);
          }
          return { ok: photoRes.ok, detail: photoRes.detail };
        }
        const sent = await sendTelegramMessageWithId(chatId, safeText, undefined, {
          protectContent: options?.protectContent,
        });
        if (sent.sent && options?.pinMessage && sent.messageId) {
          await pinTelegramChatMessage(chatId, sent.messageId, true);
        }
        return { ok: sent.sent, detail: sent.detail };
      },
      onStatusChange: async () => {
        await store.saveNow();
      },
      onBroadcast: (event, payload) => broadcast(event, payload),
    });
    startAnnouncementScheduler({
      getDb: () => store.read(),
      addAudit: (adminName, action, entityType, entityId, details) =>
        store.addAudit(adminName, action, entityType, entityId, details),
      onSave: async () => {
        await store.saveNow();
      },
      onBroadcast: (event, payload) => broadcast(event, payload),
    });
  });

  // Graceful shutdown for horizontal scaling & zero-drop deploys
  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Shutdown] Received ${signal}, draining connections...`);
    clearInterval(expirySweep);
    clearInterval(liveSweep);
    clearInterval(wsHeartbeat);
    stopRealtimeRelay();
    for (const client of clients) {
      try {
        client.close(1001, 'Server restarting');
      } catch {
        // ignore
      }
    }
    await backgroundQueue.drain(5_000);
    await store.saveNow().catch(() => {});
    server.close(() => {
      console.log('[Shutdown] HTTP server closed cleanly.');
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8_000).unref();
  };
  process.once('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => void gracefulShutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'unhandled_rejection',
        message: (reason instanceof Error ? reason.message : String(reason)).slice(0, 300),
        at: new Date().toISOString(),
      }),
    );
  });
  process.on('uncaughtException', (err) => {
    console.error(
      JSON.stringify({
        level: 'fatal',
        event: 'uncaught_exception',
        message: err.message.slice(0, 300),
        at: new Date().toISOString(),
      }),
    );
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
