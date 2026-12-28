import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AdminAuditLog,
  Announcement,
  Category,
  Chapter,
  CommunityMembership,
  Coupon,
  Course,
  CourseEnrollment,
  LiveClass,
  LiveClassAttendanceRecord,
  LiveClassChatMessage,
  LiveClassMute,
  LiveClassPoll,
  LiveClassPollResponse,
  McqSet,
  NotificationRecord,
  PaymentOrder,
  PlatformSettings,
  PracticeAnswerRecord,
  PracticeAttempt,
  Question,
  RecordedVideo,
  ScheduledGroupMessage,
  ScoredResult,
  Student,
  StudyMaterial,
  Subcategory,
  Subject,
  SupportTicket,
  TeacherAccount,
  TelegramCommunity,
  TelegramInviteLink,
  TopicBreakdownItem,
  UpiBankStatement,
  UpiBankTransaction,
} from '../src/shared/types.ts';
import type { PlatformDatabase } from './store.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v?: string | null): v is string {
  return Boolean(v && UUID_RE.test(v));
}

export interface RawDatabaseTables {
  adminsRows: Record<string, any>[];
  studentsRows: Record<string, any>[];
  coursesRows: Record<string, any>[];
  enrollmentsRows: Record<string, any>[];
  subjectsRows: Record<string, any>[];
  chaptersRows: Record<string, any>[];
  mcqSetsRows: Record<string, any>[];
  questionsRows: Record<string, any>[];
  optionsRows: Record<string, any>[];
  versionsRows: Record<string, any>[];
  practiceAttemptsRows: Record<string, any>[];
  practiceAnswersRows: Record<string, any>[];
  practiceResultsRows: Record<string, any>[];
  paymentsRows: Record<string, any>[];
  bankStatementsRows: Record<string, any>[];
  bankTransactionsRows: Record<string, any>[];
  paymentLogsRows: Record<string, any>[];
  webhookEventsRows: Record<string, any>[];
  communitiesRows: Record<string, any>[];
  invitesRows: Record<string, any>[];
  membershipsRows: Record<string, any>[];
  announcementsRows: Record<string, any>[];
  ticketsRows: Record<string, any>[];
  ticketMessagesRows: Record<string, any>[];
  notificationsRows: Record<string, any>[];
  auditRows: Record<string, any>[];
  settingsRows: Record<string, any>[];
  couponsRows: Record<string, any>[];
  categoriesRows: Record<string, any>[];
  subcategoriesRows: Record<string, any>[];
  teachersRows: Record<string, any>[];
  studyMaterialsRows: Record<string, any>[];
  liveClassesRows: Record<string, any>[];
  liveAttendanceRows: Record<string, any>[];
  liveChatRows: Record<string, any>[];
  liveMutesRows: Record<string, any>[];
  livePollsRows: Record<string, any>[];
  livePollResponsesRows: Record<string, any>[];
  recordedVideosRows: Record<string, any>[];
}

