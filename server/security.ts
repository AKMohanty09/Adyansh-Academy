import crypto from 'node:crypto';
import { hashSync as argon2HashSync, verifySync as argon2VerifySync } from '@node-rs/argon2';

const CONFIGURED_SESSION_SECRET = (process.env.SESSION_SECRET || '').trim();
if (process.env.NODE_ENV === 'production' && CONFIGURED_SESSION_SECRET.length < 16) {
  console.warn(
    '[Security] SESSION_SECRET is missing or shorter than 16 chars in production. ' +
      'Sessions will invalidate on restart and across multiple instances.',
  );
}
const SESSION_SECRET =
  CONFIGURED_SESSION_SECRET.length >= 16
    ? CONFIGURED_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const MAX_REVOKED_JTIS = 10_000;
const revokedJtis = new Map<string, number>();

function pruneRevokedJtis(nowSec = Math.floor(Date.now() / 1000)): void {
  if (revokedJtis.size === 0) return;
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= nowSec) revokedJtis.delete(jti);
  }
  while (revokedJtis.size > MAX_REVOKED_JTIS) {
    const oldest = revokedJtis.keys().next().value;
    if (oldest === undefined) break;
    revokedJtis.delete(oldest);
  }
}

const ARGON2ID_OPTIONS = {
  algorithm: 2, // Argon2id (avoids TS2748 ambient const enum access under isolatedModules)
  memoryCost: 19456, // 19 MiB (OWASP recommended baseline)
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

export interface TokenPayload {
  sub: string;
  role: 'admin' | 'student' | 'teacher';
  adminRole?: string;
  mustChangePassword?: boolean;
  name: string;
  email?: string;
  jti?: string;
  exp: number;
}

/**
 * Hashes a password using Argon2id (OWASP recommended memory-hard KDF).
 */
export function hashPassword(password: string): string {
  return argon2HashSync(password, ARGON2ID_OPTIONS);
}

/**
 * Verifies a password against either an Argon2id hash ($argon2id$...)
 * or a legacy scrypt hash (salt:hex) for seamless zero-downtime migration.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) return false;
  if (storedHash.startsWith('$argon2')) {
    try {
      return argon2VerifySync(storedHash, password);
    } catch {
      return false;
    }
  }
  if (!storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

/**
 * Returns true if the stored hash uses a legacy format (e.g. scrypt) and should be
 * transparently upgraded to Argon2id on the next successful login.
 */
export function needsPasswordRehash(storedHash: string): boolean {
  if (!storedHash) return false;
  return !storedHash.startsWith('$argon2id$');
}

export function signToken(payload: Omit<TokenPayload, 'exp' | 'jti'>, ttlMinutes = 480): string {
  const full: TokenPayload = {
    ...payload,
    jti: crypto.randomBytes(12).toString('base64url'),
    exp: Math.floor(Date.now() / 1000) + ttlMinutes * 60,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token: string | undefined): TokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (!parsed.sub || (parsed.role !== 'admin' && parsed.role !== 'student' && parsed.role !== 'teacher')) return null;
    if (parsed.jti) {
      const revokedUntil = revokedJtis.get(parsed.jti);
      if (revokedUntil !== undefined) {
        if (revokedUntil >= Math.floor(Date.now() / 1000)) return null;
        revokedJtis.delete(parsed.jti);
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Revokes a verified token's jti locally until its natural expiration.
 */
export function revokeToken(token: string | undefined): { revoked: boolean; jti?: string; ttlSeconds?: number } {
  const payload = verifyToken(token);
  if (!payload || !payload.jti) return { revoked: false };
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSeconds = Math.max(1, payload.exp - nowSec);
  pruneRevokedJtis(nowSec);
  revokedJtis.set(payload.jti, payload.exp);
  return { revoked: true, jti: payload.jti, ttlSeconds };
}

/**
 * Revokes a token both in-process and in Redis (when configured) so logout and
 * password changes invalidate tokens across all horizontally scaled instances.
 */
export async function revokeTokenDistributed(token: string | undefined): Promise<boolean> {
  const local = revokeToken(token);
  if (!local.revoked || !local.jti || !local.ttlSeconds) return false;
  const { appCache } = await import('./cache.ts');
  if (appCache.isRedisConfigured()) {
    await appCache.set(`revoked_jti:${local.jti}`, 1, local.ttlSeconds);
  }
  return true;
}

export async function isTokenRevokedDistributed(payload: TokenPayload | null): Promise<boolean> {
  if (!payload || !payload.jti) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  const localExp = revokedJtis.get(payload.jti);
  if (localExp !== undefined && localExp >= nowSec) return true;
  const { appCache } = await import('./cache.ts');
  if (!appCache.isRedisConfigured()) return false;
  const remote = await appCache.get<number>(`revoked_jti:${payload.jti}`);
  if (remote) {
    revokedJtis.set(payload.jti, payload.exp);
    return true;
  }
  return false;
}

/**
 * Verifies official Telegram Mini App initData HMAC-SHA256 signature.
 * See: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyTelegramInitData(
  initData: string,
  botToken: string,
): {
  valid: boolean;
  user?: { id: number; first_name: string; last_name?: string; username?: string; photo_url?: string };
} {
  if (!initData || !botToken) return { valid: false };
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return { valid: false };
    params.delete('hash');

    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(computedHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false };
    }

    const userRaw = params.get('user');
    const user = userRaw ? JSON.parse(userRaw) : undefined;
    return { valid: true, user };
  } catch {
    return { valid: false };
  }
}

export function signAvatarSignature(studentId: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(`avatar:${studentId}`).digest('base64url');
}

export function verifyAvatarSignature(studentId: string, sig: string | undefined): boolean {
  if (!studentId || !sig) return false;
  const expected = signAvatarSignature(studentId);
  return constantTimeEquals(sig, expected);
}

export function verifyWebhookSignature(rawBody: string, signatureHex: string, secret: string): boolean {
  if (!rawBody || !signatureHex || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(signatureHex, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates a cryptographically secure, readable temporary password containing
 * uppercase, lowercase, digits, and a symbol. Never derived from Math.random or name.
 */
export function generateSecureTempPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!?';
  const all = upper + lower + digits + symbols;
  const pick = (chars: string) => chars[crypto.randomInt(0, chars.length)];

  const chars = [
    pick(upper),
    pick(lower),
    pick(digits),
    pick(symbols),
  ];
  while (chars.length < Math.max(10, length)) {
    chars.push(pick(all));
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

/**
 * Generates a unique, clean teacher login email from the teacher's full name.
 * Uses a domain derived from TEACHER_EMAIL_DOMAIN env var or defaults to `adyansh.academy`.
 */
export function generateUniqueTeacherEmail(
  fullName: string,
  existingEmails: Iterable<string>,
  domain = process.env.TEACHER_EMAIL_DOMAIN?.trim() || 'adyansh.academy',
): string {
  const used = new Set(Array.from(existingEmails, (e) => e.trim().toLowerCase()));
  const safeDomain = domain.replace(/[^a-z0-9.-]/gi, '').toLowerCase() || 'adyansh.academy';
  const slug = fullName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .join('.');

  const base = slug || 'teacher';
  const firstCandidate = `${base}@${safeDomain}`;
  if (!used.has(firstCandidate)) return firstCandidate;

  for (let i = 2; i <= 999; i++) {
    const candidate = `${base}${i}@${safeDomain}`;
    if (!used.has(candidate)) return candidate;
  }
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base}.${suffix}@${safeDomain}`;
}
