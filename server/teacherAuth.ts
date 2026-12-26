import type { Request, Response, NextFunction } from 'express';
import { verifyToken } from './security.ts';
import { extractAdminTokenFromRequest, verifyCookieMutationOrigin } from './authCookies.ts';
import { store } from './store.ts';
import { resolveTeacherColors } from '../src/utils/teacherColors.ts';
import type { TeacherAccount, TeacherPublicInfo } from '../src/shared/types.ts';

export const TEACHER_SESSION_COOKIE_NAME = 'adyansh_teacher_session';

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function extractTeacherTokenFromRequest(req: Request): {
  token: string | undefined;
  viaCookie: boolean;
} {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer && bearer !== 'null' && bearer !== 'undefined') {
      return { token: bearer, viaCookie: false };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[TEACHER_SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: undefined, viaCookie: false };
}

function isSecureCookie(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  return proto === 'https' || process.env.NODE_ENV === 'production';
}

export function setTeacherSessionCookie(req: Request, res: Response, token: string, maxAgeMinutes = 480): void {
  const parts = [
    `${TEACHER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(60, Math.round(maxAgeMinutes * 60))}`,
  ];
  if (isSecureCookie(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearTeacherSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${TEACHER_SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureCookie(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * Strips passwordHash and returns a safe public projection of a teacher account.
 */
export function sanitizeTeacherPublic(t: TeacherAccount, includeCounts = false): TeacherPublicInfo {
  const { passwordHash: _hash, ...rest } = t;
  const resolvedColors = resolveTeacherColors(t);
  const withColors = {
    ...rest,
    bgColor: t.bgColor || resolvedColors.bgLight,
    bgColorDark: t.bgColorDark || resolvedColors.bgDark,
  };
  if (!includeCounts) return withColors;
  const assignedCourseIds = store
    .read()
    .courses.filter((c) => c.assignedTeacherId === t.id && c.status !== 'archived')
    .map((c) => c.id);
  return {
    ...withColors,
    assignedCourseIds,
    assignedCourseCount: assignedCourseIds.length,
  };
}

export interface AuthedTeacherRequest extends Request {
  teacher?: TeacherAccount;
  teacherId?: string;
}

/**
 * Middleware requiring a valid Teacher session token.
 * Reads authoritative account state (`isActive`, `mustChangePassword`) directly from the store —
 * never trusts client-supplied role or flags.
 */
export function requireTeacherAuth(options?: { allowPasswordChangePending?: boolean }) {
  return (req: AuthedTeacherRequest, res: Response, next: NextFunction): void => {
    const { token, viaCookie } = extractTeacherTokenFromRequest(req);
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'teacher') {
      res.status(401).json({ error: 'Teacher authentication required.' });
      return;
    }
    if (viaCookie && !verifyCookieMutationOrigin(req)) {
      res.status(403).json({ error: 'Cross-origin request blocked.' });
      return;
    }
    const teacher = (store.read().teachers || []).find((t) => t.id === payload.sub);
    if (!teacher) {
      res.status(401).json({ error: 'Teacher account no longer exists.' });
      return;
    }
    if (!teacher.isActive) {
      res.status(403).json({ error: 'Your teacher account has been deactivated. Contact the Administrator.' });
      return;
    }
    if (teacher.mustChangePassword && !options?.allowPasswordChangePending) {
      res.status(403).json({
        code: 'PASSWORD_CHANGE_REQUIRED',
        error: 'You must change your temporary password before accessing the Teacher Dashboard.',
      });
      return;
    }
    req.teacher = teacher;
    req.teacherId = teacher.id;
    next();
  };
}

// ============================================================
// Strict Course-Level Ownership Guards (Never trust client IDs)
// ============================================================

export function verifyTeacherOwnsCourse(teacherId: string, courseId: string): boolean {
  if (!teacherId || !courseId) return false;
  const course = store.read().courses.find((c) => c.id === courseId);
  return Boolean(course && course.assignedTeacherId === teacherId);
}

export function verifyTeacherOwnsSubject(teacherId: string, subjectId: string): { ok: boolean; courseId?: string } {
  const db = store.read();
  const subject = db.subjects.find((s) => s.id === subjectId);
  if (!subject) return { ok: false };
  return { ok: verifyTeacherOwnsCourse(teacherId, subject.courseId), courseId: subject.courseId };
}

export function verifyTeacherOwnsChapter(
  teacherId: string,
  chapterId: string,
): { ok: boolean; subjectId?: string; courseId?: string } {
  const db = store.read();
  const chapter = db.chapters.find((c) => c.id === chapterId);
  if (!chapter) return { ok: false };
  const sub = verifyTeacherOwnsSubject(teacherId, chapter.subjectId);
  return { ok: sub.ok, subjectId: chapter.subjectId, courseId: sub.courseId };
}

export function verifyTeacherOwnsMcqSet(
  teacherId: string,
  mcqSetId: string,
): { ok: boolean; chapterId?: string; subjectId?: string; courseId?: string } {
  const db = store.read();
  const set = db.mcqSets.find((m) => m.id === mcqSetId);
  if (!set) return { ok: false };
  const ch = verifyTeacherOwnsChapter(teacherId, set.chapterId);
  return { ok: ch.ok, chapterId: set.chapterId, subjectId: ch.subjectId, courseId: ch.courseId };
}

export function verifyTeacherOwnsQuestion(
  teacherId: string,
  questionId: string,
): { ok: boolean; mcqSetId?: string; courseId?: string } {
  const db = store.read();
  const q = db.questions.find((item) => item.id === questionId);
  if (!q) return { ok: false };
  const set = verifyTeacherOwnsMcqSet(teacherId, q.mcqSetId);
  return { ok: set.ok, mcqSetId: q.mcqSetId, courseId: set.courseId };
}

export function verifyTeacherOwnsExam(
  teacherId: string,
  examId: string,
): { ok: boolean; courseId?: string } {
  const db = store.read();
  const exam = db.examinations.find((e) => e.id === examId);
  if (!exam) return { ok: false };
  return { ok: verifyTeacherOwnsCourse(teacherId, exam.courseId), courseId: exam.courseId };
}
