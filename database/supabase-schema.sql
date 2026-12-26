-- ExamSphere Complete Normalized PostgreSQL / Supabase Schema
-- Hierarchy: COURSE -> SUBJECT (with icon) -> CHAPTER (numbered) -> MCQ SET -> QUESTIONS
-- Includes: Official 1st-attempt tracking, expiry score purge, Telegram group live quiz polls & answers,
--           payments, communities, support, notifications, settings, audit logs, RLS & service_role GRANTs.
-- Safe to run on both a brand-new database and an existing ExamSphere database.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Authentication & Students
CREATE TABLE IF NOT EXISTS admin_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role_id UUID REFERENCES admin_roles(id),
  avatar_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id UUID NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL,
  UNIQUE(role_id, permission_key)
);

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  telegram_id BIGINT NOT NULL UNIQUE,
  telegram_username TEXT,
  avatar_url TEXT,
  mobile TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_students_telegram_id ON students(telegram_id);
CREATE INDEX IF NOT EXISTS idx_students_status ON students(status);

CREATE TABLE IF NOT EXISTS telegram_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  telegram_user_id BIGINT NOT NULL UNIQUE,
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  language_code TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Course Content Hierarchy
CREATE TABLE IF NOT EXISTS courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT,
  is_free BOOLEAN NOT NULL DEFAULT FALSE,
  price_inr NUMERIC(10, 2) NOT NULL DEFAULT 0,
  validity_days INTEGER NOT NULL DEFAULT 180,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE courses ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS original_price_inr NUMERIC(10, 2);
ALTER TABLE courses ADD COLUMN IF NOT EXISTS offer_banner_heading TEXT;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS offer_banner_subheading TEXT;

CREATE TABLE IF NOT EXISTS course_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('free', 'payment', 'admin_grant')),
  payment_order_id UUID,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  UNIQUE(student_id, course_id)
);

CREATE INDEX IF NOT EXISTS idx_enrollments_student ON course_enrollments(student_id, status);

CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'BookOpen',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE subjects ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT 'BookOpen';

CREATE TABLE IF NOT EXISTS chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mcq_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id UUID NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  marks_per_correct NUMERIC(6, 2) NOT NULL DEFAULT 2,
  negative_marking NUMERIC(6, 2) NOT NULL DEFAULT 0.66,
  practice_attempt_limit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  show_explanations BOOLEAN NOT NULL DEFAULT TRUE,
  available_from TIMESTAMPTZ,
  available_until TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mcq_set_id UUID NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  image_url TEXT,
  explanation TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  topic_tag TEXT NOT NULL DEFAULT 'General',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  option_index SMALLINT NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  option_text TEXT NOT NULL,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE(question_id, option_index)
);

CREATE TABLE IF NOT EXISTS question_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  options_json JSONB NOT NULL,
  correct_option_index SMALLINT NOT NULL,
  explanation TEXT NOT NULL,
  edited_by UUID REFERENCES admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Practice Engine (1st Attempt = Official, Unlimited Reattempts)
CREATE TABLE IF NOT EXISTS practice_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  mcq_set_id UUID NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  is_official BOOLEAN NOT NULL DEFAULT TRUE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted'))
);

ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE practice_attempts ADD COLUMN IF NOT EXISTS is_official BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS practice_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES practice_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  selected_index SMALLINT,
  is_marked_for_review BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS practice_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL UNIQUE REFERENCES practice_attempts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  total_questions INTEGER NOT NULL,
  attempted INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  incorrect INTEGER NOT NULL,
  unattempted INTEGER NOT NULL,
  marks_obtained NUMERIC(8, 2) NOT NULL,
  negative_marks NUMERIC(8, 2) NOT NULL,
  final_score NUMERIC(8, 2) NOT NULL,
  max_marks NUMERIC(8, 2) NOT NULL,
  percentage NUMERIC(5, 2) NOT NULL,
  accuracy NUMERIC(5, 2) NOT NULL,
  time_taken_seconds INTEGER NOT NULL,
  topic_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE practice_results ADD COLUMN IF NOT EXISTS topic_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 4. Live Quizzes (Executed inside Course Telegram Groups) & Immutable Snapshots
