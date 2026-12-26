import { Router } from 'express';
import { z } from 'zod';
import { store, uid } from '../store.ts';
import {
  hashPassword,
  needsPasswordRehash,
  signToken,
  verifyPassword,
  verifyToken,
} from '../security.ts';
import {
  deletePrivateAttachment,
  getPrivateAttachment,
  persistDataUrlIfNeeded,
  saveImageToDatabase,
  savePrivateAttachment,
} from '../mediaStore.ts';
import {
  clearTeacherSessionCookie,
  extractTeacherTokenFromRequest,
  requireTeacherAuth,
  sanitizeTeacherPublic,
  setTeacherSessionCookie,
  verifyTeacherOwnsChapter,
  verifyTeacherOwnsCourse,
  verifyTeacherOwnsExam,
  verifyTeacherOwnsMcqSet,
  verifyTeacherOwnsQuestion,
  verifyTeacherOwnsSubject,
  type AuthedTeacherRequest,
} from '../teacherAuth.ts';
import { getGlobalLiveLock } from '../liveQuizLock.ts';
import {
  buildGroupQuizLeaderboard,
  buildStudentExamPdf,
  liveQuizRunner,
  postScheduledQuizAnnouncement,
  resolveExamPollsAndAnswers,
} from '../liveQuizRunner.ts';
import {
  ensureTelegramUpdateTransport,
  escapeTelegramHtml,
  getTelegramTransportStatus,
  sendTelegramMessage,
} from '../telegram.ts';
import { dispatchAnnouncementToRecipients } from '../announcementScheduler.ts';
import {
  describeAnnouncementAudience,
  isEnrollmentCurrentlyActive,
  resolveAnnouncementRecipients,
} from '../../src/utils/announcementTargeting.ts';
import { formatGroupLeaderboardHtml, parseCsvQuestions } from '../../src/utils/examEngine.ts';
import { verifyCookieMutationOrigin } from '../authCookies.ts';
import type {
  Announcement,
  AnnouncementRecipientScope,
  ExamSnapshotQuestion,
  LiveExamination,
  McqSet,
  Question,
  StudyMaterial,
} from '../../src/shared/types.ts';

function getAssignedCourseIds(teacherId: string): Set<string> {
  return new Set(
    store
      .read()
      .courses.filter((c) => c.assignedTeacherId === teacherId && c.status !== 'archived')
      .map((c) => c.id),
  );
}

function getCourseWithMeta(courseId: string) {
  const db = store.read();
  const c = db.courses.find((item) => item.id === courseId);
  if (!c) return null;
  const category = c.categoryId ? (db.categories || []).find((cat) => cat.id === c.categoryId) : undefined;
  const subcategory = c.subcategoryId ? (db.subcategories || []).find((sc) => sc.id === c.subcategoryId) : undefined;
  const subjectIds = new Set(db.subjects.filter((s) => s.courseId === c.id).map((s) => s.id));
  const chapterIds = new Set(db.chapters.filter((ch) => subjectIds.has(ch.subjectId)).map((ch) => ch.id));
  const mcqSetIds = new Set(db.mcqSets.filter((m) => chapterIds.has(m.chapterId)).map((m) => m.id));
  const studentCount = db.enrollments.filter((e) => e.courseId === c.id && e.status === 'active').length;
  const nextExam = db.examinations
    .filter((e) => e.courseId === c.id && ['live', 'waiting_room', 'scheduled', 'registration_open'].includes(e.status))
    .sort((a, b) => a.scheduledStartAt.localeCompare(b.scheduledStartAt))[0];
  const community = db.communities.find((cm) => cm.courseId === c.id && cm.isEnabled);

  return {
    ...c,
    categoryName: category?.name || undefined,
    categoryIconUrl: category?.iconUrl || undefined,
    categoryBgColor: category?.bgColor || undefined,
    categoryBgColorDark: category?.bgColorDark || undefined,
    subcategoryName: subcategory?.name || undefined,
    studentCount,
    subjectCount: subjectIds.size,
    chapterCount: chapterIds.size,
    mcqSetCount: mcqSetIds.size,
    upcomingExam: nextExam
      ? { id: nextExam.id, title: nextExam.title, scheduledStartAt: nextExam.scheduledStartAt, status: nextExam.status }
      : null,
    hasTelegramGroup: Boolean(community),
    telegramGroupName: community?.groupName || undefined,
  };
}

