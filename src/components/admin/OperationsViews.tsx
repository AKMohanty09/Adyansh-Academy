import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  ImagePlus,
  Moon,
  Palette,
  RefreshCw,
  Search,
  Send,
  Sun,
  Trash2,
  Upload,
  Users,
  Webhook,
  X,
  AlertCircle,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { uploadImageFileToDatabase } from '../../utils/mediaUpload';
import { ActionSpinner } from '../ActionLoaderViewport';
import type {
  AdminAuditLog,
  Announcement,
  AnnouncementRecipientScope,
  Course,
  CourseEnrollment,
  NotificationRecord,
  PlatformSettings,
  PublicBrandInfo,
  Student,
  SupportTicket,
} from '../../shared/types';
import { countAudienceVariants, describeAnnouncementAudience } from '../../utils/announcementTargeting';
import { DEFAULT_MCQ_PUBLISH_TEMPLATE } from '../../utils/mcqNotification';
import { MathText } from '../MathText';
import { BrandLogo } from '../BrandLogo';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import {
  DateTimePicker,
  formatDisplayDateTime,
  formatLocalDateTimeFromDate,
} from '../DateTimePickers';

interface AdminAnnouncementRow extends Announcement {
  courseName?: string;
  audienceLabel?: string;
  targetStudentName?: string;
  sentCount?: number;
}

interface AnnouncementPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

interface AnnouncementCounts {
  all: number;
  scheduled: number;
  sent: number;
  failed: number;
  totalDelivered: number;
}

interface AdminStudentRow extends Student {
  enrollments?: CourseEnrollment[];
}

const ANNOUNCEMENTS_PAGE_SIZE = 10;

