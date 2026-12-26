import { store } from './store.ts';
import { getSupabaseServiceClient, isSupabaseConfigured } from './supabase.ts';
import type { LiveQuizGlobalLock } from '../src/shared/types.ts';

export const GLOBAL_LIVE_QUIZ_CONFLICT_MESSAGE =
  'Another live MCQ session is currently active. Please wait until the ongoing session has been completed.';

export interface AcquireLockInput {
  examId: string;
  examTitle: string;
  sessionId: string;
  courseId: string;
  courseName: string;
  ownerRole: 'admin' | 'teacher';
  ownerId: string;
  ownerName: string;
}

// In-process FIFO mutex prevents concurrent HTTP requests from racing in local or DB mode
let mutexChain: Promise<void> = Promise.resolve();

async function withMutex<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const prev = mutexChain;
  mutexChain = prev.then(() => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function getLocalGlobalLiveLock(): LiveQuizGlobalLock {
  const db = store.read();
  return db.liveQuizGlobalLock && typeof db.liveQuizGlobalLock === 'object'
    ? db.liveQuizGlobalLock
    : { isLocked: false };
}

/**
 * Reads the authoritative global live MCQ lock state (DB first when connected).
 */
export async function getGlobalLiveLock(): Promise<LiveQuizGlobalLock> {
  if (isSupabaseConfigured()) {
    const client = getSupabaseServiceClient();
    if (client) {
      try {
        const { data, error } = await client
          .from('live_quiz_global_lock')
          .select('*')
          .eq('id', 'global')
          .maybeSingle();
        if (!error && data) {
          const lock: LiveQuizGlobalLock = {
            isLocked: Boolean(data.is_locked),
            activeExamId: data.active_exam_id || null,
            activeExamTitle: data.active_exam_title || null,
            activeSessionId: data.active_session_id || null,
            courseId: data.course_id || null,
            courseName: data.course_name || null,
            ownerRole: data.owner_role === 'teacher' ? 'teacher' : data.owner_role === 'admin' ? 'admin' : null,
            ownerId: data.owner_id || null,
            ownerName: data.owner_name || null,
            lockedAt: data.locked_at || null,
            heartbeatAt: data.heartbeat_at || null,
          };
          store.read().liveQuizGlobalLock = lock;
          return lock;
        }
      } catch {
        // Fall through to in-memory lock
      }
    }
  }
  return getLocalGlobalLiveLock();
}

/**
 * Atomically acquires the global single active live MCQ lock.
 * Enforces the rule that ONLY ONE live MCQ session may be active globally across Admin and Teachers.
 */
export async function tryAcquireGlobalLiveLock(input: AcquireLockInput): Promise<
  | { ok: true; lock: LiveQuizGlobalLock }
  | { ok: false; status: 409; error: string; lock: LiveQuizGlobalLock }
> {
  return withMutex(async () => {
    const nowIso = new Date().toISOString();
    const db = store.read();
    const localLock = getLocalGlobalLiveLock();

    // Check DB atomic RPC first when Supabase is configured and migrated
    if (isSupabaseConfigured()) {
      const client = getSupabaseServiceClient();
      if (client) {
        try {
          const { data: acquired, error } = await client.rpc('acquire_live_quiz_lock', {
            p_exam_id: input.examId,
            p_exam_title: input.examTitle,
            p_session_id: input.sessionId,
            p_course_id: input.courseId,
            p_course_name: input.courseName,
            p_owner_role: input.ownerRole,
            p_owner_id: input.ownerId,
            p_owner_name: input.ownerName,
          });
          if (!error) {
            if (acquired === true) {
              const lock: LiveQuizGlobalLock = {
                isLocked: true,
                activeExamId: input.examId,
                activeExamTitle: input.examTitle,
                activeSessionId: input.sessionId,
                courseId: input.courseId,
                courseName: input.courseName,
                ownerRole: input.ownerRole,
                ownerId: input.ownerId,
                ownerName: input.ownerName,
                lockedAt: nowIso,
                heartbeatAt: nowIso,
              };
              db.liveQuizGlobalLock = lock;
              return { ok: true, lock };
            }
            const current = await getGlobalLiveLock();
            return {
              ok: false,
              status: 409,
              error: GLOBAL_LIVE_QUIZ_CONFLICT_MESSAGE,
              lock: current,
            };
          }
          // Fall through to in-memory mutex check if RPC isn't migrated yet
          console.warn('[liveQuizLock] DB RPC unavailable, falling back to process mutex:', error.message);
        } catch (err) {
          console.warn('[liveQuizLock] DB RPC error, falling back to process mutex:', err instanceof Error ? err.message : err);
        }
      }
    }

    // In-process atomic fallback (also catches any active in-memory session)
    if (localLock.isLocked && localLock.activeSessionId && localLock.activeSessionId !== input.sessionId) {
      return {
        ok: false,
        status: 409,
        error: GLOBAL_LIVE_QUIZ_CONFLICT_MESSAGE,
        lock: localLock,
      };
    }

    const nextLock: LiveQuizGlobalLock = {
      isLocked: true,
      activeExamId: input.examId,
      activeExamTitle: input.examTitle,
      activeSessionId: input.sessionId,
      courseId: input.courseId,
      courseName: input.courseName,
      ownerRole: input.ownerRole,
      ownerId: input.ownerId,
      ownerName: input.ownerName,
      lockedAt: nowIso,
      heartbeatAt: nowIso,
    };
    db.liveQuizGlobalLock = nextLock;
    return { ok: true, lock: nextLock };
  });
}

/**
 * Releases the global lock if owned by `sessionId` (or unconditionally when `force` is true by Admin).
 */
export async function releaseGlobalLiveLock(options?: {
  sessionId?: string | null;
  force?: boolean;
}): Promise<{ ok: boolean; lock: LiveQuizGlobalLock }> {
  return withMutex(async () => {
    const sessionId = options?.sessionId || null;
    const force = Boolean(options?.force);

    if (isSupabaseConfigured()) {
      const client = getSupabaseServiceClient();
      if (client) {
        try {
          await client.rpc('release_live_quiz_lock', {
            p_session_id: sessionId,
            p_force: force,
          });
        } catch {
          // Non-fatal fallback to local clear
        }
      }
    }

    const db = store.read();
    const current = getLocalGlobalLiveLock();
    const shouldClear = force || !sessionId || current.activeSessionId === sessionId || !current.isLocked;
    if (shouldClear) {
      db.liveQuizGlobalLock = { isLocked: false };
      return { ok: true, lock: db.liveQuizGlobalLock };
    }
    return { ok: false, lock: current };
  });
}

/**
 * Resets the global lock for deterministic unit testing only.
 */
export function resetLocalGlobalLiveLockForTest(): void {
  store.read().liveQuizGlobalLock = { isLocked: false };
}
