import { store } from './store.ts';
import { signAvatarSignature } from './security.ts';
import {
  computeAverageResponseTimeSeconds,
  rankMcqLeaderboard,
  round1,
  round2,
} from '../src/utils/examEngine.ts';
import type { McqLeaderboardEntry, McqLeaderboardPayload, PracticeAttempt } from '../src/shared/types.ts';

export function buildStudentAvatarProxyUrl(studentId: string): string {
  return `/api/public/student-avatar/${encodeURIComponent(studentId)}?sig=${encodeURIComponent(signAvatarSignature(studentId))}`;
}

export function isMcqSetResultAccessibleToStudent(mcqSet: {
  status: string;
  availableFrom?: string;
}): { accessible: boolean; reason?: string } {
  if (mcqSet.status !== 'published') {
    return { accessible: false, reason: 'This MCQ set leaderboard is not published yet.' };
  }
  if (mcqSet.availableFrom) {
    const startMs = new Date(mcqSet.availableFrom).getTime();
    if (Number.isFinite(startMs) && Date.now() < startMs) {
      return { accessible: false, reason: 'Results and leaderboard will open according to schedule.' };
    }
  }
  return { accessible: true };
}

/**
 * Shared server-side leaderboard builder used by BOTH Student Mini App and Admin Panel.
 * Guarantees:
 * - Strictly 1 entry per student (earliest submitted official attempt; prevents duplicate participation entries)
 * - Uses verified student.id -> Telegram ID signed avatar proxy (never matches by display name)
 * - Calculates accuracy among attempted questions & average response time excluding unanswered questions
 * - Ranks by: 1) higher secured marks, 2) higher accuracy, 3) lower average response time
 */
export function buildMcqSetLeaderboardPayload(params: {
  mcqSetId: string;
  currentStudentId?: string;
  includeUsername?: boolean;
}): McqLeaderboardPayload | null {
  const { mcqSetId, currentStudentId, includeUsername = false } = params;
  const db = store.read();
  const mcqSet = db.mcqSets.find((m) => m.id === mcqSetId);
  if (!mcqSet) return null;

  const chapter = db.chapters.find((c) => c.id === mcqSet.chapterId);
  const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
  const course = subject ? db.courses.find((c) => c.id === subject.courseId) : undefined;

  const questions = db.questions.filter((q) => q.mcqSetId === mcqSet.id);
  const totalQuestions = questions.length;
  const totalMarks = round2(totalQuestions * mcqSet.marksPerCorrect);

  // Deduplicate: strictly earliest submitted attempt per studentId
  const officialByStudent = new Map<string, PracticeAttempt>();
  const submitted = db.practiceAttempts
    .filter((a) => a.mcqSetId === mcqSet.id && a.status === 'submitted' && a.result)
    .sort((a, b) => (a.submittedAt || a.startedAt).localeCompare(b.submittedAt || b.startedAt));

  for (const att of submitted) {
    if (!officialByStudent.has(att.studentId)) {
      officialByStudent.set(att.studentId, att);
    }
  }

  const candidates: Array<Omit<McqLeaderboardEntry, 'rank'>> = [];

  for (const att of officialByStudent.values()) {
    const stu = db.students.find((s) => s.id === att.studentId);
    if (!stu) continue;
    const r = att.result!;
    const attempted = r.correct + r.incorrect;
    const accuracy = attempted > 0 ? round1((r.correct / attempted) * 100) : 0;
    const avgResponseTimeSeconds = computeAverageResponseTimeSeconds({
      startedAt: att.startedAt,
      submittedAt: att.submittedAt,
      timeTakenSeconds: r.timeTakenSeconds,
      attemptedCount: attempted,
      answers: att.answers,
    });

    candidates.push({
      studentId: stu.id,
      displayName: stu.name || 'Student',
      ...(includeUsername ? { telegramUsername: stu.telegramUsername } : {}),
      avatarUrl: buildStudentAvatarProxyUrl(stu.id),
      securedMarks: round2(r.finalScore),
      totalMarks: round2(r.maxMarks || totalMarks),
      percentage: r.percentage,
      accuracy,
      correct: r.correct,
      incorrect: r.incorrect,
      unattempted: r.unattempted,
      attempted,
      avgResponseTimeSeconds,
      timeTakenSeconds: r.timeTakenSeconds,
      submittedAt: att.submittedAt || att.startedAt,
    });
  }

  const leaderboard = rankMcqLeaderboard(candidates);

  return {
    mcqSetId: mcqSet.id,
    mcqSetTitle: mcqSet.title,
    courseName: course?.name,
    chapterName: chapter ? `${chapter.sortOrder}. ${chapter.name}` : undefined,
    totalQuestions: totalQuestions || leaderboard[0]?.correct + leaderboard[0]?.incorrect + leaderboard[0]?.unattempted || 0,
    totalMarks: totalMarks || leaderboard[0]?.totalMarks || 0,
    marksPerCorrect: mcqSet.marksPerCorrect,
    negativeMarking: mcqSet.negativeMarking,
    totalParticipants: leaderboard.length,
    currentStudentId,
    leaderboard,
  };
}
