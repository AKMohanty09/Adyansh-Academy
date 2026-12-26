import { store, uid } from './store.ts';
import {
  deleteTelegramMessage,
  editTelegramMessageText,
  ensureTelegramUpdateTransport,
  escapeTelegramHtml,
  sendTelegramDice,
  sendTelegramDocument,
  sendTelegramMessage,
  sendTelegramMessageWithId,
  sendTelegramQuizPoll,
  setTelegramGroupChatLocked,
} from './telegram.ts';
import { generateStudentExamPdfBuffer } from './pdfReport.ts';
import { formatGroupLeaderboardHtml, rankResults } from '../src/utils/examEngine.ts';
import type { ExamSession, LiveExamination, LiveExamSession, TelegramCommunity } from '../src/shared/types.ts';
import {
  getGlobalLiveLock,
  releaseGlobalLiveLock,
  tryAcquireGlobalLiveLock,
} from './liveQuizLock.ts';

export type RunnerPhase =
  | 'idle'
  | 'locking_chat'
  | 'begin_banner'
  | 'dice_countdown'
  | 'polling'
  | 'awaiting_next'
  | 'paused'
  | 'completed_polls'
  | 'finished';

interface InternalRunnerState {
  running: boolean;
  paused: boolean;
  autoAdvance: boolean;
  phase: RunnerPhase;
  chatLocked: boolean;
  openPeriodSeconds: number;
  activeSessionId: string | null;
  currentQuestionOrder: number | null;
  nextQuestionOrder: number | null;
  activePollMessageId: number | null;
  activePollClosesAt: string | null;
  lastError?: string;
  lockWarning?: string;
  abortController: AbortController | null;
}

export interface RunnerCurrentQuestion {
  id: string;
  order: number;
  questionText: string;
  options: [string, string, string, string];
  topicTag: string;
  difficulty: string;
}

export interface PublicRunnerState {
  running: boolean;
  paused: boolean;
  autoAdvance: boolean;
  phase: RunnerPhase;
  chatLocked: boolean;
  openPeriodSeconds: number;
  activeSessionId: string | null;
  currentQuestionOrder: number | null;
  nextQuestionOrder: number | null;
  activePollClosesAt: string | null;
  currentQuestion: RunnerCurrentQuestion | null;
  lastError?: string;
  lockWarning?: string;
}

export function resolveEffectiveSessionId(examId: string, requestedSessionId?: string | null): string | null {
  if (requestedSessionId) return requestedSessionId;
  const latest = store.getLatestLiveSession(examId);
  return latest ? latest.id : null;
}

/**
 * Resolves the polls and answers for an examination.
 * - When `requestedSessionId` is explicitly supplied, strictly isolates to that session.
 * - When omitted (default view), prefers the latest session that actually has polls/answers,
 *   and falls back to legacy unscoped polls/answers so data never disappears if a newer session
 *   failed before polling or Supabase stored null `live_exam_session_id`.
 */
export function resolveExamPollsAndAnswers(
  examId: string,
  requestedSessionId?: string | null,
) {
  const db = store.read();
  const examSessions = (db.liveExamSessions || [])
    .filter((s) => s.examinationId === examId)
    .sort((a, b) => {
      if (b.sessionNumber !== a.sessionNumber) return b.sessionNumber - a.sessionNumber;
      return new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
    });
  const allExamPolls = db.telegramQuizPolls.filter((p) => p.examinationId === examId);
  const allExamAnswers = db.telegramQuizAnswers.filter((a) => a.examinationId === examId);

  const scopeForSession = (sessionId: string | null) => {
    const polls = allExamPolls
      .filter((p) => (sessionId ? p.liveExamSessionId === sessionId : !p.liveExamSessionId))
      .sort((a, b) => a.questionOrder - b.questionOrder);
    const pollIds = new Set(polls.map((p) => p.telegramPollId));
    const answers = allExamAnswers.filter((a) =>
      sessionId
        ? a.liveExamSessionId === sessionId || (!a.liveExamSessionId && pollIds.has(a.telegramPollId))
        : !a.liveExamSessionId && (pollIds.size === 0 || pollIds.has(a.telegramPollId)),
    );
    return { polls, answers };
  };

  if (requestedSessionId) {
    const { polls, answers } = scopeForSession(requestedSessionId);
    return {
      effectiveSessionId: requestedSessionId,
      polls,
      answers,
      sessions: examSessions,
      latestSession: examSessions[0] || null,
    };
  }

  // Prefer the latest session that has polls or answers
  for (const sess of examSessions) {
    const { polls, answers } = scopeForSession(sess.id);
    if (polls.length > 0 || answers.length > 0) {
      return {
        effectiveSessionId: sess.id,
        polls,
        answers,
        sessions: examSessions,
        latestSession: examSessions[0] || null,
      };
    }
  }

  // Fall back to legacy/unscoped polls or answers if present
  const unscoped = scopeForSession(null);
  if (unscoped.polls.length > 0 || unscoped.answers.length > 0) {
    return {
      effectiveSessionId: examSessions[0]?.id || null,
      polls: unscoped.polls,
      answers: unscoped.answers,
      sessions: examSessions,
      latestSession: examSessions[0] || null,
    };
  }

  // Default to latest session (empty state)
  return {
    effectiveSessionId: examSessions[0]?.id || null,
    polls: [] as typeof allExamPolls,
    answers: [] as typeof allExamAnswers,
    sessions: examSessions,
    latestSession: examSessions[0] || null,
  };
}