export function normalizeSupabaseUrl(raw?: string): string {
  if (!raw) return '';
  let url = raw.trim().replace(/^SUPABASE_URL\s*=\s*/i, '');
  url = url.replace(/^["'\s]+|["'\s]+$/g, '');
  url = url.replace(/\/(rest|auth|storage)\/v\d+\/?$/i, '');
  url = url.replace(/\/+$/, '');
  return url;
}

export function normalizeSupabaseKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.trim().replace(/^SUPABASE_SERVICE_ROLE_KEY\s*=\s*/i, '');
  key = key.replace(/^["'\s]+|["'\s]+$/g, '');
  key = key.replace(/^Bearer\s+/i, '');
  key = key.replace(/^["'\s]+|["'\s]+$/g, '');
  return key;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    normalizeSupabaseUrl(process.env.SUPABASE_URL) &&
      normalizeSupabaseKey(process.env.SUPABASE_SERVICE_ROLE_KEY),
  );
}

/**
 * Safely inspect the configured Supabase key type without exposing any secret value.
 * Helps immediately diagnose accidentally using the `anon` / publishable key, quotes,
 * swapped URL/key values, or a malformed token instead of `service_role` / `sb_secret_...`.
 */
export function detectSupabaseKeyRole(rawKey?: string): string {
  const key = normalizeSupabaseKey(rawKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!key) return 'missing';
  if (/^https?:\/\//i.test(key)) return 'unknown (looks like a URL — paste the API key, not SUPABASE_URL)';
  if (key.startsWith('sb_publishable_')) return 'publishable (wrong key — use service_role/secret)';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload.role) return String(payload.role);
      return 'unknown (JWT without role claim)';
    } catch {
      return 'unknown (malformed JWT)';
    }
  }
  if (key.length < 24) return 'unknown (too short — key may be truncated or wrong secret)';
  return 'unknown (not a Supabase service_role JWT or sb_secret_ key)';
}

function getClient(): SupabaseClient | null {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = normalizeSupabaseKey(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('SUPABASE_URL must start with https://');
    }
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL. Use your Supabase Project URL (https://<project-ref>.supabase.co).');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getSupabaseServiceClient(): SupabaseClient | null {
  return getClient();
}

async function selectAll<T>(client: SupabaseClient, table: string): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const rows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await client.from(table).select('*').range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (/invalid api key/i.test(error.message)) {
        const roleHint = detectSupabaseKeyRole();
        throw new Error(
          `Supabase rejected SUPABASE_SERVICE_ROLE_KEY ("Invalid API key", detected: ${roleHint}). Open Supabase Dashboard → Project Settings → API Keys, copy the exact "service_role" (or "sb_secret_...") key without quotes or extra spaces, and save it in AI Studio Secrets.`,
        );
      }
      throw new Error(`Supabase read failed on "${table}": ${error.message}`);
    }
    const batch = (data || []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return rows;
}

export async function loadDatabaseFromSupabase(
  defaultSettings: PlatformSettings,
): Promise<PlatformDatabase> {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
  const key = normalizeSupabaseKey(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (/^https?:\/\//i.test(key) && !/^https?:\/\//i.test(url)) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY appear to be swapped in AI Studio Secrets.');
  }
  const client = getClient();
  if (!client) {
    throw new Error('SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.');
  }

  const [
    adminsRows,
    studentsRows,
    coursesRows,
    enrollmentsRows,
    subjectsRows,
    chaptersRows,
    mcqSetsRows,
    questionsRows,
    optionsRows,
    versionsRows,
    practiceAttemptsRows,
    practiceAnswersRows,
    practiceResultsRows,
    paymentsRows,
    bankStatementsRows,
    bankTransactionsRows,
    paymentLogsRows,
    webhookEventsRows,
    communitiesRows,
    invitesRows,
    membershipsRows,
    announcementsRows,
    ticketsRows,
    ticketMessagesRows,
    notificationsRows,
    auditRows,
    settingsRows,
  ] = await Promise.all([
    selectAll<Record<string, any>>(client, 'admins'),
    selectAll<Record<string, any>>(client, 'students'),
    selectAll<Record<string, any>>(client, 'courses'),
    selectAll<Record<string, any>>(client, 'course_enrollments'),
    selectAll<Record<string, any>>(client, 'subjects'),
    selectAll<Record<string, any>>(client, 'chapters'),
    selectAll<Record<string, any>>(client, 'mcq_sets'),
    selectAll<Record<string, any>>(client, 'questions'),
    selectAll<Record<string, any>>(client, 'question_options'),
    selectAll<Record<string, any>>(client, 'question_versions'),
    selectAll<Record<string, any>>(client, 'practice_attempts'),
    selectAll<Record<string, any>>(client, 'practice_answers'),
    selectAll<Record<string, any>>(client, 'practice_results'),
    selectAll<Record<string, any>>(client, 'payment_orders'),
    selectAll<Record<string, any>>(client, 'upi_bank_statements'),
    selectAll<Record<string, any>>(client, 'upi_bank_transactions'),
    selectAll<Record<string, any>>(client, 'payment_verification_logs'),
    selectAll<Record<string, any>>(client, 'payment_webhook_events'),
    selectAll<Record<string, any>>(client, 'telegram_communities'),
    selectAll<Record<string, any>>(client, 'telegram_invite_links'),
    selectAll<Record<string, any>>(client, 'community_memberships'),
    selectAll<Record<string, any>>(client, 'announcements'),
    selectAll<Record<string, any>>(client, 'support_tickets'),
    selectAll<Record<string, any>>(client, 'support_messages'),
    selectAll<Record<string, any>>(client, 'notifications'),
    selectAll<Record<string, any>>(client, 'admin_audit_logs'),
    selectAll<Record<string, any>>(client, 'platform_settings'),
  ]);

  let couponsRows: Record<string, any>[] = [];
  try {
    couponsRows = await selectAll<Record<string, any>>(client, 'coupons');
  } catch (err) {
    console.warn('[Supabase] Could not read "coupons" table (falling back to settings meta):', err instanceof Error ? err.message : err);
  }

  const selectOptional = async (table: string): Promise<Record<string, any>[]> => {
    try {
      return await selectAll<Record<string, any>>(client, table);
    } catch (err) {
      console.warn(`[Supabase] Optional table "${table}" not yet available:`, err instanceof Error ? err.message : err);
      return [];
    }
  };

  const [
    categoriesRows,
    subcategoriesRows,
    teachersRows,
    studyMaterialsRows,
    liveClassesRows,
    liveAttendanceRows,
    liveChatRows,
    liveMutesRows,
    livePollsRows,
    livePollResponsesRows,
    recordedVideosRows,
  ] = await Promise.all([
    selectOptional('categories'),
    selectOptional('subcategories'),
    selectOptional('teachers'),
    selectOptional('study_materials'),
    selectOptional('live_classes'),
    selectOptional('live_class_attendance'),
    selectOptional('live_class_chat_messages'),
    selectOptional('live_class_mutes'),
    selectOptional('live_class_polls'),
    selectOptional('live_class_poll_responses'),
    selectOptional('recorded_videos'),
  ]);

  return hydratePlatformDatabaseFromRows(
    {
      adminsRows,
      studentsRows,
      coursesRows,
      enrollmentsRows,
      subjectsRows,
      chaptersRows,
      mcqSetsRows,
      questionsRows,
      optionsRows,
      versionsRows,
      practiceAttemptsRows,
      practiceAnswersRows,
      practiceResultsRows,
      paymentsRows,
      bankStatementsRows,
      bankTransactionsRows,
      paymentLogsRows,
      webhookEventsRows,
      communitiesRows,
      invitesRows,
      membershipsRows,
      announcementsRows,
      ticketsRows,
      ticketMessagesRows,
      notificationsRows,
      auditRows,
      settingsRows,
      couponsRows,
      categoriesRows,
      subcategoriesRows,
      teachersRows,
      studyMaterialsRows,
      liveClassesRows,
      liveAttendanceRows,
      liveChatRows,
      liveMutesRows,
      livePollsRows,
      livePollResponsesRows,
      recordedVideosRows,
    },
    defaultSettings,
  );
}

export function hydratePlatformDatabaseFromRows(
  raw: RawDatabaseTables,
  defaultSettings: PlatformSettings,
): PlatformDatabase {
  const {
    adminsRows,
    studentsRows,
    coursesRows,
    enrollmentsRows,
    subjectsRows,
    chaptersRows,
    mcqSetsRows,
    questionsRows,
    optionsRows,
    versionsRows,
    practiceAttemptsRows,
    practiceAnswersRows,
    practiceResultsRows,
    paymentsRows,
    bankStatementsRows,
    bankTransactionsRows,
    paymentLogsRows,
    webhookEventsRows,
    communitiesRows,
    invitesRows,
    membershipsRows,
    announcementsRows,
    ticketsRows,
    ticketMessagesRows,
    notificationsRows,
    auditRows,
    settingsRows,
    couponsRows,
    categoriesRows,
    subcategoriesRows,
    teachersRows,
    studyMaterialsRows,
    liveClassesRows,
    liveAttendanceRows,
    liveChatRows,
    liveMutesRows,
    livePollsRows,
    livePollResponsesRows,
    recordedVideosRows,
  } = raw;

  const adminRow = adminsRows[0];
  const admin = adminRow
    ? {
        id: adminRow.id,
        name: adminRow.name,
        email: adminRow.email,
        role: 'Super Admin',
        avatarUrl: adminRow.avatar_url || '/src/assets/images/admin_avatar_1797940113430.jpg',
        passwordHash: adminRow.password_hash,
        createdAt: adminRow.created_at,
      }
    : null;

  const optionsByQ = new Map<string, [string, string, string, string]>();
  const correctByQ = new Map<string, number>();
  for (const opt of optionsRows) {
    const arr = optionsByQ.get(opt.question_id) || ['', '', '', ''];
    if (opt.option_index >= 0 && opt.option_index <= 3) {
      arr[opt.option_index] = opt.option_text;
      if (opt.is_correct) correctByQ.set(opt.question_id, opt.option_index);
    }
    optionsByQ.set(opt.question_id, arr as [string, string, string, string]);
  }

  const versionsByQ = new Map<string, Question['versions']>();
  for (const v of versionsRows) {
    const list = versionsByQ.get(v.question_id) || [];
    list.push({
      version: v.version,
      questionText: v.question_text,
      options: (v.options_json || ['', '', '', '']) as [string, string, string, string],
      correctOptionIndex: v.correct_option_index,
      explanation: v.explanation || '',
      editedBy: v.edited_by || 'Admin',
      editedAt: v.created_at,
    });
    versionsByQ.set(v.question_id, list);
  }

  const questions: Question[] = questionsRows.map((q) => ({
    id: q.id,
    mcqSetId: q.mcq_set_id,
    questionText: q.question_text,
    options: optionsByQ.get(q.id) || ['', '', '', ''],
    correctOptionIndex: correctByQ.get(q.id) ?? 0,
    explanation: q.explanation || '',
    imageUrl: q.image_url || undefined,
    difficulty: q.difficulty,
    topicTag: q.topic_tag || 'General',
    version: q.version || 1,
    versions: (versionsByQ.get(q.id) || []).sort((a, b) => a.version - b.version),
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  }));

  const pAnsByAttempt = new Map<string, Record<string, PracticeAnswerRecord>>();
  for (const a of practiceAnswersRows) {
    const map = pAnsByAttempt.get(a.attempt_id) || {};
    map[a.question_id] = {
      questionId: a.question_id,
      selectedIndex: a.selected_index,
      isMarkedForReview: Boolean(a.is_marked_for_review),
      updatedAt: a.updated_at,
    };
    pAnsByAttempt.set(a.attempt_id, map);
  }

  const pResByAttempt = new Map<string, ScoredResult>();
  for (const r of practiceResultsRows) {
    pResByAttempt.set(r.attempt_id, {
      totalQuestions: r.total_questions,
      attempted: r.attempted,
      correct: r.correct,
      incorrect: r.incorrect,
      unattempted: r.unattempted,
      marksObtained: Number(r.marks_obtained),
      negativeMarks: Number(r.negative_marks),
      finalScore: Number(r.final_score),
      maxMarks: Number(r.max_marks),
      percentage: Number(r.percentage),
      accuracy: Number(r.accuracy),
      timeTakenSeconds: r.time_taken_seconds,
      topicBreakdown: Array.isArray(r.topic_breakdown_json) ? (r.topic_breakdown_json as TopicBreakdownItem[]) : [],
    });
  }

  const practiceAttempts: PracticeAttempt[] = practiceAttemptsRows.map((p) => ({
    id: p.id,
    studentId: p.student_id,
    mcqSetId: p.mcq_set_id,
    attemptNumber: Number(p.attempt_number || 1),
    isOfficial: p.is_official !== undefined ? Boolean(p.is_official) : true,
    startedAt: p.started_at,
    submittedAt: p.submitted_at || undefined,
    status: p.status,
    answers: pAnsByAttempt.get(p.id) || {},
    result: pResByAttempt.get(p.id),
  }));

  const logsByPayment = new Map<string, PaymentOrder['logs']>();
  for (const l of paymentLogsRows) {
    const list = logsByPayment.get(l.payment_order_id) || [];
    list.push({
      id: l.id,
      action: l.action,
      actor: l.actor,
      note: typeof l.details?.note === 'string' ? l.details.note : '',
      reason: typeof l.details?.reason === 'string' ? l.details.reason : undefined,
      metadata: l.details?.metadata && typeof l.details.metadata === 'object' ? l.details.metadata : undefined,
      at: l.created_at,
    });
    logsByPayment.set(l.payment_order_id, list);
  }

  const allowedPaymentMethods = new Set(['upi', 'qr', 'razorpay', 'card', 'netbanking', 'wallet']);
  const payments: PaymentOrder[] = paymentsRows.map((p) => ({
    id: p.id,
    orderCode: p.order_code,
    paymentReference: p.payment_reference || undefined,
    studentId: p.student_id,
    studentMobile: p.student_mobile || undefined,
    courseId: p.course_id,
    expectedAmount: Number(p.expected_amount),
    billingName: p.billing_name || undefined,
    billingEmail: p.billing_email || undefined,
    billingMobile: p.billing_mobile || undefined,
    originalAmount: p.original_amount !== null && p.original_amount !== undefined ? Number(p.original_amount) : undefined,
    discountAmount: p.discount_amount !== null && p.discount_amount !== undefined ? Number(p.discount_amount) : undefined,
    taxRatePercent: p.tax_rate_percent !== null && p.tax_rate_percent !== undefined ? Number(p.tax_rate_percent) : undefined,
    taxAmount: p.tax_amount !== null && p.tax_amount !== undefined ? Number(p.tax_amount) : undefined,
    finalAmount: p.final_amount !== null && p.final_amount !== undefined ? Number(p.final_amount) : undefined,
    currency: p.currency || undefined,
    couponId: p.coupon_id || undefined,
    couponCode: p.coupon_code || undefined,
    couponUsageRecorded: p.coupon_usage_recorded !== null && p.coupon_usage_recorded !== undefined ? Boolean(p.coupon_usage_recorded) : undefined,
    paymentGateway: p.payment_gateway || undefined,
    idempotencyKey: p.idempotency_key || undefined,
    razorpayOrderId: p.razorpay_order_id || undefined,
    razorpayPaymentId: p.razorpay_payment_id || undefined,
    razorpaySignatureVerified: p.razorpay_signature_verified !== null && p.razorpay_signature_verified !== undefined ? Boolean(p.razorpay_signature_verified) : undefined,
    verificationTimestamp: p.verification_timestamp || undefined,
    enrollmentStatus: p.enrollment_status || undefined,
    failureReason: p.failure_reason || undefined,
    paymentMethod: allowedPaymentMethods.has(String(p.payment_method))
      ? (String(p.payment_method) as PaymentOrder['paymentMethod'])
      : undefined,
    status: p.status,
    utrReference: p.utr_reference || '',
    payerUpiId: p.payer_upi_id || undefined,
    upiAppName: p.upi_app_name || undefined,
    paidDate: p.paid_date || undefined,
    paidTime: p.paid_time || undefined,
    displayedStatus: p.displayed_status || undefined,
    screenshotUrl: p.screenshot_url || '',
    receiptStorageKey: p.receipt_storage_key || undefined,
    receiptMimeType: p.receipt_mime_type || undefined,
    receiptUploadedAt: p.receipt_uploaded_at || undefined,
    receiptDeletedAt: p.receipt_deleted_at || undefined,
    ocrData: p.ocr_data_json && typeof p.ocr_data_json === 'object' ? p.ocr_data_json : undefined,
    matchedBankTransactionId: p.matched_bank_transaction_id || undefined,
    matchMethod: p.match_method || undefined,
    reviewReason: p.review_reason || undefined,
    reviewerNotes: p.reviewer_notes || '',
    verifiedBy: p.verified_by || undefined,
    verifiedAt: p.verified_at || undefined,
    submittedAt: p.submitted_at || undefined,
    refundReason: p.refund_reason || undefined,
    refundReference: p.refund_reference || undefined,
    refundRequestedAt: p.refund_requested_at || undefined,
    refundApprovedAt: p.refund_approved_at || undefined,
    refundProcessedAt: p.refund_processed_at || undefined,
    refundRejectedReason: p.refund_rejected_reason || undefined,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    logs: (logsByPayment.get(p.id) || []).sort((a, b) => a.at.localeCompare(b.at)),
  }));

  const bankStatements: UpiBankStatement[] = bankStatementsRows
    .sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)))
    .map((s) => ({
      id: s.id,
      fileName: s.file_name,
      fileType: s.file_type,
      fileHash: s.file_hash,
      fileSizeBytes: Number(s.file_size_bytes || 0),
      storageKey: s.storage_key || undefined,
      uploadedBy: s.uploaded_by || 'Admin',
      uploadedAt: s.uploaded_at,
      processingStatus: s.processing_status,
      totalRowsParsed: Number(s.total_rows_parsed || 0),
      newlyImportedCount: Number(s.newly_imported_count || 0),
      skippedDuplicateCount: Number(s.skipped_duplicate_count || 0),
      matchedCount: Number(s.matched_count || 0),
      reviewRequiredCount: Number(s.review_required_count || 0),
      unmatchedCount: Number(s.unmatched_count || 0),
      errorDetail: s.error_detail || undefined,
    }));

  const bankTransactions: UpiBankTransaction[] = bankTransactionsRows
    .sort((a, b) => String(b.imported_at).localeCompare(String(a.imported_at)))
    .map((t) => ({
      id: t.id,
      statementId: t.statement_id,
      transactionFingerprint: t.transaction_fingerprint,
      utrReference: t.utr_reference || '',
      paymentReference: t.payment_reference || undefined,
      amount: Number(t.amount || 0),
      creditDate: t.credit_date || '',
      creditTime: t.credit_time || undefined,
      narration: t.narration || '',
      payerUpiId: t.payer_upi_id || undefined,
      matchStatus: t.match_status,
      matchedPaymentOrderId: t.matched_payment_order_id || undefined,
      matchMethod: t.match_method || undefined,
      reviewReason: t.review_reason || undefined,
      importedAt: t.imported_at,
    }));

  const msgsByTicket = new Map<string, SupportTicket['messages']>();
  for (const m of ticketMessagesRows) {
    const list = msgsByTicket.get(m.ticket_id) || [];
    list.push({
      id: m.id,
      senderType: m.sender_type,
      senderName: m.sender_name,
      body: m.body,
      createdAt: m.created_at,
    });
    msgsByTicket.set(m.ticket_id, list);
  }

  const supportTickets: SupportTicket[] = ticketsRows.map((t) => ({
    id: t.id,
    ticketNumber: t.ticket_number,
    studentId: t.student_id,
    category: t.category,
    subject: t.subject,
    relatedCourseId: t.related_course_id || undefined,
    status: t.status,
    assignedAdmin: t.assigned_admin_id || 'Admin',
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    messages: (msgsByTicket.get(t.id) || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }));

  const settingsRow = settingsRows.find((r) => r.id === 'global') || settingsRows[0];
  const rawToggles: Record<string, unknown> =
    settingsRow?.notification_toggles && typeof settingsRow.notification_toggles === 'object'
      ? settingsRow.notification_toggles
      : {};
  const extMeta = (rawToggles.__ext && typeof rawToggles.__ext === 'object'
    ? rawToggles.__ext
    : {}) as {
    supportBotUrl?: string;
    logoUrlLight?: string;
    logoUrlDark?: string;
    mcqPublishMessageTemplate?: string;
    courseStartDates?: Record<string, string>;
    courseMeta?: Record<string, { originalPriceInr?: number; offerBannerHeading?: string; offerBannerSubheading?: string; endDate?: string; teacherIds?: string[] }>;
    mcqSetDurations?: Record<string, number>;
    scheduledGroupMessages?: ScheduledGroupMessage[];
    communityMeta?: Record<string, Record<string, unknown>>;
    announcementMeta?: Record<string, Record<string, unknown>>;
    detectedTelegramGroups?: Array<Record<string, unknown>>;
    upiReceiptRetentionDays?: number;
    businessIdentity?: PlatformSettings['businessIdentity'];
    taxRatePercent?: number;
    coupons?: Coupon[];
    studentMeta?: Record<string, { email?: string }>;
    paymentMeta?: Record<string, Partial<PaymentOrder>>;
  };
  const cleanToggles: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(rawToggles)) {
    if (k !== '__ext' && typeof v === 'boolean') cleanToggles[k] = v;
  }
  const courseStartDates = extMeta.courseStartDates && typeof extMeta.courseStartDates === 'object' ? extMeta.courseStartDates : {};
  const courseMeta = extMeta.courseMeta && typeof extMeta.courseMeta === 'object' ? extMeta.courseMeta : {};
  const mcqSetDurations = extMeta.mcqSetDurations && typeof extMeta.mcqSetDurations === 'object' ? extMeta.mcqSetDurations : {};
  const scheduledGroupMessages = Array.isArray(extMeta.scheduledGroupMessages) ? extMeta.scheduledGroupMessages : [];
  const communityMeta = extMeta.communityMeta && typeof extMeta.communityMeta === 'object' ? extMeta.communityMeta : {};
  const announcementMeta = extMeta.announcementMeta && typeof extMeta.announcementMeta === 'object' ? extMeta.announcementMeta : {};
  const studentMeta = extMeta.studentMeta && typeof extMeta.studentMeta === 'object' ? extMeta.studentMeta : {};
  const paymentMeta = extMeta.paymentMeta && typeof extMeta.paymentMeta === 'object' ? extMeta.paymentMeta : {};
  const couponsFromTable: Coupon[] = couponsRows.map((c) => ({
    id: c.id,
    code: String(c.code || '').toUpperCase(),
    description: c.description || '',
    discountType: c.discount_type === 'fixed' ? 'fixed' : 'percentage',
    discountValue: Number(c.discount_value || 0),
    maxDiscountInr:
      c.max_discount_inr !== null && c.max_discount_inr !== undefined
        ? Number(c.max_discount_inr)
        : undefined,
    minOrderAmountInr: Number(c.min_order_amount_inr || 0),
    scope: c.scope === 'specific_courses' ? 'specific_courses' : 'all_courses',
    applicableCourseIds: Array.isArray(c.applicable_course_ids) ? c.applicable_course_ids : [],
    usageLimitTotal: Number(c.usage_limit_total || 0),
    usageLimitPerStudent: Number(c.usage_limit_per_student || 0),
    usedCount: Number(c.used_count || 0),
    startsAt: c.starts_at || undefined,
    expiresAt: c.expires_at || undefined,
    isActive: c.is_active !== false,
    createdAt: c.created_at,
    updatedAt: c.updated_at || c.created_at,
  }));
  const coupons: Coupon[] =
    couponsFromTable.length > 0
      ? couponsFromTable
      : Array.isArray(extMeta.coupons)
        ? extMeta.coupons
        : [];
  const detectedTelegramGroups = Array.isArray(extMeta.detectedTelegramGroups)
    ? (extMeta.detectedTelegramGroups as unknown as PlatformDatabase['detectedTelegramGroups'])
    : [];

  const hasExplicitLogoColumns =
    typeof settingsRow?.logo_url_light === 'string' ||
    typeof settingsRow?.logo_url_dark === 'string' ||
    typeof extMeta.logoUrlLight === 'string' ||
    typeof extMeta.logoUrlDark === 'string';
  const legacySettingsLogo =
    typeof settingsRow?.logo_url === 'string' ? settingsRow.logo_url : defaultSettings.logoUrl;
  const resolvedLogoLight =
    typeof settingsRow?.logo_url_light === 'string' && settingsRow.logo_url_light
      ? settingsRow.logo_url_light
      : typeof extMeta.logoUrlLight === 'string'
        ? extMeta.logoUrlLight
        : hasExplicitLogoColumns
          ? ''
          : legacySettingsLogo;
  const resolvedLogoDark =
    typeof settingsRow?.logo_url_dark === 'string' && settingsRow.logo_url_dark
      ? settingsRow.logo_url_dark
      : typeof extMeta.logoUrlDark === 'string'
        ? extMeta.logoUrlDark
        : '';

  const settings: PlatformSettings = settingsRow
    ? {
        platformName: settingsRow.platform_name || defaultSettings.platformName,
        logoUrl: resolvedLogoLight || legacySettingsLogo || resolvedLogoDark || '',
        logoUrlLight: resolvedLogoLight,
        logoUrlDark: resolvedLogoDark,
        brandColor:
          typeof settingsRow.brand_color === 'string' && /^#[0-9a-f]{6}$/i.test(settingsRow.brand_color)
            ? settingsRow.brand_color
            : defaultSettings.brandColor,
        themeMode:
          settingsRow.theme_mode === 'light' || settingsRow.theme_mode === 'dark' || settingsRow.theme_mode === 'system'
            ? settingsRow.theme_mode
            : defaultSettings.themeMode,
        brandTagline:
          typeof settingsRow.brand_tagline === 'string' ? settingsRow.brand_tagline : defaultSettings.brandTagline,
        supportContact: settingsRow.support_contact ?? defaultSettings.supportContact,
        supportBotUrl: typeof extMeta.supportBotUrl === 'string' ? extMeta.supportBotUrl : '',
        timezone: settingsRow.timezone || defaultSettings.timezone,
        defaultLanguage: settingsRow.default_language || defaultSettings.defaultLanguage,
        upiId: settingsRow.upi_id ?? defaultSettings.upiId,
        upiMerchantName: settingsRow.upi_merchant_name ?? defaultSettings.upiMerchantName,
        paymentInstructions: settingsRow.payment_instructions || defaultSettings.paymentInstructions,
        manualVerificationEnabled: settingsRow.manual_verification_enabled ?? true,
        upiReceiptRetentionDays: Number(
          settingsRow.upi_receipt_retention_days ??
            extMeta.upiReceiptRetentionDays ??
            defaultSettings.upiReceiptRetentionDays ??
            30,
        ),
        defaultMarksPerCorrect: Number(settingsRow.default_marks_per_correct ?? defaultSettings.defaultMarksPerCorrect),
        defaultNegativeMarking: Number(settingsRow.default_negative_marking ?? defaultSettings.defaultNegativeMarking),
        defaultResultPolicy: settingsRow.default_result_policy || defaultSettings.defaultResultPolicy,
        defaultReminderMinutes: Array.isArray(settingsRow.default_reminder_minutes)
          ? settingsRow.default_reminder_minutes
          : defaultSettings.defaultReminderMinutes,
        defaultLeaderboardEnabled: settingsRow.default_leaderboard_enabled ?? true,
        notificationToggles:
          Object.keys(cleanToggles).length > 0 ? cleanToggles : defaultSettings.notificationToggles,
        mcqPublishMessageTemplate:
          typeof settingsRow.mcq_publish_message_template === 'string' && settingsRow.mcq_publish_message_template
            ? settingsRow.mcq_publish_message_template
            : typeof extMeta.mcqPublishMessageTemplate === 'string'
              ? extMeta.mcqPublishMessageTemplate
              : '',
        telegramBotUsername: settingsRow.telegram_bot_username || defaultSettings.telegramBotUsername,
        miniAppUrl: settingsRow.mini_app_url || defaultSettings.miniAppUrl,
        rateLimitPerMinute: Number(settingsRow.rate_limit_per_minute ?? defaultSettings.rateLimitPerMinute),
        sessionTimeoutMinutes: Number(settingsRow.session_timeout_minutes ?? defaultSettings.sessionTimeoutMinutes),
        taxRatePercent: Number(
          settingsRow.tax_rate_percent ?? extMeta.taxRatePercent ?? defaultSettings.taxRatePercent ?? 0,
        ),
        businessIdentity: {
          ownerName:
            typeof extMeta.businessIdentity?.ownerName === 'string' && extMeta.businessIdentity.ownerName.trim()
              ? extMeta.businessIdentity.ownerName.trim()
              : defaultSettings.businessIdentity!.ownerName,
          supportEmail:
            typeof extMeta.businessIdentity?.supportEmail === 'string' && extMeta.businessIdentity.supportEmail.trim()
              ? extMeta.businessIdentity.supportEmail.trim()
              : typeof settingsRow.support_contact === 'string' && settingsRow.support_contact.includes('@')
                ? settingsRow.support_contact.trim()
                : defaultSettings.businessIdentity!.supportEmail,
          supportPhone:
            typeof extMeta.businessIdentity?.supportPhone === 'string' && extMeta.businessIdentity.supportPhone.trim()
              ? extMeta.businessIdentity.supportPhone.trim()
              : defaultSettings.businessIdentity!.supportPhone,
          businessAddress:
            typeof extMeta.businessIdentity?.businessAddress === 'string' && extMeta.businessIdentity.businessAddress.trim()
              ? extMeta.businessIdentity.businessAddress.trim()
              : defaultSettings.businessIdentity!.businessAddress,
          supportAvailability:
            typeof extMeta.businessIdentity?.supportAvailability === 'string' && extMeta.businessIdentity.supportAvailability.trim()
              ? extMeta.businessIdentity.supportAvailability.trim()
              : defaultSettings.businessIdentity!.supportAvailability,
        },
      }
    : defaultSettings;

  return {
    admin,
    students: studentsRows.map((s) => {
      const sExtra = studentMeta[s.id];
      return {
        id: s.id,
        name: s.name,
        telegramId: String(s.telegram_id),
        telegramUsername: s.telegram_username || '',
        avatarUrl: s.avatar_url || '',
        email: typeof s.email === 'string' && s.email ? s.email : sExtra?.email || undefined,
        mobile: s.mobile || '',
        status: s.status,
        registeredAt: s.registered_at,
        lastActiveAt: s.last_active_at,
      };
    }) as Student[],
    courses: coursesRows.map((c) => {
      const meta = courseMeta[c.id] || {};
      const mrpFromCol =
        c.original_price_inr !== null && c.original_price_inr !== undefined
          ? Number(c.original_price_inr)
          : undefined;
      const originalPriceInr =
        typeof meta.originalPriceInr === 'number' && meta.originalPriceInr > 0
          ? meta.originalPriceInr
          : typeof mrpFromCol === 'number' && Number.isFinite(mrpFromCol) && mrpFromCol > 0
            ? mrpFromCol
            : undefined;
      return {
        id: c.id,
        name: c.name,
        description: c.description || '',
        thumbnailUrl: c.thumbnail_url || '',
        isFree: Boolean(c.is_free),
        priceInr: Number(c.price_inr),
        originalPriceInr,
        offerBannerHeading:
          (typeof meta.offerBannerHeading === 'string' && meta.offerBannerHeading.trim()) ||
          (typeof c.offer_banner_heading === 'string' && c.offer_banner_heading.trim()) ||
          undefined,
        offerBannerSubheading:
          (typeof meta.offerBannerSubheading === 'string' && meta.offerBannerSubheading.trim()) ||
          (typeof c.offer_banner_subheading === 'string' && c.offer_banner_subheading.trim()) ||
          undefined,
        validityDays: Number(c.validity_days),
        startDate: courseStartDates[c.id] || undefined,
        endDate:
          typeof meta.endDate === 'string' && meta.endDate.trim()
            ? meta.endDate.trim()
            : undefined,
        status: c.status,
        sortOrder: Number(c.sort_order || 0),
        courseIsFor: typeof c.course_is_for === 'string' && c.course_is_for.trim() ? c.course_is_for.trim().toUpperCase() : undefined,
        faqs: Array.isArray(c.faqs) ? c.faqs : undefined,
        categoryId: c.category_id || undefined,
        subcategoryId: c.subcategory_id || undefined,
        assignedTeacherId: c.assigned_teacher_id || undefined,
        teacherIds: (() => {
          const fromMeta = Array.isArray(meta.teacherIds)
            ? meta.teacherIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
            : [];
          const fromCol = Array.isArray((c as Record<string, unknown>).teacher_ids)
            ? ((c as Record<string, unknown>).teacher_ids as unknown[]).filter(
                (id): id is string => typeof id === 'string' && Boolean(id.trim()),
              )
            : [];
          const merged = fromMeta.length > 0 ? fromMeta : fromCol;
          if (merged.length > 0) return Array.from(new Set(merged));
          return c.assigned_teacher_id ? [c.assigned_teacher_id] : undefined;
        })(),
        createdAt: c.created_at,
        updatedAt: c.updated_at,
      };
    }) as Course[],
    enrollments: enrollmentsRows.map((e) => ({
      id: e.id,
      studentId: e.student_id,
      courseId: e.course_id,
      source: e.source,
      paymentOrderId: e.payment_order_id || undefined,
      grantedAt: e.granted_at,
      expiresAt: e.expires_at,
      status: e.status,
    })) as CourseEnrollment[],
    subjects: subjectsRows.map((s) => ({
      id: s.id,
      courseId: s.course_id,
      name: s.name,
      icon: s.icon || 'BookOpen',
      iconBgColor: s.icon_bg_color || undefined,
      sortOrder: Number(s.sort_order || 0),
      createdAt: s.created_at,
    })) as Subject[],
    chapters: chaptersRows.map((c) => ({
      id: c.id,
      subjectId: c.subject_id,
      name: c.name,
      content: typeof c.content === 'string' ? c.content : '',
      isPublished: Boolean(c.is_published),
      sortOrder: Number(c.sort_order || 0),
      createdAt: c.created_at,
    })) as Chapter[],
    mcqSets: mcqSetsRows.map((m) => ({
      id: m.id,
      chapterId: m.chapter_id,
      title: m.title,
      description: m.description || '',
      marksPerCorrect: Number(m.marks_per_correct),
      negativeMarking: Number(m.negative_marking),
      durationMinutes: Number(mcqSetDurations[m.id] || 30),
      practiceAttemptLimit: Number(m.practice_attempt_limit || 0),
      status: m.status,
      showExplanations: Boolean(m.show_explanations),
      availableFrom: m.available_from || undefined,
      availableUntil: m.available_until || undefined,
      sortOrder: Number(m.sort_order || 0),
      createdAt: m.created_at,
    })) as McqSet[],
    questions,
    practiceAttempts,
    payments: payments.map((p) => {
      const extra = paymentMeta[p.id];
      if (!extra) return p;
      const merged: Record<string, any> = { ...extra };
      // Prefer non-null real database columns over legacy __ext fallback
      for (const [k, v] of Object.entries(p)) {
        if (v !== undefined && v !== null && v !== '') {
          merged[k] = v;
        } else if (merged[k] === undefined) {
          merged[k] = v;
        }
      }
      return merged as PaymentOrder;
    }),
    coupons,
    bankStatements,
    bankTransactions,
    processedWebhookEvents: webhookEventsRows.map((w) => w.provider_event_id),
    communities: communitiesRows.map((c) => {
      const extra = (communityMeta[c.id] || {}) as Partial<TelegramCommunity>;
      const inviteUrl = typeof c.invite_url === 'string' && c.invite_url ? c.invite_url : extra.inviteUrl;
      const description = typeof c.description === 'string' ? c.description : extra.description;
      const photoUrl = typeof c.photo_url === 'string' && c.photo_url ? c.photo_url : extra.photoUrl;
      const welcomeMessage = typeof c.welcome_message === 'string' ? c.welcome_message : extra.welcomeMessage;
      const chatLocked = c.chat_locked !== undefined && c.chat_locked !== null ? Boolean(c.chat_locked) : extra.chatLocked;
      const strictEnrollmentGuard = c.strict_enrollment_guard !== undefined && c.strict_enrollment_guard !== null ? Boolean(c.strict_enrollment_guard) : extra.strictEnrollmentGuard;
      const protectContent = c.protect_content !== undefined && c.protect_content !== null ? Boolean(c.protect_content) : extra.protectContent;
      const memberCount = c.member_count !== undefined && c.member_count !== null ? Number(c.member_count) : extra.memberCount;
      const setupStatus = c.setup_status || extra.setupStatus;
      const botPermissions = c.bot_permissions || extra.botPermissions;
      const lastSyncedAt = c.last_synced_at || extra.lastSyncedAt;
      const lastError = c.last_error || extra.lastError;
      return {
        id: c.id,
        courseId: c.course_id,
        groupName: c.group_name,
        telegramGroupId: c.telegram_group_id,
        inviteUrl: inviteUrl || undefined,
        isEnabled: Boolean(c.is_enabled),
        botIsAdmin: Boolean(c.bot_is_admin),
        autoRemoveOnExpiry: Boolean(c.auto_remove_on_expiry),
        createdAt: c.created_at,
        ...(description !== undefined ? { description } : {}),
        ...(photoUrl !== undefined ? { photoUrl } : {}),
        ...(welcomeMessage !== undefined ? { welcomeMessage } : {}),
        ...(chatLocked !== undefined ? { chatLocked: Boolean(chatLocked) } : {}),
        ...(strictEnrollmentGuard !== undefined ? { strictEnrollmentGuard: Boolean(strictEnrollmentGuard) } : {}),
        ...(protectContent !== undefined ? { protectContent: Boolean(protectContent) } : {}),
        ...(typeof memberCount === 'number' ? { memberCount } : {}),
        ...(setupStatus ? { setupStatus } : {}),
        ...(botPermissions ? { botPermissions } : {}),
        ...(lastSyncedAt ? { lastSyncedAt } : {}),
        ...(lastError ? { lastError } : {}),
      } as TelegramCommunity;
    }),
    detectedTelegramGroups,
    inviteLinks: invitesRows.map((i) => ({
      id: i.id,
      communityId: i.community_id,
      studentId: i.student_id,
      inviteUrl: i.invite_url,
      memberLimit: Number(i.member_limit || 1),
      expiresAt: i.expires_at,
      isRevoked: Boolean(i.is_revoked),
      createdAt: i.created_at,
    })) as TelegramInviteLink[],
    memberships: membershipsRows.map((m) => ({
      id: m.id,
      communityId: m.community_id,
      studentId: m.student_id,
      status: m.status,
      joinedAt: m.joined_at || undefined,
      removedAt: m.removed_at || undefined,
    })) as CommunityMembership[],
    announcements: announcementsRows.map((a) => {
      const meta = (announcementMeta[a.id] || {}) as Record<string, any>;
      return {
        id: a.id,
        title: a.title,
        body: a.body,
        imageUrl: (typeof a.image_url === 'string' && a.image_url ? a.image_url : meta.imageUrl) || undefined,
        targetType: a.target_type,
        recipientScope:
          meta.recipientScope === 'course_group'
            ? 'course_group'
            : a.recipient_scope || meta.recipientScope || (a.target_type === 'course_group' ? 'course_group' : undefined),
        courseId: a.course_id || undefined,
        targetStudentId: a.target_student_id || meta.targetStudentId || undefined,
        status: meta.status || a.status,
        scheduledFor: a.scheduled_for || undefined,
        sentAt: a.sent_at || undefined,
        recipientCount: Number(a.recipient_count || 0),
        attemptedCount:
          a.attempted_count !== undefined && a.attempted_count !== null
            ? Number(a.attempted_count)
            : typeof meta.attemptedCount === 'number'
              ? meta.attemptedCount
              : undefined,
        error: a.error_detail || meta.error || undefined,
        createdByRole: a.created_by_role === 'teacher' ? 'teacher' : 'admin',
        createdById: a.created_by_id || undefined,
        createdByName: a.created_by_name || undefined,
        attachmentUrl: a.attachment_url || undefined,
        attachmentName: a.attachment_name || undefined,
        createdAt: a.created_at,
      };
    }) as Announcement[],
    scheduledGroupMessages,
    supportTickets,
    notifications: notificationsRows.map((n) => ({
      id: n.id,
      studentId: n.student_id || undefined,
      type: n.type,
      title: n.title,
      body: n.body,
      channel: n.channel,
      status: n.status,
      createdAt: n.created_at,
    })) as NotificationRecord[],
    auditLogs: auditRows
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map((l) => ({
        id: l.id,
        adminName: l.admin_name,
        action: l.action,
        entityType: l.entity_type,
        entityId: l.entity_id || '',
        details: l.details || '',
        createdAt: l.created_at,
      })) as AdminAuditLog[],
    settings,
    categories: categoriesRows.map((c) => ({
      id: c.id,
      name: c.name,
      iconUrl: c.icon_url || '',
      bgColor: c.bg_color || '#E0F2FE',
      bgColorDark: c.bg_color_dark || '#1E3A5F',
      sortOrder: Number(c.sort_order || 0),
      isActive: c.is_active !== false,
      isPopular: Boolean(c.is_popular),
      createdAt: c.created_at,
      updatedAt: c.updated_at || c.created_at,
    })) as Category[],
    subcategories: subcategoriesRows.map((sc) => ({
      id: sc.id,
      categoryId: sc.category_id,
      name: sc.name,
      sortOrder: Number(sc.sort_order || 0),
      isActive: sc.is_active !== false,
      createdAt: sc.created_at,
      updatedAt: sc.updated_at || sc.created_at,
    })) as Subcategory[],
    teachers: teachersRows.map((t) => ({
      id: t.id,
      fullName: t.full_name,
      email: t.email,
      mobile: t.mobile || '',
      experience: t.experience || '',
      shortDescription: t.short_description || '',
      dateOfBirth: t.date_of_birth || '',
      avatarUrl: t.avatar_url || '',
      bgColor: typeof t.bg_color === 'string' && t.bg_color.trim() ? t.bg_color.trim().toUpperCase() : undefined,
      bgColorDark: typeof t.bg_color_dark === 'string' && t.bg_color_dark.trim() ? t.bg_color_dark.trim().toUpperCase() : undefined,
      passwordHash: t.password_hash,
      role: 'teacher',
      mustChangePassword: t.must_change_password !== false,
      isActive: t.is_active !== false,
      lastLoginAt: t.last_login_at || undefined,
      createdAt: t.created_at,
      updatedAt: t.updated_at || t.created_at,
    })) as TeacherAccount[],
    studyMaterials: studyMaterialsRows.map((m) => ({
      id: m.id,
      courseId: m.course_id,
      subjectId: m.subject_id,
      chapterId: m.chapter_id,
      title: m.title,
      description: m.description || '',
      materialType: m.material_type,
      sourceType:
        m.source_type === 'cloudflare_r2'
          ? 'aws_s3'
          : m.source_type || (m.s3_key || m.r2_key ? 'aws_s3' : m.attachment_id ? 'upload' : m.external_url ? 'external_link' : 'upload'),
      s3Key: m.s3_key || m.r2_key || undefined,
      attachmentId: m.attachment_id || undefined,
      externalUrl: m.external_url || undefined,
      originalFilename: m.original_filename || undefined,
      mimeType: m.mime_type || undefined,
      sizeBytes: m.size_bytes !== null && m.size_bytes !== undefined ? Number(m.size_bytes) : undefined,
      uploadedByRole: m.uploaded_by_role === 'teacher' ? 'teacher' : 'admin',
      uploadedById: m.uploaded_by_id,
      uploadedByName: m.uploaded_by_name || '',
      createdAt: m.created_at,
      updatedAt: m.updated_at || m.created_at,
    })) as StudyMaterial[],
    liveClasses: liveClassesRows.map((c) => ({
      id: c.id,
      courseId: c.course_id,
      subjectId: c.subject_id,
      chapterId: c.chapter_id,
      title: c.title,
      description: c.description || '',
      thumbnailUrl: c.thumbnail_url || '',
      scheduledDate: String(c.scheduled_date || '').slice(0, 10),
      scheduledTime: c.scheduled_time || '18:00',
      scheduledAt: c.scheduled_at,
      publishStatus: c.publish_status === 'published' ? 'published' : 'draft',
      liveStatus: c.live_status || 'scheduled',
      streamProvider: 'aws_ivs',
      awsIvsChannelArn: c.aws_ivs_channel_arn || undefined,
      awsIvsIngestEndpoint: c.aws_ivs_ingest_endpoint || undefined,
      awsIvsStreamKey: c.aws_ivs_stream_key || undefined,
      awsIvsPlaybackUrl: c.aws_ivs_playback_url || undefined,
      createdByRole: c.created_by_role === 'teacher' ? 'teacher' : 'admin',
      createdById: c.created_by_id,
      createdByName: c.created_by_name || '',
      teacherId: c.teacher_id || undefined,
      allowOtherTeachersStart: Boolean(c.allow_other_teachers_start),
      startedAt: c.started_at || undefined,
      endedAt: c.ended_at || undefined,
      startedByRole: c.started_by_role || undefined,
      startedById: c.started_by_id || undefined,
      endedByRole: c.ended_by_role || undefined,
      endedById: c.ended_by_id || undefined,
      createdAt: c.created_at,
      updatedAt: c.updated_at || c.created_at,
    })) as LiveClass[],
    liveClassAttendance: liveAttendanceRows.map((a) => ({
      id: a.id,
      liveClassId: a.live_class_id,
      studentId: a.student_id,
      status: a.status || 'left',
      isCurrentlyLive: Boolean(a.is_currently_live),
      firstJoinedAt: a.first_joined_at,
      lastJoinedAt: a.last_joined_at,
      lastLeftAt: a.last_left_at || undefined,
      lastHeartbeatAt: a.last_heartbeat_at || undefined,
      reconnectCount: Number(a.reconnect_count || 0),
      totalDurationSeconds: Number(a.total_duration_seconds || 0),
      connectionEvents: Array.isArray(a.connection_events_json) ? a.connection_events_json : [],
      updatedAt: a.updated_at || a.last_joined_at,
    })) as LiveClassAttendanceRecord[],
    liveClassChatMessages: liveChatRows.map((m) => ({
      id: m.id,
      liveClassId: m.live_class_id,
      clientMessageId: m.client_message_id || undefined,
      senderRole: m.sender_role,
      senderId: m.sender_id,
      senderName: m.sender_name || '',
      senderAvatarUrl: m.sender_avatar_url || '',
      messageText: m.message_text || '',
      isPinned: Boolean(m.is_pinned),
      isDeleted: Boolean(m.is_deleted),
      deletedByRole: m.deleted_by_role || undefined,
      deletedByName: m.deleted_by_name || undefined,
      deletedAt: m.deleted_at || undefined,
      createdAt: m.created_at,
    })) as LiveClassChatMessage[],
    liveClassMutes: liveMutesRows.map((m) => ({
      id: m.id,
      liveClassId: m.live_class_id,
      studentId: m.student_id,
      mutedByRole: m.muted_by_role === 'teacher' ? 'teacher' : 'admin',
      mutedByName: m.muted_by_name || '',
      reason: m.reason || '',
      createdAt: m.created_at,
    })) as LiveClassMute[],
    liveClassPolls: livePollsRows.map((p) => ({
      id: p.id,
      liveClassId: p.live_class_id,
      questionText: p.question_text,
      optionA: p.option_a,
      optionB: p.option_b,
      optionC: p.option_c,
      optionD: p.option_d,
      correctOptionIndex: Number(p.correct_option_index),
      positiveMarks: Number(p.positive_marks ?? 2),
      negativeMarks: Number(p.negative_marks ?? 0),
      timerSeconds: Number(p.timer_seconds ?? 30),
      status: p.status || 'draft',
      publishedAt: p.published_at || undefined,
      closesAt: p.closes_at || undefined,
      closedAt: p.closed_at || undefined,
      voidedAt: p.voided_at || undefined,
      voidReason: p.void_reason || undefined,
      createdByRole: p.created_by_role === 'teacher' ? 'teacher' : 'admin',
      createdById: p.created_by_id,
      createdByName: p.created_by_name || '',
      createdAt: p.created_at,
      updatedAt: p.updated_at || p.created_at,
    })) as LiveClassPoll[],
    liveClassPollResponses: livePollResponsesRows.map((r) => ({
      id: r.id,
      pollId: r.poll_id,
      liveClassId: r.live_class_id,
      studentId: r.student_id,
      selectedOptionIndex: Number(r.selected_option_index),
      isCorrect: Boolean(r.is_correct),
      marksAwarded: Number(r.marks_awarded),
      responseTimeMs: Number(r.response_time_ms),
      submittedAt: r.submitted_at,
    })) as LiveClassPollResponse[],
    recordedVideos: recordedVideosRows.map((v) => ({
      id: v.id,
      liveClassId: v.live_class_id || null,
      courseId: v.course_id,
      subjectId: v.subject_id,
      chapterId: v.chapter_id,
      title: v.title,
      thumbnailUrl: v.thumbnail_url || '',
      videoProvider:
        v.video_provider === 'cloudflare_r2'
          ? 'aws_s3'
          : v.video_provider === 'cloudflare_stream'
            ? 'aws_ivs'
            : v.video_provider,
      videoUrl: v.video_url || '',
      s3Key: v.s3_key || v.r2_key || undefined,
      ivsRecordingPrefix: v.ivs_recording_prefix || undefined,
      classStartedAt: v.class_started_at || v.created_at,
      classEndedAt: v.class_ended_at || undefined,
      isPublished: v.is_published !== false,
      isPrimary: v.is_primary !== false,
      allowDuplicateOverride: Boolean(v.allow_duplicate_override),
      createdByRole: v.created_by_role === 'teacher' ? 'teacher' : 'admin',
      createdById: v.created_by_id,
      createdByName: v.created_by_name || '',
      createdAt: v.created_at,
      updatedAt: v.updated_at || v.created_at,
    })) as RecordedVideo[],
  };
}

