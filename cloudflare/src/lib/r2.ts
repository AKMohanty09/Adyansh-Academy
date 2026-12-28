import { generateId } from './crypto.ts';

export type MediaCategory =
  | 'student_avatar'
  | 'teacher_avatar'
  | 'course_thumbnail'
  | 'category_icon'
  | 'question_image'
  | 'study_material'
  | 'announcement'
  | 'brand_logo'
  | 'document';

const ALLOWED_MIME_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

const MAX_UPLOAD_BYTES_BY_CATEGORY: Record<MediaCategory, number> = {
  student_avatar: 3 * 1024 * 1024,
  teacher_avatar: 3 * 1024 * 1024,
  course_thumbnail: 5 * 1024 * 1024,
  category_icon: 2 * 1024 * 1024,
  question_image: 4 * 1024 * 1024,
  brand_logo: 2 * 1024 * 1024,
  announcement: 5 * 1024 * 1024,
  study_material: 25 * 1024 * 1024,
  document: 15 * 1024 * 1024,
};

function sanitizeSegment(input: string, fallback: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

/**
 * Generates a traversal-safe private R2 object key. Never uses raw user filenames.
 */
export function buildR2ObjectKey(
  category: MediaCategory,
  mimeType: string,
  courseId?: string | null,
): string | null {
  const ext = ALLOWED_MIME_EXT[mimeType.toLowerCase()];
  if (!ext) return null;
  const scope = courseId ? sanitizeSegment(courseId, 'general') : 'global';
  const fileId = generateId('obj');
  return `${category}/${scope}/${fileId}.${ext}`;
}

export function isValidR2Key(key: string): boolean {
  if (!key || key.length > 260) return false;
  if (key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('\0')) return false;
  return /^[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(key);
}

export function getMaxUploadBytes(category: MediaCategory): number {
  return MAX_UPLOAD_BYTES_BY_CATEGORY[category] ?? 5 * 1024 * 1024;
}

export function validateMimeType(mimeType: string): boolean {
  return Object.prototype.hasOwnProperty.call(ALLOWED_MIME_EXT, mimeType.toLowerCase());
}

/**
 * Minimal magic-byte signature verification so disguised executables cannot bypass MIME checks.
 */
export function verifyMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (bytes.length < 4) return false;
  const m = mimeType.toLowerCase();
  if (m === 'application/pdf') {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  }
  if (m === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (m === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (m === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // WEBP
    );
  }
  if (m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04; // ZIP/OOXML
  }
  return false;
}
