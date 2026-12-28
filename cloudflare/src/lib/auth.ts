import type { Env, SessionClaims, UserRole } from '../types.ts';
import { generateId, generateOpaqueToken, signSessionToken, verifySessionToken } from './crypto.ts';
import { buildSessionCookie, parseCookies } from './http.ts';

export const ROLE_COOKIE_NAMES: Record<UserRole, string> = {
  student: 'adyansh_student_session',
  teacher: 'adyansh_teacher_session',
  admin: 'adyansh_admin_session',
};

const REVOKED_KV_PREFIX = 'revoked_jti:';
const SESSION_KV_PREFIX = 'sess:';

export function extractToken(
  request: Request,
  preferredRole?: UserRole,
): { token: string | null; viaCookie: boolean; cookieName?: string } {
  const auth = request.headers.get('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer && bearer !== 'null' && bearer !== 'undefined') {
      return { token: bearer, viaCookie: false };
    }
  }
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rolesToCheck: UserRole[] = preferredRole ? [preferredRole] : ['admin', 'teacher', 'student'];
  for (const role of rolesToCheck) {
    const cname = ROLE_COOKIE_NAMES[role];
    if (cookies[cname]) {
      return { token: cookies[cname], viaCookie: true, cookieName: cname };
    }
  }
  return { token: null, viaCookie: false };
}

export async function createPersistedSession(
  env: Env,
  user: {
    id: string;
    role: UserRole;
    name: string;
    email: string;
    studentId?: string;
    teacherId?: string;
    adminId?: string;
    mustChangePassword?: boolean;
  },
  request: Request,
  ttlMinutes = 480,
): Promise<{ token: string; cookie: string; claims: SessionClaims }> {
  const ttlSeconds = Math.max(300, Math.floor(ttlMinutes * 60));
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + ttlSeconds;
  const jti = generateOpaqueToken(16);
  const claims: SessionClaims = {
    sub: user.id,
    jti,
    role: user.role,
    name: user.name,
    email: user.email,
    studentId: user.studentId,
    teacherId: user.teacherId,
    adminId: user.adminId,
    mustChangePassword: user.mustChangePassword,
    exp: expSec,
  };
  const token = await signSessionToken(claims, env.SESSION_SECRET);
  const expiresAtIso = new Date(expSec * 1000).toISOString();
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ua = (request.headers.get('User-Agent') || '').slice(0, 200);

  await env.DB.prepare(
    `INSERT INTO sessions (id, jti, user_id, role, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(generateId('ses'), jti, user.id, user.role, ip, ua, expiresAtIso)
    .run();

  await env.CACHE_KV.put(`${SESSION_KV_PREFIX}${jti}`, JSON.stringify(claims), {
    expirationTtl: Math.min(ttlSeconds, 3600),
  });

  const isHttps = new URL(request.url).protocol === 'https:';
  const cookie = buildSessionCookie(ROLE_COOKIE_NAMES[user.role], token, ttlSeconds, isHttps);
  return { token, cookie, claims };
}

export async function verifyActiveSession(
  request: Request,
  env: Env,
  preferredRole?: UserRole,
): Promise<{ session: SessionClaims | null; viaCookie: boolean; token: string | null }> {
  const { token, viaCookie } = extractToken(request, preferredRole);
  if (!token) return { session: null, viaCookie, token: null };
  const claims = await verifySessionToken(token, env.SESSION_SECRET);
  if (!claims) return { session: null, viaCookie, token };
  if (preferredRole && claims.role !== preferredRole) return { session: null, viaCookie, token };

  // Fast KV revocation check
  const revoked = await env.CACHE_KV.get(`${REVOKED_KV_PREFIX}${claims.jti}`);
  if (revoked) return { session: null, viaCookie, token };

  // Check KV cache or fall back to authoritative D1 sessions row
  const cached = await env.CACHE_KV.get(`${SESSION_KV_PREFIX}${claims.jti}`);
  if (!cached) {
    const row = await env.DB.prepare(
      `SELECT revoked_at, expires_at FROM sessions WHERE jti = ? LIMIT 1`,
    )
      .bind(claims.jti)
      .first<{ revoked_at: string | null; expires_at: string }>();
    if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return { session: null, viaCookie, token };
    }
    const remaining = Math.max(60, Math.min(1800, claims.exp - Math.floor(Date.now() / 1000)));
    await env.CACHE_KV.put(`${SESSION_KV_PREFIX}${claims.jti}`, JSON.stringify(claims), {
      expirationTtl: remaining,
    });
  }

  return { session: claims, viaCookie, token };
}

export async function revokeSessionByJti(env: Env, jti: string, expSec?: number): Promise<void> {
  const nowIso = new Date().toISOString();
  await env.DB.prepare(`UPDATE sessions SET revoked_at = ? WHERE jti = ? AND revoked_at IS NULL`)
    .bind(nowIso, jti)
    .run();
  const ttl = Math.max(60, (expSec ?? Math.floor(Date.now() / 1000) + 3600) - Math.floor(Date.now() / 1000));
  await env.CACHE_KV.put(`${REVOKED_KV_PREFIX}${jti}`, '1', { expirationTtl: ttl });
  await env.CACHE_KV.delete(`${SESSION_KV_PREFIX}${jti}`);
}

export async function revokeAllUserSessions(env: Env, userId: string): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT jti, expires_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL`,
  )
    .bind(userId)
    .all<{ jti: string; expires_at: string }>();
  const nowIso = new Date().toISOString();
  await env.DB.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
    .bind(nowIso, userId)
    .run();
  for (const row of rows.results) {
    const expSec = Math.floor(new Date(row.expires_at).getTime() / 1000);
    const ttl = Math.max(60, expSec - Math.floor(Date.now() / 1000));
    await env.CACHE_KV.put(`${REVOKED_KV_PREFIX}${row.jti}`, '1', { expirationTtl: ttl });
    await env.CACHE_KV.delete(`${SESSION_KV_PREFIX}${row.jti}`);
  }
}

