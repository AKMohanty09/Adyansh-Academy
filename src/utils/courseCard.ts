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

export function formatCourseStartLabel(startDate?: string, createdAt?: string): string | null {
  const src = startDate || createdAt;
  if (!src) return null;
  const ms = new Date(src).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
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
