import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { store, uid } from '../store.ts';
import { verifyToken } from '../security.ts';
import { extractAdminTokenFromRequest, verifyCookieMutationOrigin } from '../authCookies.ts';
import {
  extractTeacherTokenFromRequest,
  verifyTeacherOwnsChapter,
  verifyTeacherOwnsCourse,
} from '../teacherAuth.ts';
import { deletePrivateAttachment, getPrivateAttachment, savePrivateAttachment } from '../mediaStore.ts';
import path from 'node:path';
import {
  createAwsS3PresignedUrl,
  deleteAwsS3ObjectSafely,
  getAwsS3ConfigStatus,
  getAwsS3ObjectBuffer,
  headAwsS3Object,
  isAwsS3Configured,
  listAwsIvsS3Recordings,
  putAwsS3Object,
} from '../awsS3.ts';
import {
  buildAwsIvsPlaybackUrl,
  createAwsIvsChannel,
  deleteAwsIvsChannelSafely,
  ensureAwsIvsChannelRecordingAttached,
  generateAwsIvsPlaybackToken,
  getAwsIvsConfigStatus,
  getAwsIvsStreamStatus,
  isAwsIvsConfigured,
  isAwsIvsPlaybackAuthConfigured,
} from '../awsIvs.ts';
import {
  computeLiveAttendanceSummary,
  enrichLiveClassSummary,
  getOverallClassLeaderboardPayload,
  getVisibleChatMessages,
  markAllStudentsLeftOnClassEnd,
  recordStudentAttendanceJoin,
  sanitizeRecordingForStudent,
  scheduleAwsIvsAutoRecordingSync,
  serializePollForHost,
  serializePollForStudent,
  sweepExpiredLivePolls,
  syncAwsIvsAutoRecordingForClass,
} from '../liveClassService.ts';
import {
  buildS3ObjectKey,
  canActorStartLiveClass,
  computePollScore,
  extractAwsIvsChannelIdFromArn,
  parseRecordedVideoInput,
  sanitizeS3ObjectKey,
} from '../../src/utils/liveClassroom.ts';
import type {
  LiveClass,
  LiveClassChatMessage,
  LiveClassPoll,
  LiveClassPollResponse,
  RecordedVideo,
  StudyMaterial,
} from '../../src/shared/types.ts';

type Actor =
  | { role: 'admin'; id: string; name: string; avatarUrl: string }
  | { role: 'teacher'; id: string; name: string; avatarUrl: string }
  | { role: 'student'; id: string; name: string; avatarUrl: string };

function resolveRequestActor(req: Request): { actor: Actor | null; error?: string; status?: number } {
  // Check explicit x-actor-role hint only for disambiguation when both cookies/headers exist;
  // NEVER trust it without verifying the corresponding cryptographically signed token!
  const headerRole = String(req.headers['x-portal-role'] || '').toLowerCase();

  const tryAdmin = (): Actor | null => {
    const { token, viaCookie } = extractAdminTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'admin') return null;
    if (viaCookie && !verifyCookieMutationOrigin(req)) return null;
    const admin = store.read().admin;
    return {
      role: 'admin',
      id: payload.sub || admin?.id || 'admin',
      name: admin?.name || 'Admin',
      avatarUrl: admin?.avatarUrl || '',
    };
  };

  const tryTeacher = (): Actor | null => {
    const { token, viaCookie } = extractTeacherTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'teacher') return null;
    if (viaCookie && !verifyCookieMutationOrigin(req)) return null;
    const teacher = (store.read().teachers || []).find((t) => t.id === payload.sub);
    if (!teacher || !teacher.isActive || teacher.mustChangePassword) return null;
    return {
      role: 'teacher',
      id: teacher.id,
      name: teacher.fullName,
      avatarUrl: teacher.avatarUrl || '',
    };
  };

  const tryStudent = (): Actor | null => {
    const auth = req.headers.authorization;
    const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
    // Also support short-lived query token for inline PDF/iframe viewing if needed
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : undefined;
    const payload = verifyToken(bearer || queryToken);
    if (!payload || payload.role !== 'student') return null;
    const student = store.read().students.find((s) => s.id === payload.sub);
    if (!student || student.status === 'blocked') return null;
    return {
      role: 'student',
      id: student.id,
      name: student.name || 'Student',
      avatarUrl: student.avatarUrl || '',
    };
  };

  const order: Array<() => Actor | null> =
    headerRole === 'student'
      ? [tryStudent, tryTeacher, tryAdmin]
      : headerRole === 'teacher'
        ? [tryTeacher, tryAdmin, tryStudent]
        : [tryAdmin, tryTeacher, tryStudent];

  for (const fn of order) {
    const found = fn();
    if (found) return { actor: found };
  }
  return { actor: null, status: 401, error: 'Authentication required.' };
}

function isHostActor(actor: Actor): boolean {
  return actor.role === 'admin' || actor.role === 'teacher';
}

function canActorAccessCourse(actor: Actor, courseId: string): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'teacher') return verifyTeacherOwnsCourse(actor.id, courseId);
  return store.hasActiveEnrollment(actor.id, courseId);
}

function buildScheduledAtIso(scheduledDate: string, scheduledTime: string): string {
  // Store scheduled time in IST (+05:30) matching Adyansh Academy's Asia/Kolkata timezone
  const parsed = new Date(`${scheduledDate}T${scheduledTime}:00+05:30`);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return new Date().toISOString();
}

