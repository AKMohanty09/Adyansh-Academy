# ADYANSH ACADEMY — Setup, Integration & Deployment Guide

## 1. Confirmed Production Architecture
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 (light & dark themes preserved)
- **Backend**: Node.js + Express + WebSocket (`server.ts`)
- **Primary Database**: **Supabase PostgreSQL** (single source of truth; no AWS RDS migration)
- **Media Storage**: **AWS S3** (private bucket, AES-256 SSE, presigned uploads)
- **Media Delivery**: **AWS CloudFront** (OAC + canned & HLS wildcard signed URLs)
- **Live Streaming**: **Amazon IVS** (low-latency OBS broadcast, optional ES384 signed playback JWTs, S3 auto-recording, EventBridge webhook)
- **Cache & Distributed Rate Limits**: **Upstash Redis REST** (with bounded in-memory fallback)

See `/docs/AWS_PRODUCTION_SETUP.md` for full S3, CloudFront, IAM, IVS, EventBridge, authentication, and backup instructions.

---

## 2. Environment Variables
Copy `.env.example` to `.env` (or configure via your hosting platform's secret manager — never commit secrets):

- **Database**: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server-side only; RLS blocks `anon`/`authenticated`)
- **Auth & Security**: `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY` (32+ random bytes for encrypting IVS stream keys at rest), `ADMIN_EMAIL`, `ADMIN_PASSCODE` (optional env override), `TEACHER_EMAIL_DOMAIN`
- **AWS S3 & CloudFront**: `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET`, `AWS_CLOUDFRONT_DOMAIN`, `AWS_CLOUDFRONT_KEY_PAIR_ID`, `AWS_CLOUDFRONT_PRIVATE_KEY`
- **Amazon IVS**: `AWS_IVS_REGION`, `AWS_IVS_RECORDING_CONFIG_ARN`, `AWS_IVS_PLAYBACK_KEY_ARN`, `AWS_IVS_PLAYBACK_PRIVATE_KEY`, `IVS_WEBHOOK_SECRET`
- **Redis**: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
- **Telegram**: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `MINI_APP_URL`
- **Payments**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `UPI_ID`, `UPI_MERCHANT_NAME`, `PAYMENT_WEBHOOK_SECRET`

---

## 3. Supabase SQL Scripts (Run Manually in Supabase SQL Editor)
- **Brand-New Empty Database**: Run `/database/supabase-production-fresh-schema.sql`
- **Existing Live Production Database (Preserves All Data & Legacy Columns)**: Run `/database/migrations/20261228_live_supabase_reconciliation_aws_ivs.sql` (Section A read-only preflight → Section B additive transaction → Section C verification)

*Note: Never skip taking a manual Supabase backup before running production SQL.*

---

## 4. Build, Test & Run
```bash
npm install
npx tsx --test server/*.test.ts src/utils/*.test.ts
npm run build
npm start
```
The server listens on port `3000` (configure `PORT` in your container runtime). Health & readiness probes:
- `GET /api/health` — non-secret integration status flags
- `GET /api/ready` — load-balancer readiness probe (database + Redis connectivity + media config booleans)

---

## 5. Horizontal Scaling & Staging Load Testing
For 5,000+ concurrent learners:
1. Run multiple stateless Node.js instances behind an HTTPS load balancer with sticky sessions for WebSocket upgrades (or add a Redis pub/sub adapter for multi-node live chat broadcasts).
2. Enable **Upstash Redis** so rate limiting, cache invalidation (`SCAN`), and login lockouts are shared across instances.
3. Serve all live video via **Amazon IVS CDN** and recorded HLS/PDFs via **CloudFront signed URLs** so Node.js never proxies heavy video bytes.
4. Run the included configurable load-test script against **staging** before launch:
   ```bash
   node scripts/load-test.mjs --url https://<staging-domain> --concurrency 200 --duration 30
   ```
