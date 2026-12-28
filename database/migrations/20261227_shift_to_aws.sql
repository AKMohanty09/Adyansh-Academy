-- ============================================================================
-- ADYANSH ACADEMY — Shift to AWS (AWS S3 + AWS IVS + AWS RDS PostgreSQL)
-- Migration file: database/migrations/20261227_shift_to_aws.sql
--
-- Safe & idempotent:
--   - Works on BOTH AWS RDS PostgreSQL and existing Supabase PostgreSQL databases.
--   - Preserves all existing rows and columns (never drops tables or deletes data).
--   - Migrates legacy Cloudflare columns/provider labels safely to AWS equivalents.
-- ============================================================================

-- 1. Ensure `telegram_communities` extended status columns exist (fixes missing last_error)
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS invite_url TEXT;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS welcome_message TEXT;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS chat_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS strict_enrollment_guard BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS protect_content BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS member_count INT DEFAULT 0;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS setup_status TEXT DEFAULT 'pending_bot_add';
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS bot_permissions JSONB;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
ALTER TABLE IF EXISTS public.telegram_communities ADD COLUMN IF NOT EXISTS last_error TEXT;

-- 2. Ensure `live_classes` table exists and has AWS IVS columns (NO duration column)
CREATE TABLE IF NOT EXISTS public.live_classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  scheduled_date DATE NOT NULL,
  scheduled_time TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  publish_status TEXT NOT NULL DEFAULT 'draft' CHECK (publish_status IN ('draft', 'published')),
  live_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (live_status IN ('scheduled', 'live', 'ended', 'cancelled')),
  stream_provider TEXT NOT NULL DEFAULT 'aws_ivs',
  aws_ivs_channel_arn TEXT,
  aws_ivs_ingest_endpoint TEXT,
  aws_ivs_stream_key TEXT,
  aws_ivs_playback_url TEXT,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  teacher_id UUID REFERENCES public.teachers(id) ON DELETE SET NULL,
  allow_other_teachers_start BOOLEAN NOT NULL DEFAULT FALSE,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  started_by_role TEXT CHECK (started_by_role IS NULL OR started_by_role IN ('admin', 'teacher')),
  started_by_id TEXT,
  ended_by_role TEXT CHECK (ended_by_role IS NULL OR ended_by_role IN ('admin', 'teacher')),
  ended_by_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.live_classes ADD COLUMN IF NOT EXISTS stream_provider TEXT NOT NULL DEFAULT 'aws_ivs';
ALTER TABLE public.live_classes ADD COLUMN IF NOT EXISTS aws_ivs_channel_arn TEXT;
ALTER TABLE public.live_classes ADD COLUMN IF NOT EXISTS aws_ivs_ingest_endpoint TEXT;
ALTER TABLE public.live_classes ADD COLUMN IF NOT EXISTS aws_ivs_stream_key TEXT;
ALTER TABLE public.live_classes ADD COLUMN IF NOT EXISTS aws_ivs_playback_url TEXT;

DO $$
BEGIN
  -- Allow legacy livekit_room_name to be nullable when inserting AWS IVS classes
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'live_classes' AND column_name = 'livekit_room_name'
  ) THEN
    ALTER TABLE public.live_classes ALTER COLUMN livekit_room_name DROP NOT NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'live_classes_stream_provider_check') THEN
    ALTER TABLE public.live_classes DROP CONSTRAINT live_classes_stream_provider_check;
  END IF;
  UPDATE public.live_classes SET stream_provider = 'aws_ivs' WHERE stream_provider IS DISTINCT FROM 'aws_ivs';
  ALTER TABLE public.live_classes
    ADD CONSTRAINT live_classes_stream_provider_check
    CHECK (stream_provider IN ('aws_ivs'));
END $$;

CREATE INDEX IF NOT EXISTS idx_live_classes_course_status
  ON public.live_classes (course_id, publish_status, live_status, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_chapter
  ON public.live_classes (chapter_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_aws_ivs_arn
  ON public.live_classes (aws_ivs_channel_arn)
  WHERE aws_ivs_channel_arn IS NOT NULL;

-- 3. Ensure `live_class_attendance`, chat, mutes & polls tables exist
CREATE TABLE IF NOT EXISTS public.live_class_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'reconnecting', 'left', 'absent')),
  is_currently_live BOOLEAN NOT NULL DEFAULT FALSE,
  first_joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_left_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  reconnect_count INTEGER NOT NULL DEFAULT 0 CHECK (reconnect_count >= 0),
  total_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (total_duration_seconds >= 0),
  connection_events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (live_class_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.live_class_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  client_message_id TEXT,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('admin', 'teacher', 'student')),
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_avatar_url TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_by_role TEXT CHECK (deleted_by_role IS NULL OR deleted_by_role IN ('admin', 'teacher')),
  deleted_by_name TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (live_class_id, client_message_id)
);

