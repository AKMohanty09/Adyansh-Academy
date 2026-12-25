import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { store, uid } from '../store.ts';
import { verifyToken } from '../security.ts';
import { computeRemainingSeconds, scoreAttempt } from '../../src/utils/examEngine.ts';
import { calendarDaysLeft } from '../../src/utils/expiry.ts';
import {
  createSingleUseInviteLink,
  escapeTelegramHtml,
  getTelegramChatMember,
  isValidTelegramInviteUrl,
  sendTelegramDocument,
  sendTelegramDocumentBuffer,
  sendTelegramMessage,
} from '../telegram.ts';
import { generateEnrollmentReceiptPdfBuffer } from '../pdfReport.ts';
import { buildGroupQuizLeaderboard } from '../liveQuizRunner.ts';
import {
  buildMcqSetLeaderboardPayload,
  buildStudentAvatarProxyUrl,
  isMcqSetResultAccessibleToStudent,
} from '../mcqLeaderboard.ts';
import {
  buildUpiPaymentUri,
  generatePaymentReference,
  normalizePaymentStatus,
  normalizeUtr,
  UNDER_VERIFICATION_MESSAGE,
} from '../../src/utils/upiReconciliation.ts';
import {
  detectImageMimeFromMagicBytes,
  extractReceiptOcr,
  MAX_RECEIPT_BYTES,
  notifyStudentPaymentEvent,
  parseDataUrlOrBase64,
  readPrivateReceipt,
  savePrivateReceipt,
} from '../upiPayments.ts';
import {
  RAZORPAY_ORDER_ID_RE,
  RAZORPAY_PAYMENT_ID_RE,
  RAZORPAY_SIGNATURE_RE,
  activateRazorpayVerifiedOrder,
  createRazorpayOrder,
  fetchRazorpayOrderPayments,
  fetchRazorpayPayment,
  findOrderUsingRazorpayPaymentId,
  getPublicRazorpayKeyId,
  isRazorpayConfigured,
  isRazorpayOrderExpired,
  isRazorpayPaymentCaptured,
  isRefundOrLockedOrderStatus,
  logPaymentSecurityEvent,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayPaymentMatchesOrder,
} from '../razorpay.ts';
import {
  computeCheckoutBill,
  normalizeCouponCode,
  toPaise,
  validateCouponForCourse,
} from '../../src/utils/checkoutPricing.ts';
import type { CourseEnrollment, PaletteStatus, PaymentOrder, TelegramCommunity } from '../../src/shared/types.ts';

