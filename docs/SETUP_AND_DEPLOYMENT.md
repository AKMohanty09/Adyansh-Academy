# ExamSphere — Setup, Integration & Deployment Guide

## 1. Environment Variables
Copy `.env.example` to `.env` (or configure in Settings → Secrets):

- `ADMIN_EMAIL` / `ADMIN_PASSCODE` — Optional admin login credentials. If unset, the Admin Portal shows a secure first-run password setup screen that hashes your password with `scrypt` and locks itself once claimed.
- `TELEGRAM_BOT_TOKEN` — Token from `@BotFather`.
- `TELEGRAM_BOT_USERNAME` — Your bot handle (without `@`).
- `TELEGRAM_WEBHOOK_SECRET` — Secret sent in `X-Telegram-Bot-Api-Secret-Token` to verify webhook calls.
- `MINI_APP_URL` — Public HTTPS URL of `/miniapp` registered in BotFather.
- `UPI_ID` / `UPI_MERCHANT_NAME` — Used to generate real UPI QR payment intents.
- `PAYMENT_WEBHOOK_SECRET` — HMAC-SHA256 secret used to verify `/api/payments/webhook`.
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` — Optional, when deploying against a Supabase PostgreSQL project using `/database/supabase-schema.sql`.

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

## 4. Supabase PostgreSQL Migration
Run `/database/supabase-schema.sql` in your Supabase SQL Editor to create all normalized tables, foreign keys, indexes, unique constraints, and Row Level Security policies.

## 5. Build & Run
```bash
npm install
npm run build
npm start
```
The Express + WebSocket + Vite server listens on port `3000`.