CREATE TABLE IF NOT EXISTS examinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id UUID REFERENCES subjects(id),
  chapter_id UUID REFERENCES chapters(id),
  selected_set_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  selected_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  random_count INTEGER NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL,
  time_per_question_seconds INTEGER NOT NULL DEFAULT 30,
  snapshot_question_count INTEGER NOT NULL DEFAULT 0,
  marks_per_correct NUMERIC(6, 2) NOT NULL DEFAULT 2,
  negative_marking NUMERIC(6, 2) NOT NULL DEFAULT 0.66,
  scheduled_start_at TIMESTAMPTZ NOT NULL,
  scheduled_end_at TIMESTAMPTZ NOT NULL,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  eligibility_type TEXT NOT NULL DEFAULT 'enrolled_only' CHECK (eligibility_type IN ('enrolled_only', 'all_students')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'scheduled', 'registration_open', 'waiting_room',
    'live', 'completed', 'results_pending', 'results_published', 'cancelled'
  )),
  leaderboard_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  provisional_leaderboard BOOLEAN NOT NULL DEFAULT FALSE,
  hide_student_names BOOLEAN NOT NULL DEFAULT FALSE,
  result_release_policy TEXT NOT NULL DEFAULT 'immediate' CHECK (result_release_policy IN ('immediate', 'after_close', 'manual')),
  tie_breaker TEXT NOT NULL DEFAULT 'time_taken' CHECK (tie_breaker IN ('time_taken', 'correct_count')),
  reminder_minutes INTEGER[] NOT NULL DEFAULT ARRAY[1440, 60, 15, 0],
  is_snapshot_locked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE examinations ADD COLUMN IF NOT EXISTS selected_set_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE examinations ADD COLUMN IF NOT EXISTS selected_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE examinations ADD COLUMN IF NOT EXISTS random_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE examinations ADD COLUMN IF NOT EXISTS time_per_question_seconds INTEGER NOT NULL DEFAULT 30;
ALTER TABLE examinations ADD COLUMN IF NOT EXISTS snapshot_question_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS examination_question_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  source_question_id UUID,
  question_order INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  options_json JSONB NOT NULL,
  correct_option_index SMALLINT NOT NULL,
  explanation TEXT NOT NULL,
  topic_tag TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  UNIQUE(examination_id, question_order)
);

CREATE TABLE IF NOT EXISTS examination_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('waiting_room', 'active', 'submitted', 'expired')),
  joined_waiting_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  deadline_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(examination_id, student_id)
);

CREATE TABLE IF NOT EXISTS examination_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES examination_sessions(id) ON DELETE CASCADE,
  snapshot_question_id UUID NOT NULL REFERENCES examination_question_snapshots(id) ON DELETE CASCADE,
  selected_index SMALLINT,
  status TEXT NOT NULL CHECK (status IN (
    'not_visited', 'not_answered', 'answered', 'marked_for_review', 'answered_and_marked'
  )),
  idempotency_key TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(session_id, snapshot_question_id)
);

CREATE TABLE IF NOT EXISTS examination_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  session_id UUID NOT NULL UNIQUE REFERENCES examination_sessions(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  correct INTEGER NOT NULL,
  incorrect INTEGER NOT NULL,
  unattempted INTEGER NOT NULL,
  marks_obtained NUMERIC(8, 2) NOT NULL,
  negative_marks NUMERIC(8, 2) NOT NULL,
  final_score NUMERIC(8, 2) NOT NULL,
  max_marks NUMERIC(8, 2) NOT NULL,
  percentage NUMERIC(5, 2) NOT NULL,
  accuracy NUMERIC(5, 2) NOT NULL,
  time_taken_seconds INTEGER NOT NULL,
  rank INTEGER,
  topic_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Telegram Group Live Exam Sessions (strict per-run isolation)
CREATE TABLE IF NOT EXISTS live_exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  telegram_group_id TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  session_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'paused', 'completed', 'cancelled')),
  started_by TEXT NOT NULL DEFAULT 'Admin',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  UNIQUE(examination_id, session_number)
);

CREATE INDEX IF NOT EXISTS idx_live_exam_sessions_exam ON live_exam_sessions(examination_id, session_number DESC);
CREATE INDEX IF NOT EXISTS idx_live_exam_sessions_group ON live_exam_sessions(telegram_group_id, status);

-- Telegram Group Live Quiz Polls & Student Answers
CREATE TABLE IF NOT EXISTS telegram_quiz_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  live_exam_session_id UUID REFERENCES live_exam_sessions(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  question_order INTEGER NOT NULL,
  telegram_group_id TEXT NOT NULL,
  telegram_poll_id TEXT NOT NULL UNIQUE,
  telegram_message_id BIGINT,
  question_text TEXT NOT NULL,
  options_json JSONB NOT NULL,
  correct_option_index SMALLINT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  open_period_seconds INTEGER NOT NULL DEFAULT 30,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closes_at TIMESTAMPTZ
);