export function createClassroomRouter(broadcast: (event: string, payload?: unknown) => void) {
  const router = Router();

  const requireActor = (req: Request, res: Response): Actor | null => {
    const { actor, error, status } = resolveRequestActor(req);
    if (!actor) {
      res.status(status || 401).json({ error: error || 'Authentication required.' });
      return null;
    }
    return actor;
  };

  // ---- Safe Non-Secret AWS Integration Readiness Status ----
  router.get('/config-status', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    if (!isHostActor(actor)) {
      res.status(403).json({ error: 'Host access required.' });
      return;
    }
    res.json({
      awsS3: getAwsS3ConfigStatus(),
      awsIvs: getAwsIvsConfigStatus(),
    });
  });

  // ---- AWS S3 Direct Upload Presigning (Host-only, scoped to pdfs/ or videos/) ----
  router.post('/s3/presign-upload', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can upload files.' });
      return;
    }
    if (!isAwsS3Configured()) {
      res.status(503).json({
        error: getAwsS3ConfigStatus().detail,
        code: 'AWS_S3_NOT_CONFIGURED',
      });
      return;
    }
    const schema = z.object({
      kind: z.enum(['pdf', 'video']),
      courseId: z.string().min(1),
      chapterId: z.string().min(1),
      filename: z.string().trim().min(1).max(180),
      contentType: z.string().trim().min(3).max(120),
      sizeBytes: z.number().int().positive(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload request.' });
      return;
    }
    const d = parsed.data;
    const db = store.read();
    const chapter = db.chapters.find((c) => c.id === d.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject || subject.courseId !== d.courseId) {
      res.status(400).json({ error: 'Selected course and chapter do not match.' });
      return;
    }
    if (!canActorAccessCourse(actor, d.courseId)) {
      res.status(403).json({ error: 'Access denied to this course.' });
      return;
    }

    const lowerType = d.contentType.toLowerCase();
    const lowerName = d.filename.toLowerCase();
    if (d.kind === 'pdf') {
      const maxPdf = 50 * 1024 * 1024;
      if (d.sizeBytes > maxPdf) {
        res.status(413).json({ error: 'PDF size must be 50 MB or less.' });
        return;
      }
      if (!lowerType.includes('pdf') && !lowerName.endsWith('.pdf')) {
        res.status(400).json({ error: 'Only PDF files (.pdf) are allowed here.' });
        return;
      }
    } else {
      const maxVideo = 4 * 1024 * 1024 * 1024;
      if (d.sizeBytes > maxVideo) {
        res.status(413).json({ error: 'Video file must be 4 GB or less.' });
        return;
      }
      const allowedVideo =
        lowerType === 'video/mp4' ||
        lowerType === 'video/webm' ||
        lowerType === 'video/quicktime' ||
        lowerName.endsWith('.mp4') ||
        lowerName.endsWith('.webm') ||
        lowerName.endsWith('.mov');
      if (!allowedVideo) {
        res.status(400).json({ error: 'Only MP4, WebM, or MOV video files are supported for AWS S3 upload.' });
        return;
      }
    }

    const objectKey = buildS3ObjectKey({
      folder: d.kind === 'pdf' ? 'pdfs' : 'videos',
      courseId: d.courseId,
      chapterId: d.chapterId,
      id: uid(d.kind === 'pdf' ? 'pdf' : 'vid'),
      filename: d.filename,
    });

    const uploadUrl = await createAwsS3PresignedUrl({
      method: 'PUT',
      key: objectKey,
      contentType: d.contentType,
      expiresInSeconds: 3600,
    });
    res.json({
      uploadUrl,
      objectKey,
      expiresInSeconds: 3600,
    });
  });

  // ---- Live Classes CRUD & Lifecycle ----
  router.get('/classes', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    sweepExpiredLivePolls(undefined, broadcast);

    const courseIdFilter = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
    const chapterIdFilter = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const db = store.read();
    let list = (db.liveClasses || []).slice();

    if (courseIdFilter) list = list.filter((c) => c.courseId === courseIdFilter);
    if (chapterIdFilter) list = list.filter((c) => c.chapterId === chapterIdFilter);
    if (statusFilter) list = list.filter((c) => c.liveStatus === statusFilter);

    if (actor.role === 'teacher') {
      list = list.filter((c) => verifyTeacherOwnsCourse(actor.id, c.courseId));
    } else if (actor.role === 'student') {
      store.purgeExpiredEnrollments(actor.id);
      list = list.filter(
        (c) =>
          c.publishStatus === 'published' &&
          c.liveStatus !== 'cancelled' &&
          store.hasActiveEnrollment(actor.id, c.courseId),
      );
    }

    // Live classes first, then upcoming scheduled, then ended
    const rank = (s: LiveClass['liveStatus']) => (s === 'live' ? 0 : s === 'scheduled' ? 1 : s === 'ended' ? 2 : 3);
    list.sort((a, b) => {
      const rDiff = rank(a.liveStatus) - rank(b.liveStatus);
      if (rDiff !== 0) return rDiff;
      return b.scheduledAt.localeCompare(a.scheduledAt);
    });

    const isHost = isHostActor(actor);
    res.json({
      classes: list.map((cls) => ({
        ...enrichLiveClassSummary(cls, isHost),
        canStart: isHost
          ? canActorStartLiveClass(cls, {
              role: actor.role === 'admin' ? 'admin' : 'teacher',
              id: actor.id,
              ownsCourse: canActorAccessCourse(actor, cls.courseId),
            })
          : false,
      })),
      awsIvs: isHost
        ? getAwsIvsConfigStatus()
        : {
            configured: getAwsIvsConfigStatus().configured,
            playbackAuthConfigured: isAwsIvsPlaybackAuthConfigured(),
          },
    });
  });

  router.post('/classes', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teachers can create live classes.' });
      return;
    }

    const schema = z.object({
      courseId: z.string().min(1),
      subjectId: z.string().min(1),
      chapterId: z.string().min(1),
      title: z.string().trim().min(2).max(160),
      description: z.string().max(2000).optional().default(''),
      thumbnailUrl: z.string().max(500).optional().default(''),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
      scheduledTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM time format.'),
      publishStatus: z.enum(['draft', 'published']).optional().default('published'),
      teacherId: z.string().optional(),
      allowOtherTeachersStart: z.boolean().optional().default(false),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid live class details.' });
      return;
    }
    const d = parsed.data;
    const db = store.read();

    const course = db.courses.find((c) => c.id === d.courseId);
    const subject = db.subjects.find((s) => s.id === d.subjectId && s.courseId === d.courseId);
    const chapter = db.chapters.find((c) => c.id === d.chapterId && c.subjectId === d.subjectId);
    if (!course || !subject || !chapter) {
      res.status(400).json({ error: 'Selected course, subject, or chapter does not match.' });
      return;
    }

    if (actor.role === 'teacher' && !verifyTeacherOwnsCourse(actor.id, course.id)) {
      res.status(403).json({ error: 'You are not authorised to create classes in this course.' });
      return;
    }

    if (!isAwsIvsConfigured()) {
      res.status(503).json({
        error: getAwsIvsConfigStatus().detail,
        code: 'AWS_IVS_NOT_CONFIGURED',
      });
      return;
    }
    const provisioned = await createAwsIvsChannel(`${course.name}: ${d.title}`);
    if (!provisioned.ok || !provisioned.channel) {
      res.status(502).json({
        error: provisioned.error || 'Could not provision AWS IVS live channel.',
      });
      return;
    }
    const ivsChannel = provisioned.channel;

    const nowIso = new Date().toISOString();
    const classId = uid('live');
    const assignedTeacherId =
      actor.role === 'teacher'
        ? actor.id
        : d.teacherId && (db.teachers || []).some((t) => t.id === d.teacherId)
          ? d.teacherId
          : undefined;

    const newClass: LiveClass = {
      id: classId,
      courseId: course.id,
      subjectId: subject.id,
      chapterId: chapter.id,
      title: d.title,
      description: d.description,
      thumbnailUrl: d.thumbnailUrl,
      scheduledDate: d.scheduledDate,
      scheduledTime: d.scheduledTime,
      scheduledAt: buildScheduledAtIso(d.scheduledDate, d.scheduledTime),
      publishStatus: d.publishStatus,
      liveStatus: 'scheduled',
      streamProvider: 'aws_ivs',
      awsIvsChannelArn: ivsChannel.channelArn,
      awsIvsIngestEndpoint: ivsChannel.ingestEndpoint,
      awsIvsStreamKey: ivsChannel.streamKey,
      awsIvsPlaybackUrl: ivsChannel.playbackUrl,
      createdByRole: actor.role === 'admin' ? 'admin' : 'teacher',
      createdById: actor.id,
      createdByName: actor.name,
      teacherId: assignedTeacherId,
      allowOtherTeachersStart: actor.role === 'admin' ? Boolean(d.allowOtherTeachersStart) : false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.liveClasses = db.liveClasses || [];
    db.liveClasses.unshift(newClass);
    store.addAudit(actor.name, 'Live Class Created', 'live_class', newClass.id, `Scheduled "${newClass.title}" in ${course.name}`);
    await store.saveNow();
    broadcast('live_class:updated', { classId: newClass.id, courseId: newClass.courseId });
    res.status(201).json({ liveClass: enrichLiveClassSummary(newClass, true) });
  });

  router.patch('/classes/:classId', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (actor.role === 'teacher') {
      if (!verifyTeacherOwnsCourse(actor.id, cls.courseId)) {
        res.status(403).json({ error: 'Access denied to this live class.' });
        return;
      }
      if (cls.createdByRole !== 'teacher' || cls.createdById !== actor.id) {
        if (!cls.allowOtherTeachersStart) {
          res.status(403).json({ error: 'Only the class creator or Admin can edit this class.' });
          return;
        }
      }
    }

    const schema = z.object({
      title: z.string().trim().min(2).max(160).optional(),
      description: z.string().max(2000).optional(),
      thumbnailUrl: z.string().max(500).optional(),
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      scheduledTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      publishStatus: z.enum(['draft', 'published']).optional(),
      allowOtherTeachersStart: z.boolean().optional(),
      liveStatus: z.enum(['scheduled', 'cancelled']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }
    const d = parsed.data;
    if (d.title !== undefined) cls.title = d.title;
    if (d.description !== undefined) cls.description = d.description;
    if (d.thumbnailUrl !== undefined) cls.thumbnailUrl = d.thumbnailUrl;
    if (d.scheduledDate !== undefined) cls.scheduledDate = d.scheduledDate;
    if (d.scheduledTime !== undefined) cls.scheduledTime = d.scheduledTime;
    if (d.scheduledDate !== undefined || d.scheduledTime !== undefined) {
      cls.scheduledAt = buildScheduledAtIso(cls.scheduledDate, cls.scheduledTime);
    }
    if (d.publishStatus !== undefined) cls.publishStatus = d.publishStatus;
    if (d.liveStatus !== undefined && cls.liveStatus !== 'live' && cls.liveStatus !== 'ended') {
      cls.liveStatus = d.liveStatus;
    }
    if (actor.role === 'admin' && d.allowOtherTeachersStart !== undefined) {
      cls.allowOtherTeachersStart = d.allowOtherTeachersStart;
    }
    cls.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('live_class:updated', { classId: cls.id, courseId: cls.courseId });
    res.json({ liveClass: enrichLiveClassSummary(cls, true) });
  });

  router.delete('/classes/:classId', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (actor.role === 'teacher' && (cls.createdById !== actor.id || !verifyTeacherOwnsCourse(actor.id, cls.courseId))) {
      res.status(403).json({ error: 'Only Admin or the teacher who created this class can delete it.' });
      return;
    }
    if (cls.liveStatus === 'live') {
      res.status(409).json({ error: 'End the active live class before deleting it.' });
      return;
    }
    const classRecordings = (db.recordedVideos || []).filter((v) => v.liveClassId === cls.id);
    for (const rv of classRecordings) {
      if (rv.videoProvider === 'aws_s3' && rv.s3Key) {
        await deleteAwsS3ObjectSafely(rv.s3Key);
      }
    }
    if (cls.awsIvsChannelArn) {
      await deleteAwsIvsChannelSafely(cls.awsIvsChannelArn);
    }
    db.liveClasses = (db.liveClasses || []).filter((c) => c.id !== cls.id);
    db.liveClassAttendance = (db.liveClassAttendance || []).filter((a) => a.liveClassId !== cls.id);
    db.liveClassChatMessages = (db.liveClassChatMessages || []).filter((m) => m.liveClassId !== cls.id);
    db.liveClassMutes = (db.liveClassMutes || []).filter((m) => m.liveClassId !== cls.id);
    db.liveClassPolls = (db.liveClassPolls || []).filter((p) => p.liveClassId !== cls.id);
    db.liveClassPollResponses = (db.liveClassPollResponses || []).filter((r) => r.liveClassId !== cls.id);
    db.recordedVideos = (db.recordedVideos || []).filter((v) => v.liveClassId !== cls.id);
    await store.saveNow();
    broadcast('live_class:updated', { classId: cls.id, courseId: cls.courseId, deleted: true });
    res.json({ ok: true });
  });

  // Start a live class (no duration limit; stays active until manually ended)
  router.post('/classes/:classId/start', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only authorised Admin or Teacher can start a live class.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    const allowed = canActorStartLiveClass(cls, {
      role: actor.role === 'admin' ? 'admin' : 'teacher',
      id: actor.id,
      ownsCourse: canActorAccessCourse(actor, cls.courseId),
    });
    if (!allowed) {
      res.status(403).json({
        error:
          cls.liveStatus === 'ended'
            ? 'This live class has already ended.'
            : 'You are not authorised to start another teacher’s live class unless Admin enables permission.',
      });
      return;
    }
    // Auto-provision AWS IVS channel on start if configured and missing,
    // and ensure S3 RecordingConfiguration is attached for automatic live recording
    if (!cls.awsIvsChannelArn && isAwsIvsConfigured()) {
      const provisioned = await createAwsIvsChannel(cls.title);
      if (provisioned.ok && provisioned.channel) {
        cls.streamProvider = 'aws_ivs';
        cls.awsIvsChannelArn = provisioned.channel.channelArn;
        cls.awsIvsIngestEndpoint = provisioned.channel.ingestEndpoint;
        cls.awsIvsStreamKey = provisioned.channel.streamKey;
        cls.awsIvsPlaybackUrl = provisioned.channel.playbackUrl;
      }
    } else if (cls.awsIvsChannelArn && isAwsIvsConfigured()) {
      await ensureAwsIvsChannelRecordingAttached(cls.awsIvsChannelArn);
    }
    if (cls.liveStatus !== 'live') {
      const nowIso = new Date().toISOString();
      cls.liveStatus = 'live';
      cls.publishStatus = 'published';
      cls.startedAt = cls.startedAt || nowIso;
      cls.startedByRole = actor.role === 'admin' ? 'admin' : 'teacher';
      cls.startedById = actor.id;
      cls.updatedAt = nowIso;
      store.addAudit(actor.name, 'Live Class Started', 'live_class', cls.id, `Started "${cls.title}"`);
      await store.saveNow();
      broadcast('live_class:updated', { classId: cls.id, courseId: cls.courseId, liveStatus: 'live' });
    }
    res.json({ liveClass: enrichLiveClassSummary(cls, true) });
  });

  // Manually end a live class (saves exact endedAt for automatic recording timestamping)
  router.post('/classes/:classId/end', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required to end a live class.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (actor.role === 'teacher' && !verifyTeacherOwnsCourse(actor.id, cls.courseId)) {
      res.status(403).json({ error: 'Access denied to this live class.' });
      return;
    }
    if (actor.role === 'teacher' && cls.createdByRole === 'teacher' && cls.createdById !== actor.id && !cls.allowOtherTeachersStart) {
      res.status(403).json({ error: 'Only Admin or the assigned creator can end this live class.' });
      return;
    }

    const nowIso = new Date().toISOString();
    cls.liveStatus = 'ended';
    cls.startedAt = cls.startedAt || nowIso;
    cls.endedAt = nowIso;
    cls.endedByRole = actor.role === 'admin' ? 'admin' : 'teacher';
    cls.endedById = actor.id;
    cls.updatedAt = nowIso;

    // Close any open polls cleanly on class end
    for (const poll of db.liveClassPolls || []) {
      if (poll.liveClassId === cls.id && poll.status === 'live') {
        poll.status = 'closed';
        poll.closedAt = nowIso;
        poll.updatedAt = nowIso;
      }
    }
    markAllStudentsLeftOnClassEnd(cls.id);

    store.addAudit(actor.name, 'Live Class Ended', 'live_class', cls.id, `Manually ended "${cls.title}"`);
    await store.saveNow();

    // Automatically capture & link the AWS IVS recording written to AWS S3
    scheduleAwsIvsAutoRecordingSync(cls.id, broadcast);

    broadcast('live_class:updated', { classId: cls.id, courseId: cls.courseId, liveStatus: 'ended' });
    broadcast('live_class:attendance', { classId: cls.id });
    res.json({ liveClass: enrichLiveClassSummary(cls, true) });
  });

  // Full dedicated classroom room state
  router.get('/classes/:classId', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Active course enrollment or teaching permission required.' });
      return;
    }
    if (actor.role === 'student' && (cls.publishStatus !== 'published' || cls.liveStatus === 'cancelled')) {
      res.status(403).json({ error: 'This live class is not available.' });
      return;
    }
    sweepExpiredLivePolls(cls.id, broadcast);

    const polls = (db.liveClassPolls || [])
      .filter((p) => p.liveClassId === cls.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const isHost = isHostActor(actor);
    const visiblePolls = isHost
      ? polls.map(serializePollForHost)
      : polls
          .filter((p) => p.status === 'live' || p.status === 'closed')
          .map((p) => serializePollForStudent(p, actor.id));

    const mutedStudentIds = (db.liveClassMutes || [])
      .filter((m) => m.liveClassId === cls.id)
      .map((m) => m.studentId);

    if (cls.liveStatus === 'ended' && cls.awsIvsChannelArn) {
      await syncAwsIvsAutoRecordingForClass(cls.id, broadcast);
    }

    const recordings = (db.recordedVideos || [])
      .filter((v) => v.liveClassId === cls.id && (isHost || v.isPublished))
      .map((v) => (isHost ? v : sanitizeRecordingForStudent(v)));

    let ivsStreamState: { connected: boolean; state: string } | undefined;
    if (cls.awsIvsChannelArn && cls.liveStatus === 'live') {
      ivsStreamState = await getAwsIvsStreamStatus(cls.awsIvsChannelArn);
    }

    res.json({
      liveClass: enrichLiveClassSummary(cls, isHost),
      role: actor.role,
      actorId: actor.id,
      awsIvsStatus: isHost
        ? getAwsIvsConfigStatus()
        : {
            configured: getAwsIvsConfigStatus().configured,
            playbackAuthConfigured: isAwsIvsPlaybackAuthConfigured(),
          },
      ivsStreamState,
      chatMessages: getVisibleChatMessages(cls.id, isHost),
      mutedStudentIds: isHost ? mutedStudentIds : undefined,
      isMuted: actor.role === 'student' ? mutedStudentIds.includes(actor.id) : false,
      polls: visiblePolls,
      overallLeaderboard: getOverallClassLeaderboardPayload(cls.id),
      recordings,
      serverTimeMs: Date.now(),
    });
  });

  // ---- AWS IVS Playback & Host Broadcast Credentials ----
  router.post('/classes/:classId/token', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls) {
      res.status(404).json({ error: 'Live class not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'You do not have access to join this live class.' });
      return;
    }
    if (actor.role === 'student') {
      if (cls.publishStatus !== 'published' || cls.liveStatus !== 'live') {
        res.status(409).json({
          error:
            cls.liveStatus === 'ended'
              ? 'This live class has ended.'
              : 'This live class has not started yet.',
        });
        return;
      }
      recordStudentAttendanceJoin(cls.id, actor.id);
      store.save();
      broadcast('live_class:attendance', { classId: cls.id });
    } else if (actor.role === 'teacher' && cls.liveStatus === 'scheduled') {
      const canStart = canActorStartLiveClass(cls, {
        role: 'teacher',
        id: actor.id,
        ownsCourse: true,
      });
      if (!canStart) {
        res.status(403).json({ error: 'You cannot join/start another teacher’s scheduled class before it starts.' });
        return;
      }
    }

    if (!cls.awsIvsChannelArn || !cls.awsIvsPlaybackUrl) {
      if (isAwsIvsConfigured()) {
        const provisioned = await createAwsIvsChannel(cls.title);
        if (provisioned.ok && provisioned.channel) {
          cls.streamProvider = 'aws_ivs';
          cls.awsIvsChannelArn = provisioned.channel.channelArn;
          cls.awsIvsIngestEndpoint = provisioned.channel.ingestEndpoint;
          cls.awsIvsStreamKey = provisioned.channel.streamKey;
          cls.awsIvsPlaybackUrl = provisioned.channel.playbackUrl;
          await store.saveNow();
        }
      }
    }

    if (!cls.awsIvsChannelArn || !cls.awsIvsPlaybackUrl) {
      res.status(503).json({
        error: 'AWS IVS Live Channel has not been provisioned for this class yet.',
        code: 'AWS_IVS_NOT_PROVISIONED',
      });
      return;
    }

    const playbackToken = generateAwsIvsPlaybackToken(cls.awsIvsChannelArn, 7200);
    const playbackUrl = buildAwsIvsPlaybackUrl(cls.awsIvsPlaybackUrl, playbackToken);
    const isHost = isHostActor(actor);

    res.json({
      provider: 'aws_ivs',
      playbackUrl,
      channelArn: isHost ? cls.awsIvsChannelArn : undefined,
      ingestEndpoint: isHost ? cls.awsIvsIngestEndpoint : undefined,
      rtmpsUrl: isHost && cls.awsIvsIngestEndpoint ? `rtmps://${cls.awsIvsIngestEndpoint}:443/app/` : undefined,
      streamKey: isHost ? cls.awsIvsStreamKey : undefined,
      role: actor.role,
    });
  });

  // Host-only list of automatic AWS IVS recordings saved into AWS S3
  router.get('/classes/:classId/ivs-recordings', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Live class not found or access denied.' });
      return;
    }
    if (!cls.awsIvsChannelArn || !isAwsS3Configured()) {
      res.json({ videos: [] });
      return;
    }
    const listed = await listAwsIvsS3Recordings(cls.awsIvsChannelArn);
    if (!listed.ok) {
      res.status(502).json({ error: listed.error || 'Could not load AWS IVS recordings from S3.' });
      return;
    }
    res.json({ videos: listed.videos });
  });

  // Immediately sync an ended live class's automatic AWS IVS S3 recording into Recorded Videos
  router.post('/classes/:classId/sync-recording', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Live class not found or access denied.' });
      return;
    }
    if (cls.liveStatus !== 'ended') {
      res.status(409).json({ error: 'End the live class first before syncing its S3 recording.' });
      return;
    }
    const recording = await syncAwsIvsAutoRecordingForClass(cls.id, broadcast);
    res.json({
      synced: Boolean(recording),
      recording,
    });
  });

  // Attendance heartbeat & clean leave endpoint (keeps counts accurate if webhooks lag or browser closes)
  router.post('/classes/:classId/heartbeat', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || actor.role !== 'student') {
      res.json({ ok: true });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || cls.liveStatus !== 'live' || !store.hasActiveEnrollment(actor.id, cls.courseId)) {
      res.json({ ok: false });
      return;
    }
    const nowIso = new Date().toISOString();
    let rec = (db.liveClassAttendance || []).find(
      (a) => a.liveClassId === cls.id && a.studentId === actor.id,
    );
    let becameLive = false;
    if (!rec) {
      rec = recordStudentAttendanceJoin(cls.id, actor.id);
      becameLive = true;
    } else {
      if (!rec.isCurrentlyLive) {
        rec.reconnectCount = (rec.reconnectCount || 0) + 1;
        rec.isCurrentlyLive = true;
        rec.status = 'present';
        rec.lastJoinedAt = nowIso;
        rec.connectionEvents = [
          ...(rec.connectionEvents || []).slice(-49),
          { type: 'reconnect', at: nowIso, source: 'client_heartbeat' },
        ];
        becameLive = true;
      }
      rec.lastHeartbeatAt = nowIso;
      rec.updatedAt = nowIso;
    }
    store.save();
    if (becameLive) broadcast('live_class:attendance', { classId: cls.id });
    res.json({ ok: true, attendance: computeLiveAttendanceSummary(cls.id, cls.courseId) });
  });

  router.post('/classes/:classId/leave', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || actor.role !== 'student') {
      res.json({ ok: true });
      return;
    }
    const db = store.read();
    const rec = (db.liveClassAttendance || []).find(
      (a) => a.liveClassId === req.params.classId && a.studentId === actor.id,
    );
    if (rec && rec.isCurrentlyLive) {
      const nowIso = new Date().toISOString();
      const joinedMs = new Date(rec.lastJoinedAt).getTime();
      const deltaSec = Number.isFinite(joinedMs)
        ? Math.max(0, Math.round((Date.now() - joinedMs) / 1000))
        : 0;
      rec.totalDurationSeconds = (rec.totalDurationSeconds || 0) + Math.min(deltaSec, 8 * 3600);
      rec.isCurrentlyLive = false;
      rec.status = 'left';
      rec.lastLeftAt = nowIso;
      rec.connectionEvents = [
        ...(rec.connectionEvents || []).slice(-49),
        { type: 'leave', at: nowIso, source: 'client_heartbeat' },
      ];
      rec.updatedAt = nowIso;
      store.save();
      broadcast('live_class:attendance', { classId: req.params.classId });
    }
    res.json({ ok: true });
  });

  router.get('/classes/:classId/attendance', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const summary = computeLiveAttendanceSummary(cls.id, cls.courseId);
    if (!isHostActor(actor)) {
      res.json({ summary });
      return;
    }
    const records = (db.liveClassAttendance || [])
      .filter((a) => a.liveClassId === cls.id)
      .map((a) => {
        const s = db.students.find((st) => st.id === a.studentId);
        return {
          ...a,
          studentName: s?.name || 'Student',
          avatarUrl: s?.avatarUrl || '',
          telegramUsername: s?.telegramUsername || '',
        };
      })
      .sort((a, b) => Number(b.isCurrentlyLive) - Number(a.isCurrentlyLive) || b.lastJoinedAt.localeCompare(a.lastJoinedAt));

    res.json({ summary, records });
  });

  // ---- Common Group Chat & Moderation ----
  router.post('/classes/:classId/chat', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const schema = z.object({
      messageText: z.string().trim().min(1).max(600),
      clientMessageId: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message cannot be empty (max 600 characters).' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied to this class chat.' });
      return;
    }
    if (actor.role === 'student') {
      const muted = (db.liveClassMutes || []).some(
        (m) => m.liveClassId === cls.id && m.studentId === actor.id,
      );
      if (muted) {
        res.status(403).json({ error: 'You are muted in this class chat by the instructor.' });
        return;
      }
    }

    db.liveClassChatMessages = db.liveClassChatMessages || [];
    if (parsed.data.clientMessageId) {
      const dup = db.liveClassChatMessages.find(
        (m) => m.liveClassId === cls.id && m.clientMessageId === parsed.data.clientMessageId,
      );
      if (dup) {
        res.json({ message: dup, duplicate: true });
        return;
      }
    }

    const msg: LiveClassChatMessage = {
      id: uid('msg'),
      liveClassId: cls.id,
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
    store.save();
    broadcast('live_class:chat', { classId: cls.id, message: msg });
    res.status(201).json({ message: msg });
  });

  router.delete('/classes/:classId/chat/:messageId', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can moderate chat.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const msg = (db.liveClassChatMessages || []).find(
      (m) => m.id === req.params.messageId && m.liveClassId === cls.id,
    );
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    msg.isDeleted = true;
    msg.isPinned = false;
    msg.deletedByRole = actor.role === 'admin' ? 'admin' : 'teacher';
    msg.deletedByName = actor.name;
    msg.deletedAt = new Date().toISOString();
    store.save();
    broadcast('live_class:chat', { classId: cls.id, deletedMessageId: msg.id });
    res.json({ ok: true });
  });

  router.post('/classes/:classId/chat/:messageId/pin', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const msg = (db.liveClassChatMessages || []).find(
      (m) => m.id === req.params.messageId && m.liveClassId === cls.id && !m.isDeleted,
    );
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const nextPinned = !msg.isPinned;
    for (const m of db.liveClassChatMessages || []) {
      if (m.liveClassId === cls.id) m.isPinned = false;
    }
    msg.isPinned = nextPinned;
    store.save();
    broadcast('live_class:chat', { classId: cls.id, pinnedMessageId: nextPinned ? msg.id : null });
    res.json({ ok: true, isPinned: msg.isPinned });
  });

  router.post('/classes/:classId/mute', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const schema = z.object({
      studentId: z.string().min(1),
      mute: z.boolean(),
      reason: z.string().max(240).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid mute request.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    db.liveClassMutes = db.liveClassMutes || [];
    if (parsed.data.mute) {
      if (!db.liveClassMutes.some((m) => m.liveClassId === cls.id && m.studentId === parsed.data.studentId)) {
        db.liveClassMutes.push({
          id: uid('mute'),
          liveClassId: cls.id,
          studentId: parsed.data.studentId,
          mutedByRole: actor.role === 'admin' ? 'admin' : 'teacher',
          mutedByName: actor.name,
          reason: parsed.data.reason,
          createdAt: new Date().toISOString(),
        });
      }
    } else {
      db.liveClassMutes = db.liveClassMutes.filter(
        (m) => !(m.liveClassId === cls.id && m.studentId === parsed.data.studentId),
      );
    }
    store.save();
    broadcast('live_class:chat', { classId: cls.id, muteUpdate: true });
    res.json({ ok: true });
  });

  // ---- Live Polls & Leaderboards ----
  router.post('/classes/:classId/polls', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can create polls.' });
      return;
    }
    const schema = z.object({
      questionText: z.string().trim().min(2).max(500),
      optionA: z.string().trim().min(1).max(200),
      optionB: z.string().trim().min(1).max(200),
      optionC: z.string().trim().min(1).max(200),
      optionD: z.string().trim().min(1).max(200),
      correctOptionIndex: z.number().int().min(0).max(3),
      positiveMarks: z.number().min(0).max(100).default(2),
      negativeMarks: z.number().min(0).max(100).default(0),
      timerSeconds: z.number().int().min(5).max(600).default(30),
      publishImmediately: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid poll fields.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied to this live class.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const d = parsed.data;
    const poll: LiveClassPoll = {
      id: uid('poll'),
      liveClassId: cls.id,
      questionText: d.questionText,
      optionA: d.optionA,
      optionB: d.optionB,
      optionC: d.optionC,
      optionD: d.optionD,
      correctOptionIndex: d.correctOptionIndex,
      positiveMarks: d.positiveMarks,
      negativeMarks: d.negativeMarks,
      timerSeconds: d.timerSeconds,
      status: d.publishImmediately ? 'live' : 'draft',
      publishedAt: d.publishImmediately ? nowIso : undefined,
      closesAt: d.publishImmediately ? new Date(nowMs + d.timerSeconds * 1000).toISOString() : undefined,
      createdByRole: actor.role === 'admin' ? 'admin' : 'teacher',
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.liveClassPolls = db.liveClassPolls || [];
    db.liveClassPolls.unshift(poll);
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, pollId: poll.id, status: poll.status });
    res.status(201).json({ poll: serializePollForHost(poll) });
  });

  router.post('/classes/:classId/polls/:pollId/publish', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    const poll = (db.liveClassPolls || []).find(
      (p) => p.id === req.params.pollId && p.liveClassId === req.params.classId,
    );
    if (!cls || !poll || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    if (poll.status !== 'draft') {
      res.status(409).json({ error: 'Only draft polls can be published.' });
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    poll.status = 'live';
    poll.publishedAt = nowIso;
    poll.closesAt = new Date(nowMs + poll.timerSeconds * 1000).toISOString();
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, pollId: poll.id, status: 'live' });
    res.json({ poll: serializePollForHost(poll) });
  });

  router.post('/classes/:classId/polls/:pollId/close', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    const poll = (db.liveClassPolls || []).find(
      (p) => p.id === req.params.pollId && p.liveClassId === req.params.classId,
    );
    if (!cls || !poll || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    if (poll.status === 'voided') {
      res.status(409).json({ error: 'Voided polls cannot be closed.' });
      return;
    }
    const nowIso = new Date().toISOString();
    poll.status = 'closed';
    poll.closedAt = nowIso;
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, pollId: poll.id, status: 'closed' });
    res.json({ poll: serializePollForHost(poll), overallLeaderboard: getOverallClassLeaderboardPayload(cls.id) });
  });

  router.post('/classes/:classId/polls/:pollId/void', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    const poll = (db.liveClassPolls || []).find(
      (p) => p.id === req.params.pollId && p.liveClassId === req.params.classId,
    );
    if (!cls || !poll || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';
    const nowIso = new Date().toISOString();
    poll.status = 'voided';
    poll.voidedAt = nowIso;
    poll.voidReason = reason || 'Voided by instructor';
    poll.updatedAt = nowIso;
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, pollId: poll.id, status: 'voided' });
    res.json({ poll: serializePollForHost(poll), overallLeaderboard: getOverallClassLeaderboardPayload(cls.id) });
  });

  router.delete('/classes/:classId/polls/:pollId', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    db.liveClassPolls = (db.liveClassPolls || []).filter(
      (p) => !(p.id === req.params.pollId && p.liveClassId === cls.id),
    );
    db.liveClassPollResponses = (db.liveClassPollResponses || []).filter(
      (r) => !(r.pollId === req.params.pollId && r.liveClassId === cls.id),
    );
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, deletedPollId: req.params.pollId });
    res.json({ ok: true, overallLeaderboard: getOverallClassLeaderboardPayload(cls.id) });
  });

  // Student submits single immutable answer — server clock & server scoring ONLY!
  router.post('/classes/:classId/polls/:pollId/submit', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || actor.role !== 'student') {
      res.status(403).json({ error: 'Only enrolled students can submit poll answers.' });
      return;
    }
    const schema = z.object({ selectedOptionIndex: z.number().int().min(0).max(3) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid option (A–D).' });
      return;
    }
    sweepExpiredLivePolls(req.params.classId, broadcast);
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    const poll = (db.liveClassPolls || []).find(
      (p) => p.id === req.params.pollId && p.liveClassId === req.params.classId,
    );
    if (!cls || !poll || !store.hasActiveEnrollment(actor.id, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (poll.status !== 'live' || !poll.publishedAt || !poll.closesAt) {
      res.status(409).json({ error: 'This poll is no longer accepting answers.' });
      return;
    }
    const nowMs = Date.now();
    if (nowMs > new Date(poll.closesAt).getTime()) {
      poll.status = 'closed';
      poll.closedAt = new Date(nowMs).toISOString();
      store.save();
      res.status(409).json({ error: 'Time is up for this poll.' });
      return;
    }

    db.liveClassPollResponses = db.liveClassPollResponses || [];
    const existing = db.liveClassPollResponses.find(
      (r) => r.pollId === poll.id && r.studentId === actor.id,
    );
    if (existing) {
      res.status(409).json({ error: 'You have already submitted your answer for this poll.' });
      return;
    }

    const publishedMs = new Date(poll.publishedAt).getTime();
    const responseTimeMs = Math.max(0, Math.round(nowMs - publishedMs));
    const { isCorrect, marksAwarded } = computePollScore(
      parsed.data.selectedOptionIndex,
      poll.correctOptionIndex,
      poll.positiveMarks,
      poll.negativeMarks,
    );
    const response: LiveClassPollResponse = {
      id: uid('presp'),
      pollId: poll.id,
      liveClassId: cls.id,
      studentId: actor.id,
      selectedOptionIndex: parsed.data.selectedOptionIndex,
      isCorrect,
      marksAwarded,
      responseTimeMs,
      submittedAt: new Date(nowMs).toISOString(),
    };
    db.liveClassPollResponses.push(response);
    await store.saveNow();
    broadcast('live_class:poll', { classId: cls.id, pollId: poll.id, responseAdded: true });

    res.status(201).json({
      submitted: true,
      selectedOptionIndex: response.selectedOptionIndex,
      submittedAt: response.submittedAt,
    });
  });

  router.get('/classes/:classId/leaderboard', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    sweepExpiredLivePolls(cls.id, broadcast);
    res.json(getOverallClassLeaderboardPayload(cls.id));
  });

  // ---- Recorded Video Library (Auto S3 Live Recordings + Standalone Direct Uploads) ----
  router.get('/recordings', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const courseId = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
    const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
    const db = store.read();

    // Opportunistically auto-sync recent ended live classes that haven't attached their S3 IVS recording yet
    if (isHostActor(actor) && isAwsS3Configured()) {
      const candidates = (db.liveClasses || [])
        .filter(
          (c) =>
            c.liveStatus === 'ended' &&
            Boolean(c.awsIvsChannelArn) &&
            (!courseId || c.courseId === courseId) &&
            canActorAccessCourse(actor, c.courseId) &&
            !(db.recordedVideos || []).some(
              (v) => v.liveClassId === c.id && v.videoProvider === 'aws_ivs' && Boolean(v.s3Key),
            ),
        )
        .slice(0, 5);
      for (const c of candidates) {
        await syncAwsIvsAutoRecordingForClass(c.id, broadcast);
      }
    }

    let list = (db.recordedVideos || []).slice();
    if (courseId) list = list.filter((v) => v.courseId === courseId);
    if (chapterId) list = list.filter((v) => v.chapterId === chapterId);
    if (actor.role === 'teacher') {
      list = list.filter((v) => verifyTeacherOwnsCourse(actor.id, v.courseId));
    } else if (actor.role === 'student') {
      list = list.filter((v) => v.isPublished && store.hasActiveEnrollment(actor.id, v.courseId));
    }
    list.sort((a, b) => (b.classStartedAt || b.createdAt).localeCompare(a.classStartedAt || a.createdAt));
    res.json({
      recordings: list.map((v) => (isHostActor(actor) ? v : sanitizeRecordingForStudent(v))),
    });
  });

  // Standalone direct class video upload (NO live class required — AWS S3 upload or HTTPS link + title + thumbnail)
  router.post('/recordings', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can add recorded videos.' });
      return;
    }
    const schema = z.object({
      courseId: z.string().min(1),
      subjectId: z.string().min(1),
      chapterId: z.string().min(1),
      title: z.string().trim().min(2).max(160),
      videoUrl: z.string().trim().optional().default(''),
      s3Key: z.string().trim().optional().default(''),
      thumbnailUrl: z.string().max(500).optional().default(''),
      isPublished: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video details.' });
      return;
    }
    const d = parsed.data;
    const db = store.read();
    const course = db.courses.find((c) => c.id === d.courseId);
    const subject = db.subjects.find((s) => s.id === d.subjectId && s.courseId === d.courseId);
    const chapter = db.chapters.find((c) => c.id === d.chapterId && c.subjectId === d.subjectId);
    if (!course || !subject || !chapter) {
      res.status(400).json({ error: 'Selected course, subject, or chapter does not match.' });
      return;
    }
    if (actor.role === 'teacher' && !verifyTeacherOwnsChapter(actor.id, chapter.id).ok) {
      res.status(403).json({ error: 'You are not authorised to add videos to this chapter.' });
      return;
    }

    let videoProvider: RecordedVideo['videoProvider'];
    let videoUrl = '';
    let s3Key: string | undefined;

    if (d.s3Key) {
      const safeKey = sanitizeS3ObjectKey(d.s3Key, 'videos');
      if (!safeKey || !safeKey.startsWith(`videos/${course.id}/${chapter.id}/`)) {
        res.status(400).json({ error: 'Invalid AWS S3 video object key.' });
        return;
      }
      if (isAwsS3Configured()) {
        const exists = await headAwsS3Object(safeKey);
        if (!exists.ok) {
          res.status(400).json({ error: 'Uploaded video was not found in AWS S3 storage.' });
          return;
        }
      }
      videoProvider = 'aws_s3';
      s3Key = safeKey;
    } else {
      const parsedVideo = parseRecordedVideoInput(d.videoUrl);
      if (!parsedVideo) {
        res.status(400).json({
          error: 'Upload a direct video file to AWS S3 or enter a valid public HTTPS video link.',
        });
        return;
      }
      videoProvider = parsedVideo.provider;
      videoUrl = parsedVideo.normalizedUrl;
    }

    const nowIso = new Date().toISOString();
    const rec: RecordedVideo = {
      id: uid('rec'),
      liveClassId: null,
      courseId: course.id,
      subjectId: subject.id,
      chapterId: chapter.id,
      title: d.title,
      thumbnailUrl: d.thumbnailUrl,
      videoProvider,
      videoUrl,
      s3Key,
      classStartedAt: nowIso,
      isPublished: d.isPublished,
      isPrimary: false,
      allowDuplicateOverride: false,
      createdByRole: actor.role === 'admin' ? 'admin' : 'teacher',
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.recordedVideos = db.recordedVideos || [];
    db.recordedVideos.unshift(rec);
    store.addAudit(actor.name, 'Direct Video Added', 'recorded_video', rec.id, `Added direct video "${rec.title}" in ${chapter.name}`);
    await store.saveNow();
    broadcast('recording:updated', { courseId: rec.courseId, chapterId: rec.chapterId, recordingId: rec.id });
    res.status(201).json({ recording: rec });
  });

  router.post('/classes/:classId/recordings', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can add recordings.' });
      return;
    }
    const db = store.read();
    const cls = (db.liveClasses || []).find((c) => c.id === req.params.classId);
    if (!cls || !canActorAccessCourse(actor, cls.courseId)) {
      res.status(404).json({ error: 'Live class not found or access denied.' });
      return;
    }
    if (cls.liveStatus !== 'ended' || !cls.startedAt || !cls.endedAt) {
      res.status(409).json({
        error: 'Recordings can only be attached after a live class has been manually ended.',
      });
      return;
    }
    const schema = z.object({
      title: z.string().trim().min(2).max(160),
      videoUrl: z.string().trim().optional().default(''),
      s3Key: z.string().trim().optional().default(''),
      ivsS3Key: z.string().trim().optional().default(''),
      thumbnailUrl: z.string().max(500).optional().default(''),
      isPublished: z.boolean().optional().default(true),
      allowDuplicateOverride: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid recording payload.' });
      return;
    }

    db.recordedVideos = db.recordedVideos || [];
    const hasPrimary = db.recordedVideos.some((v) => v.liveClassId === cls.id && v.isPrimary);
    const allowDup = actor.role === 'admin' && Boolean(parsed.data.allowDuplicateOverride);
    if (hasPrimary && !allowDup) {
      res.status(409).json({
        error: 'A recording already exists for this live class. Edit it instead, or Admin can permit an additional part.',
      });
      return;
    }

    let videoProvider: RecordedVideo['videoProvider'];
    let videoUrl = '';
    let s3Key: string | undefined;
    let ivsRecordingPrefix: string | undefined;

    if (parsed.data.s3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.s3Key, 'videos');
      if (!safeKey || !safeKey.startsWith(`videos/${cls.courseId}/${cls.chapterId}/`)) {
        res.status(400).json({ error: 'Invalid AWS S3 video object key.' });
        return;
      }
      if (isAwsS3Configured()) {
        const exists = await headAwsS3Object(safeKey);
        if (!exists.ok) {
          res.status(400).json({ error: 'Uploaded video was not found in AWS S3 storage.' });
          return;
        }
      }
      videoProvider = 'aws_s3';
      s3Key = safeKey;
      videoUrl = '';
    } else if (parsed.data.ivsS3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.ivsS3Key, 'ivs');
      const channelId = cls.awsIvsChannelArn ? extractAwsIvsChannelIdFromArn(cls.awsIvsChannelArn) : null;
      if (!safeKey || !safeKey.endsWith('.m3u8') || (channelId && !safeKey.includes(`/${channelId}/`))) {
        res.status(400).json({ error: 'Invalid AWS IVS recording playlist key.' });
        return;
      }
      if (isAwsS3Configured()) {
        const exists = await headAwsS3Object(safeKey);
        if (!exists.ok) {
          res.status(400).json({ error: 'Selected AWS IVS recording playlist was not found in AWS S3.' });
          return;
        }
      }
      videoProvider = 'aws_ivs';
      s3Key = safeKey;
      ivsRecordingPrefix = safeKey.slice(0, safeKey.lastIndexOf('/') + 1);
      videoUrl = '';
    } else {
      const parsedVideo = parseRecordedVideoInput(parsed.data.videoUrl);
      if (!parsedVideo) {
        res.status(400).json({
          error:
            'Upload a video to AWS S3, select an AWS IVS recording from S3, or paste a valid public HTTPS link.',
        });
        return;
      }
      videoProvider = parsedVideo.provider;
      videoUrl = parsedVideo.normalizedUrl;
    }

    const nowIso = new Date().toISOString();
    const rec: RecordedVideo = {
      id: uid('rec'),
      liveClassId: cls.id,
      courseId: cls.courseId,
      subjectId: cls.subjectId,
      chapterId: cls.chapterId,
      title: parsed.data.title,
      thumbnailUrl: parsed.data.thumbnailUrl || cls.thumbnailUrl || '',
      videoProvider,
      videoUrl,
      s3Key,
      ivsRecordingPrefix,
      // Automatically inherited from original live class — NEVER manually entered!
      classStartedAt: cls.startedAt,
      classEndedAt: cls.endedAt,
      isPublished: parsed.data.isPublished,
      isPrimary: !hasPrimary,
      allowDuplicateOverride: allowDup,
      createdByRole: actor.role === 'admin' ? 'admin' : 'teacher',
      createdById: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.recordedVideos.unshift(rec);
    store.addAudit(actor.name, 'Recorded Video Added', 'recorded_video', rec.id, `Attached recording to "${cls.title}"`);
    await store.saveNow();
    broadcast('recording:updated', { classId: cls.id, courseId: cls.courseId, recordingId: rec.id });
    res.status(201).json({ recording: rec });
  });

  router.patch('/recordings/:id', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const rec = (db.recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rec || !canActorAccessCourse(actor, rec.courseId)) {
      res.status(404).json({ error: 'Recording not found or access denied.' });
      return;
    }
    const schema = z.object({
      title: z.string().trim().min(2).max(160).optional(),
      videoUrl: z.string().trim().optional(),
      s3Key: z.string().trim().optional(),
      ivsS3Key: z.string().trim().optional(),
      thumbnailUrl: z.string().max(500).optional(),
      isPublished: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update.' });
      return;
    }
    if (parsed.data.title !== undefined) rec.title = parsed.data.title;
    if (parsed.data.thumbnailUrl !== undefined) rec.thumbnailUrl = parsed.data.thumbnailUrl;
    if (parsed.data.isPublished !== undefined) rec.isPublished = parsed.data.isPublished;
    if (parsed.data.s3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.s3Key, 'videos');
      if (!safeKey || !safeKey.startsWith(`videos/${rec.courseId}/${rec.chapterId}/`)) {
        res.status(400).json({ error: 'Invalid AWS S3 video object key.' });
        return;
      }
      if (rec.videoProvider === 'aws_s3' && rec.s3Key && rec.s3Key !== safeKey) {
        await deleteAwsS3ObjectSafely(rec.s3Key);
      }
      rec.videoProvider = 'aws_s3';
      rec.s3Key = safeKey;
      rec.ivsRecordingPrefix = undefined;
      rec.videoUrl = '';
    } else if (parsed.data.ivsS3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.ivsS3Key, 'ivs');
      if (!safeKey || !safeKey.endsWith('.m3u8')) {
        res.status(400).json({ error: 'Invalid AWS IVS recording playlist key.' });
        return;
      }
      if (rec.videoProvider === 'aws_s3' && rec.s3Key) {
        await deleteAwsS3ObjectSafely(rec.s3Key);
      }
      rec.videoProvider = 'aws_ivs';
      rec.s3Key = safeKey;
      rec.ivsRecordingPrefix = safeKey.slice(0, safeKey.lastIndexOf('/') + 1);
      rec.videoUrl = '';
    } else if (parsed.data.videoUrl) {
      const parsedVideo = parseRecordedVideoInput(parsed.data.videoUrl);
      if (!parsedVideo) {
        res.status(400).json({ error: 'Enter a valid public HTTPS video URL.' });
        return;
      }
      if (rec.videoProvider === 'aws_s3' && rec.s3Key) {
        await deleteAwsS3ObjectSafely(rec.s3Key);
      }
      rec.s3Key = undefined;
      rec.ivsRecordingPrefix = undefined;
      rec.videoProvider = parsedVideo.provider;
      rec.videoUrl = parsedVideo.normalizedUrl;
    }
    rec.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('recording:updated', { classId: rec.liveClassId, courseId: rec.courseId, recordingId: rec.id });
    res.json({ recording: rec });
  });

  router.delete('/recordings/:id', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const rec = (db.recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rec || !canActorAccessCourse(actor, rec.courseId)) {
      res.status(404).json({ error: 'Recording not found or access denied.' });
      return;
    }
    if (rec.videoProvider === 'aws_s3' && rec.s3Key) {
      await deleteAwsS3ObjectSafely(rec.s3Key);
    }
    db.recordedVideos = (db.recordedVideos || []).filter((v) => v.id !== rec.id);
    await store.saveNow();
    broadcast('recording:updated', { classId: rec.liveClassId, courseId: rec.courseId, deleted: true });
    res.json({ ok: true });
  });

  // Protected playback endpoint: verifies student enrollment & expiry before issuing presigned AWS S3 or IVS HLS URLs
  router.get('/recordings/:id/playback', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const rec = (db.recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rec) {
      res.status(404).json({ error: 'Recorded video not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, rec.courseId)) {
      res.status(403).json({ error: 'Active course enrollment required to watch this recording.' });
      return;
    }
    if (actor.role === 'student' && !rec.isPublished) {
      res.status(403).json({ error: 'This recording is not published yet.' });
      return;
    }

    if (rec.videoProvider === 'aws_s3' && rec.s3Key) {
      if (!isAwsS3Configured()) {
        res.status(503).json({ error: getAwsS3ConfigStatus().detail });
        return;
      }
      const signedGetUrl = await createAwsS3PresignedUrl({
        method: 'GET',
        key: rec.s3Key,
        expiresInSeconds: 7200,
      });
      res.json({
        recording: sanitizeRecordingForStudent(rec),
        playback: {
          provider: 'aws_s3',
          embedUrl: signedGetUrl,
          isDirectVideo: true,
          isHls: false,
        },
      });
      return;
    }

    if (rec.videoProvider === 'aws_ivs' && rec.s3Key) {
      if (!isAwsS3Configured()) {
        res.status(503).json({ error: getAwsS3ConfigStatus().detail });
        return;
      }
      res.json({
        recording: sanitizeRecordingForStudent(rec),
        playback: {
          provider: 'aws_ivs',
          embedUrl: `/api/classroom/recordings/${encodeURIComponent(rec.id)}/hls?key=${encodeURIComponent(rec.s3Key)}`,
          isDirectVideo: true,
          isHls: true,
        },
      });
      return;
    }

    const parsedVideo = parseRecordedVideoInput(rec.videoUrl);
    if (!parsedVideo) {
      res.status(422).json({ error: 'Recorded video URL could not be validated.' });
      return;
    }
    res.json({
      recording: sanitizeRecordingForStudent(rec),
      playback: {
        provider: parsedVideo.provider,
        embedUrl: parsedVideo.embedUrl,
        isDirectVideo: parsedVideo.isDirectVideo,
        isHls: parsedVideo.isHls,
      },
    });
  });

  // Protected private S3 HLS manifest rewriter + segment stream for AWS IVS S3 recordings
  router.get('/recordings/:id/hls', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const rec = (db.recordedVideos || []).find((v) => v.id === req.params.id);
    if (!rec || rec.videoProvider !== 'aws_ivs' || !rec.s3Key) {
      res.status(404).json({ error: 'HLS recording not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, rec.courseId)) {
      res.status(403).json({ error: 'Active course enrollment required.' });
      return;
    }
    if (actor.role === 'student' && !rec.isPublished) {
      res.status(403).json({ error: 'This recording is not published yet.' });
      return;
    }
    if (!isAwsS3Configured()) {
      res.status(503).json({ error: getAwsS3ConfigStatus().detail });
      return;
    }

    const allowedPrefix = rec.ivsRecordingPrefix || rec.s3Key.slice(0, rec.s3Key.lastIndexOf('/') + 1);
    const requestedRaw = typeof req.query.key === 'string' && req.query.key.trim() ? req.query.key.trim() : rec.s3Key;
    const normalized = path.posix.normalize(requestedRaw.replace(/^\/+/, ''));
    const safeKey = sanitizeS3ObjectKey(normalized, 'ivs');
    if (!safeKey || (safeKey !== rec.s3Key && !safeKey.startsWith(allowedPrefix))) {
      res.status(400).json({ error: 'Invalid HLS object key.' });
      return;
    }

    const fetched = await getAwsS3ObjectBuffer(safeKey, 50 * 1024 * 1024);
    if (!fetched.ok || !fetched.buffer) {
      res.status(404).json({ error: fetched.error || 'HLS asset not found in AWS S3.' });
      return;
    }

    if (safeKey.toLowerCase().endsWith('.m3u8')) {
      const currentDir = path.posix.dirname(safeKey);
      const tokenQuery =
        typeof req.query.token === 'string' && req.query.token.trim()
          ? `&token=${encodeURIComponent(req.query.token.trim())}`
          : '';
      const baseEndpoint = `/api/classroom/recordings/${encodeURIComponent(rec.id)}/hls`;
      const manifestText = fetched.buffer.toString('utf8');
      const rewritten = manifestText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return trimmed.replace(/URI="([^"]+)"/gi, (_m, uri: string) => {
              if (/^https?:\/\//i.test(uri)) return `URI="${uri}"`;
              const resolved = path.posix.normalize(path.posix.join(currentDir, uri));
              return `URI="${baseEndpoint}?key=${encodeURIComponent(resolved)}${tokenQuery}"`;
            });
          }
          if (/^https?:\/\//i.test(trimmed)) return trimmed;
          const resolved = path.posix.normalize(path.posix.join(currentDir, trimmed));
          return `${baseEndpoint}?key=${encodeURIComponent(resolved)}${tokenQuery}`;
        })
        .join('\n');

      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.send(rewritten);
      return;
    }

    const lowerKey = safeKey.toLowerCase();
    const mime = lowerKey.endsWith('.ts')
      ? 'video/mp2t'
      : lowerKey.endsWith('.m4s') || lowerKey.endsWith('.mp4')
        ? 'video/iso.segment'
        : lowerKey.endsWith('.aac')
          ? 'audio/aac'
          : lowerKey.endsWith('.vtt')
            ? 'text/vtt'
            : fetched.contentType || 'application/octet-stream';

    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', mime);
    res.send(fetched.buffer);
  });

  // ---- Chapter PDF Study Materials (AWS S3 + Private Upload) ----
  router.get('/materials', (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const courseId = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
    const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId.trim() : '';
    const db = store.read();
    let list = (db.studyMaterials || []).slice();
    if (courseId) list = list.filter((m) => m.courseId === courseId);
    if (chapterId) list = list.filter((m) => m.chapterId === chapterId);
    if (actor.role === 'teacher') {
      list = list.filter((m) => verifyTeacherOwnsCourse(actor.id, m.courseId));
    } else if (actor.role === 'student') {
      list = list.filter((m) => store.hasActiveEnrollment(actor.id, m.courseId));
    }
    // Never expose internal AWS S3 keys to students
    const projected = list.map((m) =>
      actor.role === 'student'
        ? {
            id: m.id,
            courseId: m.courseId,
            subjectId: m.subjectId,
            chapterId: m.chapterId,
            title: m.title,
            description: m.description || '',
            materialType: m.materialType,
            sourceType: m.sourceType || (m.s3Key ? 'aws_s3' : 'upload'),
            sizeBytes: m.sizeBytes,
            createdAt: m.createdAt,
          }
        : m,
    );
    res.json({
      materials: projected,
      awsS3: isHostActor(actor) ? getAwsS3ConfigStatus() : undefined,
    });
  });

  router.post('/materials', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Only Admin or Teacher can add PDFs.' });
      return;
    }
    const schema = z.object({
      chapterId: z.string().min(1),
      title: z.string().trim().min(2).max(160),
      description: z.string().max(1000).optional().default(''),
      s3Key: z.string().trim().optional(),
      originalFilename: z.string().max(180).optional(),
      sizeBytes: z.number().int().positive().optional(),
      file: z
        .object({
          dataUrl: z.string().min(10),
          originalFilename: z.string().max(160).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PDF material payload.' });
      return;
    }
    const db = store.read();
    const chapter = db.chapters.find((c) => c.id === parsed.data.chapterId);
    const subject = chapter ? db.subjects.find((s) => s.id === chapter.subjectId) : undefined;
    if (!chapter || !subject) {
      res.status(404).json({ error: 'Chapter not found.' });
      return;
    }
    if (actor.role === 'teacher' && !verifyTeacherOwnsChapter(actor.id, chapter.id).ok) {
      res.status(403).json({ error: 'Access denied to this chapter.' });
      return;
    }

    const nowIso = new Date().toISOString();
    let material: StudyMaterial;

    if (parsed.data.s3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.s3Key, 'pdfs');
      if (!safeKey || !safeKey.startsWith(`pdfs/${subject.courseId}/${chapter.id}/`)) {
        res.status(400).json({ error: 'Invalid AWS S3 PDF object key.' });
        return;
      }
      let sizeBytes = parsed.data.sizeBytes;
      if (isAwsS3Configured()) {
        const meta = await headAwsS3Object(safeKey);
        if (!meta.ok) {
          res.status(400).json({ error: 'Uploaded PDF was not found in AWS S3 storage.' });
          return;
        }
        sizeBytes = meta.sizeBytes ?? sizeBytes;
      }
      material = {
        id: uid('mat'),
        courseId: subject.courseId,
        subjectId: subject.id,
        chapterId: chapter.id,
        title: parsed.data.title,
        description: parsed.data.description,
        materialType: 'pdf',
        sourceType: 'aws_s3',
        s3Key: safeKey,
        originalFilename: parsed.data.originalFilename || safeKey.split('/').pop(),
        mimeType: 'application/pdf',
        sizeBytes,
        uploadedByRole: actor.role === 'admin' ? 'admin' : 'teacher',
        uploadedById: actor.id,
        uploadedByName: actor.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    } else if (parsed.data.file) {
      const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(parsed.data.file.dataUrl.trim());
      if (isAwsS3Configured() && match) {
        const mime = match[1].toLowerCase();
        if (mime !== 'application/pdf') {
          res.status(400).json({ error: 'Only PDF files are allowed.' });
          return;
        }
        const buf = Buffer.from(match[2], 'base64');
        const matId = uid('mat');
        const s3Key = buildS3ObjectKey({
          folder: 'pdfs',
          courseId: subject.courseId,
          chapterId: chapter.id,
          id: matId,
          filename: parsed.data.file.originalFilename || `${matId}.pdf`,
        });
        const uploaded = await putAwsS3Object({
          key: s3Key,
          body: buf,
          contentType: 'application/pdf',
        });
        if (!uploaded.ok) {
          res.status(502).json({ error: uploaded.error || 'Failed to upload PDF to AWS S3.' });
          return;
        }
        material = {
          id: matId,
          courseId: subject.courseId,
          subjectId: subject.id,
          chapterId: chapter.id,
          title: parsed.data.title,
          description: parsed.data.description,
          materialType: 'pdf',
          sourceType: 'aws_s3',
          s3Key,
          originalFilename: parsed.data.file.originalFilename || 'document.pdf',
          mimeType: 'application/pdf',
          sizeBytes: buf.length,
          uploadedByRole: actor.role === 'admin' ? 'admin' : 'teacher',
          uploadedById: actor.id,
          uploadedByName: actor.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      } else {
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
        material = {
          id: uid('mat'),
          courseId: subject.courseId,
          subjectId: subject.id,
          chapterId: chapter.id,
          title: parsed.data.title,
          description: parsed.data.description,
          materialType: 'pdf',
          sourceType: 'upload',
          attachmentId: saved.attachment.id,
          originalFilename: saved.attachment.originalFilename,
          mimeType: saved.attachment.mimeType,
          sizeBytes: saved.attachment.sizeBytes,
          uploadedByRole: actor.role === 'admin' ? 'admin' : 'teacher',
          uploadedById: actor.id,
          uploadedByName: actor.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }
    } else {
      res.status(400).json({ error: 'Upload a PDF file to store in AWS S3.' });
      return;
    }

    db.studyMaterials = db.studyMaterials || [];
    db.studyMaterials.unshift(material);
    store.addAudit(actor.name, 'PDF Added', 'study_material', material.id, `Added PDF "${material.title}"`);
    await store.saveNow();
    broadcast('material:updated', { courseId: material.courseId, chapterId: material.chapterId });
    res.status(201).json({
      material,
    });
  });

  router.patch('/materials/:id', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const mat = (db.studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat || !canActorAccessCourse(actor, mat.courseId)) {
      res.status(404).json({ error: 'PDF material not found or access denied.' });
      return;
    }
    const schema = z.object({
      title: z.string().trim().min(2).max(160).optional(),
      description: z.string().max(1000).optional(),
      s3Key: z.string().trim().optional(),
      originalFilename: z.string().max(180).optional(),
      sizeBytes: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update.' });
      return;
    }
    if (parsed.data.title !== undefined) mat.title = parsed.data.title;
    if (parsed.data.description !== undefined) mat.description = parsed.data.description;
    if (parsed.data.s3Key) {
      const safeKey = sanitizeS3ObjectKey(parsed.data.s3Key, 'pdfs');
      if (!safeKey || !safeKey.startsWith(`pdfs/${mat.courseId}/${mat.chapterId}/`)) {
        res.status(400).json({ error: 'Invalid AWS S3 PDF object key.' });
        return;
      }
      if (mat.s3Key && mat.s3Key !== safeKey) await deleteAwsS3ObjectSafely(mat.s3Key);
      mat.sourceType = 'aws_s3';
      mat.s3Key = safeKey;
      mat.externalUrl = undefined;
      mat.originalFilename = parsed.data.originalFilename || safeKey.split('/').pop();
      mat.sizeBytes = parsed.data.sizeBytes ?? mat.sizeBytes;
      mat.mimeType = 'application/pdf';
    }
    mat.updatedAt = new Date().toISOString();
    await store.saveNow();
    broadcast('material:updated', { courseId: mat.courseId, chapterId: mat.chapterId });
    res.json({ material: mat });
  });

  router.delete('/materials/:id', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor || !isHostActor(actor)) {
      if (actor) res.status(403).json({ error: 'Host access required.' });
      return;
    }
    const db = store.read();
    const mat = (db.studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat || !canActorAccessCourse(actor, mat.courseId)) {
      res.status(404).json({ error: 'Material not found or access denied.' });
      return;
    }
    if (mat.attachmentId) await deletePrivateAttachment(mat.attachmentId);
    if (mat.s3Key) await deleteAwsS3ObjectSafely(mat.s3Key);
    db.studyMaterials = (db.studyMaterials || []).filter((m) => m.id !== mat.id);
    await store.saveNow();
    broadcast('material:updated', { courseId: mat.courseId, chapterId: mat.chapterId, deleted: true });
    res.json({ ok: true });
  });

  // Protected inline PDF stream — NEVER exposes internal AWS S3 keys or bucket URLs!
  router.get('/materials/:id/stream', async (req, res) => {
    const actor = requireActor(req, res);
    if (!actor) return;
    const db = store.read();
    const mat = (db.studyMaterials || []).find((m) => m.id === req.params.id);
    if (!mat) {
      res.status(404).json({ error: 'PDF not found.' });
      return;
    }
    if (!canActorAccessCourse(actor, mat.courseId)) {
      res.status(403).json({ error: 'Active course enrollment required to view this PDF.' });
      return;
    }

    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline; filename="document.pdf"');

    if (mat.sourceType === 'aws_s3' || mat.s3Key) {
      if (!mat.s3Key) {
        res.status(400).json({ error: 'Invalid AWS S3 PDF reference.' });
        return;
      }
      const fetched = await getAwsS3ObjectBuffer(mat.s3Key);
      if (!fetched.ok || !fetched.buffer) {
        res.status(isAwsS3Configured() ? 502 : 503).json({
          error: fetched.error || 'Could not load PDF from AWS S3.',
          code: isAwsS3Configured() ? 'S3_FETCH_FAILED' : 'AWS_S3_NOT_CONFIGURED',
        });
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.send(fetched.buffer);
      return;
    }

    if (mat.attachmentId) {
      const rec = await getPrivateAttachment(mat.attachmentId);
      if (!rec) {
        res.status(404).json({ error: 'PDF file not found in storage.' });
        return;
      }
      res.setHeader('Content-Type', rec.mimeType || 'application/pdf');
      res.send(rec.buffer);
      return;
    }

    res.status(404).json({ error: 'No viewable PDF source is linked to this material.' });
  });

  return router;
}
