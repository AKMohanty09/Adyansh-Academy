import crypto from 'node:crypto';

const ENC_PREFIX = 'enc:v1:';

/**
 * Derives a stable 32-byte AES-256 key from server-side environment secrets.
 * Prefers SECRETS_ENCRYPTION_KEY, falling back to SESSION_SECRET so existing
 * deployments remain functional without losing access to previously stored rows.
 */
function resolveEncryptionKey(explicitSecret?: string): Buffer | null {
  const raw = (
    explicitSecret ??
    process.env.SECRETS_ENCRYPTION_KEY ??
    process.env.SESSION_SECRET ??
    ''
  ).trim();
  if (raw.length < 16) return null;
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isEncryptedSecret(value?: string | null): boolean {
  return Boolean(value && value.startsWith(ENC_PREFIX));
}

/**
 * Encrypts sensitive runtime secrets (e.g., Cloudflare Stream RTMPS keys) with AES-256-GCM
 * before persisting them to storage. Returns the original value unchanged if
 * empty or already encrypted, or if no server secret is configured in local dev.
 */
export function encryptSecret(plaintext?: string | null, explicitSecret?: string): string | null {
  if (plaintext === undefined || plaintext === null) return null;
  const trimmed = String(plaintext);
  if (!trimmed) return null;
  if (isEncryptedSecret(trimmed)) return trimmed;

  const key = resolveEncryptionKey(explicitSecret);
  if (!key) return trimmed;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

/**
 * Decrypts AES-256-GCM secrets written by encryptSecret().
 * Transparently returns legacy plaintext values unchanged so existing rows keep working
 * during zero-downtime migration. Returns null on tampered/corrupted ciphertext.
 */
export function decryptSecret(stored?: string | null, explicitSecret?: string): string | null {
  if (stored === undefined || stored === null) return null;
  const value = String(stored);
  if (!value) return null;
  if (!isEncryptedSecret(value)) return value;

  const key = resolveEncryptionKey(explicitSecret);
  if (!key) return null;

  const body = value.slice(ENC_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 3) return null;

  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const authTag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || authTag.length !== 16) return null;

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  } catch {
    return null;
  }
}
