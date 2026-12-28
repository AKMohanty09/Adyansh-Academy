import crypto from 'node:crypto';
import { getAwsPostgresPool, isAwsPostgresConfigured } from './awsPostgres.ts';
import { getSupabaseServiceClient, isSupabaseConfigured } from './supabase.ts';
import { sanitizeSvgIcon } from './svgSanitizer.ts';

export type MediaCategory =
  | 'course_thumbnail'
  | 'group_photo'
  | 'group_message'
  | 'announcement'
  | 'brand_logo'
  | 'avatar'
  | 'category_icon'
  | 'teacher_avatar'
  | 'general';

export const ALLOWED_MEDIA_CATEGORIES: readonly MediaCategory[] = [
  'course_thumbnail',
  'group_photo',
  'group_message',
  'announcement',
  'brand_logo',
  'avatar',
  'category_icon',
  'teacher_avatar',
  'general',
];

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';

export const MAX_IMAGE_BYTES = 1_500_000; // 1.5 MB decoded binary cap
export const MAX_PRIVATE_ATTACHMENT_BYTES = 8_000_000; // 8 MB decoded binary cap for study material attachments
export const MEDIA_URL_PREFIX = '/api/media/';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_PATH_RE = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i;
const DATA_ATTACHMENT_RE = /^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/;

export interface StoredMediaMeta {
  id: string;
  url: string;
  category: MediaCategory;
  mimeType: AllowedImageMime;
  originalFilename?: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
  deduplicated?: boolean;
}

export interface StoredMediaRecord {
  id: string;
  mimeType: AllowedImageMime;
  buffer: Buffer;
  sizeBytes: number;
  sha256: string;
}

// Bounded read cache so repeated <img> loads stay fast while PostgreSQL remains the sole source of truth.
const MAX_CACHE_ENTRIES = 80;
const CACHE_TTL_MS = 5 * 60_000;
const mediaReadCache = new Map<string, { record: StoredMediaRecord; expiresAt: number }>();

function cacheMedia(record: StoredMediaRecord): void {
  if (mediaReadCache.has(record.id)) {
    mediaReadCache.delete(record.id);
  } else if (mediaReadCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = mediaReadCache.keys().next().value;
    if (oldest !== undefined) mediaReadCache.delete(oldest);
  }
  mediaReadCache.set(record.id, { record, expiresAt: Date.now() + CACHE_TTL_MS });
}

function getCachedMedia(id: string): StoredMediaRecord | null {
  const entry = mediaReadCache.get(id);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    mediaReadCache.delete(id);
    return null;
  }
  mediaReadCache.delete(id);
  mediaReadCache.set(id, entry);
  return entry.record;
}

export function clearMediaCache(id?: string): void {
  if (id) mediaReadCache.delete(id.toLowerCase());
  else mediaReadCache.clear();
}

export function isValidMediaId(id?: string | null): id is string {
  return Boolean(id && UUID_RE.test(id.trim()));
}

export function isMediaApiUrl(url?: string | null): boolean {
  return Boolean(url && MEDIA_PATH_RE.test(url.trim()));
}

export function extractMediaIdFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  const direct = trimmed.match(MEDIA_PATH_RE);
  if (direct) return direct[1].toLowerCase();
  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(MEDIA_PATH_RE);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function sanitizeFilename(name?: string): string | undefined {
  if (!name) return undefined;
  const cleaned = name
    .replace(/[\r\n\0\\\/]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '')
    .trim()
    .slice(0, 120);
  return cleaned || undefined;
}

export function normalizeMediaCategory(raw?: string): MediaCategory {
  const c = (raw || 'general').trim().toLowerCase();
  return (ALLOWED_MEDIA_CATEGORIES as readonly string[]).includes(c) ? (c as MediaCategory) : 'general';
}

/**
 * Inspects binary magic bytes to prevent disguised non-image uploads (e.g. HTML/SVG/scripts).
 */
export function detectImageMimeFromMagicBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function parseImageDataUrl(dataUrl: string, options?: { allowSvg?: boolean }): {
  ok: true;
  buffer: Buffer;
  mimeType: AllowedImageMime;
  sha256: string;
} | {
  ok: false;
  error: string;
} {
  const trimmed = (dataUrl || '').trim();
  const match = trimmed.match(DATA_IMAGE_RE);
  if (!match) {
    return {
      ok: false,
      error: options?.allowSvg
        ? 'Only PNG, JPEG, WebP, or sanitized SVG images are supported.'
        : 'Only PNG, JPEG, or WebP images are supported for database storage.',
    };
  }
  const declaredMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Body = match[2].replace(/\s+/g, '');
  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64Body, 'base64');
  } catch {
    return { ok: false, error: 'Invalid base64 image payload.' };
  }
  if (buffer.length === 0) {
    return { ok: false, error: 'Uploaded image file is empty.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: `Image must be ${(MAX_IMAGE_BYTES / 1_000_000).toFixed(1)} MB or smaller.` };
  }

  if (declaredMime === 'image/svg+xml') {
    if (!options?.allowSvg) {
      return { ok: false, error: 'SVG upload is only permitted for category icons.' };
    }
    const sanitized = sanitizeSvgIcon(buffer);
    if (!sanitized.ok) {
      return { ok: false, error: sanitized.error };
    }
    return {
      ok: true,
      buffer: sanitized.buffer,
      mimeType: 'image/svg+xml',
      sha256: crypto.createHash('sha256').update(sanitized.buffer).digest('hex'),
    };
  }

  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      error: 'Image file header could not be verified as a valid PNG, JPEG, or WebP image.',
    };
  }
  return {
    ok: true,
    buffer,
    mimeType: detectedMime,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

function isMissingMediaTableError(message: string): boolean {
  return /media_assets/i.test(message) && /(does not exist|schema cache|could not find|42P01)/i.test(message);
}

/**
 * Stores an image strictly inside the PostgreSQL `media_assets` table (deduplicated by SHA-256).
 * Never writes images to disk or external storage services.
 */
export async function saveImageToDatabase(input: {
  dataUrl: string;
  category?: string;
  originalFilename?: string;
  uploadedBy?: string;
}): Promise<{ ok: true; asset: StoredMediaMeta } | { ok: false; status: number; error: string }> {
  const category = normalizeMediaCategory(input.category);
  const allowSvg = category === 'category_icon';
  const parsed = parseImageDataUrl(input.dataUrl, { allowSvg });
  if (!parsed.ok) {
    return { ok: false, status: 400, error: parsed.error };
  }
  if (!isAwsPostgresConfigured() && !isSupabaseConfigured()) {
    return {
      ok: false,
      status: 503,
      error: 'Database image storage requires AWS RDS PostgreSQL or Supabase PostgreSQL to be configured.',
    };
  }

  const originalFilename = sanitizeFilename(input.originalFilename);
  const uploadedBy = (input.uploadedBy || 'Admin').trim().slice(0, 80) || 'Admin';

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      const existingRes = await pool.query(
        `SELECT id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at
         FROM media_assets WHERE sha256 = $1 LIMIT 1`,
        [parsed.sha256],
      );
      const existing = existingRes.rows[0];
      if (existing?.id) {
        const id = String(existing.id).toLowerCase();
        cacheMedia({
          id,
          mimeType: parsed.mimeType,
          buffer: parsed.buffer,
          sizeBytes: Number(existing.size_bytes || parsed.buffer.length),
          sha256: parsed.sha256,
        });
        return {
          ok: true,
          asset: {
            id,
            url: `${MEDIA_URL_PREFIX}${id}`,
            category: normalizeMediaCategory(existing.category),
            mimeType: (existing.mime_type || parsed.mimeType) as AllowedImageMime,
            originalFilename: existing.original_filename || originalFilename,
            sizeBytes: Number(existing.size_bytes || parsed.buffer.length),
            sha256: String(existing.sha256 || parsed.sha256),
            uploadedBy: String(existing.uploaded_by || uploadedBy),
            createdAt: String(existing.created_at || new Date().toISOString()),
            deduplicated: true,
          },
        };
      }

      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const insertRes = await pool.query(
        `INSERT INTO media_assets (id, category, mime_type, original_filename, size_bytes, data_base64, sha256, uploaded_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at`,
        [
          id,
          category,
          parsed.mimeType,
          originalFilename || null,
          parsed.buffer.length,
          parsed.buffer.toString('base64'),
          parsed.sha256,
          uploadedBy,
          nowIso,
        ],
      );
      const inserted = insertRes.rows[0];
      const savedId = String(inserted?.id || id).toLowerCase();
      cacheMedia({
        id: savedId,
        mimeType: parsed.mimeType,
        buffer: parsed.buffer,
        sizeBytes: parsed.buffer.length,
        sha256: parsed.sha256,
      });
      return {
        ok: true,
        asset: {
          id: savedId,
          url: `${MEDIA_URL_PREFIX}${savedId}`,
          category,
          mimeType: parsed.mimeType,
          originalFilename,
          sizeBytes: parsed.buffer.length,
          sha256: parsed.sha256,
          uploadedBy,
          createdAt: String(inserted?.created_at || nowIso),
          deduplicated: false,
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected AWS RDS error storing image.';
      if (isMissingMediaTableError(msg)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run database/aws-rds-schema.sql on your AWS RDS PostgreSQL database.',
        };
      }
      return { ok: false, status: 500, error: `Failed to store image in AWS RDS PostgreSQL: ${msg}` };
    }
  }

  const client = getSupabaseServiceClient();
  if (!client) {
    return {
      ok: false,
      status: 503,
      error: 'PostgreSQL client is unavailable.',
    };
  }

  try {
    // Deduplicate identical images inside the database by SHA-256 hash
    const { data: existing, error: lookupErr } = await client
      .from('media_assets')
      .select('id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at')
      .eq('sha256', parsed.sha256)
      .limit(1)
      .maybeSingle();

    if (lookupErr) {
      if (isMissingMediaTableError(lookupErr.message)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run the latest SQL migration in SQL Editor.',
        };
      }
      return { ok: false, status: 500, error: `Database lookup failed: ${lookupErr.message}` };
    }

    if (existing?.id) {
      const id = String(existing.id).toLowerCase();
      cacheMedia({
        id,
        mimeType: parsed.mimeType,
        buffer: parsed.buffer,
        sizeBytes: Number(existing.size_bytes || parsed.buffer.length),
        sha256: parsed.sha256,
      });
      return {
        ok: true,
        asset: {
          id,
          url: `${MEDIA_URL_PREFIX}${id}`,
          category: normalizeMediaCategory(existing.category),
          mimeType: (existing.mime_type || parsed.mimeType) as AllowedImageMime,
          originalFilename: existing.original_filename || originalFilename,
          sizeBytes: Number(existing.size_bytes || parsed.buffer.length),
          sha256: String(existing.sha256 || parsed.sha256),
          uploadedBy: String(existing.uploaded_by || uploadedBy),
          createdAt: String(existing.created_at || new Date().toISOString()),
          deduplicated: true,
        },
      };
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const { data: inserted, error: insertErr } = await client
      .from('media_assets')
      .insert({
        id,
        category,
        mime_type: parsed.mimeType,
        original_filename: originalFilename || null,
        size_bytes: parsed.buffer.length,
        data_base64: parsed.buffer.toString('base64'),
        sha256: parsed.sha256,
        uploaded_by: uploadedBy,
        created_at: nowIso,
      })
      .select('id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at')
      .single();

    if (insertErr) {
      if (isMissingMediaTableError(insertErr.message)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run the latest SQL migration in SQL Editor.',
        };
      }
      return { ok: false, status: 500, error: `Failed to store image in database: ${insertErr.message}` };
    }

    const savedId = String(inserted?.id || id).toLowerCase();
    cacheMedia({
      id: savedId,
      mimeType: parsed.mimeType,
      buffer: parsed.buffer,
      sizeBytes: parsed.buffer.length,
      sha256: parsed.sha256,
    });

    return {
      ok: true,
      asset: {
        id: savedId,
        url: `${MEDIA_URL_PREFIX}${savedId}`,
        category,
        mimeType: parsed.mimeType,
        originalFilename,
        sizeBytes: parsed.buffer.length,
        sha256: parsed.sha256,
        uploadedBy,
        createdAt: String(inserted?.created_at || nowIso),
        deduplicated: false,
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Unexpected database error storing image.',
    };
  }
}