export async function checkLoginLockout(
  env: Env,
  keys: string[],
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const now = Date.now();
  for (const key of keys) {
    const row = await env.DB.prepare(`SELECT locked_until FROM login_attempts WHERE key = ? LIMIT 1`)
      .bind(key)
      .first<{ locked_until: string | null }>();
    if (row?.locked_until) {
      const untilMs = new Date(row.locked_until).getTime();
      if (untilMs > now) {
        return { locked: true, retryAfterSeconds: Math.ceil((untilMs - now) / 1000) };
      }
    }
  }
  return { locked: false, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(
  env: Env,
  keys: string[],
  maxFailures = 5,
  lockMinutes = 15,
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const nowIso = new Date().toISOString();
  const lockIso = new Date(Date.now() + lockMinutes * 60_000).toISOString();
  let locked = false;
  for (const key of keys) {
    await env.DB.prepare(
      `INSERT INTO login_attempts (key, failures, locked_until, updated_at)
       VALUES (?, 1, NULL, ?)
       ON CONFLICT(key) DO UPDATE SET
         failures = failures + 1,
         locked_until = CASE WHEN failures + 1 >= ? THEN ? ELSE locked_until END,
         updated_at = ?`,
    )
      .bind(key, nowIso, maxFailures, lockIso, nowIso)
      .run();
    const row = await env.DB.prepare(`SELECT failures FROM login_attempts WHERE key = ? LIMIT 1`)
      .bind(key)
      .first<{ failures: number }>();
    if ((row?.failures ?? 0) >= maxFailures) locked = true;
  }
  return { locked, retryAfterSeconds: locked ? lockMinutes * 60 : 0 };
}

export async function clearLoginFailures(env: Env, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const stmts = keys.map((k) => env.DB.prepare(`DELETE FROM login_attempts WHERE key = ?`).bind(k));
  await env.DB.batch(stmts);
}

// ---------------------------------------------------------------------------
// Strict RBAC / Ownership Guards
// ---------------------------------------------------------------------------

export async function verifyTeacherAssignedToCourse(
  env: Env,
  teacherId: string | undefined,
  courseId: string,
): Promise<boolean> {
  if (!teacherId || !courseId) return false;
  const row = await env.DB.prepare(
    `SELECT 1 AS ok FROM course_teachers WHERE teacher_id = ? AND course_id = ? LIMIT 1`,
  )
    .bind(teacherId, courseId)
    .first();
  return Boolean(row);
}

export async function verifyStudentEnrolledInCourse(
  env: Env,
  studentId: string | undefined,
  courseId: string,
): Promise<boolean> {
  if (!studentId || !courseId) return false;
  const nowIso = new Date().toISOString();
  const row = await env.DB.prepare(
    `SELECT 1 AS ok FROM enrollments
     WHERE student_id = ? AND course_id = ? AND status = 'active' AND expires_at > ? LIMIT 1`,
  )
    .bind(studentId, courseId, nowIso)
    .first();
  return Boolean(row);
}

export async function writeAuditLog(
  env: Env,
  entry: {
    actorUserId?: string | null;
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: string;
    ipAddress?: string;
  },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, actor_role, action, entity_type, entity_id, details, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      generateId('aud'),
      entry.actorUserId ?? null,
      entry.actorName,
      entry.actorRole,
      entry.action,
      entry.entityType,
      entry.entityId,
      (entry.details || '').slice(0, 1000),
      entry.ipAddress || '',
    )
    .run();
}

/**
 * Returns true once the initial Administrator account exists in D1
 * (or when ADMIN_PASSCODE is configured via Worker secret).
 * Used to block student registration and other account creation before Admin setup.
 */
export async function hasInitialAdmin(env: Env): Promise<boolean> {
  if (env.ADMIN_PASSCODE?.trim()) return true;
  const row = await env.DB.prepare(`SELECT id FROM administrators LIMIT 1`).first();
  return Boolean(row);
}
