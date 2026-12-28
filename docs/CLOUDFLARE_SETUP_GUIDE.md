# ADYANSH ACADEMY — Step-by-Step Cloudflare & Razorpay Integration Guide

This repository uses a **100% Cloudflare-managed backend** under `/cloudflare/` with **Razorpay payments already integrated**. All Supabase, AWS (RDS/S3/CloudFront/IVS), and Upstash Redis code, SQL schemas, and packages have been removed.

> **Important**: No Cloudflare resources have been created automatically and no SQL has been executed against your Cloudflare account. Follow these steps in order using your own Cloudflare account.

---

## What Is Already Built & Integrated

- **Cloudflare Workers Backend** (`/cloudflare/src/worker.ts`) — All REST APIs, authentication, RBAC, security headers, Cron Triggers, Queues, and WebSocket routing.
- **Cloudflare D1 Database Schema** (`/cloudflare/schema.sql`) — Complete 40-table normalized relational SQLite schema with foreign keys, constraints, and indexes.
- **Cloudflare R2 Private Storage** (`/cloudflare/src/lib/r2.ts`) — Authenticated upload/download of PDFs, notes, images, and avatars.
- **Cloudflare Stream Live & VOD** (`/cloudflare/src/lib/stream.ts`, `/cloudflare/src/routes/classroom.ts`) — OBS RTMPS live streaming, auto-recording, signed playback tokens, and Stream webhook ingestion.
- **Cloudflare KV & Durable Objects** (`/cloudflare/src/durable/ClassroomHub.ts`) — Sessions, revocation list, rate limits, and real-time classroom WebSockets.
- **Cloudflare Queues & Cron Triggers** — Background emails, recording indexing, per-minute poll closing, and hourly expiry cleanup.
- **Razorpay Payments (Integrated)** (`/cloudflare/src/routes/payments.ts`, `/server/razorpay.ts`) — Server-side order creation, coupons, HMAC signature verification, idempotent webhooks (`/api/webhooks/razorpay`), and automatic course enrollment activation.
- **Admin-First Registration Lock (Enforced)** — On a fresh database, **only the first Administrator account can be registered** (`/api/auth/admin/setup`). Student registration (`POST /api/auth/student/register`) is blocked with `403 Forbidden` until at least one Admin account exists. Teachers and other users can only be created by the Admin after login.

---

## Step 1 — Install Wrangler & Sign In to Cloudflare

Run these commands locally in your project folder:
```bash
npm install -g wrangler
wrangler login
```

---

## Step 2 — Create Cloudflare D1 Database & Load the Schema

```bash
# 1. Create production & dev D1 databases
wrangler d1 create adyansh-academy-db
wrangler d1 create adyansh-academy-db-dev
```
Copy the returned `database_id` values and paste them into `/cloudflare/wrangler.toml` under `[[d1_databases]]` (both `prod` and `dev`).

Then create all 40 tables:
```bash
npm run cf:db:init
# Or explicitly:
wrangler d1 execute adyansh-academy-db --file=cloudflare/schema.sql --remote
wrangler d1 execute adyansh-academy-db-dev --file=cloudflare/schema.sql --remote
```

---

## Step 3 — Create Cloudflare KV Namespaces

```bash
wrangler kv namespace create CACHE_KV
wrangler kv namespace create CACHE_KV --env dev
```
Copy the returned `id` values into `/cloudflare/wrangler.toml` under `[[kv_namespaces]]`.

---

## Step 4 — Create Cloudflare R2 Buckets (Keep Private)

```bash
wrangler r2 bucket create adyansh-academy-media
wrangler r2 bucket create adyansh-academy-media-dev
```
Keep both buckets **private** (do NOT enable public access). Files are served exclusively through `/api/media/:id` after role/enrollment checks.

---

## Step 5 — Create Cloudflare Queues

```bash
wrangler queues create adyansh-academy-jobs
wrangler queues create adyansh-academy-jobs-dlq
wrangler queues create adyansh-academy-jobs-dev
```

---

## Step 6 — Connect Cloudflare Stream (Live Classes & Recordings)

1. Open **Cloudflare Dashboard → Stream** and enable Stream.
2. Go to **My Profile → API Tokens → Create Token** with **Account → Stream → Edit**.
3. Register a Stream Webhook URL pointing to:
   `https://<your-domain>/api/webhooks/cloudflare-stream`
4. Save the Account ID, API Token, and Webhook Secret for Step 9.

---

## Step 7 — Connect Turnstile (Bot Protection) & Resend (Email)

1. In **Cloudflare Dashboard → Turnstile**, create a widget for your domain. Save the **Secret Key** for Step 9, and set `TURNSTILE_ENABLED = "true"` in `/cloudflare/wrangler.toml`.
2. In **Resend** ([resend.com](https://resend.com)), verify your sending domain, set `EMAIL_FROM_ADDRESS` in `/cloudflare/wrangler.toml`, and save `RESEND_API_KEY` for Step 9.

---

## Step 8 — Connect Razorpay (Already Integrated in Code)

1. In **Razorpay Dashboard → Settings → API Keys**, copy your **Key ID** and **Key Secret**.
2. In **Razorpay Dashboard → Settings → Webhooks**, add:
   `https://<your-domain>/api/webhooks/razorpay`
   and subscribe to `payment.captured` (plus refund events).
3. Copy the **Webhook Secret** for Step 9.

---

## Step 9 — Set Worker Secrets & Deploy

Never paste secrets into chat or commit them to Git. Set each secret securely via Wrangler:
```bash
wrangler secret put SESSION_SECRET --config cloudflare/wrangler.toml
wrangler secret put SECRETS_ENCRYPTION_KEY --config cloudflare/wrangler.toml
wrangler secret put CF_ACCOUNT_ID --config cloudflare/wrangler.toml
wrangler secret put CF_STREAM_API_TOKEN --config cloudflare/wrangler.toml
wrangler secret put CF_STREAM_WEBHOOK_SECRET --config cloudflare/wrangler.toml
wrangler secret put TURNSTILE_SECRET_KEY --config cloudflare/wrangler.toml
wrangler secret put RESEND_API_KEY --config cloudflare/wrangler.toml
wrangler secret put RAZORPAY_KEY_ID --config cloudflare/wrangler.toml
wrangler secret put RAZORPAY_KEY_SECRET --config cloudflare/wrangler.toml
wrangler secret put RAZORPAY_WEBHOOK_SECRET --config cloudflare/wrangler.toml
```

Now build the frontend and deploy the Cloudflare Worker:
```bash
npm run cf:deploy
```

---

## Step 10 — First-Time Admin Setup (Required Before Any Other Account)

1. Open your deployed site (`https://<your-domain>/admin`).
2. Because no Admin exists yet, the **First-Time Admin Setup** screen opens automatically (`setupRequired: true`).
3. Create your **Super Admin** account with your email and a strong password.
4. Until this step is completed, **student registration and teacher creation are locked (`403 Forbidden`)**.
5. Once your Admin account is created, sign in to create Teachers, Courses, and open Student registration.

---

## Step 11 — Verify Live Health & Backups

```bash
curl https://<your-domain>/api/health
curl https://<your-domain>/api/ready
```

Export a D1 backup anytime with:
```bash
wrangler d1 export adyansh-academy-db --remote --output=backup-$(date +%F).sql
```