ALTER TABLE telegram_quiz_polls ADD COLUMN IF NOT EXISTS live_exam_session_id UUID REFERENCES live_exam_sessions(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_quiz_polls_exam ON telegram_quiz_polls(examination_id, question_order);
CREATE INDEX IF NOT EXISTS idx_quiz_polls_session ON telegram_quiz_polls(live_exam_session_id, question_order);
CREATE INDEX IF NOT EXISTS idx_quiz_polls_tg_poll_id ON telegram_quiz_polls(telegram_poll_id);

CREATE TABLE IF NOT EXISTS telegram_quiz_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  examination_id UUID NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
  live_exam_session_id UUID REFERENCES live_exam_sessions(id) ON DELETE CASCADE,
  telegram_poll_id TEXT NOT NULL,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  telegram_user_id BIGINT NOT NULL,
  selected_option_index SMALLINT NOT NULL,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(telegram_poll_id, student_id)
);

ALTER TABLE telegram_quiz_answers ADD COLUMN IF NOT EXISTS live_exam_session_id UUID REFERENCES live_exam_sessions(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_quiz_answers_exam ON telegram_quiz_answers(examination_id, student_id);
CREATE INDEX IF NOT EXISTS idx_quiz_answers_session ON telegram_quiz_answers(live_exam_session_id, student_id);

-- Clean up any orphaned poll answers whose poll no longer exists
DELETE FROM telegram_quiz_answers a
WHERE NOT EXISTS (
  SELECT 1 FROM telegram_quiz_polls p WHERE p.telegram_poll_id = a.telegram_poll_id
);

-- 5. Payments (UPI Verification, Bank Statements & Refunds)
CREATE TABLE IF NOT EXISTS payment_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT NOT NULL UNIQUE,
  payment_reference TEXT,
  student_id UUID NOT NULL REFERENCES students(id),
  student_mobile TEXT,
  course_id UUID NOT NULL REFERENCES courses(id),
  expected_amount NUMERIC(10, 2) NOT NULL,
  payment_method TEXT CHECK (payment_method IN ('upi', 'qr')),
  status TEXT NOT NULL CHECK (status IN (
    'INITIATED', 'WAITING_FOR_PAYMENT', 'RECEIPT_RECEIVED', 'UNDER_VERIFICATION',
    'REVIEW_REQUIRED', 'VERIFIED', 'FAILED', 'REFUND_REQUESTED',
    'REFUND_APPROVED', 'REFUND_PROCESSING', 'REFUNDED', 'REFUND_REJECTED',
    'created', 'awaiting_payment', 'verification_pending', 'verified', 'rejected', 'failed', 'refunded'
  )),
  utr_reference TEXT UNIQUE,
  payer_upi_id TEXT,
  upi_app_name TEXT,
  paid_date TEXT,
  paid_time TEXT,
  displayed_status TEXT,
  screenshot_url TEXT,
  receipt_storage_key TEXT,
  receipt_mime_type TEXT,
  receipt_uploaded_at TIMESTAMPTZ,
  receipt_deleted_at TIMESTAMPTZ,
  ocr_data_json JSONB,
  matched_bank_transaction_id UUID,
  match_method TEXT,
  review_reason TEXT,
  reviewer_notes TEXT,
  verified_by UUID REFERENCES admins(id),
  verified_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  refund_reason TEXT,
  refund_reference TEXT,
  refund_requested_at TIMESTAMPTZ,
  refund_approved_at TIMESTAMPTZ,
  refund_processed_at TIMESTAMPTZ,
  refund_rejected_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS payment_reference TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS student_mobile TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS payer_upi_id TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS upi_app_name TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS paid_date TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS paid_time TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS displayed_status TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS receipt_storage_key TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS receipt_mime_type TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS receipt_uploaded_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS receipt_deleted_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS ocr_data_json JSONB;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS matched_bank_transaction_id UUID;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS match_method TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS review_reason TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_reference TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_requested_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_approved_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_processed_at TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refund_rejected_reason TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_payment_ref
  ON payment_orders(payment_reference)
  WHERE payment_reference IS NOT NULL AND payment_reference <> '';
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS upi_bank_statements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('csv', 'xlsx', 'pdf')),
  file_hash TEXT NOT NULL UNIQUE,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT,
  uploaded_by TEXT NOT NULL DEFAULT 'Admin',
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processing_status TEXT NOT NULL CHECK (processing_status IN ('completed', 'duplicate_skipped', 'partial', 'failed')),
  total_rows_parsed INTEGER NOT NULL DEFAULT 0,
  newly_imported_count INTEGER NOT NULL DEFAULT 0,
  skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  review_required_count INTEGER NOT NULL DEFAULT 0,
  unmatched_count INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT
);