export function createStudentRouter(broadcast: (event: string, payload: unknown) => void) {
  const router = Router();

  router.use((req, res, next) => {
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'student') {
      res.status(401).json({ error: 'Student sign-in required.' });
      return;
    }
    const student = store.read().students.find((s) => s.id === payload.sub);
    if (!student || student.status === 'blocked') {
      res.status(403).json({ error: 'Account unavailable or blocked.' });
      return;
    }
    student.lastActiveAt = new Date().toISOString();
    (req as typeof req & { studentId?: string }).studentId = student.id;
    next();
  });

  const getStudentId = (req: unknown) => (req as { studentId: string }).studentId;

  const buildAvatarProxyUrl = buildStudentAvatarProxyUrl;

  const getMembershipMeta = (commId: string | undefined, studentId: string) => {
    if (!commId) return { membershipStatus: 'no_group' as const, joinedAt: null as string | null };
    const mem = store.read().memberships.find((m) => m.communityId === commId && m.studentId === studentId);
    if (!mem) return { membershipStatus: 'not_joined' as const, joinedAt: null as string | null };
    return { membershipStatus: mem.status, joinedAt: mem.joinedAt || null };
  };

  const computeDaysLeft = (expiresAt?: string): number | null => {
    if (!expiresAt) return null;
    const expiresMs = new Date(expiresAt).getTime();
    if (!Number.isFinite(expiresMs)) return null;
    return calendarDaysLeft(expiresMs, Date.now());
  };

  const resolveStudentInviteUrl = (comm: TelegramCommunity | undefined, studentId: string): string | undefined => {
    if (!comm) return undefined;
    const db = store.read();
    const now = Date.now();
    const newestValid = db.inviteLinks
      .filter(
        (l) =>
          l.communityId === comm.id &&
          l.studentId === studentId &&
          !l.isRevoked &&
          new Date(l.expiresAt).getTime() > now &&
          isValidTelegramInviteUrl(l.inviteUrl),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (newestValid) return newestValid.inviteUrl;
    if (isValidTelegramInviteUrl(comm.inviteUrl)) return comm.inviteUrl.trim();
    return undefined;
  };

  const buildMcqSetLeaderboard = (mcqSetId: string) => {
    return buildMcqSetLeaderboardPayload({ mcqSetId })?.leaderboard || [];
  };

  // ---- Home / Profile / Performance Dashboard ----
  router.get('/dashboard', (req, res) => {
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const student = db.students.find((s) => s.id === studentId)!;

    const myEnrollments = db.enrollments
      .filter((e) => e.studentId === studentId && e.status === 'active')
      .map((e) => {
        const course = db.courses.find((c) => c.id === e.courseId);
        const comm = db.communities.find((c) => c.courseId === e.courseId && c.isEnabled);
        const memMeta = getMembershipMeta(comm?.id, studentId);
        return {
          ...e,
          daysLeft: computeDaysLeft(e.expiresAt),
          course,
          community: comm,
          inviteUrl: resolveStudentInviteUrl(comm, studentId),
          membershipStatus: memMeta.membershipStatus,
          joinedAt: memMeta.joinedAt,
        };
      })
      .filter((e) => e.course && e.course.status === 'published');

    // Only count official (1st) practice attempts toward student headline stats
    const myOfficialPractice = db.practiceAttempts.filter(
      (a) => a.studentId === studentId && a.result && a.isOfficial !== false,
    );
    const myExams = db.examSessions.filter((s) => s.studentId === studentId && s.result);
    const allResults = [...myOfficialPractice.map((a) => a.result!), ...myExams.map((s) => s.result!)];

    const totalCorrect = allResults.reduce((a, r) => a + r.correct, 0);
    const totalIncorrect = allResults.reduce((a, r) => a + r.incorrect, 0);
    const avgScore = allResults.length > 0 ? Math.round(allResults.reduce((a, r) => a + r.percentage, 0) / allResults.length) : 0;
    const bestScore = allResults.length > 0 ? Math.max(...allResults.map((r) => r.percentage)) : 0;
    const overallAccuracy = totalCorrect + totalIncorrect > 0 ? Math.round((totalCorrect / (totalCorrect + totalIncorrect)) * 100) : 0;

    const topicAgg = new Map<string, { correct: number; incorrect: number; total: number }>();
    for (const r of allResults) {
      for (const t of r.topicBreakdown) {
        const cur = topicAgg.get(t.topic) || { correct: 0, incorrect: 0, total: 0 };
        cur.correct += t.correct;
        cur.incorrect += t.incorrect;
        cur.total += t.total;
        topicAgg.set(t.topic, cur);
      }
    }
    const topicPerformance = Array.from(topicAgg.entries()).map(([topic, s]) => ({
      topic,
      accuracy: s.correct + s.incorrect > 0 ? Math.round((s.correct / (s.correct + s.incorrect)) * 100) : 0,
      attempted: s.correct + s.incorrect,
    }));

    const orders = db.payments
      .filter((p) => p.studentId === studentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({
        id: p.id,
        orderCode: p.orderCode,
        courseId: p.courseId,
        courseName: db.courses.find((c) => c.id === p.courseId)?.name || 'Course',
        expectedAmount: p.expectedAmount,
        originalAmount: p.originalAmount,
        discountAmount: p.discountAmount,
        taxAmount: p.taxAmount,
        couponCode: p.couponCode,
        paymentGateway: p.paymentGateway,
        razorpayOrderId: p.razorpayOrderId,
        razorpayPaymentId: p.razorpayPaymentId,
        enrollmentStatus: p.enrollmentStatus,
        failureReason: p.failureReason,
        status: p.status,
        utrReference: p.utrReference,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }));

    res.json({
      student,
      avatarProxyUrl: buildAvatarProxyUrl(student.id),
      enrollments: myEnrollments,
      orders,
      performance: {
        practiceAttempts: myOfficialPractice.length,
        liveExams: myExams.length,
        avgScore,
        bestScore,
        overallAccuracy,
        totalCorrect,
        totalIncorrect,
        topicPerformance,
      },
      recentExams: myExams.slice(0, 6).map((s) => ({
        sessionId: s.id,
        examId: s.examinationId,
        examTitle: db.examinations.find((e) => e.id === s.examinationId)?.title || 'Exam',
        result: s.result,
        rank: s.rank,
        submittedAt: s.submittedAt,
      })),
      notifications: db.notifications.filter((n) => !n.studentId || n.studentId === studentId).slice(0, 10),
    });
  });

  // ---- Courses & Hierarchy (Strict Access Control + Validity Days Left) ----
  router.get('/courses', (req, res) => {
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const catalog = db.courses
      .filter((c) => c.status === 'published')
      .map((c) => {
        const hasAccess = store.hasActiveEnrollment(studentId, c.id);
        const courseEnrs = db.enrollments
          .filter((e) => e.studentId === studentId && e.courseId === c.id)
          .sort((a, b) => new Date(b.grantedAt).getTime() - new Date(a.grantedAt).getTime());
        const enr = courseEnrs.find((e) => e.status === 'active') || courseEnrs[0];
        const courseSubjects = db.subjects.filter((s) => s.courseId === c.id);
        const subjectIds = new Set(courseSubjects.map((s) => s.id));
        const courseChapters = db.chapters.filter((ch) => subjectIds.has(ch.subjectId) && ch.isPublished);
        const chapterIds = new Set(courseChapters.map((ch) => ch.id));
        const courseMcqSets = db.mcqSets.filter((m) => chapterIds.has(m.chapterId) && m.status === 'published');
        const mcqSetIds = new Set(courseMcqSets.map((m) => m.id));
        const questionCount = db.questions.filter((q) => mcqSetIds.has(q.mcqSetId)).length;

        const subjectCount = courseSubjects.length;
        const chapterCount = courseChapters.length;
        const mcqSetCount = courseMcqSets.length;
        const comm = db.communities.find((cm) => cm.courseId === c.id && cm.isEnabled);
        const memMeta = getMembershipMeta(comm?.id, studentId);
        const daysLeft = enr?.status === 'active' ? computeDaysLeft(enr.expiresAt) : null;
        return {
          ...c,
          hasAccess,
          isEnrolled: Boolean(enr && enr.status === 'active') || (c.isFree && hasAccess),
          enrollmentStatus: hasAccess ? (enr?.status === 'active' ? 'active' : 'free') : enr?.status || 'locked',
          grantedAt: enr?.status === 'active' ? enr.grantedAt : undefined,
          expiresAt: enr?.status === 'active' ? enr.expiresAt : undefined,
          daysLeft,
          subjectCount,
          chapterCount,
          mcqSetCount,
          questionCount,
          hasCommunity: Boolean(comm),
          communityName: comm?.groupName,
          inviteUrl: hasAccess ? resolveStudentInviteUrl(comm, studentId) : undefined,
          membershipStatus: hasAccess ? memMeta.membershipStatus : 'no_group',
          joinedAt: hasAccess ? memMeta.joinedAt : null,
        };
      });
    res.json({ courses: catalog });
  });

  router.post('/courses/:courseId/verify-group', async (req, res) => {
    const studentId = getStudentId(req);
    const db = store.read();
    const student = db.students.find((s) => s.id === studentId);
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!student || !course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    if (!store.hasActiveEnrollment(studentId, course.id)) {
      res.status(403).json({ error: 'Enroll in this course first.' });
      return;
    }
    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    if (!comm) {
      res.status(404).json({ error: 'No Telegram group is linked to this course yet.' });
      return;
    }

    const existing = db.memberships.find((m) => m.communityId === comm.id && m.studentId === studentId);
    const check = await getTelegramChatMember(comm.telegramGroupId, student.telegramId);
    if (!check.ok) {
      res.json({
        joined: existing?.status === 'active',
        membershipStatus: existing?.status || 'not_joined',
        detail: check.detail || 'Could not verify group membership yet. Make sure the bot is an admin in the group.',
      });
      return;
    }

    if (check.isMember) {
      const wasActive = existing?.status === 'active';
      const nowIso = new Date().toISOString();
      if (existing) {
        existing.status = 'active';
        existing.joinedAt = existing.joinedAt || nowIso;
        existing.removedAt = undefined;
      } else {
        db.memberships.push({
          id: uid('mem'),
          communityId: comm.id,
          studentId,
          status: 'active',
          joinedAt: nowIso,
        });
      }
      if (!wasActive) {
        db.notifications.unshift({
          id: uid('ntf'),
          studentId,
          type: 'community_verified',
          title: `Verified in ${comm.groupName}`,
          body: `Your membership in ${comm.groupName} is verified and updated on the student website.`,
          channel: 'telegram_bot',
          status: 'sent',
          createdAt: nowIso,
        });
        await sendTelegramMessage(
          student.telegramId,
          `✅ <b>Group Membership Verified!</b>\nYou are verified in <b>${escapeTelegramHtml(comm.groupName)}</b> (${escapeTelegramHtml(course.name)}).`,
        );
      }
      await store.saveNow();
      broadcast('community:updated', { communityId: comm.id, studentId, courseId: course.id, status: 'active' });
      broadcast('course:updated', { courseId: course.id, studentId });
      res.json({ joined: true, membershipStatus: 'active', joinedAt: existing?.joinedAt || nowIso });
      return;
    }

    res.json({
      joined: false,
      membershipStatus: existing?.status || 'not_joined',
      detail: 'You are not in the Telegram group yet. Tap Join Course Group first, then tap Verify Join.',
    });
  });

  router.get('/courses/:courseId/hierarchy', (req, res) => {
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const hasAccess = store.hasActiveEnrollment(studentId, course.id);
    if (!hasAccess) {
      res.status(403).json({ error: 'Course access required. Please purchase this course to unlock its subjects and tests.' });
      return;
    }

    const enr = db.enrollments.find((e) => e.studentId === studentId && e.courseId === course.id && e.status === 'active');

    const subjects = db.subjects
      .filter((s) => s.courseId === course.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => ({
        ...s,
        icon: s.icon || 'BookOpen',
        chapters: db.chapters
          .filter((ch) => ch.subjectId === s.id && ch.isPublished)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((ch) => ({
            ...ch,
            mcqSets: db.mcqSets
              .filter((m) => m.chapterId === ch.id && m.status === 'published')
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((m) => {
                const studentAttempts = db.practiceAttempts
                  .filter((a) => a.studentId === studentId && a.mcqSetId === m.id && a.status === 'submitted' && a.result)
                  .sort((a, b) => (a.submittedAt || a.startedAt).localeCompare(b.submittedAt || b.startedAt));
                const official = studentAttempts.find((a) => a.isOfficial) || studentAttempts[0] || null;
                const board = buildMcqSetLeaderboard(m.id);
                const myBoardRow = board.find((r) => r.studentId === studentId);
                return {
                  ...m,
                  questionCount: db.questions.filter((q) => q.mcqSetId === m.id).length,
                  attemptsUsed: studentAttempts.length,
                  totalParticipants: board.length,
                  officialAttempt: official && official.result
                    ? {
                        finalScore: official.result.finalScore,
                        maxMarks: official.result.maxMarks,
                        percentage: official.result.percentage,
                        accuracy: official.result.accuracy,
                        timeTakenSeconds: official.result.timeTakenSeconds,
                        submittedAt: official.submittedAt || official.startedAt,
                        rank: myBoardRow?.rank ?? null,
                      }
                    : null,
                };
              }),
          })),
      }));

    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    const resolvedInvite = resolveStudentInviteUrl(comm, studentId);
    const memMeta = getMembershipMeta(comm?.id, studentId);

    res.json({
      course,
      enrollment: enr ? { grantedAt: enr.grantedAt, expiresAt: enr.expiresAt, daysLeft: computeDaysLeft(enr.expiresAt) } : null,
      subjects,
      community: comm
        ? {
            groupName: comm.groupName,
            inviteUrl: resolvedInvite,
            membershipStatus: memMeta.membershipStatus,
            joinedAt: memMeta.joinedAt,
          }
        : null,
    });
  });

  // ---- MCQ Test / Practice Engine (1st Attempt = Official, Unlimited Reattempts) ----
  router.post('/practice/start', async (req, res) => {
    const parsed = z.object({ mcqSetId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'mcqSetId required.' });
      return;
    }
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const set = db.mcqSets.find((m) => m.id === parsed.data.mcqSetId && m.status === 'published');
    if (!set) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    const ch = db.chapters.find((c) => c.id === set.chapterId);
    const sub = db.subjects.find((s) => s.id === ch?.subjectId);
    if (!sub || !store.hasActiveEnrollment(studentId, sub.courseId)) {
      res.status(403).json({ error: 'Access denied. Enroll in this course to attempt this test.' });
      return;
    }

    const previousSubmitted = db.practiceAttempts.filter(
      (a) => a.studentId === studentId && a.mcqSetId === set.id && a.status === 'submitted',
    ).length;

    const qs = db.questions.filter((q) => q.mcqSetId === set.id);
    const attempt = {
      id: uid('pr'),
      studentId,
      mcqSetId: set.id,
      attemptNumber: previousSubmitted + 1,
      isOfficial: previousSubmitted === 0,
      startedAt: new Date().toISOString(),
      status: 'in_progress' as const,
      answers: {},
    };
    db.practiceAttempts.push(attempt);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.practiceAttempts = db.practiceAttempts.filter((a) => a.id !== attempt.id);
      res.status(500).json({ error: saved.error || 'Failed to save attempt to Supabase.' });
      return;
    }

    res.json({
      attemptId: attempt.id,
      attemptNumber: attempt.attemptNumber,
      isOfficial: attempt.isOfficial,
      mcqSet: set,
      // Answer key strictly withheld during the test
      questions: qs.map((q) => ({
        id: q.id,
        questionText: q.questionText,
        options: q.options,
        topicTag: q.topicTag,
        difficulty: q.difficulty,
      })),
    });
  });

  router.post('/practice/:attemptId/answer', (req, res) => {
    const parsed = z.object({
      questionId: z.string().min(1),
      selectedIndex: z.number().int().min(0).max(3).nullable(),
      isMarkedForReview: z.boolean().default(false),
      responseTimeSeconds: z.number().min(0).max(7200).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid answer payload.' });
      return;
    }
    const db = store.read();
    const attempt = db.practiceAttempts.find((a) => a.id === req.params.attemptId && a.studentId === getStudentId(req));
    if (!attempt || attempt.status !== 'in_progress') {
      res.status(404).json({ error: 'Active attempt not found.' });
      return;
    }
    const prevRecord = attempt.answers[parsed.data.questionId];
    attempt.answers[parsed.data.questionId] = {
      questionId: parsed.data.questionId,
      selectedIndex: parsed.data.selectedIndex,
      isMarkedForReview: parsed.data.isMarkedForReview,
      responseTimeSeconds: parsed.data.responseTimeSeconds ?? prevRecord?.responseTimeSeconds,
      updatedAt: new Date().toISOString(),
    };
    store.save();
    res.json({ saved: true });
  });

  router.post('/practice/:attemptId/submit', async (req, res) => {
    const studentId = getStudentId(req);
    const db = store.read();
    const attempt = db.practiceAttempts.find((a) => a.id === req.params.attemptId && a.studentId === studentId);
    if (!attempt) {
      res.status(404).json({ error: 'Attempt not found.' });
      return;
    }
    if (attempt.status === 'submitted' && attempt.result) {
      const board = buildMcqSetLeaderboard(attempt.mcqSetId);
      const myRow = board.find((r) => r.studentId === studentId);
      res.json({
        result: attempt.result,
        review: [],
        isOfficial: Boolean(attempt.isOfficial),
        attemptNumber: attempt.attemptNumber || 1,
        rank: myRow?.rank ?? null,
      });
      return;
    }

    const set = db.mcqSets.find((m) => m.id === attempt.mcqSetId)!;
    const qs = db.questions.filter((q) => q.mcqSetId === set.id);
    const ansMap: Record<string, number | null> = {};
    for (const q of qs) ansMap[q.id] = attempt.answers[q.id]?.selectedIndex ?? null;

    const timeTaken = Math.max(1, Math.floor((Date.now() - new Date(attempt.startedAt).getTime()) / 1000));
    const scored = scoreAttempt({
      questions: qs,
      answers: ansMap,
      marksPerCorrect: set.marksPerCorrect,
      negativeMarking: set.negativeMarking,
      timeTakenSeconds: timeTaken,
    });

    // Race-safe check: only the FIRST submitted attempt for this student & MCQ set is official
    const priorOfficial = db.practiceAttempts.find(
      (a) => a.studentId === studentId && a.mcqSetId === attempt.mcqSetId && a.status === 'submitted' && a.id !== attempt.id,
    );
    const alreadySubmittedCount = db.practiceAttempts.filter(
      (a) => a.studentId === studentId && a.mcqSetId === attempt.mcqSetId && a.status === 'submitted' && a.id !== attempt.id,
    ).length;

    attempt.attemptNumber = alreadySubmittedCount + 1;
    attempt.isOfficial = !priorOfficial;
    attempt.status = 'submitted';
    attempt.submittedAt = new Date().toISOString();
    attempt.result = scored;
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save practice score to Supabase.' });
      return;
    }

    const board = buildMcqSetLeaderboard(attempt.mcqSetId);
    const myRow = board.find((r) => r.studentId === studentId);

    if (attempt.isOfficial) {
      broadcast('practice:leaderboard_updated', {
        mcqSetId: attempt.mcqSetId,
        studentId,
      });
    }

    const review = set.showExplanations
      ? qs.map((q) => ({
          id: q.id,
          questionText: q.questionText,
          options: q.options,
          selectedIndex: ansMap[q.id],
          correctOptionIndex: q.correctOptionIndex,
          explanation: q.explanation,
          topicTag: q.topicTag,
          isMarkedForReview: Boolean(attempt.answers[q.id]?.isMarkedForReview),
        }))
      : [];

    res.json({
      result: scored,
      review,
      isOfficial: attempt.isOfficial,
      attemptNumber: attempt.attemptNumber,
      rank: myRow?.rank ?? null,
      totalParticipants: board.length,
    });
  });

  router.get('/practice/:mcqSetId/leaderboard', (req, res) => {
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const set = db.mcqSets.find((m) => m.id === req.params.mcqSetId);
    if (!set) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    const ch = db.chapters.find((c) => c.id === set.chapterId);
    const sub = db.subjects.find((s) => s.id === ch?.subjectId);
    if (!sub || !store.hasActiveEnrollment(studentId, sub.courseId)) {
      res.status(403).json({ error: 'Course access required to view leaderboard.' });
      return;
    }
    const accessCheck = isMcqSetResultAccessibleToStudent(set);
    if (!accessCheck.accessible || (ch && !ch.isPublished)) {
      res.status(403).json({ error: accessCheck.reason || 'Leaderboard is not published yet.' });
      return;
    }
    const payload = buildMcqSetLeaderboardPayload({
      mcqSetId: set.id,
      currentStudentId: studentId,
      includeUsername: false,
    });
    if (!payload) {
      res.status(404).json({ error: 'MCQ set leaderboard unavailable.' });
      return;
    }
    res.json(payload);
  });

  // ---- Telegram Group Live Quizzes (Conducted exclusively inside linked Telegram groups) ----
  router.get('/exams', (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const exams = db.examinations
      .filter((e) => e.status !== 'draft')
      .map((e) => {
        const eligible = e.eligibilityType === 'all_students' || store.hasActiveEnrollment(studentId, e.courseId);
        const course = db.courses.find((c) => c.id === e.courseId);
        const comm = db.communities.find((c) => c.courseId === e.courseId && c.isEnabled);
        const sentPolls = db.telegramQuizPolls.filter((p) => p.examinationId === e.id);
        const quizAnswers = db.telegramQuizAnswers.filter((a) => a.examinationId === e.id && a.studentId === studentId);
        const savedSession = db.examSessions.find(
          (s) => s.examinationId === e.id && s.studentId === studentId && Boolean(s.result),
        );
        const totalQuestions = e.snapshotQuestions.length || e.questionCount || savedSession?.result?.totalQuestions || 0;
        const ranked = buildGroupQuizLeaderboard(e);
        const myRow = ranked.find((r) => r.studentId === studentId) || null;
        const maxMarks = myRow?.maxMarks ?? totalQuestions * e.marksPerCorrect;
        const resolvedInvite = eligible ? resolveStudentInviteUrl(comm, studentId) || '' : '';

        return {
          id: e.id,
          title: e.title,
          description: e.description,
          courseName: course?.name || 'Course',
          durationMinutes: e.durationMinutes,
          timePerQuestionSeconds: e.timePerQuestionSeconds ?? 30,
          totalQuestions,
          sentPolls: sentPolls.length,
          totalParticipants: ranked.length,
          maxMarks,
          marksPerCorrect: e.marksPerCorrect,
          negativeMarking: e.negativeMarking,
          scheduledStartAt: e.scheduledStartAt,
          scheduledEndAt: e.scheduledEndAt,
          status: e.status,
          eligible,
          community: comm
            ? {
                groupName: comm.groupName,
                inviteUrl: resolvedInvite,
              }
            : null,
          myAnsweredCount: quizAnswers.length || savedSession?.result?.attempted || 0,
          myCorrectCount: myRow?.correct ?? savedSession?.result?.correct ?? 0,
          myScore: myRow ? myRow.finalScore : savedSession?.result ? savedSession.result.finalScore : null,
          myRank: myRow ? myRow.rank : savedSession?.rank ?? null,
        };
      });
    res.json({ exams });
  });

  const groupOnlyQuizError = 'Live quizzes run exclusively inside the course Telegram group via bot polls. Please open your Telegram group to participate.';
  router.post('/exams/:examId/join', (_req, res) => {
    res.status(403).json({ error: groupOnlyQuizError });
  });
  router.post('/exams/:examId/answer', (_req, res) => {
    res.status(403).json({ error: groupOnlyQuizError });
  });
  router.post('/exams/:examId/submit', (_req, res) => {
    res.status(403).json({ error: groupOnlyQuizError });
  });

  // ---- Student Payments & Orders (Custom UPI + QR + OCR + Verification) ----
  router.get('/payments', async (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const orders = await Promise.all(
      db.payments
        .filter((p) => p.studentId === studentId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(async (p) => {
          const courseName = db.courses.find((c) => c.id === p.courseId)?.name || 'Course';
          const normalizedStatus = normalizePaymentStatus(p.status);
          const paymentReference = p.paymentReference || p.orderCode;
          const upiUri =
            db.settings.upiId &&
            (normalizedStatus === 'INITIATED' ||
              normalizedStatus === 'WAITING_FOR_PAYMENT' ||
              normalizedStatus === 'RECEIPT_RECEIVED')
              ? buildUpiPaymentUri({
                  upiId: db.settings.upiId,
                  merchantName: db.settings.upiMerchantName || db.settings.platformName || 'Adyansh Academy',
                  amountInr: p.expectedAmount,
                  paymentReference,
                  orderCode: p.orderCode,
                })
              : '';
          const qrDataUrl = upiUri ? await QRCode.toDataURL(upiUri, { width: 280, margin: 1 }) : '';
          return {
            ...p,
            status: normalizedStatus,
            paymentReference,
            courseName,
            hasReceiptImage: Boolean(p.receiptStorageKey && !p.receiptDeletedAt),
            verificationMessage: normalizedStatus === 'UNDER_VERIFICATION' ? UNDER_VERIFICATION_MESSAGE : undefined,
            upiUri: upiUri || undefined,
            qrDataUrl: qrDataUrl || undefined,
          };
        }),
    );
    res.json({
      orders,
      razorpayConfigured: isRazorpayConfigured(),
      upiId: db.settings.upiId,
      upiMerchantName: db.settings.upiMerchantName || db.settings.platformName || 'Adyansh Academy',
      instructions: db.settings.paymentInstructions,
    });
  });

  // ---- Single-Page Razorpay Checkout & Coupon APIs ----
  router.get('/checkout/:courseId', (req, res) => {
    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const student = db.students.find((s) => s.id === studentId)!;
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!course) {
      res.status(404).json({ error: 'Course not found or no longer available.' });
      return;
    }
    const alreadyEnrolled = store.hasActiveEnrollment(studentId, course.id);
    const courseSubjects = db.subjects.filter((s) => s.courseId === course.id);
    const subjectIds = new Set(courseSubjects.map((s) => s.id));
    const chapterCount = db.chapters.filter((ch) => subjectIds.has(ch.subjectId) && ch.isPublished).length;
    const chapterIds = new Set(
      db.chapters.filter((ch) => subjectIds.has(ch.subjectId) && ch.isPublished).map((ch) => ch.id),
    );
    const mcqSetCount = db.mcqSets.filter((m) => chapterIds.has(m.chapterId) && m.status === 'published').length;
    const comm = db.communities.find((cm) => cm.courseId === course.id && cm.isEnabled);

    const taxRatePercent = Number(db.settings.taxRatePercent || 0);
    const bill = computeCheckoutBill({
      coursePriceInr: course.isFree ? 0 : course.priceInr,
      taxRatePercent,
    });

    res.json({
      course: {
        ...course,
        subjectCount: courseSubjects.length,
        chapterCount,
        mcqSetCount,
        hasCommunity: Boolean(comm),
        communityName: comm?.groupName,
      },
      alreadyEnrolled,
      billingPrefill: {
        fullName: student.name || '',
        email: student.email || '',
        mobile: student.mobile || '',
      },
      bill,
      gateway: {
        razorpayConfigured: isRazorpayConfigured(),
        keyId: isRazorpayConfigured() ? getPublicRazorpayKeyId() : '',
        currency: 'INR',
      },
    });
  });

  router.post('/checkout/:courseId/quote', (req, res) => {
    const parsed = z.object({ couponCode: z.string().optional().default('') }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coupon request.' });
      return;
    }
    const studentId = getStudentId(req);
    const db = store.read();
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const taxRatePercent = Number(db.settings.taxRatePercent || 0);
    const trimmed = normalizeCouponCode(parsed.data.couponCode);
    if (!trimmed) {
      res.json({
        valid: true,
        bill: computeCheckoutBill({ coursePriceInr: course.isFree ? 0 : course.priceInr, taxRatePercent }),
      });
      return;
    }
    const check = validateCouponForCourse({
      code: trimmed,
      course,
      coupons: db.coupons || [],
      studentId,
      payments: db.payments,
    });
    if (!check.valid || !check.coupon) {
      res.status(400).json({
        valid: false,
        error: check.error || 'Coupon is not valid for this order.',
        bill: computeCheckoutBill({ coursePriceInr: course.isFree ? 0 : course.priceInr, taxRatePercent }),
      });
      return;
    }
    const bill = computeCheckoutBill({
      coursePriceInr: course.isFree ? 0 : course.priceInr,
      coupon: check.coupon,
      taxRatePercent,
    });
    res.json({ valid: true, bill });
  });

  router.post('/checkout/:courseId/create-order', async (req, res) => {
    const parsed = z
      .object({
        fullName: z.string().trim().min(2, 'Enter your full name.').max(120),
        email: z.string().trim().email('Enter a valid email address.').max(160),
        mobile: z
          .string()
          .trim()
          .regex(/^[0-9+\-\s()]{8,20}$/, 'Enter a valid mobile number.'),
        couponCode: z.string().optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please complete your billing details.' });
      return;
    }

    const studentId = getStudentId(req);
    store.purgeExpiredEnrollments(studentId);
    const db = store.read();
    const student = db.students.find((s) => s.id === studentId);
    const course = db.courses.find((c) => c.id === req.params.courseId && c.status === 'published');
    if (!student || !course) {
      res.status(404).json({ error: 'Course not found or unavailable.' });
      return;
    }
    if (store.hasActiveEnrollment(studentId, course.id)) {
      res.status(409).json({
        error: 'You are already enrolled in this course.',
        alreadyEnrolled: true,
      });
      return;
    }

    // Re-validate coupon server-side
    const taxRatePercent = Number(db.settings.taxRatePercent || 0);
    let appliedCoupon = null;
    const cleanedCoupon = normalizeCouponCode(parsed.data.couponCode);
    if (cleanedCoupon) {
      const check = validateCouponForCourse({
        code: cleanedCoupon,
        course,
        coupons: db.coupons || [],
        studentId,
        payments: db.payments,
      });
      if (!check.valid || !check.coupon) {
        res.status(400).json({ error: check.error || 'Applied coupon is no longer valid.' });
        return;
      }
      appliedCoupon = check.coupon;
    }

    if (!Number.isFinite(Number(course.priceInr)) || Number(course.priceInr) < 0) {
      res.status(400).json({ error: 'Course pricing is invalid. Please contact support.' });
      return;
    }

    const bill = computeCheckoutBill({
      coursePriceInr: course.isFree ? 0 : Number(course.priceInr),
      coupon: appliedCoupon,
      taxRatePercent,
    });

    // Save student contact info for convenience on future checkouts
    student.email = parsed.data.email;
    if (!student.mobile || parsed.data.mobile.length >= 10) {
      student.mobile = parsed.data.mobile;
    }

    const nowIso = new Date().toISOString();
    const orderCode = `AA-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const paymentReference = generatePaymentReference(orderCode);

    // Handle 100%-discounted / free course enrollment server-side without hitting Razorpay
    if (bill.finalAmountPaise === 0) {
      const order: PaymentOrder = {
        id: uid('pay'),
        orderCode,
        paymentReference,
        studentId,
        studentMobile: parsed.data.mobile,
        billingName: parsed.data.fullName,
        billingEmail: parsed.data.email,
        billingMobile: parsed.data.mobile,
        courseId: course.id,
        originalAmount: bill.originalAmount,
        discountAmount: bill.discountAmount,
        taxRatePercent: bill.taxRatePercent,
        taxAmount: bill.taxAmount,
        finalAmount: 0,
        expectedAmount: 0,
        currency: 'INR',
        couponId: appliedCoupon?.id,
        couponCode: appliedCoupon?.code,
        couponUsageRecorded: Boolean(appliedCoupon),
        paymentGateway: course.isFree ? 'free' : 'coupon_100',
        paymentMethod: 'razorpay',
        status: 'VERIFIED',
        utrReference: appliedCoupon ? `COUPON-${appliedCoupon.code}` : 'FREE-ENROLLMENT',
        razorpaySignatureVerified: false,
        verificationTimestamp: nowIso,
        enrollmentStatus: 'active',
        verifiedBy: appliedCoupon ? 'Coupon Checkout' : 'Free Enrollment',
        verifiedAt: nowIso,
        reviewerNotes: '',
        screenshotUrl: '',
        createdAt: nowIso,
        updatedAt: nowIso,
        logs: [
          {
            id: uid('plog'),
            action: 'VERIFIED',
            actor: 'System',
            note: appliedCoupon
              ? `100% discount coupon ${appliedCoupon.code} verified. Course activated immediately.`
              : 'Free course enrolled immediately.',
            at: nowIso,
          },
        ],
      };
      if (appliedCoupon) {
        appliedCoupon.usedCount = Number(appliedCoupon.usedCount || 0) + 1;
        appliedCoupon.updatedAt = nowIso;
      }
      const expiresAt = new Date(Date.now() + (course.validityDays || 180) * 86_400_000).toISOString();
      const enr: CourseEnrollment = {
        id: uid('enr'),
        studentId,
        courseId: course.id,
        source: course.isFree ? 'free' : 'payment',
        paymentOrderId: order.id,
        grantedAt: nowIso,
        expiresAt,
        status: 'active',
      };
      db.payments.unshift(order);
      db.enrollments.push(enr);
      const saved = await store.saveNow();
      if (!saved.ok) {
        db.payments = db.payments.filter((p) => p.id !== order.id);
        db.enrollments = db.enrollments.filter((e) => e.id !== enr.id);
        res.status(500).json({ error: saved.error || 'Failed to activate course.' });
        return;
      }
      broadcast('payment:updated', { orderId: order.id, status: 'VERIFIED' });
      broadcast('enrollment:granted', { studentId, courseId: course.id, orderId: order.id });
      broadcast('course:updated', { courseId: course.id });
      res.status(201).json({
        freeActivated: true,
        order: { ...order, courseName: course.name, courseThumbnailUrl: course.thumbnailUrl },
        bill,
      });
      return;
    }

    if (!isRazorpayConfigured()) {
      res.status(503).json({
        error: 'Online payments are temporarily unavailable. Please configure Razorpay credentials on the server.',
      });
      return;
    }

    let rzpOrder;
    try {
      rzpOrder = await createRazorpayOrder({
        amountPaise: bill.finalAmountPaise,
        currency: 'INR',
        receipt: orderCode,
        notes: {
          orderCode,
          courseId: course.id,
          courseName: course.name.slice(0, 60),
          studentId,
          couponCode: appliedCoupon?.code || '',
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to create Razorpay payment order. Please try again.',
      });
      return;
    }

    const order: PaymentOrder = {
      id: uid('pay'),
      orderCode,
      paymentReference,
      studentId,
      studentMobile: parsed.data.mobile,
      billingName: parsed.data.fullName,
      billingEmail: parsed.data.email,
      billingMobile: parsed.data.mobile,
      courseId: course.id,
      originalAmount: bill.originalAmount,
      discountAmount: bill.discountAmount,
      taxRatePercent: bill.taxRatePercent,
      taxAmount: bill.taxAmount,
      finalAmount: bill.finalAmount,
      expectedAmount: bill.finalAmount,
      currency: 'INR',
      couponId: appliedCoupon?.id,
      couponCode: appliedCoupon?.code,
      couponUsageRecorded: false,
      paymentGateway: 'razorpay',
      paymentMethod: 'razorpay',
      razorpayOrderId: rzpOrder.id,
      razorpaySignatureVerified: false,
      enrollmentStatus: 'pending',
      status: 'WAITING_FOR_PAYMENT',
      utrReference: '',
      screenshotUrl: '',
      reviewerNotes: '',
      createdAt: nowIso,
      updatedAt: nowIso,
      logs: [
        {
          id: uid('plog'),
          action: 'ORDER_CREATED',
          actor: student.name,
          note: `Razorpay order ${rzpOrder.id} created for ₹${bill.finalAmount}${appliedCoupon ? ` (coupon ${appliedCoupon.code} applied)` : ''}.`,
          metadata: { razorpayOrderId: rzpOrder.id, amountPaise: bill.finalAmountPaise, couponCode: appliedCoupon?.code || null },
          at: nowIso,
        },
      ],
    };

    db.payments.unshift(order);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.payments = db.payments.filter((p) => p.id !== order.id);
      res.status(500).json({ error: saved.error || 'Could not record payment order.' });
      return;
    }

    res.status(201).json({
      freeActivated: false,
      order: {
        ...order,
        courseName: course.name,
        courseThumbnailUrl: course.thumbnailUrl,
      },
      bill,
      razorpay: {
        keyId: getPublicRazorpayKeyId(),
        orderId: rzpOrder.id,
        amountPaise: bill.finalAmountPaise,
        currency: 'INR',
        name: db.settings.platformName || 'Adyansh Academy',
        description: course.name.slice(0, 120),
        prefill: {
          name: parsed.data.fullName,
          email: parsed.data.email,
          contact: parsed.data.mobile,
        },
      },
    });
  });

  router.post('/payments/:orderId/verify-razorpay', async (req, res) => {
    const parsed = z
      .object({
        razorpay_order_id: z.string().trim().regex(RAZORPAY_ORDER_ID_RE, 'Invalid Razorpay order ID format.'),
        razorpay_payment_id: z.string().trim().regex(RAZORPAY_PAYMENT_ID_RE, 'Invalid Razorpay payment ID format.'),
        razorpay_signature: z.string().trim().regex(RAZORPAY_SIGNATURE_RE, 'Invalid Razorpay signature format.'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      logPaymentSecurityEvent('verify_invalid_payload', { orderId: req.params.orderId });
      res.status(400).json({
        verified: false,
        error: parsed.error.issues[0]?.message || 'Incomplete or invalid payment verification parameters.',
      });
      return;
    }

    const studentId = getStudentId(req);
    const db = store.read();
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ verified: false, error: 'Payment order not found.' });
      return;
    }
    if (order.paymentGateway !== 'razorpay') {
      res.status(400).json({ verified: false, error: 'This order does not use Razorpay checkout.' });
      return;
    }
    const course = db.courses.find((c) => c.id === order.courseId);

    if (isRefundOrLockedOrderStatus(order.status)) {
      res.status(409).json({
        verified: false,
        status: normalizePaymentStatus(order.status),
        error: 'This payment order is closed and cannot be re-verified.',
      });
      return;
    }

    if (order.status === 'VERIFIED' && order.enrollmentStatus === 'active') {
      if (order.razorpayPaymentId && order.razorpayPaymentId !== parsed.data.razorpay_payment_id) {
        logPaymentSecurityEvent('verify_replay_different_payment_id', {
          orderCode: order.orderCode,
          attemptedPaymentId: parsed.data.razorpay_payment_id,
        });
        res.status(409).json({
          verified: false,
          error: 'Order is already verified with a different payment transaction.',
        });
        return;
      }
      const activeEnr = store.hasActiveEnrollment(studentId, order.courseId);
      res.json({
        verified: activeEnr,
        status: 'VERIFIED',
        enrolled: activeEnr,
        alreadyVerified: true,
        order: { ...order, courseName: course?.name || 'Course', courseThumbnailUrl: course?.thumbnailUrl || '' },
      });
      return;
    }

    if (!order.razorpayOrderId || !RAZORPAY_ORDER_ID_RE.test(order.razorpayOrderId)) {
      logPaymentSecurityEvent('verify_missing_db_rzp_order_id', { orderCode: order.orderCode });
      res.status(400).json({
        verified: false,
        error: 'Order is missing a valid server-issued Razorpay order ID.',
      });
      return;
    }

    if (order.razorpayOrderId !== parsed.data.razorpay_order_id) {
      logPaymentSecurityEvent('verify_order_id_mismatch', {
        orderCode: order.orderCode,
        providedOrderId: parsed.data.razorpay_order_id,
      });
      res.status(400).json({
        verified: false,
        error: 'Razorpay order ID does not match this checkout order.',
      });
      return;
    }

    if (isRazorpayOrderExpired(order)) {
      logPaymentSecurityEvent('verify_order_expired', { orderCode: order.orderCode });
      res.status(400).json({
        verified: false,
        status: normalizePaymentStatus(order.status),
        error: 'This checkout order has expired. Please start a new payment.',
      });
      return;
    }

    const dupOrder = findOrderUsingRazorpayPaymentId(db.payments, parsed.data.razorpay_payment_id, order.id);
    if (dupOrder) {
      logPaymentSecurityEvent('verify_duplicate_payment_id', {
        orderCode: order.orderCode,
        duplicateOrderCode: dupOrder.orderCode,
      });
      res.status(409).json({
        verified: false,
        error: 'This payment ID has already been used for another order.',
      });
      return;
    }

    // 1. Verify HMAC-SHA256 signature FIRST using server-only RAZORPAY_KEY_SECRET
    const signatureOk = verifyRazorpayCheckoutSignature({
      razorpayOrderId: parsed.data.razorpay_order_id,
      razorpayPaymentId: parsed.data.razorpay_payment_id,
      razorpaySignature: parsed.data.razorpay_signature,
    });
    if (!signatureOk) {
      const nowIso = new Date().toISOString();
      order.status = 'REVIEW_REQUIRED';
      order.reviewReason = 'Payment signature verification failed.';
      order.enrollmentStatus = 'pending';
      order.updatedAt = nowIso;
      order.logs.push({
        id: uid('plog'),
        action: 'SIGNATURE_FAILED',
        actor: 'Security Verifier',
        note: `Invalid Razorpay signature received for payment ${parsed.data.razorpay_payment_id}. Course kept locked.`,
        at: nowIso,
      });
      await store.saveNow();
      logPaymentSecurityEvent('verify_signature_failed', {
        orderCode: order.orderCode,
        razorpayPaymentId: parsed.data.razorpay_payment_id,
      });
      res.status(400).json({
        verified: false,
        status: 'REVIEW_REQUIRED',
        enrolled: false,
        error: 'Payment signature could not be verified. Your course has not been activated.',
      });
      return;
    }

    // 2. Confirm directly with Razorpay server-side API (never trust frontend callback alone)
    let rzpPayment;
    try {
      rzpPayment = await fetchRazorpayPayment(parsed.data.razorpay_payment_id);
    } catch (err) {
      const nowIso = new Date().toISOString();
      order.status = 'UNDER_VERIFICATION';
      order.razorpayPaymentId = parsed.data.razorpay_payment_id;
      order.enrollmentStatus = 'pending';
      order.updatedAt = nowIso;
      order.logs.push({
        id: uid('plog'),
        action: 'GATEWAY_LOOKUP_PENDING',
        actor: 'Security Verifier',
        note: 'Unable to reach Razorpay API to confirm capture. Course kept locked.',
        at: nowIso,
      });
      await store.saveNow();
      logPaymentSecurityEvent('verify_gateway_lookup_failed', {
        orderCode: order.orderCode,
        razorpayPaymentId: parsed.data.razorpay_payment_id,
      });
      res.status(202).json({
        verified: false,
        pending: true,
        enrolled: false,
        status: 'UNDER_VERIFICATION',
        message: 'Payment verification is pending confirmation from Razorpay. Your course will activate automatically once capture is confirmed.',
        order: { ...order, courseName: course?.name || 'Course', courseThumbnailUrl: course?.thumbnailUrl || '' },
      });
      return;
    }

    // 3. Strictly verify order ID, exact integer paise amount, and INR currency against database order
    const expectedAmountPaise = toPaise(order.finalAmount ?? order.expectedAmount);
    const matchCheck = verifyRazorpayPaymentMatchesOrder({
      order,
      payment: rzpPayment,
      expectedAmountPaise,
    });
    if (!matchCheck.ok) {
      const nowIso = new Date().toISOString();
      order.status = 'REVIEW_REQUIRED';
      order.reviewReason = matchCheck.reason;
      order.razorpayPaymentId = rzpPayment.id;
      order.enrollmentStatus = 'pending';
      order.updatedAt = nowIso;
      order.logs.push({
        id: uid('plog'),
        action: 'PAYMENT_MISMATCH',
        actor: 'Security Verifier',
        note: `${matchCheck.reason} Course kept locked.`,
        at: nowIso,
      });
      await store.saveNow();
      logPaymentSecurityEvent('verify_payment_mismatch', {
        orderCode: order.orderCode,
        razorpayPaymentId: rzpPayment.id,
        reason: matchCheck.reason,
      });
      res.status(400).json({
        verified: false,
        status: 'REVIEW_REQUIRED',
        enrolled: false,
        error: matchCheck.reason,
      });
      return;
    }

    // 4. Reject failed/refunded/un-captured payments — ONLY accept status === "captured"
    const rzpStatus = String(rzpPayment.status || '').toLowerCase();
    if (rzpStatus === 'failed') {
      const reason = rzpPayment.error_description || 'Payment failed at Razorpay gateway.';
      order.status = 'FAILED';
      order.failureReason = reason;
      order.razorpayPaymentId = rzpPayment.id;
      order.enrollmentStatus = 'failed';
      order.displayedStatus = 'failed';
      order.updatedAt = new Date().toISOString();
      await store.saveNow();
      logPaymentSecurityEvent('verify_payment_failed_status', {
        orderCode: order.orderCode,
        razorpayPaymentId: rzpPayment.id,
      });
      res.status(400).json({
        verified: false,
        status: 'FAILED',
        enrolled: false,
        error: reason,
        order: { ...order, courseName: course?.name || 'Course', courseThumbnailUrl: course?.thumbnailUrl || '' },
      });
      return;
    }

    if (rzpStatus === 'refunded') {
      order.status = 'FAILED';
      order.failureReason = 'This payment has been refunded and cannot activate the course.';
      order.razorpayPaymentId = rzpPayment.id;
      order.enrollmentStatus = 'failed';
      order.displayedStatus = 'refunded';
      order.updatedAt = new Date().toISOString();
      await store.saveNow();
      res.status(400).json({
        verified: false,
        status: 'FAILED',
        enrolled: false,
        error: order.failureReason,
      });
      return;
    }

    if (!isRazorpayPaymentCaptured(rzpPayment)) {
      // Authorized, created, or uncaptured — NEVER activate course
      order.status = 'UNDER_VERIFICATION';
      order.razorpayPaymentId = rzpPayment.id;
      order.displayedStatus = rzpStatus || 'pending';
      order.enrollmentStatus = 'pending';
      order.updatedAt = new Date().toISOString();
      await store.saveNow();
      logPaymentSecurityEvent('verify_payment_not_captured', {
        orderCode: order.orderCode,
        razorpayPaymentId: rzpPayment.id,
        gatewayStatus: rzpStatus,
      });
      res.status(202).json({
        verified: false,
        pending: true,
        enrolled: false,
        status: 'UNDER_VERIFICATION',
        message: 'Payment is awaiting final capture confirmation from Razorpay. Your course remains locked until capture completes.',
        order: { ...order, courseName: course?.name || 'Course', courseThumbnailUrl: course?.thumbnailUrl || '' },
      });
      return;
    }

    // 5. All server-side checks passed — atomically persist payment & activate course
    try {
      await activateRazorpayVerifiedOrder({
        order,
        razorpayOrderId: parsed.data.razorpay_order_id,
        razorpayPaymentId: rzpPayment.id,
        paymentMethod: rzpPayment.method,
        actorName: 'Razorpay Verification',
        matchMethod: 'razorpay_signature',
        note: `Razorpay signature verified and payment ${rzpPayment.id} confirmed captured.`,
        signatureVerified: true,
        broadcast,
      });
    } catch (err) {
      res.status(500).json({
        verified: false,
        enrolled: false,
        error: err instanceof Error ? err.message : 'Unable to persist verified payment.',
      });
      return;
    }

    const enrolled = store.hasActiveEnrollment(studentId, order.courseId);
    res.json({
      verified: enrolled && order.status === 'VERIFIED',
      status: normalizePaymentStatus(order.status),
      enrolled,
      order: {
        ...order,
        courseName: course?.name || 'Course',
        courseThumbnailUrl: course?.thumbnailUrl || '',
      },
    });
  });

  router.get('/payments/:orderId/status', async (req, res) => {
    const studentId = getStudentId(req);
    const db = store.read();
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    const course = db.courses.find((c) => c.id === order.courseId);

    // If order is pending with Razorpay and gateway is configured, reconcile live status server-side
    if (
      order.paymentGateway === 'razorpay' &&
      order.razorpayOrderId &&
      RAZORPAY_ORDER_ID_RE.test(order.razorpayOrderId) &&
      order.status !== 'VERIFIED' &&
      !isRefundOrLockedOrderStatus(order.status) &&
      isRazorpayConfigured()
    ) {
      try {
        const list = await fetchRazorpayOrderPayments(order.razorpayOrderId);
        const expectedAmountPaise = toPaise(order.finalAmount ?? order.expectedAmount);
        const captured = list.items.find(
          (p) =>
            isRazorpayPaymentCaptured(p) &&
            verifyRazorpayPaymentMatchesOrder({ order, payment: p, expectedAmountPaise }).ok &&
            !findOrderUsingRazorpayPaymentId(db.payments, p.id, order.id),
        );
        if (captured) {
          await activateRazorpayVerifiedOrder({
            order,
            razorpayOrderId: order.razorpayOrderId,
            razorpayPaymentId: captured.id,
            paymentMethod: captured.method,
            actorName: 'Razorpay Reconciliation',
            matchMethod: 'razorpay_api',
            note: `Payment ${captured.id} confirmed captured directly via Razorpay API.`,
            signatureVerified: false,
            broadcast,
          });
        } else {
          const failedOnly =
            list.items.length > 0 &&
            list.items.every((p) => String(p.status || '').toLowerCase() === 'failed');
          if (failedOnly && order.status !== 'REVIEW_REQUIRED') {
            const latestFailed = list.items[list.items.length - 1];
            order.status = 'FAILED';
            order.enrollmentStatus = 'failed';
            order.failureReason =
              latestFailed.error_description || 'Your payment attempt was unsuccessful.';
            if (RAZORPAY_PAYMENT_ID_RE.test(String(latestFailed.id || ''))) {
              order.razorpayPaymentId = latestFailed.id;
            }
            order.updatedAt = new Date().toISOString();
            await store.saveNow();
          }
        }
      } catch {
        // Return last persisted DB status if Razorpay lookup momentarily fails
      }
    }

    const activeEnrollment = store.hasActiveEnrollment(studentId, order.courseId);
    const normStatus = normalizePaymentStatus(order.status);
    const authoritativeVerified =
      normStatus === 'VERIFIED' &&
      activeEnrollment &&
      (order.paymentGateway !== 'razorpay' || Boolean(order.razorpayPaymentId && RAZORPAY_PAYMENT_ID_RE.test(order.razorpayPaymentId)));

    res.json({
      order: {
        ...order,
        status: normStatus,
        courseName: course?.name || 'Course',
        courseThumbnailUrl: course?.thumbnailUrl || '',
        courseValidityDays: course?.validityDays || 180,
      },
      enrolled: activeEnrollment,
      verified: authoritativeVerified,
    });
  });

  // Non-authoritative client event log only — students can NEVER manually alter payment status or payment IDs
  router.post('/payments/:orderId/mark-failed', async (req, res) => {
    const parsed = z
      .object({
        reason: z.string().max(400).optional(),
      })
      .safeParse(req.body || {});
    const studentId = getStudentId(req);
    const db = store.read();
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const note = parsed.data?.reason?.trim() || 'Student dismissed or reported an incomplete checkout attempt.';
    order.logs.push({
      id: uid('plog'),
      action: 'CHECKOUT_CLIENT_EVENT',
      actor: 'Checkout Client (Non-Authoritative)',
      note,
      at: nowIso,
    });
    await store.saveNow();
    logPaymentSecurityEvent('client_checkout_event_logged', {
      orderCode: order.orderCode,
      currentStatus: normalizePaymentStatus(order.status),
    });
    res.json({
      ok: true,
      status: normalizePaymentStatus(order.status),
    });
  });

  router.post('/payments/orders', async (req, res) => {
    const parsed = z.object({ courseId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'courseId required.' });
      return;
    }
    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId);
    const course = db.courses.find((c) => c.id === parsed.data.courseId && c.status === 'published');
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    if (course.isFree) {
      const existing = db.enrollments.find((e) => e.studentId === studentId && e.courseId === course.id);
      let inviteUrl: string | undefined;
      const enrolledAtMs = Date.now();
      if (!existing) {
        db.enrollments.push({
          id: uid('enr'),
          studentId,
          courseId: course.id,
          source: 'free',
          grantedAt: new Date(enrolledAtMs).toISOString(),
          expiresAt: new Date(enrolledAtMs + course.validityDays * 86_400_000).toISOString(),
          status: 'active',
        });
        const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
        if (comm && student) {
          const inv = await createSingleUseInviteLink(
            comm.telegramGroupId,
            Math.floor(Date.now() / 1000) + 7 * 86400,
            student.name,
          );
          if (inv.ok && inv.inviteUrl) {
            inviteUrl = inv.inviteUrl;
            db.inviteLinks.unshift({
              id: uid('inv'),
              communityId: comm.id,
              studentId: student.id,
              inviteUrl: inv.inviteUrl,
              memberLimit: 1,
              expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
              isRevoked: false,
              createdAt: new Date().toISOString(),
            });
          } else if (isValidTelegramInviteUrl(comm.inviteUrl)) {
            inviteUrl = comm.inviteUrl.trim();
          }
          const brandName = db.settings.platformName || 'Adyansh Academy';
          if (inviteUrl) {
            await sendTelegramMessage(
              student.telegramId,
              `<b>${escapeTelegramHtml(brandName)} — Enrolled in ${escapeTelegramHtml(course.name)}!</b>\nTap below to join the course Telegram group:`,
              { inline_keyboard: [[{ text: 'Join Course Group', url: inviteUrl }]] },
            );
          }
        }
        const saved = await store.saveNow();
        if (!saved.ok) {
          res.status(500).json({ error: saved.error || 'Failed to enroll in Supabase.' });
          return;
        }
        if (student) {
          const enr = db.enrollments.find((e) => e.studentId === studentId && e.courseId === course.id);
          if (enr) {
            try {
              const receiptNo = `ENR-${enr.id.slice(0, 8).toUpperCase()}`;
              const receiptBuf = await generateEnrollmentReceiptPdfBuffer({
                platformName: db.settings.platformName || 'Adyansh Academy',
                logoUrl: db.settings.logoUrl,
                brandColor: db.settings.brandColor,
                brandTagline: db.settings.brandTagline,
                supportContact: db.settings.supportContact,
                receiptNumber: receiptNo,
                issuedAtIso: enr.grantedAt,
                studentName: student.name,
                telegramUsername: student.telegramUsername,
                telegramId: student.telegramId,
                courseName: course.name,
                enrollmentSource: 'free',
                amountPaidInr: 0,
                paymentStatus: 'Free Enrollment',
                grantedAtIso: enr.grantedAt,
                expiresAtIso: enr.expiresAt,
                validityDays: course.validityDays,
                communityName: comm?.groupName,
              });
              await sendTelegramDocument({
                chatId: student.telegramId,
                buffer: receiptBuf,
                filename: `${receiptNo}_Receipt.pdf`,
                caption: `🧾 <b>${escapeTelegramHtml(db.settings.platformName || 'Adyansh Academy')} Enrollment Receipt</b> · ${escapeTelegramHtml(course.name)}`,
              });
            } catch {
              // Non-fatal
            }
          }
        }
      }
      res.json({ enrolledFree: true, inviteUrl });
      return;
    }

    if (!db.settings.upiId?.trim()) {
      res.status(503).json({ error: 'Receiving UPI ID is not configured yet. Please contact the administrator.' });
      return;
    }

    const orderCode = `ORD-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paymentReference = generatePaymentReference(orderCode);
    const nowIso = new Date().toISOString();
    const order: PaymentOrder = {
      id: uid('pay'),
      orderCode,
      paymentReference,
      studentId,
      studentMobile: student?.mobile || '',
      courseId: course.id,
      expectedAmount: course.priceInr,
      status: 'WAITING_FOR_PAYMENT',
      utrReference: '',
      screenshotUrl: '',
      reviewerNotes: '',
      createdAt: nowIso,
      updatedAt: nowIso,
      logs: [
        {
          id: uid('plog'),
          action: 'WAITING_FOR_PAYMENT',
          actor: 'Student',
          note: `Order created for ${course.name} (INR ${course.priceInr}) · Ref ${paymentReference}`,
          at: nowIso,
        },
      ],
    };
    db.payments.unshift(order);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.payments = db.payments.filter((p) => p.id !== order.id);
      res.status(500).json({ error: saved.error || 'Failed to create payment order in Supabase.' });
      return;
    }

    const merchantName = db.settings.upiMerchantName || db.settings.platformName || 'Adyansh Academy';
    const upiUri = buildUpiPaymentUri({
      upiId: db.settings.upiId,
      merchantName,
      amountInr: course.priceInr,
      paymentReference,
      orderCode,
    });
    const qrDataUrl = await QRCode.toDataURL(upiUri, { width: 320, margin: 1 });

    res.status(201).json({
      order: { ...order, courseName: course.name },
      upiId: db.settings.upiId,
      upiMerchantName: merchantName,
      upiUri,
      qrDataUrl,
      instructions: db.settings.paymentInstructions,
    });
  });

  // Upload payment screenshot privately & extract transaction fields via server-side OCR
  router.post('/payments/:orderId/ocr-receipt', async (req, res) => {
    const parsed = z.object({
      imageDataUrl: z.string().min(20),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please upload a valid receipt screenshot image.' });
      return;
    }

    const db = store.read();
    const studentId = getStudentId(req);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const current = normalizePaymentStatus(order.status);
    if (current === 'VERIFIED') {
      res.status(409).json({ error: 'This payment order is already verified.' });
      return;
    }

    const decoded = parseDataUrlOrBase64(parsed.data.imageDataUrl);
    if (!decoded || decoded.buffer.length === 0) {
      res.status(400).json({ error: 'Could not read image file.' });
      return;
    }
    if (decoded.buffer.length > MAX_RECEIPT_BYTES) {
      res.status(413).json({ error: 'Receipt image must be 5 MB or smaller.' });
      return;
    }

    const realMime = detectImageMimeFromMagicBytes(decoded.buffer);
    if (!realMime) {
      res.status(400).json({ error: 'Only PNG, JPEG, or WebP screenshot images are allowed.' });
      return;
    }

    const savedFile = savePrivateReceipt(order.id, decoded.buffer, realMime);
    const ocrResult = await extractReceiptOcr(decoded.buffer, realMime);
    const nowIso = new Date().toISOString();

    order.receiptStorageKey = savedFile.storageKey;
    order.receiptMimeType = realMime;
    order.receiptUploadedAt = nowIso;
    order.receiptDeletedAt = undefined;
    order.screenshotUrl = 'private://receipt';
    order.ocrData = ocrResult.data;
    if (current === 'INITIATED' || current === 'WAITING_FOR_PAYMENT' || current === 'FAILED') {
      order.status = 'RECEIPT_RECEIVED';
    }
    order.updatedAt = nowIso;
    order.logs.push({
      id: uid('plog'),
      action: 'RECEIPT_RECEIVED',
      actor: 'Student',
      note: ocrResult.ocrAvailable
        ? `Receipt uploaded & scanned (confidence: ${ocrResult.data.confidence}${ocrResult.data.utrReference ? `, UTR: ${ocrResult.data.utrReference}` : ''}). Supporting evidence only.`
        : 'Receipt uploaded privately. Automatic OCR unavailable — student invited to verify manually.',
      at: nowIso,
    });

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed saving receipt metadata.' });
      return;
    }

    broadcast('payment:updated', { paymentId: order.id, status: order.status });
    res.json({
      order,
      ocrAvailable: ocrResult.ocrAvailable,
      ocrData: ocrResult.data,
      warning: ocrResult.error,
      hasReceiptImage: true,
    });
  });

  // Ownership-checked private receipt preview for student
  router.get('/payments/:orderId/receipt-image', (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order || !order.receiptStorageKey || order.receiptDeletedAt) {
      res.status(404).json({ error: 'Receipt image not found.' });
      return;
    }
    const buf = readPrivateReceipt(order.receiptStorageKey);
    if (!buf) {
      res.status(404).json({ error: 'Receipt file is no longer available.' });
      return;
    }
    res.setHeader('Content-Type', order.receiptMimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  });

  // Final student submission of reviewed payment details -> strictly UNDER_VERIFICATION (never activates course!)
  router.post('/payments/:orderId/submit', async (req, res) => {
    const parsed = z.object({
      utrReference: z.string().max(40).optional().default(''),
      studentMobile: z.string().max(20).optional().default(''),
      paymentMethod: z.enum(['upi', 'qr']).optional().default('qr'),
      paidDate: z.string().max(30).optional().default(''),
      paidTime: z.string().max(30).optional().default(''),
      displayedStatus: z.string().max(60).optional().default(''),
      payerUpiId: z.string().max(120).optional().default(''),
      upiAppName: z.string().max(60).optional().default(''),
      screenshotDataNote: z.string().max(500).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment submission details.' });
      return;
    }

    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.paymentGateway === 'razorpay') {
      res.status(400).json({ error: 'Razorpay orders cannot be submitted via manual UPI verification.' });
      return;
    }
    if (isRefundOrLockedOrderStatus(order.status)) {
      res.status(409).json({ error: 'This payment order is closed and cannot be resubmitted.' });
      return;
    }
    if (normalizePaymentStatus(order.status) === 'VERIFIED') {
      res.status(409).json({ error: 'This payment is already verified and active.' });
      return;
    }

    const utrClean = normalizeUtr(parsed.data.utrReference);
    if (!utrClean && !order.receiptStorageKey) {
      res.status(400).json({ error: 'Please upload a payment screenshot or enter your UTR / RRN transaction ID.' });
      return;
    }

    if (utrClean) {
      const duplicate = db.payments.find(
        (p) =>
          p.id !== order.id &&
          normalizeUtr(p.utrReference) === utrClean &&
          normalizePaymentStatus(p.status) !== 'FAILED',
      );
      if (duplicate) {
        res.status(409).json({ error: 'This transaction ID / UTR has already been submitted on another order.' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    if (utrClean) order.utrReference = utrClean;
    const mobileClean = parsed.data.studentMobile.trim();
    if (mobileClean) {
      order.studentMobile = mobileClean;
      if (student && !student.mobile) student.mobile = mobileClean;
    }
    order.paymentMethod = parsed.data.paymentMethod;
    order.paidDate = parsed.data.paidDate.trim() || order.paidDate || nowIso.slice(0, 10);
    order.paidTime = parsed.data.paidTime.trim() || order.paidTime || '';
    order.displayedStatus = parsed.data.displayedStatus.trim() || order.displayedStatus || '';
    order.payerUpiId = parsed.data.payerUpiId.trim().toLowerCase() || order.payerUpiId || '';
    order.upiAppName = parsed.data.upiAppName.trim() || order.upiAppName || '';
    if (!order.screenshotUrl && parsed.data.screenshotDataNote) {
      order.screenshotUrl = parsed.data.screenshotDataNote;
    }
    order.status = 'UNDER_VERIFICATION';
    order.submittedAt = nowIso;
    order.updatedAt = nowIso;
    order.logs.push({
      id: uid('plog'),
      action: 'UNDER_VERIFICATION',
      actor: 'Student',
      note: `Submitted payment details (${order.paymentMethod.toUpperCase()}${utrClean ? `, UTR: ${utrClean}` : ', no UTR entered yet'}). Awaiting bank statement verification.`,
      at: nowIso,
    });

    const course = db.courses.find((c) => c.id === order.courseId);
    if (student) {
      await notifyStudentPaymentEvent({
        studentId: student.id,
        type: 'payment_submitted',
        title: `Under Verification · ${course?.name || 'Course'}`,
        body: UNDER_VERIFICATION_MESSAGE,
        telegramHtml:
          `🕒 <b>Payment Under Verification</b>\n\n` +
          `📚 Course: <b>${escapeTelegramHtml(course?.name || 'Course')}</b>\n` +
          `🧾 Order ID: <code>${escapeTelegramHtml(order.orderCode)}</code>\n` +
          `🔖 Reference: <code>${escapeTelegramHtml(order.paymentReference || order.orderCode)}</code>\n` +
          `💰 Amount: <b>₹${order.expectedAmount}</b>\n` +
          `${utrClean ? `🔢 UTR: <code>${escapeTelegramHtml(utrClean)}</code>\n` : ''}\n` +
          escapeTelegramHtml(UNDER_VERIFICATION_MESSAGE),
      });
    }

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to submit payment details to Supabase.' });
      return;
    }
    broadcast('payment:updated', { paymentId: order.id, status: order.status });
    res.json({
      order,
      message: UNDER_VERIFICATION_MESSAGE,
    });
  });

  // Student refund request for a verified payment order
  router.post('/payments/:orderId/request-refund', async (req, res) => {
    const parsed = z.object({
      reason: z.string().min(5, 'Please provide a brief reason for your refund request.').max(500),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Refund reason is required.' });
      return;
    }
    const db = store.read();
    const studentId = getStudentId(req);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (normalizePaymentStatus(order.status) !== 'VERIFIED') {
      res.status(409).json({ error: 'Refunds can only be requested for verified payments.' });
      return;
    }
    const nowIso = new Date().toISOString();
    order.status = 'REFUND_REQUESTED';
    order.refundReason = parsed.data.reason.trim();
    order.refundRequestedAt = nowIso;
    order.updatedAt = nowIso;
    order.logs.push({
      id: uid('plog'),
      action: 'REFUND_REQUESTED',
      actor: 'Student',
      note: order.refundReason,
      reason: order.refundReason,
      at: nowIso,
    });

    await notifyStudentPaymentEvent({
      studentId,
      type: 'refund_requested',
      title: `Refund Requested · ${order.orderCode}`,
      body: `Your refund request for order ${order.orderCode} has been received and is awaiting admin review.`,
    });

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save refund request.' });
      return;
    }
    broadcast('payment:updated', { paymentId: order.id, status: order.status });
    res.json({ order });
  });

  router.get('/enrollments/:courseId/receipt', async (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId);
    const course = db.courses.find((c) => c.id === req.params.courseId);
    const enr = db.enrollments.find((e) => e.studentId === studentId && e.courseId === req.params.courseId && e.status === 'active');
    if (!student || !course || !enr) {
      res.status(404).json({ error: 'Active enrollment not found for receipt.' });
      return;
    }
    const payment = enr.paymentOrderId ? db.payments.find((p) => p.id === enr.paymentOrderId) : undefined;
    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    const receiptNo = payment?.orderCode || `ENR-${enr.id.slice(0, 8).toUpperCase()}`;
    const buffer = await generateEnrollmentReceiptPdfBuffer({
      platformName: db.settings.platformName || 'ExamSphere',
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      brandTagline: db.settings.brandTagline,
      supportContact: db.settings.supportContact,
      receiptNumber: receiptNo,
      issuedAtIso: enr.grantedAt,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      courseName: course.name,
      enrollmentSource: enr.source,
      amountPaidInr: payment?.expectedAmount ?? (enr.source === 'payment' ? course.priceInr : 0),
      utrReference: payment?.utrReference || undefined,
      paymentStatus: enr.source === 'free' ? 'Free Enrollment' : 'Active',
      grantedAtIso: enr.grantedAt,
      expiresAtIso: enr.expiresAt,
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${receiptNo}_Receipt.pdf"`);
    res.send(buffer);
  });

  router.get('/payments/:orderId/receipt', async (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!student || !order) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    const course = db.courses.find((c) => c.id === order.courseId);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const enr = db.enrollments.find(
      (e) => e.paymentOrderId === order.id || (e.studentId === studentId && e.courseId === course.id),
    );
    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    const buffer = await generateEnrollmentReceiptPdfBuffer({
      platformName: db.settings.platformName || 'ExamSphere',
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      brandTagline: db.settings.brandTagline,
      supportContact: db.settings.supportContact,
      receiptNumber: order.orderCode,
      issuedAtIso: order.verifiedAt || order.updatedAt || order.createdAt,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      courseName: course.name,
      enrollmentSource: 'payment',
      amountPaidInr: order.expectedAmount,
      utrReference: order.utrReference || undefined,
      paymentStatus: order.status.replace('_', ' '),
      grantedAtIso: enr?.grantedAt || order.createdAt,
      expiresAtIso: enr?.expiresAt || new Date(Date.now() + course.validityDays * 86_400_000).toISOString(),
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${order.orderCode}_Receipt.pdf"`);
    res.send(buffer);
  });

  router.post('/payments/:orderId/send-receipt', async (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId);
    const order = db.payments.find((p) => p.id === req.params.orderId && p.studentId === studentId);
    if (!student || !order) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    if (!student.telegramId) {
      res.status(400).json({ error: 'No Telegram chat ID linked to this account.' });
      return;
    }
    const course = db.courses.find((c) => c.id === order.courseId);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const enr = db.enrollments.find(
      (e) => e.paymentOrderId === order.id || (e.studentId === studentId && e.courseId === course.id),
    );
    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    const buffer = await generateEnrollmentReceiptPdfBuffer({
      platformName: db.settings.platformName || 'Adyansh Academy',
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      brandTagline: db.settings.brandTagline,
      supportContact: db.settings.supportContact,
      receiptNumber: order.orderCode,
      issuedAtIso: order.verifiedAt || order.updatedAt || order.createdAt,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      courseName: course.name,
      enrollmentSource: 'payment',
      amountPaidInr: order.expectedAmount,
      utrReference: order.utrReference || undefined,
      paymentStatus: order.status.replace('_', ' '),
      grantedAtIso: enr?.grantedAt || order.createdAt,
      expiresAtIso: enr?.expiresAt || new Date(Date.now() + course.validityDays * 86_400_000).toISOString(),
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    const caption = `🧾 <b>Payment Receipt — ${escapeTelegramHtml(course.name)}</b>\nOrder: <code>${escapeTelegramHtml(order.orderCode)}</code>\nAmount: <b>₹${order.expectedAmount}</b>`;
    const sent = await sendTelegramDocumentBuffer(
      student.telegramId,
      `${order.orderCode}_Receipt.pdf`,
      buffer,
      caption,
    );
    if (!sent.ok) {
      res.status(502).json({ error: sent.detail || 'Could not send receipt to Telegram. Please start the bot chat first.' });
      return;
    }
    res.json({ ok: true, message: 'Receipt sent to your Telegram chat.' });
  });

  // ---- Student Support Tickets ----
  router.get('/support', (req, res) => {
    const db = store.read();
    const studentId = getStudentId(req);
    res.json({ tickets: db.supportTickets.filter((t) => t.studentId === studentId) });
  });

  router.post('/support', async (req, res) => {
    const parsed = z.object({
      category: z.enum(['Payment Issue', 'Course Access', 'Incorrect Question', 'Technical Problem', 'Live Exam Issue', 'Other']),
      subject: z.string().min(3).max(160),
      body: z.string().min(5).max(1500),
      relatedCourseId: z.string().optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please complete category, subject, and description.' });
      return;
    }
    const db = store.read();
    const studentId = getStudentId(req);
    const student = db.students.find((s) => s.id === studentId)!;
    const now = new Date().toISOString();
    const ticket = {
      id: uid('tkt'),
      ticketNumber: `SUP-${new Date().getFullYear()}-${Math.floor(500 + Math.random() * 499)}`,
      studentId,
      category: parsed.data.category,
      subject: parsed.data.subject,
      relatedCourseId: parsed.data.relatedCourseId,
      status: 'open' as const,
      assignedAdmin: 'Unassigned',
      createdAt: now,
      updatedAt: now,
      messages: [
        {
          id: uid('msg'),
          senderType: 'student' as const,
          senderName: student.name,
          body: parsed.data.body,
          createdAt: now,
        },
      ],
    };
    db.supportTickets.unshift(ticket);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.supportTickets = db.supportTickets.filter((t) => t.id !== ticket.id);
      res.status(500).json({ error: saved.error || 'Failed to save support ticket to Supabase.' });
      return;
    }
    broadcast('support:updated', { ticketId: ticket.id });
    res.status(201).json({ ticket });
  });

  return router;
}
