import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  deleteLocalMediaIndex,
  ensureLocalStorageDirs,
  LOCAL_MEDIA_DIR,
  LOCAL_PRIVATE_DIR,
  upsertLocalMediaIndex,
} from './localD1.ts';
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

const localMediaAssets = new Map<string, StoredMediaMeta>();
const localMediaBySha = new Map<string, string>();
const MEDIA_META_FILE = path.join(LOCAL_MEDIA_DIR, 'index.json');
let mediaIndexLoaded = false;

function loadMediaIndexOnce(): void {
  if (mediaIndexLoaded) return;
  mediaIndexLoaded = true;
  ensureLocalStorageDirs();
  try {
    if (fs.existsSync(MEDIA_META_FILE)) {
      const items = JSON.parse(fs.readFileSync(MEDIA_META_FILE, 'utf8')) as StoredMediaMeta[];
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item && isValidMediaId(item.id)) {
            localMediaAssets.set(item.id.toLowerCase(), item);
            if (item.sha256) localMediaBySha.set(item.sha256, item.id.toLowerCase());
          }
        }
      }
    }
  } catch {
    // start with empty index if unreadable
  }
}

function saveMediaIndex(): void {
  ensureLocalStorageDirs();
  try {
    const tmp = `${MEDIA_META_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(localMediaAssets.values()), null, 2), 'utf8');
    fs.renameSync(tmp, MEDIA_META_FILE);
  } catch {
    // non-fatal
  }
}

function mediaBlobPath(id: string): string {
  return path.join(LOCAL_MEDIA_DIR, `${id}.bin`);
}

function privateBlobPath(id: string): string {
  return path.join(LOCAL_PRIVATE_DIR, `${id}.bin`);
}

function privateMetaPath(id: string): string {
  return path.join(LOCAL_PRIVATE_DIR, `${id}.json`);
}

/**
 * Stores a validated image persistently on local disk (`data/media/`) and indexes it in SQLite `media_objects`.
 * Production deployments store all files privately in Cloudflare R2.
 */
export async function saveImageToDatabase(input: {
  dataUrl: string;
  category?: string;
  originalFilename?: string;
  uploadedBy?: string;
}): Promise<{ ok: true; asset: StoredMediaMeta } | { ok: false; status: number; error: string }> {
  loadMediaIndexOnce();
  const category = normalizeMediaCategory(input.category);
  const allowSvg = category === 'category_icon';
  const parsed = parseImageDataUrl(input.dataUrl, { allowSvg });
  if (!parsed.ok) {
    return { ok: false, status: 400, error: parsed.error };
  }

  const originalFilename = sanitizeFilename(input.originalFilename);
  const uploadedBy = (input.uploadedBy || 'Admin').trim().slice(0, 80) || 'Admin';

  const existingId = localMediaBySha.get(parsed.sha256);
  const existing = existingId ? localMediaAssets.get(existingId) : undefined;
  if (existing && fs.existsSync(mediaBlobPath(existing.id))) {
    cacheMedia({
      id: existing.id,
      mimeType: existing.mimeType,
      buffer: parsed.buffer,
      sizeBytes: existing.sizeBytes,
      sha256: existing.sha256,
    });
    return { ok: true, asset: { ...existing, deduplicated: true } };
  }

  const id = crypto.randomUUID().toLowerCase();
  const nowIso = new Date().toISOString();
  ensureLocalStorageDirs();
  fs.writeFileSync(mediaBlobPath(id), parsed.buffer);

  const meta: StoredMediaMeta = {
    id,
    url: `${MEDIA_URL_PREFIX}${id}`,
    category,
    mimeType: parsed.mimeType,
    originalFilename,
    sizeBytes: parsed.buffer.length,
    sha256: parsed.sha256,
    uploadedBy,
    createdAt: nowIso,
  };
  localMediaAssets.set(id, meta);
  localMediaBySha.set(parsed.sha256, id);
  saveMediaIndex();
  upsertLocalMediaIndex({
    id,
    r2Key: `media/${category}/${id}`,
    category,
    originalFilename: originalFilename || `${id}.bin`,
    mimeType: parsed.mimeType,
    sizeBytes: parsed.buffer.length,
    isPublic: true,
  });
  cacheMedia({
    id,
    mimeType: parsed.mimeType,
    buffer: parsed.buffer,
    sizeBytes: parsed.buffer.length,
    sha256: parsed.sha256,
  });

  return { ok: true, asset: { ...meta, deduplicated: false } };
}

export async function getImageFromDatabase(id: string): Promise<StoredMediaRecord | null> {
  if (!isValidMediaId(id)) return null;
  loadMediaIndexOnce();
  const normalizedId = id.trim().toLowerCase();
  const cached = getCachedMedia(normalizedId);
  if (cached) return cached;

  const meta = localMediaAssets.get(normalizedId);
  const blobFile = mediaBlobPath(normalizedId);
  if (!meta || !fs.existsSync(blobFile)) return null;

  try {
    const buffer = fs.readFileSync(blobFile);
    const record: StoredMediaRecord = {
      id: normalizedId,
      mimeType: meta.mimeType,
      buffer,
      sizeBytes: buffer.length,
      sha256: meta.sha256,
    };
    cacheMedia(record);
    return record;
  } catch {
    return null;
  }
}

export async function listMediaAssets(category?: string, limit = 100): Promise<{
  ok: true;
  assets: StoredMediaMeta[];
} | { ok: false; status: number; error: string }> {
  loadMediaIndexOnce();
  const safeLimit = Math.max(1, Math.min(200, limit));
  const validCat = category && (ALLOWED_MEDIA_CATEGORIES as readonly string[]).includes(category) ? category : null;

  const assets = Array.from(localMediaAssets.values())
    .filter((item) => !validCat || item.category === validCat)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, safeLimit);

  return { ok: true, assets };
}

export async function deleteImageFromDatabase(id: string): Promise<{ ok: boolean; status: number; error?: string }> {
  if (!isValidMediaId(id)) {
    return { ok: false, status: 400, error: 'Invalid media ID.' };
  }
  loadMediaIndexOnce();
  const normalizedId = id.trim().toLowerCase();
  const existing = localMediaAssets.get(normalizedId);
  if (existing) {
    localMediaBySha.delete(existing.sha256);
    localMediaAssets.delete(normalizedId);
    saveMediaIndex();
  }
  deleteLocalMediaIndex(normalizedId);
  try {
    const blobFile = mediaBlobPath(normalizedId);
    if (fs.existsSync(blobFile)) fs.unlinkSync(blobFile);
  } catch {
    // non-fatal
  }
  clearMediaCache(normalizedId);
  return { ok: true, status: 200 };
}

/**
 * Convenience helper for route handlers: if a caller submits a `data:image/...` URL directly,
 * persist it in the media store and return its `/api/media/<uuid>` URL.
 * Non-data URLs pass through unchanged.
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
// Bounded in-memory preview store; Cloudflare R2 handles production storage.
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

  ensureLocalStorageDirs();
  const { buffer: _b, ...meta } = record;
  try {
    fs.writeFileSync(privateBlobPath(id.toLowerCase()), buffer);
    fs.writeFileSync(privateMetaPath(id.toLowerCase()), JSON.stringify(meta, null, 2), 'utf8');
    upsertLocalMediaIndex({
      id: id.toLowerCase(),
      r2Key: `private/${input.scope}/${id.toLowerCase()}`,
      category: input.scope === 'study_material' ? 'study_material' : 'announcement',
      originalFilename,
      mimeType: verifiedMime,
      sizeBytes: buffer.length,
      isPublic: false,
    });
  } catch {
    // keep in memory if disk write fails
  }
  if (localPrivateAttachments.size >= MAX_LOCAL_PRIVATE_ATTACHMENTS) {
    const oldest = localPrivateAttachments.keys().next().value;
    if (oldest !== undefined) localPrivateAttachments.delete(oldest);
  }
  localPrivateAttachments.set(id.toLowerCase(), record);
  return { ok: true, attachment: meta };
}

export async function getPrivateAttachment(id: string): Promise<PrivateAttachmentRecord | null> {
  if (!isValidMediaId(id)) return null;
  const normalizedId = id.trim().toLowerCase();
  const cached = localPrivateAttachments.get(normalizedId) || localPrivateAttachments.get(id);
  if (cached) return cached;

  const metaFile = privateMetaPath(normalizedId);
  const blobFile = privateBlobPath(normalizedId);
  if (!fs.existsSync(metaFile) || !fs.existsSync(blobFile)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Omit<PrivateAttachmentRecord, 'buffer'>;
    const buffer = fs.readFileSync(blobFile);
    const rec: PrivateAttachmentRecord = { ...meta, buffer };
    localPrivateAttachments.set(normalizedId, rec);
    return rec;
  } catch {
    return null;
  }
}

export async function deletePrivateAttachment(id: string): Promise<void> {
  if (!isValidMediaId(id)) return;
  const normalizedId = id.trim().toLowerCase();
  localPrivateAttachments.delete(id);
  localPrivateAttachments.delete(normalizedId);
  deleteLocalMediaIndex(normalizedId);
  try {
    if (fs.existsSync(privateBlobPath(normalizedId))) fs.unlinkSync(privateBlobPath(normalizedId));
    if (fs.existsSync(privateMetaPath(normalizedId))) fs.unlinkSync(privateMetaPath(normalizedId));
  } catch {
    // non-fatal
  }
}

