import type { Env, QueueJobMessage } from './types.ts';
import { ClassroomHub, broadcastToHub } from './durable/ClassroomHub.ts';
import { errorResponse, jsonResponse, logStructured, withSecurityHeaders } from './lib/http.ts';
import { generateId } from './lib/crypto.ts';
import { sendTransactionalEmail, isEmailDeliveryConfigured } from './lib/email.ts';
import { isCloudflareStreamConfigured } from './lib/stream.ts';
import { handleAuthRoutes } from './routes/auth.ts';
import { handleCatalogAndLearningRoutes } from './routes/catalog.ts';
import { handleClassroomRoutes } from './routes/classroom.ts';
import { handlePaymentRoutes } from './routes/payments.ts';

export { ClassroomHub };

async function handleHealthCheck(env: Env, deep: boolean): Promise<Response> {
  let dbOk = false;
  if (deep) {
    try {
      await env.DB.prepare('SELECT 1 AS ok').first();
      dbOk = true;
    } catch {
      dbOk = false;
    }
  } else {
    dbOk = Boolean(env.DB);
  }
  const status = !deep || dbOk ? 200 : 503;
  return jsonResponse(
    {
      ok: status === 200,
      runtime: 'cloudflare-workers',
      environment: env.ENVIRONMENT || 'production',
      checks: {
        d1: dbOk,
        r2: Boolean(env.MEDIA_BUCKET),
        kv: Boolean(env.CACHE_KV),
        durableObjects: Boolean(env.CLASSROOM_HUB),
        queues: Boolean(env.JOBS_QUEUE),
        streamConfigured: isCloudflareStreamConfigured(env),
        emailConfigured: isEmailDeliveryConfigured(env),
        turnstileEnabled: env.TURNSTILE_ENABLED?.toLowerCase() === 'true',
      },
      time: new Date().toISOString(),
    },
    status,
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const requestId = generateId('req');
    const url = new URL(request.url);

    // Handle CORS preflight
    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return withSecurityHeaders(
        new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Portal-Role',
            'Access-Control-Max-Age': '86400',
          },
        }),
        request,
        env,
        requestId,
      );
    }

    // WebSocket upgrade -> Durable Object ClassroomHub (Hibernation API)
    if (url.pathname === '/ws' || url.pathname.startsWith('/ws/')) {
      const room = url.searchParams.get('classId') ? `class:${url.searchParams.get('classId')}` : 'global';
      const stub = env.CLASSROOM_HUB.get(env.CLASSROOM_HUB.idFromName(room));
      return stub.fetch(request);
    }

    if (url.pathname === '/api/health') return withSecurityHeaders(await handleHealthCheck(env, false), request, env, requestId);
    if (url.pathname === '/api/ready') return withSecurityHeaders(await handleHealthCheck(env, true), request, env, requestId);

    if (url.pathname.startsWith('/api/')) {
      try {
        const context = { request, env, url, requestId, params: {}, session: null, ctx };
        const res =
          (await handleAuthRoutes(context)) ??
          (await handleCatalogAndLearningRoutes(context)) ??
          (await handleClassroomRoutes(context)) ??
          (await handlePaymentRoutes(context)) ??
          errorResponse('API endpoint not found.', 404, requestId);
        return withSecurityHeaders(res, request, env, requestId);
      } catch (err) {
        logStructured('error', 'worker_unhandled_error', {
          requestId,
          method: request.method,
          path: url.pathname,
          message: (err instanceof Error ? err.message : String(err)).slice(0, 300),
        });
        return withSecurityHeaders(errorResponse('Internal server error. Please try again.', 500, requestId), request, env, requestId);
      }
    }

    // Serve Vite SPA static assets via Cloudflare CDN
    return env.ASSETS.fetch(request);
  },

  /**
   * Cloudflare Queues Consumer — idempotent async processing via `processed_jobs`.
   */
  async queue(batch: MessageBatch<QueueJobMessage>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      const job = msg.body;
      try {
        const seen = await env.DB.prepare(`SELECT 1 FROM processed_jobs WHERE job_id = ? LIMIT 1`).bind(job.jobId).first();
        if (seen) {
          msg.ack();
          continue;
        }

        if (job.type === 'send_email') {
          const sent = await sendTransactionalEmail(env, { to: job.to, subject: job.subject, html: job.html });
          if (!sent.ok) throw new Error(sent.error || 'email_send_failed');
        } else if (job.type === 'process_stream_recording') {
          if (job.liveInputUid) {
            const lc = await env.DB.prepare(
              `SELECT id, course_id, subject_id, chapter_id, title, started_at, ended_at, created_by_role, created_by_user_id
               FROM live_classes WHERE cf_live_input_uid = ? LIMIT 1`,
            )
              .bind(job.liveInputUid)
              .first<{
                id: string;
                course_id: string;
                subject_id: string;
                chapter_id: string;
                title: string;
                started_at: string | null;
                ended_at: string | null;
                created_by_role: string;
                created_by_user_id: string | null;
              }>();
            if (lc) {
              await env.DB.prepare(
                `INSERT INTO recorded_classes (
                  id, live_class_id, course_id, subject_id, chapter_id, title, thumbnail_url,
                  video_provider, cf_video_uid, duration_seconds, processing_status, class_started_at,
                  class_ended_at, is_published, created_by_role, created_by_user_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'cloudflare_stream', ?, ?, 'ready', ?, ?, 0, ?, ?)
                ON CONFLICT(cf_video_uid) DO UPDATE SET
                  duration_seconds = excluded.duration_seconds,
                  thumbnail_url = COALESCE(NULLIF(excluded.thumbnail_url, ''), recorded_classes.thumbnail_url),
                  processing_status = 'ready',
                  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
              )
                .bind(
                  generateId('rec'),
                  lc.id,
                  lc.course_id,
                  lc.subject_id,
                  lc.chapter_id,
                  lc.title,
                  job.thumbnailUrl || '',
                  job.videoUid,
                  job.durationSeconds || 0,
                  lc.started_at || new Date().toISOString(),
                  lc.ended_at,
                  lc.created_by_role,
                  lc.created_by_user_id,
                )
                .run();
            }
          }
        }

        await env.DB.prepare(`INSERT OR IGNORE INTO processed_jobs (job_id, job_type) VALUES (?, ?)`).bind(job.jobId, job.type).run();
        msg.ack();
      } catch (err) {
        logStructured('error', 'queue_job_failed', {
          jobId: job.jobId,
          type: job.type,
          attempts: msg.attempts,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 240),
        });
        msg.retry({ delaySeconds: Math.min(300, 15 * Math.pow(2, msg.attempts)) });
      }
    }
  },

  /**
   * Cloudflare Cron Triggers:
   * - Every minute: auto-close expired live MCQ polls and notify rooms
   * - Hourly: expire overdue enrollments & purge expired sessions/tokens
   */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const nowIso = new Date().toISOString();

    // Every minute: close expired live polls
    const expiredPolls = await env.DB.prepare(
      `SELECT id, live_class_id FROM live_class_polls WHERE status = 'live' AND closes_at IS NOT NULL AND closes_at <= ? LIMIT 50`,
    )
      .bind(nowIso)
      .all<{ id: string; live_class_id: string }>();

    if (expiredPolls.results.length > 0) {
      const stmts = expiredPolls.results.map((p) =>
        env.DB.prepare(`UPDATE live_class_polls SET status = 'closed', closed_at = ?, updated_at = ? WHERE id = ?`).bind(
          nowIso,
          nowIso,
          p.id,
        ),
      );
      await env.DB.batch(stmts);
      for (const p of expiredPolls.results) {
        ctx.waitUntil(broadcastToHub(env.CLASSROOM_HUB, `class:${p.live_class_id}`, 'poll:closed', { pollId: p.id }));
      }
    }

    // Hourly maintenance
    if (controller.cron === '0 * * * *') {
      await env.DB.batch([
        env.DB.prepare(`UPDATE enrollments SET status = 'expired' WHERE status = 'active' AND expires_at <= ?`).bind(nowIso),
        env.DB.prepare(`DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL`).bind(nowIso),
        env.DB.prepare(`DELETE FROM verification_tokens WHERE expires_at <= ?`).bind(nowIso),
      ]);
      logStructured('info', 'cron_hourly_cleanup_done', { at: nowIso });
    }
  },
};
