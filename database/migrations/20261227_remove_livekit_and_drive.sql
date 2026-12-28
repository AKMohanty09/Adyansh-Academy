-- ============================================================================
-- ADYANSH ACADEMY — Remove LiveKit & Google Drive Integrations (Cloudflare-Only)
-- Migration file: database/migrations/20261227_remove_livekit_and_drive.sql
--
-- Execution order: Run this entire script ONCE in Supabase Dashboard -> SQL Editor
-- -> New query -> Run. Safe & non-destructive (preserves all existing rows).
--
-- What this changes:
--   1. `live_classes`: Allows `livekit_room_name` to be NULL for new Cloudflare
--      Stream classes, sets `stream_provider` default to 'cloudflare_stream', and
--      enforces Cloudflare Stream for all new/updated rows (NOT VALID keeps any
--      legacy rows untouched).
--   2. `study_materials`: Drops the unused Google Drive file ID index and restricts
--      new/updated `source_type` values to ('upload', 'cloudflare_r2', 'external_link')
--      via NOT VALID check constraint.
--   3. `recorded_videos`: Restricts new/updated `video_provider` values to exclude
--      'google_drive' via NOT VALID check constraint.
-- ============================================================================

-- 1. `live_classes`: Make livekit_room_name optional & default to Cloudflare Stream
ALTER TABLE public.live_classes
  ALTER COLUMN livekit_room_name DROP NOT NULL;

ALTER TABLE public.live_classes
  ALTER COLUMN stream_provider SET DEFAULT 'cloudflare_stream';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'live_classes_stream_provider_check'
  ) THEN
    ALTER TABLE public.live_classes DROP CONSTRAINT live_classes_stream_provider_check;
  END IF;
  ALTER TABLE public.live_classes
    ADD CONSTRAINT live_classes_stream_provider_check
    CHECK (stream_provider IN ('cloudflare_stream')) NOT VALID;
END $$;

-- 2. `study_materials`: Drop Google Drive index and restrict new/updated rows away from Google Drive
DROP INDEX IF EXISTS public.idx_study_materials_drive_file;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'study_materials_source_type_check'
  ) THEN
    ALTER TABLE public.study_materials DROP CONSTRAINT study_materials_source_type_check;
  END IF;
  ALTER TABLE public.study_materials
    ADD CONSTRAINT study_materials_source_type_check
    CHECK (source_type IN ('upload', 'cloudflare_r2', 'external_link')) NOT VALID;
END $$;

-- 3. `recorded_videos`: Restrict new/updated rows away from Google Drive
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'recorded_videos_video_provider_check'
  ) THEN
    ALTER TABLE public.recorded_videos DROP CONSTRAINT recorded_videos_video_provider_check;
  END IF;
  ALTER TABLE public.recorded_videos
    ADD CONSTRAINT recorded_videos_video_provider_check
    CHECK (
      video_provider IN (
        'youtube',
        'vimeo',
        'bunny',
        'cloudflare_stream',
        'cloudflare_r2',
        'direct_hls',
        'direct_mp4',
        'custom_embed'
      )
    ) NOT VALID;
END $$;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
