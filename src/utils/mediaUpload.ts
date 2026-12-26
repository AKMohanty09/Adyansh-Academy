import { adminApi } from '../lib/api';

export type MediaUploadCategory =
  | 'course_thumbnail'
  | 'category_icon'
  | 'teacher_avatar'
  | 'group_photo'
  | 'group_message'
  | 'announcement'
  | 'brand_logo'
  | 'avatar'
  | 'general';

export interface UploadImageOptions {
  category: MediaUploadCategory;
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  outputMime?: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface UploadedImageResult {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  deduplicated?: boolean;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function resizeFileToDataUrl(
  file: File,
  opts: { maxWidth: number; maxHeight: number; quality: number; outputMime: 'image/jpeg' | 'image/png' | 'image/webp' },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file. Please select a PNG, JPG, or WebP image.'));
      img.onload = () => {
        const w = img.width || 800;
        const h = img.height || 600;
        const ratio = Math.min(opts.maxWidth / w, opts.maxHeight / h, 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * ratio));
        canvas.height = Math.max(1, Math.round(h * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas is unavailable in this browser.'));
          return;
        }
        if (opts.outputMime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        let output =
          opts.outputMime === 'image/png'
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL(opts.outputMime, opts.quality);

        // Adaptive compression so high-res photos fit comfortably inside the 1.5 MB database cap
        if (output.length > 1_800_000 && opts.outputMime !== 'image/png') {
          output = canvas.toDataURL('image/jpeg', 0.65);
        }
        if (output.length > 2_000_000) {
          reject(new Error('Compressed image is still too large (max 1.5 MB). Please choose a smaller image.'));
          return;
        }
        resolve(output);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes an image file in the browser and uploads it directly into the
 * PostgreSQL `media_assets` table. Returns the lightweight `/api/media/<id>` URL.
 * SVG files are passed through untouched only for `category_icon` so the server can sanitize them.
 */
export async function uploadImageFileToDatabase(
  file: File,
  opts: UploadImageOptions,
): Promise<UploadedImageResult> {
  const isSvg =
    file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

  if (isSvg) {
    if (opts.category !== 'category_icon') {
      throw new Error('SVG upload is only supported for category icons.');
    }
    if (file.size > 512 * 1024) {
      throw new Error('SVG icon must be 512 KB or smaller.');
    }
  } else if (!file.type.startsWith('image/')) {
    throw new Error('Please select a PNG, JPG, or WebP image file.');
  }

  const dataUrl = isSvg
    ? await readFileAsDataUrl(file)
    : await resizeFileToDataUrl(file, {
        maxWidth: opts.maxWidth ?? 960,
        maxHeight: opts.maxHeight ?? 960,
        quality: opts.quality ?? 0.82,
        outputMime: opts.outputMime ?? 'image/jpeg',
      });

  const res = await adminApi.post<{
    ok: boolean;
    url: string;
    asset: {
      id: string;
      url: string;
      mimeType: string;
      sizeBytes: number;
      deduplicated?: boolean;
    };
  }>('/api/admin/media/upload', {
    dataUrl,
    category: opts.category,
    filename: file.name,
  });

  return {
    id: res.asset.id,
    url: res.asset.url || res.url,
    mimeType: res.asset.mimeType,
    sizeBytes: res.asset.sizeBytes,
    deduplicated: res.asset.deduplicated,
  };
}
