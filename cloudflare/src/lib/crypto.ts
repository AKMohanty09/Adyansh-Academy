/**
 * Pure Web Crypto security primitives compatible with Cloudflare Workers (no Node native addons).
 * - Password hashing: PBKDF2-SHA256 with random 16-byte salt & constant-time comparison
 * - Session tokens: HMAC-SHA256 signed JWT-like tokens
 * - Secret encryption at rest: AES-256-GCM envelope (`enc:v1:<iv>.<ciphertext+tag>`)
 * - Webhook verification: HMAC-SHA256 (Razorpay & Cloudflare Stream replay-safe signature)
 */

import type { SessionClaims } from '../types.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 100_000;
const ENC_PREFIX = 'enc:v1:';

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  return constantTimeEqualBytes(encoder.encode(a), encoder.encode(b));
}

export function generateId(prefix = 'id'): string {
  const rand = new Uint8Array(12);
  crypto.getRandomValues(rand);
  return `${prefix}_${Date.now().toString(36)}_${bytesToBase64Url(rand)}`;
}

export function generateOpaqueToken(byteLength = 32): string {
  const rand = new Uint8Array(byteLength);
  crypto.getRandomValues(rand);
  return bytesToBase64Url(rand);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

// ---------------------------------------------------------------------------
// Password Hashing (PBKDF2-SHA256)
// Format: pbkdf2_sha256$<iterations>$<salt_b64url>$<hash_b64url>
// ---------------------------------------------------------------------------

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    256,
  );
  return `pbkdf2_sha256$${iterations}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 500_000) return false;
  try {
    const salt = base64UrlToBytes(parts[2]);
    const expected = base64UrlToBytes(parts[3]);
    const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const derived = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, keyMaterial, 256),
    );
    return constantTimeEqualBytes(derived, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// HMAC-SHA256 Session Tokens
// ---------------------------------------------------------------------------

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signSessionToken(claims: SessionClaims, secret: string): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET must be at least 16 characters.');
  }
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(claims)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  return `${payloadB64}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(token: string | null | undefined, secret: string): Promise<SessionClaims | null> {
  if (!token || !secret || secret.length < 16) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  try {
    const key = await importHmacKey(secret);
    const sigBytes = base64UrlToBytes(sigB64);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(payloadB64));
    if (!valid) return null;
    const parsed = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64))) as SessionClaims;
    if (!parsed.sub || !parsed.jti || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (parsed.role !== 'student' && parsed.role !== 'teacher' && parsed.role !== 'admin') return null;
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// AES-256-GCM Secret Encryption (for Cloudflare Stream RTMPS keys stored in D1)
// ---------------------------------------------------------------------------

async function deriveAesKey(rawSecret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(rawSecret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string, encryptionKey: string): Promise<string> {
  if (!plaintext) return '';
  if (!encryptionKey || encryptionKey.length < 16) {
    throw new Error('SECRETS_ENCRYPTION_KEY must be at least 16 characters.');
  }
  const key = await deriveAesKey(encryptionKey);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext)));
  return `${ENC_PREFIX}${bytesToBase64Url(iv)}.${bytesToBase64Url(ct)}`;
}

export async function decryptSecret(stored: string | null | undefined, encryptionKey: string): Promise<string | null> {
  if (!stored) return null;
  if (!stored.startsWith(ENC_PREFIX)) return null;
  if (!encryptionKey || encryptionKey.length < 16) return null;
  const body = stored.slice(ENC_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 2) return null;
  try {
    const key = await deriveAesKey(encryptionKey);
    const iv = base64UrlToBytes(parts[0]);
    const ct = base64UrlToBytes(parts[1]);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return decoder.decode(plain);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Webhook Signature Verification (Razorpay & Cloudflare Stream)
// ---------------------------------------------------------------------------

export async function verifyHmacSha256Hex(rawBody: string, signatureHex: string, secret: string): Promise<boolean> {
  if (!rawBody || !signatureHex || !secret) return false;
  const sigBytes = hexToBytes(signatureHex.trim());
  if (!sigBytes) return false;
  const key = await importHmacKey(secret);
  return crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(rawBody));
}

/**
 * Verifies Cloudflare Stream Webhook-Signature header:
 *   Webhook-Signature: time=<unix_ts>,sig1=<hmac_sha256_hex>
 * Signed string is `<time>.<rawBody>`. Rejects replays older than maxSkewSeconds.
 */
export async function verifyCloudflareStreamWebhook(
  rawBody: string,
  headerValue: string | null,
  secret: string,
  maxSkewSeconds = 300,
): Promise<boolean> {
  if (!rawBody || !headerValue || !secret) return false;
  const fields: Record<string, string> = {};
  for (const part of headerValue.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    fields[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  const timeStr = fields.time;
  const sigHex = fields.sig1;
  if (!timeStr || !sigHex) return false;
  const ts = Number(timeStr);
  if (!Number.isFinite(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > maxSkewSeconds) return false;
  return verifyHmacSha256Hex(`${timeStr}.${rawBody}`, sigHex, secret);
}

// ---------------------------------------------------------------------------
// Cloudflare Turnstile Bot Protection
// ---------------------------------------------------------------------------

export async function verifyTurnstileToken(
  token: string | undefined,
  secret: string | undefined,
  enabled: boolean,
  remoteIp?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!enabled) return { ok: true };
  if (!secret) return { ok: false, error: 'Turnstile is enabled but TURNSTILE_SECRET_KEY is not configured.' };
  if (!token || token.length < 10) return { ok: false, error: 'Bot verification challenge is required.' };
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!data.success) return { ok: false, error: 'Bot verification failed. Please retry.' };
    return { ok: true };
  } catch {
    return { ok: false, error: 'Unable to verify bot challenge right now.' };
  }
}
