/**
 * Unique theme-aware background palettes for teachers.
 * Guarantees each teacher gets a distinct, harmonious soft background in both light and dark themes.
 */

export interface TeacherPalette {
  id: string;
  label: string;
  bgLight: string;
  bgDark: string;
  borderLight: string;
  borderDark: string;
}

export const TEACHER_PALETTES: TeacherPalette[] = [
  { id: 'sky', label: 'Sky Mist', bgLight: '#EAF5FF', bgDark: '#132638', borderLight: '#BAE0FD', borderDark: '#234563' },
  { id: 'lavender', label: 'Soft Iris', bgLight: '#F1EEFF', bgDark: '#201B38', borderLight: '#D4CAFA', borderDark: '#3A3163' },
  { id: 'mint', label: 'Mint Leaf', bgLight: '#E8FBF2', bgDark: '#132B23', borderLight: '#B7EDD4', borderDark: '#235241' },
  { id: 'peach', label: 'Warm Apricot', bgLight: '#FFF2E6', bgDark: '#2F2015', borderLight: '#FBD2B0', borderDark: '#593A23' },
  { id: 'rose', label: 'Blush Rose', bgLight: '#FFF0F3', bgDark: '#311922', borderLight: '#FBC7D2', borderDark: '#5B2B3D' },
  { id: 'amber', label: 'Honey Cream', bgLight: '#FFF8E3', bgDark: '#2D2512', borderLight: '#F6E0A3', borderDark: '#544420' },
  { id: 'teal', label: 'Aqua Calm', bgLight: '#E6FAF8', bgDark: '#122A2B', borderLight: '#B2E9E4', borderDark: '#214E50' },
  { id: 'indigo', label: 'Periwinkle', bgLight: '#EDF1FF', bgDark: '#1A203A', borderLight: '#C5D1FB', borderDark: '#303C6A' },
  { id: 'lime', label: 'Sage Meadow', bgLight: '#F1FAE8', bgDark: '#1F2B17', borderLight: '#CDE9B3', borderDark: '#3B522A' },
  { id: 'violet', label: 'Orchid Tint', bgLight: '#F8EEFF', bgDark: '#2A1A36', borderLight: '#E5C6FA', borderDark: '#4D2F63' },
  { id: 'coral', label: 'Soft Coral', bgLight: '#FFF1EC', bgDark: '#311D18', borderLight: '#F8C9B8', borderDark: '#59342A' },
  { id: 'cyan', label: 'Glacier Blue', bgLight: '#E8F8FC', bgDark: '#132830', borderLight: '#B5E4F0', borderDark: '#244B5A' },
];

export function normalizeHexColor(value?: string | null): string {
  const trimmed = (value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : '';
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * Picks a unique palette not currently used by any existing teacher (cycling cleanly once all 12 are used).
 */
export function pickUniqueTeacherPalette(
  existingTeachers: Array<{ bgColor?: string | null; bgColorDark?: string | null }> = [],
  seedIndex = 0,
): { bgColor: string; bgColorDark: string } {
  const usageCounts = new Map<string, number>();
  for (const p of TEACHER_PALETTES) usageCounts.set(p.bgLight.toUpperCase(), 0);
  for (const t of existingTeachers) {
    const key = normalizeHexColor(t.bgColor);
    if (key && usageCounts.has(key)) {
      usageCounts.set(key, (usageCounts.get(key) || 0) + 1);
    }
  }

  let best = TEACHER_PALETTES[Math.abs(seedIndex) % TEACHER_PALETTES.length];
  let minCount = usageCounts.get(best.bgLight.toUpperCase()) ?? 0;

  for (let offset = 0; offset < TEACHER_PALETTES.length; offset += 1) {
    const candidate = TEACHER_PALETTES[(Math.abs(seedIndex) + offset) % TEACHER_PALETTES.length];
    const count = usageCounts.get(candidate.bgLight.toUpperCase()) ?? 0;
    if (count < minCount) {
      best = candidate;
      minCount = count;
    }
    if (minCount === 0) break;
  }

  return { bgColor: best.bgLight.toUpperCase(), bgColorDark: best.bgDark.toUpperCase() };
}

/**
 * Resolves a teacher's light & dark background colors (falling back deterministically by id/name).
 */
export function resolveTeacherColors(teacher: {
  id?: string;
  fullName?: string;
  bgColor?: string | null;
  bgColorDark?: string | null;
}): { bgLight: string; bgDark: string; borderLight: string; borderDark: string } {
  const normLight = normalizeHexColor(teacher.bgColor);
  const normDark = normalizeHexColor(teacher.bgColorDark);
  const matched = TEACHER_PALETTES.find((p) => p.bgLight.toUpperCase() === normLight);

  if (normLight && normDark) {
    return {
      bgLight: normLight,
      bgDark: normDark,
      borderLight: matched?.borderLight || normLight,
      borderDark: matched?.borderDark || normDark,
    };
  }

  const idx = hashSeed(`${teacher.id || ''}:${teacher.fullName || 'teacher'}`) % TEACHER_PALETTES.length;
  const fallback = TEACHER_PALETTES[idx];
  return {
    bgLight: normLight || fallback.bgLight,
    bgDark: normDark || fallback.bgDark,
    borderLight: matched?.borderLight || fallback.borderLight,
    borderDark: matched?.borderDark || fallback.borderDark,
  };
}
