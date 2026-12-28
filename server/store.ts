import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AdminAccount,
  AdminAuditLog,
  Announcement,
  Category,
  Chapter,
  CommunityMembership,
  Coupon,
  Course,
  CourseEnrollment,
  DetectedTelegramGroup,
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
  PracticeAttempt,
  Question,
  RecordedVideo,
  ScheduledGroupMessage,
  Student,
  StudyMaterial,
  Subcategory,
  Subject,
  SupportTicket,
  TeacherAccount,
  TelegramCommunity,
  TelegramInviteLink,
  UpiBankStatement,
  UpiBankTransaction,
} from '../src/shared/types.ts';
import {
  awsPostgresSyncer,
  describeAwsPostgresEndpoint,
  fetchAwsPostgresTableCounts,
  isAwsPostgresConfigured,
  loadDatabaseFromAwsPostgres,
} from './awsPostgres.ts';
import {
  detectSupabaseKeyRole,
  fetchSupabaseTableCounts,
  isSupabaseConfigured,
  loadDatabaseFromSupabase,
  supabaseSyncer,
} from './supabase.ts';

export interface PlatformDatabase {
  admin: AdminAccount | null;
  students: Student[];
  courses: Course[];
  enrollments: CourseEnrollment[];
  subjects: Subject[];
  chapters: Chapter[];
  mcqSets: McqSet[];
  questions: Question[];
  practiceAttempts: PracticeAttempt[];
  payments: PaymentOrder[];
  coupons: Coupon[];
  bankStatements: UpiBankStatement[];
  bankTransactions: UpiBankTransaction[];
  processedWebhookEvents: string[];
  communities: TelegramCommunity[];
  detectedTelegramGroups: DetectedTelegramGroup[];
  inviteLinks: TelegramInviteLink[];
  memberships: CommunityMembership[];
  announcements: Announcement[];
  scheduledGroupMessages: ScheduledGroupMessage[];
  supportTickets: SupportTicket[];
  notifications: NotificationRecord[];
  auditLogs: AdminAuditLog[];
  settings: PlatformSettings;
  categories: Category[];
  subcategories: Subcategory[];
  teachers: TeacherAccount[];
  studyMaterials: StudyMaterial[];
  liveClasses: LiveClass[];
  liveClassAttendance: LiveClassAttendanceRecord[];
  liveClassChatMessages: LiveClassChatMessage[];
  liveClassMutes: LiveClassMute[];
  liveClassPolls: LiveClassPoll[];
  liveClassPollResponses: LiveClassPollResponse[];
  recordedVideos: RecordedVideo[];
}

export type StorageMode =
  | 'aws_postgres'
  | 'supabase'
  | 'local_empty'
  | 'aws_postgres_error'
  | 'supabase_error';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'examsphere-store.json');

// RFC 4122 UUIDs so every record maps directly to PostgreSQL UUID primary keys
export function uid(_prefix = 'id'): string {
  return crypto.randomUUID();
}

export function buildDefaultSettings(): PlatformSettings {
  return {
    platformName: 'ExamSphere',
    logoUrl: '',
    logoUrlLight: '',
    logoUrlDark: '',
    brandColor: '#4338ca',
    themeMode: 'system',
    brandTagline: 'MCQ Learning & Live Examination Platform',
    supportContact: '',
    supportBotUrl: '',
    timezone: 'Asia/Kolkata',
    defaultLanguage: 'English',
    upiId: process.env.UPI_ID?.trim() || '',
    upiMerchantName: process.env.UPI_MERCHANT_NAME?.trim() || 'ExamSphere Education',
    paymentInstructions:
      'Pay via any UPI app or scan the dynamic QR code for the exact order amount. After payment, upload your receipt screenshot and submit the 12-digit UTR/RRN for bank statement verification.',
    manualVerificationEnabled: true,
    upiReceiptRetentionDays: 30,
    defaultMarksPerCorrect: 2,
    defaultNegativeMarking: 0.66,
    defaultResultPolicy: 'immediate',
    defaultReminderMinutes: [1440, 60, 15, 0],
    defaultLeaderboardEnabled: true,
    notificationToggles: {
      purchaseSuccess: true,
      paymentFailed: true,
      courseActivated: true,
      expiryReminders: true,
      newCourse: true,
      newMcqSet: true,
      examReminders: true,
      examStart: true,
      resultPublished: true,
      supportReply: true,
      groupAnnouncements: true,
    },
    telegramBotUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() || '',
    miniAppUrl: process.env.MINI_APP_URL?.trim() || '',
    rateLimitPerMinute: 120,
    sessionTimeoutMinutes: 480,
    taxRatePercent: 0,
    businessIdentity: {
      ownerName: 'Arman Kumar Mohanty',
      supportEmail: 'support@adyansh.academy',
      supportPhone: '+91 98765 43210',
      businessAddress: 'Bhubaneswar, Odisha, India — 751024',
      supportAvailability: 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
    },
  };
}