export function createTeacherAuthRouter() {
  const router = Router();

  const loginSchema = z.object({
    email: z.string().email('Enter a valid email address.'),
    password: z.string().min(1, 'Password is required.'),
  });

  // POST /api/auth/teacher/login
  router.post('/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials.' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const teacher = (store.read().teachers || []).find((t) => t.email.trim().toLowerCase() === email);
    if (!teacher || !verifyPassword(parsed.data.password, teacher.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!teacher.isActive) {
      res.status(403).json({ error: 'Your teacher account has been deactivated. Contact the Administrator.' });
      return;
    }

    if (needsPasswordRehash(teacher.passwordHash)) {
      teacher.passwordHash = hashPassword(parsed.data.password);
    }
    teacher.lastLoginAt = new Date().toISOString();
    teacher.updatedAt = teacher.lastLoginAt;
    await store.saveNow();

    const ttlMinutes = teacher.mustChangePassword ? 60 : Math.max(60, store.read().settings.sessionTimeoutMinutes || 480);
    const token = signToken(
      {
        sub: teacher.id,
        role: 'teacher',
        mustChangePassword: teacher.mustChangePassword,
        name: teacher.fullName,
        email: teacher.email,
      },
      ttlMinutes,
    );
    setTeacherSessionCookie(req, res, token, ttlMinutes);

    res.json({
      token,
      mustChangePassword: teacher.mustChangePassword,
      teacher: sanitizeTeacherPublic(teacher, true),
    });
  });

  // GET /api/auth/teacher/status
  router.get('/status', (req, res) => {
    const { token } = extractTeacherTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'teacher') {
      res.json({ authenticated: false, mustChangePassword: false, teacher: null });
      return;
    }
    const teacher = (store.read().teachers || []).find((t) => t.id === payload.sub);
    if (!teacher || !teacher.isActive) {
      res.json({ authenticated: false, mustChangePassword: false, teacher: null });
      return;
    }
    res.json({
      authenticated: true,
      mustChangePassword: teacher.mustChangePassword,
      teacher: sanitizeTeacherPublic(teacher, true),
    });
  });

  // POST /api/auth/teacher/logout
  router.post('/logout', (req, res) => {
    const { viaCookie } = extractTeacherTokenFromRequest(req);
    if (viaCookie && !verifyCookieMutationOrigin(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    clearTeacherSessionCookie(req, res);
    res.json({ ok: true });
  });

  // POST /api/auth/teacher/change-password (allowed during mandatory first-login reset)
  const changePwSchema = z.object({
    currentPassword: z.string().min(1, 'Current password is required.'),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters long.')
      .max(128)
      .refine((v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v), {
        message: 'New password must include uppercase, lowercase, and at least one number.',
      }),
  });

  router.post(
    '/change-password',
    requireTeacherAuth({ allowPasswordChangePending: true }),
    async (req: AuthedTeacherRequest, res) => {
      const parsed = changePwSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password.' });
        return;
      }
      const teacher = req.teacher!;
      if (!verifyPassword(parsed.data.currentPassword, teacher.passwordHash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      if (parsed.data.currentPassword === parsed.data.newPassword) {
        res.status(400).json({ error: 'New password must be different from your temporary/current password.' });
        return;
      }

      const wasFirstLogin = teacher.mustChangePassword;
      teacher.passwordHash = hashPassword(parsed.data.newPassword);
      teacher.mustChangePassword = false;
      teacher.updatedAt = new Date().toISOString();
      store.addAudit(
        teacher.fullName,
        wasFirstLogin ? 'Teacher First-Login Password Set' : 'Teacher Password Changed',
        'teacher',
        teacher.id,
        `Teacher ${teacher.email} updated account password.`,
      );
      await store.saveNow();

      const ttlMinutes = Math.max(60, store.read().settings.sessionTimeoutMinutes || 480);
      const token = signToken(
        {
          sub: teacher.id,
          role: 'teacher',
          mustChangePassword: false,
          name: teacher.fullName,
          email: teacher.email,
        },
        ttlMinutes,
      );
      setTeacherSessionCookie(req, res, token, ttlMinutes);

      res.json({
        ok: true,
        token,
        mustChangePassword: false,
        teacher: sanitizeTeacherPublic(teacher, true),
      });
    },
  );

  return router;
}

export function createTeacherRouter(broadcast: (event: string, payload: unknown) => void) {
  const router = Router();

  // Strictly block ALL /api/teacher/* endpoints while mustChangePassword is true
  router.use(requireTeacherAuth({ allowPasswordChangePending: false }));

  const teacherOf = (req: AuthedTeacherRequest) => req.teacher!;

  // ---- Dashboard Overview ----
  router.get('/dashboard', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const courseIds = getAssignedCourseIds(teacher.id);

    const assignedCourses = Array.from(courseIds)
      .map((id) => getCourseWithMeta(id))
      .filter(Boolean);

    const uniqueStudents = new Set(
      db.enrollments
        .filter((e) => courseIds.has(e.courseId) && e.status === 'active')
        .map((e) => e.studentId),
    );
    const subjectIds = new Set(db.subjects.filter((s) => courseIds.has(s.courseId)).map((s) => s.id));
    const chapterIds = new Set(db.chapters.filter((ch) => subjectIds.has(ch.subjectId)).map((ch) => ch.id));

    const upcomingExams = db.examinations
      .filter((e) => courseIds.has(e.courseId) && ['live', 'waiting_room', 'scheduled', 'registration_open'].includes(e.status))
      .sort((a, b) => a.scheduledStartAt.localeCompare(b.scheduledStartAt));

    const recentAnnouncements = db.announcements
      .filter((a) => (a.courseId && courseIds.has(a.courseId)) || a.createdById === teacher.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);

    const recentActivities = db.auditLogs
      .filter((l) => l.adminName === teacher.fullName || courseIds.has(l.entityId))
      .slice(0, 8);

    const globalLock = await getGlobalLiveLock();

    res.json({
      stats: {
        totalAssignedCourses: assignedCourses.length,
        totalEnrolledStudents: uniqueStudents.size,
        upcomingExaminations: upcomingExams.length,
        totalSubjects: subjectIds.size,
        totalChapters: chapterIds.size,
        upcomingLiveSessions: upcomingExams.filter((e) => e.status === 'live' || e.status === 'scheduled').length,
      },
      courses: assignedCourses,
      upcomingExams: upcomingExams.slice(0, 6).map((e) => ({
        ...e,
        courseName: db.courses.find((c) => c.id === e.courseId)?.name || 'Course',
      })),
      recentAnnouncements,
      recentActivities,
      globalLock,
    });
  });

  // ---- Assigned Courses (READ-ONLY — teachers can NEVER create, edit, or delete courses) ----
  router.get('/courses', (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const courseIds = getAssignedCourseIds(teacher.id);
    const courses = Array.from(courseIds)
      .map((id) => getCourseWithMeta(id))
      .filter(Boolean);
    res.json({ courses });
  });

  router.get('/courses/:courseId', (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const { courseId } = req.params;
    if (!verifyTeacherOwnsCourse(teacher.id, courseId)) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    const db = store.read();
    const course = getCourseWithMeta(courseId);
    if (!course) {
      res.status(404).json({ error: 'Course not found.' });
      return;
    }
    const subjects = db.subjects
      .filter((s) => s.courseId === courseId)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const subjectIds = new Set(subjects.map((s) => s.id));
    const chapters = db.chapters
      .filter((c) => subjectIds.has(c.subjectId))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const chapterIds = new Set(chapters.map((c) => c.id));
    const mcqSets = db.mcqSets
      .filter((m) => chapterIds.has(m.chapterId))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const setIds = new Set(mcqSets.map((m) => m.id));
    const questions = db.questions.filter((q) => setIds.has(q.mcqSetId));
    const studyMaterials = (db.studyMaterials || [])
      .filter((m) => m.courseId === courseId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const exams = db.examinations
      .filter((e) => e.courseId === courseId)
      .sort((a, b) => b.scheduledStartAt.localeCompare(a.scheduledStartAt));
    const announcements = db.announcements
      .filter((a) => a.courseId === courseId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const community = db.communities.find((c) => c.courseId === courseId && c.isEnabled) || null;

    res.json({
      course,
      subjects,
      chapters,
      mcqSets,
      questions,
      studyMaterials,
      exams,
      announcements,
      community,
    });
  });

  // ---- Enrolled Students (scoped strictly to assigned course) ----
  router.get('/courses/:courseId/students', (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const { courseId } = req.params;
    if (!verifyTeacherOwnsCourse(teacher.id, courseId)) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all');
    const db = store.read();

    const rows = db.enrollments
      .filter((e) => e.courseId === courseId)
      .filter((e) => statusFilter === 'all' || e.status === statusFilter)
      .map((e) => {
        const student = db.students.find((s) => s.id === e.studentId);
        if (!student) return null;
        return {
          enrollmentId: e.id,
          studentId: student.id,
          name: student.name,
          email: student.email || '',
          mobile: student.mobile || '',
          avatarUrl: student.avatarUrl || '',
          telegramUsername: student.telegramUsername || '',
          grantedAt: e.grantedAt,
          expiresAt: e.expiresAt,
          accessStatus: e.status,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .filter((item) => {
        if (!search) return true;
        return (
          item.name.toLowerCase().includes(search) ||
          item.email.toLowerCase().includes(search) ||
          item.mobile.toLowerCase().includes(search)
        );
      })
      .sort((a, b) => b.grantedAt.localeCompare(a.grantedAt));

    res.json({ students: rows });
  });

  // ---- Subjects CRUD (scoped to assigned course) ----
  router.post('/subjects', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      courseId: z.string().min(1),
      name: z.string().min(2).max(120),
      icon: z.string().max(260).optional(),
      iconBgColor: z.string().max(40).optional(),
      sortOrder: z.number().int().min(0).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subject.' });
      return;
    }
    if (!verifyTeacherOwnsCourse(teacher.id, parsed.data.courseId)) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    const db = store.read();
    const subject = {
      id: uid('sub'),
      courseId: parsed.data.courseId,
      name: parsed.data.name.trim(),
      icon: parsed.data.icon || undefined,
      iconBgColor: parsed.data.iconBgColor || undefined,
      sortOrder: parsed.data.sortOrder ?? db.subjects.filter((s) => s.courseId === parsed.data.courseId).length,
      createdAt: new Date().toISOString(),
    };
    db.subjects.push(subject);
    store.addAudit(teacher.fullName, 'Subject Created', 'subject', subject.id, `Added subject "${subject.name}"`);
    await store.saveNow();
    broadcast('course:updated', { courseId: subject.courseId });
    res.status(201).json({ subject });
  });

  router.patch('/subjects/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsSubject(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this subject.' });
      return;
    }
    const subject = store.read().subjects.find((s) => s.id === req.params.id);
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const schema = z.object({
      name: z.string().min(2).max(120).optional(),
      icon: z.string().max(260).optional(),
      iconBgColor: z.string().max(40).optional(),
      sortOrder: z.number().int().min(0).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subject update.' });
      return;
    }
    if (parsed.data.name !== undefined) subject.name = parsed.data.name.trim();
    if (parsed.data.icon !== undefined) subject.icon = parsed.data.icon;
    if (parsed.data.iconBgColor !== undefined) subject.iconBgColor = parsed.data.iconBgColor;
    if (parsed.data.sortOrder !== undefined) subject.sortOrder = parsed.data.sortOrder;
    await store.saveNow();
    broadcast('course:updated', { courseId: subject.courseId });
    res.json({ subject });
  });

  router.delete('/subjects/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsSubject(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this subject.' });
      return;
    }
    const db = store.read();
    const subject = db.subjects.find((s) => s.id === req.params.id);
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    const chapterIds = new Set(db.chapters.filter((c) => c.subjectId === subject.id).map((c) => c.id));
    const setIds = new Set(db.mcqSets.filter((m) => chapterIds.has(m.chapterId)).map((m) => m.id));
    db.questions = db.questions.filter((q) => !setIds.has(q.mcqSetId));
    db.mcqSets = db.mcqSets.filter((m) => !chapterIds.has(m.chapterId));
    db.studyMaterials = (db.studyMaterials || []).filter((m) => !chapterIds.has(m.chapterId));
    db.chapters = db.chapters.filter((c) => c.subjectId !== subject.id);
    db.subjects = db.subjects.filter((s) => s.id !== subject.id);
    store.addAudit(teacher.fullName, 'Subject Deleted', 'subject', subject.id, `Deleted subject "${subject.name}"`);
    await store.saveNow();
    broadcast('course:updated', { courseId: subject.courseId });
    res.json({ ok: true });
  });

  // ---- Chapters CRUD (including chapter content) ----
  router.post('/chapters', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      subjectId: z.string().min(1),
      name: z.string().min(2).max(160),
      content: z.string().max(50_000).optional().default(''),
      isPublished: z.boolean().optional().default(true),
      sortOrder: z.number().int().min(0).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chapter.' });
      return;
    }
    const auth = verifyTeacherOwnsSubject(teacher.id, parsed.data.subjectId);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this subject.' });
      return;
    }
    const db = store.read();
    const chapter = {
      id: uid('ch'),
      subjectId: parsed.data.subjectId,
      name: parsed.data.name.trim(),
      content: parsed.data.content,
      isPublished: parsed.data.isPublished,
      sortOrder: parsed.data.sortOrder ?? db.chapters.filter((c) => c.subjectId === parsed.data.subjectId).length,
      createdAt: new Date().toISOString(),
    };
    db.chapters.push(chapter);
    store.addAudit(teacher.fullName, 'Chapter Created', 'chapter', chapter.id, `Added chapter "${chapter.name}"`);
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.status(201).json({ chapter });
  });

  router.patch('/chapters/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsChapter(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this chapter.' });
      return;
    }
    const chapter = store.read().chapters.find((c) => c.id === req.params.id);
    if (!chapter) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    const schema = z.object({
      name: z.string().min(2).max(160).optional(),
      content: z.string().max(50_000).optional(),
      isPublished: z.boolean().optional(),
      sortOrder: z.number().int().min(0).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chapter update.' });
      return;
    }
    if (parsed.data.name !== undefined) chapter.name = parsed.data.name.trim();
    if (parsed.data.content !== undefined) chapter.content = parsed.data.content;
    if (parsed.data.isPublished !== undefined) chapter.isPublished = parsed.data.isPublished;
    if (parsed.data.sortOrder !== undefined) chapter.sortOrder = parsed.data.sortOrder;
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.json({ chapter });
  });

  router.delete('/chapters/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsChapter(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this chapter.' });
      return;
    }
    const db = store.read();
    const setIds = new Set(db.mcqSets.filter((m) => m.chapterId === req.params.id).map((m) => m.id));
    db.questions = db.questions.filter((q) => !setIds.has(q.mcqSetId));
    db.mcqSets = db.mcqSets.filter((m) => m.chapterId !== req.params.id);
    db.studyMaterials = (db.studyMaterials || []).filter((m) => m.chapterId !== req.params.id);
    db.chapters = db.chapters.filter((c) => c.id !== req.params.id);
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.json({ ok: true });
  });

  // ---- Study Materials (PDFs / Images / Notes / Links) ----
  router.post('/materials', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().min(2).max(160),
      description: z.string().max(1000).optional().default(''),
      materialType: z.enum(['pdf', 'note', 'link', 'image']),
      externalUrl: z.string().url().optional().or(z.literal('')),
      file: z
        .object({
          dataUrl: z.string().min(10),
          originalFilename: z.string().max(160).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid study material.' });
      return;
    }
    const auth = verifyTeacherOwnsChapter(teacher.id, parsed.data.chapterId);
    if (!auth.ok || !auth.courseId || !auth.subjectId) {
      res.status(403).json({ error: 'Access denied to this chapter.' });
      return;
    }

    let attachmentMeta:
      | { id: string; originalFilename: string; mimeType: string; sizeBytes: number }
      | undefined;

    if (parsed.data.file) {
      const saved = await savePrivateAttachment({
        dataUrl: parsed.data.file.dataUrl,
        scope: 'study_material',
        ownerKey: `teacher:${teacher.id}`,
        courseId: auth.courseId,
        originalFilename: parsed.data.file.originalFilename,
      });
      if (!saved.ok) {
        res.status(saved.status).json({ error: saved.error });
        return;
      }
      attachmentMeta = {
        id: saved.attachment.id,
        originalFilename: saved.attachment.originalFilename,
        mimeType: saved.attachment.mimeType,
        sizeBytes: saved.attachment.sizeBytes,
      };
    }

    const material: StudyMaterial = {
      id: uid('mat'),
      courseId: auth.courseId,
      subjectId: auth.subjectId,
      chapterId: parsed.data.chapterId,
      title: parsed.data.title.trim(),
      description: parsed.data.description,
      materialType: parsed.data.materialType,
      attachmentId: attachmentMeta?.id,
      externalUrl: parsed.data.externalUrl || undefined,
      originalFilename: attachmentMeta?.originalFilename,
      mimeType: attachmentMeta?.mimeType,
      sizeBytes: attachmentMeta?.sizeBytes,
      uploadedByRole: 'teacher',
      uploadedById: teacher.id,
      uploadedByName: teacher.fullName,
      createdAt: new Date().toISOString(),
    };
    const db = store.read();
    db.studyMaterials = db.studyMaterials || [];
    db.studyMaterials.unshift(material);
    store.addAudit(teacher.fullName, 'Study Material Added', 'study_material', material.id, `Added "${material.title}"`);
    await store.saveNow();
    res.status(201).json({ material });
  });

  router.get('/materials/:id/download', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const mat = (store.read().studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat || !verifyTeacherOwnsCourse(teacher.id, mat.courseId)) {
      res.status(403).json({ error: 'Access denied to this material.' });
      return;
    }
    if (!mat.attachmentId) {
      res.status(404).json({ error: 'No downloadable file attached.' });
      return;
    }
    const rec = await getPrivateAttachment(mat.attachmentId);
    if (!rec) {
      res.status(404).json({ error: 'Attachment file not found.' });
      return;
    }
    const safeName = rec.originalFilename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', rec.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(rec.buffer);
  });

  router.delete('/materials/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const mat = (db.studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat || !verifyTeacherOwnsCourse(teacher.id, mat.courseId)) {
      res.status(403).json({ error: 'Access denied to this material.' });
      return;
    }
    if (mat.attachmentId) await deletePrivateAttachment(mat.attachmentId);
    db.studyMaterials = (db.studyMaterials || []).filter((m) => m.id !== mat.id);
    await store.saveNow();
    res.json({ ok: true });
  });

  // ---- MCQ Sets CRUD ----
  router.post('/mcq-sets', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().min(2).max(160),
      description: z.string().max(1000).optional().default(''),
      marksPerCorrect: z.number().min(0.25).max(20).optional().default(2),
      negativeMarking: z.number().min(0).max(10).optional().default(0.66),
      durationMinutes: z.number().int().min(1).max(300).optional().default(30),
      practiceAttemptLimit: z.number().int().min(0).max(50).optional().default(0),
      status: z.enum(['draft', 'published', 'archived']).optional().default('published'),
      showExplanations: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid MCQ set.' });
      return;
    }
    const auth = verifyTeacherOwnsChapter(teacher.id, parsed.data.chapterId);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this chapter.' });
      return;
    }
    const db = store.read();
    const set: McqSet = {
      id: uid('set'),
      chapterId: parsed.data.chapterId,
      title: parsed.data.title.trim(),
      description: parsed.data.description,
      marksPerCorrect: parsed.data.marksPerCorrect,
      negativeMarking: parsed.data.negativeMarking,
      durationMinutes: parsed.data.durationMinutes,
      practiceAttemptLimit: parsed.data.practiceAttemptLimit,
      status: parsed.data.status,
      showExplanations: parsed.data.showExplanations,
      sortOrder: db.mcqSets.filter((m) => m.chapterId === parsed.data.chapterId).length,
      createdAt: new Date().toISOString(),
    };
    db.mcqSets.push(set);
    store.addAudit(teacher.fullName, 'MCQ Set Created', 'mcq_set', set.id, `Created "${set.title}"`);
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.status(201).json({ mcqSet: set });
  });

  router.patch('/mcq-sets/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsMcqSet(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this MCQ set.' });
      return;
    }
    const set = store.read().mcqSets.find((m) => m.id === req.params.id);
    if (!set) {
      res.status(404).json({ error: 'MCQ set not found.' });
      return;
    }
    const schema = z.object({
      title: z.string().min(2).max(160).optional(),
      description: z.string().max(1000).optional(),
      marksPerCorrect: z.number().min(0.25).max(20).optional(),
      negativeMarking: z.number().min(0).max(10).optional(),
      durationMinutes: z.number().int().min(1).max(300).optional(),
      practiceAttemptLimit: z.number().int().min(0).max(50).optional(),
      status: z.enum(['draft', 'published', 'archived']).optional(),
      showExplanations: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid MCQ set update.' });
      return;
    }
    Object.assign(set, parsed.data);
    if (parsed.data.title) set.title = parsed.data.title.trim();
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.json({ mcqSet: set });
  });

  router.delete('/mcq-sets/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsMcqSet(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this MCQ set.' });
      return;
    }
    const db = store.read();
    db.questions = db.questions.filter((q) => q.mcqSetId !== req.params.id);
    db.mcqSets = db.mcqSets.filter((m) => m.id !== req.params.id);
    await store.saveNow();
    broadcast('course:updated', { courseId: auth.courseId });
    res.json({ ok: true });
  });

  // ---- Questions CRUD & CSV Bulk Import ----
  router.post('/questions', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      mcqSetId: z.string().min(1),
      questionText: z.string().min(3).max(2000),
      options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]),
      correctOptionIndex: z.number().int().min(0).max(3),
      explanation: z.string().max(2000).optional().default(''),
      difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
      topicTag: z.string().max(80).optional().default('General'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid question.' });
      return;
    }
    const auth = verifyTeacherOwnsMcqSet(teacher.id, parsed.data.mcqSetId);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this MCQ set.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const question: Question = {
      id: uid('q'),
      mcqSetId: parsed.data.mcqSetId,
      questionText: parsed.data.questionText.trim(),
      options: parsed.data.options,
      correctOptionIndex: parsed.data.correctOptionIndex,
      explanation: parsed.data.explanation,
      difficulty: parsed.data.difficulty,
      topicTag: parsed.data.topicTag,
      version: 1,
      versions: [
        {
          version: 1,
          questionText: parsed.data.questionText.trim(),
          options: parsed.data.options,
          correctOptionIndex: parsed.data.correctOptionIndex,
          explanation: parsed.data.explanation,
          editedBy: teacher.fullName,
          editedAt: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.read().questions.push(question);
    await store.saveNow();
    res.status(201).json({ question });
  });

  router.patch('/questions/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsQuestion(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this question.' });
      return;
    }
    const question = store.read().questions.find((q) => q.id === req.params.id);
    if (!question) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    const schema = z.object({
      questionText: z.string().min(3).max(2000).optional(),
      options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]).optional(),
      correctOptionIndex: z.number().int().min(0).max(3).optional(),
      explanation: z.string().max(2000).optional(),
      difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
      topicTag: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid question update.' });
      return;
    }
    Object.assign(question, parsed.data);
    question.version = (question.version || 1) + 1;
    question.updatedAt = new Date().toISOString();
    question.versions.push({
      version: question.version,
      questionText: question.questionText,
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      explanation: question.explanation,
      editedBy: teacher.fullName,
      editedAt: question.updatedAt,
    });
    await store.saveNow();
    res.json({ question });
  });

  router.delete('/questions/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsQuestion(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this question.' });
      return;
    }
    const db = store.read();
    db.questions = db.questions.filter((q) => q.id !== req.params.id);
    await store.saveNow();
    res.json({ ok: true });
  });

  router.post('/questions/bulk-import', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      mcqSetId: z.string().min(1),
      csvText: z.string().min(10).max(500_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bulk import payload.' });
      return;
    }
    const auth = verifyTeacherOwnsMcqSet(teacher.id, parsed.data.mcqSetId);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this MCQ set.' });
      return;
    }
    const db = store.read();
    const existingTexts = db.questions
      .filter((q) => q.mcqSetId === parsed.data.mcqSetId)
      .map((q) => q.questionText);
    const result = parseCsvQuestions(parsed.data.csvText, existingTexts);
    const nowIso = new Date().toISOString();
    const added: Question[] = [];
    const rowErrors: Array<{ rowNumber: number; errors: string[] }> = [];
    for (const row of result.rows) {
      if (row.errors.length > 0) {
        rowErrors.push({ rowNumber: row.rowNumber, errors: row.errors });
        continue;
      }
      const q: Question = {
        id: uid('q'),
        mcqSetId: parsed.data.mcqSetId,
        questionText: row.questionText,
        options: row.options,
        correctOptionIndex: row.correctOptionIndex,
        explanation: row.explanation || '',
        difficulty: row.difficulty || 'medium',
        topicTag: row.topicTag || 'General',
        version: 1,
        versions: [
          {
            version: 1,
            questionText: row.questionText,
            options: row.options,
            correctOptionIndex: row.correctOptionIndex,
            explanation: row.explanation || '',
            editedBy: teacher.fullName,
            editedAt: nowIso,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.questions.push(q);
      added.push(q);
    }
    await store.saveNow();
    res.json({ importedCount: added.length, errors: rowErrors, questions: added });
  });

  // ---- Global Live Lock Status ----
  router.get('/live-quiz/lock', async (_req, res) => {
    const lock = await getGlobalLiveLock();
    res.json({ lock });
  });

  // ---- Live Examinations (Full Studio parity + strict course/exam ownership + global atomic lock!) ----
  router.get('/exams', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const courseIds = getAssignedCourseIds(teacher.id);
    const courseFilter = typeof req.query.courseId === 'string' && req.query.courseId.trim() ? req.query.courseId.trim() : '';
    const db = store.read();
    const examinations = db.examinations
      .filter((e) => courseIds.has(e.courseId) && (!courseFilter || e.courseId === courseFilter))
      .sort((a, b) => b.scheduledStartAt.localeCompare(a.scheduledStartAt))
      .map((e) => {
        const comm = db.communities.find((c) => c.courseId === e.courseId && c.isEnabled);
        const scoped = resolveExamPollsAndAnswers(e.id);
        const leaderboard = buildGroupQuizLeaderboard(e, scoped.effectiveSessionId);
        const verifiedGroupMembers = comm
          ? db.memberships.filter((m) => m.communityId === comm.id && m.status === 'active').length
          : 0;
        const enrolledCount = db.enrollments.filter(
          (enr) => enr.courseId === e.courseId && store.hasActiveEnrollment(enr.studentId, e.courseId),
        ).length;
        const avgPercentage =
          leaderboard.length > 0
            ? Math.round(leaderboard.reduce((sum, r) => sum + (r.percentage || 0), 0) / leaderboard.length)
            : 0;
        const highestScore =
          leaderboard.length > 0 ? Math.max(...leaderboard.map((r) => r.finalScore || 0)) : 0;
        const latestSession = scoped.sessions.length > 0 ? scoped.sessions[scoped.sessions.length - 1] : null;
        return {
          ...e,
          courseName: db.courses.find((c) => c.id === e.courseId)?.name || 'Course',
          groupName: comm?.groupName || '',
          community: comm
            ? {
                id: comm.id,
                groupName: comm.groupName,
                telegramGroupId: comm.telegramGroupId,
                inviteUrl: comm.inviteUrl,
              }
            : null,
          runner: liveQuizRunner.getState(e.id),
          sessionsCount: scoped.sessions.length,
          latestSession,
          avgPercentage,
          highestScore,
          counts: {
            eligible: Math.max(verifiedGroupMembers, enrolledCount),
            groupMembers: verifiedGroupMembers,
            enrolledCount,
            waiting: 0,
            active: latestSession?.status === 'live' ? 1 : 0,
            submitted: leaderboard.length,
            expired: 0,
            sentPolls: scoped.polls.length,
            totalPolls: e.snapshotQuestions.length || e.questionCount || 0,
            totalAnswers: scoped.answers.length,
          },
        };
      });
    const globalLock = await getGlobalLiveLock();
    res.json({ exams: examinations, examinations, globalLock });
  });

  router.post('/exams', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      courseId: z.string().min(1),
      title: z.string().min(3).max(160),
      description: z.string().max(1000).optional().default(''),
      instructions: z.string().max(1500).optional(),
      scheduledStartAt: z.string().min(10),
      timePerQuestionSeconds: z.number().int().min(5).max(600).optional().default(30),
      marksPerCorrect: z.number().min(0.25).max(20).optional().default(2),
      negativeMarking: z.number().min(0).max(10).optional().default(0.66),
      selectedSetIds: z.array(z.string()).optional().default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid exam payload.' });
      return;
    }
    if (!verifyTeacherOwnsCourse(teacher.id, parsed.data.courseId)) {
      res.status(403).json({ error: 'You are not assigned to this course.' });
      return;
    }
    const db = store.read();
    const snapshotQuestions: ExamSnapshotQuestion[] = [];
    for (const setId of parsed.data.selectedSetIds) {
      const setAuth = verifyTeacherOwnsMcqSet(teacher.id, setId);
      if (!setAuth.ok || setAuth.courseId !== parsed.data.courseId) {
        res.status(403).json({ error: 'Selected MCQ set does not belong to this course.' });
        return;
      }
      const setQs = db.questions.filter((q) => q.mcqSetId === setId);
      for (const q of setQs) {
        snapshotQuestions.push({
          id: uid('sq'),
          sourceQuestionId: q.id,
          order: snapshotQuestions.length + 1,
          questionText: q.questionText,
          options: q.options,
          correctOptionIndex: q.correctOptionIndex,
          explanation: q.explanation,
          topicTag: q.topicTag,
          difficulty: q.difficulty,
        });
      }
    }

    const startMs = new Date(parsed.data.scheduledStartAt).getTime();
    const durationMinutes = Math.max(5, Math.ceil((snapshotQuestions.length * parsed.data.timePerQuestionSeconds) / 60) || 15);
    const exam: LiveExamination = {
      id: uid('ex'),
      title: parsed.data.title.trim(),
      description: parsed.data.description,
      instructions: parsed.data.instructions || 'Answer each question directly in the Telegram group poll before the timer expires.',
      courseId: parsed.data.courseId,
      selectedSetIds: parsed.data.selectedSetIds,
      selectedQuestionIds: snapshotQuestions.map((s) => s.sourceQuestionId),
      randomCount: 0,
      durationMinutes,
      timePerQuestionSeconds: parsed.data.timePerQuestionSeconds,
      questionCount: snapshotQuestions.length,
      marksPerCorrect: parsed.data.marksPerCorrect,
      negativeMarking: parsed.data.negativeMarking,
      scheduledStartAt: new Date(Number.isNaN(startMs) ? Date.now() : startMs).toISOString(),
      scheduledEndAt: new Date((Number.isNaN(startMs) ? Date.now() : startMs) + durationMinutes * 60_000).toISOString(),
      maxAttempts: 1,
      eligibilityType: 'enrolled_only',
      status: 'scheduled',
      leaderboardEnabled: true,
      provisionalLeaderboard: true,
      hideStudentNames: false,
      resultReleasePolicy: 'immediate',
      tieBreaker: 'time_taken',
      reminderMinutes: [60, 15, 0],
      snapshotLocked: false,
      snapshotQuestions,
      createdAt: new Date().toISOString(),
    };
    db.examinations.unshift(exam);
    store.addAudit(teacher.fullName, 'Live Exam Scheduled', 'examination', exam.id, `Scheduled "${exam.title}"`);
    await store.saveNow();

    let scheduleNotified = false;
    let scheduleNoticeDetail = '';
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (comm) {
      const courseName = db.courses.find((c) => c.id === exam.courseId)?.name || 'Course';
      const sent = await postScheduledQuizAnnouncement(exam, comm, courseName).catch((err) => ({
        sent: false,
        detail: err instanceof Error ? err.message : 'Unable to send notice.',
      }));
      scheduleNotified = Boolean(sent.sent);
      scheduleNoticeDetail = sent.detail || '';
    }

    broadcast('exam:state', { examId: exam.id, status: exam.status });
    res.status(201).json({ exam, examination: exam, scheduleNotified, scheduleNoticeDetail });
  });

  // ---- Direct Live Exam Question Upload (Single, Bulk CSV, Delete) ----
  router.post('/exams/:id/questions', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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
    store.addAudit(teacher.fullName, 'Live Quiz Question Added', 'examination', exam.id, `Added Q${snap.order} to ${exam.title}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      exam.snapshotQuestions = exam.snapshotQuestions.filter((q) => q.id !== snap.id);
      exam.questionCount = exam.snapshotQuestions.length;
      res.status(500).json({ error: saved.error || 'Failed to save question.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.status(201).json({ question: snap, questions: exam.snapshotQuestions });
  });

  router.post('/exams/:id/questions/bulk', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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
    store.addAudit(teacher.fullName, 'Live Quiz Bulk Upload', 'examination', exam.id, `Uploaded ${added.length} questions to ${exam.title}`);
    const saved = await store.saveNow();
    if (!saved.ok) {
      const addedIds = new Set(added.map((q) => q.id));
      exam.snapshotQuestions = exam.snapshotQuestions.filter((q) => !addedIds.has(q.id));
      exam.questionCount = exam.snapshotQuestions.length;
      res.status(500).json({ error: saved.error || 'Failed to upload questions.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.json({ importedCount: added.length, skippedCount: result.errorCount, questions: exam.snapshotQuestions });
  });

  router.delete('/exams/:id/questions/:questionId', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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
      res.status(500).json({ error: saved.error || 'Failed to delete question.' });
      return;
    }
    broadcast('exam:session_update', { examId: exam.id });
    res.json({ ok: true, questions: exam.snapshotQuestions });
  });

  router.post('/exams/:id/announce-schedule', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Quiz not found.' });
      return;
    }
    const comm = db.communities.find((c) => c.courseId === exam.courseId && c.isEnabled);
    if (!comm) {
      res.status(400).json({ error: 'No Telegram group linked to this course yet.' });
      return;
    }
    const courseName = db.courses.find((c) => c.id === exam.courseId)?.name || 'Course';
    const sent = await postScheduledQuizAnnouncement(exam, comm, courseName);
    if (!sent.sent) {
      res.status(502).json({ error: sent.detail || 'Could not post scheduled notice to Telegram group.' });
      return;
    }
    store.addAudit(teacher.fullName, 'Schedule Notice Sent', 'examination', exam.id, `Announced schedule in ${comm.groupName}`);
    await store.saveNow();
    res.json({ ok: true });
  });

  router.post('/exams/:id/lock-chat', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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

  router.post('/exams/:id/publish-group-leaderboard', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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
    store.addAudit(teacher.fullName, 'Live Leaderboard Shared', 'examination', exam.id, `Shared interim standings in ${comm.groupName}`);
    await store.saveNow();
    res.json({ ok: true, leaderboard: board });
  });

  router.post('/exams/:id/announce', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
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
    if (!comm?.telegramGroupId) {
      res.status(400).json({ error: 'No linked Telegram group found for this course.' });
      return;
    }
    const sent = await sendTelegramMessage(
      comm.telegramGroupId,
      `📢 <b>${escapeTelegramHtml(exam.title)}</b>\n\n${escapeTelegramHtml(parsed.data.message.trim())}`,
    );
    if (!sent.sent) {
      res.status(502).json({ error: sent.detail || 'Failed sending announcement to group.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/exams/:id/students/:studentId/pdf', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const exam = store.read().examinations.find((e) => e.id === req.params.id);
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

  router.post('/exams/:id/start-live', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const result = await liveQuizRunner.startLive({
      examId: req.params.id,
      openPeriodSeconds: Number(req.body?.openPeriodSeconds) || undefined,
      autoAdvance: Boolean(req.body?.autoAdvance),
      startNewSession: Boolean(req.body?.startNewSession),
      actorName: teacher.fullName,
      actorRole: 'teacher',
      actorId: teacher.id,
      broadcast,
    });
    if (!result.ok) {
      res.status(result.status || 400).json({ error: result.error, runner: result.runner });
      return;
    }
    res.json(result);
  });

  router.post('/exams/:id/send-next-poll', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const result = await liveQuizRunner.activateNextQuestion({
      examId: req.params.id,
      openPeriodSeconds: Number(req.body?.openPeriodSeconds) || undefined,
      actorName: teacher.fullName,
      actorRole: 'teacher',
      actorId: teacher.id,
      broadcast,
    });
    if (!result.ok) {
      res.status(result.status || 400).json({ error: result.error, runner: result.runner });
      return;
    }
    res.json(result);
  });

  router.post('/exams/:id/pause-live', (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const runner = liveQuizRunner.pause(req.params.id, broadcast);
    res.json({ ok: true, runner });
  });

  router.post('/exams/:id/finish', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const result = await liveQuizRunner.finishExam({
      examId: req.params.id,
      actorName: teacher.fullName,
      broadcast,
    });
    if (!result.ok) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  router.get('/exams/:id/monitor', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const auth = verifyTeacherOwnsExam(teacher.id, req.params.id);
    if (!auth.ok) {
      res.status(403).json({ error: 'Access denied to this live examination.' });
      return;
    }
    const db = store.read();
    const exam = db.examinations.find((e) => e.id === req.params.id);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found.' });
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
    const requestedSessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
        ? req.query.sessionId.trim()
        : null;
    const {
      effectiveSessionId,
      polls: sentPolls,
      answers: pollAnswers,
      sessions: liveSessions,
    } = resolveExamPollsAndAnswers(exam.id, requestedSessionId);
    const selectedSession = effectiveSessionId
      ? liveSessions.find((s) => s.id === effectiveSessionId) || null
      : null;

    const byStudent = new Map<string, typeof pollAnswers>();
    for (const a of pollAnswers) {
      const list = byStudent.get(a.studentId) || [];
      list.push(a);
      byStudent.set(a.studentId, list);
    }
    const totalQuestions = Math.max(exam.snapshotQuestions.length, sentPolls.length, exam.questionCount || 0);
    const leaderboard = buildGroupQuizLeaderboard(exam, requestedSessionId);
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
    const verifiedGroupMembers = comm
      ? db.memberships.filter((m) => m.communityId === comm.id && m.status === 'active').length
      : 0;
    const enrolledCount = db.enrollments.filter(
      (e) => e.courseId === exam.courseId && store.hasActiveEnrollment(e.studentId, exam.courseId),
    ).length;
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
      groupMemberCount: verifiedGroupMembers,
      enrolledCount,
      liveSessions,
      activeSessionId: effectiveSessionId,
      selectedSession,
      sentPolls,
      sessions,
      leaderboard,
    });
  });

  // ---- Teacher Media Upload (strictly scoped to announcement/teacher assets) ----
  router.post('/media/upload', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      dataUrl: z.string().min(32).max(2_400_000),
      category: z.enum(['announcement', 'teacher_avatar']).optional().default('announcement'),
      filename: z.string().max(160).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid image upload payload.' });
      return;
    }
    const result = await saveImageToDatabase({
      dataUrl: parsed.data.dataUrl,
      category: parsed.data.category,
      originalFilename: parsed.data.filename,
      uploadedBy: teacher.fullName,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      id: result.asset.id,
      url: result.asset.url,
      mimeType: result.asset.mimeType,
      sizeBytes: result.asset.sizeBytes,
    });
  });

  // ---- Course Announcements (strictly scoped to assigned courses) ----
  router.get('/announcements', (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const courseIds = getAssignedCourseIds(teacher.id);
    const filterCourseId = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';

    if (filterCourseId && !courseIds.has(filterCourseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }

    const assignedCourses = db.courses.filter((c) => courseIds.has(c.id));
    const courseNameById = new Map(assignedCourses.map((c) => [c.id, c.name || 'Course']));
    const groupByCourseId = new Map(
      db.communities.filter((c) => courseIds.has(c.courseId) && c.isEnabled).map((c) => [c.courseId, c]),
    );
    const studentsById = new Map(db.students.map((s) => [s.id, s]));

    const enrolledStudentsByCourse: Record<
      string,
      Array<{ id: string; name: string; telegramUsername?: string; status: string }>
    > = {};
    const nowMs = Date.now();
    for (const c of assignedCourses) {
      const ids = new Set(
        db.enrollments
          .filter((e) => e.courseId === c.id && isEnrollmentCurrentlyActive(e, nowMs))
          .map((e) => e.studentId),
      );
      enrolledStudentsByCourse[c.id] = db.students
        .filter((s) => ids.has(s.id) && s.status === 'active')
        .map((s) => ({
          id: s.id,
          name: s.name,
          telegramUsername: s.telegramUsername,
          status: s.status,
        }));
    }

    const rawList = db.announcements
      .filter((a) => a.courseId && courseIds.has(a.courseId) && (!filterCourseId || a.courseId === filterCourseId))
      .sort((a, b) => {
        if (a.status === 'scheduled' && b.status !== 'scheduled') return -1;
        if (b.status === 'scheduled' && a.status !== 'scheduled') return 1;
        const aTime = new Date(a.scheduledFor || a.sentAt || a.createdAt).getTime();
        const bTime = new Date(b.scheduledFor || b.sentAt || b.createdAt).getTime();
        return bTime - aTime;
      });

    const enriched = rawList.map((a) => {
      const courseName = a.courseId ? courseNameById.get(a.courseId) : undefined;
      const groupName = a.courseId ? groupByCourseId.get(a.courseId)?.groupName : undefined;
      const targetStudent = a.targetStudentId ? studentsById.get(a.targetStudentId) : undefined;
      const scope: AnnouncementRecipientScope =
        a.recipientScope ||
        (a.targetType === 'course_group'
          ? 'course_group'
          : targetStudent
            ? 'single_student'
            : 'course_students');
      const audienceLabel = describeAnnouncementAudience({
        recipientScope: scope,
        courseName,
        groupName,
        studentName: targetStudent?.name,
      });
      return {
        ...a,
        recipientScope: scope,
        courseName,
        groupName,
        targetStudentName: targetStudent?.name,
        audienceLabel,
        attemptedCount: a.attemptedCount ?? a.recipientCount,
      };
    });

    res.json({
      announcements: enriched,
      courses: assignedCourses.map((c) => {
        const comm = groupByCourseId.get(c.id);
        return {
          id: c.id,
          name: c.name,
          hasLinkedGroup: Boolean(comm),
          groupName: comm?.groupName || undefined,
          botIsAdmin: comm?.botIsAdmin ?? false,
          studentCount: enrolledStudentsByCourse[c.id]?.length || 0,
        };
      }),
      enrolledStudentsByCourse,
    });
  });

  router.post('/announcements', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const schema = z.object({
      courseId: z.string().min(1),
      title: z.string().min(2).max(160),
      body: z.string().min(1).max(3000),
      imageUrl: z.string().max(2_400_000).optional(),
      recipientScope: z.enum(['course_group', 'course_students', 'single_student']).optional().default('course_group'),
      studentId: z.string().optional(),
      deliveryMode: z.enum(['now', 'schedule']).optional(),
      scheduledFor: z.string().optional(),
      sendNow: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement.' });
      return;
    }
    if (!verifyTeacherOwnsCourse(teacher.id, parsed.data.courseId)) {
      res.status(403).json({ error: 'You can only send announcements to your assigned courses.' });
      return;
    }

    const scope: AnnouncementRecipientScope = parsed.data.recipientScope;
    const isSchedule =
      parsed.data.deliveryMode === 'schedule' ||
      (parsed.data.deliveryMode === undefined && parsed.data.sendNow === false);

    let scheduledIso: string | undefined;
    if (isSchedule) {
      const dueMs = parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor).getTime() : NaN;
      if (!Number.isFinite(dueMs)) {
        res.status(400).json({ error: 'Please choose a valid schedule date and time.' });
        return;
      }
      scheduledIso = new Date(dueMs).toISOString();
    }

    const linkedGroup = db.communities.find((c) => c.courseId === parsed.data.courseId && c.isEnabled);
    if (scope === 'course_group' && !isSchedule && (!linkedGroup || !linkedGroup.telegramGroupId)) {
      res.status(400).json({
        error: 'No enabled Telegram group is linked to this course. Ask Admin to link the group or target enrolled students instead.',
      });
      return;
    }

    if (scope === 'single_student') {
      if (!parsed.data.studentId) {
        res.status(400).json({ error: 'Please select a student from this course.' });
        return;
      }
      const nowMs = Date.now();
      const enrolledInCourse = db.enrollments.some(
        (e) =>
          e.courseId === parsed.data.courseId &&
          e.studentId === parsed.data.studentId &&
          isEnrollmentCurrentlyActive(e, nowMs),
      );
      if (!enrolledInCourse) {
        res.status(403).json({ error: 'Selected student is not actively enrolled in your assigned course.' });
        return;
      }
    }

    const cleanImage = (parsed.data.imageUrl || '').trim();
    if (
      cleanImage &&
      !cleanImage.startsWith('/api/media/') &&
      !cleanImage.startsWith('https://') &&
      !cleanImage.startsWith('data:image/')
    ) {
      res.status(400).json({ error: 'Announcement image must be a valid upload or https:// image URL.' });
      return;
    }

    const persistedImg = await persistDataUrlIfNeeded(cleanImage, 'announcement', teacher.fullName);
    if (!persistedImg.ok) {
      res.status(persistedImg.status).json({ error: persistedImg.error });
      return;
    }

    const resolved = resolveAnnouncementRecipients({
      students: db.students,
      enrollments: db.enrollments,
      recipientScope: scope,
      courseId: parsed.data.courseId,
      studentId: scope === 'single_student' ? parsed.data.studentId : undefined,
    });

    if (scope !== 'course_group' && !isSchedule && resolved.recipients.length === 0) {
      res.status(400).json({
        error: resolved.reasonIfEmpty || 'No active enrolled students found for this announcement.',
      });
      return;
    }

    const estimatedCount = scope === 'course_group' ? (linkedGroup ? 1 : 0) : resolved.recipients.length;

    const announcement: Announcement = {
      id: uid('ann'),
      title: parsed.data.title.trim(),
      body: parsed.data.body.trim(),
      imageUrl: persistedImg.url || undefined,
      targetType: scope === 'course_group' ? 'course_group' : 'bot_broadcast',
      recipientScope: scope,
      courseId: parsed.data.courseId,
      targetStudentId: scope === 'single_student' ? parsed.data.studentId : undefined,
      status: isSchedule ? 'scheduled' : 'sent',
      scheduledFor: scheduledIso,
      recipientCount: 0,
      attemptedCount: estimatedCount,
      createdByRole: 'teacher',
      createdById: teacher.id,
      createdByName: teacher.fullName,
      createdAt: new Date().toISOString(),
    };

    if (isSchedule) {
      db.announcements.unshift(announcement);
      store.addAudit(
        teacher.fullName,
        'Teacher Announcement Scheduled',
        'announcement',
        announcement.id,
        `${announcement.title} (${scope}) @ ${scheduledIso}`,
      );
      const saved = await store.saveNow();
      if (!saved.ok) {
        db.announcements = db.announcements.filter((a) => a.id !== announcement.id);
        res.status(500).json({ error: saved.error || 'Failed to schedule announcement.' });
        return;
      }
      broadcast('announcement:updated', { id: announcement.id, courseId: announcement.courseId });
      res.status(201).json({ announcement, scheduled: true, estimatedRecipients: estimatedCount });
      return;
    }

    const delivery = await dispatchAnnouncementToRecipients({ db, announcement });
    db.announcements.unshift(announcement);
    store.addAudit(
      teacher.fullName,
      scope === 'course_group' ? 'Teacher Group Announcement Sent' : 'Teacher Student Announcement Sent',
      'announcement',
      announcement.id,
      `${announcement.title} (${delivery.sent}/${delivery.attempted} delivered)`,
    );
    const saved = await store.saveNow();
    if (!saved.ok) {
      db.announcements = db.announcements.filter((a) => a.id !== announcement.id);
      const idSet = new Set(delivery.createdNotificationIds);
      db.notifications = db.notifications.filter((n) => !idSet.has(n.id));
      res.status(500).json({ error: saved.error || 'Failed to save announcement.' });
      return;
    }
    broadcast('announcement:updated', { id: announcement.id, courseId: announcement.courseId });
    broadcast('notification:updated', { announcementId: announcement.id });
    res.status(201).json({
      announcement,
      delivery: {
        attempted: delivery.attempted,
        sent: delivery.sent,
        failed: delivery.failed,
        errors: delivery.errors,
      },
    });
  });

  router.patch('/announcements/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const ann = db.announcements.find((a) => a.id === req.params.id);
    if (!ann || !ann.courseId || !verifyTeacherOwnsCourse(teacher.id, ann.courseId)) {
      res.status(403).json({ error: 'Access denied to this announcement.' });
      return;
    }
    if (ann.status === 'sent') {
      res.status(400).json({ error: 'Sent announcements cannot be edited. Duplicate it to send an update.' });
      return;
    }
    const schema = z.object({
      title: z.string().min(2).max(160).optional(),
      body: z.string().min(1).max(3000).optional(),
      imageUrl: z.string().max(2_400_000).optional(),
      recipientScope: z.enum(['course_group', 'course_students', 'single_student']).optional(),
      studentId: z.string().optional(),
      scheduledFor: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }
    if (parsed.data.title !== undefined) ann.title = parsed.data.title.trim();
    if (parsed.data.body !== undefined) ann.body = parsed.data.body.trim();
    if (parsed.data.imageUrl !== undefined) {
      const cleanImg = parsed.data.imageUrl.trim();
      if (!cleanImg) {
        ann.imageUrl = undefined;
      } else {
        const persisted = await persistDataUrlIfNeeded(cleanImg, 'announcement', teacher.fullName);
        if (!persisted.ok) {
          res.status(persisted.status).json({ error: persisted.error });
          return;
        }
        ann.imageUrl = persisted.url || undefined;
      }
    }
    if (parsed.data.recipientScope) {
      ann.recipientScope = parsed.data.recipientScope;
      ann.targetType = parsed.data.recipientScope === 'course_group' ? 'course_group' : 'bot_broadcast';
      if (parsed.data.recipientScope !== 'single_student') {
        ann.targetStudentId = undefined;
      }
    }
    if (ann.recipientScope === 'single_student' && parsed.data.studentId) {
      const enrolled = db.enrollments.some(
        (e) => e.courseId === ann.courseId && e.studentId === parsed.data.studentId && isEnrollmentCurrentlyActive(e),
      );
      if (!enrolled) {
        res.status(403).json({ error: 'Selected student is not actively enrolled in this course.' });
        return;
      }
      ann.targetStudentId = parsed.data.studentId;
    }
    if (parsed.data.scheduledFor) {
      const ms = new Date(parsed.data.scheduledFor).getTime();
      if (!Number.isFinite(ms)) {
        res.status(400).json({ error: 'Invalid schedule date and time.' });
        return;
      }
      ann.scheduledFor = new Date(ms).toISOString();
      ann.status = 'scheduled';
      ann.error = undefined;
    }
    await store.saveNow();
    broadcast('announcement:updated', { id: ann.id, courseId: ann.courseId });
    res.json({ announcement: ann });
  });

  router.post('/announcements/:id/send-now', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const ann = db.announcements.find((a) => a.id === req.params.id);
    if (!ann || !ann.courseId || !verifyTeacherOwnsCourse(teacher.id, ann.courseId)) {
      res.status(403).json({ error: 'Access denied to this announcement.' });
      return;
    }
    const delivery = await dispatchAnnouncementToRecipients({ db, announcement: ann });
    store.addAudit(
      teacher.fullName,
      'Teacher Announcement Sent Now',
      'announcement',
      ann.id,
      `${ann.title} (${delivery.sent}/${delivery.attempted} delivered)`,
    );
    await store.saveNow();
    broadcast('announcement:updated', { id: ann.id, courseId: ann.courseId });
    broadcast('notification:updated', { announcementId: ann.id });
    if (delivery.attempted === 0) {
      res.status(400).json({ error: ann.error || 'No matching recipients found.', announcement: ann, delivery });
      return;
    }
    res.json({ ok: true, announcement: ann, delivery });
  });

  router.delete('/announcements/:id', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const db = store.read();
    const ann = db.announcements.find((a) => a.id === req.params.id);
    if (!ann || !ann.courseId || !verifyTeacherOwnsCourse(teacher.id, ann.courseId)) {
      res.status(403).json({ error: 'Access denied to this announcement.' });
      return;
    }
    db.announcements = db.announcements.filter((a) => a.id !== ann.id);
    await store.saveNow();
    broadcast('announcement:updated', { deletedId: ann.id, courseId: ann.courseId });
    res.json({ ok: true });
  });

  // ---- Teacher Profile (cannot change email, role, permissions, or assigned courses) ----
  router.get('/profile', (req: AuthedTeacherRequest, res) => {
    res.json({ teacher: sanitizeTeacherPublic(teacherOf(req), true) });
  });

  router.patch('/profile', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      fullName: z.string().min(2).max(120).optional(),
      mobile: z.string().max(24).optional(),
      experience: z.string().max(120).optional(),
      shortDescription: z.string().max(600).optional(),
      dateOfBirth: z.string().max(32).optional(),
      avatarUrl: z.string().max(2_500_000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }
    if (parsed.data.fullName !== undefined) teacher.fullName = parsed.data.fullName.trim();
    if (parsed.data.mobile !== undefined) teacher.mobile = parsed.data.mobile.trim();
    if (parsed.data.experience !== undefined) teacher.experience = parsed.data.experience.trim();
    if (parsed.data.shortDescription !== undefined) teacher.shortDescription = parsed.data.shortDescription.trim();
    if (parsed.data.dateOfBirth !== undefined) teacher.dateOfBirth = parsed.data.dateOfBirth.trim();
    if (parsed.data.avatarUrl !== undefined) {
      const persisted = await persistDataUrlIfNeeded(parsed.data.avatarUrl, 'teacher_avatar', teacher.fullName);
      if (!persisted.ok) {
        res.status(persisted.status).json({ error: persisted.error });
        return;
      }
      teacher.avatarUrl = persisted.url;
    }
    teacher.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('teacher:updated', { id: teacher.id });
    res.json({ teacher: sanitizeTeacherPublic(teacher, true) });
  });

  router.post('/profile/avatar', async (req: AuthedTeacherRequest, res) => {
    const teacher = teacherOf(req);
    const schema = z.object({
      dataUrl: z.string().min(20),
      originalFilename: z.string().max(160).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid avatar image.' });
      return;
    }
    const stored = await saveImageToDatabase({
      dataUrl: parsed.data.dataUrl,
      category: 'teacher_avatar',
      originalFilename: parsed.data.originalFilename,
      uploadedBy: teacher.fullName,
    });
    if (!stored.ok) {
      res.status(stored.status).json({ error: stored.error });
      return;
    }
    teacher.avatarUrl = stored.asset.url;
    teacher.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('teacher:updated', { id: teacher.id });
    res.json({ avatarUrl: stored.asset.url, teacher: sanitizeTeacherPublic(teacher, true) });
  });

  return router;
}