export async function getImageFromDatabase(id: string): Promise<StoredMediaRecord | null> {
  if (!isValidMediaId(id)) return null;
  const normalizedId = id.trim().toLowerCase();
  const cached = getCachedMedia(normalizedId);
  if (cached) return cached;

  let data: { id: string; mime_type: string; data_base64: string; size_bytes: number; sha256?: string } | null = null;

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      const res = await pool.query(
        'SELECT id, mime_type, data_base64, size_bytes, sha256 FROM media_assets WHERE id = $1 LIMIT 1',
        [normalizedId],
      );
      data = res.rows[0] || null;
    } catch {
      return null;
    }
  } else if (isSupabaseConfigured()) {
    const client = getSupabaseServiceClient();
    if (!client) return null;
    try {
      const { data: row, error } = await client
        .from('media_assets')
        .select('id, mime_type, data_base64, size_bytes, sha256')
        .eq('id', normalizedId)
        .maybeSingle();
      if (error) return null;
      data = row;
    } catch {
      return null;
    }
  }

  if (!data || typeof data.data_base64 !== 'string') return null;

  const buffer = Buffer.from(data.data_base64, 'base64');
  let verifiedMime: AllowedImageMime | null = detectImageMimeFromMagicBytes(buffer);
  let safeBuffer: Buffer = buffer;
  if (!verifiedMime && data.mime_type === 'image/svg+xml') {
    const sanitized = sanitizeSvgIcon(buffer);
    if (!sanitized.ok) return null;
    verifiedMime = 'image/svg+xml';
    safeBuffer = Buffer.from(sanitized.buffer);
  }
  if (!verifiedMime || safeBuffer.length === 0) return null;

  const record: StoredMediaRecord = {
    id: normalizedId,
    mimeType: verifiedMime,
    buffer: safeBuffer,
    sizeBytes: Number(data.size_bytes || safeBuffer.length),
    sha256: String(data.sha256 || crypto.createHash('sha256').update(safeBuffer).digest('hex')),
  };
  cacheMedia(record);
  return record;
}

