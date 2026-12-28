-- ============================================================================
-- ADYANSH ACADEMY — Complete AWS RDS / Aurora PostgreSQL Schema
-- Safe to run on a brand-new AWS RDS PostgreSQL 15/16 instance via `psql`.
-- Includes all normalized platform tables, AWS S3 media keys, AWS IVS live
-- classroom channels, polls, attendance, recorded lectures, payments, & chat.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Authentication, Roles & Students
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
  email TEXT,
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

-- 2. Categories, Subcategories & Teachers
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  icon_url TEXT NOT NULL DEFAULT '',
  bg_color TEXT NOT NULL DEFAULT '#E0F2FE',
  bg_color_dark TEXT NOT NULL DEFAULT '#1E3A5F',
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_popular BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_categories_active_order ON categories (is_active, sort_order, created_at);
CREATE INDEX IF NOT EXISTS idx_categories_is_popular ON categories (is_popular, sort_order) WHERE is_active = TRUE;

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

CREATE TABLE IF NOT EXISTS teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  mobile TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL DEFAULT '',
  short_description TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  bg_color TEXT NOT NULL DEFAULT '',
  bg_color_dark TEXT NOT NULL DEFAULT '',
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

-- 3. Course Hierarchy & Private Assets
CREATE TABLE IF NOT EXISTS courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT,
  is_free BOOLEAN NOT NULL DEFAULT FALSE,
  price_inr NUMERIC(10, 2) NOT NULL DEFAULT 0,
  original_price_inr NUMERIC(10, 2),
  offer_banner_heading TEXT,
  offer_banner_subheading TEXT,
  validity_days INTEGER NOT NULL DEFAULT 180,
  end_date DATE,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  subcategory_id UUID REFERENCES subcategories(id) ON DELETE SET NULL,
  assigned_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
  teacher_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  course_is_for TEXT NOT NULL DEFAULT '',
  faqs JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_courses_category ON courses (category_id);
CREATE INDEX IF NOT EXISTS idx_courses_subcategory ON courses (subcategory_id);
CREATE INDEX IF NOT EXISTS idx_courses_teacher ON courses (assigned_teacher_id);
CREATE INDEX IF NOT EXISTS idx_courses_teacher_ids ON courses USING GIN (teacher_ids);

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
CREATE INDEX IF NOT EXISTS idx_course_enrollments_course_status_expiry ON course_enrollments (course_id, status, expires_at);

CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'BookOpen',
  icon_bg_color TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS study_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  material_type TEXT NOT NULL CHECK (material_type IN ('pdf', 'note', 'link', 'image')),
  source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'aws_s3', 'external_link')),
  s3_key TEXT,
  attachment_id UUID REFERENCES private_attachments(id) ON DELETE SET NULL,
  external_url TEXT,
  original_filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  uploaded_by_role TEXT NOT NULL CHECK (uploaded_by_role IN ('admin', 'teacher')),
  uploaded_by_id TEXT NOT NULL,
  uploaded_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_study_materials_chapter ON study_materials (chapter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_materials_course ON study_materials (course_id);
CREATE INDEX IF NOT EXISTS idx_study_materials_s3_key ON study_materials (s3_key) WHERE s3_key IS NOT NULL;

-- 4. Live Classroom (AWS IVS), Attendance, Chat, Polls & Recorded Videos
-- Intentionally NO class-duration column: classes stay live until manually ended.
CREATE TABLE IF NOT EXISTS live_classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  scheduled_date DATE NOT NULL,
  scheduled_time TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  publish_status TEXT NOT NULL DEFAULT 'draft' CHECK (publish_status IN ('draft', 'published')),
  live_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (live_status IN ('scheduled', 'live', 'ended', 'cancelled')),
  stream_provider TEXT NOT NULL DEFAULT 'aws_ivs' CHECK (stream_provider IN ('aws_ivs')),
  aws_ivs_channel_arn TEXT,
  aws_ivs_ingest_endpoint TEXT,
  aws_ivs_stream_key TEXT,
  aws_ivs_playback_url TEXT,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_id TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS idx_live_classes_course_status ON live_classes (course_id, publish_status, live_status, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_chapter ON live_classes (chapter_id, scheduled_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_classes_teacher ON live_classes (teacher_id, scheduled_at DESC) WHERE teacher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_live_classes_aws_ivs_arn ON live_classes (aws_ivs_channel_arn) WHERE aws_ivs_channel_arn IS NOT NULL;

CREATE TABLE IF NOT EXISTS live_class_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_live_attendance_class_live ON live_class_attendance (live_class_id, is_currently_live);
CREATE INDEX IF NOT EXISTS idx_live_attendance_student ON live_class_attendance (student_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS live_class_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_live_chat_class_created ON live_class_chat_messages (live_class_id, created_at ASC);

CREATE TABLE IF NOT EXISTS live_class_mutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  muted_by_role TEXT NOT NULL CHECK (muted_by_role IN ('admin', 'teacher')),
  muted_by_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (live_class_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_live_mutes_class ON live_class_mutes (live_class_id);

CREATE TABLE IF NOT EXISTS live_class_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_live_polls_class_status ON live_class_polls (live_class_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS live_class_poll_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES live_class_polls(id) ON DELETE CASCADE,
  live_class_id UUID NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  selected_option_index SMALLINT NOT NULL CHECK (selected_option_index BETWEEN 0 AND 3),
  is_correct BOOLEAN NOT NULL,
  marks_awarded NUMERIC(8, 2) NOT NULL,
  response_time_ms INTEGER NOT NULL CHECK (response_time_ms >= 0),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (poll_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_live_poll_responses_poll ON live_class_poll_responses (poll_id, marks_awarded DESC, response_time_ms ASC);
CREATE INDEX IF NOT EXISTS idx_live_poll_responses_class_student ON live_class_poll_responses (live_class_id, student_id);

CREATE TABLE IF NOT EXISTS recorded_videos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  live_class_id UUID REFERENCES live_classes(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id UUID NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  video_provider TEXT NOT NULL CHECK (
    video_provider IN ('youtube', 'vimeo', 'bunny', 'aws_ivs', 'aws_s3', 'direct_hls', 'direct_mp4', 'custom_embed')
  ),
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_recorded_videos_single_primary_per_class ON recorded_videos (live_class_id) WHERE live_class_id IS NOT NULL AND is_primary = TRUE;
CREATE INDEX IF NOT EXISTS idx_recorded_videos_chapter ON recorded_videos (chapter_id, is_published, class_started_at DESC);
CREATE INDEX IF NOT EXISTS idx_recorded_videos_course ON recorded_videos (course_id, class_started_at DESC);
CREATE INDEX IF NOT EXISTS idx_recorded_videos_s3_key ON recorded_videos (s3_key) WHERE s3_key IS NOT NULL;

-- 5. MCQ Sets & Practice Engine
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

CREATE INDEX IF NOT EXISTS idx_mcq_sets_chapter_status_order ON mcq_sets (chapter_id, status, sort_order);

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

CREATE INDEX IF NOT EXISTS idx_questions_mcq_set ON questions (mcq_set_id);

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

CREATE INDEX IF NOT EXISTS idx_practice_attempts_student_set_status ON practice_attempts (student_id, mcq_set_id, status);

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

CREATE INDEX IF NOT EXISTS idx_practice_results_student_created ON practice_results (student_id, created_at DESC);

-- 6. Coupons, Payments & Bank Reconciliation
CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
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

CREATE TABLE IF NOT EXISTS payment_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code TEXT NOT NULL UNIQUE,
  payment_reference TEXT,
  idempotency_key TEXT,
  student_id UUID NOT NULL REFERENCES students(id),
  student_mobile TEXT,
  billing_name TEXT,
  billing_email TEXT,
  billing_mobile TEXT,
  course_id UUID NOT NULL REFERENCES courses(id),
  expected_amount NUMERIC(10, 2) NOT NULL,
  original_amount NUMERIC(10,2),
  discount_amount NUMERIC(10,2) DEFAULT 0,
  tax_rate_percent NUMERIC(5,2) DEFAULT 0,
  tax_amount NUMERIC(10,2) DEFAULT 0,
  final_amount NUMERIC(10,2),
  currency TEXT DEFAULT 'INR',
  coupon_id UUID REFERENCES coupons(id) ON DELETE SET NULL,
  coupon_code TEXT,
  coupon_usage_recorded BOOLEAN DEFAULT FALSE,
  payment_gateway TEXT DEFAULT 'razorpay',
  razorpay_order_id TEXT,
  razorpay_payment_id TEXT,
  razorpay_signature_verified BOOLEAN DEFAULT FALSE,
  verification_timestamp TIMESTAMPTZ,
  enrollment_status TEXT DEFAULT 'not_enrolled',
  failure_reason TEXT,
  payment_method TEXT CHECK (payment_method IN ('upi', 'qr', 'razorpay', 'card', 'netbanking', 'wallet')),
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_payment_ref
  ON payment_orders(payment_reference) WHERE payment_reference IS NOT NULL AND payment_reference <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_idempotency_key
  ON payment_orders (student_id, course_id, idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_student_created ON payment_orders (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_razorpay_order_id ON payment_orders (razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_razorpay_payment_id ON payment_orders (razorpay_payment_id);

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
  ON upi_bank_transactions(utr_reference) WHERE utr_reference IS NOT NULL AND utr_reference <> '';
CREATE INDEX IF NOT EXISTS idx_upi_bank_tx_status ON upi_bank_transactions(match_status, imported_at DESC);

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

-- 7. Communities, Announcements, Support, Messaging, Media & Settings
CREATE TABLE IF NOT EXISTS telegram_communities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id UUID NOT NULL UNIQUE REFERENCES courses(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  telegram_group_id TEXT NOT NULL,
  description TEXT,
  photo_url TEXT,
  invite_url TEXT,
  welcome_message TEXT,
  chat_locked BOOLEAN NOT NULL DEFAULT FALSE,
  strict_enrollment_guard BOOLEAN NOT NULL DEFAULT TRUE,
  protect_content BOOLEAN NOT NULL DEFAULT FALSE,
  member_count INT DEFAULT 0,
  setup_status TEXT DEFAULT 'pending_bot_add',
  bot_permissions JSONB,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  bot_is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  auto_remove_on_expiry BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  created_by_role TEXT DEFAULT 'admin',
  created_by_id TEXT,
  created_by_name TEXT,
  attachment_url TEXT,
  attachment_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE INDEX IF NOT EXISTS idx_notifications_student_created ON notifications (student_id, created_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_support_tickets_student_status ON support_tickets (student_id, status);

CREATE TABLE IF NOT EXISTS support_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('student', 'admin')),
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN (
    'course_thumbnail', 'group_photo', 'group_message', 'announcement',
    'brand_logo', 'avatar', 'category_icon', 'teacher_avatar', 'chat_media', 'general'
  )),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml')),
  original_filename TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 2000000),
  data_base64 TEXT NOT NULL,
  sha256 TEXT,
  uploaded_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_category_created ON media_assets (category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_sha256 ON media_assets (sha256) WHERE sha256 IS NOT NULL;

CREATE TABLE IF NOT EXISTS platform_settings (
  id TEXT PRIMARY KEY DEFAULT 'global',
  platform_name TEXT NOT NULL DEFAULT 'Adyansh Academy',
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
  upi_receipt_retention_days INTEGER NOT NULL DEFAULT 30,
  tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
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

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created ON admin_audit_logs (created_at DESC);

INSERT INTO admin_roles (name, description)
VALUES ('Super Admin', 'Full administrative control over Adyansh Academy')
ON CONFLICT (name) DO NOTHING;

INSERT INTO platform_settings (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

SELECT count(*) AS total_public_tables
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