export function buildGroupQuizLeaderboard(exam: LiveExamination, requestedSessionId?: string | null) {
  const db = store.read();
  const { polls: scopedPolls, answers } = resolveExamPollsAndAnswers(exam.id, requestedSessionId);

  const totalQuestions = Math.max(exam.snapshotQuestions.length, scopedPolls.length, exam.questionCount || 0);
  const maxMarks = totalQuestions * exam.marksPerCorrect;

  const byStudent = new Map<string, typeof answers>();
  for (const ans of answers) {
    const list = byStudent.get(ans.studentId) || [];
    list.push(ans);
    byStudent.set(ans.studentId, list);
  }

  if (byStudent.size === 0) {
    const savedSessions = db.examSessions.filter((s) => s.examinationId === exam.id && Boolean(s.result));
    if (savedSessions.length > 0) {
      const savedCandidates = savedSessions.map((s) => {
        const student = db.students.find((st) => st.id === s.studentId);
        const r = s.result!;
        return {
          studentId: s.studentId,
          displayName: exam.hideStudentNames ? `Candidate #${s.studentId.slice(-4)}` : student?.name || 'Student',
          finalScore: r.finalScore,
          maxMarks: r.maxMarks || maxMarks,
          percentage: r.percentage,
          accuracy: r.accuracy,
          correct: r.correct,
          timeTakenSeconds: r.timeTakenSeconds,
        };
      });
      return rankResults(savedCandidates, exam.tieBreaker);
    }
  }

  const candidates = Array.from(byStudent.entries()).map(([studentId, list]) => {
    const student = db.students.find((s) => s.id === studentId);
    const correct = list.filter((a) => a.isCorrect).length;
    const incorrect = list.length - correct;
    const finalScore = Number((correct * exam.marksPerCorrect - incorrect * exam.negativeMarking).toFixed(2));
    const percentage = maxMarks > 0 ? Math.max(0, Math.round((finalScore / maxMarks) * 100)) : 0;
    const accuracy = list.length > 0 ? Math.round((correct / list.length) * 100) : 0;
    const firstAt = Math.min(...list.map((a) => new Date(a.answeredAt).getTime()));
    const lastAt = Math.max(...list.map((a) => new Date(a.answeredAt).getTime()));
    const timeTakenSeconds = Math.max(1, Math.round((lastAt - firstAt) / 1000));
    return {
      studentId,
      displayName: exam.hideStudentNames ? `Candidate #${studentId.slice(-4)}` : student?.name || 'Student',
      finalScore,
      maxMarks,
      percentage,
      accuracy,
      correct,
      timeTakenSeconds,
    };
  });

  return rankResults(candidates, exam.tieBreaker);
}

/**
 * Persists final student scores & ranks into db.examSessions (synced to Supabase examination_sessions &
 * examination_results), records final questionCount, and permanently purges all question content,
 * poll snapshots, and raw question-linked answers for the finished exam.
 */
export function persistResultsAndPurgeExamQuestions(
  examId: string,
  targetSessionId?: string | null,
  nowIso = new Date().toISOString(),
) {
  const db = store.read();
  const exam = db.examinations.find((e) => e.id === examId);
  if (!exam) {
    return { totalQuestions: 0, savedCount: 0, board: [] as ReturnType<typeof buildGroupQuizLeaderboard> };
  }

  const effectiveSessionId = resolveEffectiveSessionId(examId, targetSessionId);
  const allExamPolls = db.telegramQuizPolls.filter((p) => p.examinationId === exam.id);
  const scopedPolls = effectiveSessionId
    ? allExamPolls.filter((p) => p.liveExamSessionId === effectiveSessionId)
    : allExamPolls.filter((p) => !p.liveExamSessionId);
  const scopedPollIds = new Set(scopedPolls.map((p) => p.telegramPollId));

  const answers = db.telegramQuizAnswers.filter((a) => {
    if (a.examinationId !== exam.id) return false;
    if (effectiveSessionId) {
      return a.liveExamSessionId === effectiveSessionId || (!a.liveExamSessionId && scopedPollIds.has(a.telegramPollId));
    }
    return !a.liveExamSessionId && scopedPollIds.has(a.telegramPollId);
  });

  const totalQuestions = Math.max(exam.snapshotQuestions.length, scopedPolls.length, exam.questionCount || 0);
  const board = buildGroupQuizLeaderboard(exam, effectiveSessionId);

  const answersByStudent = new Map<string, typeof answers>();
  for (const ans of answers) {
    const list = answersByStudent.get(ans.studentId) || [];
    list.push(ans);
    answersByStudent.set(ans.studentId, list);
  }

  let savedCount = 0;
  for (const row of board) {
    const list = answersByStudent.get(row.studentId) || [];
    const existing = db.examSessions.find((s) => s.examinationId === exam.id && s.studentId === row.studentId);
    const correct = list.length > 0 ? list.filter((a) => a.isCorrect).length : row.correct;
    const incorrect = list.length > 0 ? list.length - correct : (existing?.result?.incorrect ?? 0);
    const attempted = list.length > 0 ? list.length : (existing?.result?.attempted ?? correct + incorrect);
    const unattempted = Math.max(0, totalQuestions - attempted);
    const marksObtained = Number((correct * exam.marksPerCorrect).toFixed(2));
    const negativeMarks = Number((incorrect * exam.negativeMarking).toFixed(2));
    const startedAt =
      list.length > 0
        ? new Date(Math.min(...list.map((a) => new Date(a.answeredAt).getTime()))).toISOString()
        : existing?.startedAt || nowIso;

    const scoredResult = {
      totalQuestions,
      attempted,
      correct,
      incorrect,
      unattempted,
      marksObtained,
      negativeMarks,
      finalScore: row.finalScore,
      maxMarks: row.maxMarks,
      percentage: row.percentage,
      accuracy: row.accuracy,
      timeTakenSeconds: row.timeTakenSeconds,
      topicBreakdown: [],
    };

    if (existing) {
      existing.state = 'submitted';
      existing.submittedAt = nowIso;
      existing.lastSeenAt = nowIso;
      existing.deadlineAt = exam.scheduledEndAt || nowIso;
      existing.answers = {};
      existing.rank = row.rank;
      existing.result = scoredResult;
    } else {
      const created: ExamSession = {
        id: uid('sess'),
        examinationId: exam.id,
        studentId: row.studentId,
        state: 'submitted',
        joinedWaitingAt: startedAt,
        startedAt,
        deadlineAt: exam.scheduledEndAt || nowIso,
        submittedAt: nowIso,
        lastSeenAt: nowIso,
        answers: {},
        rank: row.rank,
        result: scoredResult,
      };
      db.examSessions.push(created);
    }
    savedCount += 1;
  }

  // Retain count only for reporting; permanently purge all question text, options, explanations, and polls.
  exam.questionCount = totalQuestions;
  exam.snapshotQuestions = [];
  exam.selectedSetIds = [];
  exam.selectedQuestionIds = [];
  exam.randomCount = 0;
  db.telegramQuizPolls = db.telegramQuizPolls.filter((p) => p.examinationId !== exam.id);
  db.telegramQuizAnswers = db.telegramQuizAnswers.filter((a) => a.examinationId !== exam.id);

  return { totalQuestions, savedCount, board };
}