export async function listMediaAssets(category?: string, limit = 100): Promise<{
  ok: true;
  assets: StoredMediaMeta[];
} | { ok: false; status: number; error: string }> {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const validCat = category && (ALLOWED_MEDIA_CATEGORIES as readonly string[]).includes(category) ? category : null;

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      const res = validCat
        ? await pool.query(
            `SELECT id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at
             FROM media_assets WHERE category = $1 ORDER BY created_at DESC LIMIT $2`,
            [validCat, safeLimit],
          )
        : await pool.query(
            `SELECT id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at
             FROM media_assets ORDER BY created_at DESC LIMIT $1`,
            [safeLimit],
          );
      return {
        ok: true,
        assets: res.rows.map((row) => ({
          id: String(row.id).toLowerCase(),
          url: `${MEDIA_URL_PREFIX}${String(row.id).toLowerCase()}`,
          category: normalizeMediaCategory(row.category),
          mimeType: row.mime_type as AllowedImageMime,
          originalFilename: row.original_filename || undefined,
          sizeBytes: Number(row.size_bytes || 0),
          sha256: String(row.sha256 || ''),
          uploadedBy: String(row.uploaded_by || 'Admin'),
          createdAt: String(row.created_at || ''),
        })),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list database images.';
      if (isMissingMediaTableError(msg)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run database/aws-rds-schema.sql on AWS RDS.',
        };
      }
      return { ok: false, status: 500, error: msg };
    }
  }

  if (!isSupabaseConfigured()) {
    return { ok: true, assets: [] };
  }
  const client = getSupabaseServiceClient();
  if (!client) return { ok: false, status: 503, error: 'PostgreSQL client unavailable.' };

  try {
    let query = client
      .from('media_assets')
      .select('id, category, mime_type, original_filename, size_bytes, sha256, uploaded_by, created_at')
      .order('created_at', { ascending: false })
      .limit(safeLimit);

    if (validCat) {
      query = query.eq('category', validCat);
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingMediaTableError(error.message)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run the latest SQL migration in SQL Editor.',
        };
      }
      return { ok: false, status: 500, error: error.message };
    }

    const assets: StoredMediaMeta[] = (data || []).map((row) => ({
      id: String(row.id).toLowerCase(),
      url: `${MEDIA_URL_PREFIX}${String(row.id).toLowerCase()}`,
      category: normalizeMediaCategory(row.category),
      mimeType: row.mime_type as AllowedImageMime,
      originalFilename: row.original_filename || undefined,
      sizeBytes: Number(row.size_bytes || 0),
      sha256: String(row.sha256 || ''),
      uploadedBy: String(row.uploaded_by || 'Admin'),
      createdAt: String(row.created_at || ''),
    }));
    return { ok: true, assets };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Failed to list database images.',
    };
  }
}