export function extractMissingColumnName(errorMessage: string): string | null {
  // PostgREST format: Could not find the 'foo_bar' column of 'table_name' in the schema cache
  const pgrst = /Could not find the '([a-zA-Z0-9_]+)' column/i.exec(errorMessage);
  if (pgrst) return pgrst[1];
  // Postgres format: column "foo_bar" of relation "table_name" does not exist
  const pg = /column "([a-zA-Z0-9_]+)" of relation/i.exec(errorMessage);
  if (pg) return pg[1];
  return null;
}

export function stripMissingColumnsFromRows(
  rows: Record<string, any>[],
  missingCols: Iterable<string>,
): Record<string, any>[] {
  const omit = Array.from(missingCols).filter(Boolean);
  if (omit.length === 0) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const col of omit) {
      delete copy[col];
    }
    return copy;
  });
}

class SupabaseSyncer {
  private lastIds = new Map<string, Set<string>>();
  private lastHashes = new Map<string, Map<string, string>>();
  private missingColumnsByTable = new Map<string, Set<string>>();
  private loggedSchemaHints = new Set<string>();
  private syncing = false;
  private dirty = false;
  private pendingDb: PlatformDatabase | null = null;
  public lastError = '';
  public lastTableErrors: Record<string, string> = {};

  private logSchemaHintOnce(key: string, message: string): void {
    if (this.loggedSchemaHints.has(key)) return;
    this.loggedSchemaHints.add(key);
    console.info(message);
  }

