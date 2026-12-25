import { Router } from 'express';
import { z } from 'zod';
import { store, uid } from '../store.ts';
import { hashPassword, verifyPassword, verifyToken } from '../security.ts';
import { extractAdminTokenFromRequest, verifyCookieMutationOrigin } from '../authCookies.ts';
import {
  applyTelegramCommunityConfig,
  buildStartTestReplyMarkup,
  createSingleUseInviteLink,
  ensureTelegramUpdateTransport,
  escapeTelegramHtml,
  fetchTelegramWebhookInfo,
  getBotStatus,
  getTelegramBotIdentity,
  getTelegramChatInfo,
  getTelegramChatMember,
  getTelegramTransportStatus,
  isTelegramConfigured,
  isValidTelegramInviteUrl,
  normalizeBaseUrl,
  pinTelegramChatMessage,
  registerTelegramWebhook,
  removeGroupMember,
  revokeInviteLink,
  sendTelegramDocument,
  sendTelegramMessage,
  sendTelegramMessageWithId,
  sendTelegramPhoto,
} from '../telegram.ts';
import { normalizeTelegramSupportUrl } from '../groupScheduler.ts';
import { dispatchAnnouncementToRecipients } from '../announcementScheduler.ts';
import {
  describeAnnouncementAudience,
  resolveAnnouncementRecipients,
} from '../../src/utils/announcementTargeting.ts';
import {
  DEFAULT_MCQ_PUBLISH_TEMPLATE,
  formatMcqPublishTelegramHtml,
  renderMcqPublishMessage,
  shouldAutoNotifyOnMcqSetSave,
} from '../../src/utils/mcqNotification.ts';
import { generateEnrollmentReceiptPdfBuffer } from '../pdfReport.ts';
import { formatGroupLeaderboardHtml, parseCsvQuestions } from '../../src/utils/examEngine.ts';
import { buildDashboardAnalytics } from '../../src/utils/dashboardAnalytics.ts';
import {
  buildTelegramAddBotToGroupUrl,
  computeInviteExpiryUnix,
  resolveCommunitySetupStatus,
} from '../../src/utils/telegramGroup.ts';
import {
  buildGroupQuizLeaderboard,
  buildStudentExamPdf,
  liveQuizRunner,
  postScheduledQuizAnnouncement,
  resolveEffectiveSessionId,
} from '../liveQuizRunner.ts';
import {
  buildMcqSetLeaderboardPayload,
  buildStudentAvatarProxyUrl,
} from '../mcqLeaderboard.ts';
import { getRazorpayConfigStatus } from '../razorpay.ts';
import { countCouponUsage, normalizeCouponCode } from '../../src/utils/checkoutPricing.ts';
import type { Coupon } from '../../src/shared/types.ts';
import {
  isPendingPaymentStatus,
  isRefundPaymentStatus,
  isVerifiedPaymentStatus,
  normalizePaymentStatus,
  reconcileBankTransactions,
} from '../../src/utils/upiReconciliation.ts';
import {
  activateVerifiedPaymentOrder,
  detectStatementType,
  MAX_STATEMENT_BYTES,
  notifyStudentPaymentEvent,
  parseBankStatementFile,
  parseDataUrlOrBase64,
  readPrivateReceipt,
  savePrivateStatement,
  sha256Hex,
} from '../upiPayments.ts';
import type {
  Announcement,
  ExamSnapshotQuestion,
  LiveExamination,
  McqSet,
  Question,
  UpiBankStatement,
} from '../../src/shared/types.ts';