export async function deleteImageFromDatabase(id: string): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!isValidMediaId(id)) {
    return { ok: false, status: 400, error: 'Invalid media ID.' };
  }
  const normalizedId = id.trim().toLowerCase();

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      await pool.query('DELETE FROM media_assets WHERE id = $1', [normalizedId]);
      clearMediaCache(normalizedId);
      return { ok: true, status: 200 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete image from database.';
      return { ok: false, status: 500, error: msg };
    }
  }

  if (!isSupabaseConfigured()) {
    return { ok: false, status: 503, error: 'PostgreSQL is not configured.' };
  }
  const client = getSupabaseServiceClient();
  if (!client) return { ok: false, status: 503, error: 'PostgreSQL client unavailable.' };

  try {
    const { error } = await client.from('media_assets').delete().eq('id', normalizedId);
    if (error) {
      if (isMissingMediaTableError(error.message)) {
        return {
          ok: false,
          status: 503,
          error: 'Database table "media_assets" is missing. Please run the latest SQL migration in SQL Editor.',
        };
      }
      return { ok: false, status: 500, error: error.message };
    }
    clearMediaCache(normalizedId);
    return { ok: true, status: 200 };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Failed to delete image from database.',
    };
  }
}

/**
 * Convenience helper for route handlers: if a caller submits a `data:image/...` URL directly,
 * persist it strictly into PostgreSQL `media_assets` and return its `/api/media/<uuid>` URL.
 * Non-data URLs (already `/api/media/...`, `/src/assets/...`, or `https://...`) pass through unchanged.
 */
export async function persistDataUrlIfNeeded(
  rawUrl: string | undefined,
  category: MediaCategory,
  uploadedBy: string,
): Promise<{ ok: true; url: string } | { ok: false; status: number; error: string }> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { ok: true, url: '' };
  if (!/^data:/i.test(trimmed)) return { ok: true, url: trimmed };
  const stored = await saveImageToDatabase({ dataUrl: trimmed, category, uploadedBy });
  if (!stored.ok) return stored;
  return { ok: true, url: stored.asset.url };
}

// ============================================================
// Access-Controlled Private Attachments (Chat PDFs/Images & Study Materials)
// Stored in PostgreSQL `private_attachments` (never exposed on public /api/media/*)
// with bounded in-memory fallback when running without Supabase configured.
// ============================================================

export type PrivateAttachmentScope = 'chat' | 'study_material' | 'announcement';

