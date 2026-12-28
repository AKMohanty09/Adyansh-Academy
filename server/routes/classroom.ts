import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { store, uid } from '../store.ts';
import { verifyToken } from '../security.ts';
import { extractAdminTokenFromRequest, verifyCookieMutationOrigin } from '../authCookies.ts';
import { extractTeacherTokenFromRequest, verifyTeacherOwnsChapter, verifyTeacherOwnsCourse } from '../teacherAuth.ts';
import {
  deletePrivateAttachment,
  getPrivateAttachment,
  persistDataUrlIfNeeded,
  savePrivateAttachment,
} from '../mediaStore.ts';
import {
  computeLivePollLeaderboard,
  computeOverallClassLeaderboard,
  finalizeAttendanceOnClassEnd,
  recordStudentAttendanceHeartbeat,
  sanitizeLiveClassForStudent,
  sanitizePollForRole,
  sweepExpiredLivePolls,
} from '../liveClassService.ts';
import type {
  LiveClass,
  LiveClassChatMessage,
  LiveClassPoll,
  RecordedVideo,
  StudyMaterial,
} from '../../src/shared/types.ts';

type PortalRole = 'admin' | 'teacher' | 'student';

interface ClassroomActor {
  role: PortalRole;
  id: string;
  name: string;
  avatarUrl: string;
}

type AuthedRequest = Request & { actor?: ClassroomActor };

function resolveClassroomActor(req: Request):
  | { ok: true; actor: ClassroomActor }
  | { ok: false; status: number; error: string } {
  const requestedRole = String(req.headers['x-portal-role'] || req.query.role || '')
    .trim()
    .toLowerCase();

  const tryAdmin = () => {
    const { token, viaCookie } = extractAdminTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'admin') return null;
    if (viaCookie && !verifyCookieMutationOrigin(req)) return 'csrf_blocked' as const;
    return {
      role: 'admin' as const,
      id: payload.sub,
      name: payload.name || store.read().admin?.name || 'Administrator',
      avatarUrl: store.read().admin?.avatarUrl || '',
    };
  };

  const tryTeacher = () => {
    const { token, viaCookie } = extractTeacherTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'teacher') return null;
    if (viaCookie && !verifyCookieMutationOrigin(req)) return 'csrf_blocked' as const;
    const teacher = (store.read().teachers || []).find((t) => t.id === payload.sub);
    if (!teacher || !teacher.isActive) return null;
    return {
      role: 'teacher' as const,
      id: teacher.id,
      name: teacher.fullName,
      avatarUrl: teacher.avatarUrl || '',
    };
  };

  const tryStudent = () => {
    const auth = req.headers.authorization;
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : undefined;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : queryToken;
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'student') return null;
    const student = store.read().students.find((s) => s.id === payload.sub);
    if (!student || student.status === 'blocked') return null;
    return {
      role: 'student' as const,
      id: student.id,
      name: student.name,
      avatarUrl: student.avatarUrl || '',
    };
  };

  const order: PortalRole[] =
    requestedRole === 'teacher'
      ? ['teacher', 'admin', 'student']
      : requestedRole === 'student'
        ? ['student', 'teacher', 'admin']
        : ['admin', 'teacher', 'student'];

  for (const role of order) {
    const res = role === 'admin' ? tryAdmin() : role === 'teacher' ? tryTeacher() : tryStudent();
    if (res === 'csrf_blocked') {
      return { ok: false, status: 403, error: 'Cross-origin request blocked.' };
    }
    if (res) return { ok: true, actor: res };
  }

  return { ok: false, status: 401, error: 'Authentication required for classroom access.' };
}

function canActorAccessCourse(actor: ClassroomActor, courseId: string): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'teacher') return verifyTeacherOwnsCourse(actor.id, courseId);
  return store.hasActiveEnrollment(actor.id, courseId);
}

function canActorManageClass(actor: ClassroomActor, lc: LiveClass): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'teacher') return false;
  return verifyTeacherOwnsCourse(actor.id, lc.courseId);
}

function canActorStartOrEndClass(actor: ClassroomActor, lc: LiveClass): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role !== 'teacher') return false;
  if (!verifyTeacherOwnsCourse(actor.id, lc.courseId)) return false;
  if (!lc.teacherId || lc.teacherId === actor.id) return true;
  return Boolean(lc.allowOtherTeachersStart);
}

function parsePagination(query: Request['query'], defaultLimit = 100, maxLimit = 200): {
  limit: number;
  offset: number;
  paginated: boolean;
} {
  const hasLimit = query.limit !== undefined;
  const hasOffset = query.offset !== undefined;
  const rawLimit = Number(query.limit);
  const rawOffset = Number(query.offset);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(maxLimit, Math.floor(rawLimit))) : defaultLimit;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  return { limit, offset, paginated: hasLimit || hasOffset };
}

