import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  signSessionToken,
  verifyCloudflareStreamWebhook,
  verifyHmacSha256Hex,
  verifyPassword,
  verifySessionToken,
} from './lib/crypto.ts';
import { buildR2ObjectKey, isValidR2Key, validateMimeType, verifyMagicBytes } from './lib/r2.ts';
import { escapeEmailHtml } from './lib/email.ts';

test('PBKDF2-SHA256 password hashing verifies matching password and rejects mismatch', async () => {
  const hash = await hashPassword('StrongPass@2026', 25_000);
  assert.ok(hash.startsWith('pbkdf2_sha256$25000$'));
  assert.equal(await verifyPassword('StrongPass@2026', hash), true);
  assert.equal(await verifyPassword('WrongPass@2026', hash), false);
  assert.equal(await verifyPassword('', hash), false);
  assert.equal(await verifyPassword('StrongPass@2026', 'invalid-hash'), false);
});

test('HMAC-SHA256 session tokens sign, verify, reject tampering, and reject expired tokens', async () => {
  const secret = 'test-session-secret-with-plenty-of-entropy-12345';
  const now = Math.floor(Date.now() / 1000);
  const token = await signSessionToken(
    {
      sub: 'usr_1',
      jti: 'jti_abc',
      role: 'student',
      name: 'Aarav',
      email: 'aarav@example.com',
      studentId: 'stu_1',
      exp: now + 600,
    },
    secret,
  );
  const verified = await verifySessionToken(token, secret);
  assert.ok(verified);
  assert.equal(verified.role, 'student');
  assert.equal(verified.studentId, 'stu_1');

  // Tampered signature must fail
  assert.equal(await verifySessionToken(`${token}x`, secret), null);
  // Wrong secret must fail
  assert.equal(await verifySessionToken(token, 'different-secret-of-sufficient-length-9999'), null);

  // Expired token must fail
  const expired = await signSessionToken(
    { sub: 'usr_1', jti: 'jti_exp', role: 'admin', name: 'Admin', email: 'a@b.com', exp: now - 10 },
    secret,
  );
  assert.equal(await verifySessionToken(expired, secret), null);
});

test('AES-256-GCM encryptSecret / decryptSecret round-trips and rejects tampered ciphertext', async () => {
  const key = 'encryption-key-for-stream-rtmps-32bytes!';
  const encrypted = await encryptSecret('live_sk_super_secret_value', key);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.ok(!encrypted.includes('live_sk_super_secret_value'));
  assert.equal(await decryptSecret(encrypted, key), 'live_sk_super_secret_value');
  assert.equal(await decryptSecret(encrypted, 'wrong-encryption-key-32bytes-xyz'), null);
  assert.equal(await decryptSecret(`${encrypted}A`, key), null);
});

