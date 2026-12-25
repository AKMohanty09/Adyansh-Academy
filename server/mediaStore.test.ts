import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  detectImageMimeFromMagicBytes,
  extractMediaIdFromUrl,
  isMediaApiUrl,
  isValidMediaId,
  MAX_IMAGE_BYTES,
  normalizeMediaCategory,
  parseImageDataUrl,
  sanitizeFilename,
} from './mediaStore.js';
import { hasPermission, inferAdminPermission } from './rbac.js';

// Minimal valid magic-byte headers (>= 12 bytes)
const PNG_BUF = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BUF = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const WEBP_BUF = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const SVG_BUF = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test('detectImageMimeFromMagicBytes accepts PNG/JPEG/WebP and rejects SVG/HTML/arbitrary bytes', () => {
  assert.equal(detectImageMimeFromMagicBytes(PNG_BUF), 'image/png');
  assert.equal(detectImageMimeFromMagicBytes(JPEG_BUF), 'image/jpeg');
  assert.equal(detectImageMimeFromMagicBytes(WEBP_BUF), 'image/webp');
  assert.equal(detectImageMimeFromMagicBytes(SVG_BUF), null);
  assert.equal(detectImageMimeFromMagicBytes(Buffer.from('not an image at all')), null);
  assert.equal(detectImageMimeFromMagicBytes(Buffer.from([0x89, 0x50])), null);
});

test('parseImageDataUrl validates headers, rejects SVG and disguised scripts, and computes sha256', () => {
  const pngUrl = `data:image/png;base64,${PNG_BUF.toString('base64')}`;
  const parsed = parseImageDataUrl(pngUrl);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.mimeType, 'image/png');
    assert.equal(parsed.sha256, crypto.createHash('sha256').update(PNG_BUF).digest('hex'));
  }

  // Reject SVG data URLs
  const svgUrl = `data:image/svg+xml;base64,${SVG_BUF.toString('base64')}`;
  assert.equal(parseImageDataUrl(svgUrl).ok, false);

  // Reject disguised HTML/SVG masquerading as image/png
  const spoofed = `data:image/png;base64,${SVG_BUF.toString('base64')}`;
  assert.equal(parseImageDataUrl(spoofed).ok, false);

  // Reject oversized images
  const bigBuf = Buffer.concat([PNG_BUF, Buffer.alloc(MAX_IMAGE_BYTES + 10)]);
  const bigUrl = `data:image/png;base64,${bigBuf.toString('base64')}`;
  assert.equal(parseImageDataUrl(bigUrl).ok, false);
});

test('media URL and ID helpers parse valid UUID paths and reject traversal', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  assert.equal(isValidMediaId(id), true);
  assert.equal(isValidMediaId('../etc/passwd'), false);
  assert.equal(isMediaApiUrl(`/api/media/${id}`), true);
  assert.equal(isMediaApiUrl(`/api/media/${id}?x=1`), false);
  assert.equal(extractMediaIdFromUrl(`/api/media/${id}`), id);
  assert.equal(extractMediaIdFromUrl(`https://example.com/api/media/${id}`), id);
  assert.equal(extractMediaIdFromUrl('https://example.com/other/image.png'), null);
});

test('filename sanitization and category normalization are strict', () => {
  assert.equal(sanitizeFilename('../../evil\r\n<script>.png'), '____evil_script.png');
  assert.equal(normalizeMediaCategory('course_thumbnail'), 'course_thumbnail');
  assert.equal(normalizeMediaCategory('brand_logo'), 'brand_logo');
  assert.equal(normalizeMediaCategory('unknown_cat'), 'general');
});

test('RBAC allows authorized roles to upload media while restricting Finance Viewer', () => {
  assert.equal(inferAdminPermission('POST', '/media/upload'), 'media:write');
  assert.equal(inferAdminPermission('GET', '/media'), 'media:read');
  assert.equal(inferAdminPermission('DELETE', '/media/123'), 'media:write');

  assert.equal(hasPermission('Super Admin', 'media:write'), true);
  assert.equal(hasPermission('Content Manager', 'media:write'), true);
  assert.equal(hasPermission('Support Agent', 'media:write'), true);
  assert.equal(hasPermission('Finance Viewer', 'media:write'), false);
  assert.equal(hasPermission('Finance Viewer', 'media:read'), true);
});