export async function postScheduledQuizAnnouncement(
  exam: LiveExamination,
  comm: TelegramCommunity,
  courseName: string,
): Promise<{ sent: boolean; detail?: string }> {
  const scheduledWhen = new Date(exam.scheduledStartAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const totalQ = exam.snapshotQuestions.length || exam.questionCount || 0;
  const secsPerQ = exam.timePerQuestionSeconds || 30;
  const text =
    `📅 <b>LIVE TEST SCHEDULED</b>\n` +
    `📘 <b>${escapeTelegramHtml(exam.title)}</b>\n` +
    `📚 Course: ${escapeTelegramHtml(courseName)}\n` +
    `🕒 Scheduled For: <b>${escapeTelegramHtml(scheduledWhen)}</b>\n` +
    `📊 ${totalQ > 0 ? `${totalQ} Questions` : 'Questions uploading'} · ⏱ ${secsPerQ}s/Q · +${exam.marksPerCorrect}/-${exam.negativeMarking}\n\n` +
    `Be ready inside this Telegram group at the scheduled time!`;
  return sendTelegramMessage(comm.telegramGroupId, text);
}

export async function buildStudentExamPdf(
  exam: LiveExamination,
  studentId: string,
  requestedSessionId?: string | null,
): Promise<{
  ok: boolean;
  buffer?: Buffer;
  filename?: string;
  caption?: string;
  error?: string;
}> {
  const db = store.read();
  const student = db.students.find((s) => s.id === studentId);
  if (!student) return { ok: false, error: 'Student not found.' };

  const effectiveSessionId = resolveEffectiveSessionId(exam.id, requestedSessionId);
  const courseName = db.courses.find((c) => c.id === exam.courseId)?.name || 'Course';
  const board = buildGroupQuizLeaderboard(exam, effectiveSessionId);
  const myRow = board.find((r) => r.studentId === studentId) || null;
  const polls = db.telegramQuizPolls.filter((p) => {
    if (p.examinationId !== exam.id) return false;
    return effectiveSessionId ? p.liveExamSessionId === effectiveSessionId : !p.liveExamSessionId;
  });
  const pollIds = new Set(polls.map((p) => p.telegramPollId));
  const answers = db.telegramQuizAnswers.filter(
    (a) =>
      a.examinationId === exam.id &&
      a.studentId === studentId &&
      (effectiveSessionId ? a.liveExamSessionId === effectiveSessionId || (!a.liveExamSessionId && pollIds.has(a.telegramPollId)) : !a.liveExamSessionId),
  );

  const pollByOrder = new Map(polls.map((p) => [p.questionOrder, p]));
  const answerByPollId = new Map(answers.map((a) => [a.telegramPollId, a]));

  const savedSession = db.examSessions.find(
    (s) => s.examinationId === exam.id && s.studentId === studentId && Boolean(s.result),
  );
  const sortedQuestions = [...exam.snapshotQuestions].sort((a, b) => a.order - b.order);
  let correctCount = 0;
  let incorrectCount = 0;
  let unattemptedCount = 0;

  const items = sortedQuestions.map((q) => {
    const poll = pollByOrder.get(q.order);
    const ans = poll ? answerByPollId.get(poll.telegramPollId) : undefined;
    const selectedOptionIndex = ans ? ans.selectedOptionIndex : null;
    const isCorrect = ans ? ans.isCorrect : null;
    if (isCorrect === true) correctCount += 1;
    else if (isCorrect === false) incorrectCount += 1;
    else unattemptedCount += 1;

    return {
      order: q.order,
      questionText: q.questionText,
      options: q.options,
      selectedOptionIndex,
      correctOptionIndex: q.correctOptionIndex,
      isCorrect,
      explanation: q.explanation,
      topicTag: q.topicTag,
    };
  });

  if (sortedQuestions.length === 0 && savedSession?.result) {
    correctCount = savedSession.result.correct;
    incorrectCount = savedSession.result.incorrect;
    unattemptedCount = savedSession.result.unattempted;
  }

  const totalQCount = sortedQuestions.length || savedSession?.result?.totalQuestions || exam.questionCount || 0;
  const maxMarks = savedSession?.result?.maxMarks ?? totalQCount * exam.marksPerCorrect;
  const finalScore =
    myRow?.finalScore ??
    savedSession?.result?.finalScore ??
    Number((correctCount * exam.marksPerCorrect - incorrectCount * exam.negativeMarking).toFixed(2));
  const percentage =
    myRow?.percentage ??
    savedSession?.result?.percentage ??
    (maxMarks > 0 ? Math.max(0, Math.round((finalScore / maxMarks) * 100)) : 0);
  const attempted = correctCount + incorrectCount;
  const accuracy =
    myRow?.accuracy ??
    savedSession?.result?.accuracy ??
    (attempted > 0 ? Math.round((correctCount / attempted) * 100) : 0);
  const timeTakenSeconds = myRow?.timeTakenSeconds ?? savedSession?.result?.timeTakenSeconds ?? 0;

  const buffer = await generateStudentExamPdfBuffer({
    platformName: db.settings.platformName || 'ExamSphere',
    logoUrl: db.settings.logoUrlLight || db.settings.logoUrl || db.settings.logoUrlDark || '',
    brandColor: db.settings.brandColor,
    brandTagline: db.settings.brandTagline,
    examTitle: exam.title,
    courseName,
    studentName: student.name,
    telegramUsername: student.telegramUsername,
    telegramId: student.telegramId,
    rank: myRow?.rank ?? null,
    totalParticipants: board.length,
    finalScore,
    maxMarks,
    percentage,
    accuracy,
    correctCount,
    incorrectCount,
    unattemptedCount,
    timeTakenSeconds,
    marksPerCorrect: exam.marksPerCorrect,
    negativeMarking: exam.negativeMarking,
    generatedAtIso: new Date().toISOString(),
    items,
  });

  const safeSlug = exam.title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32) || 'LiveExam';
  const stuSlug = student.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'Student';
  const filename = `${safeSlug}_${stuSlug}_Result.pdf`;
  const caption =
    `📄 <b>Official Scorecard PDF</b>\n` +
    `📘 ${escapeTelegramHtml(exam.title)}\n` +
    `${myRow ? `🏆 Rank: <b>#${myRow.rank}/${board.length}</b>  •  ` : ''}` +
    `Score: <b>${finalScore}/${maxMarks}</b> (${accuracy}% accuracy)\n` +
    `✓ ${correctCount} Correct  •  ✗ ${incorrectCount} Wrong  •  – ${unattemptedCount} Unattempted`;

  return { ok: true, buffer, filename, caption };
}

