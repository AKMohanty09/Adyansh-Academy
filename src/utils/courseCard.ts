export interface CourseHighlightMetric {
  key: 'subjects' | 'tests' | 'questions' | 'validity';
  value: string;
  label: string;
}

export interface CourseCoverTone {
  bgFrom: string;
  bgTo: string;
  accentHex: string;
  glowRgba: string;
  gridRgba: string;
}

export interface CourseBatchStatus {
  status: 'ongoing' | 'upcoming';
  label: 'Ongoing' | 'Upcoming';
  prefix: 'Started on' | 'Starts on';
  formattedDate: string;
  combinedLabel: string;
}

const COVER_TONES: CourseCoverTone[] = [
  {
    bgFrom: '#0B1D2C',
    bgTo: '#163147',
    accentHex: '#F5A623',
    glowRgba: 'rgba(245, 166, 35, 0.24)',
    gridRgba: 'rgba(255, 200, 128, 0.10)',
  },
  {
    bgFrom: '#0A1E2E',
    bgTo: '#133754',
    accentHex: '#38BDF8',
    glowRgba: 'rgba(56, 189, 248, 0.22)',
    gridRgba: 'rgba(175, 201, 234, 0.10)',
  },
  {
    bgFrom: '#092123',
    bgTo: '#123A3B',
    accentHex: '#34D399',
    glowRgba: 'rgba(52, 211, 153, 0.22)',
    gridRgba: 'rgba(110, 231, 183, 0.09)',
  },
  {
    bgFrom: '#17182E',
    bgTo: '#26294B',
    accentHex: '#FB923C',
    glowRgba: 'rgba(251, 146, 60, 0.22)',
    gridRgba: 'rgba(255, 194, 206, 0.09)',
  },
];

export function formatCoursePrice(isFree: boolean, priceInr: number): string {
  if (isFree || !Number.isFinite(priceInr) || priceInr <= 0) {
    return 'Free';
  }
  const rounded = Math.round(priceInr);
  const formatted = Number.isInteger(priceInr)
    ? rounded.toLocaleString('en-IN')
    : priceInr.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return `₹${formatted}`;
}

export function computeCourseDiscount(
  isFree: boolean,
  priceInr: number,
  originalPriceInr?: number,
): {
  sellingPrice: number;
  originalPrice: number | null;
  discountPercent: number;
  hasDiscount: boolean;
  savingsAmount: number;
} {
  const selling = isFree || !Number.isFinite(priceInr) || priceInr <= 0 ? 0 : Number(priceInr);
  const mrp =
    typeof originalPriceInr === 'number' && Number.isFinite(originalPriceInr) && originalPriceInr > 0
      ? Number(originalPriceInr)
      : null;

  if (selling === 0 || mrp === null || mrp <= selling) {
    return {
      sellingPrice: selling,
      originalPrice: null,
      discountPercent: 0,
      hasDiscount: false,
      savingsAmount: 0,
    };
  }

  const savingsAmount = Number((mrp - selling).toFixed(2));
  const rawPct = Math.round((savingsAmount / mrp) * 100);
  const discountPercent = Math.max(1, Math.min(99, rawPct));
  return {
    sellingPrice: selling,
    originalPrice: mrp,
    discountPercent,
    hasDiscount: true,
    savingsAmount,
  };
}

function getOrdinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

export function formatOrdinalShortDate(date: Date): string {
  const day = date.getDate();
  const month = date.toLocaleString('en-IN', { month: 'short' });
  const year = String(date.getFullYear()).slice(-2);
  return `${day}${getOrdinalSuffix(day)} ${month}'${year}`;
}

function parseLocalStartDate(src?: string): Date | null {
  if (!src) return null;
  const trimmed = src.trim();
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const year = Number(isoDateOnly[1]);
    const month = Number(isoDateOnly[2]) - 1;
    const day = Number(isoDateOnly[3]);
    const d = new Date(year, month, day);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const d = new Date(trimmed);
  return Number.isFinite(d.getTime()) ? d : null;
}

export function getCourseBatchStatus(
  startDate?: string,
  createdAt?: string,
  nowMs: number = Date.now(),
): CourseBatchStatus | null {
  const parsed = parseLocalStartDate(startDate) || parseLocalStartDate(createdAt);
  if (!parsed) return null;

  const startDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const now = new Date(nowMs);
  const todayDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  const isUpcoming = startDay > todayDay;
  const formattedDate = formatOrdinalShortDate(parsed);
  const status = isUpcoming ? 'upcoming' : 'ongoing';
  const label = isUpcoming ? 'Upcoming' : 'Ongoing';
  const prefix = isUpcoming ? 'Starts on' : 'Started on';

  return {
    status,
    label,
    prefix,
    formattedDate,
    combinedLabel: `${prefix} ${formattedDate}`,
  };
}

export function formatValidityLabel(validityDays: number, style: 'short' | 'full' = 'full'): string {
  const days = Math.max(1, Math.round(Number(validityDays) || 1));
  if (style === 'short') {
    return `${days}d Validity`;
  }
  return `${days} ${days === 1 ? 'Day' : 'Days'}`;
}

export function formatCourseStartLabel(startDate?: string, createdAt?: string): string | null {
  const parsed = parseLocalStartDate(startDate) || parseLocalStartDate(createdAt);
  if (!parsed) return null;
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatCourseEndDateLabel(endDate?: string): string | null {
  const parsed = parseLocalStartDate(endDate);
  if (!parsed) return null;
  return formatOrdinalShortDate(parsed);
}

export function normalizeCourseTeacherIds(
  teacherIds?: string[] | null,
  assignedTeacherId?: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(teacherIds)) {
    for (const raw of teacherIds) {
      const id = String(raw || '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  const fallback = String(assignedTeacherId || '').trim();
  if (fallback && !seen.has(fallback)) {
    out.push(fallback);
  }
  return out;
}

export function getCourseInitials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'AA';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
}

export function getCourseCoverTone(courseKey: string): CourseCoverTone {
  let hash = 2166136261;
  for (let i = 0; i < courseKey.length; i += 1) {
    hash ^= courseKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return COVER_TONES[(hash >>> 0) % COVER_TONES.length];
}

export function buildCourseHighlights(course: {
  validityDays: number;
  subjectCount: number;
  mcqSetCount?: number;
  questionCount?: number;
}): CourseHighlightMetric[] {
  const subjects = Math.max(0, course.subjectCount || 0);
  const tests = Math.max(0, course.mcqSetCount ?? 0);
  const questions = Math.max(0, course.questionCount ?? 0);
  const validityDays = Math.max(1, course.validityDays || 1);

  const thirdMetric: CourseHighlightMetric =
    questions > 0
      ? {
          key: 'questions',
          value: questions.toLocaleString('en-IN'),
          label: questions === 1 ? 'Question' : 'MCQs',
        }
      : {
          key: 'validity',
          value: `${validityDays}d`,
          label: 'Access',
        };

  return [
    {
      key: 'subjects',
      value: String(subjects),
      label: subjects === 1 ? 'Subject' : 'Subjects',
    },
    {
      key: 'tests',
      value: String(tests),
      label: tests === 1 ? 'Test Set' : 'Test Sets',
    },
    thirdMetric,
  ];
}
