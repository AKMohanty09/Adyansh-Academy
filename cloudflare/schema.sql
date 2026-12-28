-- =============================================================================
-- ADYANSH ACADEMY — Complete Cloudflare D1 (SQLite) Database Schema
-- Fresh installation script. Do NOT execute without reviewing every table.
-- Safe to run once on a new D1 database:
--   wrangler d1 execute adyansh-academy-db --file=cloudflare/schema.sql
-- =============================================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- 1. Core Identity, Authentication & Security
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL DEFAULT '',
  avatar_r2_key TEXT,
  avatar_url TEXT NOT NULL DEFAULT '',
  email_verified_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role_active ON users (role, is_active);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  goal_category_id TEXT,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_active_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_students_status ON students (status);

CREATE TABLE IF NOT EXISTS administrators (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  admin_role TEXT NOT NULL DEFAULT 'Super Admin',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  experience TEXT NOT NULL DEFAULT '',
  short_description TEXT NOT NULL DEFAULT '',
  date_of_birth TEXT NOT NULL DEFAULT '',
  bg_color TEXT NOT NULL DEFAULT '',
  bg_color_dark TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  jti TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  revoked_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions (user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS verification_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('email_verify', 'password_reset')),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_verif_tokens_user ON verification_tokens (user_id, purpose);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- -----------------------------------------------------------------------------
-- 2. Course Hierarchy: Category -> Subcategory -> Course -> Subject -> Chapter -> MCQ Set
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon_url TEXT NOT NULL DEFAULT '',
  bg_color TEXT NOT NULL DEFAULT '#FEF3C7',
  bg_color_dark TEXT NOT NULL DEFAULT '#2B2112',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_popular INTEGER NOT NULL DEFAULT 0 CHECK (is_popular IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories (is_active, sort_order);

CREATE TABLE IF NOT EXISTS subcategories (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_subcategories_cat ON subcategories (category_id, sort_order);

CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  subcategory_id TEXT REFERENCES subcategories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  course_is_for TEXT NOT NULL DEFAULT '',
  faqs_json TEXT NOT NULL DEFAULT '[]',
  thumbnail_r2_key TEXT,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  is_free INTEGER NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),
  price_inr REAL NOT NULL DEFAULT 0 CHECK (price_inr >= 0),
  original_price_inr REAL CHECK (original_price_inr IS NULL OR original_price_inr >= 0),
  offer_banner_heading TEXT NOT NULL DEFAULT '',
  offer_banner_subheading TEXT NOT NULL DEFAULT '',
  validity_days INTEGER NOT NULL DEFAULT 365 CHECK (validity_days > 0),
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_courses_status_sort ON courses (status, sort_order);
CREATE INDEX IF NOT EXISTS idx_courses_category ON courses (category_id, status);

CREATE TABLE IF NOT EXISTS course_teachers (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (course_id, teacher_id)
);
CREATE INDEX IF NOT EXISTS idx_course_teachers_teacher ON course_teachers (teacher_id);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '',
  icon_bg_color TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_subjects_course ON subjects (course_id, sort_order);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_chapters_subject ON chapters (subject_id, sort_order);

-- -----------------------------------------------------------------------------
-- 3. MCQ Sets, Questions, Options & Exams
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mcq_sets (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  marks_per_correct REAL NOT NULL DEFAULT 2 CHECK (marks_per_correct > 0),
  negative_marking REAL NOT NULL DEFAULT 0.66 CHECK (negative_marking >= 0),
  duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes > 0),
  practice_attempt_limit INTEGER NOT NULL DEFAULT 0 CHECK (practice_attempt_limit >= 0),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  show_explanations INTEGER NOT NULL DEFAULT 1 CHECK (show_explanations IN (0, 1)),
  available_from TEXT,
  available_until TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_mcq_sets_chapter ON mcq_sets (chapter_id, status, sort_order);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  mcq_set_id TEXT NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  correct_option_index INTEGER NOT NULL CHECK (correct_option_index BETWEEN 0 AND 3),
  explanation TEXT NOT NULL DEFAULT '',
  image_r2_key TEXT,
  image_url TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  topic_tag TEXT NOT NULL DEFAULT 'General',
  version INTEGER NOT NULL DEFAULT 1,
  versions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_questions_set ON questions (mcq_set_id);

CREATE TABLE IF NOT EXISTS question_options (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  option_index INTEGER NOT NULL CHECK (option_index BETWEEN 0 AND 3),
  option_text TEXT NOT NULL,
  is_correct INTEGER NOT NULL DEFAULT 0 CHECK (is_correct IN (0, 1)),
  UNIQUE (question_id, option_index)
);
CREATE INDEX IF NOT EXISTS idx_question_options_q ON question_options (question_id);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  mcq_set_id TEXT REFERENCES mcq_sets(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  exam_type TEXT NOT NULL DEFAULT 'practice' CHECK (exam_type IN ('practice', 'official', 'mock')),
  duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes > 0),
  marks_per_correct REAL NOT NULL DEFAULT 2 CHECK (marks_per_correct > 0),
  negative_marking REAL NOT NULL DEFAULT 0.66 CHECK (negative_marking >= 0),
  starts_at TEXT,
  ends_at TEXT,
  result_policy TEXT NOT NULL DEFAULT 'immediate' CHECK (result_policy IN ('immediate', 'after_close', 'manual')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_exams_course ON exams (course_id, status);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  mcq_set_id TEXT NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  exam_id TEXT REFERENCES exams(id) ON DELETE SET NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  is_official INTEGER NOT NULL DEFAULT 0 CHECK (is_official IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted')),
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  submitted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_attempts_student_set ON exam_attempts (student_id, mcq_set_id, status);
-- Database-level guarantee: strictly ONE official submitted attempt per student per MCQ set
CREATE UNIQUE INDEX IF NOT EXISTS uniq_official_attempt_per_student_set
  ON exam_attempts (student_id, mcq_set_id)
  WHERE is_official = 1 AND status = 'submitted';

CREATE TABLE IF NOT EXISTS exam_answers (
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  selected_index INTEGER CHECK (selected_index IS NULL OR selected_index BETWEEN 0 AND 3),
  is_marked_for_review INTEGER NOT NULL DEFAULT 0 CHECK (is_marked_for_review IN (0, 1)),
  response_time_seconds REAL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS exam_results (
  attempt_id TEXT PRIMARY KEY REFERENCES exam_attempts(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  mcq_set_id TEXT NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  total_questions INTEGER NOT NULL,
  attempted INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  incorrect INTEGER NOT NULL,
  unattempted INTEGER NOT NULL,
  marks_obtained REAL NOT NULL,
  negative_marks REAL NOT NULL,
  final_score REAL NOT NULL,
  max_marks REAL NOT NULL,
  percentage REAL NOT NULL,
  accuracy REAL NOT NULL,
  time_taken_seconds INTEGER NOT NULL,
  topic_breakdown_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_results_set_score ON exam_results (mcq_set_id, final_score DESC, time_taken_seconds ASC);

CREATE TABLE IF NOT EXISTS leaderboard_entries (
  mcq_set_id TEXT NOT NULL REFERENCES mcq_sets(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  secured_marks REAL NOT NULL,
  total_marks REAL NOT NULL,
  percentage REAL NOT NULL,
  accuracy REAL NOT NULL,
  correct_count INTEGER NOT NULL,
  incorrect_count INTEGER NOT NULL,
  unattempted_count INTEGER NOT NULL,
  time_taken_seconds INTEGER NOT NULL,
  avg_response_time_seconds REAL,
  submitted_at TEXT NOT NULL,
  PRIMARY KEY (mcq_set_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
  ON leaderboard_entries (mcq_set_id, secured_marks DESC, accuracy DESC, time_taken_seconds ASC);

-- -----------------------------------------------------------------------------
-- 4. Enrollments, Coupons & Payments
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value REAL NOT NULL CHECK (discount_value > 0),
  max_discount_inr REAL,
  min_order_amount_inr REAL NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'all_courses' CHECK (scope IN ('all_courses', 'specific_courses')),
  applicable_course_ids_json TEXT NOT NULL DEFAULT '[]',
  usage_limit_total INTEGER NOT NULL DEFAULT 0,
  usage_limit_per_student INTEGER NOT NULL DEFAULT 0,
  used_count INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  gateway TEXT NOT NULL DEFAULT 'razorpay' CHECK (gateway IN ('razorpay', 'cashfree', 'free', 'coupon_100')),
  gateway_order_id TEXT UNIQUE,
  gateway_payment_id TEXT UNIQUE,
  signature_verified INTEGER NOT NULL DEFAULT 0 CHECK (signature_verified IN (0, 1)),
  idempotency_key TEXT UNIQUE,
  coupon_id TEXT REFERENCES coupons(id) ON DELETE SET NULL,
  coupon_code TEXT,
  original_amount_paise INTEGER NOT NULL CHECK (original_amount_paise >= 0),
  discount_amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount_paise >= 0),
  tax_amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_amount_paise >= 0),
  final_amount_paise INTEGER NOT NULL CHECK (final_amount_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'INITIATED' CHECK (status IN (
    'INITIATED', 'WAITING_FOR_PAYMENT', 'VERIFIED', 'FAILED',
    'REFUND_REQUESTED', 'REFUND_APPROVED', 'REFUND_PROCESSING', 'REFUNDED', 'REFUND_REJECTED'
  )),
  refund_reference TEXT,
  refund_reason TEXT,
  failure_reason TEXT,
  billing_name TEXT,
  billing_email TEXT,
  billing_mobile TEXT,
  verified_at TEXT,
  logs_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (status, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  event_id TEXT PRIMARY KEY,
  gateway TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id) ON DELETE CASCADE,
  redeemed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_lookup ON coupon_redemptions (coupon_id, student_id);

CREATE TABLE IF NOT EXISTS enrollments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('free', 'payment', 'admin_grant')),
  payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  UNIQUE (student_id, course_id)
);
CREATE INDEX IF NOT EXISTS idx_enrollments_course_status ON enrollments (course_id, status);
CREATE INDEX IF NOT EXISTS idx_enrollments_expiry ON enrollments (status, expires_at);

-- -----------------------------------------------------------------------------
-- 5. Private Media (R2) & Study Materials
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS media_objects (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN (
    'student_avatar', 'teacher_avatar', 'course_thumbnail', 'category_icon',
    'question_image', 'study_material', 'announcement', 'brand_logo', 'document'
  )),
  course_id TEXT REFERENCES courses(id) ON DELETE SET NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  is_public INTEGER NOT NULL DEFAULT 0 CHECK (is_public IN (0, 1)),
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_media_category ON media_objects (category, course_id);

CREATE TABLE IF NOT EXISTS study_materials (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  material_type TEXT NOT NULL CHECK (material_type IN ('pdf', 'note', 'link', 'image')),
  source_type TEXT NOT NULL DEFAULT 'r2_upload' CHECK (source_type IN ('r2_upload', 'external_link', 'google_drive')),
  media_object_id TEXT REFERENCES media_objects(id) ON DELETE SET NULL,
  r2_key TEXT,
  external_url TEXT,
  original_filename TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  uploaded_by_role TEXT NOT NULL CHECK (uploaded_by_role IN ('admin', 'teacher')),
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_study_materials_chapter ON study_materials (course_id, chapter_id);

-- -----------------------------------------------------------------------------
-- 6. Live Classes (Cloudflare Stream), Attendance, Chat, Polls & Recordings
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS live_classes (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL,
  scheduled_time TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  publish_status TEXT NOT NULL DEFAULT 'draft' CHECK (publish_status IN ('draft', 'published')),
  live_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (live_status IN ('scheduled', 'live', 'ended', 'cancelled')),
  stream_provider TEXT NOT NULL DEFAULT 'cloudflare_stream' CHECK (stream_provider = 'cloudflare_stream'),
  cf_live_input_uid TEXT,
  cf_rtmps_url TEXT,
  cf_stream_key_enc TEXT, -- AES-256-GCM encrypted; NEVER returned to students
  cf_playback_uid TEXT,
  require_signed_urls INTEGER NOT NULL DEFAULT 1 CHECK (require_signed_urls IN (0, 1)),
  auto_record INTEGER NOT NULL DEFAULT 1 CHECK (auto_record IN (0, 1)),
  allow_other_teachers_start INTEGER NOT NULL DEFAULT 0 CHECK (allow_other_teachers_start IN (0, 1)),
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_live_classes_course_status ON live_classes (course_id, publish_status, live_status);
CREATE INDEX IF NOT EXISTS idx_live_classes_stream_uid ON live_classes (cf_live_input_uid);

CREATE TABLE IF NOT EXISTS live_class_attendance (
  id TEXT PRIMARY KEY,
  live_class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'reconnecting', 'left', 'absent')),
  is_currently_live INTEGER NOT NULL DEFAULT 1 CHECK (is_currently_live IN (0, 1)),
  first_joined_at TEXT NOT NULL,
  last_joined_at TEXT NOT NULL,
  last_left_at TEXT,
  last_heartbeat_at TEXT,
  reconnect_count INTEGER NOT NULL DEFAULT 0,
  total_duration_seconds INTEGER NOT NULL DEFAULT 0,
  connection_events_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (live_class_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_attendance_class_live ON live_class_attendance (live_class_id, is_currently_live);

CREATE TABLE IF NOT EXISTS live_class_chat_messages (
  id TEXT PRIMARY KEY,
  live_class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  client_message_id TEXT,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('admin', 'teacher', 'student')),
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  sender_avatar_url TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  deleted_by_role TEXT CHECK (deleted_by_role IS NULL OR deleted_by_role IN ('admin', 'teacher')),
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_live_chat_class ON live_class_chat_messages (live_class_id, created_at DESC);

CREATE TABLE IF NOT EXISTS live_class_mutes (
  id TEXT PRIMARY KEY,
  live_class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  muted_by_role TEXT NOT NULL CHECK (muted_by_role IN ('admin', 'teacher')),
  muted_by_name TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (live_class_id, student_id)
);

CREATE TABLE IF NOT EXISTS live_class_polls (
  id TEXT PRIMARY KEY,
  live_class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_option_index INTEGER NOT NULL CHECK (correct_option_index BETWEEN 0 AND 3),
  positive_marks REAL NOT NULL DEFAULT 2,
  negative_marks REAL NOT NULL DEFAULT 0.66,
  timer_seconds INTEGER NOT NULL DEFAULT 30 CHECK (timer_seconds BETWEEN 5 AND 600),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'closed', 'voided')),
  published_at TEXT,
  closes_at TEXT,
  closed_at TEXT,
  voided_at TEXT,
  void_reason TEXT,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_live_polls_class_status ON live_class_polls (live_class_id, status, closes_at);

CREATE TABLE IF NOT EXISTS live_class_poll_responses (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES live_class_polls(id) ON DELETE CASCADE,
  live_class_id TEXT NOT NULL REFERENCES live_classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  selected_option_index INTEGER NOT NULL CHECK (selected_option_index BETWEEN 0 AND 3),
  is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
  marks_awarded REAL NOT NULL,
  response_time_ms INTEGER NOT NULL DEFAULT 0,
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (poll_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_poll_responses_poll ON live_class_poll_responses (poll_id, marks_awarded DESC, response_time_ms ASC);

CREATE TABLE IF NOT EXISTS recorded_classes (
  id TEXT PRIMARY KEY,
  live_class_id TEXT REFERENCES live_classes(id) ON DELETE SET NULL,
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  video_provider TEXT NOT NULL DEFAULT 'cloudflare_stream' CHECK (
    video_provider IN ('cloudflare_stream', 'youtube', 'vimeo', 'bunny', 'google_drive', 'direct_hls', 'direct_mp4')
  ),
  cf_video_uid TEXT UNIQUE,
  video_url TEXT NOT NULL DEFAULT '',
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  processing_status TEXT NOT NULL DEFAULT 'ready' CHECK (processing_status IN ('pending', 'processing', 'ready', 'error')),
  class_started_at TEXT NOT NULL,
  class_ended_at TEXT,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0, 1)),
  is_primary INTEGER NOT NULL DEFAULT 1 CHECK (is_primary IN (0, 1)),
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_recorded_classes_chapter ON recorded_classes (course_id, chapter_id, is_published);

-- -----------------------------------------------------------------------------
-- 7. Notifications, Announcements, Settings, Jobs & Audit Logs
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  course_id TEXT REFERENCES courses(id) ON DELETE CASCADE,
  target_student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT NOT NULL DEFAULT '',
  recipient_scope TEXT NOT NULL DEFAULT 'all_students' CHECK (
    recipient_scope IN ('all_students', 'enrolled_any_students', 'not_enrolled_students', 'course_students', 'single_student')
  ),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sent', 'failed')),
  scheduled_for TEXT,
  sent_at TEXT,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  created_by_role TEXT NOT NULL CHECK (created_by_role IN ('admin', 'teacher')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_announcements_due ON announcements (status, scheduled_for);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app', 'email')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'read', 'failed')),
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS application_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS processed_jobs (
  job_id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Seed default application settings (idempotent)
INSERT OR IGNORE INTO application_settings (key, value_json) VALUES (
  'platform',
  json('{"platformName":"Adyansh Academy","brandColor":"#F5A623","themeMode":"dark","brandTagline":"Competitive Exam Prep Platform","supportContact":"support@adyansh.academy","timezone":"Asia/Kolkata","rateLimitPerMinute":180,"sessionTimeoutMinutes":480,"defaultMarksPerCorrect":2,"defaultNegativeMarking":0.66,"taxRatePercent":0}')
);
