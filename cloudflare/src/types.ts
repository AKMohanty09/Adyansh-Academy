export type UserRole = 'student' | 'teacher' | 'admin';

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  CACHE_KV: KVNamespace;
  CLASSROOM_HUB: DurableObjectNamespace;
  JOBS_QUEUE: Queue<QueueJobMessage>;

  // Public vars ([vars] in wrangler.toml)
  ENVIRONMENT: string;
  APP_NAME: string;
  TEACHER_EMAIL_DOMAIN: string;
  EMAIL_FROM_ADDRESS: string;
  ALLOWED_ORIGINS: string;
  TURNSTILE_ENABLED: string;

  // Secrets (set via `wrangler secret put`)
  SESSION_SECRET: string;
  SECRETS_ENCRYPTION_KEY: string;
  ADMIN_BOOTSTRAP_EMAIL?: string;
  ADMIN_PASSCODE?: string;
  TURNSTILE_SECRET_KEY?: string;
  CF_ACCOUNT_ID?: string;
  CF_STREAM_API_TOKEN?: string;
  CF_STREAM_WEBHOOK_SECRET?: string;
  CF_STREAM_SIGNING_KEY_ID?: string;
  CF_STREAM_SIGNING_KEY_PEM?: string;
  RESEND_API_KEY?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
}

export interface SessionClaims {
  sub: string; // user_id
  jti: string;
  role: UserRole;
  name: string;
  email: string;
  studentId?: string;
  teacherId?: string;
  adminId?: string;
  mustChangePassword?: boolean;
  exp: number;
}

export type QueueJobMessage =
  | {
      jobId: string;
      type: 'send_email';
      to: string;
      subject: string;
      html: string;
    }
  | {
      jobId: string;
      type: 'rebuild_leaderboard';
      mcqSetId: string;
    }
  | {
      jobId: string;
      type: 'process_stream_recording';
      videoUid: string;
      liveInputUid?: string;
      durationSeconds?: number;
      thumbnailUrl?: string;
    }
  | {
      jobId: string;
      type: 'dispatch_announcement';
      announcementId: string;
    };

export interface JsonApiContext {
  request: Request;
  env: Env;
  url: URL;
  requestId: string;
  params: Record<string, string>;
  session: SessionClaims | null;
  ctx: ExecutionContext;
}
