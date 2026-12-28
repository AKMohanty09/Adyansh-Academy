import { z } from 'zod';
import type { JsonApiContext } from '../types.ts';
import {
  hasInitialAdmin,
  verifyActiveSession,
  verifyStudentEnrolledInCourse,
  verifyTeacherAssignedToCourse,
  writeAuditLog,
} from '../lib/auth.ts';
import { generateId, hashPassword } from '../lib/crypto.ts';
import { errorResponse, jsonResponse, parseJsonBody, verifyCookieMutationOrigin } from '../lib/http.ts';
import { buildR2ObjectKey, getMaxUploadBytes, validateMimeType, verifyMagicBytes, type MediaCategory } from '../lib/r2.ts';
import { broadcastToHub } from '../durable/ClassroomHub.ts';

export async function handleCatalogAndLearningRoutes(c: JsonApiContext): Promise<Response | null> {
  const { request, env, url, requestId } = c;
  const path = url.pathname;
  const method = request.method.toUpperCase();

  // ---- Public platform info (KV cached 60s + live setupRequired flag) ----
  if (method === 'GET' && path === '/api/public/platform-info') {
    const setupRequired = !(await hasInitialAdmin(env));
    const cached = await env.CACHE_KV.get<Record<string, unknown>>('public:platform_info', 'json');
    if (cached) return jsonResponse({ ...cached, setupRequired });
    const row = await env.DB.prepare(`SELECT value_json FROM application_settings WHERE key = 'platform' LIMIT 1`).first<{
      value_json: string;
    }>();
    const info = row ? (JSON.parse(row.value_json) as Record<string, unknown>) : { platformName: env.APP_NAME || 'Adyansh Academy' };
    await env.CACHE_KV.put('public:platform_info', JSON.stringify(info), { expirationTtl: 60 });
    return jsonResponse({ ...info, setupRequired });
  }

  // ---- Private R2 Media Upload (Admin / Teacher / Student avatar) ----
  if (method === 'POST' && path === '/api/media/upload') {
    const auth = await verifyActiveSession(request, env);
    if (!auth.session) return errorResponse('Authentication required.', 401, requestId);
    if (auth.viaCookie && !verifyCookieMutationOrigin(request, env)) {
      return errorResponse('Cross-origin request blocked.', 403, requestId);
    }

    const form = await request.formData();
    const file = form.get('file');
    const category = String(form.get('category') || 'document') as MediaCategory;
    const courseId = form.get('courseId') ? String(form.get('courseId')) : null;
    if (!(file instanceof File)) return errorResponse('File upload is required.', 400, requestId);
    if (!validateMimeType(file.type)) return errorResponse('Unsupported file type.', 415, requestId);
    if (file.size <= 0 || file.size > getMaxUploadBytes(category)) {
      return errorResponse('File exceeds maximum allowed size.', 413, requestId);
    }

    if (category === 'study_material') {
      if (auth.session.role === 'student') return errorResponse('Forbidden.', 403, requestId);
      if (auth.session.role === 'teacher' && (!courseId || !(await verifyTeacherAssignedToCourse(env, auth.session.teacherId, courseId)))) {
        return errorResponse('You are not assigned to this course.', 403, requestId);
      }
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!verifyMagicBytes(bytes, file.type)) {
      return errorResponse('File content does not match declared MIME type.', 400, requestId);
    }
    const r2Key = buildR2ObjectKey(category, file.type, courseId);
    if (!r2Key) return errorResponse('Could not generate storage key.', 400, requestId);

    const isPublic = category === 'course_thumbnail' || category === 'category_icon' || category === 'brand_logo';
    await env.MEDIA_BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: file.type },
      customMetadata: { uploadedBy: auth.session.sub, category },
    });

    const id = generateId('med');
    await env.DB.prepare(
      `INSERT INTO media_objects (id, r2_key, category, course_id, original_filename, mime_type, size_bytes, is_public, uploaded_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, r2Key, category, courseId, file.name.slice(0, 160), file.type, file.size, isPublic ? 1 : 0, auth.session.sub)
      .run();

    return jsonResponse({ id, url: `/api/media/${id}`, mimeType: file.type, sizeBytes: file.size }, 201);
  }

  // ---- Authorized R2 Media Download / Stream ----
  const mediaMatch = path.match(/^\/api\/media\/([a-zA-Z0-9_-]+)$/);
  if (method === 'GET' && mediaMatch) {
    const mediaId = mediaMatch[1];
    const meta = await env.DB.prepare(
      `SELECT id, r2_key, course_id, original_filename, mime_type, is_public FROM media_objects WHERE id = ? LIMIT 1`,
    )
      .bind(mediaId)
      .first<{ id: string; r2_key: string; course_id: string | null; original_filename: string; mime_type: string; is_public: number }>();
    if (!meta) return errorResponse('File not found.', 404, requestId);

    if (!meta.is_public) {
      const auth = await verifyActiveSession(request, env);
      if (!auth.session) return errorResponse('Authentication required to view this file.', 401, requestId);
      if (meta.course_id) {
        if (auth.session.role === 'student' && !(await verifyStudentEnrolledInCourse(env, auth.session.studentId, meta.course_id))) {
          return errorResponse('Active course enrollment required.', 403, requestId);
        }
        if (auth.session.role === 'teacher' && !(await verifyTeacherAssignedToCourse(env, auth.session.teacherId, meta.course_id))) {
          return errorResponse('Not assigned to this course.', 403, requestId);
        }
      }
    }

    const obj = await env.MEDIA_BUCKET.get(meta.r2_key);
    if (!obj) return errorResponse('Stored object missing.', 404, requestId);
    const safeName = meta.original_filename.replace(/["\r\n]/g, '_');
    return new Response(obj.body, {
      headers: {
        'Content-Type': meta.mime_type,
        'Content-Disposition': meta.is_public ? 'inline' : `inline; filename="${safeName}"`,
        'Cache-Control': meta.is_public ? 'public, max-age=86400' : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // ---- Student: Published Courses & Course Hierarchy ----
  if (method === 'GET' && path === '/api/student/courses') {
    const courses = await env.DB.prepare(
      `SELECT id, category_id, subcategory_id, name, description, thumbnail_url, is_free, price_inr, original_price_inr, validity_days, status
       FROM courses WHERE status = 'published' ORDER BY sort_order ASC, created_at DESC`,
    ).all();
    return jsonResponse({ courses: courses.results });
  }

  const hierMatch = path.match(/^\/api\/student\/courses\/([^/]+)\/hierarchy$/);
  if (method === 'GET' && hierMatch) {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session) return errorResponse('Student authentication required.', 401, requestId);
    const courseId = decodeURIComponent(hierMatch[1]);
    if (!(await verifyStudentEnrolledInCourse(env, auth.session.studentId, courseId))) {
      return errorResponse('Enroll in this course to access its subjects and MCQ sets.', 403, requestId);
    }
    const [subjects, chapters, mcqSets, materials] = await Promise.all([
      env.DB.prepare(`SELECT * FROM subjects WHERE course_id = ? ORDER BY sort_order ASC`).bind(courseId).all(),
      env.DB.prepare(
        `SELECT ch.* FROM chapters ch JOIN subjects s ON s.id = ch.subject_id WHERE s.course_id = ? AND ch.is_published = 1 ORDER BY ch.sort_order ASC`,
      )
        .bind(courseId)
        .all(),
      env.DB.prepare(
        `SELECT m.* FROM mcq_sets m JOIN chapters ch ON ch.id = m.chapter_id JOIN subjects s ON s.id = ch.subject_id
         WHERE s.course_id = ? AND m.status = 'published' ORDER BY m.sort_order ASC`,
      )
        .bind(courseId)
        .all(),
      env.DB.prepare(
        `SELECT id, course_id, subject_id, chapter_id, title, description, material_type, source_type, media_object_id, external_url
         FROM study_materials WHERE course_id = ? ORDER BY created_at DESC`,
      )
        .bind(courseId)
        .all(),
    ]);
    return jsonResponse({
      subjects: subjects.results,
      chapters: chapters.results,
      mcqSets: mcqSets.results,
      studyMaterials: materials.results,
    });
  }

  // ---- Student: Start Exam / Practice Attempt ----
  if (method === 'POST' && path === '/api/student/practice/start') {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z.object({ mcqSetId: z.string().min(1) }).safeParse(body.data);
    if (!parsed.success) return errorResponse('mcqSetId is required.', 400, requestId);

    const setRow = await env.DB.prepare(
      `SELECT m.id, m.title, m.duration_minutes, s.course_id
       FROM mcq_sets m
       JOIN chapters ch ON ch.id = m.chapter_id
       JOIN subjects s ON s.id = ch.subject_id
       WHERE m.id = ? AND m.status = 'published' LIMIT 1`,
    )
      .bind(parsed.data.mcqSetId)
      .first<{ id: string; title: string; duration_minutes: number; course_id: string }>();
    if (!setRow) return errorResponse('MCQ set not found.', 404, requestId);
    if (!(await verifyStudentEnrolledInCourse(env, auth.session.studentId, setRow.course_id))) {
      return errorResponse('Course enrollment required.', 403, requestId);
    }

    const attemptId = generateId('att');
    const startedAt = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO exam_attempts (id, student_id, mcq_set_id, status, started_at) VALUES (?, ?, ?, 'in_progress', ?)`,
    )
      .bind(attemptId, auth.session.studentId, setRow.id, startedAt)
      .run();

    const qs = await env.DB.prepare(
      `SELECT id, question_text, difficulty, topic_tag, image_url FROM questions WHERE mcq_set_id = ?`,
    )
      .bind(setRow.id)
      .all<{ id: string; question_text: string; difficulty: string; topic_tag: string; image_url: string }>();
    const opts = await env.DB.prepare(
      `SELECT o.question_id, o.option_index, o.option_text
       FROM question_options o JOIN questions q ON q.id = o.question_id
       WHERE q.mcq_set_id = ? ORDER BY o.option_index ASC`,
    )
      .bind(setRow.id)
      .all<{ question_id: string; option_index: number; option_text: string }>();

    const optMap = new Map<string, string[]>();
    for (const o of opts.results) {
      const arr = optMap.get(o.question_id) || ['', '', '', ''];
      arr[o.option_index] = o.option_text;
      optMap.set(o.question_id, arr);
    }
    return jsonResponse({
      attemptId,
      mcqSetId: setRow.id,
      durationMinutes: setRow.duration_minutes,
      startedAt,
      // Never leak correct_option_index or explanations before submission!
      questions: qs.results.map((q) => ({
        id: q.id,
        questionText: q.question_text,
        options: optMap.get(q.id) || ['', '', '', ''],
        difficulty: q.difficulty,
        topicTag: q.topic_tag,
        imageUrl: q.image_url,
      })),
    });
  }

  // ---- Student: Save Answer ----
  const ansMatch = path.match(/^\/api\/student\/practice\/([^/]+)\/answer$/);
  if (method === 'POST' && ansMatch) {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const attemptId = decodeURIComponent(ansMatch[1]);
    const body = await parseJsonBody(request, 8_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        questionId: z.string().min(1),
        selectedIndex: z.number().int().min(0).max(3).nullable(),
        isMarkedForReview: z.boolean().optional().default(false),
        responseTimeSeconds: z.number().min(0).max(3600).optional(),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse('Invalid answer payload.', 400, requestId);

    const owned = await env.DB.prepare(
      `SELECT id FROM exam_attempts WHERE id = ? AND student_id = ? AND status = 'in_progress' LIMIT 1`,
    )
      .bind(attemptId, auth.session.studentId)
      .first();
    if (!owned) return errorResponse('Active attempt not found.', 404, requestId);

    await env.DB.prepare(
      `INSERT INTO exam_answers (attempt_id, question_id, selected_index, is_marked_for_review, response_time_seconds, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET
         selected_index = excluded.selected_index,
         is_marked_for_review = excluded.is_marked_for_review,
         response_time_seconds = COALESCE(excluded.response_time_seconds, exam_answers.response_time_seconds),
         updated_at = excluded.updated_at`,
    )
      .bind(
        attemptId,
        parsed.data.questionId,
        parsed.data.selectedIndex,
        parsed.data.isMarkedForReview ? 1 : 0,
        parsed.data.responseTimeSeconds ?? null,
        new Date().toISOString(),
      )
      .run();
    return jsonResponse({ saved: true });
  }

  // ---- Student: Atomic Submit Attempt (D1 partial UNIQUE index guarantees ONE official attempt) ----
  const subMatch = path.match(/^\/api\/student\/practice\/([^/]+)\/submit$/);
  if (method === 'POST' && subMatch) {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const attemptId = decodeURIComponent(subMatch[1]);
    const attempt = await env.DB.prepare(
      `SELECT id, student_id, mcq_set_id, status, started_at, is_official FROM exam_attempts WHERE id = ? AND student_id = ? LIMIT 1`,
    )
      .bind(attemptId, auth.session.studentId)
      .first<{ id: string; student_id: string; mcq_set_id: string; status: string; started_at: string; is_official: number }>();
    if (!attempt) return errorResponse('Attempt not found.', 404, requestId);
    if (attempt.status === 'submitted') {
      const existingResult = await env.DB.prepare(`SELECT * FROM exam_results WHERE attempt_id = ? LIMIT 1`).bind(attempt.id).first();
      return jsonResponse({ result: existingResult, isOfficial: Boolean(attempt.is_official) });
    }

    const setRow = await env.DB.prepare(`SELECT marks_per_correct, negative_marking FROM mcq_sets WHERE id = ? LIMIT 1`)
      .bind(attempt.mcq_set_id)
      .first<{ marks_per_correct: number; negative_marking: number }>();
    if (!setRow) return errorResponse('MCQ set missing.', 404, requestId);

    const [qs, ans, priorOfficial] = await Promise.all([
      env.DB.prepare(`SELECT id, correct_option_index FROM questions WHERE mcq_set_id = ?`).bind(attempt.mcq_set_id).all<{
        id: string;
        correct_option_index: number;
      }>(),
      env.DB.prepare(`SELECT question_id, selected_index FROM exam_answers WHERE attempt_id = ?`).bind(attempt.id).all<{
        question_id: string;
        selected_index: number | null;
      }>(),
      env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM exam_attempts WHERE student_id = ? AND mcq_set_id = ? AND status = 'submitted'`,
      )
        .bind(auth.session.studentId, attempt.mcq_set_id)
        .first<{ cnt: number }>(),
    ]);

    const ansMap = new Map(ans.results.map((r) => [r.question_id, r.selected_index]));
    let correct = 0;
    let incorrect = 0;
    let unattempted = 0;
    for (const q of qs.results) {
      const sel = ansMap.get(q.id);
      if (sel === null || sel === undefined) unattempted += 1;
      else if (sel === q.correct_option_index) correct += 1;
      else incorrect += 1;
    }
    const attempted = correct + incorrect;
    const total = qs.results.length;
    const maxMarks = total * setRow.marks_per_correct;
    const marksObtained = Number((correct * setRow.marks_per_correct).toFixed(2));
    const negativeMarks = Number((incorrect * setRow.negative_marking).toFixed(2));
    const finalScore = Number((marksObtained - negativeMarks).toFixed(2));
    const percentage = maxMarks > 0 ? Number(((finalScore / maxMarks) * 100).toFixed(2)) : 0;
    const accuracy = attempted > 0 ? Number(((correct / attempted) * 100).toFixed(2)) : 0;
    const timeTaken = Math.max(1, Math.floor((Date.now() - new Date(attempt.started_at).getTime()) / 1000));
    const isOfficial = (priorOfficial?.cnt ?? 0) === 0;
    const nowIso = new Date().toISOString();

    const stmts = [
      env.DB.prepare(
        `UPDATE exam_attempts SET status = 'submitted', is_official = ?, attempt_number = ?, submitted_at = ?
         WHERE id = ? AND status = 'in_progress'`,
      ).bind(isOfficial ? 1 : 0, (priorOfficial?.cnt ?? 0) + 1, nowIso, attempt.id),
      env.DB.prepare(
        `INSERT INTO exam_results (attempt_id, student_id, mcq_set_id, total_questions, attempted, correct, incorrect, unattempted,
           marks_obtained, negative_marks, final_score, max_marks, percentage, accuracy, time_taken_seconds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        attempt.id,
        auth.session.studentId,
        attempt.mcq_set_id,
        total,
        attempted,
        correct,
        incorrect,
        unattempted,
        marksObtained,
        negativeMarks,
        finalScore,
        maxMarks,
        percentage,
        accuracy,
        timeTaken,
      ),
    ];
    if (isOfficial) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO leaderboard_entries (mcq_set_id, student_id, attempt_id, secured_marks, total_marks, percentage, accuracy,
             correct_count, incorrect_count, unattempted_count, time_taken_seconds, submitted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(mcq_set_id, student_id) DO NOTHING`,
        ).bind(
          attempt.mcq_set_id,
          auth.session.studentId,
          attempt.id,
          finalScore,
          maxMarks,
          percentage,
          accuracy,
          correct,
          incorrect,
          unattempted,
          timeTaken,
          nowIso,
        ),
      );
    }
    await env.DB.batch(stmts);
    if (isOfficial) {
      c.ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, 'global', 'practice:leaderboard_updated', { mcqSetId: attempt.mcq_set_id }));
    }
    return jsonResponse({
      isOfficial,
      result: { totalQuestions: total, attempted, correct, incorrect, unattempted, marksObtained, negativeMarks, finalScore, maxMarks, percentage, accuracy, timeTakenSeconds: timeTaken },
    });
  }

  // ---- Student: Leaderboard (Indexed query, fast for 5,000+ concurrent viewers) ----
  const lbMatch = path.match(/^\/api\/student\/practice\/([^/]+)\/leaderboard$/);
  if (method === 'GET' && lbMatch) {
    const auth = await verifyActiveSession(request, env, 'student');
    if (!auth.session?.studentId) return errorResponse('Student authentication required.', 401, requestId);
    const mcqSetId = decodeURIComponent(lbMatch[1]);
    const rows = await env.DB.prepare(
      `SELECT l.student_id, u.full_name AS display_name, l.secured_marks, l.total_marks, l.percentage, l.accuracy,
              l.correct_count, l.incorrect_count, l.unattempted_count, l.time_taken_seconds, l.submitted_at
       FROM leaderboard_entries l
       JOIN students s ON s.id = l.student_id
       JOIN users u ON u.id = s.user_id
       WHERE l.mcq_set_id = ?
       ORDER BY l.secured_marks DESC, l.accuracy DESC, l.time_taken_seconds ASC
       LIMIT 100`,
    )
      .bind(mcqSetId)
      .all();
    return jsonResponse({
      mcqSetId,
      leaderboard: rows.results.map((r, i) => ({ rank: i + 1, ...r })),
    });
  }

  // ---- Admin: Create Teacher Account ----
  if (method === 'POST' && path === '/api/admin/teachers') {
    const auth = await verifyActiveSession(request, env, 'admin');
    if (!auth.session) return errorResponse('Admin authentication required.', 401, requestId);
    const body = await parseJsonBody(request, 12_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120),
        email: z.string().trim().email().transform((s) => s.toLowerCase()),
        mobile: z.string().trim().max(24).optional().default(''),
        tempPassword: z.string().min(8).max(128),
        experience: z.string().trim().max(120).optional().default(''),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid teacher data.', 400, requestId);

    const userId = generateId('usr');
    const teacherId = generateId('tch');
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (id, email, password_hash, role, full_name, mobile, must_change_password, email_verified_at)
         VALUES (?, ?, ?, 'teacher', ?, ?, 1, ?)`,
      ).bind(userId, parsed.data.email, await hashPassword(parsed.data.tempPassword), parsed.data.fullName, parsed.data.mobile, new Date().toISOString()),
      env.DB.prepare(`INSERT INTO teachers (id, user_id, experience) VALUES (?, ?, ?)`).bind(teacherId, userId, parsed.data.experience),
    ]);
    await writeAuditLog(env, {
      actorUserId: auth.session.sub,
      actorName: auth.session.name,
      actorRole: 'admin',
      action: 'Teacher Created',
      entityType: 'teacher',
      entityId: teacherId,
    });
    return jsonResponse({ teacher: { id: teacherId, userId, fullName: parsed.data.fullName, email: parsed.data.email } }, 201);
  }

  // ---- Admin: Create Course ----
  if (method === 'POST' && path === '/api/admin/courses') {
    const auth = await verifyActiveSession(request, env, 'admin');
    if (!auth.session) return errorResponse('Admin authentication required.', 401, requestId);
    const body = await parseJsonBody(request, 24_000);
    if (!body.ok) return body.response;
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(160),
        description: z.string().max(10_000).optional().default(''),
        categoryId: z.string().optional(),
        isFree: z.boolean().optional().default(false),
        priceInr: z.number().min(0).optional().default(0),
        validityDays: z.number().int().min(1).max(3650).optional().default(365),
        status: z.enum(['draft', 'published', 'archived']).optional().default('draft'),
      })
      .safeParse(body.data);
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || 'Invalid course data.', 400, requestId);

    const courseId = generateId('crs');
    await env.DB.prepare(
      `INSERT INTO courses (id, category_id, name, description, is_free, price_inr, validity_days, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(courseId, parsed.data.categoryId ?? null, parsed.data.name, parsed.data.description, parsed.data.isFree ? 1 : 0, parsed.data.priceInr, parsed.data.validityDays, parsed.data.status)
      .run();
    c.ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, 'global', 'course:updated', { courseId }));
    return jsonResponse({ course: { id: courseId, ...parsed.data } }, 201);
  }

  return null;
}