  private hashRow(table: string, row: Record<string, any>): string {
    if (table === 'platform_settings') {
      // Exclude volatile updated_at so unrelated writes don't force re-uploading the full settings blob every save
      const { updated_at: _ts, ...stable } = row;
      return JSON.stringify(stable);
    }
    return JSON.stringify(row);
  }

  private async upsertWithMissingColumnRetry(
    client: SupabaseClient,
    table: string,
    rows: Record<string, any>[],
    onConflict: string,
  ): Promise<void> {
    const protectedCols = new Set(['id']);
    const knownMissing = this.missingColumnsByTable.get(table);
    let working = knownMissing && knownMissing.size > 0
      ? stripMissingColumnsFromRows(rows, knownMissing)
      : rows;

    for (let attempt = 0; attempt < 24; attempt++) {
      const { error } = await client.from(table).upsert(working, { onConflict });
      if (!error) return;

      const missingCol = extractMissingColumnName(error.message);
      if (missingCol && !protectedCols.has(missingCol)) {
        let tableSet = this.missingColumnsByTable.get(table);
        if (!tableSet) {
          tableSet = new Set<string>();
          this.missingColumnsByTable.set(table, tableSet);
        }
        tableSet.add(missingCol);
        this.logSchemaHintOnce(
          `col:${table}.${missingCol}`,
          `[Supabase] Column "${table}.${missingCol}" is not yet in DB schema — storing via fallback metadata until database/supabase-schema.sql is run.`,
        );
        working = stripMissingColumnsFromRows(working, [missingCol]);
        continue;
      }

      // If table uses legacy status/recipient_scope check constraint on announcements
      if (table === 'announcements' && /status_check|recipient_scope_check/i.test(error.message)) {
        if (/recipient_scope_check/i.test(error.message)) {
          this.logSchemaHintOnce(
            'constraint:announcements_recipient_scope',
            '[Supabase] Older announcements_recipient_scope_check constraint detected — storing course_group fallback in recipient_scope column.',
          );
        }
        const legacyRows = working.map((r) => ({
          ...r,
          status: r.status === 'failed' ? 'sent' : r.status,
          recipient_scope: r.recipient_scope === 'course_group' ? 'course_students' : r.recipient_scope,
        }));
        const { error: retryErr } = await client.from(table).upsert(legacyRows, { onConflict });
        if (!retryErr) return;
        throw new Error(`Upsert ${table}: ${retryErr.message}`);
      }

      // If older Supabase schema still restricts payment_method to ('upi','qr'), null it out rather than dropping the whole order
      if (table === 'payment_orders' && /payment_method_check/i.test(error.message)) {
        this.logSchemaHintOnce(
          'constraint:payment_orders_payment_method',
          '[Supabase] Older payment_orders_payment_method_check constraint detected — storing unsupported payment_method values as NULL.',
        );
        working = working.map((r) => ({
          ...r,
          payment_method: r.payment_method === 'upi' || r.payment_method === 'qr' ? r.payment_method : null,
        }));
        continue;
      }

      throw new Error(`Upsert ${table}: ${error.message}`);
    }
    throw new Error(`Upsert ${table}: exceeded missing-column retry limit`);
  }

