-- ============================================================================
-- ADYANSH ACADEMY — Live Classroom, Live Polls, Google Drive PDFs & Recorded Videos
-- Migration file: database/migrations/20261227_live_classroom_pdf_recordings.sql
--
-- Execution order: Run this entire script ONCE in Supabase Dashboard -> SQL Editor
-- -> New query -> Run. Safe & idempotent (preserves all existing records).
--
-- NOTE: No existing tables or rows are dropped or overwritten.
--       Existing `study_materials` is safely extended in place.
-- ============================================================================

-- 1. Live Classes (Course -> Subject -> Chapter -> Live Class)
--    IMPORTANT: Intentionally has NO duration column. Classes stay active until
--    manually ended by an authorised Teacher or Admin.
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
  publish_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (publish_status IN ('draft', 'published')),
  live_status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (live_status IN ('scheduled', 'live', 'ended', 'cancelled')),
  livekit_room_name TEXT NOT NULL UNIQUE,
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

CREATE INDEX IF NOT EXISTS idx_live_classes_course_status
  ON public.live_classes (course_id, publish_status, live_status, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_chapter
  ON public.live_classes (chapter_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_teacher
  ON public.live_classes (teacher_id, scheduled_at DESC)
  WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_live_classes_created_by
  ON public.live_classes (created_by_role, created_by_id);

-- 2. Automatic Live Class Attendance (driven by LiveKit join/leave/reconnect events)
CREATE TABLE IF NOT EXISTS public.live_class_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'reconnecting', 'left', 'absent')),
  is_currently_live BOOLEAN NOT NULL DEFAULT FALSE,
  first_joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_left_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  reconnect_count INTEGER NOT NULL DEFAULT 0 CHECK (reconnect_count >= 0),
  total_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (total_duration_seconds >= 0),
  livekit_participant_sid TEXT,
  connection_events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (live_class_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_live_attendance_class_live
  ON public.live_class_attendance (live_class_id, is_currently_live);
CREATE INDEX IF NOT EXISTS idx_live_attendance_student
  ON public.live_class_attendance (student_id, updated_at DESC);

-- 3. Common Live Classroom Group Chat (with moderation & duplicate prevention)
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

CREATE INDEX IF NOT EXISTS idx_live_chat_class_created
  ON public.live_class_chat_messages (live_class_id, created_at ASC);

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

CREATE INDEX IF NOT EXISTS idx_live_mutes_class
  ON public.live_class_mutes (live_class_id);

-- 4. Live Polls (server-timed, server-scored, voidable without corrupting leaderboard)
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
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'live', 'closed', 'voided')),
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

CREATE INDEX IF NOT EXISTS idx_live_polls_class_status
  ON public.live_class_polls (live_class_id, status, created_at DESC);

-- 5. Live Poll Responses (one immutable answer per student per poll)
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

CREATE INDEX IF NOT EXISTS idx_live_poll_responses_poll
  ON public.live_class_poll_responses (poll_id, marks_awarded DESC, response_time_ms ASC);
CREATE INDEX IF NOT EXISTS idx_live_poll_responses_class_student
  ON public.live_class_poll_responses (live_class_id, student_id);

-- 6. Extend existing `study_materials` table for private Google Drive PDF integration
ALTER TABLE public.study_materials
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'upload';
ALTER TABLE public.study_materials
  ADD COLUMN IF NOT EXISTS google_drive_file_id TEXT;
ALTER TABLE public.study_materials
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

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
    CHECK (source_type IN ('upload', 'google_drive', 'external_link'));
END $$;

CREATE INDEX IF NOT EXISTS idx_study_materials_drive_file
  ON public.study_materials (google_drive_file_id)
  WHERE google_drive_file_id IS NOT NULL;

-- 7. Recorded Video Library (metadata-only for OBS local recordings hosted externally)
--    `class_started_at` and `class_ended_at` are copied automatically from `live_classes`.
CREATE TABLE IF NOT EXISTS public.recorded_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES public.live_classes(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  video_provider TEXT NOT NULL
    CHECK (video_provider IN ('youtube', 'vimeo', 'bunny', 'google_drive', 'direct_hls', 'direct_mp4', 'custom_embed')),
  video_url TEXT NOT NULL,
  class_started_at TIMESTAMPTZ NOT NULL,
  class_ended_at TIMESTAMPTZ NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  allow_duplicate_override BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate primary recordings for the same live class (Admin can override with extra non-primary part)
CREATE UNIQUE INDEX IF NOT EXISTS idx_recorded_videos_single_primary_per_class
  ON public.recorded_videos (live_class_id)
  WHERE is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_recorded_videos_chapter
  ON public.recorded_videos (chapter_id, is_published, class_started_at DESC);
CREATE INDEX IF NOT EXISTS idx_recorded_videos_course
  ON public.recorded_videos (course_id, class_started_at DESC);

-- 8. Row Level Security (backend connects via service_role and enforces RBAC + enrollment expiry)
ALTER TABLE public.live_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_class_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_class_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_class_mutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_class_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_class_poll_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recorded_videos ENABLE ROW LEVEL SECURITY;

GRANT ALL PRIVILEGES ON TABLE
  public.live_classes,
  public.live_class_attendance,
  public.live_class_chat_messages,
  public.live_class_mutes,
  public.live_class_polls,
  public.live_class_poll_responses,
  public.recorded_videos
TO service_role;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- Optional read-only check (shows the new tables exist)
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'live_classes',
    'live_class_attendance',
    'live_class_chat_messages',
    'live_class_mutes',
    'live_class_polls',
    'live_class_poll_responses',
    'recorded_videos'
  )
ORDER BY table_name;