export function createAdminRouter(broadcast: (event: string, payload: unknown) => void) {
  const router = Router();

  // Require valid admin Bearer token or HttpOnly session cookie on all /api/admin/* routes
  router.use((req, res, next) => {
    const { token, viaCookie } = extractAdminTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'admin') {
      res.status(401).json({ error: 'Admin authentication required.' });
      return;
    }
    if (viaCookie && !verifyCookieMutationOrigin(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    (req as typeof req & { adminName?: string }).adminName = payload.name;
    next();
  });

  const actor = (req: unknown) => (req as { adminName?: string }).adminName || 'Administrator';

  // ---- Dashboard Live Analytics ----
  router.get('/dashboard', (req, res) => {
    const db = store.read();
    const days = Math.min(365, Math.max(7, Number(req.query.days) || 30));
    const now = Date.now();

    const activeStudents = db.students.filter((s) => s.status === 'active').length;
    const blockedStudents = db.students.filter((s) => s.status === 'blocked').length;
    const freeCourses = db.courses.filter((c) => c.isFree && c.status !== 'archived').length;
    const paidCourses = db.courses.filter((c) => !c.isFree && c.status !== 'archived').length;
    const upcomingExams = db.examinations.filter((e) => ['scheduled', 'registration_open', 'waiting_room'].includes(e.status)).length;
    const liveExams = db.examinations.filter((e) => e.status === 'live').length;
    const completedExams = db.examinations.filter((e) => ['completed', 'results_pending', 'results_published'].includes(e.status)).length;
    const pendingPayments = db.payments.filter((p) => isPendingPaymentStatus(p.status)).length;
    const verifiedPayments = db.payments.filter((p) => isVerifiedPaymentStatus(p.status));
    const totalRevenue = verifiedPayments.reduce((acc, p) => acc + p.expectedAmount, 0);
    const activeMemberships = db.memberships.filter((m) => m.status === 'active').length;
    const pendingTickets = db.supportTickets.filter((t) => ['open', 'in_progress', 'awaiting_student'].includes(t.status)).length;

    const totalExamAttempts = db.examSessions.filter((s) => s.state === 'submitted' || s.state === 'expired').length;
    const totalPracticeAttempts = db.practiceAttempts.filter((a) => a.status === 'submitted').length;

    const { charts, courseWiseCbt, courseWiseLive } = buildDashboardAnalytics(
      {
        courses: db.courses,
        subjects: db.subjects,
        chapters: db.chapters,
        mcqSets: db.mcqSets,
        students: db.students,
        payments: db.payments,
        practiceAttempts: db.practiceAttempts,
        examinations: db.examinations,
        examSessions: db.examSessions,
        telegramQuizAnswers: db.telegramQuizAnswers,
      },
      days,
      now,
    );

    const recentRegistrations = [...db.students]
      .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt))
      .slice(0, 5);
    const recentPurchases = [...db.payments]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((p) => ({
        ...p,
        studentName: db.students.find((s) => s.id === p.studentId)?.name || 'Student',
        courseName: db.courses.find((c) => c.id === p.courseId)?.name || 'Course',
      }));
    const upcomingExaminations = db.examinations
      .filter((e) => ['live', 'waiting_room', 'scheduled', 'registration_open'].includes(e.status))
      .sort((a, b) => {
        if (a.status === 'live' && b.status !== 'live') return -1;
        if (b.status === 'live' && a.status !== 'live') return 1;
        return new Date(a.scheduledStartAt).getTime() - new Date(b.scheduledStartAt).getTime();
      })
      .slice(0, 5)
      .map((e) => ({
        id: e.id,
        title: e.title,
        status: e.status,
        courseId: e.courseId,
        scheduledStartAt: e.scheduledStartAt,
        durationMinutes: e.durationMinutes,
        timePerQuestionSeconds: e.timePerQuestionSeconds ?? 30,
        courseName: db.courses.find((c) => c.id === e.courseId)?.name || 'Course',
        questionCount: e.snapshotQuestions.length || e.questionCount || 0,
      }));
    const recentResults = db.examSessions
      .filter((s) => s.result)
      .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''))
      .slice(0, 5)
      .map((s) => ({
        id: s.id,
        studentName: db.students.find((st) => st.id === s.studentId)?.name || 'Student',
        examTitle: db.examinations.find((e) => e.id === s.examinationId)?.title || 'Exam',
        score: s.result!.finalScore,
        maxMarks: s.result!.maxMarks,
        percentage: s.result!.percentage,
        submittedAt: s.submittedAt,
      }));
    const recentSupport = [...db.supportTickets]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 5)
      .map((t) => ({
        ...t,
        studentName: db.students.find((s) => s.id === t.studentId)?.name || 'Student',
      }));

    res.json({
      stats: {
        totalStudents: db.students.length,
        activeStudents,
        blockedStudents,
        totalCourses: db.courses.filter((c) => c.status !== 'archived').length,
        freeCourses,
        paidCourses,
        totalSubjects: db.subjects.length,
        totalChapters: db.chapters.length,
        totalMcqSets: db.mcqSets.length,
        totalQuestions: db.questions.length,
        upcomingExams,
        liveExams,
        completedExams,
        totalExamAttempts: totalExamAttempts + totalPracticeAttempts,
        pendingPayments,
        verifiedPayments: verifiedPayments.length,
        totalRevenue,
        activeMemberships,
        pendingTickets,
      },
      charts,
      courseWiseCbt,
      courseWiseLive,
      recentRegistrations,
      recentPurchases,
      upcomingExaminations,
      recentResults,
      recentSupport,
    });
  });

  // ---- Students Management ----
  const resolveMcqSetCourseId = (
    mcqSetId: string,
    db: ReturnType<typeof store.read>,
  ): { courseId?: string; courseName?: string; setTitle: string } => {
    const mcqSet = db.mcqSets.find((m) => m.id === mcqSetId);
    const setTitle = mcqSet?.title || 'MCQ Set';
    const chapter = mcqSet ? db.chapters.find((ch) => ch.id === mcqSet.chapterId) : undefined;
    const subject = chapter ? db.subjects.find((sub) => sub.id === chapter.subjectId) : undefined;
    const course = subject ? db.courses.find((c) => c.id === subject.courseId) : undefined;
    return {
      courseId: course?.id,
      courseName: course?.name,
      setTitle,
    };
  };

  router.get('/students', (_req, res) => {
    const db = store.read();
    const enriched = db.students.map((st) => {
      const enrollments = db.enrollments
        .filter((e) => e.studentId === st.id)
        .map((e) => ({
          ...e,
          courseName: db.courses.find((c) => c.id === e.courseId)?.name || 'Course',
        }));

      const cbtCount = db.practiceAttempts.filter(
        (a) => a.studentId === st.id && a.status === 'submitted',
      ).length;

      const liveExamIds = new Set<string>();
      for (const s of db.examSessions) {
        if (s.studentId === st.id && (s.state === 'submitted' || s.state === 'expired' || s.result)) {
          liveExamIds.add(s.examinationId);
        }
      }
      for (const a of db.telegramQuizAnswers) {
        if (a.studentId === st.id) {
          liveExamIds.add(a.examinationId);
        }
      }

      const activeGroupsCount = db.memberships.filter(
        (m) => m.studentId === st.id && m.status === 'active',
      ).length;

      return {
        ...st,
        avatarProxyUrl: buildStudentAvatarProxyUrl(st.id),
        enrollments,
        paymentsCount: db.payments.filter((p) => p.studentId === st.id).length,
        examCount: liveExamIds.size,
        cbtCount,
        liveExamCount: liveExamIds.size,
        activeGroupsCount,
      };
    });
    res.json({ students: enriched });
  });

  router.get('/students/:id', (req, res) => {
    const db = store.read();
    const student = db.students.find((s) => s.id === req.params.id);
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const practiceAttempts = db.practiceAttempts
      .filter((a) => a.studentId === student.id)
      .map((a) => {
        const meta = resolveMcqSetCourseId(a.mcqSetId, db);
        return {
          ...a,
          setTitle: meta.setTitle,
          courseId: meta.courseId,
          courseName: meta.courseName,
        };
      });

    const examSessionsFromDb = db.examSessions
      .filter((s) => s.studentId === student.id)
      .map((s) => {
        const exam = db.examinations.find((e) => e.id === s.examinationId);
        const course = exam ? db.courses.find((c) => c.id === exam.courseId) : undefined;
        return {
          ...s,
          examTitle: exam?.title || 'Examination',
          courseId: exam?.courseId,
          courseName: course?.name,
        };
      });

    const sessionExamIds = new Set(examSessionsFromDb.map((s) => s.examinationId));
    // Group Telegram live quiz answers strictly by real LiveExamSession (or legacy unscoped examId)
    const tgAnswersByKey = new Map<string, { examId: string; sessionId?: string; answers: typeof db.telegramQuizAnswers }>();
    for (const ans of db.telegramQuizAnswers) {
      if (ans.studentId !== student.id) continue;
      if (!ans.liveExamSessionId && sessionExamIds.has(ans.examinationId)) continue;
      const key = ans.liveExamSessionId ? `sess:${ans.liveExamSessionId}` : `legacy:${ans.examinationId}`;
      const entry = tgAnswersByKey.get(key) || { examId: ans.examinationId, sessionId: ans.liveExamSessionId, answers: [] };
      entry.answers.push(ans);
      tgAnswersByKey.set(key, entry);
    }

    const extraTelegramSessions = Array.from(tgAnswersByKey.values()).map(({ examId, sessionId, answers }) => {
      const exam = db.examinations.find((e) => e.id === examId);
      const liveSess = sessionId ? (db.liveExamSessions || []).find((ls) => ls.id === sessionId) : undefined;
      const course = exam ? db.courses.find((c) => c.id === exam.courseId) : undefined;
      const correct = answers.filter((a) => a.isCorrect).length;
      const totalQ = Math.max(exam?.snapshotQuestions.length || 0, answers.length, 1);
      const marksPerCorrect = exam?.marksPerCorrect ?? 1;
      const neg = exam?.negativeMarking ?? 0;
      const incorrect = answers.length - correct;
      const finalScore = Number((correct * marksPerCorrect - incorrect * neg).toFixed(2));
      const maxMarks = Number((totalQ * marksPerCorrect).toFixed(2));
      const pct = maxMarks > 0 ? Math.max(0, Math.round((finalScore / maxMarks) * 100)) : 0;
      return {
        id: sessionId ? `tg_${sessionId}_${student.id}` : `tg_${examId}_${student.id}`,
        examinationId: examId,
        liveExamSessionId: sessionId,
        studentId: student.id,
        examTitle: liveSess
          ? `${exam?.title || 'Live Group Quiz'} (Session #${liveSess.sessionNumber})`
          : exam?.title || 'Live Group Quiz',
        courseId: exam?.courseId,
        courseName: course?.name,
        state: 'submitted' as const,
        submittedAt: answers[answers.length - 1]?.answeredAt,
        result: {
          finalScore,
          maxMarks,
          percentage: pct,
        },
      };
    });

    res.json({
      student: {
        ...student,
        avatarProxyUrl: buildStudentAvatarProxyUrl(student.id),
      },
      enrollments: db.enrollments
        .filter((e) => e.studentId === student.id)
        .map((e) => ({ ...e, courseName: db.courses.find((c) => c.id === e.courseId)?.name || 'Course' })),
      payments: db.payments
        .filter((p) => p.studentId === student.id)
        .map((p) => ({ ...p, courseName: db.courses.find((c) => c.id === p.courseId)?.name || 'Course' })),
      practiceAttempts,
      examSessions: [...examSessionsFromDb, ...extraTelegramSessions],
      memberships: db.memberships
        .filter((m) => m.studentId === student.id)
        .map((m) => {
          const comm = db.communities.find((c) => c.id === m.communityId);
          return {
            ...m,
            courseId: comm?.courseId,
            groupName: comm?.groupName || 'Group',
          };
        }),
      tickets: db.supportTickets.filter((t) => t.studentId === student.id),
      auditLogs: db.auditLogs.filter((l) => l.entityId === student.id),
    });
  });

  router.delete('/students/:id', async (req, res) => {
    const db = store.read();
    const student = db.students.find((s) => s.id === req.params.id);
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    // Attempt Telegram group removal for any active community memberships
    const activeMemberships = db.memberships.filter(
      (m) => m.studentId === student.id && m.status === 'active',
    );
    for (const mem of activeMemberships) {
      const comm = db.communities.find((c) => c.id === mem.communityId);
      if (comm) {
        await removeGroupMember(comm.telegramGroupId, student.telegramId).catch(() => {});
      }
    }

    const backup = {
      students: [...db.students],
      enrollments: [...db.enrollments],
      payments: [...db.payments],
      practiceAttempts: [...db.practiceAttempts],
      examSessions: [...db.examSessions],
      telegramQuizAnswers: [...db.telegramQuizAnswers],
      memberships: [...db.memberships],
      inviteLinks: [...db.inviteLinks],
      supportTickets: [...db.supportTickets],
      notifications: [...db.notifications],
    };

    db.students = db.students.filter((s) => s.id !== student.id);
    db.enrollments = db.enrollments.filter((e) => e.studentId !== student.id);
    db.payments = db.payments.filter((p) => p.studentId !== student.id);
    db.practiceAttempts = db.practiceAttempts.filter((a) => a.studentId !== student.id);
    db.examSessions = db.examSessions.filter((s) => s.studentId !== student.id);
    db.telegramQuizAnswers = db.telegramQuizAnswers.filter((a) => a.studentId !== student.id);
    db.memberships = db.memberships.filter((m) => m.studentId !== student.id);
    db.inviteLinks = db.inviteLinks.filter((l) => l.studentId !== student.id);
    db.supportTickets = db.supportTickets.filter((t) => t.studentId !== student.id);
    db.notifications = db.notifications.filter((n) => n.studentId !== student.id);
    store.addAudit(
      actor(req),
      'Student Deleted',
      'student',
      student.id,
      `Deleted ${student.name} (@${student.telegramUsername || student.telegramId})`,
    );

    const saved = await store.saveNow();
    if (!saved.ok) {
      db.students = backup.students;
      db.enrollments = backup.enrollments;
      db.payments = backup.payments;
      db.practiceAttempts = backup.practiceAttempts;
      db.examSessions = backup.examSessions;
      db.telegramQuizAnswers = backup.telegramQuizAnswers;
      db.memberships = backup.memberships;
      db.inviteLinks = backup.inviteLinks;
      db.supportTickets = backup.supportTickets;
      db.notifications = backup.notifications;
      res.status(500).json({ error: saved.error || 'Failed to delete student.' });
      return;
    }

    res.json({ ok: true, deletedId: student.id });
  });

  router.post('/students/:id/status', async (req, res) => {
    const parsed = z.object({ status: z.enum(['active', 'blocked']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    const db = store.read();
    const student = db.students.find((s) => s.id === req.params.id);
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const prev = student.status;
    student.status = parsed.data.status;
    store.addAudit(actor(req), parsed.data.status === 'blocked' ? 'Student Blocked' : 'Student Unblocked', 'student', student.id, `${student.name} set to ${parsed.data.status}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      student.status = prev;
      res.status(500).json({ error: saved.error || 'Failed to update student status in Supabase.' });
      return;
    }
    res.json({ student });
  });

  router.post('/students/:id/enroll', async (req, res) => {
    const parsed = z.object({
      courseId: z.string().min(1),
      validityDays: z.number().int().min(1).max(1825).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid courseId is required.' });
      return;
    }
    const db = store.read();
    const student = db.students.find((s) => s.id === req.params.id);
    const course = db.courses.find((c) => c.id === parsed.data.courseId);
    if (!student || !course) {
      res.status(404).json({ error: 'Student or course not found.' });
      return;
    }
    const days = parsed.data.validityDays ?? course.validityDays;
    const existing = db.enrollments.find((e) => e.studentId === student.id && e.courseId === course.id);
    if (existing) {
      const base = Math.max(Date.now(), new Date(existing.expiresAt).getTime());
      existing.expiresAt = new Date(base + days * 86_400_000).toISOString();
      existing.status = 'active';
      store.addAudit(actor(req), 'Course Validity Extended', 'student', student.id, `Extended ${course.name} by ${days} days`);
    } else {
      db.enrollments.push({
        id: uid('enr'),
        studentId: student.id,
        courseId: course.id,
        source: 'admin_grant',
        grantedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
        status: 'active',
      });
      store.addAudit(actor(req), 'Course Access Granted', 'student', student.id, `Manually enrolled in ${course.name} (${days} days)`);
    }

    // Generate real single-use invite link (or fall back to admin-configured group inviteUrl)
    let inviteUrl: string | undefined;
    let inviteWarning: string | undefined;
    const community = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    if (community) {
      const invite = await createSingleUseInviteLink(
        community.telegramGroupId,
        Math.floor(Date.now() / 1000) + 7 * 86400,
        student.name,
      );
      if (invite.ok && invite.inviteUrl) {
        inviteUrl = invite.inviteUrl;
        db.inviteLinks.unshift({
          id: uid('inv'),
          communityId: community.id,
          studentId: student.id,
          inviteUrl: invite.inviteUrl,
          memberLimit: 1,
          expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          isRevoked: false,
          createdAt: new Date().toISOString(),
        });
      } else {
        inviteWarning = invite.error || 'Telegram could not create a single-use invite link.';
        if (isValidTelegramInviteUrl(community.inviteUrl)) {
          inviteUrl = community.inviteUrl.trim();
        }
      }
      const existingMem = db.memberships.find((m) => m.communityId === community.id && m.studentId === student.id);
      if (!existingMem && inviteUrl) {
        db.memberships.push({
          id: uid('mem'),
          communityId: community.id,
          studentId: student.id,
          status: 'invited',
        });
      }
      await sendTelegramMessage(
        student.telegramId,
        `<b>Course Access Granted!</b>\nCourse unlocked: <b>${escapeTelegramHtml(course.name)}</b>\nValidity: ${days} days${inviteUrl ? `\n\nTap below to join <b>${escapeTelegramHtml(community.groupName)}</b>:\n${inviteUrl}` : ''}`,
        inviteUrl
          ? { inline_keyboard: [[{ text: 'Join Course Group', url: inviteUrl }]] }
          : undefined,
      );
    }

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save enrollment to Supabase.' });
      return;
    }
    broadcast('course:updated', { courseId: course.id, studentId: student.id });
    res.json({ ok: true, inviteUrl, inviteWarning });
  });

  router.post('/students/:id/revoke', async (req, res) => {
    const parsed = z.object({ courseId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'courseId required.' });
      return;
    }
    const db = store.read();
    const enr = db.enrollments.find((e) => e.studentId === req.params.id && e.courseId === parsed.data.courseId);
    if (enr) {
      enr.status = 'revoked';
    }
    const student = db.students.find((s) => s.id === req.params.id);
    const comm = db.communities.find((c) => c.courseId === parsed.data.courseId);
    if (comm && student) {
      const mem = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
      if (mem) {
        mem.status = 'removed';
        mem.removedAt = new Date().toISOString();
      }
      await removeGroupMember(comm.telegramGroupId, student.telegramId);
    }
    store.addAudit(actor(req), 'Course Access Revoked', 'student', req.params.id, `Revoked course ${parsed.data.courseId}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to revoke enrollment in Supabase.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---- Courses / Subjects / Chapters / MCQ Sets / Questions ----
  router.get('/curriculum', (_req, res) => {
    const db = store.read();
    res.json({
      courses: db.courses,
      subjects: db.subjects,
      chapters: db.chapters,
      mcqSets: db.mcqSets,
      questions: db.questions,
      enrollments: db.enrollments,
      communities: db.communities,
      mcqPublishMessageTemplate: db.settings.mcqPublishMessageTemplate || DEFAULT_MCQ_PUBLISH_TEMPLATE,
    });
  });

  const isSafeThumbnailUrl = (val?: string): boolean => {
    if (!val || !val.trim()) return true;
    const t = val.trim();
    if (t.length > 500_000) return false;
    if (/^\/src\/assets\/images\/[a-zA-Z0-9._-]+$/.test(t)) return true;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(t)) return true;
    try {
      const parsed = new URL(t);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  router.post('/courses', async (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(120),
      description: z.string().max(600).default(''),
      thumbnailUrl: z.string().max(500_000).optional(),
      isFree: z.boolean().default(false),
      priceInr: z.number().min(0).max(500000).default(0),
      validityDays: z.number().int().min(1).max(1825).default(180),
      startDate: z.string().max(40).optional(),
      status: z.enum(['draft', 'published', 'archived']).default('published'),
      groupSetup: z.object({
        enabled: z.boolean().default(false),
        groupName: z.string().max(128).optional(),
        description: z.string().max(255).optional(),
        photoUrl: z.string().max(500_000).optional(),
        welcomeMessage: z.string().max(1500).optional(),
        strictEnrollmentGuard: z.boolean().default(true),
        chatLocked: z.boolean().default(false),
        protectContent: z.boolean().default(false),
        autoRemoveOnExpiry: z.boolean().default(true),
      }).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid course data.' });
      return;
    }
    if (!isSafeThumbnailUrl(parsed.data.thumbnailUrl)) {
      res.status(400).json({ error: 'Thumbnail must be a valid https:// URL or PNG/JPEG/WebP image.' });
      return;
    }
    if (parsed.data.groupSetup?.photoUrl && !isSafeThumbnailUrl(parsed.data.groupSetup.photoUrl)) {
      res.status(400).json({ error: 'Group profile image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }
    const db = store.read();
    const course = {
      id: uid('crs'),
      name: parsed.data.name,
      description: parsed.data.description,
      thumbnailUrl: parsed.data.thumbnailUrl?.trim() || '',
      isFree: parsed.data.isFree,
      priceInr: parsed.data.isFree ? 0 : parsed.data.priceInr,
      validityDays: parsed.data.validityDays,
      startDate: parsed.data.startDate?.trim() || undefined,
      status: parsed.data.status,
      sortOrder: db.courses.length + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.courses.push(course);

    let createdCommunity: (typeof db.communities)[number] | undefined;
    if (parsed.data.groupSetup?.enabled) {
      createdCommunity = {
        id: uid('com'),
        courseId: course.id,
        groupName: (parsed.data.groupSetup.groupName || `${course.name} Official Group`).trim().slice(0, 128),
        telegramGroupId: '',
        description: (parsed.data.groupSetup.description || course.description || '').trim().slice(0, 255),
        photoUrl: parsed.data.groupSetup.photoUrl?.trim() || undefined,
        welcomeMessage: parsed.data.groupSetup.welcomeMessage?.trim() || undefined,
        strictEnrollmentGuard: parsed.data.groupSetup.strictEnrollmentGuard,
        chatLocked: parsed.data.groupSetup.chatLocked,
        protectContent: parsed.data.groupSetup.protectContent,
        autoRemoveOnExpiry: parsed.data.groupSetup.autoRemoveOnExpiry,
        isEnabled: true,
        botIsAdmin: false,
        setupStatus: 'pending_bot_add',
        createdAt: new Date().toISOString(),
      };
      db.communities.push(createdCommunity);
      store.addAudit(actor(req), 'Telegram Group Prepared', 'community', createdCommunity.id, `${createdCommunity.groupName} (awaiting bot add)`);
    }

    store.addAudit(actor(req), 'Course Created', 'course', course.id, course.name);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.courses = db.courses.filter((c) => c.id !== course.id);
      if (createdCommunity) {
        db.communities = db.communities.filter((c) => c.id !== createdCommunity!.id);
      }
      res.status(500).json({ error: saved.error || 'Failed to save course to Supabase.' });
      return;
    }
    broadcast('course:updated', { courseId: course.id });
    if (createdCommunity) {
      broadcast('community:updated', { communityId: createdCommunity.id, courseId: course.id });
    }
    const botUsername = db.settings.telegramBotUsername.replace(/^@/, '');
    res.status(201).json({
      course,
      community: createdCommunity,
      addBotUrl: createdCommunity ? buildTelegramAddBotToGroupUrl(botUsername, `crs_${course.id.slice(0, 8)}`) : undefined,
    });
  });

  router.patch('/courses/:id', async (req, res) => {
    const db = store.read();
    const course = db.courses.find((c) => c.id === req.params.id);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const schema = z.object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(600).optional(),
      thumbnailUrl: z.string().max(500_000).optional(),
      isFree: z.boolean().optional(),
      priceInr: z.number().min(0).max(500000).optional(),
      validityDays: z.number().int().min(1).max(1825).optional(),
      startDate: z.string().max(40).optional(),
      status: z.enum(['draft', 'published', 'archived']).optional(),
      sortOrder: z.number().int().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid course update payload.' });
      return;
    }
    if (parsed.data.thumbnailUrl !== undefined && !isSafeThumbnailUrl(parsed.data.thumbnailUrl)) {
      res.status(400).json({ error: 'Thumbnail must be a valid https:// URL or PNG/JPEG/WebP image.' });
      return;
    }
    const backup = { ...course };
    Object.assign(course, parsed.data, { updatedAt: new Date().toISOString() });
    if (parsed.data.startDate !== undefined) course.startDate = parsed.data.startDate.trim() || undefined;
    if (parsed.data.thumbnailUrl !== undefined) course.thumbnailUrl = parsed.data.thumbnailUrl.trim();
    if (course.isFree) course.priceInr = 0;
    store.addAudit(actor(req), 'Course Updated', 'course', course.id, `${course.name} (${course.status})`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(course, backup);
      res.status(500).json({ error: saved.error || 'Failed to update course in Supabase.' });
      return;
    }
    broadcast('course:updated', { courseId: course.id });
    res.json({ course });
  });

  router.post('/courses/:id/duplicate', async (req, res) => {
    const db = store.read();
    const src = db.courses.find((c) => c.id === req.params.id);
    if (!src) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const copy = {
      ...src,
      id: uid('crs'),
      name: `${src.name} (Copy)`,
      status: 'draft' as const,
      sortOrder: db.courses.length + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.courses.push(copy);
    store.addAudit(actor(req), 'Course Duplicated', 'course', copy.id, `Cloned from ${src.name}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.courses = db.courses.filter((c) => c.id !== copy.id);
      res.status(500).json({ error: saved.error || 'Failed to duplicate course in Supabase.' });
      return;
    }
    res.status(201).json({ course: copy });
  });

  router.delete('/courses/:id', async (req, res) => {
    const db = store.read();
    const course = db.courses.find((c) => c.id === req.params.id);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const archiveOnly = req.query.mode === 'archive';
    const hasVerifiedPayments = db.payments.some((p) => p.courseId === course.id && p.status === 'verified');
    if (archiveOnly || hasVerifiedPayments) {
      course.status = 'archived';
      course.updatedAt = new Date().toISOString();
      store.addAudit(actor(req), 'Course Archived', 'course', course.id, course.name);
      const saved = await store.saveNow();
      if (!saved.ok) {
        res.status(500).json({ error: saved.error || 'Failed to archive course in Supabase.' });
        return;
      }
      broadcast('course:updated', { courseId: course.id });
      res.json({ ok: true, mode: 'archived', reason: hasVerifiedPayments ? 'Verified payments exist; archived to preserve financial records.' : undefined });
      return;
    }

    const subIds = new Set(db.subjects.filter((s) => s.courseId === course.id).map((s) => s.id));
    const chIds = new Set(db.chapters.filter((ch) => subIds.has(ch.subjectId)).map((ch) => ch.id));
    const setIds = new Set(db.mcqSets.filter((m) => chIds.has(m.chapterId)).map((m) => m.id));
    db.practiceAttempts = db.practiceAttempts.filter((a) => !setIds.has(a.mcqSetId));
    db.questions = db.questions.filter((q) => !setIds.has(q.mcqSetId));
    db.mcqSets = db.mcqSets.filter((m) => !chIds.has(m.chapterId));
    db.chapters = db.chapters.filter((ch) => !subIds.has(ch.subjectId));
    db.subjects = db.subjects.filter((s) => s.courseId !== course.id);
    db.enrollments = db.enrollments.filter((e) => e.courseId !== course.id);
    db.courses = db.courses.filter((c) => c.id !== course.id);
    store.addAudit(actor(req), 'Course Deleted', 'course', course.id, course.name);
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to delete course from Supabase.' });
      return;
    }
    broadcast('course:updated', { courseId: course.id });
    res.json({ ok: true, mode: 'deleted' });
  });

  router.post('/subjects', async (req, res) => {
    const parsed = z.object({
      courseId: z.string().min(1),
      name: z.string().min(1).max(120),
      icon: z.string().min(1).max(40).default('BookOpen'),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Course and subject name required.' });
      return;
    }
    const db = store.read();
    const subject = {
      id: uid('sub'),
      courseId: parsed.data.courseId,
      name: parsed.data.name,
      icon: parsed.data.icon,
      sortOrder: db.subjects.filter((s) => s.courseId === parsed.data.courseId).length + 1,
      createdAt: new Date().toISOString(),
    };
    db.subjects.push(subject);
    store.addAudit(actor(req), 'Subject Created', 'subject', subject.id, subject.name);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.subjects = db.subjects.filter((s) => s.id !== subject.id);
      res.status(500).json({ error: saved.error || 'Failed to save subject to Supabase.' });
      return;
    }
    res.status(201).json({ subject });
  });

  router.patch('/subjects/:id', async (req, res) => {
    const db = store.read();
    const subject = db.subjects.find((s) => s.id === req.params.id);
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const parsed = z.object({
      name: z.string().min(1).max(120).optional(),
      icon: z.string().min(1).max(40).optional(),
      sortOrder: z.number().int().min(1).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subject update payload.' });
      return;
    }
    const prev = { ...subject };
    Object.assign(subject, parsed.data);
    store.addAudit(actor(req), 'Subject Updated', 'subject', subject.id, subject.name);
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(subject, prev);
      res.status(500).json({ error: saved.error || 'Failed to update subject in Supabase.' });
      return;
    }
    res.json({ subject });
  });

  router.delete('/subjects/:id', async (req, res) => {
    const db = store.read();
    const chIds = new Set(db.chapters.filter((ch) => ch.subjectId === req.params.id).map((ch) => ch.id));
    const setIds = new Set(db.mcqSets.filter((m) => chIds.has(m.chapterId)).map((m) => m.id));
    const backup = {
      subjects: [...db.subjects],
      chapters: [...db.chapters],
      mcqSets: [...db.mcqSets],
      questions: [...db.questions],
      practiceAttempts: [...db.practiceAttempts],
    };
    db.practiceAttempts = db.practiceAttempts.filter((a) => !setIds.has(a.mcqSetId));
    db.questions = db.questions.filter((q) => !setIds.has(q.mcqSetId));
    db.mcqSets = db.mcqSets.filter((m) => !chIds.has(m.chapterId));
    db.chapters = db.chapters.filter((ch) => ch.subjectId !== req.params.id);
    db.subjects = db.subjects.filter((s) => s.id !== req.params.id);
    store.addAudit(actor(req), 'Subject Deleted', 'subject', req.params.id, 'Removed subject and nested chapters/sets.');
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(db, backup);
      res.status(500).json({ error: saved.error || 'Failed to delete subject from Supabase.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/chapters', async (req, res) => {
    const parsed = z.object({
      subjectId: z.string().min(1),
      name: z.string().min(1).max(120),
      isPublished: z.boolean().default(true),
      sortOrder: z.number().int().min(1).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Subject and chapter name required.' });
      return;
    }
    const db = store.read();
    const chapter = {
      id: uid('ch'),
      subjectId: parsed.data.subjectId,
      name: parsed.data.name,
      isPublished: parsed.data.isPublished,
      sortOrder: parsed.data.sortOrder ?? db.chapters.filter((c) => c.subjectId === parsed.data.subjectId).length + 1,
      createdAt: new Date().toISOString(),
    };
    db.chapters.push(chapter);
    store.addAudit(actor(req), 'Chapter Created', 'chapter', chapter.id, `${chapter.sortOrder}. ${chapter.name}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.chapters = db.chapters.filter((c) => c.id !== chapter.id);
      res.status(500).json({ error: saved.error || 'Failed to save chapter to Supabase.' });
      return;
    }
    res.status(201).json({ chapter });
  });

  router.patch('/chapters/:id', async (req, res) => {
    const db = store.read();
    const chapter = db.chapters.find((c) => c.id === req.params.id);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    const parsed = z.object({
      name: z.string().min(1).max(120).optional(),
      isPublished: z.boolean().optional(),
      sortOrder: z.number().int().min(1).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chapter update payload.' });
      return;
    }
    const prev = { ...chapter };
    Object.assign(chapter, parsed.data);
    store.addAudit(actor(req), 'Chapter Updated', 'chapter', chapter.id, `${chapter.sortOrder}. ${chapter.name}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(chapter, prev);
      res.status(500).json({ error: saved.error || 'Failed to update chapter in Supabase.' });
      return;
    }
    res.json({ chapter });
  });

  router.delete('/chapters/:id', async (req, res) => {
    const db = store.read();
    const setIds = new Set(db.mcqSets.filter((m) => m.chapterId === req.params.id).map((m) => m.id));
    const backup = {
      chapters: [...db.chapters],
      mcqSets: [...db.mcqSets],
      questions: [...db.questions],
      practiceAttempts: [...db.practiceAttempts],
    };
    db.practiceAttempts = db.practiceAttempts.filter((a) => !setIds.has(a.mcqSetId));
    db.questions = db.questions.filter((q) => !setIds.has(q.mcqSetId));
    db.mcqSets = db.mcqSets.filter((m) => m.chapterId !== req.params.id);
    db.chapters = db.chapters.filter((c) => c.id !== req.params.id);
    store.addAudit(actor(req), 'Chapter Deleted', 'chapter', req.params.id, 'Removed chapter and nested MCQ sets.');
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(db, backup);
      res.status(500).json({ error: saved.error || 'Failed to delete chapter from Supabase.' });
      return;
    }
    res.json({ ok: true });
  });

  const notifyEnrolledStudentsOnMcqPublish = async (params: {
    db: ReturnType<typeof store.read>;
    set: McqSet;
    customMessage?: string;
    saveTemplateAsDefault?: boolean;
    actorName: string;
    requestOrigin?: string;
  }): Promise<{ attempted: number; sent: number; failed: number; errors: string[]; courseName?: string }> => {
    const { db, set, customMessage, saveTemplateAsDefault, actorName, requestOrigin } = params;
    const chapter = db.chapters.find((c) => c.id === set.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    const course = subject ? db.courses.find((c) => c.id === subject.courseId) : undefined;
    if (!course) {
      return { attempted: 0, sent: 0, failed: 0, errors: ['Course not found for this MCQ set.'] };
    }

    if (saveTemplateAsDefault && customMessage?.trim()) {
      db.settings.mcqPublishMessageTemplate = customMessage.trim();
    }

    const resolved = resolveAnnouncementRecipients({
      students: db.students,
      enrollments: db.enrollments,
      recipientScope: 'course_students',
      courseId: course.id,
    });

    const template = customMessage?.trim() || db.settings.mcqPublishMessageTemplate?.trim() || DEFAULT_MCQ_PUBLISH_TEMPLATE;
    const questionCount = db.questions.filter((q) => q.mcqSetId === set.id).length;
    const replyMarkup = buildStartTestReplyMarkup(requestOrigin);

    let sent = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const student of resolved.recipients) {
      const vars = {
        studentName: student.name,
        courseName: course.name,
        subjectName: subject?.name || 'Subject',
        chapterName: chapter?.name || 'Chapter',
        setTitle: set.title,
        durationMinutes: set.durationMinutes || 30,
        marksPerCorrect: set.marksPerCorrect,
        negativeMarking: set.negativeMarking,
        questionCount,
        platformName: db.settings.platformName || 'Adyansh Academy',
      };
      const html = formatMcqPublishTelegramHtml(template, vars);
      const plainBody = renderMcqPublishMessage(template, vars);
      const resTg = await sendTelegramMessage(student.telegramId, html, replyMarkup);
      if (resTg.sent) {
        sent += 1;
      } else {
        failed += 1;
        if (errors.length < 5) {
          errors.push(`${student.name}: ${resTg.detail || 'Could not deliver via Telegram bot'}`);
        }
      }
      db.notifications.unshift({
        id: uid('ntf'),
        studentId: student.id,
        type: 'new_mcq_set',
        title: `New Practice Test: ${set.title}`,
        body: plainBody,
        channel: 'telegram_bot',
        status: resTg.sent ? 'sent' : 'queued',
        createdAt: new Date().toISOString(),
      });
    }

    store.addAudit(
      actorName,
      'MCQ Set Published Alert',
      'mcq_set',
      set.id,
      `${set.title} (${course.name}) → ${sent}/${resolved.recipients.length} student(s) notified`,
    );

    return {
      attempted: resolved.recipients.length,
      sent,
      failed,
      errors,
      courseName: course.name,
    };
  };

  router.post('/mcq-sets', async (req, res) => {
    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().min(2).max(140),
      description: z.string().max(400).default(''),
      marksPerCorrect: z.number().min(0.25).max(20).default(2),
      negativeMarking: z.number().min(0).max(10).default(0.66),
      durationMinutes: z.number().int().min(1).max(360).default(30),
      practiceAttemptLimit: z.number().int().min(0).max(100).default(0),
      status: z.enum(['draft', 'published', 'archived']).default('published'),
      showExplanations: z.boolean().default(true),
      notifyStudents: z.boolean().optional(),
      customMessage: z.string().max(1500).optional(),
      saveTemplateAsDefault: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MCQ set data.' });
      return;
    }
    const db = store.read();
    const { notifyStudents, customMessage, saveTemplateAsDefault, ...setFields } = parsed.data;
    const set: McqSet = {
      id: uid('set'),
      ...setFields,
      sortOrder: db.mcqSets.filter((m) => m.chapterId === setFields.chapterId).length + 1,
      createdAt: new Date().toISOString(),
    };
    db.mcqSets.push(set);
    store.addAudit(actor(req), 'MCQ Set Created', 'mcq_set', set.id, set.title);

    let notificationDelivery: { attempted: number; sent: number; failed: number; errors: string[]; courseName?: string } | undefined;
    if (
      shouldAutoNotifyOnMcqSetSave({
        mode: 'create',
        nextStatus: set.status,
        notifyStudents,
      })
    ) {
      notificationDelivery = await notifyEnrolledStudentsOnMcqPublish({
        db,
        set,
        customMessage,
        saveTemplateAsDefault,
        actorName: actor(req),
        requestOrigin: req.get('origin') || `${req.protocol}://${req.get('host')}`,
      });
    }

    const saved = await store.saveNow();
    if (!saved.ok) {
      db.mcqSets = db.mcqSets.filter((m) => m.id !== set.id);
      res.status(500).json({ error: saved.error || 'Failed to save MCQ set to Supabase.' });
      return;
    }
    if (notificationDelivery) {
      broadcast('notification:updated', { mcqSetId: set.id });
      if (saveTemplateAsDefault) broadcast('settings:updated', { mcqPublishMessageTemplate: db.settings.mcqPublishMessageTemplate });
    }
    res.status(201).json({ mcqSet: set, notificationDelivery });
  });

  router.patch('/mcq-sets/:id', async (req, res) => {
    const db = store.read();
    const set = db.mcqSets.find((m) => m.id === req.params.id);
    if (!set) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    const schema = z.object({
      title: z.string().min(2).max(140).optional(),
      description: z.string().max(400).optional(),
      marksPerCorrect: z.number().min(0.25).max(20).optional(),
      negativeMarking: z.number().min(0).max(10).optional(),
      durationMinutes: z.number().int().min(1).max(360).optional(),
      practiceAttemptLimit: z.number().int().min(0).max(100).optional(),
      status: z.enum(['draft', 'published', 'archived']).optional(),
      showExplanations: z.boolean().optional(),
      sortOrder: z.number().int().min(1).optional(),
      notifyStudents: z.boolean().optional(),
      customMessage: z.string().max(1500).optional(),
      saveTemplateAsDefault: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid MCQ set update payload.' });
      return;
    }
    const prev = { ...set };
    const { notifyStudents, customMessage, saveTemplateAsDefault, ...patchFields } = parsed.data;
    Object.assign(set, patchFields);
    store.addAudit(actor(req), 'MCQ Set Updated', 'mcq_set', set.id, set.title);

    let notificationDelivery: { attempted: number; sent: number; failed: number; errors: string[]; courseName?: string } | undefined;
    if (
      shouldAutoNotifyOnMcqSetSave({
        mode: 'edit',
        previousStatus: prev.status,
        nextStatus: set.status,
        notifyStudents,
      })
    ) {
      notificationDelivery = await notifyEnrolledStudentsOnMcqPublish({
        db,
        set,
        customMessage,
        saveTemplateAsDefault,
        actorName: actor(req),
        requestOrigin: req.get('origin') || `${req.protocol}://${req.get('host')}`,
      });
    }

    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(set, prev);
      res.status(500).json({ error: saved.error || 'Failed to update MCQ set in Supabase.' });
      return;
    }
    if (notificationDelivery) {
      broadcast('notification:updated', { mcqSetId: set.id });
      if (saveTemplateAsDefault) broadcast('settings:updated', { mcqPublishMessageTemplate: db.settings.mcqPublishMessageTemplate });
    }
    res.json({ mcqSet: set, notificationDelivery });
  });

  router.post('/mcq-sets/:id/notify', async (req, res) => {
    const schema = z.object({
      customMessage: z.string().max(1500).optional(),
      saveTemplateAsDefault: z.boolean().optional(),
      publishIfDraft: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid notification request.' });
      return;
    }
    const db = store.read();
    const set = db.mcqSets.find((m) => m.id === req.params.id);
    if (!set) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    if (set.status !== 'published') {
      if (parsed.data.publishIfDraft) {
        set.status = 'published';
      } else {
        res.status(400).json({ error: 'Publish the MCQ set before sending student exam alerts.' });
        return;
      }
    }

    const delivery = await notifyEnrolledStudentsOnMcqPublish({
      db,
      set,
      customMessage: parsed.data.customMessage,
      saveTemplateAsDefault: parsed.data.saveTemplateAsDefault,
      actorName: actor(req),
      requestOrigin: req.get('origin') || `${req.protocol}://${req.get('host')}`,
    });

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to persist notification delivery log.' });
      return;
    }

    broadcast('course:updated', { mcqSetId: set.id });
    broadcast('notification:updated', { mcqSetId: set.id });
    if (parsed.data.saveTemplateAsDefault) {
      broadcast('settings:updated', { mcqPublishMessageTemplate: db.settings.mcqPublishMessageTemplate });
    }
    res.json({ ok: true, mcqSet: set, delivery });
  });

  router.delete('/mcq-sets/:id', async (req, res) => {
    const db = store.read();
    const backup = {
      mcqSets: [...db.mcqSets],
      questions: [...db.questions],
      practiceAttempts: [...db.practiceAttempts],
    };
    db.practiceAttempts = db.practiceAttempts.filter((a) => a.mcqSetId !== req.params.id);
    db.questions = db.questions.filter((q) => q.mcqSetId !== req.params.id);
    db.mcqSets = db.mcqSets.filter((m) => m.id !== req.params.id);
    store.addAudit(actor(req), 'MCQ Set Deleted', 'mcq_set', req.params.id, 'Removed MCQ set and questions.');
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(db, backup);
      res.status(500).json({ error: saved.error || 'Failed to delete MCQ set from Supabase.' });
      return;
    }
    res.json({ ok: true });
  });

  // Read-only MCQ Set Leaderboard inside individual MCQ Set (Courses -> Course -> Chapter -> MCQ Set -> Leaderboard)
  router.get('/mcq-sets/:id/leaderboard', (req, res) => {
    const payload = buildMcqSetLeaderboardPayload({
      mcqSetId: req.params.id,
      includeUsername: true,
    });
    if (!payload) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    res.json(payload);
  });

  router.post('/questions', async (req, res) => {
    const schema = z.object({
      mcqSetId: z.string().min(1),
      questionText: z.string().min(4),
      options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]),
      correctOptionIndex: z.number().int().min(0).max(3),
      explanation: z.string().default(''),
      difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
      topicTag: z.string().min(1).default('General'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid question.' });
      return;
    }
    const db = store.read();
    const now = new Date().toISOString();
    const q: Question = {
      id: uid('q'),
      ...parsed.data,
      version: 1,
      versions: [
        {
          version: 1,
          questionText: parsed.data.questionText,
          options: parsed.data.options,
          correctOptionIndex: parsed.data.correctOptionIndex,
          explanation: parsed.data.explanation,
          editedBy: actor(req),
          editedAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    db.questions.push(q);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.questions = db.questions.filter((item) => item.id !== q.id);
      res.status(500).json({ error: saved.error || 'Failed to save question to Supabase.' });
      return;
    }
    res.status(201).json({ question: q });
  });

  router.patch('/questions/:id', async (req, res) => {
    const db = store.read();
    const q = db.questions.find((item) => item.id === req.params.id);
    if (!q) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    const schema = z.object({
      questionText: z.string().min(4),
      options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]),
      correctOptionIndex: z.number().int().min(0).max(3),
      explanation: z.string().default(''),
      difficulty: z.enum(['easy', 'medium', 'hard']),
      topicTag: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid question update.' });
      return;
    }
    const prev = { ...q, options: [...q.options] as [string, string, string, string], versions: [...q.versions] };
    const now = new Date().toISOString();
    q.version += 1;
    Object.assign(q, parsed.data, { updatedAt: now });
    q.versions.push({
      version: q.version,
      questionText: q.questionText,
      options: [...q.options] as [string, string, string, string],
      correctOptionIndex: q.correctOptionIndex,
      explanation: q.explanation,
      editedBy: actor(req),
      editedAt: now,
    });
    store.addAudit(actor(req), 'Question Updated (Versioned)', 'question', q.id, `Updated to v${q.version}; historical exam snapshots preserved.`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(q, prev);
      res.status(500).json({ error: saved.error || 'Failed to update question in Supabase.' });
      return;
    }
    res.json({ question: q });
  });

  router.post('/questions/bulk-import', async (req, res) => {
    const parsed = z.object({
      mcqSetId: z.string().min(1),
      csvText: z.string().min(5),
      dryRun: z.boolean().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'MCQ set and CSV text required.' });
      return;
    }
    const db = store.read();
    const existingTexts = db.questions
      .filter((q) => q.mcqSetId === parsed.data.mcqSetId)
      .map((q) => q.questionText);
    const result = parseCsvQuestions(parsed.data.csvText, existingTexts);

    if (parsed.data.dryRun) {
      res.json(result);
      return;
    }

    const now = new Date().toISOString();
    const imported: Question[] = [];
    for (const row of result.rows) {
      if (row.errors.length > 0) continue;
      const q: Question = {
        id: uid('q'),
        mcqSetId: parsed.data.mcqSetId,
        questionText: row.questionText,
        options: row.options,
        correctOptionIndex: row.correctOptionIndex,
        explanation: row.explanation,
        difficulty: row.difficulty,
        topicTag: row.topicTag,
        version: 1,
        versions: [
          {
            version: 1,
            questionText: row.questionText,
            options: row.options,
            correctOptionIndex: row.correctOptionIndex,
            explanation: row.explanation,
            editedBy: actor(req),
            editedAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };
      db.questions.push(q);
      imported.push(q);
    }
    store.addAudit(actor(req), 'Bulk Question Import', 'mcq_set', parsed.data.mcqSetId, `Imported ${imported.length} valid questions; skipped ${result.errorCount}.`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      const importedIds = new Set(imported.map((q) => q.id));
      db.questions = db.questions.filter((q) => !importedIds.has(q.id));
      res.status(500).json({ error: saved.error || 'Failed to save imported questions to Supabase.' });
      return;
    }
    res.json({ importedCount: imported.length, skippedCount: result.errorCount, rows: result.rows });
  });

  // ---- Telegram Group Live Quizzes (Executed inside Course Groups via Bot Polls) ----
  router.get('/exams', (_req, res) => {
    const db = store.read();
    const enriched = db.examinations.map((ex) => {
      const comm = db.communities.find((c) => c.courseId === ex.courseId && c.isEnabled);
      const sessions = (db.liveExamSessions || [])
        .filter((s) => s.examinationId === ex.id)
        .sort((a, b) => b.sessionNumber - a.sessionNumber);
      const latestSession = sessions[0] || null;
      const sentPolls = db.telegramQuizPolls.filter((p) => {
        if (p.examinationId !== ex.id) return false;
        return latestSession ? p.liveExamSessionId === latestSession.id : !p.liveExamSessionId;
      });
      const pollIds = new Set(sentPolls.map((p) => p.telegramPollId));
      const pollAnswers = db.telegramQuizAnswers.filter((a) => {
        if (a.examinationId !== ex.id) return false;
        return latestSession
          ? a.liveExamSessionId === latestSession.id || (!a.liveExamSessionId && pollIds.has(a.telegramPollId))
          : !a.liveExamSessionId;
      });
      const participantIds = new Set(pollAnswers.map((a) => a.studentId));
      const savedResultsCount = db.examSessions.filter(
        (s) => s.examinationId === ex.id && Boolean(s.result),
      ).length;
      const effectiveParticipants = Math.max(participantIds.size, savedResultsCount);
      const totalQCount = ex.snapshotQuestions.length || ex.questionCount || 0;
      const eligibleCount =
        ex.eligibilityType === 'all_students'
          ? db.students.filter((s) => s.status === 'active').length
          : db.enrollments.filter((e) => e.courseId === ex.courseId && e.status === 'active').length;
      return {
        ...ex,
        timePerQuestionSeconds: ex.timePerQuestionSeconds ?? 30,
        questionCount: totalQCount,
        courseName: db.courses.find((c) => c.id === ex.courseId)?.name || 'Course',
        community: comm
          ? { id: comm.id, groupName: comm.groupName, telegramGroupId: comm.telegramGroupId, inviteUrl: comm.inviteUrl }
          : null,
        runner: liveQuizRunner.getState(ex.id),
        sessionsCount: sessions.length,
        latestSession,
        counts: {
          eligible: eligibleCount,
          waiting: 0,
          active: effectiveParticipants,
          submitted: effectiveParticipants,
          expired: 0,
          sentPolls: sentPolls.length,
          totalPolls: totalQCount,
          totalAnswers: pollAnswers.length,
        },
      };
    });
    res.json({ examinations: enriched });
  });

  router.post('/exams', async (req, res) => {
    const schema = z.object({
      title: z.string().min(3).max(160),
      description: z.string().max(600).default(''),
      instructions: z.string().max(1000).default(''),
      courseId: z.string().min(1),
      durationMinutes: z.number().int().min(1).max(300).default(15),
      timePerQuestionSeconds: z.number().int().min(5).max(600).default(30),
      marksPerCorrect: z.number().min(0.25).max(20).default(2),
      negativeMarking: z.number().min(0).max(10).default(0.66),
      scheduledStartAt: z.string().min(4),
      scheduledEndAt: z.string().optional(),
      eligibilityType: z.enum(['enrolled_only', 'all_students']).default('enrolled_only'),
      status: z.enum(['draft', 'scheduled', 'registration_open', 'waiting_room', 'live']).default('scheduled'),
      leaderboardEnabled: z.boolean().default(true),
      provisionalLeaderboard: z.boolean().default(false),
      hideStudentNames: z.boolean().default(false),
      resultReleasePolicy: z.enum(['immediate', 'after_close', 'manual']).default('immediate'),
      tieBreaker: z.enum(['time_taken', 'correct_count']).default('time_taken'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid quiz payload.' });
      return;
    }
    const db = store.read();
    const startDate = new Date(parsed.data.scheduledStartAt);
    const computedEndIso =
      parsed.data.scheduledEndAt && parsed.data.scheduledEndAt.trim()
        ? parsed.data.scheduledEndAt
        : new Date((Number.isNaN(startDate.getTime()) ? Date.now() : startDate.getTime()) + parsed.data.durationMinutes * 60_000).toISOString();

    // Telegram Live Quizzes never import external MCQ sets; questions are strictly created/uploaded manually after scheduling.
    const exam: LiveExamination = {
      id: uid('exam'),
      title: parsed.data.title.trim(),
      description: parsed.data.description,
      instructions: parsed.data.instructions,
      courseId: parsed.data.courseId,
      selectedSetIds: [],
      selectedQuestionIds: [],
      randomCount: 0,
      durationMinutes: parsed.data.durationMinutes,
      timePerQuestionSeconds: parsed.data.timePerQuestionSeconds,
      questionCount: 0,
      marksPerCorrect: parsed.data.marksPerCorrect,
      negativeMarking: parsed.data.negativeMarking,
      scheduledStartAt: parsed.data.scheduledStartAt,
      scheduledEndAt: computedEndIso,
      maxAttempts: 1,
      eligibilityType: parsed.data.eligibilityType,
      status: parsed.data.status,
      leaderboardEnabled: parsed.data.leaderboardEnabled,
      provisionalLeaderboard: parsed.data.provisionalLeaderboard,
      hideStudentNames: parsed.data.hideStudentNames,
      resultReleasePolicy: parsed.data.resultReleasePolicy,
      tieBreaker: parsed.data.tieBreaker,
      reminderMinutes: db.settings.defaultReminderMinutes,
      snapshotLocked: parsed.data.status !== 'draft',
      snapshotQuestions: [],
      createdAt: new Date().toISOString(),
    };
    db.examinations.unshift(exam);
    store.addAudit(
      actor(req),
      'Telegram Group Quiz Scheduled',
      'examination',
      exam.id,
      `${exam.title} (${exam.timePerQuestionSeconds}s/Q, +${exam.marksPerCorrect}/-${exam.negativeMarking})`,
    );
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.examinations = db.examinations.filter((e) => e.id !== exam.id);
      res.status(500).json({ error: saved.error || 'Failed to save quiz to Supabase.' });
      return;
    }

    let scheduleNotified = false;
    let scheduleNoticeDetail: string | undefined;
    if (exam.status === 'scheduled') {
      const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
      const courseName = db.courses.find((c) => c.id === exam.courseId)?.name || 'Course';
      if (comm) {
        const noticeRes = await postScheduledQuizAnnouncement(exam, comm, courseName);
        scheduleNotified = noticeRes.sent;
        scheduleNoticeDetail = noticeRes.detail;
      }
    }

    broadcast('exam:state', { examId: exam.id, status: exam.status });
    res.status(201).json({ examination: exam, scheduleNotified, scheduleNoticeDetail });
  });

  router.post('/exams/:id/status', async (req, res) => {
    const parsed = z.object({
      status: z.enum([
        'draft', 'scheduled', 'registration_open', 'waiting_room',
        'live', 'completed', 'results_pending', 'results_published', 'cancelled',
      ]),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    exam.status = parsed.data.status;
    if (parsed.data.status !== 'draft') exam.snapshotLocked = true;
    store.addAudit(actor(req), 'Quiz Status Changed', 'examination', exam.id, `${exam.title} -> ${exam.status}`);
    await store.saveNow();
    broadcast('exam:state', { examId: exam.id, status: exam.status });
    res.json({ examination: exam });
  });

  // ---- Direct Live Exam Question Upload (Single, Bulk CSV, Delete) ----
  router.post('/exams/:id/questions', async (req, res) => {
    const parsed = z.object({
      questionText: z.string().min(3),
      options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]),
      correctOptionIndex: z.number().int().min(0).max(3),
      explanation: z.string().default(''),
      difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
      topicTag: z.string().min(1).default('General'),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid question fields.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    if (exam.status === 'results_published' || exam.status === 'cancelled') {
      res.status(400).json({ error: 'Cannot add questions to a finished quiz.' });
      return;
    }
    const maxOrder = exam.snapshotQuestions.reduce((m, q) => Math.max(m, q.order), 0);
    const snap: ExamSnapshotQuestion = {
      id: uid('snap'),
      sourceQuestionId: '',
      order: maxOrder + 1,
      questionText: parsed.data.questionText.trim(),
      options: parsed.data.options.map((o) => o.trim()) as [string, string, string, string],
      correctOptionIndex: parsed.data.correctOptionIndex,
      explanation: parsed.data.explanation.trim(),
      topicTag: parsed.data.topicTag.trim() || 'General',
      difficulty: parsed.data.difficulty,
    };
    exam.snapshotQuestions.push(snap);
    exam.questionCount = exam.snapshotQuestions.length;
    store.addAudit(actor(req), 'Live Quiz Question Added', 'examination', exam.id, `Added Q${snap.order} to ${exam.title}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      exam.snapshotQuestions = exam.snapshotQuestions.filter((q) => q.id !== snap.id);
      exam.questionCount = exam.snapshotQuestions.length;
      res.status(500).json({ error: saved.error || 'Failed to save question to Supabase.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.status(201).json({ question: snap, questions: exam.snapshotQuestions });
  });

  router.post('/exams/:id/questions/bulk', async (req, res) => {
    const parsed = z.object({
      csvText: z.string().min(5),
      dryRun: z.boolean().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'CSV content is required.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    if (exam.status === 'results_published' || exam.status === 'cancelled') {
      res.status(400).json({ error: 'Cannot upload questions to a finished quiz.' });
      return;
    }
    const existingTexts = exam.snapshotQuestions.map((q) => q.questionText);
    const result = parseCsvQuestions(parsed.data.csvText, existingTexts);
    if (parsed.data.dryRun) {
      res.json(result);
      return;
    }
    let nextOrder = exam.snapshotQuestions.reduce((m, q) => Math.max(m, q.order), 0);
    const added: ExamSnapshotQuestion[] = [];
    for (const row of result.rows) {
      if (row.errors.length > 0) continue;
      nextOrder += 1;
      const snap: ExamSnapshotQuestion = {
        id: uid('snap'),
        sourceQuestionId: '',
        order: nextOrder,
        questionText: row.questionText,
        options: row.options,
        correctOptionIndex: row.correctOptionIndex,
        explanation: row.explanation,
        topicTag: row.topicTag,
        difficulty: row.difficulty,
      };
      exam.snapshotQuestions.push(snap);
      added.push(snap);
    }
    if (added.length === 0) {
      res.status(400).json({ error: `No valid non-duplicate questions found in CSV (skipped ${result.errorCount}).` });
      return;
    }
    exam.questionCount = exam.snapshotQuestions.length;
    store.addAudit(actor(req), 'Live Quiz Bulk Upload', 'examination', exam.id, `Uploaded ${added.length} questions to ${exam.title}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      const addedIds = new Set(added.map((q) => q.id));
      exam.snapshotQuestions = exam.snapshotQuestions.filter((q) => !addedIds.has(q.id));
      exam.questionCount = exam.snapshotQuestions.length;
      res.status(500).json({ error: saved.error || 'Failed to upload questions to Supabase.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.json({ importedCount: added.length, skippedCount: result.errorCount, questions: exam.snapshotQuestions });
  });

  router.delete('/exams/:id/questions/:questionId', async (req, res) => {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const target = exam.snapshotQuestions.find((q) => q.id === req.params.questionId);
    if (!target) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    const sentOrders = new Set(
      db.telegramQuizPolls.filter((p) => p.examinationId === exam.id).map((p) => p.questionOrder),
    );
    if (sentOrders.has(target.order)) {
      res.status(400).json({ error: 'Cannot delete a question that has already been polled to the Telegram group.' });
      return;
    }
    const backup = [...exam.snapshotQuestions];
    const remaining = exam.snapshotQuestions
      .filter((q) => q.id !== target.id)
      .sort((a, b) => a.order - b.order);
    const maxSentOrder = Math.max(0, ...Array.from(sentOrders));
    let nextUnsentOrder = maxSentOrder;
    exam.snapshotQuestions = remaining.map((q) => {
      if (sentOrders.has(q.order)) return q;
      nextUnsentOrder += 1;
      return { ...q, order: nextUnsentOrder };
    });
    exam.questionCount = exam.snapshotQuestions.length;
    const saved = await store.saveNow();
    if (!saved.ok) {
      exam.snapshotQuestions = backup;
      exam.questionCount = exam.snapshotQuestions.length;
      res.status(500).json({ error: saved.error || 'Failed to delete question from Supabase.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.json({ ok: true, questions: exam.snapshotQuestions });
  });

  // ---- Telegram Live Quiz Controls (Schedule Notice + Begin + Dice + 3-2-1 + Next Activation + Finish + Student PDFs) ----
  router.post('/exams/:id/announce-schedule', async (req, res) => {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      res.status(400).json({ error: 'Link a Telegram group to this course in Telegram Communities first.' });
      return;
    }
    const courseName = db.courses.find((c) => c.id === exam.courseId)?.name || 'Course';
    const sent = await postScheduledQuizAnnouncement(exam, comm, courseName);
    if (!sent.sent) {
      res.status(502).json({ error: sent.detail || 'Could not post scheduled notice to Telegram group.' });
      return;
    }
    store.addAudit(actor(req), 'Schedule Notice Sent', 'examination', exam.id, `Announced schedule in ${comm.groupName}`);
    await store.saveNow();
    res.json({ ok: true });
  });

  router.post('/exams/:id/start-live', async (req, res) => {
    const parsed = z.object({
      openPeriodSeconds: z.number().int().min(5).max(600).optional(),
      autoAdvance: z.boolean().default(false),
      startNewSession: z.boolean().default(false),
    }).safeParse(req.body || {});
    const openPeriod = parsed.success ? parsed.data.openPeriodSeconds : undefined;
    const autoAdvance = parsed.success ? parsed.data.autoAdvance : false;
    const startNewSession = parsed.success ? parsed.data.startNewSession : false;
    const out = await liveQuizRunner.startLive({
      examId: req.params.id,
      openPeriodSeconds: openPeriod,
      autoAdvance,
      startNewSession,
      actorName: actor(req),
      broadcast,
    });
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Unable to start live quiz.' });
      return;
    }
    res.json({ ok: true, warning: out.warning, activeSession: out.activeSession, runner: out.runner });
  });

  router.post('/exams/:id/pause-live', (req, res) => {
    const runner = liveQuizRunner.pause(req.params.id, broadcast);
    res.json({ ok: true, runner });
  });

  router.post('/exams/:id/lock-chat', async (req, res) => {
    const parsed = z.object({ locked: z.boolean() }).safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'locked boolean is required.' });
      return;
    }
    const out = await liveQuizRunner.setChatLock(req.params.id, parsed.data.locked, broadcast);
    if (!out.ok) {
      res.status(400).json({ error: out.error || 'Failed updating chat lock.' });
      return;
    }
    res.json({ ok: true, runner: out.runner });
  });

  router.post('/exams/:id/send-next-poll', async (req, res) => {
    const parsed = z.object({
      openPeriodSeconds: z.number().int().min(5).max(600).optional(),
    }).safeParse(req.body || {});
    const openPeriod = parsed.success ? parsed.data.openPeriodSeconds : undefined;
    const out = await liveQuizRunner.activateNextQuestion({
      examId: req.params.id,
      openPeriodSeconds: openPeriod,
      actorName: actor(req),
      broadcast,
    });
    if (!out.ok) {
      res.status(out.status || 400).json({ error: out.error || 'Failed activating next question.' });
      return;
    }
    res.json({ ok: true, runner: out.runner });
  });

  router.post('/exams/:id/publish-group-leaderboard', async (req, res) => {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      res.status(400).json({ error: 'No linked Telegram group found for this course.' });
      return;
    }
    const requestedSessionId = typeof req.body?.sessionId === 'string' && req.body.sessionId ? req.body.sessionId : null;
    const board = buildGroupQuizLeaderboard(exam, requestedSessionId);
    const msg = formatGroupLeaderboardHtml({
      examTitle: exam.title,
      entries: board,
      isFinal: false,
      totalQuestions: exam.snapshotQuestions.length || exam.questionCount || 0,
      limit: 20,
    });
    const sent = await sendTelegramMessage(comm.telegramGroupId, msg);
    if (!sent.sent) {
      res.status(502).json({ error: sent.detail || 'Could not post leaderboard to Telegram group.' });
      return;
    }
    store.addAudit(actor(req), 'Live Leaderboard Shared', 'examination', exam.id, `Shared interim standings in ${comm.groupName}`);
    await store.saveNow();
    res.json({ ok: true, leaderboard: board });
  });

  router.post('/exams/:id/finish', async (req, res) => {
    const out = await liveQuizRunner.finishExam({
      examId: req.params.id,
      actorName: actor(req),
      broadcast,
    });
    if (!out.ok) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json({
      ok: true,
      leaderboard: out.leaderboard,
      sentToTelegram: out.sentToTelegram,
      pdfsSent: out.pdfsSent,
      pdfsFailed: out.pdfsFailed,
      pdfErrors: out.pdfErrors,
      unlockWarning: out.unlockWarning,
      runner: out.runner,
    });
  });

  router.get('/exams/:id/students/:studentId/pdf', async (req, res) => {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const requestedSessionId = typeof req.query.sessionId === 'string' && req.query.sessionId ? req.query.sessionId : null;
    const pdf = await buildStudentExamPdf(exam, req.params.studentId, requestedSessionId);
    if (!pdf.ok || !pdf.buffer) {
      res.status(404).json({ error: pdf.error || 'Could not build PDF.' });
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename || 'scorecard.pdf'}"`);
    res.send(pdf.buffer);
  });

  router.get('/exams/:id/monitor', async (req, res) => {
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    let transport = getTelegramTransportStatus();
    if (transport.mode === 'idle') {
      transport = await ensureTelegramUpdateTransport({
        onQuizAnswer: (evt) => broadcast('exam:session_update', evt),
        onMembershipUpdate: (memEvt) => {
          broadcast('community:updated', memEvt);
          broadcast('course:updated', memEvt);
        },
      });
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    const liveSessions = (db.liveExamSessions || [])
      .filter((s) => s.examinationId === exam.id)
      .sort((a, b) => b.sessionNumber - a.sessionNumber);
    const requestedSessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : null;
    const effectiveSessionId = resolveEffectiveSessionId(exam.id, requestedSessionId);
    const selectedSession = effectiveSessionId
      ? liveSessions.find((s) => s.id === effectiveSessionId) || null
      : null;

    const sentPolls = db.telegramQuizPolls
      .filter((p) => {
        if (p.examinationId !== exam.id) return false;
        return effectiveSessionId ? p.liveExamSessionId === effectiveSessionId : !p.liveExamSessionId;
      })
      .sort((a, b) => a.questionOrder - b.questionOrder);
    const sentPollIds = new Set(sentPolls.map((p) => p.telegramPollId));
    const pollAnswers = db.telegramQuizAnswers.filter((a) => {
      if (a.examinationId !== exam.id) return false;
      return effectiveSessionId
        ? a.liveExamSessionId === effectiveSessionId || (!a.liveExamSessionId && sentPollIds.has(a.telegramPollId))
        : !a.liveExamSessionId && sentPollIds.has(a.telegramPollId);
    });

    const byStudent = new Map<string, typeof pollAnswers>();
    for (const a of pollAnswers) {
      const list = byStudent.get(a.studentId) || [];
      list.push(a);
      byStudent.set(a.studentId, list);
    }
    const totalQuestions = Math.max(exam.snapshotQuestions.length, exam.questionCount || 0);
    const leaderboard = buildGroupQuizLeaderboard(exam, effectiveSessionId);
    let sessions = Array.from(byStudent.entries()).map(([studentId, list]) => {
      const st = db.students.find((s) => s.id === studentId);
      const boardRow = leaderboard.find((r) => r.studentId === studentId);
      return {
        id: studentId,
        studentName: st?.name || 'Student',
        telegramId: st?.telegramId || '',
        state: selectedSession?.status === 'completed' || exam.status === 'results_published' ? 'submitted' : 'active',
        answeredCount: list.length,
        totalQuestions,
        finalScore: boardRow?.finalScore,
        percentage: boardRow?.percentage,
        rank: boardRow?.rank,
      };
    });
    if (sessions.length === 0) {
      const savedSessions = db.examSessions.filter((s) => s.examinationId === exam.id && Boolean(s.result));
      sessions = savedSessions.map((s) => {
        const st = db.students.find((stu) => stu.id === s.studentId);
        const boardRow = leaderboard.find((r) => r.studentId === s.studentId);
        return {
          id: s.studentId,
          studentName: st?.name || 'Student',
          telegramId: st?.telegramId || '',
          state: 'submitted' as const,
          answeredCount: s.result?.attempted ?? 0,
          totalQuestions: s.result?.totalQuestions ?? totalQuestions,
          finalScore: boardRow?.finalScore ?? s.result?.finalScore,
          percentage: boardRow?.percentage ?? s.result?.percentage,
          rank: boardRow?.rank ?? s.rank,
        };
      });
    }
    res.json({
      exam: {
        ...exam,
        timePerQuestionSeconds: exam.timePerQuestionSeconds ?? 30,
        questionCount: totalQuestions,
      },
      runner: liveQuizRunner.getState(exam.id),
      transport,
      community: comm
        ? { groupName: comm.groupName, telegramGroupId: comm.telegramGroupId, inviteUrl: comm.inviteUrl }
        : null,
      liveSessions,
      activeSessionId: effectiveSessionId,
      selectedSession,
      sentPolls,
      sessions,
      leaderboard,
    });
  });

  router.post('/exams/:id/announce', async (req, res) => {
    const parsed = z.object({ message: z.string().min(2).max(500) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message required.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    let sentLive = false;
    if (comm) {
      const sendRes = await sendTelegramMessage(
        comm.telegramGroupId,
        `<b>Quiz Update: ${exam.title}</b>\n${parsed.data.message}`,
      );
      sentLive = sendRes.sent;
    }
    db.announcements.unshift({
      id: uid('ann'),
      title: `Quiz Update: ${exam.title}`,
      body: parsed.data.message,
      targetType: 'course_group',
      courseId: exam.courseId,
      status: 'sent',
      sentAt: new Date().toISOString(),
      recipientCount: db.enrollments.filter((e) => e.courseId === exam.courseId && e.status === 'active').length,
      createdAt: new Date().toISOString(),
    });
    store.addAudit(actor(req), 'Group Quiz Announcement', 'examination', exam.id, parsed.data.message);
    await store.saveNow();
    broadcast('exam:announcement', { examId: exam.id, message: parsed.data.message, at: new Date().toISOString() });
    res.json({ ok: true, sentToTelegram: sentLive });
  });

  // ---- Payments Management (UPI Verification, Bank Statements, Manual Review, Refunds & Audit) ----
  router.get('/payments', (_req, res) => {
    const db = store.read();
    const payments = [...db.payments]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => {
        const stu = db.students.find((s) => s.id === p.studentId);
        const normStatus = normalizePaymentStatus(p.status);
        return {
          ...p,
          status: normStatus,
          paymentReference: p.paymentReference || p.orderCode,
          studentName: stu?.name || 'Student',
          studentMobile: p.studentMobile || stu?.mobile || '',
          studentTelegramId: stu?.telegramId || '',
          courseName: db.courses.find((c) => c.id === p.courseId)?.name || 'Course',
          hasReceiptImage: Boolean(p.receiptStorageKey && !p.receiptDeletedAt),
          matchedTransaction: p.matchedBankTransactionId
            ? (db.bankTransactions || []).find((t) => t.id === p.matchedBankTransactionId) || null
            : null,
        };
      });

    const overview = {
      pending: payments.filter((p) => isPendingPaymentStatus(p.status) && p.status !== 'REVIEW_REQUIRED').length,
      reviewRequired: payments.filter((p) => p.status === 'REVIEW_REQUIRED').length,
      verified: payments.filter((p) => p.status === 'VERIFIED').length,
      failed: payments.filter((p) => p.status === 'FAILED').length,
      refundRequests: payments.filter(
        (p) =>
          p.status === 'REFUND_REQUESTED' ||
          p.status === 'REFUND_APPROVED' ||
          p.status === 'REFUND_PROCESSING',
      ).length,
      totalReceived: payments
        .filter((p) => p.status === 'VERIFIED')
        .reduce((acc, p) => acc + Number(p.expectedAmount || 0), 0),
    };

    const bankTransactions = [...(db.bankTransactions || [])]
      .sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));

    res.json({
      payments,
      overview,
      bankTransactions,
      upiConfig: {
        upiId: db.settings.upiId || '',
        upiMerchantName: db.settings.upiMerchantName || '',
        upiReceiptRetentionDays: db.settings.upiReceiptRetentionDays ?? 30,
      },
      razorpayStatus: getRazorpayConfigStatus(),
      taxRatePercent: Number(db.settings.taxRatePercent ?? 0),
    });
  });

  // Protected private receipt image stream (admin only)
  router.get('/payments/:id/receipt-image', (req, res) => {
    const db = store.read();
    const payment = db.payments.find((p) => p.id === req.params.id);
    if (!payment || !payment.receiptStorageKey || payment.receiptDeletedAt) {
      res.status(404).json({ error: 'Receipt image not found or expired.' });
      return;
    }
    const buf = readPrivateReceipt(payment.receiptStorageKey);
    if (!buf) {
      res.status(404).json({ error: 'Receipt file is unavailable.' });
      return;
    }
    res.setHeader('Content-Type', payment.receiptMimeType || 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buf);
  });

  // Bank statement upload history & imported transactions
  router.get('/payments/statements', (_req, res) => {
    const db = store.read();
    const statements = [...(db.bankStatements || [])].sort((a, b) =>
      String(b.uploadedAt).localeCompare(String(a.uploadedAt)),
    );
    const transactions = [...(db.bankTransactions || [])].sort((a, b) =>
      String(b.importedAt).localeCompare(String(a.importedAt)),
    );
    res.json({ statements, transactions });
  });

  // Admin bank statement upload — allowed ANY TIME with 3-level duplicate protection
  router.post('/payments/statements/upload', async (req, res) => {
    const parsed = z.object({
      fileName: z.string().min(1).max(200),
      fileDataUrl: z.string().min(10),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a valid CSV, XLSX, or PDF bank statement file.' });
      return;
    }

    const decoded = parseDataUrlOrBase64(parsed.data.fileDataUrl);
    if (!decoded || decoded.buffer.length === 0) {
      res.status(400).json({ error: 'Unable to decode uploaded bank statement.' });
      return;
    }
    if (decoded.buffer.length > MAX_STATEMENT_BYTES) {
      res.status(413).json({ error: 'Bank statement file must be 15 MB or smaller.' });
      return;
    }

    const fileType = detectStatementType(decoded.buffer, parsed.data.fileName, decoded.declaredMime);
    if (!fileType) {
      res.status(400).json({ error: 'Unsupported file type. Upload a valid CSV, XLSX, or PDF bank statement.' });
      return;
    }

    const db = store.read();
    db.bankStatements = db.bankStatements || [];
    db.bankTransactions = db.bankTransactions || [];

    const fileHash = sha256Hex(decoded.buffer);
    const nowIso = new Date().toISOString();
    const statementId = uid('stmt');
    const uploader = actor(req);

    // Level 1: Statement-level SHA-256 deduplication
    if (db.bankStatements.some((s) => s.fileHash === fileHash)) {
      const dupRecord: UpiBankStatement = {
        id: statementId,
        fileName: parsed.data.fileName,
        fileType,
        fileHash: `${fileHash}_dup_${Date.now()}`,
        fileSizeBytes: decoded.buffer.length,
        uploadedBy: uploader,
        uploadedAt: nowIso,
        processingStatus: 'duplicate_skipped',
        totalRowsParsed: 0,
        newlyImportedCount: 0,
        skippedDuplicateCount: 0,
        matchedCount: 0,
        reviewRequiredCount: 0,
        unmatchedCount: 0,
        errorDetail: 'Identical statement file was already uploaded earlier. Zero duplicate transactions processed.',
      };
      // Return existing match summary without inserting duplicate hash record
      res.json({
        duplicateStatement: true,
        statement: dupRecord,
        summary: {
          totalRowsParsed: 0,
          newlyImported: 0,
          skippedDuplicateTransactions: 0,
          skippedDebits: 0,
          matchedCount: 0,
          reviewRequiredCount: 0,
          unmatchedCount: 0,
          autoActivatedOrders: [],
        },
        message: 'This exact bank statement has already been processed. Already imported transactions were skipped safely.',
      });
      return;
    }

    let parsedRowsResult;
    try {
      parsedRowsResult = await parseBankStatementFile({
        buffer: decoded.buffer,
        fileType,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed parsing bank statement file.';
      res.status(400).json({ error: `Could not parse statement: ${message}` });
      return;
    }

    const storedStmt = savePrivateStatement(fileType, fileHash, decoded.buffer);
    const existingStatementHashes = new Set(db.bankStatements.map((s) => s.fileHash));
    const existingTxFingerprints = new Set(db.bankTransactions.map((t) => t.transactionFingerprint));
    const existingTxUtrs = new Set(db.bankTransactions.map((t) => t.utrReference).filter(Boolean));

    const recon = reconcileBankTransactions({
      statementId,
      statementHash: fileHash,
      incomingRows: parsedRowsResult.rows,
      existingStatementHashes,
      existingTxFingerprints,
      existingTxUtrs,
      orders: db.payments,
      makeId: () => uid('btx'),
      nowIso,
    });

    // Save newly imported non-duplicate credit transactions (Level 2 enforced)
    for (const tx of recon.importedTransactions) {
      db.bankTransactions.unshift(tx);
    }

    const autoActivatedOrders: string[] = [];
    for (const act of recon.actions) {
      if (act.action === 'matched' && act.orderId) {
        const order = db.payments.find((p) => p.id === act.orderId);
        if (!order || isVerifiedPaymentStatus(order.status)) continue;
        if (act.bankTransaction.utrReference && !order.utrReference) {
          order.utrReference = act.bankTransaction.utrReference;
        }
        const activated = await activateVerifiedPaymentOrder({
          order,
          actorName: `Bank Statement (${uploader})`,
          matchMethod: act.matchMethod,
          bankTransactionId: act.bankTransaction.id,
          note: act.reason,
          broadcast,
        });
        if (!activated.alreadyVerified) {
          autoActivatedOrders.push(order.orderCode);
        }
      } else if (act.action === 'review_required' && act.orderId) {
        const order = db.payments.find((p) => p.id === act.orderId);
        if (!order || isVerifiedPaymentStatus(order.status)) continue;
        order.status = 'REVIEW_REQUIRED';
        order.reviewReason = act.reason || 'Ambiguous bank credit requires manual admin review.';
        order.updatedAt = nowIso;
        order.logs.push({
          id: uid('plog'),
          action: 'REVIEW_REQUIRED',
          actor: `Bank Statement (${uploader})`,
          note: order.reviewReason,
          reason: order.reviewReason,
          metadata: { bankTransactionId: act.bankTransaction.id },
          at: nowIso,
        });
        const course = db.courses.find((c) => c.id === order.courseId);
        await notifyStudentPaymentEvent({
          studentId: order.studentId,
          type: 'payment_review_required',
          title: `Payment Under Manual Review · ${course?.name || 'Course'}`,
          body: `Order ${order.orderCode} is under manual verification with our accounts team. No further payment is needed.`,
          telegramHtml:
            `🔎 <b>Payment Under Manual Review</b>\n` +
            `Order: <code>${escapeTelegramHtml(order.orderCode)}</code>\n` +
            `Our team is reviewing your bank transaction manually. Please do not make another payment.`,
        });
      }
    }

    const statement: UpiBankStatement = {
      id: statementId,
      fileName: parsed.data.fileName,
      fileType,
      fileHash,
      fileSizeBytes: decoded.buffer.length,
      storageKey: storedStmt.storageKey,
      uploadedBy: uploader,
      uploadedAt: nowIso,
      processingStatus:
        parsedRowsResult.rows.length === 0
          ? 'partial'
          : recon.summary.reviewRequiredCount > 0
            ? 'partial'
            : 'completed',
      totalRowsParsed: recon.summary.totalRowsParsed,
      newlyImportedCount: recon.summary.newlyImported,
      skippedDuplicateCount: recon.summary.skippedDuplicateTransactions,
      matchedCount: recon.summary.matchedCount,
      reviewRequiredCount: recon.summary.reviewRequiredCount,
      unmatchedCount: recon.summary.unmatchedCount,
      errorDetail:
        parsedRowsResult.rows.length === 0
          ? 'No incoming credit transactions were detected in this statement.'
          : undefined,
    };
    db.bankStatements.unshift(statement);

    store.addAudit(
      uploader,
      'Bank Statement Processed',
      'bank_statement',
      statement.id,
      `${statement.fileName}: ${statement.newlyImportedCount} imported, ${statement.skippedDuplicateCount} duplicates skipped, ${statement.matchedCount} auto-verified, ${statement.reviewRequiredCount} review required, ${statement.unmatchedCount} unmatched.`,
    );

    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed saving bank statement results.' });
      return;
    }

    broadcast('payment:updated', { statementId: statement.id, matchedCount: statement.matchedCount });
    res.json({
      duplicateStatement: false,
      statement,
      summary: {
        ...recon.summary,
        skippedDebits: parsedRowsResult.skippedDebits,
        parserUsed: parsedRowsResult.parserUsed,
        autoActivatedOrders,
      },
      message: `Processed ${statement.fileName}: ${statement.matchedCount} matched & activated, ${statement.skippedDuplicateCount} duplicates skipped.`,
    });
  });

  // Consolidated payment audit log stream
  router.get('/payments/audit-logs', (_req, res) => {
    const db = store.read();
    const entries = db.payments.flatMap((p) => {
      const stu = db.students.find((s) => s.id === p.studentId);
      const course = db.courses.find((c) => c.id === p.courseId);
      return (p.logs || []).map((l, idx) => ({
        id: l.id || `${p.id}_${idx}`,
        orderId: p.id,
        orderCode: p.orderCode,
        paymentReference: p.paymentReference || p.orderCode,
        studentName: stu?.name || 'Student',
        courseName: course?.name || 'Course',
        action: l.action,
        actor: l.actor,
        note: l.note,
        reason: l.reason,
        at: l.at,
      }));
    });
    entries.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    res.json({ logs: entries.slice(0, 500) });
  });

  // Manual review & refund decisions (with mandatory decision reason & full audit log)
  router.post('/payments/:id/decision', async (req, res) => {
    const parsed = z.object({
      decision: z.enum([
        'VERIFIED',
        'REVIEW_REQUIRED',
        'FAILED',
        'REFUND_APPROVED',
        'REFUND_PROCESSING',
        'REFUNDED',
        'REFUND_REJECTED',
        'verified',
        'rejected',
        'refunded',
      ]),
      notes: z.string().max(600).default(''),
      reason: z.string().max(600).optional(),
      bankTransactionId: z.string().optional(),
      refundReference: z.string().max(100).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment decision.' });
      return;
    }

    const db = store.read();
    const payment = db.payments.find((p) => p.id === req.params.id);
    if (!payment) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }

    const decisionUpper = parsed.data.decision.toUpperCase();
    const targetStatus =
      decisionUpper === 'REJECTED'
        ? 'FAILED'
        : (decisionUpper as
            | 'VERIFIED'
            | 'REVIEW_REQUIRED'
            | 'FAILED'
            | 'REFUND_APPROVED'
            | 'REFUND_PROCESSING'
            | 'REFUNDED'
            | 'REFUND_REJECTED');

    const decisionReason = (parsed.data.reason || parsed.data.notes || '').trim();
    if (!decisionReason) {
      res.status(400).json({ error: 'A decision reason / note is required for audit compliance.' });
      return;
    }

    if (targetStatus === 'REFUNDED' && !String(parsed.data.refundReference || payment.refundReference || '').trim()) {
      res.status(400).json({ error: 'Please provide the refund transaction reference number before marking REFUNDED.' });
      return;
    }

    const adminName = actor(req);
    const nowIso = new Date().toISOString();
    const course = db.courses.find((c) => c.id === payment.courseId);

    // Optional manual linking to an unmatched/review bank credit transaction (allocation dedup enforced!)
    if (targetStatus === 'VERIFIED') {
      const currentNorm = String(payment.status || '').toUpperCase();
      if (
        currentNorm === 'REFUNDED' ||
        currentNorm === 'REFUND_APPROVED' ||
        currentNorm === 'REFUND_PROCESSING'
      ) {
        res.status(409).json({ error: `Cannot mark a ${currentNorm} order as VERIFIED.` });
        return;
      }
      if (payment.paymentGateway === 'razorpay' && !payment.razorpayPaymentId) {
        res.status(400).json({
          error: 'Razorpay orders cannot be manually verified without a captured Razorpay payment ID.',
        });
        return;
      }
      if (parsed.data.bankTransactionId) {
        const btx = (db.bankTransactions || []).find((t) => t.id === parsed.data.bankTransactionId);
        if (!btx) {
          res.status(404).json({ error: 'Selected bank transaction not found.' });
          return;
        }
        if (btx.matchedPaymentOrderId && btx.matchedPaymentOrderId !== payment.id) {
          res.status(409).json({ error: 'This bank credit is already allocated to another order.' });
          return;
        }
        btx.matchStatus = 'matched';
        btx.matchedPaymentOrderId = payment.id;
        btx.matchMethod = 'manual_review';
        btx.reviewReason = decisionReason;
        if (btx.utrReference && !payment.utrReference) {
          payment.utrReference = btx.utrReference;
        }
      }

      payment.reviewerNotes = decisionReason;
      const out = await activateVerifiedPaymentOrder({
        order: payment,
        actorName: adminName,
        matchMethod: 'manual_review',
        bankTransactionId: parsed.data.bankTransactionId,
        note: decisionReason,
        broadcast,
      });

      const saved = await store.saveNow();
      if (!saved.ok) {
        res.status(500).json({ error: saved.error || 'Failed to save verification decision.' });
        return;
      }
      res.json({ payment, alreadyVerified: out.alreadyVerified });
      return;
    }

    // All non-VERIFIED transitions
    payment.status = targetStatus;
    payment.reviewerNotes = decisionReason;
    payment.updatedAt = nowIso;

    if (targetStatus === 'REVIEW_REQUIRED') {
      payment.reviewReason = decisionReason;
    } else if (targetStatus === 'REFUND_APPROVED') {
      payment.refundApprovedAt = nowIso;
    } else if (targetStatus === 'REFUNDED') {
      payment.refundReference = String(parsed.data.refundReference || payment.refundReference || '').trim();
      payment.refundProcessedAt = nowIso;
    } else if (targetStatus === 'REFUND_REJECTED') {
      payment.refundRejectedReason = decisionReason;
    }

    payment.logs.push({
      id: uid('plog'),
      action: targetStatus,
      actor: adminName,
      note: decisionReason,
      reason: decisionReason,
      metadata: parsed.data.refundReference ? { refundReference: parsed.data.refundReference } : undefined,
      at: nowIso,
    });

    const studentNotifMap: Record<string, { type: Parameters<typeof notifyStudentPaymentEvent>[0]['type']; title: string; body: string }> = {
      REVIEW_REQUIRED: {
        type: 'payment_review_required',
        title: `Manual Review · ${payment.orderCode}`,
        body: `Your payment for ${course?.name || 'course'} is under manual verification. Note: ${decisionReason}`,
      },
      FAILED: {
        type: 'payment_failed',
        title: `Payment Not Verified · ${payment.orderCode}`,
        body: `Order ${payment.orderCode} could not be verified: ${decisionReason}`,
      },
      REFUND_APPROVED: {
        type: 'refund_approved',
        title: `Refund Approved · ${payment.orderCode}`,
        body: `Your refund request for ${course?.name || 'course'} has been approved. Note: ${decisionReason}`,
      },
      REFUND_PROCESSING: {
        type: 'refund_processing',
        title: `Refund Processing · ${payment.orderCode}`,
        body: `Your refund for order ${payment.orderCode} is currently being processed.`,
      },
      REFUNDED: {
        type: 'refunded',
        title: `Refund Completed · ${payment.orderCode}`,
        body: `Refund completed for ${course?.name || 'course'}. Reference: ${payment.refundReference}.`,
      },
      REFUND_REJECTED: {
        type: 'refund_rejected',
        title: `Refund Declined · ${payment.orderCode}`,
        body: `Your refund request for order ${payment.orderCode} was declined: ${decisionReason}`,
      },
    };
    const msgSpec = studentNotifMap[targetStatus];
    if (msgSpec) {
      await notifyStudentPaymentEvent({
        studentId: payment.studentId,
        type: msgSpec.type,
        title: msgSpec.title,
        body: msgSpec.body,
        telegramHtml: `<b>${escapeTelegramHtml(msgSpec.title)}</b>\n${escapeTelegramHtml(msgSpec.body)}`,
      });
    }

    store.addAudit(adminName, `Payment ${targetStatus}`, 'payment', payment.id, `${payment.orderCode}: ${decisionReason}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save payment decision to Supabase.' });
      return;
    }
    broadcast('payment:updated', { paymentId: payment.id, status: payment.status });
    res.json({ payment });
  });

  router.get('/payments/:id/receipt', async (req, res) => {
    const db = store.read();
    const payment = db.payments.find((p) => p.id === req.params.id);
    if (!payment) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    const student = db.students.find((s) => s.id === payment.studentId);
    const course = db.courses.find((c) => c.id === payment.courseId);
    if (!student || !course) {
      res.status(404).json({ error: 'Student or course not found for this receipt.' });
      return;
    }
    const enr = db.enrollments.find(
      (e) => e.paymentOrderId === payment.id || (e.studentId === student.id && e.courseId === course.id),
    );
    const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
    const buffer = await generateEnrollmentReceiptPdfBuffer({
      platformName: db.settings.platformName || 'ExamSphere',
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      brandTagline: db.settings.brandTagline,
      supportContact: db.settings.supportContact,
      receiptNumber: payment.orderCode,
      issuedAtIso: payment.verifiedAt || payment.updatedAt || payment.createdAt,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      courseName: course.name,
      enrollmentSource: 'payment',
      amountPaidInr: payment.expectedAmount,
      utrReference: payment.utrReference || undefined,
      paymentStatus: payment.status.replace('_', ' '),
      grantedAtIso: enr?.grantedAt || payment.createdAt,
      expiresAtIso: enr?.expiresAt || new Date(Date.now() + course.validityDays * 86_400_000).toISOString(),
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payment.orderCode}_Receipt.pdf"`);
    res.send(buffer);
  });

  router.get('/enrollments/:id/receipt', async (req, res) => {
    const db = store.read();
    const enr = db.enrollments.find((e) => e.id === req.params.id);
    if (!enr) {
      res.status(404).json({ error: 'Enrollment record not found.' });
      return;
    }
    const student = db.students.find((s) => s.id === enr.studentId);
    const course = db.courses.find((c) => c.id === enr.courseId);
    if (!student || !course) {
      res.status(404).json({ error: 'Student or course not found.' });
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
      paymentStatus: enr.status === 'active' ? 'Active' : enr.status,
      grantedAtIso: enr.grantedAt,
      expiresAtIso: enr.expiresAt,
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${receiptNo}_Receipt.pdf"`);
    res.send(buffer);
  });

  // ---- Telegram Group Control Center ----
  router.get('/communities', async (_req, res) => {
    const db = store.read();
    let botUsername = db.settings.telegramBotUsername.replace(/^@/, '');
    if (!botUsername && isTelegramConfigured()) {
      const me = await getTelegramBotIdentity();
      if (me.ok && me.username) {
        botUsername = me.username;
        db.settings.telegramBotUsername = me.username;
      }
    }

    const communities = db.communities.map((c) => {
      const course = db.courses.find((cr) => cr.id === c.courseId);
      const enrolledIds = new Set(
        db.enrollments
          .filter((e) => e.courseId === c.courseId && store.hasActiveEnrollment(e.studentId, c.courseId))
          .map((e) => e.studentId),
      );
      const memberships = db.memberships
        .filter((m) => m.communityId === c.id)
        .map((m) => {
          const st = db.students.find((s) => s.id === m.studentId);
          return {
            ...m,
            studentName: st?.name || 'Student',
            telegramId: st?.telegramId || '',
            telegramUsername: st?.telegramUsername || '',
            isEnrolled: enrolledIds.has(m.studentId),
          };
        });
      const memByStudent = new Map(memberships.map((m) => [m.studentId, m]));
      const roster = Array.from(enrolledIds).map((sid) => {
        const st = db.students.find((s) => s.id === sid);
        const mem = memByStudent.get(sid);
        const latestLink = db.inviteLinks.find(
          (l) => l.communityId === c.id && l.studentId === sid && !l.isRevoked,
        );
        return {
          studentId: sid,
          studentName: st?.name || 'Student',
          telegramId: st?.telegramId || '',
          telegramUsername: st?.telegramUsername || '',
          status: mem?.status === 'active'
            ? 'active'
            : mem?.status === 'removed'
              ? 'removed'
              : latestLink
                ? 'invited'
                : 'not_joined',
          joinedAt: mem?.joinedAt,
          latestInviteUrl: latestLink?.inviteUrl,
          latestInviteExpiresAt: latestLink?.expiresAt,
        };
      });
      const liveExams = db.examinations
        .filter((ex) => ex.courseId === c.courseId)
        .map((ex) => ({
          id: ex.id,
          title: ex.title,
          status: ex.status,
          scheduledStartAt: ex.scheduledStartAt,
          durationMinutes: ex.durationMinutes,
          timePerQuestionSeconds: ex.timePerQuestionSeconds ?? 30,
          questionCount: ex.snapshotQuestions.length || ex.questionCount || 0,
        }));
      const scheduledPosts = (db.scheduledGroupMessages || [])
        .filter(
          (p) =>
            p.communityId === c.id ||
            (c.telegramGroupId && String(p.chatId).trim() === String(c.telegramGroupId).trim()),
        )
        .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime());

      const verifiedMemberCount = memberships.filter((m) => m.status === 'active').length;
      const pendingJoinCount = roster.filter((r) => r.status !== 'active').length;
      return {
        ...c,
        setupStatus: resolveCommunitySetupStatus(c),
        courseName: course?.name || 'Course',
        enrolledCount: enrolledIds.size,
        verifiedMemberCount,
        pendingJoinCount,
        memberships,
        roster,
        inviteLinks: db.inviteLinks.filter((l) => l.communityId === c.id).slice(0, 20),
        liveExams,
        scheduledPosts,
        addBotUrl: buildTelegramAddBotToGroupUrl(botUsername, `crs_${c.courseId.slice(0, 8)}`),
      };
    });

    const attachedIds = new Set(db.communities.map((c) => String(c.telegramGroupId).trim()).filter(Boolean));
    const detectedGroups = (db.detectedTelegramGroups || []).map((g) => ({
      ...g,
      isAttached: attachedIds.has(String(g.telegramGroupId).trim()),
    }));

    res.json({
      communities,
      detectedGroups,
      botConfigured: isTelegramConfigured(),
      botUsername,
      globalAddBotUrl: buildTelegramAddBotToGroupUrl(botUsername, 'adyansh_group'),
    });
  });

  router.post('/communities', async (req, res) => {
    const parsed = z.object({
      courseId: z.string().min(1),
      groupName: z.string().min(2).max(128),
      telegramGroupId: z.string().max(40).optional().default(''),
      description: z.string().max(255).optional().default(''),
      photoUrl: z.string().max(500_000).optional(),
      inviteUrl: z.string().max(300).optional(),
      welcomeMessage: z.string().max(1500).optional(),
      chatLocked: z.boolean().default(false),
      strictEnrollmentGuard: z.boolean().default(true),
      protectContent: z.boolean().default(false),
      autoRemoveOnExpiry: z.boolean().default(true),
      isEnabled: z.boolean().default(true),
      sendWelcomeOnConnect: z.boolean().default(true),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid group settings.' });
      return;
    }
    const cleanInvite = parsed.data.inviteUrl?.trim() || undefined;
    if (cleanInvite && !/^https:\/\/t\.me\//i.test(cleanInvite)) {
      res.status(400).json({ error: 'Group invite URL must start with https://t.me/' });
      return;
    }
    if (parsed.data.photoUrl && !isSafeThumbnailUrl(parsed.data.photoUrl)) {
      res.status(400).json({ error: 'Group profile image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }
    const cleanGroupId = (parsed.data.telegramGroupId || '').trim();
    const db = store.read();
    const existing = db.communities.find((c) => c.courseId === parsed.data.courseId);
    const comm = existing || {
      id: uid('com'),
      courseId: parsed.data.courseId,
      groupName: parsed.data.groupName.trim(),
      telegramGroupId: cleanGroupId,
      isEnabled: parsed.data.isEnabled,
      botIsAdmin: false,
      autoRemoveOnExpiry: parsed.data.autoRemoveOnExpiry,
      createdAt: new Date().toISOString(),
    };

    comm.groupName = parsed.data.groupName.trim();
    comm.telegramGroupId = cleanGroupId;
    comm.description = parsed.data.description.trim();
    comm.photoUrl = parsed.data.photoUrl?.trim() || undefined;
    comm.inviteUrl = cleanInvite;
    comm.welcomeMessage = parsed.data.welcomeMessage?.trim() || undefined;
    comm.chatLocked = parsed.data.chatLocked;
    comm.strictEnrollmentGuard = parsed.data.strictEnrollmentGuard;
    comm.protectContent = parsed.data.protectContent;
    comm.autoRemoveOnExpiry = parsed.data.autoRemoveOnExpiry;
    comm.isEnabled = parsed.data.isEnabled;
    if (!cleanGroupId) {
      comm.setupStatus = 'pending_bot_add';
      comm.botIsAdmin = false;
      comm.lastError = undefined;
    }

    if (!existing) {
      db.communities.push(comm);
    }

    let applyResult: { applied: string[]; warnings: string[] } = { applied: [], warnings: [] };
    if (cleanGroupId) {
      applyResult = await applyTelegramCommunityConfig(comm, {
        sendWelcome: parsed.data.sendWelcomeOnConnect,
      });
    }

    store.addAudit(
      actor(req),
      existing ? 'Telegram Group Updated' : cleanGroupId ? 'Telegram Group Connected' : 'Telegram Group Prepared',
      'community',
      comm.id,
      `${comm.groupName}${cleanGroupId ? ` (${cleanGroupId})` : ' (waiting for bot add)'}`,
    );

    const saved = await store.saveNow();
    if (!saved.ok) {
      if (!existing) db.communities = db.communities.filter((c) => c.id !== comm.id);
      res.status(500).json({ error: saved.error || 'Failed to save Telegram group.' });
      return;
    }
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    broadcast('course:updated', { courseId: comm.courseId });
    res.status(existing ? 200 : 201).json({
      community: comm,
      applied: applyResult.applied,
      warnings: applyResult.warnings,
      addBotUrl: buildTelegramAddBotToGroupUrl(
        db.settings.telegramBotUsername.replace(/^@/, ''),
        `crs_${comm.courseId.slice(0, 8)}`,
      ),
    });
  });

  router.patch('/communities/:id', async (req, res) => {
    const parsed = z.object({
      groupName: z.string().min(2).max(128).optional(),
      telegramGroupId: z.string().max(40).optional(),
      description: z.string().max(255).optional(),
      photoUrl: z.string().max(500_000).optional(),
      removePhoto: z.boolean().optional(),
      inviteUrl: z.string().max(300).optional(),
      welcomeMessage: z.string().max(1500).optional(),
      chatLocked: z.boolean().optional(),
      strictEnrollmentGuard: z.boolean().optional(),
      protectContent: z.boolean().optional(),
      autoRemoveOnExpiry: z.boolean().optional(),
      isEnabled: z.boolean().optional(),
      sendWelcomeNow: z.boolean().optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid group update payload.' });
      return;
    }
    if (parsed.data.inviteUrl?.trim() && !/^https:\/\/t\.me\//i.test(parsed.data.inviteUrl.trim())) {
      res.status(400).json({ error: 'Invite URL must start with https://t.me/' });
      return;
    }
    if (parsed.data.photoUrl && !isSafeThumbnailUrl(parsed.data.photoUrl)) {
      res.status(400).json({ error: 'Group profile image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Telegram group not found.' });
      return;
    }
    const photoChanged = parsed.data.photoUrl !== undefined && parsed.data.photoUrl !== comm.photoUrl;
    if (parsed.data.groupName !== undefined) comm.groupName = parsed.data.groupName.trim();
    if (parsed.data.telegramGroupId !== undefined) comm.telegramGroupId = parsed.data.telegramGroupId.trim();
    if (parsed.data.description !== undefined) comm.description = parsed.data.description.trim();
    if (parsed.data.removePhoto) comm.photoUrl = undefined;
    else if (parsed.data.photoUrl !== undefined) comm.photoUrl = parsed.data.photoUrl.trim() || undefined;
    if (parsed.data.inviteUrl !== undefined) comm.inviteUrl = parsed.data.inviteUrl.trim() || undefined;
    if (parsed.data.welcomeMessage !== undefined) comm.welcomeMessage = parsed.data.welcomeMessage.trim() || undefined;
    if (parsed.data.chatLocked !== undefined) comm.chatLocked = parsed.data.chatLocked;
    if (parsed.data.strictEnrollmentGuard !== undefined) comm.strictEnrollmentGuard = parsed.data.strictEnrollmentGuard;
    if (parsed.data.protectContent !== undefined) comm.protectContent = parsed.data.protectContent;
    if (parsed.data.autoRemoveOnExpiry !== undefined) comm.autoRemoveOnExpiry = parsed.data.autoRemoveOnExpiry;
    if (parsed.data.isEnabled !== undefined) comm.isEnabled = parsed.data.isEnabled;

    let applyResult: { applied: string[]; warnings: string[] } = { applied: [], warnings: [] };
    if (comm.telegramGroupId?.trim()) {
      applyResult = await applyTelegramCommunityConfig(comm, {
        updatePhoto: photoChanged,
        removePhoto: Boolean(parsed.data.removePhoto),
        sendWelcome: Boolean(parsed.data.sendWelcomeNow),
      });
    } else {
      comm.setupStatus = 'pending_bot_add';
      comm.botIsAdmin = false;
    }

    store.addAudit(
      actor(req),
      'Telegram Group Controls Updated',
      'community',
      comm.id,
      `${comm.groupName} (${applyResult.applied.join(', ') || 'saved'})`,
    );
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save Telegram group settings.' });
      return;
    }
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    broadcast('course:updated', { courseId: comm.courseId });
    res.json({ community: comm, applied: applyResult.applied, warnings: applyResult.warnings });
  });

  router.post('/communities/:id/attach-detected', async (req, res) => {
    const parsed = z.object({
      telegramGroupId: z.string().min(4).max(40),
      sendWelcome: z.boolean().default(true),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid telegramGroupId is required.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Course group not found.' });
      return;
    }
    comm.telegramGroupId = parsed.data.telegramGroupId.trim();
    const applyResult = await applyTelegramCommunityConfig(comm, {
      sendWelcome: parsed.data.sendWelcome,
      updatePhoto: Boolean(comm.photoUrl),
    });
    const det = (db.detectedTelegramGroups || []).find((g) => g.telegramGroupId === comm.telegramGroupId);
    if (det) {
      det.attachedCommunityId = comm.id;
      det.title = comm.groupName;
    }
    store.addAudit(actor(req), 'Detected Group Attached', 'community', comm.id, `${comm.groupName} -> ${comm.telegramGroupId}`);
    await store.saveNow();
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    broadcast('course:updated', { courseId: comm.courseId });
    res.json({ community: comm, applied: applyResult.applied, warnings: applyResult.warnings });
  });

  router.post('/communities/:id/sync', async (req, res) => {
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm) {
      res.status(404).json({ error: 'Telegram group not found.' });
      return;
    }
    if (!comm.telegramGroupId?.trim()) {
      res.status(400).json({ error: 'Connect a Telegram group first by adding the bot.' });
      return;
    }
    const info = await getTelegramChatInfo(comm.telegramGroupId);
    if (!info.ok) {
      comm.botIsAdmin = false;
      comm.setupStatus = 'error';
      comm.lastError = info.detail || 'Could not reach Telegram group.';
      await store.saveNow();
      res.status(502).json({ error: comm.lastError, community: comm });
      return;
    }
    comm.botIsAdmin = Boolean(info.botIsAdmin);
    comm.memberCount = info.memberCount ?? comm.memberCount;
    comm.botPermissions = info.botPermissions;
    comm.lastSyncedAt = new Date().toISOString();
    comm.setupStatus = info.botIsAdmin ? 'connected' : 'error';
    comm.lastError = info.botIsAdmin ? undefined : 'Bot must be promoted to Administrator in this group.';
    if (info.inviteLink && !comm.inviteUrl) comm.inviteUrl = info.inviteLink;
    await store.saveNow();
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    res.json({ community: comm, info });
  });

  router.post('/communities/:id/verify-members', async (req, res) => {
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm || !comm.telegramGroupId?.trim()) {
      res.status(400).json({ error: 'Connect a Telegram group before verifying members.' });
      return;
    }
    const enrolledStudents = db.enrollments
      .filter((e) => e.courseId === comm.courseId && store.hasActiveEnrollment(e.studentId, comm.courseId))
      .map((e) => db.students.find((s) => s.id === e.studentId))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));

    let activeCount = 0;
    let missingCount = 0;
    let errors = 0;
    const nowIso = new Date().toISOString();
    for (const student of enrolledStudents) {
      const check = await getTelegramChatMember(comm.telegramGroupId, student.telegramId);
      if (!check.ok) {
        errors += 1;
        continue;
      }
      const existing = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
      if (check.isMember) {
        activeCount += 1;
        if (existing) {
          existing.status = 'active';
          existing.joinedAt = existing.joinedAt || nowIso;
          existing.removedAt = undefined;
        } else {
          db.memberships.push({
            id: uid('mem'),
            communityId: comm.id,
            studentId: student.id,
            status: 'active',
            joinedAt: nowIso,
          });
        }
      } else {
        missingCount += 1;
        if (existing && existing.status === 'active') {
          existing.status = 'removed';
          existing.removedAt = nowIso;
        }
      }
    }
    comm.lastSyncedAt = nowIso;
    store.addAudit(
      actor(req),
      'Group Membership Verified',
      'community',
      comm.id,
      `Checked ${enrolledStudents.length} enrolled student(s): ${activeCount} active, ${missingCount} not in group.`,
    );
    await store.saveNow();
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    res.json({ checked: enrolledStudents.length, activeCount, missingCount, errors });
  });

  router.post('/communities/:id/message', async (req, res) => {
    const parsed = z.object({
      messageText: z.string().max(3500).default(''),
      imageUrl: z.string().max(600_000).optional(),
      protectContent: z.boolean().default(false),
      pinMessage: z.boolean().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message payload.' });
      return;
    }
    const cleanText = parsed.data.messageText.trim();
    const cleanImage = (parsed.data.imageUrl || '').trim();
    if (!cleanText && !cleanImage) {
      res.status(400).json({ error: 'Write a message or attach an image.' });
      return;
    }
    if (cleanImage && !isSafeThumbnailUrl(cleanImage)) {
      res.status(400).json({ error: 'Image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm || !comm.telegramGroupId?.trim()) {
      res.status(400).json({ error: 'Connect a Telegram group first.' });
      return;
    }
    const useProtect = Boolean(parsed.data.protectContent || comm.protectContent);
    const result = cleanImage
      ? await sendTelegramPhoto(comm.telegramGroupId, cleanImage, cleanText || undefined, { protectContent: useProtect })
      : await sendTelegramMessageWithId(comm.telegramGroupId, cleanText, undefined, { protectContent: useProtect })
          .then((r) => ({ ok: r.sent, messageId: r.messageId, detail: r.detail }));

    if (!result.ok) {
      res.status(502).json({ error: result.detail || 'Telegram failed to send the message.' });
      return;
    }
    let pinned = false;
    if (parsed.data.pinMessage && result.messageId) {
      const pinRes = await pinTelegramChatMessage(comm.telegramGroupId, result.messageId, true);
      pinned = pinRes.ok;
    }
    db.scheduledGroupMessages = db.scheduledGroupMessages || [];
    db.scheduledGroupMessages.push({
      id: uid('sched'),
      communityId: comm.id,
      chatId: comm.telegramGroupId,
      chatTitle: comm.groupName,
      messageText: cleanText,
      imageUrl: cleanImage || undefined,
      protectContent: useProtect,
      pinMessage: parsed.data.pinMessage,
      scheduledAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      status: 'sent',
      createdAt: new Date().toISOString(),
    });
    store.addAudit(actor(req), 'Group Broadcast Sent', 'community', comm.id, `${comm.groupName}${pinned ? ' (pinned)' : ''}`);
    await store.saveNow();
    broadcast('scheduled_posts:updated', { communityId: comm.id });
    res.json({ ok: true, messageId: result.messageId, pinned });
  });

  router.post('/communities/:id/invite', async (req, res) => {
    const parsed = z.object({
      studentId: z.string().min(1),
      expiresHours: z.number().min(1).max(168).default(24),
      memberLimit: z.number().int().min(1).max(10).default(1),
      allowUnenrolled: z.boolean().default(false),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'studentId required.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    const student = db.students.find((s) => s.id === parsed.data.studentId);
    if (!comm || !student) {
      res.status(404).json({ error: 'Group or student not found.' });
      return;
    }
    const hasEnrollment = store.hasActiveEnrollment(student.id, comm.courseId);
    if (!hasEnrollment && comm.strictEnrollmentGuard && !parsed.data.allowUnenrolled) {
      res.status(403).json({
        error: `${student.name} is not enrolled in this course. Strict Enrollment Guard blocked generating an invite link.`,
      });
      return;
    }
    const expireUnix = computeInviteExpiryUnix(parsed.data.expiresHours);
    const inv = await createSingleUseInviteLink(
      comm.telegramGroupId,
      expireUnix,
      student.name,
      parsed.data.memberLimit,
    );
    const finalInviteUrl =
      inv.ok && inv.inviteUrl
        ? inv.inviteUrl
        : isValidTelegramInviteUrl(comm.inviteUrl)
          ? comm.inviteUrl.trim()
          : '';
    if (!finalInviteUrl) {
      res.status(400).json({
        error: inv.error || 'Telegram could not generate a temporary invite link. Make sure the bot is an admin with "Invite Users via Link" permission.',
      });
      return;
    }
    const warning = !inv.ok ? inv.error : undefined;
    const link = {
      id: uid('inv'),
      communityId: comm.id,
      studentId: student.id,
      inviteUrl: finalInviteUrl,
      memberLimit: inv.ok ? parsed.data.memberLimit : 0,
      expiresAt: new Date(expireUnix * 1000).toISOString(),
      isRevoked: false,
      createdAt: new Date().toISOString(),
    };
    db.inviteLinks.unshift(link);
    const sendRes = await sendTelegramMessage(
      student.telegramId,
      `<b>Temporary Group Join Link</b>\nTap below to join <b>${escapeTelegramHtml(comm.groupName)}</b>.\nThis link expires in <b>${parsed.data.expiresHours} hour(s)</b> and allows <b>${parsed.data.memberLimit}</b> use(s).`,
      { inline_keyboard: [[{ text: 'Join Course Group', url: finalInviteUrl }]] },
    );
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.inviteLinks = db.inviteLinks.filter((l) => l.id !== link.id);
      res.status(500).json({ error: saved.error || 'Failed to save invite link.' });
      return;
    }
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    res.status(201).json({
      link,
      liveSingleUse: inv.ok,
      sentToTelegram: sendRes.sent,
      warning: warning || (!sendRes.sent ? `Invite created, but bot DM failed: ${sendRes.detail || 'student has not started the bot'}` : undefined),
    });
  });

  router.post('/communities/:id/invite-all-enrolled', async (req, res) => {
    const parsed = z.object({ expiresHours: z.number().min(1).max(168).default(24) }).safeParse(req.body || {});
    const expiresHours = parsed.success ? parsed.data.expiresHours : 24;
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    if (!comm || !comm.telegramGroupId?.trim()) {
      res.status(400).json({ error: 'Connect a Telegram group first.' });
      return;
    }
    const activeMemberIds = new Set(
      db.memberships.filter((m) => m.communityId === comm.id && m.status === 'active').map((m) => m.studentId),
    );
    const targetStudents = db.enrollments
      .filter((e) => e.courseId === comm.courseId && store.hasActiveEnrollment(e.studentId, comm.courseId))
      .map((e) => db.students.find((s) => s.id === e.studentId))
      .filter((s): s is NonNullable<typeof s> => Boolean(s) && !activeMemberIds.has(s!.id));

    let sentCount = 0;
    let failedCount = 0;
    const expireUnix = computeInviteExpiryUnix(expiresHours);
    for (const student of targetStudents) {
      const inv = await createSingleUseInviteLink(comm.telegramGroupId, expireUnix, student.name, 1);
      const url = inv.ok && inv.inviteUrl ? inv.inviteUrl : '';
      if (!url) {
        failedCount += 1;
        continue;
      }
      db.inviteLinks.unshift({
        id: uid('inv'),
        communityId: comm.id,
        studentId: student.id,
        inviteUrl: url,
        memberLimit: 1,
        expiresAt: new Date(expireUnix * 1000).toISOString(),
        isRevoked: false,
        createdAt: new Date().toISOString(),
      });
      const dm = await sendTelegramMessage(
        student.telegramId,
        `<b>Join Your Course Group</b>\nHere is your personal single-use link to join <b>${escapeTelegramHtml(comm.groupName)}</b>.\nExpires in <b>${expiresHours} hour(s)</b>.`,
        { inline_keyboard: [[{ text: 'Join Course Group', url }]] },
      );
      if (dm.sent) sentCount += 1;
      else failedCount += 1;
    }
    store.addAudit(actor(req), 'Bulk Group Invites Sent', 'community', comm.id, `Targeted ${targetStudents.length}, sent ${sentCount}, failed ${failedCount}`);
    await store.saveNow();
    broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    res.json({ targeted: targetStudents.length, sentCount, failedCount });
  });

  router.post('/communities/:id/revoke-link', async (req, res) => {
    const parsed = z.object({ linkId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'linkId required.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    const link = db.inviteLinks.find((l) => l.id === parsed.data.linkId);
    if (comm && link) {
      link.isRevoked = true;
      await revokeInviteLink(comm.telegramGroupId, link.inviteUrl);
      const saved = await store.saveNow();
      if (!saved.ok) {
        res.status(500).json({ error: saved.error || 'Failed to update invite link.' });
        return;
      }
      broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    }
    res.json({ ok: true });
  });

  router.post('/communities/:id/remove-member', async (req, res) => {
    const parsed = z.object({ studentId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'studentId required.' });
      return;
    }
    const db = store.read();
    const comm = db.communities.find((c) => c.id === req.params.id);
    const student = db.students.find((s) => s.id === parsed.data.studentId);
    if (comm && student) {
      const mem = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
      if (mem) {
        mem.status = 'removed';
        mem.removedAt = new Date().toISOString();
      }
      await removeGroupMember(comm.telegramGroupId, student.telegramId);
      store.addAudit(actor(req), 'Community Member Removed', 'community', comm.id, `Removed ${student.name}`);
      const saved = await store.saveNow();
      if (!saved.ok) {
        res.status(500).json({ error: saved.error || 'Failed to remove member.' });
        return;
      }
      broadcast('community:updated', { communityId: comm.id, courseId: comm.courseId });
    }
    res.json({ ok: true });
  });

  router.delete('/communities/:id', async (req, res) => {
    const db = store.read();
    const idx = db.communities.findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Telegram group not found.' });
      return;
    }
    const [removed] = db.communities.splice(idx, 1);
    db.inviteLinks = db.inviteLinks.filter((l) => l.communityId !== removed.id);
    db.memberships = db.memberships.filter((m) => m.communityId !== removed.id);
    store.addAudit(actor(req), 'Telegram Group Removed', 'community', removed.id, removed.groupName);
    await store.saveNow();
    broadcast('community:updated', { deletedId: removed.id, courseId: removed.courseId });
    broadcast('course:updated', { courseId: removed.courseId });
    res.json({ ok: true });
  });

  // ---- Announcements & Bot Notifications (Individual 1-to-1 Telegram Bot DMs + Scheduling + Images) ----
  router.get('/announcements', (_req, res) => {
    const db = store.read();
    const sorted = [...db.announcements].sort((a, b) => {
      if (a.status === 'scheduled' && b.status !== 'scheduled') return -1;
      if (b.status === 'scheduled' && a.status !== 'scheduled') return 1;
      const aTime = new Date(a.scheduledFor || a.sentAt || a.createdAt).getTime();
      const bTime = new Date(b.scheduledFor || b.sentAt || b.createdAt).getTime();
      return bTime - aTime;
    });
    res.json({
      announcements: sorted.map((a) => {
        const courseName = a.courseId ? db.courses.find((c) => c.id === a.courseId)?.name : undefined;
        const targetStudent = a.targetStudentId
          ? db.students.find((s) => s.id === a.targetStudentId)
          : undefined;
        const scope =
          a.recipientScope ||
          (targetStudent ? 'single_student' : a.courseId ? 'course_students' : 'all_students');
        const audienceLabel = describeAnnouncementAudience({
          recipientScope: scope,
          courseName,
          studentName: targetStudent?.name,
        });
        return {
          ...a,
          recipientScope: scope,
          courseName: audienceLabel,
          audienceLabel,
          targetStudentName: targetStudent?.name,
          sentCount: a.recipientCount,
          attemptedCount: a.attemptedCount ?? a.recipientCount,
        };
      }),
    });
  });

  router.post('/announcements', async (req, res) => {
    const parsed = z.object({
      title: z.string().min(2).max(160),
      body: z.string().min(1).max(3000),
      imageUrl: z.string().max(600_000).optional(),
      recipientScope: z
        .enum(['single_student', 'course_students', 'not_enrolled_students', 'enrolled_any_students', 'all_students'])
        .optional(),
      deliveryMode: z.enum(['now', 'schedule']).default('now'),
      scheduledFor: z.string().optional(),
      courseId: z.string().optional(),
      studentId: z.string().optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement.' });
      return;
    }

    const cleanImage = (parsed.data.imageUrl || '').trim();
    if (cleanImage && !isSafeThumbnailUrl(cleanImage)) {
      res.status(400).json({ error: 'Announcement image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }

    const db = store.read();
    const scope =
      parsed.data.recipientScope ||
      (parsed.data.studentId ? 'single_student' : parsed.data.courseId ? 'course_students' : 'all_students');

    if (scope === 'single_student') {
      if (!parsed.data.studentId || !db.students.some((s) => s.id === parsed.data.studentId)) {
        res.status(400).json({ error: 'Please select a valid registered student.' });
        return;
      }
    }
    if (scope === 'course_students') {
      if (!parsed.data.courseId || !db.courses.some((c) => c.id === parsed.data.courseId)) {
        res.status(400).json({ error: 'Please select a valid course.' });
        return;
      }
    }

    const isSchedule = parsed.data.deliveryMode === 'schedule';
    let scheduledIso: string | undefined;
    if (isSchedule) {
      const dueMs = parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor).getTime() : NaN;
      if (!Number.isFinite(dueMs)) {
        res.status(400).json({ error: 'Please choose a valid schedule date and time.' });
        return;
      }
      scheduledIso = new Date(dueMs).toISOString();
    }

    const resolved = resolveAnnouncementRecipients({
      students: db.students,
      enrollments: db.enrollments,
      recipientScope: scope,
      courseId: scope === 'course_students' ? parsed.data.courseId : undefined,
      studentId: scope === 'single_student' ? parsed.data.studentId : undefined,
    });

    if (!isSchedule && resolved.recipients.length === 0) {
      res.status(400).json({
        error: resolved.reasonIfEmpty || 'No matching active students found to send this announcement.',
      });
      return;
    }

    const ann: Announcement = {
      id: uid('ann'),
      title: parsed.data.title.trim(),
      body: parsed.data.body.trim(),
      imageUrl: cleanImage || undefined,
      targetType: 'bot_broadcast',
      recipientScope: scope,
      courseId: scope === 'course_students' ? parsed.data.courseId : undefined,
      targetStudentId: scope === 'single_student' ? parsed.data.studentId : undefined,
      status: isSchedule ? 'scheduled' : 'sent',
      scheduledFor: scheduledIso,
      recipientCount: 0,
      attemptedCount: resolved.recipients.length,
      createdAt: new Date().toISOString(),
    };

    const courseName = ann.courseId ? db.courses.find((c) => c.id === ann.courseId)?.name : undefined;
    const studentName = ann.targetStudentId ? db.students.find((s) => s.id === ann.targetStudentId)?.name : undefined;
    const audienceLabel = describeAnnouncementAudience({
      recipientScope: scope,
      courseName,
      studentName,
    });

    if (isSchedule) {
      db.announcements.unshift(ann);
      store.addAudit(
        actor(req),
        'Bot Announcement Scheduled',
        'announcement',
        ann.id,
        `${ann.title} → ${audienceLabel} @ ${scheduledIso}`,
      );
      const saved = await store.saveNow();
      if (!saved.ok) {
        db.announcements = db.announcements.filter((a) => a.id !== ann.id);
        res.status(500).json({ error: saved.error || 'Failed to schedule announcement in Supabase.' });
        return;
      }
      broadcast('announcement:created', ann);
      res.status(201).json({ announcement: ann, scheduled: true, estimatedRecipients: resolved.recipients.length });
      return;
    }

    const delivery = await dispatchAnnouncementToRecipients({ db, announcement: ann });
    db.announcements.unshift(ann);
    store.addAudit(
      actor(req),
      'Bot Notification Sent',
      'announcement',
      ann.id,
      `${ann.title} → ${audienceLabel} (${delivery.sent}/${delivery.attempted} delivered)`,
    );

    const saved = await store.saveNow();
    if (!saved.ok) {
      db.announcements = db.announcements.filter((a) => a.id !== ann.id);
      const idSet = new Set(delivery.createdNotificationIds);
      db.notifications = db.notifications.filter((n) => !idSet.has(n.id));
      res.status(500).json({ error: saved.error || 'Failed to save announcement to Supabase.' });
      return;
    }

    broadcast('announcement:created', ann);
    broadcast('notification:updated', { announcementId: ann.id });
    res.status(201).json({
      announcement: ann,
      delivery: {
        attempted: delivery.attempted,
        sent: delivery.sent,
        failed: delivery.failed,
        errors: delivery.errors,
      },
    });
  });

  router.post('/announcements/:id/send-now', async (req, res) => {
    const db = store.read();
    const ann = db.announcements.find((a) => a.id === req.params.id);
    if (!ann) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const delivery = await dispatchAnnouncementToRecipients({ db, announcement: ann });
    const courseName = ann.courseId ? db.courses.find((c) => c.id === ann.courseId)?.name : undefined;
    const studentName = ann.targetStudentId ? db.students.find((s) => s.id === ann.targetStudentId)?.name : undefined;
    store.addAudit(
      actor(req),
      'Scheduled Announcement Sent Now',
      'announcement',
      ann.id,
      `${ann.title} → ${describeAnnouncementAudience({ recipientScope: ann.recipientScope, courseName, studentName })} (${delivery.sent}/${delivery.attempted} delivered)`,
    );
    await store.saveNow();
    broadcast('announcement:updated', ann);
    broadcast('notification:updated', { announcementId: ann.id });
    if (delivery.attempted === 0) {
      res.status(400).json({ error: ann.error || 'No matching active students found.', announcement: ann, delivery });
      return;
    }
    res.json({ ok: true, announcement: ann, delivery });
  });

  router.delete('/announcements/:id', async (req, res) => {
    const db = store.read();
    const idx = db.announcements.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const [removed] = db.announcements.splice(idx, 1);
    store.addAudit(actor(req), 'Announcement Deleted', 'announcement', removed.id, removed.title);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.announcements.splice(idx, 0, removed);
      res.status(500).json({ error: saved.error || 'Failed to delete announcement.' });
      return;
    }
    broadcast('announcement:updated', { deletedId: removed.id });
    res.json({ ok: true });
  });

  // ---- Help & Support ----
  router.get('/support', (_req, res) => {
    const db = store.read();
    const tickets = db.supportTickets.map((t) => ({
      ...t,
      studentName: db.students.find((s) => s.id === t.studentId)?.name || 'Student',
      studentTelegramId: db.students.find((s) => s.id === t.studentId)?.telegramId || '',
      courseName: t.relatedCourseId ? db.courses.find((c) => c.id === t.relatedCourseId)?.name : undefined,
    }));
    res.json({ tickets });
  });

  router.post('/support/:id/reply', async (req, res) => {
    const parsed = z.object({
      body: z.string().min(1).max(2000),
      status: z.enum(['open', 'in_progress', 'awaiting_student', 'resolved', 'closed']).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Reply text required.' });
      return;
    }
    const db = store.read();
    const ticket = db.supportTickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    ticket.messages.push({
      id: uid('msg'),
      senderType: 'admin',
      senderName: actor(req),
      body: parsed.data.body,
      createdAt: new Date().toISOString(),
    });
    ticket.status = parsed.data.status || 'awaiting_student';
    ticket.assignedAdmin = actor(req);
    ticket.updatedAt = new Date().toISOString();

    const student = db.students.find((s) => s.id === ticket.studentId);
    if (student) {
      await sendTelegramMessage(
        student.telegramId,
        `<b>Support Reply (${ticket.ticketNumber})</b>\n${parsed.data.body}`,
      );
      db.notifications.unshift({
        id: uid('ntf'),
        studentId: student.id,
        type: 'support_reply',
        title: `Reply on ${ticket.ticketNumber}`,
        body: parsed.data.body.slice(0, 120),
        channel: 'telegram_bot',
        status: 'sent',
        createdAt: new Date().toISOString(),
      });
    }
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to save support reply to Supabase.' });
      return;
    }
    broadcast('support:updated', { ticketId: ticket.id });
    res.json({ ticket });
  });

  // ---- Results & Analytics + Question Analytics ----
  router.get('/analytics/results', (_req, res) => {
    const db = store.read();
    const examResults = db.examinations.map((ex) => {
      const groupLeaderboard = buildGroupQuizLeaderboard(ex);
      const avgPct =
        groupLeaderboard.length > 0
          ? Math.round(groupLeaderboard.reduce((a, b) => a + b.percentage, 0) / groupLeaderboard.length)
          : 0;
      const highestScore =
        groupLeaderboard.length > 0 ? Math.max(...groupLeaderboard.map((s) => s.finalScore)) : 0;
      const qCount = ex.snapshotQuestions.length || ex.questionCount || 0;
      return {
        examId: ex.id,
        title: ex.title,
        courseName: db.courses.find((c) => c.id === ex.courseId)?.name || 'Course',
        status: ex.status,
        participants: groupLeaderboard.length,
        avgPercentage: avgPct,
        highestScore,
        maxMarks: groupLeaderboard[0]?.maxMarks ?? qCount * ex.marksPerCorrect,
        leaderboard: groupLeaderboard,
      };
    });
    res.json({ examResults });
  });

  router.get('/analytics/questions', (_req, res) => {
    const db = store.read();
    const stats = db.questions.map((q) => {
      const set = db.mcqSets.find((m) => m.id === q.mcqSetId);
      const chapter = db.chapters.find((ch) => ch.id === set?.chapterId);
      const subject = db.subjects.find((s) => s.id === chapter?.subjectId);
      const course = db.courses.find((c) => c.id === subject?.courseId);

      let correct = 0;
      let incorrect = 0;
      let unanswered = 0;

      for (const attempt of db.practiceAttempts) {
        const ans = attempt.answers[q.id];
        if (!ans) continue;
        if (ans.selectedIndex === null) unanswered += 1;
        else if (ans.selectedIndex === q.correctOptionIndex) correct += 1;
        else incorrect += 1;
      }

      for (const session of db.examSessions) {
        const exam = db.examinations.find((e) => e.id === session.examinationId);
        const snap = exam?.snapshotQuestions.find((sq) => sq.sourceQuestionId === q.id);
        if (!snap) continue;
        const ans = session.answers[snap.id];
        if (!ans || ans.selectedIndex === null) unanswered += 1;
        else if (ans.selectedIndex === snap.correctOptionIndex) correct += 1;
        else incorrect += 1;
      }

      const attempts = correct + incorrect;
      const correctPct = attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
      const incorrectPct = attempts > 0 ? Math.round((incorrect / attempts) * 100) : 0;

      return {
        questionId: q.id,
        questionText: q.questionText,
        topicTag: q.topicTag,
        difficulty: q.difficulty,
        courseName: course?.name || 'Course',
        subjectName: subject?.name || 'Subject',
        chapterName: chapter?.name || 'Chapter',
        mcqSetTitle: set?.title || 'Set',
        mcqSetId: q.mcqSetId,
        version: q.version,
        totalAttempts: attempts,
        correct,
        incorrect,
        unanswered,
        correctPct,
        incorrectPct,
        needsReview: attempts >= 2 && correctPct < 45,
      };
    });
    res.json({ questionAnalytics: stats });
  });

  // ---- Notifications, Settings, Audit Logs, Bot Status, Admin Profile ----
  router.get('/notifications', (_req, res) => {
    const db = store.read();
    res.json({ notifications: db.notifications });
  });

  // ---- Coupon Management (Admin CRUD) ----
  router.get('/coupons', (_req, res) => {
    const db = store.read();
    const coursesById = new Map(db.courses.map((c) => [c.id, c.name]));
    const coupons = [...(db.coupons || [])]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({
        ...c,
        effectiveUsedCount: countCouponUsage(c, db.payments),
        applicableCourseNames:
          c.scope === 'specific_courses'
            ? (c.applicableCourseIds || []).map((id) => coursesById.get(id) || 'Course')
            : ['All Courses'],
      }));
    res.json({
      coupons,
      courses: db.courses.map((c) => ({
        id: c.id,
        name: c.name,
        priceInr: c.priceInr,
        isFree: c.isFree,
        status: c.status,
      })),
    });
  });

  const couponPayloadSchema = z.object({
    code: z.string().trim().min(2, 'Coupon code must be at least 2 characters.').max(32),
    description: z.string().trim().max(240).optional().default(''),
    discountType: z.enum(['percentage', 'fixed']),
    discountValue: z.number().positive('Discount value must be greater than 0.').max(100000),
    maxDiscountInr: z.number().positive().max(100000).nullable().optional(),
    minOrderAmountInr: z.number().min(0).max(500000).optional().default(0),
    scope: z.enum(['all_courses', 'specific_courses']).default('all_courses'),
    applicableCourseIds: z.array(z.string()).optional().default([]),
    usageLimitTotal: z.number().int().min(0).max(1000000).optional().default(0),
    usageLimitPerStudent: z.number().int().min(0).max(1000).optional().default(0),
    startsAt: z.string().nullable().optional(),
    expiresAt: z.string().nullable().optional(),
    isActive: z.boolean().optional().default(true),
  });

  router.post('/coupons', async (req, res) => {
    const parsed = couponPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid coupon fields.' });
      return;
    }
    const db = store.read();
    const code = normalizeCouponCode(parsed.data.code);
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      res.status(400).json({ error: 'Coupon code may only contain letters, numbers, hyphens, and underscores.' });
      return;
    }
    if (parsed.data.discountType === 'percentage' && parsed.data.discountValue > 100) {
      res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
      return;
    }
    if (parsed.data.scope === 'specific_courses' && parsed.data.applicableCourseIds.length === 0) {
      res.status(400).json({ error: 'Select at least one course for a course-specific coupon.' });
      return;
    }
    if ((db.coupons || []).some((c) => normalizeCouponCode(c.code) === code)) {
      res.status(409).json({ error: `A coupon with code "${code}" already exists.` });
      return;
    }
    const nowIso = new Date().toISOString();
    const coupon: Coupon = {
      id: uid('cpn'),
      code,
      description: parsed.data.description,
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      maxDiscountInr:
        parsed.data.discountType === 'percentage' && parsed.data.maxDiscountInr
          ? parsed.data.maxDiscountInr
          : undefined,
      minOrderAmountInr: parsed.data.minOrderAmountInr || 0,
      scope: parsed.data.scope,
      applicableCourseIds:
        parsed.data.scope === 'specific_courses' ? parsed.data.applicableCourseIds : [],
      usageLimitTotal: parsed.data.usageLimitTotal || 0,
      usageLimitPerStudent: parsed.data.usageLimitPerStudent || 0,
      usedCount: 0,
      startsAt: parsed.data.startsAt || undefined,
      expiresAt: parsed.data.expiresAt || undefined,
      isActive: parsed.data.isActive,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.coupons = db.coupons || [];
    db.coupons.unshift(coupon);
    store.addAudit(actor(req), 'Coupon Created', 'coupon', coupon.id, `Created coupon ${coupon.code}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.coupons = db.coupons.filter((c) => c.id !== coupon.id);
      res.status(500).json({ error: saved.error || 'Failed to save coupon.' });
      return;
    }
    res.status(201).json({ coupon });
  });

  router.patch('/coupons/:id', async (req, res) => {
    const db = store.read();
    const coupon = (db.coupons || []).find((c) => c.id === req.params.id);
    if (!coupon) {
      res.status(404).json({ error: 'Coupon not found.' });
      return;
    }
    const parsed = couponPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid coupon update.' });
      return;
    }
    const d = parsed.data;
    if (d.code !== undefined) {
      const nextCode = normalizeCouponCode(d.code);
      if (!/^[A-Z0-9_-]{2,32}$/.test(nextCode)) {
        res.status(400).json({ error: 'Coupon code may only contain letters, numbers, hyphens, and underscores.' });
        return;
      }
      if (db.coupons.some((c) => c.id !== coupon.id && normalizeCouponCode(c.code) === nextCode)) {
        res.status(409).json({ error: `Another coupon already uses code "${nextCode}".` });
        return;
      }
      coupon.code = nextCode;
    }
    const nextType = d.discountType ?? coupon.discountType;
    const nextValue = d.discountValue ?? coupon.discountValue;
    if (nextType === 'percentage' && nextValue > 100) {
      res.status(400).json({ error: 'Percentage discount cannot exceed 100%.' });
      return;
    }
    const nextScope = d.scope ?? coupon.scope;
    const nextCourseIds = d.applicableCourseIds ?? coupon.applicableCourseIds;
    if (nextScope === 'specific_courses' && nextCourseIds.length === 0) {
      res.status(400).json({ error: 'Select at least one course for a course-specific coupon.' });
      return;
    }
    if (d.description !== undefined) coupon.description = d.description;
    coupon.discountType = nextType;
    coupon.discountValue = nextValue;
    if (d.maxDiscountInr !== undefined) {
      coupon.maxDiscountInr = nextType === 'percentage' && d.maxDiscountInr ? d.maxDiscountInr : undefined;
    } else if (nextType === 'fixed') {
      coupon.maxDiscountInr = undefined;
    }
    if (d.minOrderAmountInr !== undefined) coupon.minOrderAmountInr = d.minOrderAmountInr;
    coupon.scope = nextScope;
    coupon.applicableCourseIds = nextScope === 'specific_courses' ? nextCourseIds : [];
    if (d.usageLimitTotal !== undefined) coupon.usageLimitTotal = d.usageLimitTotal;
    if (d.usageLimitPerStudent !== undefined) coupon.usageLimitPerStudent = d.usageLimitPerStudent;
    if (d.startsAt !== undefined) coupon.startsAt = d.startsAt || undefined;
    if (d.expiresAt !== undefined) coupon.expiresAt = d.expiresAt || undefined;
    if (d.isActive !== undefined) coupon.isActive = d.isActive;
    coupon.updatedAt = new Date().toISOString();

    store.addAudit(actor(req), 'Coupon Updated', 'coupon', coupon.id, `Updated coupon ${coupon.code}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      res.status(500).json({ error: saved.error || 'Failed to update coupon.' });
      return;
    }
    res.json({ coupon });
  });

  router.delete('/coupons/:id', async (req, res) => {
    const db = store.read();
    const idx = (db.coupons || []).findIndex((c) => c.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Coupon not found.' });
      return;
    }
    const [removed] = db.coupons.splice(idx, 1);
    store.addAudit(actor(req), 'Coupon Deleted', 'coupon', removed.id, `Deleted coupon ${removed.code}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.coupons.splice(idx, 0, removed);
      res.status(500).json({ error: saved.error || 'Failed to delete coupon.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/settings', async (req, res) => {
    const db = store.read();
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || '';
    const origin = host ? `${proto}://${host}` : undefined;
    const bot = await getBotStatus(origin);
    const existingIdentity = db.settings.businessIdentity;
    const fallbackEmail =
      typeof db.settings.supportContact === 'string' && db.settings.supportContact.includes('@')
        ? db.settings.supportContact.trim()
        : '';
    const mergedIdentity = {
      ownerName: existingIdentity?.ownerName?.trim() || 'Arman Kumar Mohanty',
      supportEmail: existingIdentity?.supportEmail?.trim() || fallbackEmail || 'support@adyansh.academy',
      supportPhone: existingIdentity?.supportPhone?.trim() || '+91 98765 43210',
      businessAddress: existingIdentity?.businessAddress?.trim() || 'Bhubaneswar, Odisha, India — 751024',
      supportAvailability: existingIdentity?.supportAvailability?.trim() || 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
    };
    const settingsPayload = {
      ...db.settings,
      taxRatePercent: Number(db.settings.taxRatePercent ?? 0),
      supportContact: mergedIdentity.supportEmail,
      businessIdentity: mergedIdentity,
    };
    res.json({
      settings: settingsPayload,
      razorpayStatus: getRazorpayConfigStatus(),
      bot,
      database: store.getStorageStatus(),
      auditLogs: db.auditLogs.slice(0, 60),
      adminProfile: db.admin
        ? { id: db.admin.id, name: db.admin.name, email: db.admin.email, role: db.admin.role, avatarUrl: db.admin.avatarUrl, createdAt: db.admin.createdAt }
        : { id: 'env', name: 'Administrator', email: process.env.ADMIN_EMAIL || 'admin@examsphere.edu', role: 'Super Admin', avatarUrl: '/src/assets/images/admin_avatar_1797940113430.jpg', createdAt: new Date().toISOString() },
    });
  });

  router.get('/telegram/webhook-info', async (_req, res) => {
    const info = await fetchTelegramWebhookInfo();
    res.json(info);
  });

  router.post('/database/reconnect', async (_req, res) => {
    const database = await store.reconnectSupabase();
    res.json({ database });
  });

  router.post('/telegram/sync-updates', async (_req, res) => {
    const transport = await ensureTelegramUpdateTransport({
      onQuizAnswer: (evt) => broadcast('exam:session_update', evt),
      onMembershipUpdate: (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    });
    res.json({ ok: transport.mode !== 'idle' && transport.mode !== 'error', transport });
  });

  router.post('/telegram/register-webhook', async (req, res) => {
    const parsed = z.object({
      baseUrl: z.string().min(8).max(250),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid https:// base URL.' });
      return;
    }
    const normalized = normalizeBaseUrl(parsed.data.baseUrl);
    if (!normalized || !normalized.startsWith('https://')) {
      res.status(400).json({ error: 'Base URL must be a valid public https:// URL.' });
      return;
    }
    const db = store.read();
    db.settings.miniAppUrl = normalized;
    const result = await registerTelegramWebhook(normalized);
    if (result.ok) {
      store.addAudit(actor(req), 'Telegram Webhook Registered', 'bot', 'webhook', `Registered ${result.webhookUrl}`);
    }
    await store.saveNow();
    const transport = await ensureTelegramUpdateTransport({
      onQuizAnswer: (evt) => broadcast('exam:session_update', evt),
      onMembershipUpdate: (memEvt) => {
        broadcast('community:updated', memEvt);
        broadcast('course:updated', memEvt);
      },
    });
    res.status(result.ok ? 200 : 400).json({ ...result, transport });
  });

  router.patch('/settings', async (req, res) => {
    const db = store.read();
    const schema = z.object({
      platformName: z.string().min(2).max(80).optional(),
      logoUrl: z.string().max(450000).optional(),
      brandColor: z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a valid 6-digit hex color (e.g. #4338ca).').optional(),
      themeMode: z.enum(['system', 'light', 'dark']).optional(),
      brandTagline: z.string().max(120).optional(),
      supportContact: z.string().max(100).optional(),
      supportBotUrl: z.string().max(250).optional(),
      timezone: z.string().max(60).optional(),
      defaultLanguage: z.string().max(40).optional(),
      upiId: z.string().max(100).optional(),
      upiMerchantName: z.string().max(100).optional(),
      paymentInstructions: z.string().max(600).optional(),
      manualVerificationEnabled: z.boolean().optional(),
      upiReceiptRetentionDays: z.number().int().min(1).max(365).optional(),
      taxRatePercent: z.number().min(0).max(50).optional(),
      defaultMarksPerCorrect: z.number().min(0.25).max(20).optional(),
      defaultNegativeMarking: z.number().min(0).max(10).optional(),
      defaultResultPolicy: z.enum(['immediate', 'after_close', 'manual']).optional(),
      defaultLeaderboardEnabled: z.boolean().optional(),
      telegramBotUsername: z.string().max(80).optional(),
      miniAppUrl: z.string().max(250).optional(),
      notificationToggles: z.record(z.string(), z.boolean()).optional(),
      mcqPublishMessageTemplate: z.string().max(1500).optional(),
      businessIdentity: z
        .object({
          ownerName: z.string().trim().min(2, 'Legal owner full name is required.').max(120),
          supportEmail: z.string().trim().email('Enter a valid official support email address.').max(120),
          supportPhone: z.string().trim().min(6, 'Enter a valid customer support phone number.').max(40),
          businessAddress: z.string().trim().min(5, 'Business address is required.').max(300),
          supportAvailability: z.string().trim().min(3, 'Customer support availability is required.').max(160),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings update.' });
      return;
    }
    const patchData = { ...parsed.data };
    if (patchData.businessIdentity) {
      const cleanedIdentity = {
        ownerName: patchData.businessIdentity.ownerName.trim(),
        supportEmail: patchData.businessIdentity.supportEmail.trim(),
        supportPhone: patchData.businessIdentity.supportPhone.trim(),
        businessAddress: patchData.businessIdentity.businessAddress.trim(),
        supportAvailability: patchData.businessIdentity.supportAvailability.trim(),
      };
      patchData.businessIdentity = cleanedIdentity;
      // Keep legacy supportContact unified with the official support email
      patchData.supportContact = cleanedIdentity.supportEmail;
    }
    if (typeof patchData.logoUrl === 'string') {
      const cleanedLogo = patchData.logoUrl.trim();
      if (
        cleanedLogo &&
        !/^https:\/\//i.test(cleanedLogo) &&
        !/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(cleanedLogo)
      ) {
        res.status(400).json({ error: 'Logo must be a valid https:// image URL or uploaded PNG/JPG image.' });
        return;
      }
      patchData.logoUrl = cleanedLogo;
    }
    if (typeof patchData.miniAppUrl === 'string') {
      const cleaned = patchData.miniAppUrl.trim();
      patchData.miniAppUrl = cleaned ? normalizeBaseUrl(cleaned) : '';
      if (cleaned && !patchData.miniAppUrl) {
        res.status(400).json({ error: 'Mini App Base URL must be a valid http(s) URL.' });
        return;
      }
    }
    if (typeof patchData.supportBotUrl === 'string') {
      const cleanedSupport = patchData.supportBotUrl.trim();
      patchData.supportBotUrl = cleanedSupport ? normalizeTelegramSupportUrl(cleanedSupport) : '';
      if (cleanedSupport && !patchData.supportBotUrl) {
        res.status(400).json({ error: 'Support Bot link must be a @username or valid https://t.me/... URL.' });
        return;
      }
    }
    const prev = {
      ...db.settings,
      businessIdentity: db.settings.businessIdentity ? { ...db.settings.businessIdentity } : undefined,
    };
    Object.assign(db.settings, patchData);
    store.addAudit(actor(req), 'Settings Updated', 'settings', 'global', 'Platform branding, business identity & settings updated.');
    const saved = await store.saveNow();
    if (!saved.ok) {
      Object.assign(db.settings, prev);
      res.status(500).json({ error: saved.error || 'Failed to save settings to Supabase.' });
      return;
    }
    broadcast('settings:updated', {
      platformName: db.settings.platformName,
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      themeMode: db.settings.themeMode,
      brandTagline: db.settings.brandTagline,
      botUsername: db.settings.telegramBotUsername.replace(/^@/, ''),
      supportBotUrl: normalizeTelegramSupportUrl(db.settings.supportBotUrl),
      supportContact: db.settings.supportContact,
      businessIdentity: db.settings.businessIdentity,
    });
    res.json({ settings: db.settings });
  });

  // ---- Scheduled Telegram Group Messages (with optional image) ----
  router.get('/scheduled-posts', (_req, res) => {
    const db = store.read();
    const posts = [...(db.scheduledGroupMessages || [])].sort(
      (a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime(),
    );
    res.json({
      posts,
      communities: db.communities.map((c) => ({
        id: c.id,
        groupName: c.groupName,
        telegramGroupId: c.telegramGroupId,
        isEnabled: c.isEnabled,
      })),
    });
  });

  router.post('/scheduled-posts', async (req, res) => {
    const schema = z.object({
      communityId: z.string().optional(),
      chatId: z.string().min(1).max(100),
      chatTitle: z.string().max(160).optional(),
      messageText: z.string().max(3500).default(''),
      imageUrl: z.string().max(600_000).optional(),
      protectContent: z.boolean().optional(),
      pinMessage: z.boolean().optional(),
      scheduledAt: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid scheduled post.' });
      return;
    }
    const cleanText = parsed.data.messageText.trim();
    const cleanImage = (parsed.data.imageUrl || '').trim();
    if (!cleanText && !cleanImage) {
      res.status(400).json({ error: 'Please provide a message or attach an image.' });
      return;
    }
    if (cleanImage && !isSafeThumbnailUrl(cleanImage)) {
      res.status(400).json({ error: 'Image must be a valid https:// URL or PNG/JPEG/WebP upload.' });
      return;
    }
    const scheduledMs = new Date(parsed.data.scheduledAt).getTime();
    if (!Number.isFinite(scheduledMs)) {
      res.status(400).json({ error: 'Please choose a valid schedule date and time.' });
      return;
    }
    const db = store.read();
    db.scheduledGroupMessages = db.scheduledGroupMessages || [];
    const matchedComm = parsed.data.communityId
      ? db.communities.find((c) => c.id === parsed.data.communityId)
      : db.communities.find((c) => String(c.telegramGroupId) === parsed.data.chatId.trim());
    const post = {
      id: uid('sched'),
      communityId: matchedComm?.id,
      chatId: parsed.data.chatId.trim(),
      chatTitle: parsed.data.chatTitle?.trim() || matchedComm?.groupName || parsed.data.chatId.trim(),
      messageText: cleanText,
      imageUrl: cleanImage || undefined,
      protectContent: Boolean(parsed.data.protectContent ?? matchedComm?.protectContent),
      pinMessage: Boolean(parsed.data.pinMessage),
      scheduledAt: new Date(scheduledMs).toISOString(),
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    };
    db.scheduledGroupMessages.push(post);
    store.addAudit(actor(req), 'Group Post Scheduled', 'scheduled_post', post.id, `${post.chatTitle} @ ${post.scheduledAt}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.scheduledGroupMessages = db.scheduledGroupMessages.filter((p) => p.id !== post.id);
      res.status(500).json({ error: saved.error || 'Failed to save scheduled post.' });
      return;
    }
    broadcast('scheduled_posts:updated', { id: post.id });
    res.status(201).json({ post });
  });

  router.post('/scheduled-posts/:id/send-now', async (req, res) => {
    const db = store.read();
    const post = (db.scheduledGroupMessages || []).find((p) => p.id === req.params.id);
    if (!post) {
      res.status(404).json({ error: 'Scheduled post not found.' });
      return;
    }
    const result = post.imageUrl
      ? await sendTelegramPhoto(post.chatId, post.imageUrl, post.messageText || undefined, {
          protectContent: post.protectContent,
        })
      : await sendTelegramMessageWithId(post.chatId, post.messageText, undefined, {
          protectContent: post.protectContent,
        }).then((r) => ({ ok: r.sent, messageId: r.messageId, detail: r.detail }));
    if (result.ok) {
      if (post.pinMessage && result.messageId) {
        await pinTelegramChatMessage(post.chatId, result.messageId, true);
      }
      post.status = 'sent';
      post.sentAt = new Date().toISOString();
      post.error = undefined;
    } else {
      post.status = 'failed';
      post.error = result.detail || 'Telegram rejected the message.';
    }
    store.addAudit(actor(req), 'Group Post Sent Now', 'scheduled_post', post.id, `${post.chatTitle}: ${post.status}`);
    await store.saveNow();
    broadcast('scheduled_posts:updated', { id: post.id, status: post.status });
    if (!result.ok) {
      res.status(502).json({ error: result.detail || 'Failed to deliver message to Telegram group.', post });
      return;
    }
    res.json({ ok: true, post });
  });

  router.delete('/scheduled-posts/:id', async (req, res) => {
    const db = store.read();
    const list = db.scheduledGroupMessages || [];
    const idx = list.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Scheduled post not found.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    store.addAudit(actor(req), 'Scheduled Post Deleted', 'scheduled_post', removed.id, removed.chatTitle);
    const saved = await store.saveNow();
    if (!saved.ok) {
      list.splice(idx, 0, removed);
      res.status(500).json({ error: saved.error || 'Failed to delete scheduled post.' });
      return;
    }
    broadcast('scheduled_posts:updated', { deletedId: removed.id });
    res.json({ ok: true });
  });

  router.post('/profile/password', async (req, res) => {
    const parsed = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(8).max(128),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const db = store.read();
    if (!db.admin) {
      res.status(400).json({ error: 'Password is managed by environment ADMIN_PASSCODE.' });
      return;
    }
    if (!verifyPassword(parsed.data.currentPassword, db.admin.passwordHash)) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }
    const prevHash = db.admin.passwordHash;
    db.admin.passwordHash = hashPassword(parsed.data.newPassword);
    store.addAudit(actor(req), 'Password Changed', 'admin', db.admin.id, 'Admin password rotated.');
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.admin.passwordHash = prevHash;
      res.status(500).json({ error: saved.error || 'Failed to save password change to Supabase.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