  seedSnapshot(db: PlatformDatabase): void {
    // Capture current DB state so initial hydration doesn't trigger redundant writes
    const tables = this.buildTableRows(db);
    this.lastIds.clear();
    this.lastHashes.clear();
    this.lastTableErrors = {};
    this.lastError = '';
    for (const [table, rows] of Object.entries(tables)) {
      const idSet = new Set<string>();
      const hashMap = new Map<string, string>();
      for (const r of rows) {
        const key = String(r.id ?? `${r.question_id}:${r.option_index}`);
        idSet.add(key);
        hashMap.set(key, this.hashRow(table, r));
      }
      this.lastIds.set(table, idSet);
      this.lastHashes.set(table, hashMap);
    }
  }

  enqueue(db: PlatformDatabase): void {
    this.pendingDb = JSON.parse(JSON.stringify(db)) as PlatformDatabase;
    this.dirty = true;
    if (!this.syncing) {
      void this.flush();
    }
  }

  async flushNow(db: PlatformDatabase): Promise<{ ok: boolean; error?: string }> {
    this.pendingDb = JSON.parse(JSON.stringify(db)) as PlatformDatabase;
    this.dirty = true;
    while (this.syncing) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await this.flush();
    if (this.lastError) {
      return { ok: false, error: this.lastError };
    }
    return { ok: true };
  }

  async forceFullPush(db: PlatformDatabase): Promise<{ ok: boolean; error?: string; tableErrors: Record<string, string> }> {
    // Reset tracked hashes so every row in memory is re-pushed cleanly to Supabase
    this.lastHashes.clear();
    const res = await this.flushNow(db);
    return { ...res, tableErrors: { ...this.lastTableErrors } };
  }

  private async flush(): Promise<void> {
    this.syncing = true;
    while (this.dirty && this.pendingDb) {
      this.dirty = false;
      const snapshot = this.pendingDb;
      try {
        const tableErrors = await this.pushDiff(snapshot);
        this.lastTableErrors = tableErrors;
        const entries = Object.entries(tableErrors);
        if (entries.length > 0) {
          this.lastError = entries.map(([t, msg]) => `${t}: ${msg}`).join(' | ');
          console.error('[Supabase sync errors]', this.lastError);
        } else {
          this.lastError = '';
        }
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Supabase sync failed';
        console.error('[Supabase sync error]', this.lastError);
      }
    }
    this.syncing = false;
  }

    private buildTableRows(db: PlatformDatabase): Record<string, Record<string, any>[]> {
    return buildPlatformTableRows(db);
  }

  private conflictKeyFor(table: string): string {
    return conflictKeyForTable(table);
  }

