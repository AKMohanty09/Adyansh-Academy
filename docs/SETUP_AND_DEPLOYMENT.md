# ADYANSH ACADEMY — Setup, Integration & Deployment Guide

## 1. Environment Variables
Copy `.env.example` to `.env` (or configure in Settings → Secrets):

- `ADMIN_EMAIL` / `ADMIN_PASSCODE` — Optional admin login credentials. If unset, the Admin Portal shows a secure first-run password setup screen that hashes your password with `scrypt` and locks itself once claimed.
- `AWS_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_S3_BUCKET` — Private AWS S3 bucket for Chapter PDFs and uploaded recorded videos (and optional IVS recordings).
- `AWS_IVS_REGION` / `AWS_IVS_RECORDING_CONFIG_ARN` / `AWS_IVS_PLAYBACK_KEY_ARN` / `AWS_IVS_PLAYBACK_PRIVATE_KEY` — AWS IVS live classroom channels, optional S3 auto-recording, and optional signed playback. See `/docs/AWS_SETUP.md` for IAM & S3 CORS details.
- `AWS_DATABASE_URL` / `AWS_DATABASE_SSL` — Primary managed PostgreSQL connection string (AWS RDS / Aurora PostgreSQL) initialized using `/database/aws-rds-schema.sql`.
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` — Optional fallback when running on Supabase PostgreSQL instead of AWS RDS.
- `TELEGRAM_BOT_TOKEN` — Token from `@BotFather`.
- `TELEGRAM_BOT_USERNAME` — Your bot handle (without `@`).
- `TELEGRAM_WEBHOOK_SECRET` — Secret sent in `X-Telegram-Bot-Api-Secret-Token` to verify webhook calls.
- `MINI_APP_URL` — Public HTTPS URL of `/miniapp` registered in BotFather.
- `UPI_ID` / `UPI_MERCHANT_NAME` — Used to generate real UPI QR payment intents.
- `PAYMENT_WEBHOOK_SECRET` — HMAC-SHA256 secret used to verify `/api/payments/webhook`.

## 2. Telegram Bot & Mini App Setup
1. Message `@BotFather` → `/newbot` and save the bot token in `TELEGRAM_BOT_TOKEN`.
2. In BotFather, configure the Mini App / Menu Button URL to `https://<your-domain>/miniapp`.
3. Register the webhook (also available in Admin → Telegram Bot Settings):
   ```bash
   curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d "url=https://<your-domain>/api/telegram/webhook" \
     -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
   ```
4. Add your bot as Administrator (with *Invite Users via Link* and *Ban Users* permissions) to each course's private Telegram group.

## 3. Payment Verification Webhook
- Student orders create a unique `order_code` with exact amount matching.
- Uploaded screenshots and UTR references move orders to `verification_pending` (never automatically activating access).
- Automated payment providers send signed webhooks to `POST /api/payments/webhook` with header `X-Webhook-Signature` (HMAC-SHA256 hex digest of the raw request body using `PAYMENT_WEBHOOK_SECRET`).
- All webhook events are deduplicated by `provider_event_id`.

## 4. PostgreSQL Schema & Migrations (AWS RDS & Supabase)
- **New AWS RDS / Aurora PostgreSQL database**: Execute `/database/aws-rds-schema.sql` using `psql`.
- **Existing database upgrade**: Execute `/database/migrations/20261227_shift_to_aws.sql` in your PostgreSQL / Supabase SQL Editor to safely migrate columns and constraints to AWS S3 & AWS IVS without losing any existing rows.

## 5. Build & Run
```bash
npm install
npm run build
npm start
```
The Express + WebSocket + Vite server listens on port `3000`.