export interface PrivateAttachmentRecord {
  id: string;
  scope: PrivateAttachmentScope;
  ownerKey: string;
  courseId?: string;
  conversationId?: string;
  mimeType: string;
  originalFilename: string;
  sizeBytes: number;
  buffer: Buffer;
  sha256: string;
  createdAt: string;
}

const localPrivateAttachments = new Map<string, PrivateAttachmentRecord>();
const MAX_LOCAL_PRIVATE_ATTACHMENTS = 100;

function isAllowedPrivateMime(buffer: Buffer, _declaredMime: string): string | null {
  const imgMime = detectImageMimeFromMagicBytes(buffer);
  if (imgMime) return imgMime;
  // PDF magic bytes: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

export async function savePrivateAttachment(input: {
  dataUrl: string;
  scope: PrivateAttachmentScope;
  ownerKey: string;
  originalFilename?: string;
  courseId?: string;
  conversationId?: string;
}): Promise<
  | { ok: true; attachment: Omit<PrivateAttachmentRecord, 'buffer'> }
  | { ok: false; status: number; error: string }
> {
  const trimmed = (input.dataUrl || '').trim();
  const match = trimmed.match(DATA_ATTACHMENT_RE);
  if (!match) {
    return { ok: false, status: 400, error: 'Unsupported file format. Only PNG, JPEG, WebP, or PDF files are allowed.' };
  }
  const declaredMime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) {
    return { ok: false, status: 400, error: 'Uploaded file is empty.' };
  }
  if (buffer.length > MAX_PRIVATE_ATTACHMENT_BYTES) {
    return {
      ok: false,
      status: 400,
      error: `File must be ${(MAX_PRIVATE_ATTACHMENT_BYTES / 1_000_000).toFixed(0)} MB or smaller.`,
    };
  }
  const verifiedMime = isAllowedPrivateMime(buffer, declaredMime);
  if (!verifiedMime) {
    return {
      ok: false,
      status: 400,
      error: 'File content could not be verified as a valid PNG, JPEG, WebP image, or PDF document.',
    };
  }

  const id = crypto.randomUUID();
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const originalFilename = sanitizeFilename(input.originalFilename) || (verifiedMime === 'application/pdf' ? 'document.pdf' : 'attachment');
  const createdAt = new Date().toISOString();

  const record: PrivateAttachmentRecord = {
    id,
    scope: input.scope,
    ownerKey: input.ownerKey,
    courseId: input.courseId,
    conversationId: input.conversationId,
    mimeType: verifiedMime,
    originalFilename,
    sizeBytes: buffer.length,
    buffer,
    sha256,
    createdAt,
  };

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO private_attachments (id, scope, owner_key, course_id, conversation_id, mime_type, original_filename, size_bytes, data_base64, sha256, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          input.scope,
          input.ownerKey,
          isValidMediaId(input.courseId) ? input.courseId : null,
          isValidMediaId(input.conversationId) ? input.conversationId : null,
          verifiedMime,
          originalFilename,
          buffer.length,
          buffer.toString('base64'),
          sha256,
          createdAt,
        ],
      );
      const { buffer: _b, ...meta } = record;
      return { ok: true, attachment: meta };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/private_attachments/i.test(msg) && /(does not exist|42P01)/i.test(msg)) {
        console.warn('[privateAttachments] Table not yet migrated; caching in memory temporarily.');
      } else {
        return { ok: false, status: 500, error: `Failed to store attachment: ${msg}` };
      }
    }
  } else if (isSupabaseConfigured()) {
    const client = getSupabaseServiceClient();
    if (client) {
      const { error } = await client.from('private_attachments').insert({
        id,
        scope: input.scope,
        owner_key: input.ownerKey,
        course_id: isValidMediaId(input.courseId) ? input.courseId : null,
        conversation_id: isValidMediaId(input.conversationId) ? input.conversationId : null,
        mime_type: verifiedMime,
        original_filename: originalFilename,
        size_bytes: buffer.length,
        data_base64: buffer.toString('base64'),
        sha256,
        created_at: createdAt,
      });
      if (error) {
        if (/private_attachments/i.test(error.message) && /(does not exist|schema cache)/i.test(error.message)) {
          console.warn('[privateAttachments] Table not yet migrated; caching in memory temporarily.');
        } else {
          return { ok: false, status: 500, error: `Failed to store attachment: ${error.message}` };
        }
      } else {
        const { buffer: _b, ...meta } = record;
        return { ok: true, attachment: meta };
      }
    }
  }

  if (localPrivateAttachments.size >= MAX_LOCAL_PRIVATE_ATTACHMENTS) {
    const oldest = localPrivateAttachments.keys().next().value;
    if (oldest !== undefined) localPrivateAttachments.delete(oldest);
  }
  localPrivateAttachments.set(id, record);
  const { buffer: _b, ...meta } = record;
  return { ok: true, attachment: meta };
}