function toLocalDatetimeValue(date: Date): string {
  return formatLocalDateTimeFromDate(date);
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

// ---- Announcements & Bot Notifications ----
export function AnnouncementsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [items, setItems] = useState<AdminAnnouncementRow[]>([]);
  const [pagination, setPagination] = useState<AnnouncementPagination>({
    page: 1,
    limit: ANNOUNCEMENTS_PAGE_SIZE,
    total: 0,
    totalPages: 1,
    hasNext: false,
    hasPrev: false,
  });
  const [counts, setCounts] = useState<AnnouncementCounts>({
    all: 0,
    scheduled: 0,
    sent: 0,
    failed: 0,
    totalDelivered: 0,
  });
  const [courses, setCourses] = useState<Course[]>([]);
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [linkedGroups, setLinkedGroups] = useState<Array<{ courseId: string; groupName: string; botIsAdmin: boolean }>>([]);

  // Composer state
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [recipientScope, setRecipientScope] = useState<AnnouncementRecipientScope>('course_students');
  const [courseId, setCourseId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'now' | 'schedule'>('now');
  const [scheduledFor, setScheduledFor] = useState(() => toLocalDatetimeValue(new Date(Date.now() + 3600_000)));
  const [uploadingImage, setUploadingImage] = useState(false);

  // History filter / search / pagination state
  const [historyFilter, setHistoryFilter] = useState<'all' | 'scheduled' | 'sent' | 'failed'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  // UI state
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [selectedRow, setSelectedRow] = useState<AdminAnnouncementRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 260);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadDirectory = useCallback(async () => {
    const [c, s] = await Promise.all([
      adminApi.get<{ courses: Course[] }>('/api/admin/curriculum'),
      adminApi.get<{ students: AdminStudentRow[] }>('/api/admin/students'),
    ]);
    setCourses(c.courses);
    setStudents(s.students);
    setCourseId((prev) => prev || (c.courses[0]?.id ?? ''));
    setStudentId((prev) => prev || (s.students[0]?.id ?? ''));
  }, []);

  const loadAnnouncements = useCallback(
    async (opts?: { page?: number; status?: string; search?: string; silent?: boolean }) => {
      const targetPage = opts?.page ?? page;
      const targetStatus = opts?.status ?? historyFilter;
      const targetSearch = opts?.search ?? debouncedSearch;
      if (!opts?.silent) setListLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: String(ANNOUNCEMENTS_PAGE_SIZE),
          status: targetStatus,
        });
        if (targetSearch) params.set('search', targetSearch);
        const res = await adminApi.get<{
          announcements: AdminAnnouncementRow[];
          pagination?: AnnouncementPagination;
          counts?: AnnouncementCounts;
          linkedGroups?: Array<{ courseId: string; groupName: string; botIsAdmin: boolean }>;
        }>(`/api/admin/announcements?${params.toString()}`);
        setItems(res.announcements || []);
        if (res.pagination) {
          setPagination(res.pagination);
          if (res.pagination.page !== targetPage) {
            setPage(res.pagination.page);
          }
        }
        if (res.counts) {
          setCounts(res.counts);
        }
        if (res.linkedGroups) {
          setLinkedGroups(res.linkedGroups);
        }
      } finally {
        setListLoading(false);
      }
    },
    [page, historyFilter, debouncedSearch],
  );

  useEffect(() => {
    Promise.all([loadDirectory(), loadAnnouncements({ page: 1, silent: true })])
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  useEffect(() => {
    if (loading) return;
    loadAnnouncements().catch(() => {});
  }, [page, historyFilter, debouncedSearch]);

  const allEnrollments = useMemo(
    () => students.flatMap((st) => st.enrollments || []),
    [students],
  );

  const audienceCounts = useMemo(
    () => countAudienceVariants({ students, enrollments: allEnrollments, courses }),
    [students, allEnrollments, courses],
  );

  const linkedGroupByCourseId = useMemo(
    () => new Map(linkedGroups.map((g) => [g.courseId, g])),
    [linkedGroups],
  );
  const selectedLinkedGroup = courseId ? linkedGroupByCourseId.get(courseId) : undefined;

  const targetCount = useMemo(() => {
    if (recipientScope === 'course_group') {
      return selectedLinkedGroup ? 1 : 0;
    }
    if (recipientScope === 'single_student') {
      const target = students.find((s) => s.id === studentId);
      return target && target.status === 'active' ? 1 : 0;
    }
    if (recipientScope === 'course_students') {
      return courseId ? audienceCounts.byCourseId[courseId] || 0 : 0;
    }
    if (recipientScope === 'not_enrolled_students') return audienceCounts.notEnrolledCount;
    if (recipientScope === 'enrolled_any_students') return audienceCounts.enrolledAnyCount;
    return audienceCounts.allActiveCount;
  }, [recipientScope, selectedLinkedGroup, studentId, courseId, students, audienceCounts]);

  const previewAudienceLabel = useMemo(() => {
    const courseName = courses.find((c) => c.id === courseId)?.name;
    const studentName = students.find((s) => s.id === studentId)?.name;
    return describeAnnouncementAudience({
      recipientScope,
      courseName,
      groupName: selectedLinkedGroup?.groupName,
      studentName,
    });
  }, [recipientScope, courseId, selectedLinkedGroup, studentId, courses, students]);

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please pick a PNG, JPG, or WebP image file.');
      return;
    }
    setUploadingImage(true);
    try {
      const uploaded = await uploadImageFileToDatabase(file, {
        category: 'announcement',
        maxWidth: 1024,
        maxHeight: 1024,
        quality: 0.82,
      });
      setImageUrl(uploaded.url);
      toast.success('Image saved to database & attached to announcement.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload image to database.');
    } finally {
      setUploadingImage(false);
    }
  };

  const resetComposer = () => {
    setTitle('');
    setBody('');
    setImageUrl('');
  };

  const duplicateIntoComposer = (ann: AdminAnnouncementRow) => {
    setTitle(ann.title);
    setBody(ann.body);
    setImageUrl(ann.imageUrl || '');
    if (ann.recipientScope) setRecipientScope(ann.recipientScope);
    if (ann.courseId) setCourseId(ann.courseId);
    if (ann.targetStudentId) setStudentId(ann.targetStudentId);
    setDeliveryMode('now');
    setSelectedRow(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info('Loaded announcement into composer.');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if ((recipientScope === 'course_students' || recipientScope === 'course_group') && !courseId) {
      toast.error('Please select a course first.');
      return;
    }
    if (recipientScope === 'course_group' && deliveryMode === 'now' && !selectedLinkedGroup) {
      toast.error('This course does not have an enabled Telegram group linked yet.');
      return;
    }
    if (recipientScope === 'single_student' && !studentId) {
      toast.error('Please select a student first.');
      return;
    }
    if (deliveryMode === 'schedule' && !scheduledFor) {
      toast.error('Please choose a schedule date and time.');
      return;
    }
    setSending(true);
    try {
      const res = await adminApi.post<{
        scheduled?: boolean;
        estimatedRecipients?: number;
        delivery?: { attempted: number; sent: number; failed: number; errors: string[] };
      }>('/api/admin/announcements', {
        title: title.trim(),
        body: body.trim(),
        imageUrl: imageUrl.trim() || undefined,
        recipientScope,
        deliveryMode,
        scheduledFor: deliveryMode === 'schedule' ? new Date(scheduledFor).toISOString() : undefined,
        courseId: recipientScope === 'course_students' || recipientScope === 'course_group' ? courseId : undefined,
        studentId: recipientScope === 'single_student' ? studentId : undefined,
      });
      resetComposer();
      if (res.scheduled) {
        const unit = recipientScope === 'course_group' ? 'Telegram group' : 'student chat(s)';
        toast.success(`Scheduled for ${formatDisplayDateTime(scheduledFor)} (~${res.estimatedRecipients ?? targetCount} ${unit}).`);
      } else if (res.delivery) {
        const unit = recipientScope === 'course_group' ? 'Telegram group' : 'student chat(s)';
        toast.success(`Sent via Telegram bot to ${res.delivery.sent} of ${res.delivery.attempted} ${unit}.`);
        if (res.delivery.failed > 0 && res.delivery.errors.length > 0) {
          toast.error(`Delivery failed for ${res.delivery.failed}: ${res.delivery.errors.join(' · ')}`);
        }
      } else {
        toast.success('Announcement processed.');
      }
      setPage(1);
      await loadAnnouncements({ page: 1 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send announcement.');
    } finally {
      setSending(false);
    }
  };

  const sendScheduledNow = async (ann: AdminAnnouncementRow) => {
    setBusyId(ann.id);
    try {
      const res = await adminApi.post<{
        delivery?: { attempted: number; sent: number; failed: number; errors: string[] };
      }>(`/api/admin/announcements/${ann.id}/send-now`, {});
      if (res.delivery) {
        toast.success(`Dispatched "${ann.title}" to ${res.delivery.sent}/${res.delivery.attempted} student chat(s).`);
        if (res.delivery.failed > 0 && res.delivery.errors.length > 0) {
          toast.error(`Partial failure: ${res.delivery.errors.join(' · ')}`);
        }
      } else {
        toast.success(`Dispatched "${ann.title}".`);
      }
      setSelectedRow(null);
      await loadAnnouncements();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not dispatch announcement.');
    } finally {
      setBusyId('');
    }
  };

  const deleteAnnouncement = async (ann: AdminAnnouncementRow) => {
    setBusyId(ann.id);
    try {
      await adminApi.del(`/api/admin/announcements/${ann.id}`);
      toast.info(`Removed "${ann.title}".`);
      setConfirmDeleteId('');
      setSelectedRow(null);
      const nextPage = items.length === 1 && page > 1 ? page - 1 : page;
      setPage(nextPage);
      await loadAnnouncements({ page: nextPage });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete announcement.');
    } finally {
      setBusyId('');
    }
  };

  const rangeStart = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const rangeEnd = Math.min(pagination.total, pagination.page * pagination.limit);
  const pageNumbers = useMemo(
    () => buildPageNumbers(pagination.page, pagination.totalPages),
    [pagination.page, pagination.totalPages],
  );

  return (
    <div className="space-y-6">
      {/* Compact Institutional Summary Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 dark:border-outline-variant rounded-[14px] bg-white dark:bg-surface-container divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-outline-variant overflow-hidden">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Total Announcements</p>
          <p className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-on-surface tabular-nums">
            {counts.all}
          </p>
        </div>
        <div className="px-5 py-4 border-l border-slate-200 dark:border-outline-variant lg:border-l-0">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Scheduled Queue</p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {counts.scheduled}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Delivered Broadcasts</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {counts.sent}
          </p>
        </div>
        <div className="px-5 py-4 border-l border-slate-200 dark:border-outline-variant lg:border-l-0">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Messages Reached</p>
          <p className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-on-surface tabular-nums">
            {counts.totalDelivered.toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Top Split: Composer + Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={submit}
          className="lg:col-span-7 p-5 sm:p-6 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-outline-variant">
            <div className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 dark:bg-surface-high">
              <button
                type="button"
                onClick={() => setDeliveryMode('now')}
                className={`inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer whitespace-nowrap ${
                  deliveryMode === 'now'
                    ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                    : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
                }`}
              >
                <Send className="w-3.5 h-3.5" /> Send Now
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeliveryMode('schedule');
                  if (!scheduledFor) {
                    setScheduledFor(toLocalDatetimeValue(new Date(Date.now() + 3600_000)));
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer whitespace-nowrap ${
                  deliveryMode === 'schedule'
                    ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                    : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
                }`}
              >
                <Clock className="w-3.5 h-3.5" /> Schedule
              </button>
            </div>

            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-on-surface-variant tabular-nums">
              <Users className="w-3.5 h-3.5 text-[var(--brand-text)]" />
              <span>
                {recipientScope === 'course_group'
                  ? selectedLinkedGroup
                    ? `Group: ${selectedLinkedGroup.groupName}`
                    : 'No Telegram group linked'
                  : `${targetCount} active student ${targetCount === 1 ? 'chat' : 'chats'} matched`}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Target Audience
              </label>
              <CustomSelect
                size="md"
                value={recipientScope}
                onChange={(val) => setRecipientScope(val as AnnouncementRecipientScope)}
                options={[
                  {
                    value: 'course_group',
                    label: 'Course Telegram Group',
                    sublabel: 'Post directly inside the course’s linked Telegram group',
                  },
                  {
                    value: 'course_students',
                    label: 'Enrolled in Specific Course',
                    sublabel: 'Direct bot message to students holding active access',
                  },
                  {
                    value: 'single_student',
                    label: 'Single Student (1-to-1)',
                    sublabel: 'Private direct message to one student',
                  },
                  {
                    value: 'not_enrolled_students',
                    label: `Not Enrolled in Any Course (${audienceCounts.notEnrolledCount})`,
                    sublabel: 'Registered active students with zero course enrollments',
                  },
                  {
                    value: 'enrolled_any_students',
                    label: `Enrolled in Any Course (${audienceCounts.enrolledAnyCount})`,
                    sublabel: 'Students actively enrolled in at least one course',
                  },
                  {
                    value: 'all_students',
                    label: `All Active Students (${audienceCounts.allActiveCount})`,
                    sublabel: 'Every active student registered with your bot',
                  },
                ]}
                ariaLabel="Target audience variant"
              />
            </div>

            {(recipientScope === 'course_students' || recipientScope === 'course_group') && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Select Course
                </label>
                <CustomSelect
                  size="md"
                  value={courseId}
                  onChange={setCourseId}
                  options={
                    courses.length === 0
                      ? [{ value: '', label: 'No courses available', disabled: true }]
                      : courses.map((c) => {
                          const grp = linkedGroupByCourseId.get(c.id);
                          return {
                            value: c.id,
                            label: c.name,
                            sublabel:
                              recipientScope === 'course_group'
                                ? grp
                                  ? `Group: ${grp.groupName}`
                                  : 'No group linked'
                                : `${audienceCounts.byCourseId[c.id] || 0} active student(s)`,
                          };
                        })
                  }
                  searchable
                  searchPlaceholder="Search courses..."
                  placeholder="Select course"
                  ariaLabel="Target course"
                />
              </div>
            )}

            {recipientScope === 'single_student' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Select Student
                </label>
                <CustomSelect
                  size="md"
                  value={studentId}
                  onChange={setStudentId}
                  options={
                    students.length === 0
                      ? [{ value: '', label: 'No students registered', disabled: true }]
                      : students.map((s) => ({
                          value: s.id,
                          label: s.name,
                          sublabel: `${s.telegramUsername ? `@${s.telegramUsername.replace(/^@/, '')}` : `ID: ${s.telegramId}`}${s.status !== 'active' ? ' · Blocked' : ''}`,
                        }))
                  }
                  searchable
                  searchPlaceholder="Search students..."
                  placeholder="Select student"
                  ariaLabel="Target student"
                />
              </div>
            )}

            {deliveryMode === 'schedule' && (
              <div className={recipientScope === 'course_students' || recipientScope === 'course_group' || recipientScope === 'single_student' ? 'sm:col-span-2' : ''}>
                <label
                  htmlFor="ann-schedule-dt"
                  className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5"
                >
                  Schedule Date &amp; Time
                </label>
                <DateTimePicker
                  id="ann-schedule-dt"
                  required
                  value={scheduledFor}
                  onChange={setScheduledFor}
                  placeholder="Pick schedule date & time"
                  ariaLabel="Announcement schedule date and time"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="ann-title"
                className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant"
              >
                Announcement Title
              </label>
              <span className="text-[11px] text-slate-400 dark:text-outline tabular-nums">
                {title.length} / 160
              </span>
            </div>
            <input
              id="ann-title"
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Weekend Scholarship Test Open or Live Class Update"
              className="w-full h-10 px-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="ann-body"
                className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant"
              >
                Message Content
              </label>
              <span className="text-[11px] text-slate-400 dark:text-outline tabular-nums">
                {body.length} / 3000
              </span>
            </div>
            <textarea
              id="ann-body"
              required
              rows={5}
              maxLength={3000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write the personal Telegram bot message students will receive..."
              className="w-full p-3.5 text-sm leading-relaxed rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>

          <div className="p-4 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                Attachment Image (optional)
              </span>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[9px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-medium cursor-pointer transition-colors">
                  {uploadingImage ? (
                    <ActionSpinner size="xs" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  <span>{uploadingImage ? 'Uploading...' : imageUrl ? 'Replace Image' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingImage}
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
            {imageUrl ? (
              <div className="flex items-center gap-3">
                <img
                  src={imageUrl}
                  alt="Announcement attachment preview"
                  referrerPolicy="no-referrer"
                  className="w-24 h-16 object-cover rounded-[8px] border border-slate-200 dark:border-outline-variant shrink-0"
                />
                <p className="text-xs text-slate-500 dark:text-outline leading-relaxed">
                  Sent as a crisp photo with caption directly in each recipient&apos;s Telegram chat.
                </p>
              </div>
            ) : (
              <input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Or paste a valid https:// image URL (PNG, JPG, or WebP)"
                className="w-full h-9 px-3 text-xs rounded-[9px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {(title || body || imageUrl) ? (
              <button
                type="button"
                onClick={resetComposer}
                className="h-10 px-4 rounded-[12px] border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer"
              >
                Clear Draft
              </button>
            ) : (
              <span className="text-xs text-slate-400 dark:text-outline">
                Ready to deliver via Telegram bot
              </span>
            )}
            <button
              type="submit"
              disabled={sending || uploadingImage}
              className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-75 disabled:cursor-wait text-[var(--brand-on-primary)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {sending ? (
                <ActionSpinner size="sm" />
              ) : deliveryMode === 'schedule' ? (
                <Calendar className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>
                {sending
                  ? deliveryMode === 'schedule'
                    ? 'Scheduling...'
                    : 'Sending...'
                  : deliveryMode === 'schedule'
                    ? 'Schedule Announcement'
                    : 'Send Announcement Now'}
              </span>
            </button>
          </div>
        </form>

        {/* Right Column: Live Student Message Preview */}
        <aside className="lg:col-span-5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-100 dark:border-outline-variant">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface">
              <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-outline" />
              <span>Recipient Preview</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-outline">
              {deliveryMode === 'schedule' ? 'Scheduled delivery' : 'Instant delivery'}
            </span>
          </div>

          <div className="p-5 bg-slate-50/70 dark:bg-surface-lowest">
            <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="Preview banner"
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover border-b border-slate-100 dark:border-outline-variant"
                />
              )}
              <div className="p-4 space-y-2">
                <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface leading-snug">
                  {title.trim() || 'Announcement title appears here'}
                </p>
                <p className="text-xs text-slate-600 dark:text-on-surface-variant whitespace-pre-wrap leading-relaxed min-h-[72px]">
                  {body.trim() || 'As you compose your announcement, this preview shows exactly how students will read it inside their Telegram bot chat.'}
                </p>
                <div className="pt-2 border-t border-slate-100 dark:border-outline-variant/80 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-outline tabular-nums">
                  <span className="truncate">{previewAudienceLabel}</span>
                  <span className="shrink-0">
                    {deliveryMode === 'schedule' && scheduledFor
                      ? formatDisplayDateTime(scheduledFor)
                      : 'Now'}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-outline-variant/70 flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-outline">
              <span>Estimated reach</span>
              <span className="font-semibold text-slate-900 dark:text-on-surface tabular-nums">
                {recipientScope === 'course_group'
                  ? selectedLinkedGroup
                    ? '1 Telegram group'
                    : 'Not linked'
                  : `${targetCount} ${targetCount === 1 ? 'student' : 'students'}`}
              </span>
            </div>
          </div>
        </aside>
      </div>

      {/* Full-Width Broadcast Queue & History Ledger (10 Items Per Page) */}
      <section className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
        {/* Toolbar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-outline-variant flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-on-surface">
              Broadcast Queue &amp; Delivery History
            </h3>
            <p className="text-xs text-slate-500 dark:text-outline tabular-nums">
              {pagination.total === 0
                ? 'No matching announcements'
                : `Showing ${rangeStart}–${rangeEnd} of ${pagination.total} announcements · 10 per page`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search */}
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search title, message, audience..."
                aria-label="Search announcements"
                className="w-full h-9 pl-8 pr-7 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-on-surface cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Segmented Status Filter */}
            <div className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 dark:bg-surface-high text-xs overflow-x-auto max-w-full">
              {([
                ['all', `All (${counts.all})`],
                ['scheduled', `Scheduled (${counts.scheduled})`],
                ['sent', `Delivered (${counts.sent})`],
                ['failed', `Failed (${counts.failed})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setHistoryFilter(key);
                    setPage(1);
                    setConfirmDeleteId('');
                  }}
                  className={`px-2.5 h-7 rounded-[7px] font-medium transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                    historyFilter === key
                      ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                      : 'text-slate-600 dark:text-on-surface-variant hover:text-slate-900 dark:hover:text-on-surface'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => loadAnnouncements()}
              disabled={listLoading}
              aria-label="Refresh announcements"
              className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-lowest hover:bg-slate-50 dark:hover:bg-surface-high text-slate-600 dark:text-on-surface-variant text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${listLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Table / List Body */}
        {loading && items.length === 0 ? (
          <div className="p-5">
            <AppPreloader variant="admin_announcements" fullScreen={false} message="Loading announcements..." />
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface">
              {debouncedSearch
                ? 'No announcements match your search'
                : historyFilter === 'scheduled'
                  ? 'No scheduled announcements in the queue'
                  : historyFilter === 'failed'
                    ? 'No failed announcements'
                    : 'No announcements sent yet'}
            </p>
            <p className="text-xs text-slate-500 dark:text-outline">
              {debouncedSearch
                ? 'Try clearing your search or switching the status tab above.'
                : 'Use the composer above to publish or schedule your first Telegram announcement.'}
            </p>
            {(debouncedSearch || historyFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                  setHistoryFilter('all');
                  setPage(1);
                }}
                className="mt-2 h-8 px-3.5 rounded-[9px] border border-slate-300 dark:border-outline-variant text-xs font-medium text-slate-700 dark:text-on-surface hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest/70 text-[11px] font-semibold text-slate-500 dark:text-outline">
                  <th className="py-3 pl-5 pr-3">Announcement</th>
                  <th className="py-3 px-3 whitespace-nowrap">Audience</th>
                  <th className="py-3 px-3 whitespace-nowrap">Status</th>
                  <th className="py-3 px-3 whitespace-nowrap text-right">Reach</th>
                  <th className="py-3 px-3 whitespace-nowrap">Schedule / Sent</th>
                  <th className="py-3 pl-3 pr-5 whitespace-nowrap text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-outline-variant/80 text-xs">
                {items.map((a) => {
                  const isScheduled = a.status === 'scheduled';
                  const isFailed = a.status === 'failed';
                  const audienceLabel =
                    a.audienceLabel ||
                    a.courseName ||
                    describeAnnouncementAudience({
                      recipientScope: a.recipientScope,
                      studentName: a.targetStudentName,
                    });
                  const timestamp = isScheduled && a.scheduledFor
                    ? new Date(a.scheduledFor).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : new Date(a.sentAt || a.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                  const isConfirmingDelete = confirmDeleteId === a.id;

                  return (
                    <tr
                      key={a.id}
                      className="group hover:bg-slate-50/80 dark:hover:bg-surface-high/40 transition-colors"
                    >
                      <td className="py-3.5 pl-5 pr-3 max-w-[340px]">
                        <button
                          type="button"
                          onClick={() => setSelectedRow(a)}
                          className="flex items-start gap-3 text-left w-full cursor-pointer"
                        >
                          {a.imageUrl && (
                            <img
                              src={a.imageUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-11 h-11 rounded-[8px] object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="font-display font-semibold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)] transition-colors">
                              {a.title}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-outline line-clamp-1 mt-0.5">
                              {a.body}
                            </p>
                            {a.error && (
                              <p className="text-[11px] text-red-600 dark:text-red-400 truncate mt-0.5">
                                {a.error}
                              </p>
                            )}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 text-slate-600 dark:text-on-surface-variant whitespace-nowrap max-w-[180px] truncate">
                        {audienceLabel}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 font-semibold ${
                            isScheduled
                              ? 'text-amber-700 dark:text-amber-400'
                              : isFailed
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {isScheduled ? (
                            <Clock className="w-3.5 h-3.5" />
                          ) : isFailed ? (
                            <AlertCircle className="w-3.5 h-3.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          {isScheduled ? 'Scheduled' : isFailed ? 'Failed' : 'Delivered'}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums font-medium text-slate-700 dark:text-on-surface-variant whitespace-nowrap">
                        {isScheduled
                          ? `~${a.attemptedCount ?? a.recipientCount}`
                          : `${a.sentCount ?? a.recipientCount}/${a.attemptedCount ?? a.recipientCount}`}
                      </td>
                      <td className="py-3.5 px-3 text-[11px] tabular-nums text-slate-500 dark:text-outline whitespace-nowrap">
                        {timestamp}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {(isScheduled || isFailed) && (
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => sendScheduledNow(a)}
                              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-[11px] font-semibold cursor-pointer"
                            >
                              <Send className="w-3 h-3" />
                              {busyId === a.id ? 'Sending...' : 'Send Now'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => duplicateIntoComposer(a)}
                            title="Load into composer"
                            aria-label={`Duplicate ${a.title}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedRow(a)}
                            title="View full announcement"
                            aria-label={`View ${a.title}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === a.id}
                                onClick={() => deleteAnnouncement(a)}
                                className="h-8 px-2.5 rounded-[8px] bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {busyId === a.id ? '...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId('')}
                                className="h-8 px-2 rounded-[8px] border border-slate-200 dark:border-outline-variant text-[11px] text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => setConfirmDeleteId(a.id)}
                              title="Delete announcement"
                              aria-label={`Delete announcement ${a.title}`}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-outline hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/60 cursor-pointer disabled:opacity-60"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer (Always clear for multi-page navigation) */}
        {pagination.total > 0 && (
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-outline tabular-nums">
              Page <span className="font-semibold text-slate-900 dark:text-on-surface">{pagination.page}</span> of{' '}
              <span className="font-semibold text-slate-900 dark:text-on-surface">{pagination.totalPages}</span>
              {' · '}
              {rangeStart}–{rangeEnd} of {pagination.total}
            </p>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={!pagination.hasPrev || listLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-medium text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>

              {pageNumbers.map((num, idx) =>
                num === 'ellipsis' ? (
                  <span key={`e-${idx}`} className="px-1.5 text-xs text-slate-400">
                    …
                  </span>
                ) : (
                  <button
                    key={num}
                    type="button"
                    disabled={listLoading}
                    onClick={() => setPage(num)}
                    aria-current={num === pagination.page ? 'page' : undefined}
                    className={`min-w-[32px] h-8 px-2 rounded-[8px] text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      num === pagination.page
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                        : 'border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                    }`}
                  >
                    {num}
                  </button>
                ),
              )}

              <button
                type="button"
                disabled={!pagination.hasNext || listLoading}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                aria-label="Next page"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-medium text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Detail Inspector Modal */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/45 dark:bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-label="Announcement details"
          onClick={() => setSelectedRow(null)}
        >
          <div
            className="w-full max-w-lg rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-[0_24px_60px_-14px_rgba(2,16,26,0.35)] dark:shadow-[0_28px_68px_-14px_rgba(0,0,0,0.85)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-outline-variant">
              <div className="min-w-0">
                <h4 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  {selectedRow.title}
                </h4>
                <p className="text-xs text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                  {selectedRow.status === 'scheduled'
                    ? 'Scheduled'
                    : selectedRow.status === 'failed'
                      ? 'Failed'
                      : 'Delivered'}
                  {' · '}
                  {selectedRow.audienceLabel ||
                    selectedRow.courseName ||
                    describeAnnouncementAudience({
                      recipientScope: selectedRow.recipientScope,
                      studentName: selectedRow.targetStudentName,
                    })}
                  {' · '}
                  {selectedRow.status === 'scheduled'
                    ? `~${selectedRow.attemptedCount ?? selectedRow.recipientCount} targeted`
                    : `${selectedRow.sentCount ?? selectedRow.recipientCount}/${selectedRow.attemptedCount ?? selectedRow.recipientCount} delivered`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                aria-label="Close details"
                className="p-1.5 rounded-[8px] text-slate-400 hover:text-slate-800 dark:hover:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[65vh] overflow-y-auto">
              {selectedRow.imageUrl && (
                <img
                  src={selectedRow.imageUrl}
                  alt={selectedRow.title}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-60 object-cover rounded-[10px] border border-slate-200 dark:border-outline-variant"
                />
              )}
              <p className="text-sm text-slate-700 dark:text-on-surface-variant whitespace-pre-wrap leading-relaxed">
                {selectedRow.body}
              </p>
              {selectedRow.error && (
                <div className="p-3 rounded-[10px] border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 text-xs text-red-700 dark:text-red-400">
                  {selectedRow.error}
                </div>
              )}
              <p className="text-[11px] tabular-nums text-slate-400 dark:text-outline">
                {selectedRow.status === 'scheduled' && selectedRow.scheduledFor
                  ? `Scheduled for: ${new Date(selectedRow.scheduledFor).toLocaleString('en-IN')}`
                  : `Sent at: ${new Date(selectedRow.sentAt || selectedRow.createdAt).toLocaleString('en-IN')}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest">
              <button
                type="button"
                disabled={busyId === selectedRow.id}
                onClick={() => deleteAnnouncement(selectedRow)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[9px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => duplicateIntoComposer(selectedRow)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[9px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-medium cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Load in Composer
                </button>
                {(selectedRow.status === 'scheduled' || selectedRow.status === 'failed') && (
                  <button
                    type="button"
                    disabled={busyId === selectedRow.id}
                    onClick={() => sendScheduledNow(selectedRow)}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[9px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" /> Send Now
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Help & Support ----
export function SupportView({ refreshSignal }: { refreshSignal: number }) {
  const [tickets, setTickets] = useState<Array<SupportTicket & { studentName: string; courseName?: string }>>([]);
  const [activeId, setActiveId] = useState('');
  const [reply, setReply] = useState('');
  const [nextStatus, setNextStatus] = useState<SupportTicket['status']>('awaiting_student');

  const load = async () => {
    const res = await adminApi.get<{ tickets: Array<SupportTicket & { studentName: string; courseName?: string }> }>('/api/admin/support');
    setTickets(res.tickets);
    if (!activeId && res.tickets.length > 0) setActiveId(res.tickets[0].id);
  };

  useEffect(() => {
    load().catch(() => {});
  }, [refreshSignal]);

  const active = tickets.find((t) => t.id === activeId);

  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!active || !reply.trim()) return;
    await adminApi.post(`/api/admin/support/${active.id}/reply`, { body: reply.trim(), status: nextStatus });
    setReply('');
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {tickets.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveId(t.id)}
              className={`w-full text-left p-4 transition-colors duration-[120ms] ${activeId === t.id ? 'bg-[var(--brand-soft)]' : 'hover:bg-slate-50 dark:hover:bg-surface-high/60'}`}
            >
              <p className="text-[11px] text-slate-500">{t.ticketNumber} · {t.category} · {t.status.replace('_', ' ')}</p>
              <p className="text-sm font-medium mt-0.5 truncate">{t.subject}</p>
              <p className="text-xs text-slate-500 mt-0.5">{t.studentName}</p>
            </button>
          ))}
        </div>

        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          {active ? (
            <>
              <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
                <p className="text-xs text-slate-500">{active.ticketNumber} · {active.studentName} · {active.category}</p>
                <h3 className="font-display text-base font-semibold mt-0.5">{active.subject}</h3>
              </div>
              <div className="space-y-3 max-h-80 overflow-y-auto">
                {active.messages.map((m) => (
                  <div key={m.id} className={`p-3 rounded-[12px] text-sm ${m.senderType === 'admin' ? 'bg-[var(--brand-soft)] border border-[var(--brand-border)] ml-6' : 'bg-slate-100 dark:bg-surface-high mr-6'}`}>
                    <p className="text-[11px] font-medium text-slate-500 mb-1">
                      {m.senderName} · {new Date(m.createdAt).toLocaleString('en-IN')}
                    </p>
                    <p>{m.body}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={sendReply} className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <textarea required rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Type your reply to the student..." className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <div className="flex items-center justify-between gap-3">
                  <CustomSelect
                    size="sm"
                    value={nextStatus}
                    onChange={(val) => setNextStatus(val as SupportTicket['status'])}
                    options={[
                      { value: 'awaiting_student', label: 'Awaiting Student' },
                      { value: 'in_progress', label: 'In Progress' },
                      { value: 'resolved', label: 'Resolved' },
                      { value: 'closed', label: 'Closed' },
                    ]}
                    ariaLabel="Ticket status"
                    className="w-44"
                  />
                  <button type="submit" className="h-9 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold">
                    Send Reply
                  </button>
                </div>
              </form>
            </>
          ) : (
            <p className="text-sm text-slate-500">Select a ticket to view its conversation.</p>
          )}
        </section>
      </div>
    </div>
  );
}

// ---- Question Performance Analytics ----
export function QuestionAnalyticsView({ onEditSet }: { onEditSet: (setId: string) => void }) {
  const [rows, setRows] = useState<Array<{
    questionId: string; questionText: string; topicTag: string; difficulty: string; courseName: string; mcqSetTitle: string; mcqSetId: string; version: number;
    totalAttempts: number; correct: number; incorrect: number; unanswered: number; correctPct: number; incorrectPct: number; needsReview: boolean;
  }>>([]);
  const [diffFilter, setDiffFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminApi
      .get<{ questionAnalytics: typeof rows }>('/api/admin/analytics/questions')
      .then((r) => setRows(r.questionAnalytics))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const visible = rows.filter((r) => diffFilter === 'all' || r.difficulty === diffFilter);

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <CustomSelect
          size="sm"
          value={diffFilter}
          onChange={setDiffFilter}
          options={[
            { value: 'all', label: 'All Difficulties' },
            { value: 'easy', label: 'Easy' },
            { value: 'medium', label: 'Medium' },
            { value: 'hard', label: 'Hard' },
          ]}
          ariaLabel="Filter by difficulty"
          className="w-44"
          align="right"
        />
      </div>
      {loading && rows.length === 0 ? (
        <AppPreloader variant="admin_analytics_table" fullScreen={false} message="Loading question analytics..." />
      ) : (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Question</th>
                <th className="text-left px-3 py-3">Topic</th>
                <th className="text-right px-3 py-3">Attempts</th>
                <th className="text-right px-3 py-3">Correct %</th>
                <th className="text-right px-3 py-3">Incorrect %</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visible.map((q) => (
                <tr key={q.questionId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 max-w-md">
                    <div className="line-clamp-2"><MathText text={q.questionText} /></div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{q.courseName} · {q.mcqSetTitle} · v{q.version}</p>
                  </td>
                  <td className="px-3 py-3">{q.topicTag} · {q.difficulty}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{q.totalAttempts}</td>
                  <td className={`px-3 py-3 text-right tabular-nums font-semibold ${q.needsReview ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {q.correctPct}%
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{q.incorrectPct}%</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" onClick={() => onEditSet(q.mcqSetId)} className="font-semibold text-[var(--brand-text)] hover:underline">
                      Inspect Set
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}

// ---- Notifications Log ----
export function NotificationsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    adminApi
      .get<{ notifications: NotificationRecord[] }>('/api/admin/notifications')
      .then((r) => setItems(r.notifications))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  return (
    <div className="space-y-6">
      {loading && items.length === 0 ? (
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading notifications..." />
      ) : (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((n) => (
          <div key={n.id} className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">{n.title}</p>
              <p className="text-xs text-slate-500 mt-0.5">{n.body}</p>
            </div>
            <span className="text-xs font-medium capitalize text-slate-600 dark:text-slate-300 shrink-0">
              {n.channel.replace('_', ' ')} · {n.status}
            </span>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}

// ---- Settings, Bot Settings, Profile ----
const BRAND_COLOR_PRESETS = [
  { name: 'Amber Gold', hex: '#F5A623', dotClass: 'bg-[#F5A623]' },
  { name: 'Warm Honey', hex: '#FFC880', dotClass: 'bg-[#FFC880]' },
  { name: 'Slate Blue', hex: '#AFC9EA', dotClass: 'bg-[#AFC9EA]' },
  { name: 'Coral Rose', hex: '#FF98B1', dotClass: 'bg-[#FF98B1]' },
  { name: 'Mint Emerald', hex: '#047857', dotClass: 'bg-emerald-700' },
  { name: 'Royal Blue', hex: '#1d4ed8', dotClass: 'bg-blue-700' },
  { name: 'Crimson', hex: '#be123c', dotClass: 'bg-rose-700' },
  { name: 'Deep Navy', hex: '#1D2C37', dotClass: 'bg-[#1D2C37]' },
] as const;

export function SettingsView({
  mode,
  onBrandUpdated,
  refreshSignal = 0,
}: {
  mode: 'bot_settings' | 'settings' | 'profile';
  onBrandUpdated?: (brand: Partial<PublicBrandInfo>) => void;
  refreshSignal?: number;
}) {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [bot, setBot] = useState<{
    configured: boolean;
    webhookSecretConfigured?: boolean;
    username: string;
    baseUrl?: string;
    webhookUrl: string;
    miniAppUrl: string;
  } | null>(null);
  const [database, setDatabase] = useState<{
    mode: 'aws_postgres' | 'supabase' | 'local_empty' | 'aws_postgres_error' | 'supabase_error';
    provider?: 'aws_postgres' | 'supabase' | 'local';
    awsPostgresConfigured?: boolean;
    supabaseConfigured: boolean;
    connected: boolean;
    keyRole?: string;
    detail: string;
    lastSyncError?: string;
  } | null>(null);
  const [reconnectingDb, setReconnectingDb] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [profile, setProfile] = useState<{ name: string; email: string; role: string; avatarUrl: string } | null>(null);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [registeringWebhook, setRegisteringWebhook] = useState(false);
  const [razorpayStatus, setRazorpayStatus] = useState<{
    configured: boolean;
    keyIdPresent: boolean;
    keySecretPresent: boolean;
    webhookSecretPresent: boolean;
    mode: 'live' | 'test' | 'unconfigured';
  } | null>(null);
  const [uploadingLogoMode, setUploadingLogoMode] = useState<'light' | 'dark' | null>(null);
  const [webhookInfo, setWebhookInfo] = useState<{
    ok: boolean;
    url?: string;
    pendingUpdateCount?: number;
    lastErrorMessage?: string;
    detail?: string;
  } | null>(null);

  const loadSettings = (silentMetaOnly = false) => {
    adminApi
      .get<{
        settings: PlatformSettings;
        razorpayStatus?: typeof razorpayStatus;
        bot: typeof bot;
        database?: typeof database;
        auditLogs: AdminAuditLog[];
        adminProfile: typeof profile;
      }>('/api/admin/settings')
      .then((res) => {
        if (!silentMetaOnly) {
          setSettings(res.settings);
        } else {
          setSettings((prev) => prev ?? res.settings);
        }
        if (res.razorpayStatus) setRazorpayStatus(res.razorpayStatus);
        setBot(res.bot);
        if (res.database) setDatabase(res.database);
        setAuditLogs(res.auditLogs);
        setProfile(res.adminProfile);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadSettings(false);
  }, []);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadSettings(true);
    }
  }, [refreshSignal]);

  if (!settings) return <AppPreloader variant="admin_settings" fullScreen={false} message="Loading settings..." />;

  const copyValue = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      toast.info('Copied to clipboard.');
      window.setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      toast.error('Unable to copy automatically — please select and copy the text.');
    }
  };

  const lightLogoValue = settings.logoUrlLight ?? settings.logoUrl ?? '';
  const darkLogoValue = settings.logoUrlDark ?? '';

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const mergedIdentity = {
      ownerName: (settings.businessIdentity?.ownerName ?? 'Arman Kumar Mohanty').trim(),
      supportEmail: (settings.businessIdentity?.supportEmail ?? settings.supportContact ?? 'support@adyansh.academy').trim(),
      supportPhone: (settings.businessIdentity?.supportPhone ?? '+91 98765 43210').trim(),
      businessAddress: (settings.businessIdentity?.businessAddress ?? 'Bhubaneswar, Odisha, India — 751024').trim(),
      supportAvailability: (settings.businessIdentity?.supportAvailability ?? 'Monday to Saturday, 9:00 AM – 7:00 PM IST').trim(),
    };
    const nextLightLogo = (settings.logoUrlLight ?? '').trim();
    const nextDarkLogo = (settings.logoUrlDark ?? '').trim();
    const payload: PlatformSettings = {
      ...settings,
      logoUrlLight: nextLightLogo,
      logoUrlDark: nextDarkLogo,
      logoUrl: nextLightLogo || nextDarkLogo,
      supportContact: mergedIdentity.supportEmail,
      businessIdentity: mergedIdentity,
    };
    try {
      const res = await adminApi.patch<{ settings: PlatformSettings }>('/api/admin/settings', payload);
      const updated = res.settings || payload;
      setSettings(updated);
      onBrandUpdated?.({
        platformName: updated.platformName,
        logoUrl: updated.logoUrl,
        logoUrlLight: updated.logoUrlLight ?? '',
        logoUrlDark: updated.logoUrlDark ?? '',
        brandColor: updated.brandColor,
        themeMode: updated.themeMode,
        brandTagline: updated.brandTagline,
        botUsername: updated.telegramBotUsername.replace(/^@/, ''),
        supportBotUrl: updated.supportBotUrl || '',
        supportContact: updated.supportContact || mergedIdentity.supportEmail,
        businessIdentity: updated.businessIdentity || mergedIdentity,
      });
      toast.success('Branding, business identity & platform settings saved.');
      loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  };

  const updateBusinessIdentity = (patch: Partial<NonNullable<PlatformSettings['businessIdentity']>>) => {
    const current = {
      ownerName: settings.businessIdentity?.ownerName ?? 'Arman Kumar Mohanty',
      supportEmail: settings.businessIdentity?.supportEmail ?? (settings.supportContact?.includes('@') ? settings.supportContact : 'support@adyansh.academy'),
      supportPhone: settings.businessIdentity?.supportPhone ?? '+91 98765 43210',
      businessAddress: settings.businessIdentity?.businessAddress ?? 'Bhubaneswar, Odisha, India — 751024',
      supportAvailability: settings.businessIdentity?.supportAvailability ?? 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
    };
    const next = { ...current, ...patch };
    setSettings({
      ...settings,
      businessIdentity: next,
      supportContact: next.supportEmail,
    });
  };

  const handleLogoFileUpload = async (mode: 'light' | 'dark', e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !settings) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select a PNG, JPG, or WebP image file for your logo.');
      return;
    }
    setUploadingLogoMode(mode);
    try {
      const uploaded = await uploadImageFileToDatabase(file, {
        category: 'brand_logo',
        maxWidth: 256,
        maxHeight: 256,
        outputMime: 'image/png', // keeps transparency and ensures crisp PDF logo embedding
      });
      setSettings((prev) => {
        if (!prev) return prev;
        const nextLight = mode === 'light' ? uploaded.url : (prev.logoUrlLight ?? prev.logoUrl ?? '');
        const nextDark = mode === 'dark' ? uploaded.url : (prev.logoUrlDark ?? '');
        return {
          ...prev,
          logoUrlLight: nextLight,
          logoUrlDark: nextDark,
          logoUrl: nextLight || nextDark,
        };
      });
      toast.success(
        `${mode === 'light' ? 'Light Mode' : 'Dark Mode'} logo saved to database — click "Save Platform Settings" below to apply everywhere.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload logo to database.');
    } finally {
      setUploadingLogoMode(null);
    }
  };

  const rotatePassword = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await adminApi.post('/api/admin/profile/password', { currentPassword: curPw, newPassword: newPw });
      setCurPw('');
      setNewPw('');
      toast.success('Administrator password updated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Password change failed.');
    }
  };

  const effectiveBaseUrl = (settings.miniAppUrl || bot?.baseUrl || window.location.origin)
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/miniapp$/i, '');
  const webhookUrl = `${effectiveBaseUrl}/api/telegram/webhook`;
  const miniAppUrl = `${effectiveBaseUrl}/miniapp`;
  const curlSnippet = `curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" -H "Content-Type: application/json" -d '{"url":"${webhookUrl}","secret_token":"<TELEGRAM_WEBHOOK_SECRET>","allowed_updates":["message","callback_query","chat_member","my_chat_member"]}'`;

  const registerWebhook = async () => {
    setRegisteringWebhook(true);
    try {
      const res = await adminApi.post<{ ok: boolean; webhookUrl: string; menuButtonUpdated: boolean; detail?: string }>(
        '/api/admin/telegram/register-webhook',
        { baseUrl: effectiveBaseUrl },
      );
      toast.success(
        res.menuButtonUpdated
          ? `Webhook and Telegram Menu Button registered for ${res.webhookUrl}.`
          : `Webhook registered for ${res.webhookUrl}.`,
      );
      loadSettings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Webhook registration failed.');
    } finally {
      setRegisteringWebhook(false);
    }
  };

  const checkWebhookStatus = async () => {
    try {
      const info = await adminApi.get<typeof webhookInfo>('/api/admin/telegram/webhook-info');
      setWebhookInfo(info);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to check webhook info.');
    }
  };

  if (mode === 'bot_settings') {
    return (
      <div className="space-y-6">
        {/^https?:\/\/(localhost|127\.0\.0\.1|ais-dev-)/i.test(effectiveBaseUrl) && (
          <div className="p-4 rounded-[12px] bg-amber-50 dark:bg-primary/10 border border-amber-200 dark:border-primary/30 text-xs text-amber-900 dark:text-primary space-y-1">
            <p className="font-semibold">Private Preview URL Detected — Action Needed for Mini App Launch</p>
            <p>
              <span className="font-semibold">{effectiveBaseUrl}</span> requires Google Sign-In, so Telegram buttons currently reply in-chat instead of trapping students on a login screen. Once you publish the app, paste your public <span className="font-semibold">https://</span> URL (e.g. <span className="font-semibold">ais-pre-...</span> or your custom domain) below, save, and click <strong>Register Webhook &amp; Menu Button</strong>.
            </p>
          </div>
        )}
        <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-xs text-slate-500">Bot API Token Status</p>
            <p className={`font-semibold mt-0.5 ${bot?.configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
              {bot?.configured ? 'Configured via server secret' : 'Awaiting TELEGRAM_BOT_TOKEN'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Webhook Secret Header</p>
            <p className={`font-semibold mt-0.5 ${bot?.webhookSecretConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
              {bot?.webhookSecretConfigured ? 'Protected (HMAC token set)' : 'Optional secret unset'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Bot Handle</p>
            <p className="font-medium mt-0.5">@{settings.telegramBotUsername.replace(/^@/, '')}</p>
          </div>

          <div className="md:col-span-3 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            {[
              { key: 'webhook', label: 'Telegram Webhook Endpoint', value: webhookUrl },
              { key: 'miniapp', label: 'Telegram Mini App URL (BotFather Menu Button)', value: miniAppUrl },
            ].map((item) => (
              <div key={item.key} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-slate-500">{item.label}</p>
                  <p className="text-xs font-medium mt-0.5 break-all">{item.value}</p>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue(item.key, item.value)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 self-start sm:self-center"
                >
                  {copiedKey === item.key ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === item.key ? 'Copied' : 'Copy'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={saveSettings} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Bot Username (without @)</label>
              <input value={settings.telegramBotUsername} onChange={(e) => setSettings({ ...settings, telegramBotUsername: e.target.value.replace(/^@/, '') })} className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Base App URL (no trailing /miniapp)</label>
              <input
                value={settings.miniAppUrl}
                onChange={(e) => setSettings({ ...settings, miniAppUrl: e.target.value })}
                placeholder={window.location.origin}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="h-9 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold">
              Save Bot Settings
            </button>
            <button
              type="button"
              disabled={registeringWebhook}
              onClick={registerWebhook}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[12px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold disabled:opacity-60"
            >
              <Webhook className="w-3.5 h-3.5" />
              {registeringWebhook ? 'Registering...' : 'Register Webhook & Menu Button'}
            </button>
            <button
              type="button"
              onClick={checkWebhookStatus}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Check Live Webhook
            </button>
          </div>

          {webhookInfo && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
              {webhookInfo.ok ? (
                <>
                  <p><span className="text-slate-500">Registered URL:</span> <span className="font-medium break-all">{webhookInfo.url || '(none)'}</span></p>
                  <p><span className="text-slate-500">Pending updates:</span> <span className="tabular-nums font-medium">{webhookInfo.pendingUpdateCount ?? 0}</span></p>
                  {webhookInfo.lastErrorMessage && (
                    <p className="text-red-700 dark:text-red-400">Last Telegram error: {webhookInfo.lastErrorMessage}</p>
                  )}
                </>
              ) : (
                <p className="text-amber-700 dark:text-amber-400">{webhookInfo.detail || 'Could not retrieve webhook info.'}</p>
              )}
            </div>
          )}
        </form>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold">Manual Registration Command (curl)</h3>
            <button
              type="button"
              onClick={() => copyValue('curl', curlSnippet)}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {copiedKey === 'curl' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'curl' ? 'Copied' : 'Copy Command'}
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
            {curlSnippet}
          </pre>
        </div>
      </div>
    );
  }

  if (mode === 'profile') {
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="flex items-center gap-4">
          <img
            src={profile?.avatarUrl || '/src/assets/images/admin_avatar_1797940113430.jpg'}
            alt={profile?.name || 'Admin'}
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-slate-800"
          />
          <div>
            <h2 className="font-display text-xl font-bold">{profile?.name}</h2>
            <p className="text-sm text-slate-500">{profile?.email} · {profile?.role}</p>
          </div>
        </div>
        <form onSubmit={rotatePassword} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="font-display text-sm font-semibold">Change Administrator Password</h3>
          <input type="password" required placeholder="Current password" value={curPw} onChange={(e) => setCurPw(e.target.value)} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          <input type="password" required placeholder="New password (min 8 characters)" value={newPw} onChange={(e) => setNewPw(e.target.value)} className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          <button type="submit" className="h-9 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold">
            Update Password
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {database && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <div className="space-y-0.5 min-w-0">
            <p className="text-xs text-slate-500">
              Database Connection
              {database.provider === 'aws_postgres'
                ? ' · AWS RDS PostgreSQL'
                : database.keyRole
                  ? ` · Key Role: ${database.keyRole}`
                  : ''}
            </p>
            <p
              className={`font-semibold ${
                database.connected
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : database.mode === 'aws_postgres_error' || database.mode === 'supabase_error'
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {database.connected
                ? database.mode === 'aws_postgres'
                  ? 'AWS RDS PostgreSQL Connected'
                  : 'Supabase PostgreSQL Connected (Fallback)'
                : database.mode === 'aws_postgres_error'
                  ? 'AWS RDS PostgreSQL Connection Error'
                  : database.mode === 'supabase_error'
                    ? 'Supabase Connection Error'
                    : 'Empty Local Store (awaiting AWS_DATABASE_URL or Supabase config)'}
            </p>
            <p className="text-xs text-slate-500 break-words">{database.lastSyncError || database.detail}</p>
            {(database.keyRole === 'anon' || database.keyRole?.startsWith('publishable')) && (
              <p className="text-xs font-medium text-red-700 dark:text-red-400">
                Warning: You configured an anon/publishable key. Replace SUPABASE_SERVICE_ROLE_KEY with the service_role (secret) key from Supabase API settings.
              </p>
            )}
            {database.keyRole?.startsWith('unknown') && (
              <p className="text-xs font-medium text-red-700 dark:text-red-400">
                Warning: SUPABASE_SERVICE_ROLE_KEY is not in a valid Supabase key format. Paste the exact &quot;service_role&quot; JWT or &quot;sb_secret_...&quot; key from Supabase Project Settings → API Keys into AI Studio Secrets.
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={reconnectingDb}
            onClick={async () => {
              setReconnectingDb(true);
              try {
                const res = await adminApi.post<{ database?: typeof database }>('/api/admin/database/reconnect', {});
                if (res.database) setDatabase(res.database);
                if (res.database?.connected) {
                  toast.success(
                    res.database.mode === 'aws_postgres'
                      ? 'Reconnected to AWS RDS PostgreSQL.'
                      : 'Reconnected to PostgreSQL.',
                  );
                } else {
                  toast.error(res.database?.detail || 'Still unable to connect to database.');
                }
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Reconnect failed.');
              } finally {
                setReconnectingDb(false);
              }
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0 self-start sm:self-center disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reconnectingDb ? 'animate-spin' : ''}`} />
            {reconnectingDb ? 'Connecting...' : 'Reconnect Database'}
          </button>
        </div>
      )}
      <form onSubmit={saveSettings} className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-6">
        <div className="space-y-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-[var(--brand-text)]" />
            <h3 className="font-display text-sm font-semibold">Brand Identity &amp; Complete App Theme</h3>
          </div>
          <p className="text-xs text-slate-500">
            Your App Name, Light &amp; Dark Logos, Brand Color, and Default Theme apply across the Admin Console, Student Mini App, Telegram Bot messages, and Enrollment Receipts (PDF).
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Light Mode Logo Card */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Light Mode Logo</p>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Headers, PDFs &amp; Checkout</span>
              </div>

              <div className="flex items-center gap-3.5">
                <BrandLogo
                  name={settings.platformName}
                  logoUrl={settings.logoUrl}
                  logoUrlLight={lightLogoValue}
                  logoUrlDark={darkLogoValue}
                  forceTheme="light"
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer transition-colors">
                      {uploadingLogoMode === 'light' ? (
                        <ActionSpinner size="xs" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {uploadingLogoMode === 'light' ? 'Uploading...' : 'Upload Light Logo'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingLogoMode !== null}
                        onChange={(e) => handleLogoFileUpload('light', e)}
                        className="hidden"
                      />
                    </label>
                    {lightLogoValue && (
                      <button
                        type="button"
                        onClick={() =>
                          setSettings({
                            ...settings,
                            logoUrlLight: '',
                            logoUrl: darkLogoValue,
                          })
                        }
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">Shown on light surfaces &amp; white-paper PDFs. Dark artwork works best.</p>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Or paste Light Logo HTTPS URL
                </label>
                <input
                  value={
                    lightLogoValue.startsWith('data:') || lightLogoValue.startsWith('/api/media/')
                      ? ''
                      : lightLogoValue
                  }
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      logoUrlLight: e.target.value,
                      logoUrl: e.target.value || darkLogoValue,
                    })
                  }
                  placeholder={
                    lightLogoValue.startsWith('/api/media/')
                      ? 'Stored in database (paste URL to replace)'
                      : lightLogoValue.startsWith('data:')
                        ? 'Uploaded image active (paste URL to replace)'
                        : 'https://example.com/logo-light.png'
                  }
                  className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            {/* Dark Mode Logo Card */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Moon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Dark Mode Logo</p>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Dark headers &amp; login panel</span>
              </div>

              <div className="flex items-center gap-3.5">
                <BrandLogo
                  name={settings.platformName}
                  logoUrl={settings.logoUrl}
                  logoUrlLight={lightLogoValue}
                  logoUrlDark={darkLogoValue}
                  forceTheme="dark"
                  size="lg"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer transition-colors">
                      {uploadingLogoMode === 'dark' ? (
                        <ActionSpinner size="xs" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {uploadingLogoMode === 'dark' ? 'Uploading...' : 'Upload Dark Logo'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingLogoMode !== null}
                        onChange={(e) => handleLogoFileUpload('dark', e)}
                        className="hidden"
                      />
                    </label>
                    {darkLogoValue && (
                      <button
                        type="button"
                        onClick={() =>
                          setSettings({
                            ...settings,
                            logoUrlDark: '',
                            logoUrl: lightLogoValue,
                          })
                        }
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">Shown in Dark Mode. Falls back to Light Logo if left blank.</p>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Or paste Dark Logo HTTPS URL
                </label>
                <input
                  value={
                    darkLogoValue.startsWith('data:') || darkLogoValue.startsWith('/api/media/')
                      ? ''
                      : darkLogoValue
                  }
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      logoUrlDark: e.target.value,
                      logoUrl: lightLogoValue || e.target.value,
                    })
                  }
                  placeholder={
                    darkLogoValue.startsWith('/api/media/')
                      ? 'Stored in database (paste URL to replace)'
                      : darkLogoValue.startsWith('data:')
                        ? 'Uploaded image active (paste URL to replace)'
                        : 'https://example.com/logo-dark.png'
                  }
                  className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start pt-1">
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">App / Brand Name</label>
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={settings.platformName}
                  onChange={(e) => setSettings({ ...settings, platformName: e.target.value })}
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Brand Tagline (PDFs &amp; Login Page)</label>
                <input
                  maxLength={120}
                  value={settings.brandTagline || ''}
                  onChange={(e) => setSettings({ ...settings, brandTagline: e.target.value })}
                  placeholder="Official Learning & Practice Portal"
                  className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="lg:col-span-6 space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium">Primary Brand Color</label>
                <div className="flex flex-wrap items-center gap-2">
                  {BRAND_COLOR_PRESETS.map((preset) => {
                    const selected = settings.brandColor.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => setSettings({ ...settings, brandColor: preset.hex })}
                        className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                          selected
                            ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full border border-black/15 ${preset.dotClass}`} />
                        {preset.name}
                      </button>
                    );
                  })}
                  <label className="inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs tabular-nums font-medium cursor-pointer">
                    <input
                      type="color"
                      aria-label="Custom brand color"
                      value={/^#[0-9a-f]{6}$/i.test(settings.brandColor) ? settings.brandColor : '#F5A623'}
                      onChange={(e) => setSettings({ ...settings, brandColor: e.target.value })}
                      className="w-5 h-5 border-0 bg-transparent p-0 cursor-pointer"
                    />
                    {settings.brandColor}
                  </label>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium">Default App Theme Mode</label>
                <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {([
                    ['system', 'Follow System'],
                    ['light', 'Light Mode'],
                    ['dark', 'Dark Mode'],
                  ] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSettings({ ...settings, themeMode: val })}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        (settings.themeMode || 'system') === val
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--brand-text)]" />
            <h3 className="font-display text-sm font-semibold">Business Owner Identity &amp; Support Contact (Individual)</h3>
          </div>
          <p className="text-xs text-slate-500">
            Single source of truth for your legal owner name (use your exact full legal name from KYC documents), support email, phone number, address, and support hours. Changes update the Global Footer, all dedicated public pages (About Us, Contact Us, Terms, Privacy, No Refund Policy, Delivery), PDF receipts, and Telegram bot support automatically.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Legal Owner Full Name (KYC)</label>
              <input
                required
                minLength={2}
                maxLength={120}
                value={settings.businessIdentity?.ownerName ?? 'Arman Kumar Mohanty'}
                onChange={(e) => updateBusinessIdentity({ ownerName: e.target.value })}
                placeholder="Full legal name from KYC documents"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Official Support Email (Used Everywhere)</label>
              <input
                required
                type="email"
                maxLength={120}
                value={settings.businessIdentity?.supportEmail ?? (settings.supportContact?.includes('@') ? settings.supportContact : 'support@adyansh.academy')}
                onChange={(e) => updateBusinessIdentity({ supportEmail: e.target.value })}
                placeholder="support@adyansh.academy"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Customer Support Phone</label>
              <input
                required
                minLength={6}
                maxLength={40}
                value={settings.businessIdentity?.supportPhone ?? '+91 98765 43210'}
                onChange={(e) => updateBusinessIdentity({ supportPhone: e.target.value })}
                placeholder="+91 XXXXX XXXXX"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Customer Support Availability</label>
              <input
                required
                minLength={3}
                maxLength={160}
                value={settings.businessIdentity?.supportAvailability ?? 'Monday to Saturday, 9:00 AM – 7:00 PM IST'}
                onChange={(e) => updateBusinessIdentity({ supportAvailability: e.target.value })}
                placeholder="Monday to Saturday, 9:00 AM – 7:00 PM IST"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium mb-1">Business Address</label>
              <input
                required
                minLength={5}
                maxLength={300}
                value={settings.businessIdentity?.businessAddress ?? 'Bhubaneswar, Odisha, India — 751024'}
                onChange={(e) => updateBusinessIdentity({ businessAddress: e.target.value })}
                placeholder="Enter your business address"
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <p className="text-[11px] font-medium text-slate-500">
            Business Type: Individual
          </p>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Razorpay Checkout Gateway</h3>
              <p className="text-xs text-slate-500">
                API keys are read securely from server environment variables (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`).
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border whitespace-nowrap ${
                razorpayStatus?.configured
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                  : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
              }`}
            >
              {razorpayStatus?.configured
                ? `Connected (${razorpayStatus.mode === 'live' ? 'Live' : 'Test'})`
                : 'Keys Pending'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
              <label className="block text-xs font-medium mb-1">Checkout Tax Rate (%, optional)</label>
              <input
                type="number"
                min={0}
                max={50}
                step="0.01"
                value={settings.taxRatePercent ?? 0}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    taxRatePercent: Math.min(50, Math.max(0, Number(e.target.value) || 0)),
                  })
                }
                className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">Applied automatically on discounted course subtotal during checkout. Leave 0 if tax is not charged.</p>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5 flex flex-col justify-center">
              <div className="flex flex-wrap items-center gap-2">
                <span>Webhook endpoint:</span>
                <span className="font-medium text-slate-900 dark:text-slate-200 break-all">
                  {effectiveBaseUrl}/api/payments/razorpay/webhook
                </span>
                <button
                  type="button"
                  onClick={() => copyValue('rzp_webhook', `${effectiveBaseUrl}/api/payments/razorpay/webhook`)}
                  className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                >
                  {copiedKey === 'rzp_webhook' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p>Webhook secret: <span className="font-semibold">{razorpayStatus?.webhookSecretPresent ? 'Configured' : 'Not set'}</span></p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2"><label className="block text-xs font-medium mb-1">Customer Support Bot (Telegram Link or @username)</label><input value={settings.supportBotUrl || ''} onChange={(e) => setSettings({ ...settings, supportBotUrl: e.target.value })} placeholder="https://t.me/your_support_bot or @your_support_bot" className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
          <div className="md:col-span-2 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-medium">Default MCQ Publish Telegram Alert Template</label>
              <button
                type="button"
                onClick={() => setSettings({ ...settings, mcqPublishMessageTemplate: DEFAULT_MCQ_PUBLISH_TEMPLATE })}
                className="text-[11px] font-medium text-[var(--brand-text)] hover:underline"
              >
                Reset to Default
              </button>
            </div>
            <textarea
              rows={4}
              maxLength={1500}
              value={settings.mcqPublishMessageTemplate ?? DEFAULT_MCQ_PUBLISH_TEMPLATE}
              onChange={(e) => setSettings({ ...settings, mcqPublishMessageTemplate: e.target.value })}
              className="w-full p-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <p className="text-[11px] text-slate-500">
              Sent automatically to enrolled students&apos; Telegram bot chats when publishing a chapter MCQ set. Placeholders: <code>{'{studentName}'}</code>, <code>{'{courseName}'}</code>, <code>{'{chapterName}'}</code>, <code>{'{setTitle}'}</code>, <code>{'{questionCount}'}</code>, <code>{'{durationMinutes}'}</code>, <code>{'{marksPerCorrect}'}</code>, <code>{'{negativeMarking}'}</code>.
            </p>
          </div>
        </div>
        <button type="submit" className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold">
          Save Branding &amp; Platform Settings
        </button>
      </form>

      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h3 className="font-display text-sm font-semibold">Recent Security & Admin Audit Log</h3>
        <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto text-xs">
          {auditLogs.map((l) => (
            <div key={l.id} className="py-2 flex items-center justify-between gap-4">
              <span><strong>{l.action}</strong> — {l.details}</span>
              <span className="text-slate-500 whitespace-nowrap">{l.adminName} · {new Date(l.createdAt).toLocaleDateString('en-IN')}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