  private async pushDiff(db: PlatformDatabase): Promise<Record<string, string>> {
    const client = getClient();
    if (!client) return {};
    const allTables = this.buildTableRows(db);
    const tableErrors: Record<string, string> = {};

    const upsertOrder = PLATFORM_UPSERT_ORDER;

    // Capture deletions before overwriting lastIds, then execute child-first
    const removedByTable = new Map<string, string[]>();
    for (const table of upsertOrder) {
      const prevIds = this.lastIds.get(table) || new Set<string>();
      const currentIds = new Set((allTables[table] || []).map((r) => String(r.id)));
      const removed: string[] = [];
      for (const oldId of prevIds) {
        if (!currentIds.has(oldId)) removed.push(oldId);
      }
      if (removed.length > 0) removedByTable.set(table, removed);
    }

    // Delete removed rows child-first BEFORE upserting so unique-key updates (e.g. question_order) don't collide.
    // Isolated per table so one failing delete never blocks the rest of the sync.
    for (const table of [...upsertOrder].reverse()) {
      const removed = removedByTable.get(table);
      if (removed && removed.length > 0) {
        const validIds = removed.filter((id) => table === 'platform_settings' || isUuid(id));
        if (validIds.length > 0) {
          try {
            const { error } = await client.from(table).delete().in('id', validIds);
            if (error) {
              tableErrors[table] = `Delete failed: ${error.message}`;
              console.error(`[Supabase delete failed] ${table}:`, error.message);
              continue;
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            tableErrors[table] = `Delete failed: ${msg}`;
            console.error(`[Supabase delete failed] ${table}:`, msg);
            continue;
          }
        }
        const current = this.lastIds.get(table);
        if (current) {
          for (const id of removed) current.delete(id);
        }
        removedByTable.delete(table);
      }
    }

    // Upsert every table independently so a single table error NEVER aborts other tables.
    for (const table of upsertOrder) {
      const rows = allTables[table] || [];
      const prevHashes = this.lastHashes.get(table) || new Map<string, string>();
      const changed: Record<string, any>[] = [];
      const nextIds = new Set<string>();
      const nextHashes = new Map<string, string>();

      for (const r of rows) {
        const id = String(r.id);
        const hash = this.hashRow(table, r);
        nextIds.add(id);
        nextHashes.set(id, hash);
        if (prevHashes.get(id) !== hash) {
          changed.push(r);
        }
      }

      let tableSucceeded = true;
      if (changed.length > 0) {
        try {
          await this.upsertWithMissingColumnRetry(client, table, changed, this.conflictKeyFor(table));
        } catch (err) {
          tableSucceeded = false;
          const msg = err instanceof Error ? err.message : String(err);
          tableErrors[table] = msg;
          console.error(`[Supabase upsert failed] ${table}:`, msg);
        }

        // Keep child options in sync whenever a question changes
        if (tableSucceeded && table === 'questions') {
          try {
            for (const qRow of changed) {
              const qId = String(qRow.id);
              const qObj = db.questions.find((q) => q.id === qId);
              if (!qObj) continue;
              const { error: optErr } = await client.from('question_options').upsert(
                qObj.options.map((text, idx) => ({
                  question_id: qId,
                  option_index: idx,
                  option_text: text,
                  is_correct: idx === qObj.correctOptionIndex,
                })),
                { onConflict: 'question_id,option_index' },
              );
              if (optErr) throw new Error(`Upsert question_options: ${optErr.message}`);
              const latestV = qObj.versions[qObj.versions.length - 1];
              if (latestV) {
                const { error: delVErr } = await client.from('question_versions').delete().eq('question_id', qId).eq('version', latestV.version);
                if (delVErr) throw new Error(`Delete question_versions: ${delVErr.message}`);
                const { error: insVErr } = await client.from('question_versions').insert({
                  question_id: qId,
                  version: latestV.version,
                  question_text: latestV.questionText,
                  options_json: latestV.options,
                  correct_option_index: latestV.correctOptionIndex,
                  explanation: latestV.explanation,
                  edited_by: isUuid(latestV.editedBy) ? latestV.editedBy : null,
                  created_at: latestV.editedAt,
                });
                if (insVErr) throw new Error(`Insert question_versions: ${insVErr.message}`);
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            tableErrors.question_options = msg;
            console.error('[Supabase child sync failed] questions:', msg);
          }
        }

        // Keep payment verification logs synced
        if (tableSucceeded && table === 'payment_orders') {
          try {
            for (const oRow of changed) {
              const oObj = db.payments.find((p) => p.id === oRow.id);
              if (!oObj) continue;
              const { error: delLogErr } = await client.from('payment_verification_logs').delete().eq('payment_order_id', oObj.id);
              if (delLogErr) throw new Error(`Delete payment_verification_logs: ${delLogErr.message}`);
              if (oObj.logs.length > 0) {
                const { error: insLogErr } = await client.from('payment_verification_logs').insert(
                  oObj.logs.map((l) => ({
                    payment_order_id: oObj.id,
                    action: l.action,
                    actor: l.actor,
                    details: { note: l.note, reason: l.reason || null, metadata: l.metadata || null },
                    created_at: l.at,
                  })),
                );
                if (insLogErr) throw new Error(`Insert payment_verification_logs: ${insLogErr.message}`);
              }
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            tableErrors.payment_verification_logs = msg;
            console.error('[Supabase child sync failed] payment_verification_logs:', msg);
          }
        }
      }

      // Sync answers even when parent row hash itself didn't change
      if (table === 'practice_attempts') {
        try {
          const ansRows = allTables.practice_answers || [];
          const prevAnsHashes = this.lastHashes.get('practice_answers') || new Map<string, string>();
          const nextAnsHashes = new Map<string, string>();
          const changedAns: Record<string, any>[] = [];
          for (const r of ansRows) {
            const key = String(r.id);
            const h = JSON.stringify(r);
            nextAnsHashes.set(key, h);
            if (prevAnsHashes.get(key) !== h) {
              changedAns.push({
                attempt_id: r.attempt_id,
                question_id: r.question_id,
                selected_index: r.selected_index,
                is_marked_for_review: r.is_marked_for_review,
                updated_at: r.updated_at,
              });
            }
          }
          if (changedAns.length > 0) {
            const { error: paErr } = await client.from('practice_answers').upsert(changedAns, { onConflict: 'attempt_id,question_id' });
            if (paErr) throw new Error(`Upsert practice_answers: ${paErr.message}`);
          }
          this.lastHashes.set('practice_answers', nextAnsHashes);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          tableErrors.practice_answers = msg;
          console.error('[Supabase upsert failed] practice_answers:', msg);
        }
      }

      // Only advance tracked hashes/IDs when this table succeeded so failed rows retry next save
      if (tableSucceeded) {
        this.lastHashes.set(table, nextHashes);
        this.lastIds.set(table, new Set(nextIds));
      }
    }

    // Persist idempotent webhook event IDs independently
    if (db.processedWebhookEvents.length > 0) {
      try {
        const { error: whErr } = await client.from('payment_webhook_events').upsert(
          db.processedWebhookEvents.map((eventId) => ({
            provider_event_id: eventId,
            signature_valid: true,
            payload: {},
          })),
          { onConflict: 'provider_event_id', ignoreDuplicates: true },
        );
        if (whErr) {
          tableErrors.payment_webhook_events = `Upsert payment_webhook_events: ${whErr.message}`;
          console.error('[Supabase upsert failed] payment_webhook_events:', whErr.message);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        tableErrors.payment_webhook_events = msg;
        console.error('[Supabase upsert failed] payment_webhook_events:', msg);
      }
    }

    return tableErrors;
  }
}

export function conflictKeyForTable(table: string): string {
  switch (table) {
    case 'course_enrollments':
      return 'student_id,course_id';
    case 'community_memberships':
      return 'community_id,student_id';
    case 'live_class_attendance':
      return 'live_class_id,student_id';
    case 'live_class_mutes':
      return 'live_class_id,student_id';
    case 'live_class_poll_responses':
      return 'poll_id,student_id';
    default:
      return 'id';
  }
}

export function buildPlatformTableRows(db: PlatformDatabase): Record<string, Record<string, any>[]> {
    const admins = db.admin
      ? [
          {
            id: db.admin.id,
            name: db.admin.name,
            email: db.admin.email,
            password_hash: db.admin.passwordHash,
            avatar_url: db.admin.avatarUrl,
            is_active: true,
            created_at: db.admin.createdAt,
            updated_at: new Date().toISOString(),
          },
        ]
      : [];

    const students = db.students.map((s) => ({
      id: s.id,
      name: s.name,
      telegram_id: s.telegramId,
      telegram_username: s.telegramUsername || null,
      avatar_url: s.avatarUrl || '',
      email: s.email || null,
      mobile: s.mobile || '',
      status: s.status,
      registered_at: s.registeredAt,
      last_active_at: s.lastActiveAt,
    }));

    const courses = db.courses.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      thumbnail_url: c.thumbnailUrl || '',
      is_free: c.isFree,
      price_inr: c.priceInr,
      original_price_inr:
        typeof c.originalPriceInr === 'number' && Number.isFinite(c.originalPriceInr) && c.originalPriceInr > 0
          ? c.originalPriceInr
          : null,
      offer_banner_heading: c.offerBannerHeading || null,
      offer_banner_subheading: c.offerBannerSubheading || null,
      validity_days: c.validityDays,
      status: c.status,
      sort_order: c.sortOrder,
      course_is_for: c.courseIsFor ? c.courseIsFor.trim().toUpperCase() : '',
      faqs: Array.isArray(c.faqs) ? c.faqs : [],
      category_id: isUuid(c.categoryId) ? c.categoryId : null,
      subcategory_id: isUuid(c.subcategoryId) ? c.subcategoryId : null,
      assigned_teacher_id: isUuid(c.assignedTeacherId) ? c.assignedTeacherId : null,
      created_at: c.createdAt,
      updated_at: c.updatedAt,
    }));

    const course_enrollments = db.enrollments.map((e) => ({
      id: e.id,
      student_id: e.studentId,
      course_id: e.courseId,
      source: e.source,
      payment_order_id: isUuid(e.paymentOrderId) ? e.paymentOrderId : null,
      granted_at: e.grantedAt,
      expires_at: e.expiresAt,
      status: e.status,
    }));

    const subjects = db.subjects.map((s) => ({
      id: s.id,
      course_id: s.courseId,
      name: s.name,
      icon: s.icon || 'BookOpen',
      icon_bg_color: s.iconBgColor || null,
      sort_order: s.sortOrder,
      created_at: s.createdAt,
    }));

    const chapters = db.chapters.map((c) => ({
      id: c.id,
      subject_id: c.subjectId,
      name: c.name,
      content: c.content || '',
      is_published: c.isPublished,
      sort_order: c.sortOrder,
      created_at: c.createdAt,
    }));

    const mcq_sets = db.mcqSets.map((m) => ({
      id: m.id,
      chapter_id: m.chapterId,
      title: m.title,
      description: m.description,
      marks_per_correct: m.marksPerCorrect,
      negative_marking: m.negativeMarking,
      practice_attempt_limit: m.practiceAttemptLimit,
      status: m.status,
      show_explanations: m.showExplanations,
      available_from: m.availableFrom || null,
      available_until: m.availableUntil || null,
      sort_order: m.sortOrder,
      created_at: m.createdAt,
    }));

    const questions = db.questions.map((q) => ({
      id: q.id,
      mcq_set_id: q.mcqSetId,
      question_text: q.questionText,
      image_url: q.imageUrl || null,
      explanation: q.explanation,
      difficulty: q.difficulty,
      topic_tag: q.topicTag,
      version: q.version,
      created_at: q.createdAt,
      updated_at: q.updatedAt,
    }));

    const question_options: Record<string, any>[] = [];
    const question_versions: Record<string, any>[] = [];
    for (const q of db.questions) {
      q.options.forEach((optText, idx) => {
        question_options.push({
          id: `${q.id}_opt_${idx}`,
          question_id: q.id,
          option_index: idx,
          option_text: optText,
          is_correct: idx === q.correctOptionIndex,
        });
      });
      q.versions.forEach((v) => {
        question_versions.push({
          id: `${q.id}_v_${v.version}`,
          question_id: q.id,
          version: v.version,
          question_text: v.questionText,
          options_json: v.options,
          correct_option_index: v.correctOptionIndex,
          explanation: v.explanation,
          edited_by: isUuid(v.editedBy) ? v.editedBy : null,
          created_at: v.editedAt,
        });
      });
    }

    const practice_attempts = db.practiceAttempts.map((p) => ({
      id: p.id,
      student_id: p.studentId,
      mcq_set_id: p.mcqSetId,
      attempt_number: p.attemptNumber ?? 1,
      is_official: p.isOfficial ?? true,
      started_at: p.startedAt,
      submitted_at: p.submittedAt || null,
      status: p.status,
    }));

    const practice_answers: Record<string, any>[] = [];
    const practice_results: Record<string, any>[] = [];
    for (const p of db.practiceAttempts) {
      for (const a of Object.values(p.answers)) {
        practice_answers.push({
          id: `${p.id}:${a.questionId}`,
          attempt_id: p.id,
          question_id: a.questionId,
          selected_index: a.selectedIndex,
          is_marked_for_review: a.isMarkedForReview,
          updated_at: a.updatedAt,
        });
      }
      if (p.result) {
        practice_results.push({
          id: p.id,
          attempt_id: p.id,
          student_id: p.studentId,
          total_questions: p.result.totalQuestions,
          attempted: p.result.attempted,
          correct: p.result.correct,
          incorrect: p.result.incorrect,
          unattempted: p.result.unattempted,
          marks_obtained: p.result.marksObtained,
          negative_marks: p.result.negativeMarks,
          final_score: p.result.finalScore,
          max_marks: p.result.maxMarks,
          percentage: p.result.percentage,
          accuracy: p.result.accuracy,
          time_taken_seconds: p.result.timeTakenSeconds,
          topic_breakdown_json: p.result.topicBreakdown || [],
        });
      }
    }

    const coupons = (db.coupons || []).map((c) => ({
      id: c.id,
      code: String(c.code || '').trim().toUpperCase(),
      description: c.description || '',
      discount_type: c.discountType === 'fixed' ? 'fixed' : 'percentage',
      discount_value: Number(c.discountValue || 0),
      max_discount_inr:
        typeof c.maxDiscountInr === 'number' && Number.isFinite(c.maxDiscountInr)
          ? c.maxDiscountInr
          : null,
      min_order_amount_inr: Number(c.minOrderAmountInr || 0),
      scope: c.scope === 'specific_courses' ? 'specific_courses' : 'all_courses',
      applicable_course_ids: Array.isArray(c.applicableCourseIds)
        ? c.applicableCourseIds.filter((id) => isUuid(id))
        : [],
      usage_limit_total: Number(c.usageLimitTotal || 0),
      usage_limit_per_student: Number(c.usageLimitPerStudent || 0),
      used_count: Number(c.usedCount || 0),
      starts_at: c.startsAt || null,
      expires_at: c.expiresAt || null,
      is_active: c.isActive !== false,
      created_at: c.createdAt,
      updated_at: c.updatedAt || c.createdAt,
    }));

    const validPaymentMethods = new Set(['upi', 'qr', 'razorpay', 'card', 'netbanking', 'wallet']);
    const payment_orders = db.payments.map((p) => ({
      id: p.id,
      order_code: p.orderCode,
      payment_reference: p.paymentReference?.trim() ? p.paymentReference.trim() : null,
      student_id: p.studentId,
      student_mobile: p.studentMobile || null,
      course_id: p.courseId,
      expected_amount: p.expectedAmount,
      billing_name: p.billingName || null,
      billing_email: p.billingEmail || null,
      billing_mobile: p.billingMobile || null,
      original_amount:
        typeof p.originalAmount === 'number' && Number.isFinite(p.originalAmount)
          ? p.originalAmount
          : null,
      discount_amount:
        typeof p.discountAmount === 'number' && Number.isFinite(p.discountAmount)
          ? p.discountAmount
          : 0,
      tax_rate_percent:
        typeof p.taxRatePercent === 'number' && Number.isFinite(p.taxRatePercent)
          ? p.taxRatePercent
          : 0,
      tax_amount:
        typeof p.taxAmount === 'number' && Number.isFinite(p.taxAmount)
          ? p.taxAmount
          : 0,
      final_amount:
        typeof p.finalAmount === 'number' && Number.isFinite(p.finalAmount)
          ? p.finalAmount
          : p.expectedAmount,
      currency: p.currency || 'INR',
      coupon_id: isUuid(p.couponId) ? p.couponId : null,
      coupon_code: p.couponCode || null,
      coupon_usage_recorded: Boolean(p.couponUsageRecorded),
      payment_gateway: p.paymentGateway || 'razorpay',
      idempotency_key: p.idempotencyKey || null,
      razorpay_order_id: p.razorpayOrderId || null,
      razorpay_payment_id: p.razorpayPaymentId || null,
      razorpay_signature_verified: Boolean(p.razorpaySignatureVerified),
      verification_timestamp: p.verificationTimestamp || null,
      enrollment_status: p.enrollmentStatus || 'not_enrolled',
      failure_reason: p.failureReason || null,
      payment_method: p.paymentMethod && validPaymentMethods.has(p.paymentMethod) ? p.paymentMethod : null,
      status: p.status,
      utr_reference: p.utrReference?.trim() ? p.utrReference.trim() : null,
      payer_upi_id: p.payerUpiId || null,
      upi_app_name: p.upiAppName || null,
      paid_date: p.paidDate || null,
      paid_time: p.paidTime || null,
      displayed_status: p.displayedStatus || null,
      screenshot_url: p.screenshotUrl || null,
      receipt_storage_key: p.receiptStorageKey || null,
      receipt_mime_type: p.receiptMimeType || null,
      receipt_uploaded_at: p.receiptUploadedAt || null,
      receipt_deleted_at: p.receiptDeletedAt || null,
      ocr_data_json: p.ocrData || null,
      matched_bank_transaction_id: isUuid(p.matchedBankTransactionId) ? p.matchedBankTransactionId : null,
      match_method: p.matchMethod || null,
      review_reason: p.reviewReason || null,
      reviewer_notes: p.reviewerNotes || null,
      verified_by: isUuid(p.verifiedBy) ? p.verifiedBy : null,
      verified_at: p.verifiedAt || null,
      submitted_at: p.submittedAt || null,
      refund_reason: p.refundReason || null,
      refund_reference: p.refundReference || null,
      refund_requested_at: p.refundRequestedAt || null,
      refund_approved_at: p.refundApprovedAt || null,
      refund_processed_at: p.refundProcessedAt || null,
      refund_rejected_reason: p.refundRejectedReason || null,
      created_at: p.createdAt,
      updated_at: p.updatedAt,
    }));

    const upi_bank_statements = (db.bankStatements || []).map((s) => ({
      id: s.id,
      file_name: s.fileName,
      file_type: s.fileType,
      file_hash: s.fileHash,
      file_size_bytes: s.fileSizeBytes,
      storage_key: s.storageKey || null,
      uploaded_by: s.uploadedBy,
      uploaded_at: s.uploadedAt,
      processing_status: s.processingStatus,
      total_rows_parsed: s.totalRowsParsed,
      newly_imported_count: s.newlyImportedCount,
      skipped_duplicate_count: s.skippedDuplicateCount,
      matched_count: s.matchedCount,
      review_required_count: s.reviewRequiredCount,
      unmatched_count: s.unmatchedCount,
      error_detail: s.errorDetail || null,
    }));

    const upi_bank_transactions = (db.bankTransactions || []).map((t) => ({
      id: t.id,
      statement_id: t.statementId,
      transaction_fingerprint: t.transactionFingerprint,
      utr_reference: t.utrReference || '',
      payment_reference: t.paymentReference || null,
      amount: t.amount,
      credit_date: t.creditDate || '',
      credit_time: t.creditTime || null,
      narration: t.narration || '',
      payer_upi_id: t.payerUpiId || null,
      match_status: t.matchStatus,
      matched_payment_order_id: isUuid(t.matchedPaymentOrderId) ? t.matchedPaymentOrderId : null,
      match_method: t.matchMethod || null,
      review_reason: t.reviewReason || null,
      imported_at: t.importedAt,
    }));

    const payment_verification_logs: Record<string, any>[] = [];
    for (const p of db.payments) {
      p.logs.forEach((l, idx) => {
        payment_verification_logs.push({
          id: `${p.id}:log:${idx}`,
          payment_order_id: p.id,
          action: l.action,
          actor: l.actor,
          details: { note: l.note, reason: l.reason || null, metadata: l.metadata || null },
          created_at: l.at,
        });
      });
    }

    const telegram_communities = db.communities.map((c) => ({
      id: c.id,
      course_id: c.courseId,
      group_name: c.groupName,
      telegram_group_id: c.telegramGroupId,
      invite_url: c.inviteUrl || null,
      description: c.description || null,
      photo_url: c.photoUrl || null,
      welcome_message: c.welcomeMessage || null,
      chat_locked: Boolean(c.chatLocked),
      strict_enrollment_guard: c.strictEnrollmentGuard !== false,
      protect_content: Boolean(c.protectContent),
      member_count: Number(c.memberCount || 0),
      setup_status: c.setupStatus || 'pending_bot_add',
      bot_permissions: c.botPermissions || null,
      last_synced_at: c.lastSyncedAt || null,
      last_error: c.lastError || null,
      is_enabled: c.isEnabled,
      bot_is_admin: c.botIsAdmin,
      auto_remove_on_expiry: c.autoRemoveOnExpiry,
      created_at: c.createdAt,
    }));

    const telegram_invite_links = db.inviteLinks.map((i) => ({
      id: i.id,
      community_id: i.communityId,
      student_id: i.studentId,
      invite_url: i.inviteUrl,
      member_limit: i.memberLimit,
      expires_at: i.expiresAt,
      is_revoked: i.isRevoked,
      created_at: i.createdAt,
    }));

    const community_memberships = db.memberships.map((m) => ({
      id: m.id,
      community_id: m.communityId,
      student_id: m.studentId,
      status: m.status,
      joined_at: m.joinedAt || null,
      removed_at: m.removedAt || null,
    }));

    const announcements = db.announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      image_url: a.imageUrl || null,
      target_type: a.targetType,
      recipient_scope: a.recipientScope || (a.targetStudentId ? 'single_student' : a.courseId ? 'course_students' : 'all_students'),
      course_id: isUuid(a.courseId) ? a.courseId : null,
      target_student_id: isUuid(a.targetStudentId) ? a.targetStudentId : null,
      status: a.status,
      scheduled_for: a.scheduledFor || null,
      sent_at: a.sentAt || null,
      recipient_count: a.recipientCount,
      attempted_count: a.attemptedCount ?? a.recipientCount,
      error_detail: a.error || null,
      created_by_role: a.createdByRole || 'admin',
      created_by_id: a.createdById || null,
      created_by_name: a.createdByName || null,
      attachment_url: a.attachmentUrl || null,
      attachment_name: a.attachmentName || null,
      created_at: a.createdAt,
    }));

    const support_tickets = db.supportTickets.map((t) => ({
      id: t.id,
      ticket_number: t.ticketNumber,
      student_id: t.studentId,
      category: t.category,
      subject: t.subject,
      related_course_id: isUuid(t.relatedCourseId) ? t.relatedCourseId : null,
      status: t.status,
      assigned_admin_id: isUuid(t.assignedAdmin) ? t.assignedAdmin : null,
      created_at: t.createdAt,
      updated_at: t.updatedAt,
    }));

    const support_messages: Record<string, any>[] = [];
    for (const t of db.supportTickets) {
      for (const m of t.messages) {
        support_messages.push({
          id: m.id,
          ticket_id: t.id,
          sender_type: m.senderType,
          sender_name: m.senderName,
          body: m.body,
          created_at: m.createdAt,
        });
      }
    }

    const notifications = db.notifications.map((n) => ({
      id: n.id,
      student_id: isUuid(n.studentId) ? n.studentId : null,
      channel: n.channel,
      type: n.type,
      title: n.title,
      body: n.body,
      status: n.status,
      created_at: n.createdAt,
    }));

    const admin_audit_logs = db.auditLogs.map((l) => ({
      id: l.id,
      admin_name: l.adminName,
      action: l.action,
      entity_type: l.entityType,
      entity_id: l.entityId,
      details: l.details,
      created_at: l.createdAt,
    }));

    const platform_settings = [
      {
        id: 'global',
        platform_name: db.settings.platformName,
        logo_url: db.settings.logoUrlLight || db.settings.logoUrl || db.settings.logoUrlDark || '',
        logo_url_light: db.settings.logoUrlLight || '',
        logo_url_dark: db.settings.logoUrlDark || '',
        brand_color: db.settings.brandColor || '#4338ca',
        theme_mode: db.settings.themeMode || 'system',
        brand_tagline: db.settings.brandTagline || '',
        support_contact: db.settings.supportContact,
        timezone: db.settings.timezone,
        default_language: db.settings.defaultLanguage,
        upi_id: db.settings.upiId,
        upi_merchant_name: db.settings.upiMerchantName,
        payment_instructions: db.settings.paymentInstructions,
        manual_verification_enabled: db.settings.manualVerificationEnabled,
        default_marks_per_correct: db.settings.defaultMarksPerCorrect,
        default_negative_marking: db.settings.defaultNegativeMarking,
        default_result_policy: db.settings.defaultResultPolicy,
        default_reminder_minutes: db.settings.defaultReminderMinutes,
        default_leaderboard_enabled: db.settings.defaultLeaderboardEnabled,
        telegram_bot_username: db.settings.telegramBotUsername,
        mini_app_url: db.settings.miniAppUrl,
        rate_limit_per_minute: db.settings.rateLimitPerMinute,
        session_timeout_minutes: db.settings.sessionTimeoutMinutes,
        upi_receipt_retention_days: db.settings.upiReceiptRetentionDays ?? 30,
        notification_toggles: {
          ...(db.settings.notificationToggles || {}),
          __ext: {
            supportBotUrl: db.settings.supportBotUrl || '',
            logoUrlLight: db.settings.logoUrlLight || '',
            logoUrlDark: db.settings.logoUrlDark || '',
            mcqPublishMessageTemplate: db.settings.mcqPublishMessageTemplate || '',
            upiReceiptRetentionDays: db.settings.upiReceiptRetentionDays ?? 30,
            taxRatePercent: Number(db.settings.taxRatePercent ?? 0),
            businessIdentity: db.settings.businessIdentity,
            coupons: db.coupons || [],
            studentMeta: Object.fromEntries(
              db.students
                .filter((s) => Boolean(s.email))
                .map((s) => [s.id, { email: s.email }]),
            ),
            paymentMeta: Object.fromEntries(
              db.payments
                .filter(
                  (p) =>
                    p.paymentGateway ||
                    p.idempotencyKey ||
                    p.razorpayOrderId ||
                    p.razorpayPaymentId ||
                    p.couponCode ||
                    p.couponId ||
                    p.billingEmail ||
                    p.billingName ||
                    p.billingMobile ||
                    p.originalAmount !== undefined ||
                    p.discountAmount !== undefined ||
                    p.taxAmount !== undefined ||
                    p.finalAmount !== undefined ||
                    p.enrollmentStatus ||
                    p.failureReason,
                )
                .map((p) => [
                  p.id,
                  {
                    billingName: p.billingName,
                    billingEmail: p.billingEmail,
                    billingMobile: p.billingMobile,
                    originalAmount: p.originalAmount,
                    discountAmount: p.discountAmount,
                    taxRatePercent: p.taxRatePercent,
                    taxAmount: p.taxAmount,
                    finalAmount: p.finalAmount,
                    currency: p.currency,
                    couponId: p.couponId,
                    couponCode: p.couponCode,
                    couponUsageRecorded: p.couponUsageRecorded,
                    paymentGateway: p.paymentGateway,
                    idempotencyKey: p.idempotencyKey,
                    paymentMethod: p.paymentMethod,
                    razorpayOrderId: p.razorpayOrderId,
                    razorpayPaymentId: p.razorpayPaymentId,
                    razorpaySignatureVerified: p.razorpaySignatureVerified,
                    verificationTimestamp: p.verificationTimestamp,
                    enrollmentStatus: p.enrollmentStatus,
                    failureReason: p.failureReason,
                  },
                ]),
            ),
            courseStartDates: Object.fromEntries(
              db.courses.filter((c) => Boolean(c.startDate)).map((c) => [c.id, c.startDate!]),
            ),
            courseMeta: Object.fromEntries(
              db.courses
                .filter(
                  (c) =>
                    typeof c.originalPriceInr === 'number' ||
                    Boolean(c.offerBannerHeading) ||
                    Boolean(c.offerBannerSubheading) ||
                    Boolean(c.endDate) ||
                    (Array.isArray(c.teacherIds) && c.teacherIds.length > 0),
                )
                .map((c) => [
                  c.id,
                  {
                    originalPriceInr: c.originalPriceInr,
                    offerBannerHeading: c.offerBannerHeading,
                    offerBannerSubheading: c.offerBannerSubheading,
                    endDate: c.endDate,
                    teacherIds: Array.isArray(c.teacherIds) && c.teacherIds.length > 0 ? c.teacherIds : undefined,
                  },
                ]),
            ),
            mcqSetDurations: Object.fromEntries(
              db.mcqSets
                .filter((m) => typeof m.durationMinutes === 'number' && m.durationMinutes > 0)
                .map((m) => [m.id, m.durationMinutes!]),
            ),
            scheduledGroupMessages: db.scheduledGroupMessages || [],
            announcementMeta: Object.fromEntries(
              db.announcements.map((a) => [
                a.id,
                {
                  imageUrl: a.imageUrl && a.imageUrl.length <= 200_000 ? a.imageUrl : undefined,
                  recipientScope: a.recipientScope,
                  targetStudentId: a.targetStudentId,
                  status: a.status,
                  attemptedCount: a.attemptedCount,
                  error: a.error,
                },
              ]),
            ),
            communityMeta: Object.fromEntries(
              db.communities.map((c) => [
                c.id,
                {
                  inviteUrl: c.inviteUrl || undefined,
                  description: c.description || '',
                  photoUrl: c.photoUrl && c.photoUrl.length <= 200_000 ? c.photoUrl : undefined,
                  welcomeMessage: c.welcomeMessage || '',
                  chatLocked: Boolean(c.chatLocked),
                  strictEnrollmentGuard: Boolean(c.strictEnrollmentGuard),
                  protectContent: Boolean(c.protectContent),
                  memberCount: c.memberCount,
                  setupStatus: c.setupStatus,
                  botPermissions: c.botPermissions,
                  lastSyncedAt: c.lastSyncedAt,
                  lastError: c.lastError,
                },
              ]),
            ),
            detectedTelegramGroups: (db.detectedTelegramGroups || []).slice(0, 30),
          },
        },
        updated_at: new Date().toISOString(),
      },
    ];

    return {
      admins,
      students,
      courses,
      course_enrollments,
      subjects,
      chapters,
      mcq_sets,
      questions,
      question_options,
      question_versions,
      practice_attempts,
      practice_answers,
      practice_results,
      coupons,
      payment_orders,
      upi_bank_statements,
      upi_bank_transactions,
      payment_verification_logs,
      telegram_communities,
      telegram_invite_links,
      community_memberships,
      announcements,
      support_tickets,
      support_messages,
      notifications,
      admin_audit_logs,
      platform_settings,
      categories: (db.categories || []).map((c) => ({
        id: c.id,
        name: c.name,
        icon_url: c.iconUrl || '',
        bg_color: c.bgColor || '#E0F2FE',
        bg_color_dark: c.bgColorDark || '#1E3A5F',
        sort_order: c.sortOrder,
        is_active: c.isActive !== false,
        is_popular: Boolean(c.isPopular),
        created_at: c.createdAt,
        updated_at: c.updatedAt || c.createdAt,
      })),
      subcategories: (db.subcategories || []).map((sc) => ({
        id: sc.id,
        category_id: sc.categoryId,
        name: sc.name,
        sort_order: sc.sortOrder,
        is_active: sc.isActive !== false,
        created_at: sc.createdAt,
        updated_at: sc.updatedAt || sc.createdAt,
      })),
      teachers: (db.teachers || []).map((t) => ({
        id: t.id,
        full_name: t.fullName,
        email: t.email,
        mobile: t.mobile || '',
        experience: t.experience || '',
        short_description: t.shortDescription || '',
        date_of_birth: t.dateOfBirth || '',
        avatar_url: t.avatarUrl || '',
        bg_color: t.bgColor || '',
        bg_color_dark: t.bgColorDark || '',
        password_hash: t.passwordHash,
        role: 'teacher',
        must_change_password: t.mustChangePassword !== false,
        is_active: t.isActive !== false,
        last_login_at: t.lastLoginAt || null,
        created_at: t.createdAt,
        updated_at: t.updatedAt || t.createdAt,
      })),
      study_materials: (db.studyMaterials || []).map((m) => ({
        id: m.id,
        course_id: m.courseId,
        subject_id: m.subjectId,
        chapter_id: m.chapterId,
        title: m.title,
        description: m.description || '',
        material_type: m.materialType,
        source_type: m.sourceType || (m.s3Key ? 'aws_s3' : m.attachmentId ? 'upload' : m.externalUrl ? 'external_link' : 'upload'),
        s3_key: m.s3Key || null,
        attachment_id: isUuid(m.attachmentId) ? m.attachmentId : null,
        external_url: m.externalUrl || null,
        original_filename: m.originalFilename || null,
        mime_type: m.mimeType || null,
        size_bytes: m.sizeBytes ?? null,
        uploaded_by_role: m.uploadedByRole,
        uploaded_by_id: m.uploadedById,
        uploaded_by_name: m.uploadedByName || '',
        created_at: m.createdAt,
        updated_at: m.updatedAt || m.createdAt,
      })),
      live_classes: (db.liveClasses || []).map((c) => ({
        id: c.id,
        course_id: c.courseId,
        subject_id: c.subjectId,
        chapter_id: c.chapterId,
        title: c.title,
        description: c.description || '',
        thumbnail_url: c.thumbnailUrl || '',
        scheduled_date: c.scheduledDate,
        scheduled_time: c.scheduledTime,
        scheduled_at: c.scheduledAt,
        publish_status: c.publishStatus,
        live_status: c.liveStatus,
        stream_provider: 'aws_ivs',
        aws_ivs_channel_arn: c.awsIvsChannelArn || null,
        aws_ivs_ingest_endpoint: c.awsIvsIngestEndpoint || null,
        aws_ivs_stream_key: c.awsIvsStreamKey || null,
        aws_ivs_playback_url: c.awsIvsPlaybackUrl || null,
        created_by_role: c.createdByRole,
        created_by_id: c.createdById,
        created_by_name: c.createdByName || '',
        teacher_id: isUuid(c.teacherId) ? c.teacherId : null,
        allow_other_teachers_start: Boolean(c.allowOtherTeachersStart),
        started_at: c.startedAt || null,
        ended_at: c.endedAt || null,
        started_by_role: c.startedByRole || null,
        started_by_id: c.startedById || null,
        ended_by_role: c.endedByRole || null,
        ended_by_id: c.endedById || null,
        created_at: c.createdAt,
        updated_at: c.updatedAt || c.createdAt,
      })),
      live_class_attendance: (db.liveClassAttendance || []).map((a) => ({
        id: a.id,
        live_class_id: a.liveClassId,
        student_id: a.studentId,
        status: a.status,
        is_currently_live: Boolean(a.isCurrentlyLive),
        first_joined_at: a.firstJoinedAt,
        last_joined_at: a.lastJoinedAt,
        last_left_at: a.lastLeftAt || null,
        last_heartbeat_at: a.lastHeartbeatAt || null,
        reconnect_count: a.reconnectCount || 0,
        total_duration_seconds: a.totalDurationSeconds || 0,
        connection_events_json: Array.isArray(a.connectionEvents) ? a.connectionEvents.slice(-50) : [],
        updated_at: a.updatedAt || a.lastJoinedAt,
      })),
      live_class_chat_messages: (db.liveClassChatMessages || []).map((m) => ({
        id: m.id,
        live_class_id: m.liveClassId,
        client_message_id: m.clientMessageId || null,
        sender_role: m.senderRole,
        sender_id: m.senderId,
        sender_name: m.senderName || '',
        sender_avatar_url: m.senderAvatarUrl || '',
        message_text: m.messageText || '',
        is_pinned: Boolean(m.isPinned),
        is_deleted: Boolean(m.isDeleted),
        deleted_by_role: m.deletedByRole || null,
        deleted_by_name: m.deletedByName || null,
        deleted_at: m.deletedAt || null,
        created_at: m.createdAt,
      })),
      live_class_mutes: (db.liveClassMutes || []).map((m) => ({
        id: m.id,
        live_class_id: m.liveClassId,
        student_id: m.studentId,
        muted_by_role: m.mutedByRole,
        muted_by_name: m.mutedByName || '',
        reason: m.reason || '',
        created_at: m.createdAt,
      })),
      live_class_polls: (db.liveClassPolls || []).map((p) => ({
        id: p.id,
        live_class_id: p.liveClassId,
        question_text: p.questionText,
        option_a: p.optionA,
        option_b: p.optionB,
        option_c: p.optionC,
        option_d: p.optionD,
        correct_option_index: p.correctOptionIndex,
        positive_marks: p.positiveMarks,
        negative_marks: p.negativeMarks,
        timer_seconds: p.timerSeconds,
        status: p.status,
        published_at: p.publishedAt || null,
        closes_at: p.closesAt || null,
        closed_at: p.closedAt || null,
        voided_at: p.voidedAt || null,
        void_reason: p.voidReason || null,
        created_by_role: p.createdByRole,
        created_by_id: p.createdById,
        created_by_name: p.createdByName || '',
        created_at: p.createdAt,
        updated_at: p.updatedAt || p.createdAt,
      })),
      live_class_poll_responses: (db.liveClassPollResponses || []).map((r) => ({
        id: r.id,
        poll_id: r.pollId,
        live_class_id: r.liveClassId,
        student_id: r.studentId,
        selected_option_index: r.selectedOptionIndex,
        is_correct: Boolean(r.isCorrect),
        marks_awarded: r.marksAwarded,
        response_time_ms: r.responseTimeMs,
        submitted_at: r.submittedAt,
      })),
      recorded_videos: (db.recordedVideos || []).map((v) => ({
        id: v.id,
        live_class_id: v.liveClassId || null,
        course_id: v.courseId,
        subject_id: v.subjectId,
        chapter_id: v.chapterId,
        title: v.title,
        thumbnail_url: v.thumbnailUrl || '',
        video_provider: v.videoProvider,
        video_url: v.videoUrl || null,
        s3_key: v.s3Key || null,
        ivs_recording_prefix: v.ivsRecordingPrefix || null,
        class_started_at: v.classStartedAt || v.createdAt,
        class_ended_at: v.classEndedAt || null,
        is_published: v.isPublished !== false,
        is_primary: v.isPrimary !== false,
        allow_duplicate_override: Boolean(v.allowDuplicateOverride),
        created_by_role: v.createdByRole,
        created_by_id: v.createdById,
        created_by_name: v.createdByName || '',
        created_at: v.createdAt,
        updated_at: v.updatedAt || v.createdAt,
      })),
  };
}

