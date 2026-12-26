/**
 * Intelligent icon dominant-color analyzer & theme-aware soft background generator.
 * Pure color-math helpers are decoupled from DOM/Canvas so they can be unit tested directly.
 */

export interface AnalyzedIconPalette {
  dominantHex: string;
  bgLight: string;
  bgDark: string;
  accentHex: string;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export const SOFT_CATEGORY_PALETTES: Array<{ label: string; bgLight: string; bgDark: string }> = [
  { label: 'Sky Mist', bgLight: '#E0F2FE', bgDark: '#CBE7F8' },
  { label: 'Periwinkle', bgLight: '#E0E7FF', bgDark: '#CDD7FA' },
  { label: 'Mint Frost', bgLight: '#DCFCE7', bgDark: '#C6F2D6' },
  { label: 'Warm Amber', bgLight: '#FEF3C7', bgDark: '#FBE6A2' },
  { label: 'Rose Blush', bgLight: '#FFE4E6', bgDark: '#FCD0D5' },
  { label: 'Soft Violet', bgLight: '#F3E8FF', bgDark: '#E4D2FA' },
  { label: 'Teal Breeze', bgLight: '#CCFBF1', bgDark: '#B5F0E3' },
  { label: 'Peach Cream', bgLight: '#FFEDD5', bgDark: '#FDDCBC' },
];

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function hexToRgb(hex: string): RgbColor | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return {
    r: parseInt(cleaned.slice(0, 2), 16),
    g: parseInt(cleaned.slice(2, 4), 16),
    b: parseInt(cleaned.slice(4, 6), 16),
  };
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToRgb({ h, s, l }: HslColor): RgbColor {
  const hn = ((h % 360) + 360) % 360;
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hn < 60) {
    rp = c; gp = x; bp = 0;
  } else if (hn < 120) {
    rp = x; gp = c; bp = 0;
  } else if (hn < 180) {
    rp = 0; gp = c; bp = x;
  } else if (hn < 240) {
    rp = 0; gp = x; bp = c;
  } else if (hn < 300) {
    rp = x; gp = 0; bp = c;
  } else {
    rp = c; gp = 0; bp = x;
  }

  return {
    r: Math.round((rp + m) * 255),
    g: Math.round((gp + m) * 255),
    b: Math.round((bp + m) * 255),
  };
}