CREATE TABLE IF NOT EXISTS upi_bank_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id UUID NOT NULL REFERENCES upi_bank_statements(id) ON DELETE CASCADE,
  transaction_fingerprint TEXT NOT NULL UNIQUE,
  utr_reference TEXT NOT NULL DEFAULT '',
  payment_reference TEXT,
  amount NUMERIC(10, 2) NOT NULL,
  credit_date TEXT NOT NULL DEFAULT '',
  credit_time TEXT,
  narration TEXT NOT NULL DEFAULT '',
  payer_upi_id TEXT,
  match_status TEXT NOT NULL CHECK (match_status IN ('matched', 'unmatched', 'review_required', 'duplicate')),
  matched_payment_order_id UUID REFERENCES payment_orders(id) ON DELETE SET NULL,
  match_method TEXT,
  review_reason TEXT,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_upi_bank_tx_utr_unique
  ON upi_bank_transactions(utr_reference)
  WHERE utr_reference IS NOT NULL AND utr_reference <> '';
CREATE INDEX IF NOT EXISTS idx_upi_bank_tx_status ON upi_bank_transactions(match_status, imported_at DESC);
CREATE INDEX IF NOT EXISTS idx_upi_bank_tx_order ON upi_bank_transactions(matched_payment_order_id);