export function buildEmptyDatabase(): PlatformDatabase {
  return {
    admin: null,
    students: [],
    courses: [],
    enrollments: [],
    subjects: [],
    chapters: [],
    mcqSets: [],
    questions: [],
    practiceAttempts: [],
    payments: [],
    coupons: [],
    bankStatements: [],
    bankTransactions: [],
    processedWebhookEvents: [],
    communities: [],
    detectedTelegramGroups: [],
    inviteLinks: [],
    memberships: [],
    announcements: [],
    scheduledGroupMessages: [],
    supportTickets: [],
    notifications: [],
    auditLogs: [],
    settings: buildDefaultSettings(),
    categories: [],
    subcategories: [],
    teachers: [],
    studyMaterials: [],
    liveClasses: [],
    liveClassAttendance: [],
    liveClassChatMessages: [],
    liveClassMutes: [],
    liveClassPolls: [],
    liveClassPollResponses: [],
    recordedVideos: [],
  };
}

class PlatformStore {
  private db: PlatformDatabase;
  private mode: StorageMode = 'local_empty';
  private connectionDetail = '';
  private persistDisabled = false;

  constructor() {
    this.db = this.loadLocal();
  }

  private loadLocal(): PlatformDatabase {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as PlatformDatabase;
        // Merge default settings cleanly in case new keys were added
        const defaultSettings = buildDefaultSettings();
        const incomingSettings = parsed.settings || ({} as PlatformSettings);
        const fallbackEmail =
          typeof incomingSettings.supportContact === 'string' && incomingSettings.supportContact.includes('@')
            ? incomingSettings.supportContact.trim()
            : '';
        parsed.settings = {
          ...defaultSettings,
          ...incomingSettings,
          businessIdentity: {
            ...defaultSettings.businessIdentity!,
            ...(fallbackEmail ? { supportEmail: fallbackEmail } : {}),
            ...(incomingSettings.businessIdentity || {}),
          },
        };
        if (!parsed.settings.supportContact && parsed.settings.businessIdentity?.supportEmail) {
          parsed.settings.supportContact = parsed.settings.businessIdentity.supportEmail;
        }
        if (
          parsed.settings.logoUrl &&
          parsed.settings.logoUrlLight === undefined &&
          parsed.settings.logoUrlDark === undefined
        ) {
          parsed.settings.logoUrlLight = parsed.settings.logoUrl;
        }
        parsed.coupons = Array.isArray(parsed.coupons) ? parsed.coupons : [];
        parsed.bankStatements = parsed.bankStatements || [];
        parsed.bankTransactions = parsed.bankTransactions || [];
        parsed.scheduledGroupMessages = parsed.scheduledGroupMessages || [];
        parsed.categories = Array.isArray(parsed.categories) ? parsed.categories : [];
        parsed.subcategories = Array.isArray(parsed.subcategories) ? parsed.subcategories : [];
        parsed.teachers = Array.isArray(parsed.teachers) ? parsed.teachers : [];
        parsed.studyMaterials = Array.isArray(parsed.studyMaterials) ? parsed.studyMaterials : [];
        parsed.liveClasses = Array.isArray(parsed.liveClasses) ? parsed.liveClasses : [];
        parsed.liveClassAttendance = Array.isArray(parsed.liveClassAttendance) ? parsed.liveClassAttendance : [];
        parsed.liveClassChatMessages = Array.isArray(parsed.liveClassChatMessages) ? parsed.liveClassChatMessages : [];
        parsed.liveClassMutes = Array.isArray(parsed.liveClassMutes) ? parsed.liveClassMutes : [];
        parsed.liveClassPolls = Array.isArray(parsed.liveClassPolls) ? parsed.liveClassPolls : [];
        parsed.liveClassPollResponses = Array.isArray(parsed.liveClassPollResponses) ? parsed.liveClassPollResponses : [];
        parsed.recordedVideos = Array.isArray(parsed.recordedVideos) ? parsed.recordedVideos : [];
        return parsed;
      }
    } catch (err) {
      console.error('Failed to read local store file, starting empty:', err);
    }
    const empty = buildEmptyDatabase();
    this.persistLocal(empty);
    return empty;
  }

  async init(): Promise<void> {
    if (isAwsPostgresConfigured()) {
      try {
        const remoteDb = await loadDatabaseFromAwsPostgres(buildDefaultSettings());
        this.db = remoteDb;
        awsPostgresSyncer.seedSnapshot(remoteDb);
        this.mode = 'aws_postgres';
        this.connectionDetail = `Connected to AWS RDS PostgreSQL (${describeAwsPostgresEndpoint()}).`;
        console.log(`Adyansh Academy connected to AWS RDS PostgreSQL (${describeAwsPostgresEndpoint()}).`);
      } catch (err) {
        this.mode = 'aws_postgres_error';
        this.connectionDetail =
          err instanceof Error ? err.message : 'Unable to connect to AWS RDS PostgreSQL.';
        console.error('AWS RDS PostgreSQL connection failed:', this.connectionDetail);
      }
      this.purgeExpiredEnrollments();
      return;
    }

    if (!isSupabaseConfigured()) {
      this.mode = 'local_empty';
      this.connectionDetail =
        'AWS_DATABASE_URL (and Supabase fallback credentials) are not set. Running with a clean local store.';
      return;
    }

    try {
      const remoteDb = await loadDatabaseFromSupabase(buildDefaultSettings());
      this.db = remoteDb;
      supabaseSyncer.seedSnapshot(remoteDb);
      this.mode = 'supabase';
      this.connectionDetail = 'Connected to Supabase PostgreSQL (fallback).';
      console.log('Adyansh Academy connected to Supabase PostgreSQL (fallback).');
    } catch (err) {
      this.mode = 'supabase_error';
      this.connectionDetail = err instanceof Error ? err.message : 'Unable to connect to Supabase PostgreSQL.';
      console.error('Supabase connection failed:', this.connectionDetail);
    }
    this.purgeExpiredEnrollments();
  }

  setPersistDisabled(disabled: boolean): void {
    this.persistDisabled = disabled;
  }

  private persistLocal(data: PlatformDatabase): void {
    if (this.persistDisabled) return;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.error('Failed to persist local store file:', err);
    }
  }

  read(): PlatformDatabase {
    return this.db;
  }

  save(): void {
    if (this.persistDisabled) return;
    if (this.mode === 'aws_postgres') {
      awsPostgresSyncer.enqueue(this.db);
    } else if (this.mode === 'supabase') {
      supabaseSyncer.enqueue(this.db);
    } else {
      this.persistLocal(this.db);
    }
  }

  async saveNow(): Promise<{ ok: boolean; error?: string }> {
    if (this.persistDisabled) return { ok: true };
    if (
      (this.mode === 'aws_postgres_error' && isAwsPostgresConfigured()) ||
      (this.mode === 'supabase_error' && isSupabaseConfigured())
    ) {
      const pendingBackup = this.db;
      await this.init();
      if (this.mode === 'aws_postgres_error' || this.mode === 'supabase_error') {
        this.db = pendingBackup;
      }
    }
    if (this.mode === 'aws_postgres') {
      return awsPostgresSyncer.flushNow(this.db);
    }
    if (this.mode === 'supabase') {
      return supabaseSyncer.flushNow(this.db);
    }
    this.persistLocal(this.db);
    if (this.mode === 'aws_postgres_error') {
      return {
        ok: false,
        error: `Not saved to AWS RDS PostgreSQL: ${this.connectionDetail}`,
      };
    }
    if (this.mode === 'supabase_error') {
      return {
        ok: false,
        error: `Not saved to Supabase: ${this.connectionDetail}`,
      };
    }
    return { ok: true };
  }

  async reconnectDatabase(): Promise<ReturnType<PlatformStore['getStorageStatus']>> {
    await this.init();
    return this.getStorageStatus();
  }

  async reconnectSupabase(): Promise<ReturnType<PlatformStore['getStorageStatus']>> {
    return this.reconnectDatabase();
  }

  async forceSyncDatabase(): Promise<{
    ok: boolean;
    error?: string;
    tableErrors: Record<string, string>;
    database: ReturnType<PlatformStore['getStorageStatus']>;
  }> {
    if (this.mode === 'aws_postgres') {
      const res = await awsPostgresSyncer.forceFullPush(this.db);
      return {
        ...res,
        database: this.getStorageStatus(),
      };
    }
    if (this.mode === 'supabase') {
      const res = await supabaseSyncer.forceFullPush(this.db);
      return {
        ...res,
        database: this.getStorageStatus(),
      };
    }
    return {
      ok: false,
      error: this.connectionDetail || 'PostgreSQL database is not currently connected.',
      tableErrors: { _client: this.connectionDetail || 'PostgreSQL database is not currently connected.' },
      database: this.getStorageStatus(),
    };
  }

  async forceSyncSupabase(): Promise<{
    ok: boolean;
    error?: string;
    tableErrors: Record<string, string>;
    database: ReturnType<PlatformStore['getStorageStatus']>;
  }> {
    return this.forceSyncDatabase();
  }

  async getDatabaseDiagnostics(): Promise<{
    database: ReturnType<PlatformStore['getStorageStatus']>;
    tables: Array<{
      table: string;
      inMemory: number;
      inSupabase: number | null;
      syncError?: string;
      readError?: string;
      inSync: boolean;
    }>;
  }> {
    const db = this.db;
    const memoryCounts: Record<string, number> = {
      admins: db.admin ? 1 : 0,
      students: db.students.length,
      courses: db.courses.length,
      course_enrollments: db.enrollments.length,
      subjects: db.subjects.length,
      chapters: db.chapters.length,
      mcq_sets: db.mcqSets.length,
      questions: db.questions.length,
      coupons: (db.coupons || []).length,
      payment_orders: db.payments.length,
      payment_verification_logs: db.payments.reduce((n, p) => n + (p.logs?.length || 0), 0),
      telegram_communities: db.communities.length,
      announcements: db.announcements.length,
      support_tickets: db.supportTickets.length,
      notifications: db.notifications.length,
      admin_audit_logs: db.auditLogs.length,
      platform_settings: 1,
      categories: (db.categories || []).length,
      subcategories: (db.subcategories || []).length,
      teachers: (db.teachers || []).length,
      study_materials: (db.studyMaterials || []).length,
      live_classes: (db.liveClasses || []).length,
      live_class_attendance: (db.liveClassAttendance || []).length,
      live_class_chat_messages: (db.liveClassChatMessages || []).length,
      live_class_mutes: (db.liveClassMutes || []).length,
      live_class_polls: (db.liveClassPolls || []).length,
      live_class_poll_responses: (db.liveClassPollResponses || []).length,
      recorded_videos: (db.recordedVideos || []).length,
    };
    const { counts: remoteCounts, errors: readErrors } =
      this.mode === 'aws_postgres'
        ? await fetchAwsPostgresTableCounts()
        : this.mode === 'supabase'
          ? await fetchSupabaseTableCounts()
          : { counts: {}, errors: {} };
    const tableErrors =
      this.mode === 'aws_postgres'
        ? awsPostgresSyncer.lastTableErrors || {}
        : supabaseSyncer.lastTableErrors || {};
    const tables = Object.entries(memoryCounts).map(([table, inMemory]) => {
      const inRemote = remoteCounts[table] ?? null;
      return {
        table,
        inMemory,
        inSupabase: inRemote,
        syncError: tableErrors[table] || undefined,
        readError: readErrors[table] || undefined,
        inSync: inRemote !== null && inRemote === inMemory && !tableErrors[table],
      };
    });
    return { database: this.getStorageStatus(), tables };
  }

  getStorageStatus(): {
    mode: StorageMode;
    provider: 'aws_postgres' | 'supabase' | 'local';
    awsPostgresConfigured: boolean;
    supabaseConfigured: boolean;
    connected: boolean;
    keyRole: string;
    detail: string;
    lastSyncError?: string;
    lastTableErrors?: Record<string, string>;
  } {
    const awsConfigured = isAwsPostgresConfigured();
    const isAws = this.mode === 'aws_postgres' || this.mode === 'aws_postgres_error';
    const activeSyncer = isAws ? awsPostgresSyncer : supabaseSyncer;
    const tableErrorKeys = Object.keys(activeSyncer.lastTableErrors || {});
    return {
      mode: this.mode,
      provider: isAws ? 'aws_postgres' : this.mode === 'local_empty' ? 'local' : 'supabase',
      awsPostgresConfigured: awsConfigured,
      supabaseConfigured: isSupabaseConfigured(),
      connected: this.mode === 'aws_postgres' || this.mode === 'supabase',
      keyRole: isAws ? 'aws_rds_pool' : detectSupabaseKeyRole(),
      detail: this.connectionDetail,
      lastSyncError: activeSyncer.lastError || undefined,
      lastTableErrors: tableErrorKeys.length > 0 ? { ...activeSyncer.lastTableErrors } : undefined,
    };
  }

  addAudit(adminName: string, action: string, entityType: string, entityId: string, details: string): void {
    this.db.auditLogs.unshift({
      id: uid('aud'),
      adminName,
      action,
      entityType,
      entityId,
      details,
      createdAt: new Date().toISOString(),
    });
    if (this.db.auditLogs.length > 500) {
      this.db.auditLogs.length = 500;
    }
  }

  hasActiveEnrollment(studentId: string, courseId: string): boolean {
    const course = this.db.courses.find((c) => c.id === courseId);
    if (!course) return false;
    if (course.isFree) return true;
    const now = Date.now();
    return this.db.enrollments.some(
      (e) =>
        e.studentId === studentId &&
        e.courseId === courseId &&
        e.status === 'active' &&
        new Date(e.expiresAt).getTime() > now,
    );
  }

  /**
   * Automatically expires overdue course enrollments and deletes that student's
   * practice attempts/scores and live exam sessions/results for the expired course.
   */
  purgeExpiredEnrollments(targetStudentId?: string): number {
    const now = Date.now();
    let purgedCount = 0;

    for (const enr of this.db.enrollments) {
      if (targetStudentId && enr.studentId !== targetStudentId) continue;
      if (enr.status !== 'active') continue;
      if (new Date(enr.expiresAt).getTime() > now) continue;

      enr.status = 'expired';
      purgedCount += 1;

      const course = this.db.courses.find((c) => c.id === enr.courseId);
      const subjectIds = new Set(
        this.db.subjects.filter((s) => s.courseId === enr.courseId).map((s) => s.id),
      );
      const chapterIds = new Set(
        this.db.chapters.filter((ch) => subjectIds.has(ch.subjectId)).map((ch) => ch.id),
      );
      const mcqSetIds = new Set(
        this.db.mcqSets.filter((m) => chapterIds.has(m.chapterId)).map((m) => m.id),
      );

      const beforePractice = this.db.practiceAttempts.length;
      this.db.practiceAttempts = this.db.practiceAttempts.filter(
        (a) => !(a.studentId === enr.studentId && mcqSetIds.has(a.mcqSetId)),
      );
      const removedPractice = beforePractice - this.db.practiceAttempts.length;

      this.addAudit(
        'System',
        'Course Validity Expired — Scores Purged',
        'enrollment',
        enr.id,
        `${course?.name || enr.courseId} expired: removed ${removedPractice} practice attempt(s).`,
      );
    }

    if (purgedCount > 0) {
      this.save();
    }
    return purgedCount;
  }
}

export const store = new PlatformStore();