export function relativeLuminance({ r, g, b }: RgbColor): number {
  const conv = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * conv(r) + 0.7152 * conv(g) + 0.0722 * conv(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return 1;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/**
 * Derives soft, premium, high-contrast light and dark theme background tints from a dominant RGB color.
 * For dark-ink icons, `bgDark` stays softly luminous (pastel) so dark outlines remain sharp on dark UIs.
 */
export function deriveComplementaryPalette(
  dominant: RgbColor,
  options?: { isDarkLineIcon?: boolean; seedIndex?: number },
): AnalyzedIconPalette {
  const hsl = rgbToHsl(dominant);
  const hasChroma = hsl.s >= 14;
  // Use a subtle hue shift if grayscale so categories remain visually distinct
  const baseHue = hasChroma ? hsl.h : ((options?.seedIndex ?? 0) * 47 + 205) % 360;
  const accentHsl: HslColor = {
    h: baseHue,
    s: clamp(hasChroma ? Math.max(48, hsl.s) : 52, 40, 82),
    l: clamp(hsl.l, 32, 52),
  };

  const bgLight = rgbToHex(
    hslToRgb({
      h: baseHue,
      s: clamp(hasChroma ? Math.min(72, Math.max(36, hsl.s * 0.8)) : 45, 28, 72),
      l: 92,
    }),
  );

  // If the icon has dark strokes/outlines, keep dark-theme tile softly luminous pastel for crisp contrast
  const bgDark = options?.isDarkLineIcon
    ? rgbToHex(
        hslToRgb({
          h: baseHue,
          s: clamp(hasChroma ? Math.min(62, Math.max(32, hsl.s * 0.72)) : 38, 26, 62),
          l: 86,
        }),
      )
    : rgbToHex(
        hslToRgb({
          h: baseHue,
          s: clamp(hasChroma ? Math.min(48, Math.max(24, hsl.s * 0.58)) : 28, 18, 48),
          l: 22,
        }),
      );

  return {
    dominantHex: rgbToHex(dominant),
    bgLight,
    bgDark,
    accentHex: rgbToHex(hslToRgb(accentHsl)),
  };
}

/**
 * Picks a distinguishable default palette for a new category based on existing count.
 */
export function pickDistinctCategoryPalette(existingCount: number): { bgLight: string; bgDark: string } {
  const entry = SOFT_CATEGORY_PALETTES[Math.abs(existingCount) % SOFT_CATEGORY_PALETTES.length];
  return { bgLight: entry.bgLight, bgDark: entry.bgDark };
}

/**
 * Extracts dominant chromatic color from an image Data URL / URL in the browser via Canvas.
 * Falls back gracefully to a curated distinct soft palette if image cannot be sampled.
 */
export async function analyzeImageDominantPalette(
  src: string,
  fallbackIndex = 0,
): Promise<AnalyzedIconPalette> {
  const fallback = pickDistinctCategoryPalette(fallbackIndex);
  if (typeof window === 'undefined' || !src) {
    return {
      dominantHex: fallback.bgLight,
      bgLight: fallback.bgLight,
      bgDark: fallback.bgDark,
      accentHex: '#3B82F6',
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            dominantHex: fallback.bgLight,
            bgLight: fallback.bgLight,
            bgDark: fallback.bgDark,
            accentHex: '#3B82F6',
          });
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // Bucket saturated pixels by hue (12 buckets of 30deg) to find the dominant vibrant color
        const buckets: Array<{ count: number; r: number; g: number; b: number }> = Array.from(
          { length: 12 },
          () => ({ count: 0, r: 0, g: 0, b: 0 }),
        );
        let darkPixels = 0;
        let visiblePixels = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 140) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          visiblePixels += 1;

          const lum = relativeLuminance({ r, g, b });
          if (lum < 0.22) darkPixels += 1;

          // Ignore near-white backgrounds and near-black outlines when selecting tint hue
          const hsl = rgbToHsl({ r, g, b });
          if (hsl.l > 94 || hsl.l < 14 || hsl.s < 15) continue;
          const idx = Math.floor(hsl.h / 30) % 12;
          buckets[idx].count += 1;
          buckets[idx].r += r;
          buckets[idx].g += g;
          buckets[idx].b += b;
        }

        const best = buckets.reduce((acc, b) => (b.count > acc.count ? b : acc), buckets[0]);
        const isDarkLineIcon = visiblePixels > 0 && darkPixels / visiblePixels > 0.14;

        if (best.count > 0) {
          const avg: RgbColor = {
            r: best.r / best.count,
            g: best.g / best.count,
            b: best.b / best.count,
          };
          resolve(deriveComplementaryPalette(avg, { isDarkLineIcon, seedIndex: fallbackIndex }));
          return;
        }

        resolve(
          deriveComplementaryPalette(hexToRgb(fallback.bgLight) || { r: 224, g: 242, b: 254 }, {
            isDarkLineIcon: true,
            seedIndex: fallbackIndex,
          }),
        );
      } catch {
        resolve({
          dominantHex: fallback.bgLight,
          bgLight: fallback.bgLight,
          bgDark: fallback.bgDark,
          accentHex: '#3B82F6',
        });
      }
    };
    img.onerror = () => {
      resolve({
        dominantHex: fallback.bgLight,
        bgLight: fallback.bgLight,
        bgDark: fallback.bgDark,
        accentHex: '#3B82F6',
      });
    };
    img.src = src;
  });
}