export function createClassroomRouter(broadcast: (event: string, payload: unknown) => void) {
  const router = Router();

  router.use((req: AuthedRequest, res: Response, next) => {
    const resolved = resolveClassroomActor(req);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    req.actor = resolved.actor;
    next();
  });

  const actorOf = (req: AuthedRequest): ClassroomActor => req.actor!;

  // ---- Courses / Catalog Metadata for Classroom Manager ----
  router.get('/catalog', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const courses = db.courses
      .filter((c) => c.status !== 'archived' && canActorAccessCourse(actor, c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        thumbnailUrl: c.thumbnailUrl,
        subjects: db.subjects
          .filter((s) => s.courseId === c.id)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((s) => ({
            id: s.id,
            name: s.name,
            chapters: db.chapters
              .filter((ch) => ch.subjectId === s.id)
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((ch) => ({
                id: ch.id,
                name: ch.name,
                isPublished: ch.isPublished,
              })),
          })),
      }));

    const teachers =
      actor.role === 'admin'
        ? (db.teachers || [])
            .filter((t) => t.isActive)
            .map((t) => ({ id: t.id, fullName: t.fullName }))
        : [];

    res.json({ courses, teachers });
  });

  // ---- List Live Classes ----
  router.get('/classes', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const courseFilter = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';

    const courseMap = new Map(db.courses.map((c) => [c.id, c]));
    const subjectMap = new Map(db.subjects.map((s) => [s.id, s]));
    const chapterMap = new Map(db.chapters.map((ch) => [ch.id, ch]));
    const teacherMap = new Map((db.teachers || []).map((t) => [t.id, t]));

    const items = (db.liveClasses || [])
      .filter((lc) => {
        if (courseFilter && lc.courseId !== courseFilter) return false;
        if (!canActorAccessCourse(actor, lc.courseId)) return false;
        if (actor.role === 'student' && (lc.publishStatus !== 'published' || lc.liveStatus === 'cancelled')) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt))
      .map((lc) => {
        const teacher = lc.teacherId ? teacherMap.get(lc.teacherId) : undefined;
        const hostName = teacher?.fullName || lc.createdByName || 'Instructor';
        const base = actor.role === 'student' ? sanitizeLiveClassForStudent(lc, hostName) : { ...lc, hostName };
        const liveViewers = (db.liveClassAttendance || []).filter(
          (a) => a.liveClassId === lc.id && a.isCurrentlyLive,
        ).length;
        return {
          ...base,
          courseName: courseMap.get(lc.courseId)?.name || 'Course',
          subjectName: subjectMap.get(lc.subjectId)?.name || 'Subject',
          chapterName: chapterMap.get(lc.chapterId)?.name || 'Chapter',
          liveViewers,
        };
      });

    const { limit, offset, paginated } = parsePagination(req.query);
    const total = items.length;
    const sliced = paginated ? items.slice(offset, offset + limit) : items;

    res.json({
      classes: sliced,
      pagination: {
        total,
        limit: paginated ? limit : total,
        offset: paginated ? offset : 0,
        hasMore: paginated ? offset + sliced.length < total : false,
      },
    });
  });

  // ---- Create Live Class ----
  router.post('/classes', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Only administrators or teachers can schedule live classes.' });
      return;
    }

    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().trim().min(2).max(180),
      description: z.string().max(2000).optional().default(''),
      thumbnailUrl: z.string().optional().default(''),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      scheduledTime: z.string().regex(/^\d{2}:\d{2}$/),
      publishStatus: z.enum(['draft', 'published']).optional().default('published'),
      teacherId: z.string().optional(),
      allowOtherTeachersStart: z.boolean().optional().default(true),
      awsIvsPlaybackUrl: z.string().optional().default(''),
      provisionIvs: z.boolean().optional().default(true),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid live class details.' });
      return;
    }

    const db = store.read();
    const chapter = db.chapters.find((ch) => ch.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Selected subject chapter not found.' });
      return;
    }

    if (actor.role === 'teacher') {
      const owns = verifyTeacherOwnsChapter(actor.id, chapter.id);
      if (!owns.ok) {
        res.status(403).json({ error: 'You are not assigned to this course.' });
        return;
      }
    }

    const thumbRes = await persistDataUrlIfNeeded(parsed.data.thumbnailUrl, 'course_thumbnail', actor.name);
    if (!thumbRes.ok) {
      res.status(thumbRes.status).json({ error: thumbRes.error });
      return;
    }

    const scheduledAt = new Date(`${parsed.data.scheduledDate}T${parsed.data.scheduledTime}:00+05:30`);
    const nowIso = new Date().toISOString();

    const liveClass: LiveClass = {
      id: uid('lc'),
      courseId: subject.courseId,
      subjectId: subject.id,
      chapterId: chapter.id,
      title: parsed.data.title,
      description: parsed.data.description,
      thumbnailUrl: thumbRes.url,
      scheduledDate: parsed.data.scheduledDate,
      scheduledTime: parsed.data.scheduledTime,
      scheduledAt: Number.isNaN(scheduledAt.getTime()) ? nowIso : scheduledAt.toISOString(),
      publishStatus: parsed.data.publishStatus,
      liveStatus: 'scheduled',
      streamProvider: 'aws_ivs',
      awsIvsPlaybackUrl: parsed.data.awsIvsPlaybackUrl.trim() || undefined,
      createdByRole: actor.role,
      createdById: actor.id,
      createdByName: actor.name,
      teacherId: parsed.data.teacherId?.trim() || (actor.role === 'teacher' ? actor.id : undefined),
      allowOtherTeachersStart: parsed.data.allowOtherTeachersStart,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.liveClasses = db.liveClasses || [];
    db.liveClasses.unshift(liveClass);
    store.addAudit(actor.name, 'Live Class Scheduled', 'live_class', liveClass.id, liveClass.title);
    await store.saveNow();
    broadcast('live_class:updated', { classId: liveClass.id, courseId: liveClass.courseId });
    res.status(201).json({ liveClass });
  });

  // ---- Update Live Class ----
  router.patch('/classes/:id', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied to this live class.' });
      return;
    }

    const schema = z.object({
      title: z.string().trim().min(2).max(180).optional(),
      description: z.string().max(2000).optional(),
      thumbnailUrl: z.string().optional(),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      scheduledTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      publishStatus: z.enum(['draft', 'published']).optional(),
      allowOtherTeachersStart: z.boolean().optional(),
      awsIvsPlaybackUrl: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }

    if (parsed.data.title !== undefined) lc.title = parsed.data.title;
    if (parsed.data.description !== undefined) lc.description = parsed.data.description;
    if (parsed.data.publishStatus !== undefined) lc.publishStatus = parsed.data.publishStatus;
    if (parsed.data.allowOtherTeachersStart !== undefined) {
      lc.allowOtherTeachersStart = parsed.data.allowOtherTeachersStart;
    }
    if (parsed.data.awsIvsPlaybackUrl !== undefined) {
      lc.awsIvsPlaybackUrl = parsed.data.awsIvsPlaybackUrl.trim() || undefined;
    }
    if (parsed.data.thumbnailUrl !== undefined) {
      const thumbRes = await persistDataUrlIfNeeded(parsed.data.thumbnailUrl, 'course_thumbnail', actor.name);
      if (!thumbRes.ok) {
        res.status(thumbRes.status).json({ error: thumbRes.error });
        return;
      }
      lc.thumbnailUrl = thumbRes.url;
    }
    if (parsed.data.scheduledDate || parsed.data.scheduledTime) {
      const d = parsed.data.scheduledDate || lc.scheduledDate;
      const t = parsed.data.scheduledTime || lc.scheduledTime;
      lc.scheduledDate = d;
      lc.scheduledTime = t;
      const dt = new Date(`${d}T${t}:00+05:30`);
      if (!Number.isNaN(dt.getTime())) lc.scheduledAt = dt.toISOString();
    }
    lc.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('live_class:updated', { classId: lc.id, courseId: lc.courseId });
    res.json({ liveClass: lc });
  });

  // ---- Cancel Live Class ----
  router.post('/classes/:id/cancel', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorStartOrEndClass(actor, lc)) {
      res.status(403).json({ error: 'You do not have permission to cancel this class.' });
      return;
    }
    const nowIso = new Date().toISOString();
    lc.liveStatus = 'cancelled';
    lc.endedAt = lc.endedAt || nowIso;
    lc.updatedAt = nowIso;
    finalizeAttendanceOnClassEnd(lc.id);
    for (const poll of db.liveClassPolls || []) {
      if (poll.liveClassId === lc.id && poll.status === 'live') {
        poll.status = 'closed';
        poll.closedAt = nowIso;
        poll.updatedAt = nowIso;
      }
    }
    store.addAudit(actor.name, 'Live Class Cancelled', 'live_class', lc.id, lc.title);
    await store.saveNow();
    broadcast('live_class:updated', { classId: lc.id, courseId: lc.courseId, liveStatus: 'cancelled' });
    res.json({ liveClass: lc });
  });

  // ---- Delete Live Class (preserves linked recorded videos via ON DELETE SET NULL semantics) ----
  router.delete('/classes/:id', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    for (const rv of db.recordedVideos || []) {
      if (rv.liveClassId === lc.id) {
        rv.liveClassId = null;
        rv.updatedAt = new Date().toISOString();
      }
    }
    db.liveClasses = (db.liveClasses || []).filter((c) => c.id !== lc.id);
    db.liveClassChatMessages = (db.liveClassChatMessages || []).filter((m) => m.liveClassId !== lc.id);
    db.liveClassAttendance = (db.liveClassAttendance || []).filter((a) => a.liveClassId !== lc.id);
    db.liveClassMutes = (db.liveClassMutes || []).filter((m) => m.liveClassId !== lc.id);
    db.liveClassPolls = (db.liveClassPolls || []).filter((p) => p.liveClassId !== lc.id);
    db.liveClassPollResponses = (db.liveClassPollResponses || []).filter((r) => r.liveClassId !== lc.id);
    await store.saveNow();
    broadcast('live_class:updated', { classId: lc.id, deleted: true });
    res.json({ ok: true });
  });

  // ---- Start Live Class ----
  router.post('/classes/:id/start', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorStartOrEndClass(actor, lc)) {
      res.status(403).json({ error: 'You do not have permission to start this class.' });
      return;
    }
    const nowIso = new Date().toISOString();
    lc.liveStatus = 'live';
    lc.publishStatus = 'published';
    lc.startedAt = lc.startedAt || nowIso;
    lc.startedByRole = actor.role === 'teacher' ? 'teacher' : 'admin';
    lc.startedById = actor.id;
    lc.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:updated', { classId: lc.id, liveStatus: 'live' });
    res.json({ liveClass: lc });
  });

  // ---- End Live Class ----
  router.post('/classes/:id/end', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorStartOrEndClass(actor, lc)) {
      res.status(403).json({ error: 'You do not have permission to end this class.' });
      return;
    }

    const body = z
      .object({
        recordingUrl: z.string().optional(),
        s3Key: z.string().optional(),
      })
      .safeParse(req.body || {});

    const nowIso = new Date().toISOString();
    lc.liveStatus = 'ended';
    lc.endedAt = nowIso;
    lc.endedByRole = actor.role === 'teacher' ? 'teacher' : 'admin';
    lc.endedById = actor.id;
    lc.updatedAt = nowIso;

    finalizeAttendanceOnClassEnd(lc.id);

    // Close any active live polls automatically
    for (const poll of db.liveClassPolls || []) {
      if (poll.liveClassId === lc.id && poll.status === 'live') {
        poll.status = 'closed';
        poll.closedAt = nowIso;
        poll.updatedAt = nowIso;
      }
    }

    // Optionally save recording URL if provided
    const recUrl = body.success ? body.data.recordingUrl?.trim() : '';
    const recS3 = body.success ? body.data.s3Key?.trim() : '';
    if (recUrl || recS3) {
      db.recordedVideos = db.recordedVideos || [];
      const existingRec = db.recordedVideos.find((v) => v.liveClassId === lc.id && v.isPrimary);
      if (!existingRec) {
        const video: RecordedVideo = {
          id: uid('vid'),
          liveClassId: lc.id,
          courseId: lc.courseId,
          subjectId: lc.subjectId,
          chapterId: lc.chapterId,
          title: lc.title,
          thumbnailUrl: lc.thumbnailUrl || '',
          videoProvider: recS3 ? 'aws_s3' : /\.m3u8(\?|$)/i.test(recUrl || '') ? 'direct_hls' : 'direct_mp4',
          videoUrl: recUrl || '',
          s3Key: recS3 || undefined,
          classStartedAt: lc.startedAt || lc.scheduledAt,
          classEndedAt: nowIso,
          isPublished: true,
          isPrimary: true,
          allowDuplicateOverride: false,
          createdByRole: actor.role === 'teacher' ? 'teacher' : 'admin',
          createdById: actor.id,
          createdByName: actor.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.recordedVideos.unshift(video);
        broadcast('recording:updated', { recordingId: video.id, courseId: lc.courseId });
      }
    }

    await store.saveNow();
    broadcast('live_class:updated', { classId: lc.id, liveStatus: 'ended' });
    res.json({ liveClass: lc });
  });

  // ---- Classroom Workspace Snapshot ----
  router.get('/classes/:id', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, lc.courseId)) {
      res.status(403).json({ error: 'Course enrollment or assignment required to enter this classroom.' });
      return;
    }
    if (actor.role === 'student' && (lc.publishStatus !== 'published' || lc.liveStatus === 'cancelled')) {
      res.status(404).json({ error: 'Live class is not published yet.' });
      return;
    }

    sweepExpiredLivePolls(lc.id, broadcast);

    const course = db.courses.find((c) => c.id === lc.courseId);
    const subject = db.subjects.find((s) => s.id === lc.subjectId);
    const chapter = db.chapters.find((ch) => ch.id === lc.chapterId);
    const teacher = lc.teacherId ? (db.teachers || []).find((t) => t.id === lc.teacherId) : undefined;
    const hostName = teacher?.fullName || lc.createdByName || 'Instructor';

    const messages = (db.liveClassChatMessages || [])
      .filter((m) => m.liveClassId === lc.id && (!m.isDeleted || actor.role !== 'student'))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(-200);

    const polls = (db.liveClassPolls || [])
      .filter((p) => p.liveClassId === lc.id && (actor.role !== 'student' || p.status !== 'draft'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => sanitizePollForRole(p, actor.role));

    const myResponses =
      actor.role === 'student'
        ? (db.liveClassPollResponses || []).filter(
            (r) => r.liveClassId === lc.id && r.studentId === actor.id,
          )
        : [];

    const pollLeaderboards: Record<string, ReturnType<typeof computeLivePollLeaderboard>> = {};
    for (const p of polls) {
      if (actor.role !== 'student' || p.status === 'closed') {
        pollLeaderboards[p.id] = computeLivePollLeaderboard(p.id);
      }
    }

    const overallLeaderboard = computeOverallClassLeaderboard(lc.id);
    const attendanceList = (db.liveClassAttendance || []).filter((a) => a.liveClassId === lc.id);
    const liveViewerCount = attendanceList.filter((a) => a.isCurrentlyLive).length;
    const mutes = (db.liveClassMutes || []).filter((m) => m.liveClassId === lc.id);
    const isMuted = actor.role === 'student' && mutes.some((m) => m.studentId === actor.id);

    const materials = (db.studyMaterials || [])
      .filter((m) => m.chapterId === lc.chapterId)
      .map((m) => ({
        id: m.id,
        title: m.title,
        description: m.description,
        materialType: m.materialType,
        sizeBytes: m.sizeBytes,
        createdAt: m.createdAt,
      }));

    const studentMap = new Map(db.students.map((s) => [s.id, s]));
    const attendanceRoster =
      actor.role !== 'student'
        ? attendanceList.map((a) => ({
            ...a,
            studentName: studentMap.get(a.studentId)?.name || 'Student',
            studentAvatarUrl: studentMap.get(a.studentId)?.avatarUrl || '',
          }))
        : [];

    res.json({
      liveClass: actor.role === 'student' ? sanitizeLiveClassForStudent(lc, hostName) : { ...lc, hostName },
      courseName: course?.name || 'Course',
      subjectName: subject?.name || 'Subject',
      chapterName: chapter?.name || 'Chapter',
      messages,
      polls,
      myPollResponses: myResponses,
      pollLeaderboards,
      overallLeaderboard,
      liveViewerCount,
      isMuted,
      mutes: actor.role !== 'student' ? mutes : [],
      attendance: attendanceRoster,
      materials,
    });
  });

  // ---- Student Attendance Heartbeat & Leave ----
  router.post('/classes/:id/attendance/heartbeat', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role !== 'student') {
      res.json({ ok: true });
      return;
    }
    const lc = (store.read().liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorAccessCourse(actor, lc.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const record = recordStudentAttendanceHeartbeat({
      liveClassId: lc.id,
      studentId: actor.id,
      isLeaving: false,
    });
    broadcast('live_class:attendance', { liveClassId: lc.id, studentId: actor.id, status: record.status });
    res.json({ ok: true, record });
  });

  router.post('/classes/:id/attendance/leave', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role !== 'student') {
      res.json({ ok: true });
      return;
    }
    const record = recordStudentAttendanceHeartbeat({
      liveClassId: req.params.id,
      studentId: actor.id,
      isLeaving: true,
    });
    broadcast('live_class:attendance', { liveClassId: req.params.id, studentId: actor.id, status: 'left' });
    res.json({ ok: true, record });
  });

  // ---- Live Chat ----
  router.post('/classes/:id/chat', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorAccessCourse(actor, lc.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (
      actor.role === 'student' &&
      (db.liveClassMutes || []).some((m) => m.liveClassId === lc.id && m.studentId === actor.id)
    ) {
      res.status(403).json({ error: 'You are muted in this live classroom.' });
      return;
    }

    const parsed = z
      .object({
        messageText: z.string().trim().min(1).max(600),
        clientMessageId: z.string().max(80).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a message.' });
      return;
    }

    db.liveClassChatMessages = db.liveClassChatMessages || [];
    if (parsed.data.clientMessageId) {
      const existing = db.liveClassChatMessages.find(
        (m) => m.liveClassId === lc.id && m.clientMessageId === parsed.data.clientMessageId,
      );
      if (existing) {
        res.json({ message: existing });
        return;
      }
    }

    const msg: LiveClassChatMessage = {
      id: uid('msg'),
      liveClassId: lc.id,
      clientMessageId: parsed.data.clientMessageId,
      senderRole: actor.role,
      senderId: actor.id,
      senderName: actor.name,
      senderAvatarUrl: actor.avatarUrl,
      messageText: parsed.data.messageText,
      isPinned: false,
      isDeleted: false,
      createdAt: new Date().toISOString(),
    };
    db.liveClassChatMessages.push(msg);
    await store.saveNow();
    broadcast('live_class:chat', { liveClassId: lc.id, messageId: msg.id });
    res.status(201).json({ message: msg });
  });

  router.patch('/classes/:id/chat/:msgId/pin', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Only instructors or admins can pin messages.' });
      return;
    }
    const msg = (db.liveClassChatMessages || []).find(
      (m) => m.id === req.params.msgId && m.liveClassId === lc.id,
    );
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const targetPinned = !msg.isPinned;
    for (const item of db.liveClassChatMessages || []) {
      if (item.liveClassId === lc.id) item.isPinned = false;
    }
    msg.isPinned = targetPinned;
    await store.saveNow();
    broadcast('live_class:chat', { liveClassId: lc.id, messageId: msg.id, pinned: msg.isPinned });
    res.json({ message: msg });
  });

  router.delete('/classes/:id/chat/:msgId', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    const msg = (db.liveClassChatMessages || []).find(
      (m) => m.id === req.params.msgId && m.liveClassId === req.params.id,
    );
    if (!lc || !msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const canDelete =
      canActorManageClass(actor, lc) || (actor.role === 'student' && msg.senderId === actor.id);
    if (!canDelete) {
      res.status(403).json({ error: 'Cannot delete this message.' });
      return;
    }
    msg.isDeleted = true;
    msg.deletedByRole = actor.role === 'teacher' ? 'teacher' : 'admin';
    msg.deletedByName = actor.name;
    msg.deletedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('live_class:chat', { liveClassId: lc.id, messageId: msg.id, deleted: true });
    res.json({ ok: true });
  });

  // ---- Mute / Unmute Student in Classroom ----
  router.post('/classes/:id/mute', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Only instructors or admins can mute students.' });
      return;
    }
    const parsed = z
      .object({ studentId: z.string().min(1), reason: z.string().max(240).optional().default('') })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Student ID required.' });
      return;
    }
    db.liveClassMutes = db.liveClassMutes || [];
    const existing = db.liveClassMutes.find(
      (m) => m.liveClassId === lc.id && m.studentId === parsed.data.studentId,
    );
    if (!existing) {
      db.liveClassMutes.push({
        id: uid('mute'),
        liveClassId: lc.id,
        studentId: parsed.data.studentId,
        mutedByRole: actor.role === 'teacher' ? 'teacher' : 'admin',
        mutedByName: actor.name,
        reason: parsed.data.reason,
        createdAt: new Date().toISOString(),
      });
      await store.saveNow();
    }
    broadcast('live_class:chat', { liveClassId: lc.id, studentId: parsed.data.studentId });
    res.json({ ok: true });
  });

  router.delete('/classes/:id/mute/:studentId', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    db.liveClassMutes = (db.liveClassMutes || []).filter(
      (m) => !(m.liveClassId === lc.id && m.studentId === req.params.studentId),
    );
    await store.saveNow();
    broadcast('live_class:chat', { liveClassId: lc.id, studentId: req.params.studentId });
    res.json({ ok: true });
  });

  // ---- Live Polls ----
  router.post('/classes/:id/polls', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Only instructors or admins can create polls.' });
      return;
    }
    const parsed = z
      .object({
        questionText: z.string().trim().min(2).max(500),
        optionA: z.string().trim().min(1).max(200),
        optionB: z.string().trim().min(1).max(200),
        optionC: z.string().trim().min(1).max(200),
        optionD: z.string().trim().min(1).max(200),
        correctOptionIndex: z.number().int().min(0).max(3),
        positiveMarks: z.number().min(0).max(20).optional().default(2),
        negativeMarks: z.number().min(0).max(10).optional().default(0),
        timerSeconds: z.number().int().min(10).max(600).optional().default(45),
        publishImmediately: z.boolean().optional().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid poll data.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const closesAt = new Date(nowMs + parsed.data.timerSeconds * 1000).toISOString();

    const poll: LiveClassPoll = {
      id: uid('poll'),
      liveClassId: lc.id,
      questionText: parsed.data.questionText,
      optionA: parsed.data.optionA,
      optionB: parsed.data.optionB,
      optionC: parsed.data.optionC,
      optionD: parsed.data.optionD,
      correctOptionIndex: parsed.data.correctOptionIndex,
      positiveMarks: parsed.data.positiveMarks,
      negativeMarks: parsed.data.negativeMarks,
      timerSeconds: parsed.data.timerSeconds,
      status: parsed.data.publishImmediately ? 'live' : 'draft',
      ...(parsed.data.publishImmediately ? { publishedAt: nowIso, closesAt } : {}),
      createdByRole: actor.role === 'teacher' ? 'teacher' : 'admin',
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.liveClassPolls = db.liveClassPolls || [];
    db.liveClassPolls.unshift(poll);
    await store.saveNow();
    broadcast('live_class:poll', { liveClassId: lc.id, pollId: poll.id, status: poll.status });
    res.status(201).json({ poll });
  });

  router.post('/classes/:id/polls/:pollId/publish', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const poll = (db.liveClassPolls || []).find((p) => p.id === req.params.pollId && p.liveClassId === lc.id);
    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    poll.status = 'live';
    poll.publishedAt = nowIso;
    poll.closesAt = new Date(nowMs + poll.timerSeconds * 1000).toISOString();
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { liveClassId: lc.id, pollId: poll.id, status: 'live' });
    res.json({ poll });
  });

  router.post('/classes/:id/polls/:pollId/close', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const poll = (db.liveClassPolls || []).find((p) => p.id === req.params.pollId && p.liveClassId === lc.id);
    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    poll.status = 'closed';
    poll.closedAt = nowIso;
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { liveClassId: lc.id, pollId: poll.id, status: 'closed' });
    res.json({ poll });
  });

  router.post('/classes/:id/polls/:pollId/void', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorManageClass(actor, lc)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const poll = (db.liveClassPolls || []).find((p) => p.id === req.params.pollId && p.liveClassId === lc.id);
    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    const parsed = z.object({ reason: z.string().max(240).optional() }).safeParse(req.body || {});
    const nowIso = new Date().toISOString();
    poll.status = 'voided';
    poll.voidedAt = nowIso;
    poll.voidReason = parsed.success ? parsed.data.reason : undefined;
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { liveClassId: lc.id, pollId: poll.id, status: 'voided' });
    res.json({ poll });
  });

  router.post('/classes/:id/polls/:pollId/respond', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role !== 'student') {
      res.status(403).json({ error: 'Only students submit poll responses.' });
      return;
    }
    const db = store.read();
    const lc = (db.liveClasses || []).find((c) => c.id === req.params.id);
    if (!lc || !canActorAccessCourse(actor, lc.courseId)) {
      res.status(403).json({ error: 'Course enrollment required.' });
      return;
    }
    sweepExpiredLivePolls(lc.id, broadcast);

    const poll = (db.liveClassPolls || []).find((p) => p.id === req.params.pollId && p.liveClassId === lc.id);
    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    if (poll.status !== 'live') {
      res.status(400).json({ error: 'This poll is closed for responses.' });
      return;
    }

    const parsed = z.object({ selectedOptionIndex: z.number().int().min(0).max(3) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid option (A-D).' });
      return;
    }

    db.liveClassPollResponses = db.liveClassPollResponses || [];
    const existing = db.liveClassPollResponses.find(
      (r) => r.pollId === poll.id && r.studentId === actor.id,
    );
    if (existing) {
      res.status(409).json({ error: 'You have already submitted an answer for this poll.', response: existing });
      return;
    }

    const nowMs = Date.now();
    const pubMs = poll.publishedAt ? new Date(poll.publishedAt).getTime() : nowMs;
    const responseTimeMs = Math.max(100, nowMs - (Number.isFinite(pubMs) ? pubMs : nowMs));
    const isCorrect = parsed.data.selectedOptionIndex === poll.correctOptionIndex;
    const marksAwarded = isCorrect ? poll.positiveMarks : -poll.negativeMarks;

    const response = {
      id: uid('presp'),
      pollId: poll.id,
      liveClassId: lc.id,
      studentId: actor.id,
      selectedOptionIndex: parsed.data.selectedOptionIndex,
      isCorrect,
      marksAwarded,
      responseTimeMs,
      submittedAt: new Date(nowMs).toISOString(),
    };

    db.liveClassPollResponses.push(response);
    await store.saveNow();
    broadcast('live_class:poll', { liveClassId: lc.id, pollId: poll.id, responseSubmitted: true });
    res.status(201).json({ response });
  });

  // ---- Study Materials (Upload / Presign / View / Delete) ----
  router.get('/materials', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const courseFilter = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
    const materials = (db.studyMaterials || []).filter((m) => {
      if (courseFilter && m.courseId !== courseFilter) return false;
      return canActorAccessCourse(actor, m.courseId);
    });
    const { limit, offset, paginated } = parsePagination(req.query);
    const total = materials.length;
    const sliced = paginated ? materials.slice(offset, offset + limit) : materials;
    res.json({
      materials: sliced,
      pagination: {
        total,
        limit: paginated ? limit : total,
        offset: paginated ? offset : 0,
        hasMore: paginated ? offset + sliced.length < total : false,
      },
    });
  });

  router.post('/materials/presign-upload', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Only teachers or admins can upload study materials.' });
      return;
    }
    const schema = z.object({
      chapterId: z.string().min(1),
      filename: z.string().trim().min(1).max(160),
      contentType: z.enum(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']),
      sizeBytes: z.number().int().min(1).max(100 * 1024 * 1024).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload request.' });
      return;
    }
    const db = store.read();
    const chapter = db.chapters.find((ch) => ch.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, subject.courseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }
    res.status(503).json({
      error: 'Direct cloud upload URLs are served by the Cloudflare Worker using R2.',
    });
  });

  router.post('/materials', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Only teachers or admins can upload study materials.' });
      return;
    }
    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().trim().min(2).max(160),
      description: z.string().max(1000).optional().default(''),
      materialType: z.enum(['pdf', 'note', 'link', 'image']).optional().default('pdf'),
      externalUrl: z.string().url().optional().or(z.literal('')),
      s3Key: z.string().trim().max(500).optional(),
      originalFilename: z.string().max(160).optional(),
      mimeType: z.string().max(120).optional(),
      sizeBytes: z.number().int().min(0).max(200 * 1024 * 1024).optional(),
      file: z
        .object({
          dataUrl: z.string().min(10),
          originalFilename: z.string().max(160).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid material payload.' });
      return;
    }

    const db = store.read();
    const chapter = db.chapters.find((ch) => ch.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, subject.courseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }

    let attachmentId: string | undefined;
    let s3Key: string | undefined;
    let originalFilename: string | undefined = parsed.data.originalFilename;
    let mimeType: string | undefined = parsed.data.mimeType;
    let sizeBytes: number | undefined = parsed.data.sizeBytes;

    if (parsed.data.file) {
      const saved = await savePrivateAttachment({
        dataUrl: parsed.data.file.dataUrl,
        scope: 'study_material',
        ownerKey: `${actor.role}:${actor.id}`,
        courseId: subject.courseId,
        originalFilename: parsed.data.file.originalFilename,
      });
      if (!saved.ok) {
        res.status(saved.status).json({ error: saved.error });
        return;
      }
      attachmentId = saved.attachment.id;
      originalFilename = saved.attachment.originalFilename;
      mimeType = saved.attachment.mimeType;
      sizeBytes = saved.attachment.sizeBytes;
    }

    const extUrl = parsed.data.externalUrl || undefined;
    const isDriveLink = Boolean(extUrl && /^https?:\/\/(drive|docs)\.google\.com\//i.test(extUrl));
    const sourceType: StudyMaterial['sourceType'] = attachmentId
      ? 'upload'
      : isDriveLink
        ? 'google_drive'
        : 'external_link';

    const material: StudyMaterial = {
      id: uid('mat'),
      courseId: subject.courseId,
      subjectId: subject.id,
      chapterId: chapter.id,
      title: parsed.data.title,
      description: parsed.data.description,
      materialType: parsed.data.materialType,
      sourceType,
      s3Key,
      attachmentId,
      externalUrl: extUrl,
      originalFilename,
      mimeType,
      sizeBytes,
      uploadedByRole: actor.role === 'teacher' ? 'teacher' : 'admin',
      uploadedById: actor.id,
      uploadedByName: actor.name,
      createdAt: new Date().toISOString(),
    };

    db.studyMaterials = db.studyMaterials || [];
    db.studyMaterials.unshift(material);
    await store.saveNow();
    broadcast('material:updated', { materialId: material.id, courseId: material.courseId });
    res.status(201).json({ material });
  });

  router.get('/materials/:id/view', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const mat = (store.read().studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat) {
      res.status(404).json({ error: 'Study material not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, mat.courseId)) {
      res.status(403).json({ error: 'Enrollment or assignment required to view this document.' });
      return;
    }

    if (mat.attachmentId) {
      const rec = await getPrivateAttachment(mat.attachmentId);
      if (rec) {
        const safeName = rec.originalFilename.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', rec.mimeType);
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(rec.buffer);
        return;
      }
    }

    if (mat.externalUrl && /^https?:\/\//i.test(mat.externalUrl)) {
      res.redirect(mat.externalUrl);
      return;
    }

    res.status(404).json({ error: 'Document file is unavailable.' });
  });

  router.delete('/materials/:id', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const mat = (db.studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat) {
      res.status(404).json({ error: 'Study material not found.' });
      return;
    }
    if (actor.role === 'student' || !canActorAccessCourse(actor, mat.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (mat.attachmentId) await deletePrivateAttachment(mat.attachmentId);
    db.studyMaterials = (db.studyMaterials || []).filter((m) => m.id !== mat.id);
    await store.saveNow();
    broadcast('material:updated', { materialId: mat.id, deleted: true });
    res.json({ ok: true });
  });

  // ---- Recorded Videos (Manage + Stream Playback Resolution) ----
  router.get('/recordings', (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const courseFilter = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
    const recordings = (db.recordedVideos || [])
      .filter((rv) => {
        if (courseFilter && rv.courseId !== courseFilter) return false;
        if (!canActorAccessCourse(actor, rv.courseId)) return false;
        if (actor.role === 'student' && !rv.isPublished) return false;
        return true;
      })
      .sort((a, b) => (b.classStartedAt || b.createdAt).localeCompare(a.classStartedAt || a.createdAt));

    const { limit, offset, paginated } = parsePagination(req.query);
    const total = recordings.length;
    const sliced = paginated ? recordings.slice(offset, offset + limit) : recordings;

    res.json({
      recordings: sliced,
      pagination: {
        total,
        limit: paginated ? limit : total,
        offset: paginated ? offset : 0,
        hasMore: paginated ? offset + sliced.length < total : false,
      },
    });
  });

  router.post('/recordings/presign-upload', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Only instructors or admins can upload recorded videos.' });
      return;
    }
    const schema = z.object({
      chapterId: z.string().min(1),
      filename: z.string().trim().min(1).max(160),
      contentType: z.enum(['video/mp4', 'application/vnd.apple.mpegurl', 'application/x-mpegURL']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video upload request.' });
      return;
    }
    const db = store.read();
    const chapter = db.chapters.find((ch) => ch.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, subject.courseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }
    res.status(503).json({
      error: 'Direct video uploads are handled by Cloudflare Stream in production.',
    });
  });

  router.post('/recordings', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    if (actor.role === 'student') {
      res.status(403).json({ error: 'Only instructors or admins can publish recorded videos.' });
      return;
    }
    const schema = z.object({
      chapterId: z.string().min(1),
      liveClassId: z.string().optional().nullable(),
      title: z.string().trim().min(2).max(180),
      thumbnailUrl: z.string().optional().default(''),
      videoProvider: z
        .enum(['youtube', 'vimeo', 'bunny', 'google_drive', 'aws_ivs', 'aws_s3', 'direct_hls', 'direct_mp4', 'custom_embed'])
        .optional()
        .default('direct_mp4'),
      videoUrl: z.string().trim().optional().default(''),
      s3Key: z.string().trim().optional(),
      isPublished: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video payload.' });
      return;
    }

    const db = store.read();
    const chapter = db.chapters.find((ch) => ch.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, subject.courseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }

    const thumbRes = await persistDataUrlIfNeeded(parsed.data.thumbnailUrl, 'course_thumbnail', actor.name);
    if (!thumbRes.ok) {
      res.status(thumbRes.status).json({ error: thumbRes.error });
      return;
    }

    const nowIso = new Date().toISOString();
    const recording: RecordedVideo = {
      id: uid('vid'),
      liveClassId: parsed.data.liveClassId || null,
      courseId: subject.courseId,
      subjectId: subject.id,
      chapterId: chapter.id,
      title: parsed.data.title,
      thumbnailUrl: thumbRes.url,
      videoProvider: parsed.data.videoProvider,
      videoUrl: parsed.data.videoUrl,
      s3Key: parsed.data.s3Key || undefined,
      classStartedAt: nowIso,
      isPublished: parsed.data.isPublished,
      isPrimary: true,
      allowDuplicateOverride: false,
      createdByRole: actor.role === 'teacher' ? 'teacher' : 'admin',
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.recordedVideos = db.recordedVideos || [];
    db.recordedVideos.unshift(recording);
    await store.saveNow();
    broadcast('recording:updated', { recordingId: recording.id, courseId: recording.courseId });
    res.status(201).json({ recording });
  });

  router.delete('/recordings/:id', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const db = store.read();
    const rv = (db.recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rv) {
      res.status(404).json({ error: 'Recording not found.' });
      return;
    }
    if (actor.role === 'student' || !canActorAccessCourse(actor, rv.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    db.recordedVideos = (db.recordedVideos || []).filter((v) => v.id !== rv.id);
    await store.saveNow();
    broadcast('recording:updated', { recordingId: rv.id, deleted: true });
    res.json({ ok: true });
  });

  router.get('/recordings/:id/playback', async (req: AuthedRequest, res) => {
    const actor = actorOf(req);
    const rv = (store.read().recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rv) {
      res.status(404).json({ error: 'Recorded lecture not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, rv.courseId)) {
      res.status(403).json({ error: 'Enrollment or assignment required to watch this lecture.' });
      return;
    }
    if (actor.role === 'student' && !rv.isPublished) {
      res.status(404).json({ error: 'This recording is not published yet.' });
      return;
    }

    const resolvedUrl = rv.videoUrl || '';
    const deliveryMode: 'external' = 'external';

    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      id: rv.id,
      title: rv.title,
      videoProvider: rv.videoProvider,
      playbackUrl: resolvedUrl,
      deliveryMode,
      thumbnailUrl: rv.thumbnailUrl,
      classStartedAt: rv.classStartedAt,
      classEndedAt: rv.classEndedAt,
    });
  });

  return router;
}
