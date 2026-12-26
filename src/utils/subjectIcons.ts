/**
 * Catalog of all 19 uploaded Adyansh subject PNG icons.
 * Each icon uses crisp deep-navy outlines (#1b2e6e) with sky-cyan fills (#9beeff).
 * Because dark navy lines need strong luminance behind them in both light and dark modes,
 * every icon pairs with a soft luminous pastel tile (slightly toned down in dark mode to avoid glare).
 */

export interface SubjectIconPreset {
  id: string;
  label: string;
  path: string;
  bgLight: string;
  bgDark: string;
  borderLight: string;
  borderDark: string;
  keywords: string[];
}

/**
 * Single uniform pastel sky tile shared by all 19 Adyansh subject PNG icons.
 * Deep navy outlines (#1B2E6E) achieve >11:1 contrast on #E8F4FF in both light and dark themes.
 */
export const UNIFORM_SUBJECT_ICON_BG = '#E8F4FF';
export const UNIFORM_SUBJECT_ICON_BORDER = '#BBD9F8';

export const SUBJECT_PNG_ICONS: SubjectIconPreset[] = [
  {
    id: 'reasoning',
    label: 'Reasoning & Aptitude',
    path: '/assets/aistudio/ADYANSH_20261226_163348_0016_2f9adf0a.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['reasoning', 'logic', 'brain', 'aptitude', 'mental', 'intelligence'],
  },
  {
    id: 'polity',
    label: 'Polity & Governance',
    path: '/assets/aistudio/ADYANSH_20261226_163349_0017_16254a91.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['polity', 'constitution', 'governance', 'civics', 'ir', 'law'],
  },
  {
    id: 'history',
    label: 'History & Heritage',
    path: '/assets/aistudio/ADYANSH_20261226_163349_0018_c79cbb25.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['history', 'ancient', 'modern', 'medieval', 'scroll', 'heritage'],
  },
  {
    id: 'general',
    label: 'General Studies',
    path: '/assets/aistudio/ADYANSH_20261226_163349_0019_f4ccaa8f.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['general', 'study', 'pedagogy', 'stationery', 'notes', 'foundation'],
  },
  {
    id: 'odia',
    label: 'Odia Language',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0020_0a9bc26b.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['odia', 'oriya', 'language', 'grammar', 'literature'],
  },
  {
    id: 'geography',
    label: 'Geography',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0021_e1a5251c.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['geography', 'globe', 'earth', 'world', 'map', 'environment'],
  },
  {
    id: 'biology',
    label: 'Biology & Life Science',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0022_8e2c0dda.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['biology', 'heart', 'zoology', 'botany', 'medical', 'health'],
  },
  {
    id: 'hindi',
    label: 'Hindi Language',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0023_5452693d.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['hindi', 'devanagari', 'vyakaran', 'language'],
  },
  {
    id: 'arithmetic',
    label: 'Arithmetic',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0024_850a24ec.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['arithmetic', 'quant', 'number', 'operators', 'basic math'],
  },
  {
    id: 'economics',
    label: 'Economics & Finance',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0025_6c51581e.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['economics', 'economy', 'finance', 'banking', 'budget', 'commerce'],
  },
  {
    id: 'english',
    label: 'English',
    path: '/assets/aistudio/ADYANSH_20261226_163350_0026_e3debfd7.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['english', 'grammar', 'vocab', 'comprehension', 'eng'],
  },
  {
    id: 'mock-tests',
    label: 'MCQ Practice & Tests',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0027_30dd66c3.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['mcq', 'test', 'quiz', 'mock', 'practice', 'checklist'],
  },
  {
    id: 'mathematics',
    label: 'Mathematics & Algebra',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0028_f79814cc.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['math', 'mathematics', 'algebra', 'root', 'geometry'],
  },
  {
    id: 'calculus',
    label: 'Calculus & Graphs',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0029_991a0e22.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['calculus', 'function', 'integral', 'data interpretation', 'statistics'],
  },
  {
    id: 'physics',
    label: 'Physics',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0030_3c3268fc.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['physics', 'energy', 'mechanics', 'optics', 'motion', 'science'],
  },
  {
    id: 'computer',
    label: 'Computer & IT',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0031_f261a41b.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['computer', 'it', 'software', 'coding', 'digital', 'awareness'],
  },
  {
    id: 'chemistry',
    label: 'Chemistry',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0032_77d182c7.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['chemistry', 'lab', 'chemical', 'science', 'organic'],
  },
  {
    id: 'static-gk',
    label: 'Static GK & Updates',
    path: '/assets/aistudio/ADYANSH_20261226_163351_0033_e131ae46.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['gk', 'general knowledge', 'static', 'announcement', 'awareness'],
  },
  {
    id: 'current-affairs',
    label: 'Current Affairs',
    path: '/assets/aistudio/ADYANSH_20261226_163352_0034_df1f1495.png',
    bgLight: UNIFORM_SUBJECT_ICON_BG,
    bgDark: UNIFORM_SUBJECT_ICON_BG,
    borderLight: UNIFORM_SUBJECT_ICON_BORDER,
    borderDark: UNIFORM_SUBJECT_ICON_BORDER,
    keywords: ['current affairs', 'news', 'newspaper', 'daily', 'events'],
  },
];

export const DEFAULT_SUBJECT_ICON_PATH = SUBJECT_PNG_ICONS[3].path;

export function isSubjectPngPath(icon?: string | null): boolean {
  if (!icon) return false;
  return icon.startsWith('/assets/aistudio/') || icon.startsWith('/api/media/') || icon.startsWith('https://');
}

export function findSubjectIconPreset(icon?: string | null): SubjectIconPreset | undefined {
  if (!icon) return undefined;
  return SUBJECT_PNG_ICONS.find((p) => p.path === icon || p.id === icon);
}

/**
 * Matches a subject name to the most appropriate uploaded PNG icon preset (for smart defaults).
 */
export function suggestSubjectIconByName(name: string): SubjectIconPreset {
  const lower = (name || '').toLowerCase();
  const matchesKeyword = (kw: string): boolean => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(lower);
  };
  for (const preset of SUBJECT_PNG_ICONS) {
    if (preset.keywords.some(matchesKeyword)) {
      return preset;
    }
  }
  return SUBJECT_PNG_ICONS[3];
}