function sleepInterruptible(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

class LiveQuizRunnerManager {
  private states = new Map<string, InternalRunnerState>();

  private ensureState(examId: string): InternalRunnerState {
    let st = this.states.get(examId);
    if (!st) {
      const db = store.read();
      const exam = db.examinations.find((e) => e.id === examId);
      const openSession = (db.liveExamSessions || []).find(
        (s) => s.examinationId === examId && (s.status === 'live' || s.status === 'paused'),
      );
      st = {
        running: false,
        paused: openSession?.status === 'paused',
        autoAdvance: false,
        phase: exam?.status === 'results_published' ? 'finished' : openSession?.status === 'paused' ? 'paused' : 'idle',
        chatLocked: false,
        openPeriodSeconds: exam?.timePerQuestionSeconds || 30,
        activeSessionId: openSession?.id ?? null,
        currentQuestionOrder: null,
        nextQuestionOrder: null,
        activePollMessageId: null,
        activePollClosesAt: null,
        abortController: null,
      };
      this.states.set(examId, st);
    }
    return st;
  }

  private getEffectiveSessionId(examId: string): string | null {
    const st = this.ensureState(examId);
    if (st.activeSessionId) return st.activeSessionId;
    return resolveEffectiveSessionId(examId);
  }

  private computeNextUnsentOrder(examId: string, sessionId?: string | null): number | null {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    if (!exam) return null;
    const effectiveSessionId = sessionId ?? this.getEffectiveSessionId(examId);
    const sentOrders = new Set(
      db.telegramQuizPolls
        .filter((p) => {
          if (p.examinationId !== examId) return false;
          return effectiveSessionId ? p.liveExamSessionId === effectiveSessionId : !p.liveExamSessionId;
        })
        .map((p) => p.questionOrder),
    );
    const nextQ = [...exam.snapshotQuestions]
      .sort((a, b) => a.order - b.order)
      .find((q) => !sentOrders.has(q.order));
    return nextQ ? nextQ.order : null;
  }

  private createFreshSession(exam: LiveExamination, comm: TelegramCommunity, actorName: string): LiveExamSession {
    const db = store.read();
    db.liveExamSessions = db.liveExamSessions || [];
    const nowIso = new Date().toISOString();

    // Safely close any prior open session on the same exam or Telegram group
    for (const prev of db.liveExamSessions) {
      if (
        (prev.examinationId === exam.id || prev.telegramGroupId === comm.telegramGroupId) &&
        (prev.status === 'live' || prev.status === 'paused')
      ) {
        prev.status = 'completed';
        prev.endedAt = prev.endedAt || nowIso;
      }
    }

    const existingForExam = db.liveExamSessions.filter((s) => s.examinationId === exam.id);
    const maxNum = existingForExam.reduce((acc, s) => Math.max(acc, s.sessionNumber || 0), 0);

    const session: LiveExamSession = {
      id: uid('lsess'),
      examinationId: exam.id,
      courseId: exam.courseId,
      telegramGroupId: comm.telegramGroupId,
      groupName: comm.groupName,
      sessionNumber: maxNum + 1,
      status: 'live',
      startedBy: actorName,
      startedAt: nowIso,
    };
    db.liveExamSessions.push(session);
    return session;
  }

  getState(examId: string): PublicRunnerState {
    const st = this.ensureState(examId);
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    const activeSessionId = st.activeSessionId ?? resolveEffectiveSessionId(examId);
    const nextOrder = this.computeNextUnsentOrder(examId, activeSessionId);
    const targetOrder = st.currentQuestionOrder ?? nextOrder;
    const matchedQ =
      targetOrder && exam
        ? exam.snapshotQuestions.find((q) => q.order === targetOrder) || null
        : null;
    return {
      running: st.running,
      paused: st.paused,
      autoAdvance: st.autoAdvance,
      phase: st.phase,
      chatLocked: st.chatLocked,
      openPeriodSeconds: st.openPeriodSeconds || exam?.timePerQuestionSeconds || 30,
      activeSessionId,
      currentQuestionOrder: st.currentQuestionOrder,
      nextQuestionOrder: nextOrder,
      activePollClosesAt: st.activePollClosesAt,
      currentQuestion: matchedQ
        ? {
            id: matchedQ.id,
            order: matchedQ.order,
            questionText: matchedQ.questionText,
            options: matchedQ.options,
            topicTag: matchedQ.topicTag,
            difficulty: matchedQ.difficulty,
          }
        : null,
      lastError: st.lastError,
      lockWarning: st.lockWarning,
    };
  }

  private async runIntroSequence(params: {
    chatId: string;
    examTitle: string;
    openPeriodSeconds: number;
    totalQuestions: number;
    st: InternalRunnerState;
    examId: string;
    signal: AbortSignal;
    broadcast: (event: string, payload: unknown) => void;
  }): Promise<boolean> {
    const { chatId, examTitle, openPeriodSeconds, totalQuestions, st, examId, signal, broadcast } = params;

    // 1. "Let's begin the exam" banner -> pause briefly -> delete
    st.phase = 'begin_banner';
    broadcast('exam:session_update', { examId, runner: this.getState(examId) });
    const beginMsg = await sendTelegramMessageWithId(
      chatId,
      `🚀 <b>Let&apos;s begin the exam!</b>\n📘 <b>${escapeTelegramHtml(examTitle)}</b>\n🔒 Chat is muted — only admins &amp; bot can send messages.`,
    );
    const okBegin = await sleepInterruptible(1400, signal);
    if (beginMsg.messageId) {
      await deleteTelegramMessage(chatId, beginMsg.messageId);
    }
    if (!okBegin || signal.aborted) return false;

    // 2. Rolling Dice + 3-2-1 countdown -> delete both
    st.phase = 'dice_countdown';
    broadcast('exam:session_update', { examId, runner: this.getState(examId) });
    const diceRes = await sendTelegramDice(chatId, '🎲');
    const waitDice = await sleepInterruptible(1200, signal);
    if (!waitDice) {
      if (diceRes.messageId) await deleteTelegramMessage(chatId, diceRes.messageId);
      return false;
    }

    const header =
      `🎯 <b>${escapeTelegramHtml(examTitle)}</b>\n` +
      `📊 ${totalQuestions} Questions · ⏱ ${openPeriodSeconds}s each\n\n`;

    const msgRes = await sendTelegramMessageWithId(chatId, `${header}<b>Starting in 3...</b>`);
    if (msgRes.sent && msgRes.messageId) {
      if (!(await sleepInterruptible(1000, signal))) {
        await deleteTelegramMessage(chatId, msgRes.messageId);
        if (diceRes.messageId) await deleteTelegramMessage(chatId, diceRes.messageId);
        return false;
      }
      await editTelegramMessageText(chatId, msgRes.messageId, `${header}<b>Starting in 2...</b>`);

      if (!(await sleepInterruptible(1000, signal))) {
        await deleteTelegramMessage(chatId, msgRes.messageId);
        if (diceRes.messageId) await deleteTelegramMessage(chatId, diceRes.messageId);
        return false;
      }
      await editTelegramMessageText(chatId, msgRes.messageId, `${header}<b>Starting in 1...</b>`);

      if (!(await sleepInterruptible(900, signal))) {
        await deleteTelegramMessage(chatId, msgRes.messageId);
        if (diceRes.messageId) await deleteTelegramMessage(chatId, diceRes.messageId);
        return false;
      }
      await editTelegramMessageText(chatId, msgRes.messageId, `${header}🚀 <b>GO!</b>`);
      await sleepInterruptible(600, signal);
      await deleteTelegramMessage(chatId, msgRes.messageId);
    }

    if (diceRes.messageId) {
      await deleteTelegramMessage(chatId, diceRes.messageId);
    }
    return !signal.aborted;
  }

  private async runQuestionLoop(params: {
    examId: string;
    sessionId: string;
    comm: TelegramCommunity;
    openPeriodSeconds: number;
    autoAdvance: boolean;
    skipIntroIfPollsExist: boolean;
    broadcast: (event: string, payload: unknown) => void;
  }) {
    const { examId, sessionId, comm, openPeriodSeconds, autoAdvance, skipIntroIfPollsExist, broadcast } = params;
    const st = this.ensureState(examId);
    st.abortController?.abort();
    const ac = new AbortController();
    st.abortController = ac;
    st.running = true;
    st.paused = false;
    st.autoAdvance = autoAdvance;
    st.openPeriodSeconds = openPeriodSeconds;
    st.activeSessionId = sessionId;
    st.lastError = undefined;

    try {
      const db0 = store.read();
      const exam0 = db0.examinations.find((e) => e.id === examId);
      if (!exam0) {
        st.running = false;
        st.phase = 'idle';
        return;
      }

      if (!st.chatLocked) {
        st.phase = 'locking_chat';
        broadcast('exam:session_update', { examId, sessionId, runner: this.getState(examId) });
        const lockRes = await setTelegramGroupChatLocked(comm.telegramGroupId, true);
        st.chatLocked = lockRes.ok;
        if (!lockRes.ok) {
          st.lockWarning = `Group chat could not be muted (${lockRes.detail || 'grant Restrict Members admin right to bot'}).`;
        }
      }

      const sentBefore = db0.telegramQuizPolls.filter(
        (p) => p.examinationId === examId && p.liveExamSessionId === sessionId,
      ).length;
      if (!skipIntroIfPollsExist || sentBefore === 0) {
        const okIntro = await this.runIntroSequence({
          chatId: comm.telegramGroupId,
          examTitle: exam0.title,
          openPeriodSeconds,
          totalQuestions: exam0.snapshotQuestions.length,
          st,
          examId,
          signal: ac.signal,
          broadcast,
        });
        if (!okIntro || ac.signal.aborted) return;
      }

      while (!ac.signal.aborted) {
        const curDb = store.read();
        const curExam = curDb.examinations.find((e) => e.id === examId);
        if (!curExam || curExam.status !== 'live') break;

        const sentOrders = new Set(
          curDb.telegramQuizPolls
            .filter((p) => p.examinationId === examId && p.liveExamSessionId === sessionId)
            .map((p) => p.questionOrder),
        );
        const nextQ = [...curExam.snapshotQuestions]
          .sort((a, b) => a.order - b.order)
          .find((q) => !sentOrders.has(q.order));

        if (!nextQ) {
          st.phase = 'completed_polls';
          st.running = false;
          st.currentQuestionOrder = null;
          st.nextQuestionOrder = null;
          st.activePollClosesAt = null;
          broadcast('exam:session_update', { examId, runner: this.getState(examId) });
          break;
        }

        if (st.activePollMessageId) {
          await deleteTelegramMessage(comm.telegramGroupId, st.activePollMessageId);
          st.activePollMessageId = null;
        }

        st.phase = 'polling';
        st.currentQuestionOrder = nextQ.order;
        // Post regular single-choice timed poll (revealAnswer: false) so final answer is NOT declared during the quiz
        const sendRes = await sendTelegramQuizPoll({
          chatId: comm.telegramGroupId,
          question: `Q${nextQ.order}/${curExam.snapshotQuestions.length}: ${nextQ.questionText}`,
          options: nextQ.options,
          correctOptionIndex: nextQ.correctOptionIndex,
          explanation: nextQ.explanation,
          openPeriodSeconds,
          revealAnswer: false,
        });

        if (!sendRes.ok || !sendRes.pollId) {
          st.lastError = sendRes.detail || `Telegram failed sending Q${nextQ.order}.`;
          st.running = false;
          st.paused = true;
          st.phase = 'paused';
          broadcast('exam:session_update', { examId, runner: this.getState(examId) });
          break;
        }

        const now = Date.now();
        const closesAtIso = new Date(now + openPeriodSeconds * 1000).toISOString();
        curDb.telegramQuizPolls.push({
          id: uid('poll'),
          examinationId: curExam.id,
          liveExamSessionId: sessionId,
          questionId: nextQ.id,
          questionOrder: nextQ.order,
          telegramGroupId: comm.telegramGroupId,
          telegramPollId: sendRes.pollId,
          telegramMessageId: sendRes.messageId,
          questionText: nextQ.questionText,
          options: nextQ.options,
          correctOptionIndex: nextQ.correctOptionIndex,
          explanation: nextQ.explanation,
          openPeriodSeconds,
          sentAt: new Date(now).toISOString(),
          closesAt: closesAtIso,
        });
        st.activePollMessageId = sendRes.messageId ?? null;
        st.activePollClosesAt = closesAtIso;
        const pollSave = await store.saveNow();
        if (!pollSave.ok) {
          console.error('[Supabase live quiz poll save failed]', { examId, sessionId, pollId: sendRes.pollId, error: pollSave.error });
        }
        broadcast('exam:session_update', { examId, sessionId, sentPollOrder: nextQ.order, runner: this.getState(examId) });

        // Wait for timer + Telegram poll_answer delivery buffer, then delete MCQ poll from chat
        const completedWait = await sleepInterruptible((openPeriodSeconds + 2) * 1000, ac.signal);
        if (sendRes.messageId) {
          await deleteTelegramMessage(comm.telegramGroupId, sendRes.messageId);
          if (st.activePollMessageId === sendRes.messageId) {
            st.activePollMessageId = null;
            st.activePollClosesAt = null;
          }
        }
        if (!completedWait || ac.signal.aborted) break;

        const remainingOrder = this.computeNextUnsentOrder(examId, sessionId);
        st.nextQuestionOrder = remainingOrder;
        st.currentQuestionOrder = null;

        if (!remainingOrder) {
          st.phase = 'completed_polls';
          st.running = false;
          broadcast('exam:session_update', { examId, runner: this.getState(examId) });
          break;
        }

        if (!st.autoAdvance) {
          // Stop here and automatically unlock Admin's "Activate Question N" button!
          st.phase = 'awaiting_next';
          st.running = false;
          broadcast('exam:session_update', { examId, runner: this.getState(examId) });
          break;
        }

        await sleepInterruptible(600, ac.signal);
      }
    } catch (err) {
      st.lastError = err instanceof Error ? err.message : 'Live runner interrupted.';
      st.running = false;
      st.phase = 'paused';
      broadcast('exam:session_update', { examId, runner: this.getState(examId) });
    }
  }

  async startLive(params: {
    examId: string;
    openPeriodSeconds?: number;
    autoAdvance?: boolean;
    startNewSession?: boolean;
    actorName: string;
    actorRole?: 'admin' | 'teacher';
    actorId?: string;
    broadcast: (event: string, payload: unknown) => void;
  }): Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    warning?: string;
    activeSession?: LiveExamSession;
    runner: PublicRunnerState;
  }> {
    const {
      examId,
      autoAdvance = false,
      startNewSession = false,
      actorName,
      actorRole = 'admin',
      actorId = actorRole,
      broadcast,
    } = params;
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    if (!exam) return { ok: false, status: 404, error: 'Quiz not found.', runner: this.getState(examId) };
    const course = db.courses.find((c) => c.id === exam.courseId);
    const openPeriodSeconds = params.openPeriodSeconds ?? exam.timePerQuestionSeconds ?? 30;
    exam.timePerQuestionSeconds = openPeriodSeconds;
    if (exam.snapshotQuestions.length === 0) {
      return { ok: false, status: 400, error: 'Add or upload at least one question after scheduling before starting the live quiz.', runner: this.getState(examId) };
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      return { ok: false, status: 400, error: 'Link a private Telegram group to this course in Telegram Groups first.', runner: this.getState(examId) };
    }

    const st = this.ensureState(examId);
    if (st.running) {
      const existing = (db.liveExamSessions || []).find((s) => s.id === st.activeSessionId) || undefined;
      return { ok: true, activeSession: existing, runner: this.getState(examId) };
    }

    db.liveExamSessions = db.liveExamSessions || [];
    let session = !startNewSession
      ? db.liveExamSessions.find(
          (s) => s.examinationId === examId && (s.status === 'live' || s.status === 'paused'),
        ) || null
      : null;

    const creatingNewSession = !session || startNewSession;
    const candidateSessionId = creatingNewSession ? uid('les') : session!.id;

    // Enforce global single active live MCQ session atomically before mutating session state
    const lockRes = await tryAcquireGlobalLiveLock({
      examId: exam.id,
      examTitle: exam.title,
      sessionId: candidateSessionId,
      courseId: exam.courseId,
      courseName: course?.name || 'Course',
      ownerRole: actorRole,
      ownerId: actorId,
      ownerName: actorName,
    });
    if (!lockRes.ok) {
      return {
        ok: false,
        status: 409,
        error: lockRes.error,
        runner: this.getState(examId),
      };
    }

    if (creatingNewSession) {
      session = this.createFreshSession(exam, comm, actorName);
      session.id = candidateSessionId;
      st.chatLocked = false;
      st.activePollMessageId = null;
      st.activePollClosesAt = null;
    } else {
      session!.status = 'live';
    }
    const activeSession = session!;
    st.activeSessionId = activeSession.id;
    st.paused = false;

    exam.status = 'live';
    exam.snapshotLocked = true;
    exam.questionCount = exam.snapshotQuestions.length;
    broadcast('live_quiz:lock_updated', lockRes.lock);
    store.addAudit(
      actorName,
      'Live Group Exam Started',
      'examination',
      exam.id,
      `Started Session #${activeSession.sessionNumber} (${openPeriodSeconds}s/Q, ${autoAdvance ? 'auto' : 'admin-activated'}) in ${comm.groupName}`,
    );
    const startSave = await store.saveNow();
    if (!startSave.ok) {
      console.error('[Supabase live quiz start save failed]', { examId: exam.id, sessionId: activeSession.id, error: startSave.error });
    }
    broadcast('exam:state', { examId: exam.id, status: exam.status, activeSessionId: activeSession.id });

    await ensureTelegramUpdateTransport({
      onQuizAnswer: (evt) => broadcast('exam:session_update', evt),
      onMembershipUpdate: (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    });

    void this.runQuestionLoop({
      examId,
      sessionId: activeSession.id,
      comm,
      openPeriodSeconds,
      autoAdvance,
      skipIntroIfPollsExist: !startNewSession,
      broadcast,
    });

    return { ok: true, warning: st.lockWarning, activeSession, runner: this.getState(examId) };
  }

  async activateNextQuestion(params: {
    examId: string;
    openPeriodSeconds?: number;
    actorName: string;
    actorRole?: 'admin' | 'teacher';
    actorId?: string;
    broadcast: (event: string, payload: unknown) => void;
  }): Promise<{ ok: boolean; status?: number; error?: string; runner: PublicRunnerState }> {
    const {
      examId,
      actorName,
      actorRole = 'admin',
      actorId = actorRole,
      broadcast,
    } = params;
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    if (!exam) return { ok: false, status: 404, error: 'Quiz not found.', runner: this.getState(examId) };
    const course = db.courses.find((c) => c.id === exam.courseId);
    const openPeriodSeconds = params.openPeriodSeconds ?? exam.timePerQuestionSeconds ?? 30;
    exam.timePerQuestionSeconds = openPeriodSeconds;
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      return { ok: false, status: 400, error: 'Link a private Telegram group to this course first.', runner: this.getState(examId) };
    }

    const st = this.ensureState(examId);
    if (st.running) {
      return { ok: false, status: 400, error: 'A question timer is already active.', runner: this.getState(examId) };
    }

    db.liveExamSessions = db.liveExamSessions || [];
    let session =
      db.liveExamSessions.find(
        (s) => s.id === st.activeSessionId && (s.status === 'live' || s.status === 'paused'),
      ) ||
      db.liveExamSessions.find(
        (s) => s.examinationId === examId && (s.status === 'live' || s.status === 'paused'),
      ) ||
      null;

    const creatingNew = !session;
    const candidateSessionId = creatingNew ? uid('les') : session!.id;

    // Ensure global single active live lock is held by this session
    const lockRes = await tryAcquireGlobalLiveLock({
      examId: exam.id,
      examTitle: exam.title,
      sessionId: candidateSessionId,
      courseId: exam.courseId,
      courseName: course?.name || 'Course',
      ownerRole: actorRole,
      ownerId: actorId,
      ownerName: actorName,
    });
    if (!lockRes.ok) {
      return { ok: false, status: 409, error: lockRes.error, runner: this.getState(examId) };
    }

    if (creatingNew) {
      session = this.createFreshSession(exam, comm, actorName);
      session.id = candidateSessionId;
    } else {
      session!.status = 'live';
    }
    const activeSession = session!;
    st.activeSessionId = activeSession.id;

    const nextOrder = this.computeNextUnsentOrder(examId, activeSession.id);
    if (!nextOrder) {
      return { ok: false, status: 400, error: 'All questions in this session have already been posted to the Telegram group.', runner: this.getState(examId) };
    }

    exam.status = 'live';
    exam.snapshotLocked = true;
    broadcast('live_quiz:lock_updated', lockRes.lock);
    store.addAudit(actorName, 'Live Question Activated', 'examination', exam.id, `Session #${activeSession.sessionNumber}: Activated Q${nextOrder} (${openPeriodSeconds}s) in ${comm.groupName}`);
    const activateSave = await store.saveNow();
    if (!activateSave.ok) {
      console.error('[Supabase live quiz activate save failed]', { examId: exam.id, sessionId: activeSession.id, nextOrder, error: activateSave.error });
    }

    await ensureTelegramUpdateTransport({
      onQuizAnswer: (evt) => broadcast('exam:session_update', evt),
      onMembershipUpdate: (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    });

    void this.runQuestionLoop({
      examId,
      sessionId: activeSession.id,
      comm,
      openPeriodSeconds,
      autoAdvance: false,
      skipIntroIfPollsExist: true,
      broadcast,
    });

    return { ok: true, runner: this.getState(examId) };
  }

  pause(examId: string, broadcast: (event: string, payload: unknown) => void): PublicRunnerState {
    const st = this.ensureState(examId);
    st.abortController?.abort();
    st.abortController = null;
    st.running = false;
    st.paused = true;
    st.phase = 'paused';
    const db = store.read();
    const session = (db.liveExamSessions || []).find((s) => s.id === st.activeSessionId);
    if (session && session.status === 'live') {
      session.status = 'paused';
      store.save();
    }
    broadcast('exam:session_update', { examId, sessionId: st.activeSessionId, runner: this.getState(examId) });
    return this.getState(examId);
  }

  async setChatLock(
    examId: string,
    locked: boolean,
    broadcast: (event: string, payload: unknown) => void,
  ): Promise<{ ok: boolean; error?: string; runner: PublicRunnerState }> {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    if (!exam) return { ok: false, error: 'Quiz not found.', runner: this.getState(examId) };
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) return { ok: false, error: 'No Telegram group linked to this course.', runner: this.getState(examId) };

    const st = this.ensureState(examId);
    const res = await setTelegramGroupChatLocked(comm.telegramGroupId, locked);
    if (!res.ok) {
      return { ok: false, error: res.detail || 'Telegram failed updating chat permissions.', runner: this.getState(examId) };
    }
    st.chatLocked = locked;
    st.lockWarning = undefined;
    broadcast('exam:session_update', { examId, runner: this.getState(examId) });
    return { ok: true, runner: this.getState(examId) };
  }

  async finishExam(params: {
    examId: string;
    actorName: string;
    broadcast: (event: string, payload: unknown) => void;
  }) {
    const { examId, actorName, broadcast } = params;
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === examId);
    if (!exam) return { ok: false as const, status: 404, error: 'Quiz not found.' };
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      return { ok: false as const, status: 400, error: 'No linked Telegram group found for this course.' };
    }

    const st = this.ensureState(examId);
    st.abortController?.abort();
    st.abortController = null;
    st.running = false;
    st.paused = false;
    st.phase = 'finished';

    if (st.activePollMessageId) {
      await deleteTelegramMessage(comm.telegramGroupId, st.activePollMessageId);
      st.activePollMessageId = null;
      st.activePollClosesAt = null;
    }

    const unlockRes = await setTelegramGroupChatLocked(comm.telegramGroupId, false);
    st.chatLocked = !unlockRes.ok;

    const targetSessionId = st.activeSessionId ?? resolveEffectiveSessionId(examId);
    if (targetSessionId) {
      const sess = (db.liveExamSessions || []).find((s) => s.id === targetSessionId);
      if (sess) {
        sess.status = 'completed';
        sess.endedAt = new Date().toISOString();
      }
    }

    exam.status = 'results_published';
    exam.snapshotLocked = true;
    const totalQuestions = Math.max(exam.snapshotQuestions.length, exam.questionCount || 0);
    const board = buildGroupQuizLeaderboard(exam, targetSessionId);
    const finalMsg = formatGroupLeaderboardHtml({
      examTitle: exam.title,
      entries: board,
      isFinal: true,
      totalQuestions,
      limit: 25,
    });
    const sent = await sendTelegramMessage(
      comm.telegramGroupId,
      `${finalMsg}\n\n📄 <i>Individual scorecards &amp; solution PDFs are being sent to each participant in private chat.</i>\n🔓 <i>Group chat is now unlocked.</i>`,
    );

    // Generate & send individual scorecard PDFs privately BEFORE purging question snapshots
    let pdfsSent = 0;
    let pdfsFailed = 0;
    const pdfErrors: string[] = [];

    for (const row of board) {
      const student = db.students.find((s) => s.id === row.studentId);
      if (!student) continue;
      try {
        const pdf = await buildStudentExamPdf(exam, student.id, targetSessionId);
        if (!pdf.ok || !pdf.buffer || !pdf.filename) {
          pdfsFailed += 1;
          continue;
        }
        const docRes = await sendTelegramDocument({
          chatId: student.telegramId,
          buffer: pdf.buffer,
          filename: pdf.filename,
          caption: pdf.caption,
        });
        if (docRes.sent) {
          pdfsSent += 1;
        } else {
          pdfsFailed += 1;
          if (pdfErrors.length < 5) {
            pdfErrors.push(`${student.name}: ${docRes.detail || 'Could not send PDF DM'}`);
          }
        }
        db.notifications.unshift({
          id: uid('ntf'),
          studentId: student.id,
          type: 'exam_result_pdf',
          title: `Result PDF: ${exam.title}`,
          body: `Rank #${row.rank}/${board.length} · Score ${row.finalScore}/${row.maxMarks} (${row.accuracy}% accuracy)`,
          channel: 'telegram_bot',
          status: docRes.sent ? 'sent' : 'queued',
          createdAt: new Date().toISOString(),
        });
      } catch (err) {
        pdfsFailed += 1;
        if (pdfErrors.length < 5) {
          pdfErrors.push(`${student.name}: ${err instanceof Error ? err.message : 'PDF error'}`);
        }
      }
    }

    // Persist verified student scores & ranks, then purge all quiz questions and polls
    const purgeResult = persistResultsAndPurgeExamQuestions(exam.id, targetSessionId);
    st.currentQuestionOrder = null;
    st.nextQuestionOrder = null;
    st.activePollClosesAt = null;

    store.addAudit(
      actorName,
      'Live Group Exam Finished',
      'examination',
      exam.id,
      `Posted final ranks to ${comm.groupName}, saved ${purgeResult.savedCount} student results, sent ${pdfsSent}/${board.length} PDFs, and purged ${purgeResult.totalQuestions} questions.`,
    );
    const finishSave = await store.saveNow();
    if (!finishSave.ok) {
      console.error('[Supabase live quiz finish save failed]', { examId: exam.id, sessionId: targetSessionId, error: finishSave.error });
    }
    const releaseRes = await releaseGlobalLiveLock({ sessionId: targetSessionId });
    broadcast('live_quiz:lock_updated', releaseRes.lock);
    broadcast('exam:state', { examId: exam.id, status: exam.status, activeSessionId: targetSessionId });
    broadcast('exam:session_update', { examId: exam.id, sessionId: targetSessionId, runner: this.getState(examId) });

    return {
      ok: true as const,
      leaderboard: board,
      sentToTelegram: sent.sent,
      pdfsSent,
      pdfsFailed,
      pdfErrors,
      unlockWarning: unlockRes.ok ? undefined : unlockRes.detail,
      runner: this.getState(examId),
    };
  }

  /**
   * Admin emergency recovery for an abandoned or stuck global live MCQ lock.
   */
  async forceReleaseGlobalLock(
    actorName: string,
    broadcast: (event: string, payload: unknown) => void,
  ) {
    const previous = await getGlobalLiveLock();
    if (previous.activeExamId) {
      const st = this.ensureState(previous.activeExamId);
      st.abortController?.abort();
      st.abortController = null;
      st.running = false;
      st.paused = false;
      st.phase = 'idle';
      const db = store.read();
      if (previous.activeSessionId) {
        const sess = (db.liveExamSessions || []).find((s) => s.id === previous.activeSessionId);
        if (sess && (sess.status === 'live' || sess.status === 'paused')) {
          sess.status = 'cancelled';
          sess.endedAt = new Date().toISOString();
        }
      }
      const exam = db.examinations.find((e) => e.id === previous.activeExamId);
      if (exam && exam.status === 'live') {
        exam.status = 'completed';
      }
    }
    const released = await releaseGlobalLiveLock({ force: true });
    store.addAudit(
      actorName,
      'Live MCQ Global Lock Force-Released',
      'live_quiz_lock',
      previous.activeExamId || 'global',
      `Recovered global lock previously held by ${previous.ownerName || 'unknown'} (${previous.activeExamTitle || 'no exam'}).`,
    );
    await store.saveNow();
    broadcast('live_quiz:lock_updated', released.lock);
    if (previous.activeExamId) {
      broadcast('exam:state', { examId: previous.activeExamId, status: 'completed' });
    }
    return { ok: true, lock: released.lock, previous };
  }
}

export const liveQuizRunner = new LiveQuizRunnerManager();
