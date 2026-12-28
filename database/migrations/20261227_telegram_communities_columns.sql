-- ============================================================================
-- ADYANSH ACADEMY — Ensure Telegram Communities Columns Exist
-- Migration file: database/migrations/20261227_telegram_communities_columns.sql
--
-- Safe & idempotent: adds any missing columns on `public.telegram_communities`
-- (including `last_error`) and reloads the Supabase PostgREST schema cache.
-- ============================================================================

ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS invite_url TEXT;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS welcome_message TEXT;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS chat_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS strict_enrollment_guard BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS protect_content BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS member_count INT DEFAULT 0;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS setup_status TEXT DEFAULT 'pending_bot_add';
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS bot_permissions JSONB;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
ALTER TABLE public.telegram_communities ADD COLUMN IF NOT EXISTS last_error TEXT;

NOTIFY pgrst, 'reload schema';
