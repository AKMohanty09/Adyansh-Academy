import { z } from 'zod';
import type { JsonApiContext } from '../types.ts';
import {
  verifyActiveSession,
  verifyStudentEnrolledInCourse,
  verifyTeacherAssignedToCourse,
  writeAuditLog,
} from '../lib/auth.ts';
import { decryptSecret, encryptSecret, generateId, verifyCloudflareStreamWebhook } from '../lib/crypto.ts';
import { errorResponse, jsonResponse, parseJsonBody } from '../lib/http.ts';
import { createStreamLiveInput, isCloudflareStreamConfigured, issueStreamPlaybackToken } from '../lib/stream.ts';
import { broadcastToHub } from '../durable/ClassroomHub.ts';

export async function handleClassroomRoutes(c: JsonApiContext): Promise<Response | null> {
  const { request, env, url, requestId } = c;
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // ---- Cloudflare Stream Webhook (creates/updates recorded_classes automatically) ----
  if (method === 'POST' && path === '/api/webhooks/cloudflare-stream') {
    const secret = env.CF_STREAM_WEBHOOK_SECRET?.trim();
    if (!secret) return errorResponse('Stream webhook secret is not configured.', 503, requestId);
    const rawBody = await request.text();
    const sigHeader = request.headers.get('Webhook-Signature');
    const valid = await verifyCloudflareStreamWebhook(rawBody, sigHeader, secret);
    if (!valid) return errorResponse('Invalid Stream webhook signature.', 401, requestId);

    let payload: { uid?: string; liveInput?: string; duration?: number; thumbnail?: string; readyToStream?: boolean } = {};
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return errorResponse('Malformed webhook JSON.', 400, requestId);
    }
    if (payload.uid && payload.readyToStream) {
      c.ctx.waitUntil(
        env.JOBS_QUEUE.send({
          jobId: `stream_rec_${payload.uid}`,
          type: 'process_stream_recording',
          videoUid: payload.uid,
          liveInputUid: payload.liveInput,
          durationSeconds: Math.round(Number(payload.duration || 0)),
          thumbnailUrl: payload.thumbnail,
        }),
      );
    }
    return jsonResponse({ received: true });
  }

  if (!path.startsWith('/api/classroom/')) return null;

  const auth = await verifyActiveSession(request, env);
  if (!auth.session) return errorResponse('Authentication required for classroom access.', 401, requestId);
  const user = auth.session;

  // ---- List Live Classes (never exposes RTMPS key to students!) ----
  if (method === 'GET' && path === '/api/classroom/classes') {
    const courseId = url.searchParams.get('courseId') || '';
    const baseCols = `id, course_id, subject_id, chapter_id, teacher_id, title, description, thumbnail_url,
      scheduled_date, scheduled_time, scheduled_at, publish_status, live_status, cf_playback_uid,
      require_signed_urls, auto_record, started_at, ended_at, created_at`;
    if (user.role === 'admin') {
      const res = courseId
        ? await env.DB.prepare(`SELECT ${baseCols} FROM live_classes WHERE course_id = ? ORDER BY scheduled_at DESC LIMIT 100`).bind(courseId).all()
        : await env.DB.prepare(`SELECT ${baseCols} FROM live_classes ORDER BY scheduled_at DESC LIMIT 100`).all();
      return jsonResponse({ classes: res.results });
    }
    if (user.role === 'teacher' && user.teacherId) {
      const res = await env.DB.prepare(
        `SELECT ${baseCols} FROM live_classes lc
         JOIN course_teachers ct ON ct.course_id = lc.course_id
         WHERE ct.teacher_id = ? ORDER BY lc.scheduled_at DESC LIMIT 100`,
      )
        .bind(user.teacherId)
        .all();
      return jsonResponse({ classes: res.results });
    }
    // Student: only enrolled courses & published classes
    const res = await env.DB.prepare(
      `SELECT ${baseCols} FROM live_classes lc
       JOIN enrollments e ON e.course_id = lc.course_id
       WHERE e.student_id = ? AND e.status = 'active' AND e.expires_at > ? AND lc.publish_status = 'published'
       ORDER BY lc.scheduled_at DESC LIMIT 100`,
    )
      .bind(user.studentId || '', new Date().toISOString())
      .all();
    return jsonResponse({ classes: res.results });
  }

  // ---- Schedule Live Class (Admin or assigned Teacher) ----
  if (method === 'POST' && path === '/api/classroom/classes') {
    if (user.role === 'student') return errorResponse('Forbidden.', 403, requestId);
    const body = await parseJsonBody(request, 16_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        courseId: z.string().min(1),
        subjectId: z.string().min(1),
        chapterId: z.string().min(1),
        title: z.string().trim().min(2).max(160),
        description: z.string().max(2000).optional().default(''),
        scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        scheduledTime: z.string().regex(/^\d{2}:\d{2}$/),
        scheduledAt: z.string().min(10),
        publishStatus: z.enum(['draft', 'published']).optional().default('published'),
        autoRecord: z.boolean().optional().default(true),
        requireSignedUrls: z.boolean().optional().default(true),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid class payload.', 400, requestId);

    if (user.role === 'teacher' && !(await verifyTeacherAssignedToCourse(env, user.teacherId, parsed.data.courseId))) {
      return errorResponse('You are not assigned to this course.', 403, requestId);
    }

    const classId = generateId('lcls');
    let liveInputUid: string | null = null;
    let rtmpsUrl: string | null = null;
    let streamKeyEnc: string | null = null;
    let playbackUid: string | null = null;

    if (isCloudflareStreamConfigured(env)) {
      const created = await createStreamLiveInput(env, {
        title: parsed.data.title,
        classId,
        courseId: parsed.data.courseId,
        autoRecord: parsed.data.autoRecord,
        requireSignedUrls: parsed.data.requireSignedUrls,
      });
      liveInputUid = created.uid;
      rtmpsUrl = created.rtmpsUrl;
      streamKeyEnc = await encryptSecret(created.streamKey, env.SECRETS_ENCRYPTION_KEY);
      playbackUid = created.playbackUid;
    }

    await env.DB.prepare(
      `INSERT INTO live_classes (
        id, course_id, subject_id, chapter_id, teacher_id, title, description,
        scheduled_date, scheduled_time, scheduled_at, publish_status, live_status,
        stream_provider, cf_live_input_uid, cf_rtmps_url, cf_stream_key_enc, cf_playback_uid,
        require_signed_urls, auto_record, created_by_role, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'cloudflare_stream', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        classId,
        parsed.data.courseId,
        parsed.data.subjectId,
        parsed.data.chapterId,
        user.teacherId ?? null,
        parsed.data.title,
        parsed.data.description,
        parsed.data.scheduledDate,
        parsed.data.scheduledTime,
        parsed.data.scheduledAt,
        parsed.data.publishStatus,
        liveInputUid,
        rtmpsUrl,
        streamKeyEnc,
        playbackUid,
        parsed.data.requireSignedUrls ? 1 : 0,
        parsed.data.autoRecord ? 1 : 0,
        user.role,
        user.sub,
      )
      .run();

    await writeAuditLog(env, {
      actorUserId: user.sub,
      actorName: user.name,
      actorRole: user.role,
      action: 'Live Class Scheduled',
      entityType: 'live_class',
      entityId: classId,
    });
    return jsonResponse({ id: classId, streamProvisioned: Boolean(liveInputUid) }, 201);
  }

  // ---- Class Room Operations ----
  const clsMatch = path.match(/^\/api\/classroom\/classes\/([^/]+)(?:\/(.*))?$/);
  if (!clsMatch) return null;
  const classId = decodeURIComponent(clsMatch[1]);
  const subPath = clsMatch[2] || '';

  const liveClass = await env.DB.prepare(`SELECT * FROM live_classes WHERE id = ? LIMIT 1`).bind(classId).first<Record<string, unknown>>();
  if (!liveClass) return errorResponse('Live class not found.', 404, requestId);
  const courseId = String(liveClass.course_id);

  if (user.role === 'student' && !(await verifyStudentEnrolledInCourse(env, user.studentId, courseId))) {
    return errorResponse('Active course enrollment required.', 403, requestId);
  }
  if (user.role === 'teacher' && !(await verifyTeacherAssignedToCourse(env, user.teacherId, courseId))) {
    return errorResponse('You are not assigned to this course.', 403, requestId);
  }

  // GET OBS Credentials (STRICTLY Admin / assigned Teacher — never students)
  if (method === 'GET' && subPath === 'broadcast-credentials') {
    if (user.role === 'student') return errorResponse('Forbidden.', 403, requestId);
    const streamKey = await decryptSecret(liveClass.cf_stream_key_enc as string | null, env.SECRETS_ENCRYPTION_KEY);
    return jsonResponse({
      provider: 'cloudflare_stream',
      liveInputUid: liveClass.cf_live_input_uid || null,
      rtmpsUrl: liveClass.cf_rtmps_url || null,
      streamKey: streamKey || null,
      configured: Boolean(liveClass.cf_rtmps_url && streamKey),
    });
  }

  // GET Signed Playback Token for Students/Staff
  if (method === 'GET' && subPath === 'playback') {
    const playbackUid = String(liveClass.cf_playback_uid || '');
    if (!playbackUid) return errorResponse('Live stream is not provisioned yet.', 503, requestId);
    if (!isCloudflareStreamConfigured(env)) return errorResponse('Cloudflare Stream is not configured.', 503, requestId);
    const tokenInfo = await issueStreamPlaybackToken(env, playbackUid, { studentId: user.studentId });
    return jsonResponse(tokenInfo);
  }

  // POST Start / End / Cancel
  if (method === 'POST' && (subPath === 'start' || subPath === 'end' || subPath === 'cancel')) {
    if (user.role === 'student') return errorResponse('Forbidden.', 403, requestId);
    const nowIso = new Date().toISOString();
    const nextStatus = subPath === 'start' ? 'live' : subPath === 'end' ? 'ended' : 'cancelled';
    const colUpdate = subPath === 'start' ? 'started_at = COALESCE(started_at, ?)' : subPath === 'end' ? 'ended_at = ?' : 'updated_at = ?';
    await env.DB.prepare(`UPDATE live_classes SET live_status = ?, ${colUpdate}, updated_at = ? WHERE id = ?`)
      .bind(nextStatus, nowIso, nowIso, classId)
      .run();
    c.ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, `class:${classId}`, `class:${nextStatus}`, { classId, at: nowIso }));
    return jsonResponse({ ok: true, liveStatus: nextStatus });
  }

  // POST Chat Message
  if (method === 'POST' && subPath === 'chat') {
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ messageText: z.string().trim().min(1).max(600), clientMessageId: z.string().max(80).optional() }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Message text is required.', 400, requestId);
    if (user.role === 'student' && user.studentId) {
      const muted = await env.DB.prepare(`SELECT 1 FROM live_class_mutes WHERE live_class_id = ? AND student_id = ? LIMIT 1`)
        .bind(classId, user.studentId)
        .first();
      if (muted) return errorResponse('You have been muted in this classroom.', 403, requestId);
    }
    const msgId = generateId('msg');
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO live_class_chat_messages (id, live_class_id, client_message_id, sender_role, sender_user_id, sender_name, message_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(msgId, classId, parsed.data.clientMessageId ?? null, user.role, user.sub, user.name, parsed.data.messageText, nowIso)
      .run();
    const message = { id: msgId, liveClassId: classId, senderRole: user.role, senderName: user.name, messageText: parsed.data.messageText, isPinned: false, createdAt: nowIso };
    c.ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, `class:${classId}`, 'chat:message', message));
    return jsonResponse({ message }, 201);
  }

  // POST Create / Publish Live MCQ Poll
  if (method === 'POST' && subPath === 'polls') {
    if (user.role === 'student') return errorResponse('Forbidden.', 403, requestId);
    const body = await parseJsonBody(request, 12_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        questionText: z.string().trim().min(2).max(1000),
        optionA: z.string().trim().min(1).max(300),
        optionB: z.string().trim().min(1).max(300),
        optionC: z.string().trim().min(1).max(300),
        optionD: z.string().trim().min(1).max(300),
        correctOptionIndex: z.number().int().min(0).max(3),
        positiveMarks: z.number().min(0.25).max(20).optional().default(2),
        negativeMarks: z.number().min(0).max(10).optional().default(0.66),
        timerSeconds: z.number().int().min(5).max(600).optional().default(30),
        publishNow: z.boolean().optional().default(true),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid poll.', 400, requestId);

    const pollId = generateId('poll');
    const now = Date.now();
    const closesIso = parsed.data.publishNow ? new Date(now + parsed.data.timerSeconds * 1000).toISOString() : null;
    await env.DB.prepare(
      `INSERT INTO live_class_polls (id, live_class_id, question_text, option_a, option_b, option_c, option_d,
         correct_option_index, positive_marks, negative_marks, timer_seconds, status, published_at, closes_at, created_by_role, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        pollId,
        classId,
        parsed.data.questionText,
        parsed.data.optionA,
        parsed.data.optionB,
        parsed.data.optionC,
        parsed.data.optionD,
        parsed.data.correctOptionIndex,
        parsed.data.positiveMarks,
        parsed.data.negativeMarks,
        parsed.data.timerSeconds,
        parsed.data.publishNow ? 'live' : 'draft',
        parsed.data.publishNow ? new Date(now).toISOString() : null,
        closesIso,
        user.role,
        user.sub,
      )
      .run();
    // Never broadcast correctOptionIndex while live
    if (parsed.data.publishNow) {
      c.ctx.waitUntil(
        broadcastToHub(env.CLASSROOM_HUB, `class:${classId}`, 'poll:published', {
          id: pollId,
          questionText: parsed.data.questionText,
          options: [parsed.data.optionA, parsed.data.optionB, parsed.data.optionC, parsed.data.optionD],
          timerSeconds: parsed.data.timerSeconds,
          closesAt: closesIso,
        }),
      );
    }
    return jsonResponse({ id: pollId, status: parsed.data.publishNow ? 'live' : 'draft', closesAt: closesIso }, 201);
  }

  // POST Student Respond to Live Poll
  const pollRespMatch = subPath.match(/^polls\/([^/]+)\/respond$/);
  if (method === 'POST' && pollRespMatch) {
    if (user.role !== 'student' || !user.studentId) return errorResponse('Only students can submit poll answers.', 403, requestId);
    const pollId = decodeURIComponent(pollRespMatch[1]);
    const body = await parseJsonBody(request, 4_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ selectedOptionIndex: z.number().int().min(0).max(3) }).safeParse(body.data);
    if (!parsed.success) return errorResponse('Invalid option.', 400, requestId);

    const poll = await env.DB.prepare(
      `SELECT id, correct_option_index, positive_marks, negative_marks, status, published_at, closes_at FROM live_class_polls WHERE id = ? AND live_class_id = ? LIMIT 1`,
    )
      .bind(pollId, classId)
      .first<{ id: string; correct_option_index: number; positive_marks: number; negative_marks: number; status: string; published_at: string | null; closes_at: string | null }>();
    if (!poll || poll.status !== 'live') return errorResponse('Poll is not accepting responses.', 400, requestId);
    if (poll.closes_at && new Date(poll.closes_at).getTime() <= Date.now()) {
      return errorResponse('Poll timer has expired.', 400, requestId);
    }

    const isCorrect = parsed.data.selectedOptionIndex === poll.correct_option_index;
    const marksAwarded = isCorrect ? poll.positive_marks : -poll.negative_marks;
    const responseTimeMs = poll.published_at ? Math.max(0, Date.now() - new Date(poll.published_at).getTime()) : 0;

    await env.DB.prepare(
      `INSERT INTO live_class_poll_responses (id, poll_id, live_class_id, student_id, selected_option_index, is_correct, marks_awarded, response_time_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(generateId('presp'), pollId, classId, user.studentId, parsed.data.selectedOptionIndex, isCorrect ? 1 : 0, marksAwarded, responseTimeMs)
      .run();
    return jsonResponse({ submitted: true });
  }

  return null;
}