export async function getPrivateAttachment(id: string): Promise<PrivateAttachmentRecord | null> {
  if (!isValidMediaId(id)) return null;
  const normalizedId = id.trim().toLowerCase();
  const cached = localPrivateAttachments.get(normalizedId) || localPrivateAttachments.get(id);
  if (cached) return cached;

  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      const res = await pool.query(
        `SELECT id, scope, owner_key, course_id, conversation_id, mime_type, original_filename, size_bytes, data_base64, sha256, created_at
         FROM private_attachments WHERE id = $1 LIMIT 1`,
        [normalizedId],
      );
      const data = res.rows[0];
      if (!data || typeof data.data_base64 !== 'string') return null;
      const buffer = Buffer.from(data.data_base64, 'base64');
      return {
        id: String(data.id).toLowerCase(),
        scope: data.scope as PrivateAttachmentScope,
        ownerKey: String(data.owner_key || ''),
        courseId: data.course_id || undefined,
        conversationId: data.conversation_id || undefined,
        mimeType: String(data.mime_type || 'application/octet-stream'),
        originalFilename: String(data.original_filename || 'attachment'),
        sizeBytes: Number(data.size_bytes || buffer.length),
        buffer,
        sha256: String(data.sha256 || ''),
        createdAt: String(data.created_at || ''),
      };
    } catch {
      return null;
    }
  }

  if (!isSupabaseConfigured()) return null;
  const client = getSupabaseServiceClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('private_attachments')
      .select('id, scope, owner_key, course_id, conversation_id, mime_type, original_filename, size_bytes, data_base64, sha256, created_at')
      .eq('id', normalizedId)
      .maybeSingle();
    if (error || !data || typeof data.data_base64 !== 'string') return null;
    const buffer = Buffer.from(data.data_base64, 'base64');
    return {
      id: String(data.id).toLowerCase(),
      scope: data.scope as PrivateAttachmentScope,
      ownerKey: String(data.owner_key || ''),
      courseId: data.course_id || undefined,
      conversationId: data.conversation_id || undefined,
      mimeType: String(data.mime_type || 'application/octet-stream'),
      originalFilename: String(data.original_filename || 'attachment'),
      sizeBytes: Number(data.size_bytes || buffer.length),
      buffer,
      sha256: String(data.sha256 || ''),
      createdAt: String(data.created_at || ''),
    };
  } catch {
    return null;
  }
}

export async function deletePrivateAttachment(id: string): Promise<void> {
  if (!isValidMediaId(id)) return;
  localPrivateAttachments.delete(id);
  localPrivateAttachments.delete(id.toLowerCase());
  const pool = isAwsPostgresConfigured() ? getAwsPostgresPool() : null;
  if (pool) {
    try {
      await pool.query('DELETE FROM private_attachments WHERE id = $1', [id.toLowerCase()]);
    } catch {
      // Non-fatal cleanup
    }
    return;
  }
  if (!isSupabaseConfigured()) return;
  const client = getSupabaseServiceClient();
  if (!client) return;
  try {
    await client.from('private_attachments').delete().eq('id', id.toLowerCase());
  } catch {
    // Non-fatal cleanup
  }
}

