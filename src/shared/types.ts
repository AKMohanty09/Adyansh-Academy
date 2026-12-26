export type ThemeMode = 'light' | 'dark';

export type CourseStatus = 'draft' | 'published' | 'archived';
export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export type StudentStatus = 'active' | 'blocked';

export type ExamStatus =
  | 'draft'
  | 'scheduled'
  | 'registration_open'
  | 'waiting_room'
  | 'live'
  | 'completed'
  | 'results_pending'
  | 'results_published'
  | 'cancelled';

export type PaletteStatus =
  | 'not_visited'
  | 'not_answered'
  | 'answered'
  | 'marked_for_review'
  | 'answered_and_marked';

export type PaymentStatus =
  | 'INITIATED'
  | 'WAITING_FOR_PAYMENT'
  | 'RECEIPT_RECEIVED'
  | 'UNDER_VERIFICATION'
  | 'REVIEW_REQUIRED'
  | 'VERIFIED'
  | 'FAILED'
  | 'REFUND_REQUESTED'
  | 'REFUND_APPROVED'
  | 'REFUND_PROCESSING'
  | 'REFUNDED'
  | 'REFUND_REJECTED'
  // Legacy aliases kept readable for existing stored records
  | 'created'
  | 'awaiting_payment'
  | 'verification_pending'
  | 'verified'
  | 'rejected'
  | 'failed'
  | 'refunded';

export type TicketStatus =
  | 'open'
  | 'in_progress'
  | 'awaiting_student'
  | 'resolved'
  | 'closed';

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  role: string;
  avatarUrl: string;
  passwordHash: string;
  createdAt: string;
}

export interface Student {
  id: string;
  name: string;
  telegramId: string; // Stored as string to safely preserve 64-bit Telegram user IDs
  telegramUsername: string;
  avatarUrl: string;
  email?: string;
  mobile: string;
  status: StudentStatus;
  registeredAt: string;
  lastActiveAt: string;
}

export interface CourseFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface CourseTeacherPublic {
  id: string;
  fullName: string;
  experience: string;
  shortDescription: string;
  avatarUrl: string;
  bgColor?: string;
  bgColorDark?: string;
}

