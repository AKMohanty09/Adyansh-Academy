import type {
  Chapter,
  Course,
  McqSet,
  PaymentOrder,
  PracticeAttempt,
  Student,
  Subject,
} from '../shared/types.ts';
import { isVerifiedPaymentStatus } from './upiReconciliation.ts';

export interface DashboardTimeBucket {
  label: string;
  registrations: number;
  purchases: number;
  revenue: number;
  cbtAttempts: number;
  attempts: number;
  avgScore: number;
}

export interface CourseExamChartPoint {
  courseId: string;
  courseName: string;
  shortName: string;
  attempts: number;
  avgScore: number;
  examsCount: number;
}

export interface DashboardAnalyticsInput {
  courses: Course[];
  subjects: Subject[];
  chapters: Chapter[];
  mcqSets: McqSet[];
  students: Student[];
  payments: PaymentOrder[];
  practiceAttempts: PracticeAttempt[];
}

export interface DashboardAnalyticsOutput {
  charts: DashboardTimeBucket[];
  courseWiseCbt: CourseExamChartPoint[];
}

function truncateCourseLabel(name: string, maxLen = 14): string {
  const clean = name.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildDashboardAnalytics(
  db: DashboardAnalyticsInput,
  daysInput = 30,
  nowMs = Date.now(),
): DashboardAnalyticsOutput {
  const days = Math.min(365, Math.max(7, Math.round(Number(daysInput) || 30)));
  const cutoff = nowMs - days * 86_400_000;

  // Map curriculum chain: mcqSetId -> chapterId -> subjectId -> courseId
  const subjectCourseMap = new Map<string, string>();
  for (const sub of db.subjects) {
    subjectCourseMap.set(sub.id, sub.courseId);
  }
  const chapterCourseMap = new Map<string, string>();
  for (const ch of db.chapters) {
    const cid = subjectCourseMap.get(ch.subjectId);
    if (cid) chapterCourseMap.set(ch.id, cid);
  }
  const setCourseMap = new Map<string, string>();
  const setCountByCourse = new Map<string, number>();
  for (const set of db.mcqSets) {
    const cid = chapterCourseMap.get(set.chapterId);
    if (cid) {
      setCourseMap.set(set.id, cid);
      setCountByCourse.set(cid, (setCountByCourse.get(cid) || 0) + 1);
    }
  }

  const verifiedPayments = db.payments.filter((p) => isVerifiedPaymentStatus(p.status));
  const submittedCbt = db.practiceAttempts.filter((a) => a.status === 'submitted');

  const safeMs = (iso?: string | null): number => {
    if (!iso) return Number.NaN;
    const t = new Date(iso).getTime();
    return Number.isFinite(t) ? t : Number.NaN;
  };

  // 1. Time-series buckets (7 daily buckets for 7d, 6 even buckets for 30d/90d)
  const charts: DashboardTimeBucket[] = [];
  const numBuckets = days <= 7 ? 7 : days <= 14 ? days : 6;
  const bucketSizeMs = (days * 86_400_000) / numBuckets;

  for (let i = 0; i < numBuckets; i++) {
    const startMs = cutoff + i * bucketSizeMs;
    const endMs = i === numBuckets - 1 ? nowMs + 60_000 : startMs + bucketSizeMs;
    const label = new Date(Math.min(endMs, nowMs)).toLocaleDateString('en-IN', {
      month: 'short',
      day: 'numeric',
    });

    const registrations = db.students.filter((s) => {
      const t = safeMs(s.registeredAt);
      return t >= startMs && t < endMs;
    }).length;

    const pays = verifiedPayments.filter((p) => {
      const t = safeMs(p.verifiedAt || p.createdAt);
      return t >= startMs && t < endMs;
    });

    const cbtInBucket = submittedCbt.filter((a) => {
      const t = safeMs(a.submittedAt || a.startedAt);
      return t >= startMs && t < endMs;
    });

    const scoreSamples: number[] = [];
    for (const a of cbtInBucket) {
      if (a.result && Number.isFinite(a.result.percentage)) {
        scoreSamples.push(a.result.percentage);
      }
    }

    const avgScore =
      scoreSamples.length > 0
        ? Math.round(scoreSamples.reduce((acc, v) => acc + v, 0) / scoreSamples.length)
        : 0;

    const cbtAttempts = cbtInBucket.length;

    charts.push({
      label,
      registrations,
      purchases: pays.length,
      revenue: pays.reduce((acc, p) => acc + p.expectedAmount, 0),
      cbtAttempts,
      attempts: cbtAttempts,
      avgScore,
    });
  }

  // 2. Course-Wise CBT Exam Graph (filtered to active days window)
  const visibleCourses = [...db.courses]
    .filter((c) => c.status !== 'archived')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const cbtStatsByCourse = new Map<string, { attempts: number; scoreSum: number; scoredCount: number }>();
  for (const a of submittedCbt) {
    const t = new Date(a.submittedAt || a.startedAt).getTime();
    if (t < cutoff) continue;
    const cid = setCourseMap.get(a.mcqSetId);
    if (!cid) continue;
    const prev = cbtStatsByCourse.get(cid) || { attempts: 0, scoreSum: 0, scoredCount: 0 };
    prev.attempts += 1;
    if (a.result && Number.isFinite(a.result.percentage)) {
      prev.scoreSum += a.result.percentage;
      prev.scoredCount += 1;
    }
    cbtStatsByCourse.set(cid, prev);
  }

  const courseWiseCbt: CourseExamChartPoint[] = visibleCourses.map((c) => {
    const agg = cbtStatsByCourse.get(c.id) || { attempts: 0, scoreSum: 0, scoredCount: 0 };
    return {
      courseId: c.id,
      courseName: c.name,
      shortName: truncateCourseLabel(c.name),
      attempts: agg.attempts,
      avgScore: agg.scoredCount > 0 ? Math.round(agg.scoreSum / agg.scoredCount) : 0,
      examsCount: setCountByCourse.get(c.id) || 0,
    };
  });

  return {
    charts,
    courseWiseCbt,
  };
}