CREATE TABLE IF NOT EXISTS public.live_class_mutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  muted_by_role TEXT NOT NULL CHECK (muted_by_role IN ('admin', 'teacher')),
  muted_by_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (live_class_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.live_class_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_option_index SMALLINT NOT NULL CHECK (correct_option_index BETWEEN 0 AND 3),
  positive_marks NUMERIC(6, 2) NOT NULL DEFAULT 2 CHECK (positive_marks >= 0),
  negative_marks NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (negative_marks >= 0),
  timer_seconds INTEGER NOT NULL DEFAULT 30 CHECK (timer_seconds BETWEEN 5 AND 600),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'closed', 'voided')),
  published_at TIMESTAMPTZ,
  closes_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.live_class_poll_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES public.live_class_polls(id) ON DELETE CASCADE,
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  selected_option_index SMALLINT NOT NULL CHECK (selected_option_index BETWEEN 0 AND 3),
  is_correct BOOLEAN NOT NULL,
  marks_awarded NUMERIC(8, 2) NOT NULL,
  response_time_ms INTEGER NOT NULL CHECK (response_time_ms >= 0),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (poll_id, student_id)
);

-- 4. Upgrade `study_materials` to AWS S3 (`s3_key` & `'aws_s3'`)
ALTER TABLE public.study_materials ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'upload';
ALTER TABLE public.study_materials ADD COLUMN IF NOT EXISTS s3_key TEXT;
ALTER TABLE public.study_materials ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'study_materials' AND column_name = 'r2_key'
  ) THEN
    EXECUTE 'UPDATE public.study_materials SET s3_key = COALESCE(s3_key, r2_key) WHERE r2_key IS NOT NULL AND s3_key IS NULL';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'study_materials_source_type_check') THEN
    ALTER TABLE public.study_materials DROP CONSTRAINT study_materials_source_type_check;
  END IF;

  UPDATE public.study_materials
  SET source_type = 'aws_s3'
  WHERE source_type IN ('cloudflare_r2');

  UPDATE public.study_materials
  SET source_type = 'external_link'
  WHERE source_type NOT IN ('upload', 'aws_s3', 'external_link');

  ALTER TABLE public.study_materials
    ADD CONSTRAINT study_materials_source_type_check
    CHECK (source_type IN ('upload', 'aws_s3', 'external_link'));
END $$;

CREATE INDEX IF NOT EXISTS idx_study_materials_s3_key
  ON public.study_materials (s3_key)
  WHERE s3_key IS NOT NULL;

-- 5. Ensure & upgrade `recorded_videos` for AWS S3, AWS IVS live recordings & standalone direct videos
CREATE TABLE IF NOT EXISTS public.recorded_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID REFERENCES public.live_classes(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  video_provider TEXT NOT NULL,
  video_url TEXT,
  s3_key TEXT,
  ivs_recording_prefix TEXT,
  class_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  class_ended_at TIMESTAMPTZ,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  allow_duplicate_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.recorded_videos ADD COLUMN IF NOT EXISTS s3_key TEXT;
ALTER TABLE public.recorded_videos ADD COLUMN IF NOT EXISTS ivs_recording_prefix TEXT;
ALTER TABLE public.recorded_videos ALTER COLUMN video_url DROP NOT NULL;
ALTER TABLE public.recorded_videos ALTER COLUMN live_class_id DROP NOT NULL;
ALTER TABLE public.recorded_videos ALTER COLUMN class_started_at SET DEFAULT NOW();
ALTER TABLE public.recorded_videos ALTER COLUMN class_ended_at DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'recorded_videos' AND column_name = 'r2_key'
  ) THEN
    EXECUTE 'UPDATE public.recorded_videos SET s3_key = COALESCE(s3_key, r2_key) WHERE r2_key IS NOT NULL AND s3_key IS NULL';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recorded_videos_video_provider_check') THEN
    ALTER TABLE public.recorded_videos DROP CONSTRAINT recorded_videos_video_provider_check;
  END IF;

  UPDATE public.recorded_videos
  SET video_provider = CASE
    WHEN video_provider = 'cloudflare_r2' THEN 'aws_s3'
    WHEN video_provider = 'cloudflare_stream' THEN 'aws_ivs'
    WHEN video_provider = 'google_drive' THEN 'custom_embed'
    ELSE video_provider
  END;

  ALTER TABLE public.recorded_videos
    ADD CONSTRAINT recorded_videos_video_provider_check
    CHECK (
      video_provider IN (
        'youtube',
        'vimeo',
        'bunny',
        'aws_ivs',
        'aws_s3',
        'direct_hls',
        'direct_mp4',
        'custom_embed'
      )
    );
END $$;

DROP INDEX IF EXISTS idx_recorded_videos_single_primary_per_class;
CREATE UNIQUE INDEX IF NOT EXISTS idx_recorded_videos_single_primary_per_class
  ON public.recorded_videos (live_class_id)
  WHERE live_class_id IS NOT NULL AND is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_recorded_videos_s3_key
  ON public.recorded_videos (s3_key)
  WHERE s3_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recorded_videos_chapter
  ON public.recorded_videos (chapter_id, is_published, class_started_at DESC);

-- 6. Verification query (read-only)
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'telegram_communities' AND column_name IN ('last_error', 'setup_status'))
    OR (table_name = 'study_materials' AND column_name IN ('s3_key', 'source_type'))
    OR (table_name = 'live_classes' AND column_name IN ('stream_provider', 'aws_ivs_channel_arn', 'aws_ivs_playback_url'))
    OR (table_name = 'recorded_videos' AND column_name IN ('s3_key', 'ivs_recording_prefix', 'video_provider'))
  )
ORDER BY table_name, column_name;