CREATE TABLE IF NOT EXISTS payment_verification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_order_id UUID NOT NULL REFERENCES payment_orders(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_event_id TEXT NOT NULL UNIQUE,
  signature_valid BOOLEAN NOT NULL,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Private Telegram Communities & Communication
CREATE TABLE IF NOT EXISTS telegram_communities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL UNIQUE REFERENCES courses(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  telegram_group_id TEXT NOT NULL,
  invite_url TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  bot_is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  auto_remove_on_expiry BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS invite_url TEXT;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS welcome_message TEXT;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS chat_locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS strict_enrollment_guard BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS protect_content BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS member_count INT DEFAULT 0;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS setup_status TEXT DEFAULT 'pending_bot_add';
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS bot_permissions JSONB;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ;
ALTER TABLE telegram_communities ADD COLUMN IF NOT EXISTS last_error TEXT;

CREATE TABLE IF NOT EXISTS telegram_invite_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES telegram_communities(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  invite_url TEXT NOT NULL,
  member_limit INTEGER NOT NULL DEFAULT 1,
  expires_at TIMESTAMPTZ NOT NULL,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS community_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES telegram_communities(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'removed', 'expired')),
  joined_at TIMESTAMPTZ,
  removed_at TIMESTAMPTZ,
  UNIQUE(community_id, student_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  target_type TEXT NOT NULL CHECK (target_type IN ('bot_broadcast', 'course_group')),
  recipient_scope TEXT NOT NULL DEFAULT 'course_students' CHECK (recipient_scope IN (
    'course_group', 'course_students', 'single_student', 'not_enrolled_students', 'enrolled_any_students', 'all_students'
  )),
  course_id UUID REFERENCES courses(id) ON DELETE SET NULL,
  target_student_id UUID REFERENCES students(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'scheduled', 'sent', 'failed')),
  scheduled_for TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  attempted_count INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE announcements ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS recipient_scope TEXT NOT NULL DEFAULT 'course_students';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_student_id UUID REFERENCES students(id) ON DELETE SET NULL;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS attempted_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS error_detail TEXT;

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES students(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('telegram_bot', 'group', 'in_app', 'mini_app', 'both')),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'read', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT NOT NULL UNIQUE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  related_course_id UUID REFERENCES courses(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'awaiting_student', 'resolved', 'closed')),
  assigned_admin_id UUID REFERENCES admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('student', 'admin')),
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_settings (
  id TEXT PRIMARY KEY DEFAULT 'global',
  platform_name TEXT NOT NULL DEFAULT 'ExamSphere',
  logo_url TEXT NOT NULL DEFAULT '',
  logo_url_light TEXT NOT NULL DEFAULT '',
  logo_url_dark TEXT NOT NULL DEFAULT '',
  brand_color TEXT NOT NULL DEFAULT '#4338ca',
  theme_mode TEXT NOT NULL DEFAULT 'system' CHECK (theme_mode IN ('system', 'light', 'dark')),
  brand_tagline TEXT NOT NULL DEFAULT '',
  support_contact TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  default_language TEXT NOT NULL DEFAULT 'English',
  upi_id TEXT NOT NULL DEFAULT '',
  upi_merchant_name TEXT NOT NULL DEFAULT '',
  payment_instructions TEXT NOT NULL DEFAULT 'Scan the UPI QR code and submit your 12-digit UTR reference number.',
  manual_verification_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  default_marks_per_correct NUMERIC(6, 2) NOT NULL DEFAULT 2,
  default_negative_marking NUMERIC(6, 2) NOT NULL DEFAULT 0.66,
  default_result_policy TEXT NOT NULL DEFAULT 'immediate' CHECK (default_result_policy IN ('immediate', 'after_close', 'manual')),
  default_reminder_minutes INTEGER[] NOT NULL DEFAULT ARRAY[1440, 60, 15, 0],
  default_leaderboard_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  telegram_bot_username TEXT NOT NULL DEFAULT '',
  mini_app_url TEXT NOT NULL DEFAULT '',
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 120,
  session_timeout_minutes INTEGER NOT NULL DEFAULT 480,
  notification_toggles JSONB NOT NULL DEFAULT '{}'::jsonb,
  mcq_publish_message_template TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS default_reminder_minutes INTEGER[] NOT NULL DEFAULT ARRAY[1440, 60, 15, 0];
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS logo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS logo_url_light TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS logo_url_dark TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS brand_color TEXT NOT NULL DEFAULT '#4338ca';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS theme_mode TEXT NOT NULL DEFAULT 'system';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS brand_tagline TEXT NOT NULL DEFAULT '';
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS upi_receipt_retention_days INTEGER NOT NULL DEFAULT 30;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS mcq_publish_message_template TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO admin_roles (name, description)
VALUES ('Super Admin', 'Full administrative control over ExamSphere')
ON CONFLICT (name) DO NOTHING;

INSERT INTO platform_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

-- Enable Row Level Security on all tables (default deny for anon/authenticated; backend uses service_role)
ALTER TABLE admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcq_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE examinations ENABLE ROW LEVEL SECURITY;
ALTER TABLE examination_question_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE examination_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE examination_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE examination_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_quiz_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_quiz_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE upi_bank_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE upi_bank_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_verification_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_invite_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Safely upgrade evolved CHECK constraints on existing databases
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_channel_check') THEN
    ALTER TABLE notifications DROP CONSTRAINT notifications_channel_check;
  END IF;
  ALTER TABLE notifications
    ADD CONSTRAINT notifications_channel_check
    CHECK (channel IN ('telegram_bot', 'group', 'in_app', 'mini_app', 'both'));

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'examinations_status_check') THEN
    ALTER TABLE examinations DROP CONSTRAINT examinations_status_check;
  END IF;
  ALTER TABLE examinations
    ADD CONSTRAINT examinations_status_check
    CHECK (status IN (
      'draft', 'scheduled', 'registration_open', 'waiting_room',
      'live', 'completed', 'results_pending', 'results_published', 'cancelled'
    ));

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_orders_status_check') THEN
    ALTER TABLE payment_orders DROP CONSTRAINT payment_orders_status_check;
  END IF;
  ALTER TABLE payment_orders
    ADD CONSTRAINT payment_orders_status_check
    CHECK (status IN (
      'INITIATED', 'WAITING_FOR_PAYMENT', 'RECEIPT_RECEIVED', 'UNDER_VERIFICATION',
      'REVIEW_REQUIRED', 'VERIFIED', 'FAILED', 'REFUND_REQUESTED',
      'REFUND_APPROVED', 'REFUND_PROCESSING', 'REFUNDED', 'REFUND_REJECTED',
      'created', 'awaiting_payment', 'verification_pending',
      'verified', 'rejected', 'failed', 'refunded'
    ));

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_status_check') THEN
    ALTER TABLE announcements DROP CONSTRAINT announcements_status_check;
  END IF;
  ALTER TABLE announcements
    ADD CONSTRAINT announcements_status_check
    CHECK (status IN ('draft', 'scheduled', 'sent', 'failed'));

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'announcements_recipient_scope_check') THEN
    ALTER TABLE announcements DROP CONSTRAINT announcements_recipient_scope_check;
  END IF;
  ALTER TABLE announcements
    ADD CONSTRAINT announcements_recipient_scope_check
    CHECK (recipient_scope IN (
      'course_students', 'single_student', 'not_enrolled_students', 'enrolled_any_students', 'all_students'
    ));
END $$;

-- ============================================================
-- COUPONS & RAZORPAY CHECKOUT / BILLING MIGRATION (IDEMPOTENT)
-- ============================================================
CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value >= 0),
  max_discount_inr NUMERIC(10,2),
  min_order_amount_inr NUMERIC(10,2) NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'all_courses' CHECK (scope IN ('all_courses', 'specific_courses')),
  applicable_course_ids UUID[] NOT NULL DEFAULT '{}',
  usage_limit_total INT NOT NULL DEFAULT 0,
  usage_limit_per_student INT NOT NULL DEFAULT 0,
  used_count INT NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons (code);
