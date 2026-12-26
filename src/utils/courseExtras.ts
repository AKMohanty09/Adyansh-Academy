import {
  clamp,
  contrastRatio,
  hexToRgb,
  hslToRgb,
  rgbToHex,
  rgbToHsl,
} from './iconColorAnalyzer.ts';

/**
 * Pure helpers for course "Course is For" formatting, FAQ sanitization,
 * and Student Goal Selection category partitioning.
 */

export interface CourseFaqDraft {
  id: string;
  question: string;
  answer: string;
}

export function normalizeCourseIsFor(raw?: string | null): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 80);
}

export function sanitizeCourseFaqs(raw: unknown): CourseFaqDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: CourseFaqDraft[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const question = String(item.question || '').trim().slice(0, 280);
    const answer = String(item.answer || '').trim().slice(0, 2000);
    if (!question || !answer) continue;
    const id = String(item.id || `faq_${i + 1}`).trim().slice(0, 64) || `faq_${i + 1}`;
    out.push({ id, question, answer });
    if (out.length >= 30) break;
  }
  return out;
}

export interface GoalCategoryLike {
  id: string;
  name: string;
  isActive: boolean;
  isPopular?: boolean;
  sortOrder: number;
}

export interface GoalSubcategoryLike {
  id: string;
  categoryId: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export function partitionCategoriesByPopular<
  C extends GoalCategoryLike,
  S extends GoalSubcategoryLike,
>(categories: C[], subcategories: S[], searchQuery: string): {
  popular: C[];
  allExams: C[];
  matchedSubcategoryIdsByCategory: Record<string, S[]>;
} {
  const q = searchQuery.trim().toLowerCase();
  const activeSubsByCat: Record<string, S[]> = {};
  for (const sc of subcategories) {
    if (!sc.isActive) continue;
    if (!activeSubsByCat[sc.categoryId]) activeSubsByCat[sc.categoryId] = [];
    activeSubsByCat[sc.categoryId].push(sc);
  }
  for (const list of Object.values(activeSubsByCat)) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const activeCats = categories
    .filter((c) => c.isActive)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const visible = q
    ? activeCats.filter((c) => {
        if (c.name.toLowerCase().includes(q)) return true;
        const subs = activeSubsByCat[c.id] || [];
        return subs.some((sc) => sc.name.toLowerCase().includes(q));
      })
    : activeCats;

  const popular: C[] = [];
  const allExams: C[] = [];
  for (const cat of visible) {
    if (cat.isPopular) {
      popular.push(cat);
    } else {
      allExams.push(cat);
    }
  }

  return { popular, allExams, matchedSubcategoryIdsByCategory: activeSubsByCat };
}

export interface PopularCardTheme {
  bg: string;
  border: string;
  startHex: string;
  endHex: string;
}

const POPULAR_CARD_FALLBACKS: Array<{ startHex: string; endHex: string; border: string }> = [
  { startHex: '#1E54B7', endHex: '#154090', border: '#2D6CDF' },
  { startHex: '#0D7A43', endHex: '#095C32', border: '#149B57' },
  { startHex: '#945900', endHex: '#704200', border: '#BA7100' },
  { startHex: '#B83A14', endHex: '#8F2B0D', border: '#D94B1F' },
  { startHex: '#6236A8', endHex: '#492682', border: '#7D4AD1' },
  { startHex: '#0B7285', endHex: '#085463', border: '#1094AC' },
];

export interface PopularCategoryColorInput {
  bgColor?: string | null;
  bgColorDark?: string | null;
  name?: string | null;
}

/**
 * Generates vivid, high-contrast complementary card gradients for Popular Exams tiles
 * directly from each category's icon background color (`bgColor` / `bgColorDark`),
 * guaranteeing crisp >= 4.8:1 white text contrast across every hue.
 */
export function getPopularExamCardTheme(
  categoryOrIndex: PopularCategoryColorInput | number,
  fallbackIndex = 0,
): PopularCardTheme {
  if (typeof categoryOrIndex === 'number') {
    const fb = POPULAR_CARD_FALLBACKS[Math.abs(categoryOrIndex) % POPULAR_CARD_FALLBACKS.length];
    return {
      bg: `linear-gradient(135deg, ${fb.startHex} 0%, ${fb.endHex} 100%)`,
      border: fb.border,
      startHex: fb.startHex,
      endHex: fb.endHex,
    };
  }

  const candidateHexes = [categoryOrIndex.bgColor, categoryOrIndex.bgColorDark];
  for (const hex of candidateHexes) {
    if (!hex) continue;
    const rgb = hexToRgb(hex);
    if (!rgb) continue;
    const hsl = rgbToHsl(rgb);
    if (hsl.s < 10 || hsl.l <= 2 || hsl.l >= 99) continue;

    const hue = hsl.h;
    const sat = clamp(Math.max(58, Math.round(hsl.s * 0.86)), 56, 82);

    let startL = 35;
    let startHex = rgbToHex(hslToRgb({ h: hue, s: sat, l: startL }));
    while (startL > 16 && contrastRatio('#FFFFFF', startHex) < 4.8) {
      startL -= 2;
      startHex = rgbToHex(hslToRgb({ h: hue, s: sat, l: startL }));
    }

    const endL = clamp(startL - 8, 12, 28);
    const endHex = rgbToHex(
      hslToRgb({
        h: (hue + 4) % 360,
        s: clamp(sat + 4, 58, 86),
        l: endL,
      }),
    );

    const border = rgbToHex(
      hslToRgb({
        h: hue,
        s: clamp(sat + 2, 54, 84),
        l: clamp(startL + 11, 30, 52),
      }),
    );

    return {
      bg: `linear-gradient(135deg, ${startHex} 0%, ${endHex} 100%)`,
      border,
      startHex,
      endHex,
    };
  }

  const fb = POPULAR_CARD_FALLBACKS[Math.abs(fallbackIndex) % POPULAR_CARD_FALLBACKS.length];
  return {
    bg: `linear-gradient(135deg, ${fb.startHex} 0%, ${fb.endHex} 100%)`,
    border: fb.border,
    startHex: fb.startHex,
    endHex: fb.endHex,
  };
}