export interface Course {
  id: string;
  name: string;
  description: string;
  thumbnailUrl: string;
  courseIsFor?: string;
  faqs?: CourseFaqItem[];
  isFree: boolean;
  priceInr: number;
  originalPriceInr?: number;
  offerBannerHeading?: string;
  offerBannerSubheading?: string;
  validityDays: number;
  startDate?: string;
  endDate?: string;
  status: CourseStatus;
  sortOrder: number;
  categoryId?: string;
  subcategoryId?: string;
  assignedTeacherId?: string;
  teacherIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CourseEnrollment {
  id: string;
  studentId: string;
  courseId: string;
  source: 'free' | 'payment' | 'admin_grant';
  paymentOrderId?: string;
  grantedAt: string;
  expiresAt: string;
  status: 'active' | 'expired' | 'revoked';
}

export interface Subject {
  id: string;
  courseId: string;
  name: string;
  icon?: string;
  iconBgColor?: string;
  sortOrder: number;
  createdAt: string;
}

export interface Chapter {
  id: string;
  subjectId: string;
  name: string;
  content?: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface McqSet {
  id: string;
  chapterId: string;
  title: string;
  description: string;
  marksPerCorrect: number;
  negativeMarking: number;
  durationMinutes?: number;
  practiceAttemptLimit: number; // 0 = unlimited
  status: CourseStatus;
  showExplanations: boolean;
  availableFrom?: string;
  availableUntil?: string;
  sortOrder: number;
  createdAt: string;
}

export interface QuestionVersion {
  version: number;
  questionText: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  editedBy: string;
  editedAt: string;
}

export interface Question {
  id: string;
  mcqSetId: string;
  questionText: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  imageUrl?: string;
  difficulty: DifficultyLevel;
  topicTag: string;
  version: number;
  versions: QuestionVersion[];
  createdAt: string;
  updatedAt: string;
}

export interface PracticeAnswerRecord {
  questionId: string;
  selectedIndex: number | null;
  isMarkedForReview: boolean;
  responseTimeSeconds?: number;
  updatedAt: string;
}

export interface PracticeAttempt {
  id: string;
  studentId: string;
  mcqSetId: string;
  attemptNumber?: number;
  isOfficial?: boolean;
  startedAt: string;
  submittedAt?: string;
  status: 'in_progress' | 'submitted';
  answers: Record<string, PracticeAnswerRecord>;
  result?: ScoredResult;
}

export interface McqLeaderboardEntry {
  rank: number;
  studentId: string;
  displayName: string;
  telegramUsername?: string;
  avatarUrl: string;
  securedMarks: number;
  totalMarks: number;
  percentage: number;
  accuracy: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  attempted: number;
  avgResponseTimeSeconds: number | null;
  timeTakenSeconds: number;
  submittedAt: string;
}

export interface McqLeaderboardPayload {
  mcqSetId: string;
  mcqSetTitle: string;
  courseName?: string;
  chapterName?: string;
  totalQuestions: number;
  totalMarks: number;
  marksPerCorrect: number;
  negativeMarking: number;
  totalParticipants: number;
  currentStudentId?: string;
  leaderboard: McqLeaderboardEntry[];
}

export interface TopicBreakdownItem {
  topic: string;
  total: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  accuracy: number;
}

export interface ScoredResult {
  totalQuestions: number;
  attempted: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  marksObtained: number;
  negativeMarks: number;
  finalScore: number;
  maxMarks: number;
  percentage: number;
  accuracy: number;
  timeTakenSeconds: number;
  topicBreakdown: TopicBreakdownItem[];
}

export interface ExamSnapshotQuestion {
  id: string;
  sourceQuestionId: string;
  order: number;
  questionText: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  topicTag: string;
  difficulty: DifficultyLevel;
}

export interface LiveExamination {
  id: string;
  title: string;
  description: string;
  instructions: string;
  courseId: string;
  subjectId?: string;
  chapterId?: string;
  selectedSetIds: string[];
  selectedQuestionIds: string[];
  randomCount: number;
  durationMinutes: number;
  timePerQuestionSeconds?: number;
  questionCount?: number;
  marksPerCorrect: number;
  negativeMarking: number;
  scheduledStartAt: string;
  scheduledEndAt: string;
  maxAttempts: number;
  eligibilityType: 'enrolled_only' | 'all_students';
  status: ExamStatus;
  leaderboardEnabled: boolean;
  provisionalLeaderboard: boolean;
  hideStudentNames: boolean;
  resultReleasePolicy: 'immediate' | 'after_close' | 'manual';
  tieBreaker: 'time_taken' | 'correct_count';
  reminderMinutes: number[];
  snapshotLocked: boolean;
  snapshotQuestions: ExamSnapshotQuestion[];
  createdAt: string;
}

export interface ExamAnswerRecord {
  snapshotQuestionId: string;
  selectedIndex: number | null;
  status: PaletteStatus;
  idempotencyKey?: string;
  updatedAt: string;
}

export interface ExamSession {
  id: string;
  examinationId: string;
  studentId: string;
  state: 'waiting_room' | 'active' | 'submitted' | 'expired';
  joinedWaitingAt: string;
  startedAt?: string;
  deadlineAt: string;
  submittedAt?: string;
  lastSeenAt: string;
  answers: Record<string, ExamAnswerRecord>;
  result?: ScoredResult;
  rank?: number;
}

export interface LeaderboardEntry {
  rank: number;
  studentId: string;
  displayName: string;
  finalScore: number;
  maxMarks: number;
  percentage: number;
  accuracy: number;
  correct: number;
  timeTakenSeconds: number;
}

export type CanonicalPaymentStatus =
  | 'INITIATED'
  | 'WAITING_FOR_PAYMENT'
  | 'RECEIPT_RECEIVED'
  | 'UNDER_VERIFICATION'
  | 'REVIEW_REQUIRED'
  | 'VERIFIED'
  | 'FAILED'
  | 'REFUND_REQUESTED'
  | 'REFUND_APPROVED'
  | 'REFUND_PROCESSING'
  | 'REFUNDED'
  | 'REFUND_REJECTED';

export interface PaymentOcrData {
  utrReference: string;
  amount: number | null;
  transactionDate: string;
  transactionTime: string;
  displayedStatus: string;
  payerUpiId: string;
  upiAppName: string;
  confidence: 'high' | 'medium' | 'low' | 'manual';
  extractedAt: string;
  rawSummary?: string;
}

export interface PaymentAuditEntry {
  id?: string;
  action: string;
  actor: string;
  note: string;
  at: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

export interface PaymentOrder {
  id: string;
  orderCode: string;
  paymentReference?: string;
  studentId: string;
  studentMobile?: string;
  billingName?: string;
  billingEmail?: string;
  billingMobile?: string;
  courseId: string;
  originalAmount?: number;
  discountAmount?: number;
  taxRatePercent?: number;
  taxAmount?: number;
  finalAmount?: number;
  expectedAmount: number;
  currency?: string;
  couponId?: string;
  couponCode?: string;
  couponUsageRecorded?: boolean;
  paymentGateway?: 'razorpay' | 'upi_legacy' | 'free' | 'coupon_100';
  idempotencyKey?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpaySignatureVerified?: boolean;
  verificationTimestamp?: string;
  enrollmentStatus?: 'not_enrolled' | 'active' | 'pending' | 'failed';
  failureReason?: string;
  paymentMethod?: 'upi' | 'qr' | 'razorpay' | 'card' | 'netbanking' | 'wallet';
  status: PaymentStatus;
  utrReference: string;
  payerUpiId?: string;
  upiAppName?: string;
  paidDate?: string;
  paidTime?: string;
  displayedStatus?: string;
  screenshotUrl: string;
  receiptStorageKey?: string;
  receiptMimeType?: string;
  receiptUploadedAt?: string;
  receiptDeletedAt?: string;
  ocrData?: PaymentOcrData;
  matchedBankTransactionId?: string;
  matchMethod?:
    | 'exact_utr_amount'
    | 'exact_reference_amount'
    | 'amount_datetime_narration'
    | 'manual_review'
    | 'razorpay_signature'
    | 'razorpay_webhook'
    | 'razorpay_api';
  reviewReason?: string;
  reviewerNotes: string;
  verifiedBy?: string;
  verifiedAt?: string;
  submittedAt?: string;
  refundReason?: string;
  refundReference?: string;
  refundRequestedAt?: string;
  refundApprovedAt?: string;
  refundProcessedAt?: string;
  refundRejectedReason?: string;
  createdAt: string;
  updatedAt: string;
  logs: PaymentAuditEntry[];
}

export type CouponDiscountType = 'percentage' | 'fixed';
export type CouponScope = 'all_courses' | 'specific_courses';

export interface Coupon {
  id: string;
  code: string;
  description: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscountInr?: number;
  minOrderAmountInr: number;
  scope: CouponScope;
  applicableCourseIds: string[];
  usageLimitTotal: number; // 0 = unlimited
  usageLimitPerStudent: number; // 0 = unlimited
  usedCount: number;
  startsAt?: string;
  expiresAt?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutBill {
  originalAmount: number;
  discountAmount: number;
  taxableAmount: number;
  taxRatePercent: number;
  taxAmount: number;
  finalAmount: number;
  finalAmountPaise: number;
  currency: 'INR';
  appliedCoupon: {
    id: string;
    code: string;
    description: string;
    discountType: CouponDiscountType;
    discountValue: number;
    discountAmount: number;
  } | null;
}

export interface UpiBankStatement {
  id: string;
  fileName: string;
  fileType: 'csv' | 'xlsx' | 'pdf';
  fileHash: string;
  fileSizeBytes: number;
  storageKey?: string;
  uploadedBy: string;
  uploadedAt: string;
  processingStatus: 'completed' | 'duplicate_skipped' | 'partial' | 'failed';
  totalRowsParsed: number;
  newlyImportedCount: number;
  skippedDuplicateCount: number;
  matchedCount: number;
  reviewRequiredCount: number;
  unmatchedCount: number;
  errorDetail?: string;
}

export interface UpiBankTransaction {
  id: string;
  statementId: string;
  transactionFingerprint: string;
  utrReference: string;
  paymentReference?: string;
  amount: number;
  creditDate: string;
  creditTime?: string;
  narration: string;
  payerUpiId?: string;
  matchStatus: 'matched' | 'unmatched' | 'review_required' | 'duplicate';
  matchedPaymentOrderId?: string;
  matchMethod?: 'exact_utr_amount' | 'exact_reference_amount' | 'amount_datetime_narration' | 'manual_review';
  reviewReason?: string;
  importedAt: string;
}

export type LiveExamSessionStatus = 'live' | 'paused' | 'completed' | 'cancelled';

export interface LiveExamSession {
  id: string;
  examinationId: string;
  courseId: string;
  telegramGroupId: string;
  groupName: string;
  sessionNumber: number;
  status: LiveExamSessionStatus;
  startedBy: string;
  startedAt: string;
  endedAt?: string;
}

export interface TelegramBotPermissions {
  canChangeInfo: boolean;
  canDeleteMessages: boolean;
  canRestrictMembers: boolean;
  canInviteUsers: boolean;
  canPinMessages: boolean;
  canManageChat: boolean;
  canPromoteMembers?: boolean;
}

export interface DetectedTelegramGroup {
  telegramGroupId: string;
  title: string;
  chatType: 'group' | 'supergroup' | 'channel';
  botIsAdmin: boolean;
  memberCount?: number;
  permissions?: TelegramBotPermissions;
  detectedAt: string;
  attachedCommunityId?: string;
}

export interface TelegramCommunity {
  id: string;
  courseId: string;
  groupName: string;
  telegramGroupId: string;
  description?: string;
  photoUrl?: string;
  inviteUrl?: string;
  welcomeMessage?: string;
  chatLocked?: boolean;
  strictEnrollmentGuard?: boolean;
  protectContent?: boolean;
  memberCount?: number;
  setupStatus?: 'pending_bot_add' | 'connected' | 'error';
  botPermissions?: TelegramBotPermissions;
  lastSyncedAt?: string;
  lastError?: string;
  isEnabled: boolean;
  botIsAdmin: boolean;
  autoRemoveOnExpiry: boolean;
  createdAt: string;
}

export interface TelegramQuizPoll {
  id: string;
  examinationId: string;
  liveExamSessionId?: string;
  questionId: string;
  questionOrder: number;
  telegramGroupId: string;
  telegramPollId: string;
  telegramMessageId?: number;
  questionText: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  openPeriodSeconds: number;
  sentAt: string;
  closesAt?: string;
}

export interface TelegramQuizAnswer {
  id: string;
  examinationId: string;
  liveExamSessionId?: string;
  telegramPollId: string;
  studentId: string;
  telegramUserId: string;
  selectedOptionIndex: number;
  isCorrect: boolean;
  answeredAt: string;
}

export interface TelegramInviteLink {
  id: string;
  communityId: string;
  studentId: string;
  inviteUrl: string;
  memberLimit: number;
  expiresAt: string;
  isRevoked: boolean;
  createdAt: string;
}

export interface CommunityMembership {
  id: string;
  communityId: string;
  studentId: string;
  status: 'invited' | 'active' | 'removed' | 'expired';
  joinedAt?: string;
  removedAt?: string;
}

export type AnnouncementRecipientScope =
  | 'course_group'
  | 'course_students'
  | 'single_student'
  | 'not_enrolled_students'
  | 'enrolled_any_students'
  | 'all_students';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  imageUrl?: string;
  targetType: 'bot_broadcast' | 'course_group';
  recipientScope?: AnnouncementRecipientScope;
  courseId?: string;
  targetStudentId?: string;
  status: 'draft' | 'scheduled' | 'sent' | 'failed';
  scheduledFor?: string;
  sentAt?: string;
  recipientCount: number;
  attemptedCount?: number;
  error?: string;
  createdByRole?: 'admin' | 'teacher';
  createdById?: string;
  createdByName?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  createdAt: string;
}

export interface SupportMessage {
  id: string;
  senderType: 'student' | 'admin';
  senderName: string;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  studentId: string;
  category:
    | 'Payment Issue'
    | 'Course Access'
    | 'Incorrect Question'
    | 'Technical Problem'
    | 'Live Exam Issue'
    | 'Other';
  subject: string;
  relatedCourseId?: string;
  status: TicketStatus;
  assignedAdmin: string;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessage[];
}

export interface NotificationRecord {
  id: string;
  studentId?: string;
  type: string;
  title: string;
  body: string;
  channel: 'telegram_bot' | 'group' | 'in_app';
  status: 'sent' | 'queued' | 'read';
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  adminName: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface BusinessIdentity {
  ownerName: string;
  supportEmail: string;
  supportPhone: string;
  businessAddress: string;
  supportAvailability: string;
}

export interface PublicBrandInfo {
  platformName: string;
  logoUrl: string;
  logoUrlLight?: string;
  logoUrlDark?: string;
  brandColor: string;
  themeMode: 'system' | 'light' | 'dark';
  brandTagline: string;
  botUsername: string;
  supportBotUrl?: string;
  supportContact?: string;
  businessIdentity?: BusinessIdentity;
}

export interface ScheduledGroupMessage {
  id: string;
  communityId?: string;
  chatId: string;
  chatTitle: string;
  messageText: string;
  imageUrl?: string;
  protectContent?: boolean;
  pinMessage?: boolean;
  scheduledAt: string;
  status: 'pending' | 'sent' | 'failed';
  createdAt: string;
  sentAt?: string;
  error?: string;
}

export interface PlatformSettings {
  platformName: string;
  logoUrl: string;
  logoUrlLight?: string;
  logoUrlDark?: string;
  brandColor: string;
  themeMode: 'system' | 'light' | 'dark';
  brandTagline: string;
  supportContact: string;
  supportBotUrl?: string;
  timezone: string;
  defaultLanguage: string;
  upiId: string;
  upiMerchantName: string;
  paymentInstructions: string;
  manualVerificationEnabled: boolean;
  upiReceiptRetentionDays?: number;
  defaultMarksPerCorrect: number;
  defaultNegativeMarking: number;
  defaultResultPolicy: 'immediate' | 'after_close' | 'manual';
  defaultReminderMinutes: number[];
  defaultLeaderboardEnabled: boolean;
  notificationToggles: Record<string, boolean>;
  mcqPublishMessageTemplate?: string;
  telegramBotUsername: string;
  miniAppUrl: string;
  rateLimitPerMinute: number;
  sessionTimeoutMinutes: number;
  taxRatePercent?: number;
  businessIdentity?: BusinessIdentity;
}

// ============================================================
// Category Management
// ============================================================

export interface Category {
  id: string;
  name: string;
  iconUrl: string;
  bgColor: string; // Light-mode soft complementary hex color
  bgColorDark: string; // Dark-mode soft complementary hex/rgba color
  sortOrder: number;
  isActive: boolean;
  isPopular?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Subcategory {
  id: string;
  categoryId: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// Teacher Management & Auth
// ============================================================

export interface TeacherAccount {
  id: string;
  fullName: string;
  email: string;
  mobile: string;
  experience: string;
  shortDescription: string;
  dateOfBirth: string;
  avatarUrl: string;
  bgColor?: string;
  bgColorDark?: string;
  passwordHash: string;
  role: 'teacher';
  mustChangePassword: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPublicInfo {
  id: string;
  fullName: string;
  email: string;
  mobile: string;
  experience: string;
  shortDescription: string;
  dateOfBirth: string;
  avatarUrl: string;
  bgColor?: string;
  bgColorDark?: string;
  role: 'teacher';
  mustChangePassword: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
  assignedCourseIds?: string[];
  assignedCourseCount?: number;
}

// ============================================================
// Study Materials (Chapter-level PDFs & notes)
// ============================================================

export interface StudyMaterial {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId: string;
  title: string;
  description?: string;
  materialType: 'pdf' | 'note' | 'link' | 'image';
  attachmentId?: string; // Private attachment UUID in private_attachments
  externalUrl?: string;
  originalFilename?: string;
  mimeType?: string;
  sizeBytes?: number;
  uploadedByRole: 'admin' | 'teacher';
  uploadedById: string;
  uploadedByName: string;
  createdAt: string;
}

// ============================================================
// Global Single Active Live MCQ Lock
// ============================================================

export interface LiveQuizGlobalLock {
  isLocked: boolean;
  activeExamId?: string | null;
  activeExamTitle?: string | null;
  activeSessionId?: string | null;
  courseId?: string | null;
  courseName?: string | null;
  ownerRole?: 'admin' | 'teacher' | null;
  ownerId?: string | null;
  ownerName?: string | null;
  lockedAt?: string | null;
  heartbeatAt?: string | null;
}