test('Cloudflare Stream and Razorpay HMAC webhook verifiers enforce valid signatures and reject replays', async () => {
  const secret = 'webhook_secret_12345';
  const body = JSON.stringify({ uid: 'vid_1', readyToStream: true });
  const nowSec = Math.floor(Date.now() / 1000);

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${nowSec}.${body}`));
  const sigHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');

  assert.equal(await verifyCloudflareStreamWebhook(body, `time=${nowSec},sig1=${sigHex}`, secret), true);
  assert.equal(await verifyCloudflareStreamWebhook(body, `time=${nowSec},sig1=${sigHex}`, 'wrong-secret'), false);
  // Replay timestamp older than 5 minutes must fail
  assert.equal(await verifyCloudflareStreamWebhook(body, `time=${nowSec - 999},sig1=${sigHex}`, secret), false);

  const rzpBuf = await crypto.subtle.sign('HMAC', key, enc.encode('order_1|pay_1'));
  const rzpHex = Array.from(new Uint8Array(rzpBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifyHmacSha256Hex('order_1|pay_1', rzpHex, secret), true);
  assert.equal(await verifyHmacSha256Hex('order_1|pay_2', rzpHex, secret), false);
});

test('R2 key builder prevents path traversal and magic-byte checker blocks disguised files', () => {
  const key = buildR2ObjectKey('study_material', 'application/pdf', '../../etc/passwd');
  assert.ok(key);
  assert.ok(key.startsWith('study_material/'));
  assert.ok(key.endsWith('.pdf'));
  assert.ok(!key.includes('..'));
  assert.equal(isValidR2Key(key), true);
  assert.equal(isValidR2Key('../secret.pdf'), false);
  assert.equal(validateMimeType('application/x-msdownload'), false);
  assert.equal(validateMimeType('application/pdf'), true);

  assert.equal(verifyMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'application/pdf'), true);
  assert.equal(verifyMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), 'application/pdf'), false);
  assert.equal(escapeEmailHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('Cloudflare D1 schema includes all required ADYANSH ACADEMY tables and foreign keys', () => {
  const schemaPath = path.resolve(process.cwd(), 'cloudflare/schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  assert.ok(sql.includes('PRAGMA foreign_keys = ON;'));
  const requiredTables = [
    'users',
    'students',
    'administrators',
    'teachers',
    'sessions',
    'verification_tokens',
    'login_attempts',
    'categories',
    'subcategories',
    'courses',
    'course_teachers',
    'subjects',
    'chapters',
    'mcq_sets',
    'questions',
    'question_options',
    'exams',
    'exam_attempts',
    'exam_answers',
    'exam_results',
    'leaderboard_entries',
    'coupons',
    'payments',
    'payment_webhook_events',
    'coupon_redemptions',
    'enrollments',
    'media_objects',
    'study_materials',
    'live_classes',
    'live_class_attendance',
    'live_class_chat_messages',
    'live_class_mutes',
    'live_class_polls',
    'live_class_poll_responses',
    'recorded_classes',
    'announcements',
    'notifications',
    'application_settings',
    'audit_logs',
    'processed_jobs',
  ];
  for (const table of requiredTables) {
    assert.ok(
      sql.includes(`CREATE TABLE IF NOT EXISTS ${table} (`),
      `Missing table in cloudflare/schema.sql: ${table}`,
    );
  }
  assert.ok(sql.includes('uniq_official_attempt_per_student_set'));
});

test('Admin-first lock blocks student registration until the first Admin account exists', async () => {
  const { handleAuthRoutes } = await import('./routes/auth.ts');
  let adminExists = false;
  let userEmailExists = false;

  const mockKv = {
    async get() { return null; },
    async put() {},
    async delete() {},
  };

  const mockDb = {
    prepare(query: string) {
      return {
        bind(..._args: unknown[]) {
          return this;
        },
        async first() {
          if (query.includes('FROM administrators')) {
            return adminExists ? { id: 'adm_1' } : null;
          }
          if (query.includes('FROM users WHERE email')) {
            return userEmailExists ? { id: 'usr_existing' } : null;
          }
          return null;
        },
        async run() { return { success: true }; },
      };
    },
    async batch() { return []; },
  };

  const makeContext = (pathName: string, method: string, body?: unknown) => {
    const reqUrl = `https://adyansh.example${pathName}`;
    return {
      request: new Request(reqUrl, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env: {
        DB: mockDb,
        CACHE_KV: mockKv,
        SESSION_SECRET: 'test-session-secret-with-plenty-of-entropy-12345',
        SECRETS_ENCRYPTION_KEY: 'test-encryption-key-with-plenty-of-entropy-12',
        TURNSTILE_ENABLED: 'false',
        JOBS_QUEUE: { async send() {} },
      } as any,
      url: new URL(reqUrl),
      params: {},
      session: null,
      ctx: { waitUntil() {}, passThroughOnException() {} } as any,
      requestId: 'req_test',
    };
  };

  // 1. Before any admin exists: student registration MUST be blocked with 403
  const blockedRes = await handleAuthRoutes(
    makeContext('/api/auth/student/register', 'POST', {
      fullName: 'Aarav Sharma',
      email: 'aarav@example.com',
      password: 'Password123',
    }),
  );
  assert.ok(blockedRes);
  assert.equal(blockedRes.status, 403);
  const blockedJson = (await blockedRes.json()) as { error?: string };
  assert.match(blockedJson.error || '', /administrator setup/i);

  // 2. Admin status reports setupRequired: true before first admin is created
  const statusBefore = await handleAuthRoutes(makeContext('/api/auth/admin/status', 'GET'));
  assert.ok(statusBefore);
  const statusJson = (await statusBefore.json()) as { setupRequired: boolean };
  assert.equal(statusJson.setupRequired, true);

  // 3. Once an admin exists: student registration passes the admin-first gate
  adminExists = true;
  userEmailExists = true; // Return 409 conflict to confirm gate was passed cleanly
  const afterAdminRes = await handleAuthRoutes(
    makeContext('/api/auth/student/register', 'POST', {
      fullName: 'Aarav Sharma',
      email: 'aarav@example.com',
      password: 'Password123',
    }),
  );
  assert.ok(afterAdminRes);
  assert.equal(afterAdminRes.status, 409);
});