export const PLATFORM_UPSERT_ORDER = [
  'admins',
  'categories',
  'subcategories',
  'teachers',
  'students',
  'courses',
  'subjects',
  'chapters',
  'study_materials',
  'live_classes',
  'live_class_attendance',
  'live_class_chat_messages',
  'live_class_mutes',
  'live_class_polls',
  'live_class_poll_responses',
  'recorded_videos',
  'mcq_sets',
  'questions',
  'coupons',
  'payment_orders',
  'upi_bank_statements',
  'upi_bank_transactions',
  'course_enrollments',
  'practice_attempts',
  'practice_results',
  'telegram_communities',
  'telegram_invite_links',
  'community_memberships',
  'announcements',
  'support_tickets',
  'support_messages',
  'notifications',
  'admin_audit_logs',
  'platform_settings',
] as const;

export const supabaseSyncer = new SupabaseSyncer();

// Clean helper for explicit deletes so FK cascade stays exact
export async function deleteRowFromSupabase(table: string, id: string): Promise<void> {
  const client = getClient();
  if (!client || !isUuid(id)) return;
  await client.from(table).delete().eq('id', id);
}

export const DIAGNOSTIC_TABLES = [
  'admins',
  'students',
  'courses',
  'course_enrollments',
  'subjects',
  'chapters',
  'mcq_sets',
  'questions',
  'coupons',
  'payment_orders',
  'payment_verification_logs',
  'telegram_communities',
  'announcements',
  'support_tickets',
  'notifications',
  'admin_audit_logs',
  'platform_settings',
  'categories',
  'subcategories',
  'teachers',
  'study_materials',
  'live_classes',
  'live_class_attendance',
  'live_class_chat_messages',
  'live_class_mutes',
  'live_class_polls',
  'live_class_poll_responses',
  'recorded_videos',
] as const;

export async function fetchSupabaseTableCounts(): Promise<{
  counts: Record<string, number | null>;
  errors: Record<string, string>;
}> {
  const client = getClient();
  const counts: Record<string, number | null> = {};
  const errors: Record<string, string> = {};
  if (!client) {
    return { counts, errors: { _client: 'Supabase is not configured.' } };
  }
  await Promise.all(
    DIAGNOSTIC_TABLES.map(async (table) => {
      try {
        const { count, error } = await client.from(table).select('id', { count: 'exact', head: true });
        if (error) {
          counts[table] = null;
          errors[table] = error.message;
        } else {
          counts[table] = count ?? 0;
        }
      } catch (err) {
        counts[table] = null;
        errors[table] = err instanceof Error ? err.message : String(err);
      }
    }),
  );
  return { counts, errors };
}