CREATE INDEX IF NOT EXISTS idx_coupons_active ON coupons (is_active, expires_at);

ALTER TABLE students ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 0;

ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS billing_name TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS billing_email TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS billing_mobile TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS original_amount NUMERIC(10,2);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(10,2) DEFAULT 0;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS tax_rate_percent NUMERIC(5,2) DEFAULT 0;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(10,2) DEFAULT 0;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS final_amount NUMERIC(10,2);
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'INR';
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES coupons(id) ON DELETE SET NULL;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS coupon_usage_recorded BOOLEAN DEFAULT FALSE;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS payment_gateway TEXT DEFAULT 'razorpay';
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS razorpay_signature_verified BOOLEAN DEFAULT FALSE;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS verification_timestamp TIMESTAMPTZ;
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS enrollment_status TEXT DEFAULT 'not_enrolled';
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS failure_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_payment_orders_razorpay_order_id ON payment_orders (razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_razorpay_payment_id ON payment_orders (razorpay_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_coupon_code ON payment_orders (coupon_code);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_orders_payment_method_check') THEN
    ALTER TABLE payment_orders DROP CONSTRAINT payment_orders_payment_method_check;
  END IF;
  ALTER TABLE payment_orders
    ADD CONSTRAINT payment_orders_payment_method_check
    CHECK (payment_method IN ('upi', 'qr', 'razorpay', 'card', 'netbanking', 'wallet'));
END $$;

ALTER TABLE coupons ENABLE ROW LEVEL SECURITY;

-- Grant backend service_role full access to all tables, sequences & schema
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

-- ============================================================
-- ENTERPRISE PERFORMANCE, INDEXING & IDEMPOTENCY MIGRATION
-- Safe to run repeatedly on existing production databases.
-- Never drops tables or deletes existing data.
-- ============================================================
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_idempotency_key
  ON payment_orders (student_id, course_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE INDEX IF NOT EXISTS idx_payment_orders_student_created
  ON payment_orders (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_course_enrollments_course_status_expiry
  ON course_enrollments (course_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_practice_attempts_student_set_status
  ON practice_attempts (student_id, mcq_set_id, status);
CREATE INDEX IF NOT EXISTS idx_practice_results_student_created
  ON practice_results (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcq_sets_chapter_status_order
  ON mcq_sets (chapter_id, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_questions_mcq_set
  ON questions (mcq_set_id);
CREATE INDEX IF NOT EXISTS idx_notifications_student_created
  ON notifications (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_student_status
  ON support_tickets (student_id, status);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON admin_audit_logs (created_at DESC);

-- ============================================================
-- DATABASE-ONLY IMAGE STORAGE (media_assets)
-- Stores all uploaded images directly in PostgreSQL (PNG/JPEG/WebP only).
-- Safe to run repeatedly; never drops tables or deletes data.
-- ============================================================
CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN (
    'course_thumbnail', 'group_photo', 'group_message', 'announcement', 'brand_logo', 'avatar', 'general'
  )),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  original_filename TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2000000),
  data_base64 TEXT NOT NULL,
  sha256 TEXT,
  uploaded_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_category_created
  ON media_assets (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_sha256
  ON media_assets (sha256)
  WHERE sha256 IS NOT NULL;

ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;
GRANT ALL PRIVILEGES ON TABLE media_assets TO service_role;

-- ============================================================
-- CATEGORY MANAGEMENT, TEACHER MANAGEMENT, TEACHER DASHBOARD,
-- GLOBAL LIVE MCQ LOCK & INTERNAL REALTIME MESSAGING MIGRATION
-- Safe, incremental, idempotent. Preserves all existing data.
-- ============================================================

-- 1. Main Categories & Subcategories
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  icon_url TEXT NOT NULL DEFAULT '',
  bg_color TEXT NOT NULL DEFAULT '#E0F2FE',
  bg_color_dark TEXT NOT NULL DEFAULT '#1E3A5F',
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_categories_active_order ON categories (is_active, sort_order, created_at);

CREATE TABLE IF NOT EXISTS subcategories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subcategories_category ON subcategories (category_id, sort_order);

-- 2. Teachers (custom auth compatible with Argon2id hashes, never plaintext passwords)
CREATE TABLE IF NOT EXISTS teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  mobile TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL DEFAULT '',
  short_description TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'teacher' CHECK (role = 'teacher'),
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teachers_email ON teachers (email);
CREATE INDEX IF NOT EXISTS idx_teachers_active ON teachers (is_active);

-- 3. Extend existing courses, subjects, chapters, and announcements safely
ALTER TABLE courses ADD COLUMN IF NOT EXISTS category_id UUID REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS subcategory_id UUID REFERENCES subcategories(id) ON DELETE SET NULL;
ALTER TABLE courses ADD COLUMN IF NOT EXISTS assigned_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_courses_category ON courses (category_id);
CREATE INDEX IF NOT EXISTS idx_courses_subcategory ON courses (subcategory_id);
CREATE INDEX IF NOT EXISTS idx_courses_teacher ON courses (assigned_teacher_id);

ALTER TABLE subjects ADD COLUMN IF NOT EXISTS icon_bg_color TEXT;
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS content TEXT NOT NULL DEFAULT '';

ALTER TABLE announcements ADD COLUMN IF NOT EXISTS created_by_role TEXT DEFAULT 'admin';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS created_by_id TEXT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS created_by_name TEXT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS attachment_url TEXT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS attachment_name TEXT;

-- 4. Access-controlled private attachments (chat images/PDFs & chapter study materials)
CREATE TABLE IF NOT EXISTS private_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL CHECK (scope IN ('chat', 'study_material', 'announcement')),
  owner_key TEXT NOT NULL,
  course_id UUID REFERENCES courses(id) ON DELETE CASCADE,
  conversation_id UUID,
  mime_type TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  data_base64 TEXT NOT NULL,
  sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_private_attachments_conv ON private_attachments (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_private_attachments_course ON private_attachments (course_id) WHERE course_id IS NOT NULL;

-- 5. Chapter Study Materials
CREATE TABLE IF NOT EXISTS study_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  material_type TEXT NOT NULL CHECK (material_type IN ('pdf', 'note', 'link', 'image')),
  attachment_id UUID REFERENCES private_attachments(id) ON DELETE SET NULL,
  external_url TEXT,
  original_filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  uploaded_by_role TEXT NOT NULL CHECK (uploaded_by_role IN ('admin', 'teacher')),
  uploaded_by_id TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_materials_chapter ON study_materials (chapter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_materials_course ON study_materials (course_id);

-- 6. Global Single Active Live MCQ Lock (atomic concurrency enforcement across Admin & Teachers)
CREATE TABLE IF NOT EXISTS live_quiz_global_lock (
  id TEXT PRIMARY KEY CHECK (id = 'global'),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  active_exam_id TEXT,
  active_exam_title TEXT,
  active_session_id TEXT,
  course_id TEXT,
  course_name TEXT,
  owner_role TEXT CHECK (owner_role IS NULL OR owner_role IN ('admin', 'teacher')),
  owner_id TEXT,
  owner_name TEXT,
  locked_at TIMESTAMPTZ,
  heartbeat_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO live_quiz_global_lock (id, is_locked)
VALUES ('global', FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION acquire_live_quiz_lock(
  p_exam_id TEXT,
  p_exam_title TEXT,
  p_session_id TEXT,
  p_course_id TEXT,
  p_course_name TEXT,
  p_owner_role TEXT,
  p_owner_id TEXT,
  p_owner_name TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_updated INT := 0;
BEGIN
  UPDATE live_quiz_global_lock
  SET is_locked = TRUE,
      active_exam_id = p_exam_id,
      active_exam_title = p_exam_title,
      active_session_id = p_session_id,
      course_id = p_course_id,
      course_name = p_course_name,
      owner_role = p_owner_role,
      owner_id = p_owner_id,
      owner_name = p_owner_name,
      locked_at = NOW(),
      heartbeat_at = NOW(),
      updated_at = NOW()
  WHERE id = 'global'
    AND (is_locked = FALSE OR active_session_id = p_session_id);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

CREATE OR REPLACE FUNCTION release_live_quiz_lock(
  p_session_id TEXT DEFAULT NULL,
  p_force BOOLEAN DEFAULT FALSE
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_updated INT := 0;
BEGIN
  UPDATE live_quiz_global_lock
  SET is_locked = FALSE,
      active_exam_id = NULL,
      active_exam_title = NULL,
      active_session_id = NULL,
      course_id = NULL,
      course_name = NULL,
      owner_role = NULL,
      owner_id = NULL,
      owner_name = NULL,
      locked_at = NULL,
      heartbeat_at = NULL,
      updated_at = NOW()
  WHERE id = 'global'
    AND (p_force = TRUE OR (p_session_id IS NOT NULL AND active_session_id = p_session_id));

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- 7. Internal Real-Time Messaging (Admin <-> Teacher <-> Teacher)
CREATE TABLE IF NOT EXISTS chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_a_key TEXT NOT NULL,
  participant_b_key TEXT NOT NULL,
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (participant_a_key, participant_b_key)
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_a ON chat_conversations (participant_a_key, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_conversations_b ON chat_conversations (participant_b_key, last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender_key TEXT NOT NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('admin', 'teacher')),
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  attachment_id UUID REFERENCES private_attachments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'delivered', 'read')),
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created ON chat_messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_unread ON chat_messages (conversation_id, status) WHERE status <> 'read';

-- 8. Extend media_assets checks for category icons, teacher avatars & sanitized SVGs
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_category_check') THEN
    ALTER TABLE media_assets DROP CONSTRAINT media_assets_category_check;
  END IF;
  ALTER TABLE media_assets
    ADD CONSTRAINT media_assets_category_check
    CHECK (category IN (
      'course_thumbnail', 'group_photo', 'group_message', 'announcement',
      'brand_logo', 'avatar', 'category_icon', 'teacher_avatar', 'chat_media', 'general'
    ));

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_mime_type_check') THEN
    ALTER TABLE media_assets DROP CONSTRAINT media_assets_mime_type_check;
  END IF;
  ALTER TABLE media_assets
    ADD CONSTRAINT media_assets_mime_type_check
    CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'));
END $$;

-- 9. Enable Row Level Security (backend uses service_role with explicit app-level RBAC)
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_quiz_global_lock ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;

GRANT ALL PRIVILEGES ON TABLE categories, subcategories, teachers, private_attachments, study_materials, live_quiz_global_lock, chat_conversations, chat_messages TO service_role;
GRANT EXECUTE ON FUNCTION acquire_live_quiz_lock(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION release_live_quiz_lock(TEXT, BOOLEAN) TO service_role;

-- 10. Popular Exams toggle, Course target/FAQs, and Teacher unique theme-aware colors
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS is_popular BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS course_is_for TEXT NOT NULL DEFAULT '';

ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS faqs JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE teachers
  ADD COLUMN IF NOT EXISTS bg_color TEXT NOT NULL DEFAULT '';

ALTER TABLE teachers
  ADD COLUMN IF NOT EXISTS bg_color_dark TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_categories_is_popular
  ON categories (is_popular, sort_order)
  WHERE is_active = TRUE;

-- 11. Dedicated Course End Date & Multi-Teacher Assignment columns
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS end_date DATE;

ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS teacher_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_courses_teacher_ids
  ON courses USING GIN (teacher_ids);

-- Safe idempotent backfill from existing assigned_teacher_id
UPDATE courses
SET teacher_ids = jsonb_build_array(assigned_teacher_id::text)
WHERE assigned_teacher_id IS NOT NULL
  AND (teacher_ids IS NULL OR teacher_ids = '[]'::jsonb);

-- Safe idempotent backfill from platform_settings.notification_toggles.__ext.courseMeta
UPDATE courses AS c
SET
  end_date = CASE
    WHEN c.end_date IS NULL
      AND (meta.val ->> 'endDate') ~ '^\d{4}-\d{2}-\d{2}'
    THEN SUBSTRING(meta.val ->> 'endDate' FROM 1 FOR 10)::date
    ELSE c.end_date
  END,
  teacher_ids = CASE
    WHEN (c.teacher_ids IS NULL OR c.teacher_ids = '[]'::jsonb)
      AND jsonb_typeof(meta.val -> 'teacherIds') = 'array'
      AND jsonb_array_length(meta.val -> 'teacherIds') > 0
    THEN meta.val -> 'teacherIds'
    ELSE c.teacher_ids
  END
FROM (
  SELECT kv.key AS course_id, kv.value AS val
  FROM platform_settings ps,
       jsonb_each(COALESCE(ps.notification_toggles -> '__ext' -> 'courseMeta', '{}'::jsonb)) AS kv
  WHERE ps.id = 'global'
) AS meta
WHERE c.id::text = meta.course_id
  AND (
    (c.end_date IS NULL AND (meta.val ->> 'endDate') ~ '^\d{4}-\d{2}-\d{2}')
    OR (
      (c.teacher_ids IS NULL OR c.teacher_ids = '[]'::jsonb)
      AND jsonb_typeof(meta.val -> 'teacherIds') = 'array'
      AND jsonb_array_length(meta.val -> 'teacherIds') > 0
    )
  );

-- Immediately refresh Supabase PostgREST API schema cache
NOTIFY pgrst, 'reload schema';

-- Verification summary (confirms all ExamSphere tables exist in public schema)
SELECT count(*) AS total_public_tables
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
