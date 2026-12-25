import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  ImagePlus,
  Palette,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import type {
  AdminAuditLog,
  Announcement,
  AnnouncementRecipientScope,
  Course,
  CourseEnrollment,
  LeaderboardEntry,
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

interface AdminAnnouncementRow extends Announcement {
  courseName?: string;
  audienceLabel?: string;
  targetStudentName?: string;
  sentCount?: number;
}

interface AdminStudentRow extends Student {
  enrollments?: CourseEnrollment[];
}

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function resizeAnnouncementImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format. Please choose PNG, JPG, or WebP.'));
      img.onload = () => {
        const maxSide = 1024;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || 800) * scale));
        canvas.height = Math.max(1, Math.round((img.height || 600) * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable in this browser.'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let output = canvas.toDataURL('image/jpeg', 0.82);
        if (output.length > 450_000) {
          output = canvas.toDataURL('image/jpeg', 0.62);
        }
        if (output.length > 480_000) {
          return reject(new Error('Image is still too large after compression. Choose a smaller image.'));
        }
        resolve(output);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

// ---- Announcements & Bot Notifications ----
export function AnnouncementsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [items, setItems] = useState<AdminAnnouncementRow[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [recipientScope, setRecipientScope] = useState<AnnouncementRecipientScope>('course_students');
  const [courseId, setCourseId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'now' | 'schedule'>('now');
  const [scheduledFor, setScheduledFor] = useState(() => toLocalDatetimeValue(new Date(Date.now() + 3600_000)));
  const [historyFilter, setHistoryFilter] = useState<'all' | 'scheduled' | 'sent'>('all');
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [a, c, s] = await Promise.all([
      adminApi.get<{ announcements: AdminAnnouncementRow[] }>('/api/admin/announcements'),
      adminApi.get<{ courses: Course[] }>('/api/admin/curriculum'),
      adminApi.get<{ students: AdminStudentRow[] }>('/api/admin/students'),
    ]);
    setItems(a.announcements);
    setCourses(c.courses);
    setStudents(s.students);
    if (!courseId && c.courses.length > 0) setCourseId(c.courses[0].id);
    if (!studentId && s.students.length > 0) setStudentId(s.students[0].id);
  };

  useEffect(() => {
    load().catch(() => {}).finally(() => setLoading(false));
  }, [refreshSignal]);

  const allEnrollments = useMemo(
    () => students.flatMap((st) => st.enrollments || []),
    [students],
  );

  const audienceCounts = useMemo(
    () => countAudienceVariants({ students, enrollments: allEnrollments, courses }),
    [students, allEnrollments, courses],
  );

  const targetCount = useMemo(() => {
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
  }, [recipientScope, studentId, courseId, students, audienceCounts]);

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please pick a PNG, JPG, or WebP image file.');
      return;
    }
    try {
      const resized = await resizeAnnouncementImageToDataUrl(file);
      setImageUrl(resized);
      toast.success('Image attached to announcement.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (recipientScope === 'course_students' && !courseId) {
      toast.error('Please select a course first.');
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
        courseId: recipientScope === 'course_students' ? courseId : undefined,
        studentId: recipientScope === 'single_student' ? studentId : undefined,
      });
      setTitle('');
      setBody('');
      setImageUrl('');
      if (res.scheduled) {
        toast.success(`Scheduled for ${new Date(scheduledFor).toLocaleString('en-IN')} (~${res.estimatedRecipients ?? targetCount} student chat(s)).`);
      } else if (res.delivery) {
        toast.success(`Sent via Telegram bot to ${res.delivery.sent} of ${res.delivery.attempted} student chat(s).`);
        if (res.delivery.failed > 0 && res.delivery.errors.length > 0) {
          toast.error(`Delivery failed for ${res.delivery.failed}: ${res.delivery.errors.join(' · ')}`);
        }
      } else {
        toast.success('Announcement processed.');
      }
      await load();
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
      await load();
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
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete announcement.');
    } finally {
      setBusyId('');
    }
  };

  const filteredItems = useMemo(() => {
    if (historyFilter === 'scheduled') return items.filter((i) => i.status === 'scheduled');
    if (historyFilter === 'sent') return items.filter((i) => i.status !== 'scheduled');
    return items;
  }, [items, historyFilter]);

  const scheduledCount = items.filter((i) => i.status === 'scheduled').length;
  const sentHistoryCount = items.filter((i) => i.status !== 'scheduled').length;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight">Bot Announcements &amp; Scheduling</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Deliver private 1-to-1 Telegram bot messages (with optional image) immediately or on a schedule to any student audience segment.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={submit} className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setDeliveryMode('now')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  deliveryMode === 'now'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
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
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                  deliveryMode === 'schedule'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Clock className="w-3.5 h-3.5" /> Schedule
              </button>
            </div>
            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              <Users className="w-3.5 h-3.5 text-[var(--brand-text)]" />
              {targetCount} active student {targetCount === 1 ? 'chat' : 'chats'} matched
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Target Audience Variant</label>
              <CustomSelect
                size="sm"
                value={recipientScope}
                onChange={(val) => setRecipientScope(val as AnnouncementRecipientScope)}
                options={[
                  {
                    value: 'course_students',
                    label: 'Enrolled in Specific Course',
                    sublabel: 'Students holding active access to the chosen course',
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

            {recipientScope === 'course_students' && (
              <div>
                <label className="block text-xs font-medium mb-1">Select Course</label>
                <CustomSelect
                  size="sm"
                  value={courseId}
                  onChange={setCourseId}
                  options={
                    courses.length === 0
                      ? [{ value: '', label: 'No courses available', disabled: true }]
                      : courses.map((c) => ({
                          value: c.id,
                          label: c.name,
                          sublabel: `${audienceCounts.byCourseId[c.id] || 0} active student(s)`,
                        }))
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
                <label className="block text-xs font-medium mb-1">Select Student</label>
                <CustomSelect
                  size="sm"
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
              <div className={recipientScope === 'course_students' || recipientScope === 'single_student' ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-medium mb-1">Schedule Date &amp; Time</label>
                <div className="relative">
                  <input
                    type="datetime-local"
                    required
                    value={scheduledFor}
                    onChange={(e) => setScheduledFor(e.target.value)}
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Announcement Title</label>
            <input
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Weekend Scholarship Test Open or Special Offer"
              className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Message Content</label>
            <textarea
              required
              rows={4}
              maxLength={3000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write the personal Telegram bot message students will receive..."
              className="w-full p-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Optional Announcement Image
              </span>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  {imageUrl ? 'Change Image' : 'Attach Image'}
                  <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                </label>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium"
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
                  className="w-24 h-16 object-cover rounded-lg border border-slate-200 dark:border-slate-800"
                />
                <p className="text-xs text-slate-500">
                  Delivered as a crisp photo + caption directly inside each student&apos;s Telegram bot chat.
                </p>
              </div>
            ) : (
              <input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Or paste https:// image URL (PNG/JPG/WebP)"
                className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={sending}
            className="inline-flex items-center gap-2 h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold transition-colors duration-[120ms]"
          >
            {deliveryMode === 'schedule' ? <Calendar className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
            {sending
              ? deliveryMode === 'schedule'
                ? 'Scheduling...'
                : 'Sending...'
              : deliveryMode === 'schedule'
                ? 'Schedule Bot Announcement'
                : 'Send 1-to-1 via Telegram Bot'}
          </button>
        </form>

        <section className="lg:col-span-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold">Scheduled Queue &amp; Delivery Log</h3>
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
              {([
                ['all', `All (${items.length})`],
                ['scheduled', `Scheduled (${scheduledCount})`],
                ['sent', `Sent (${sentHistoryCount})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setHistoryFilter(key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    historyFilter === key
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading && items.length === 0 ? (
            <AppPreloader variant="admin_list" fullScreen={false} message="Loading announcements..." />
          ) : filteredItems.length === 0 ? (
            <p className="text-xs text-slate-500 p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
              {historyFilter === 'scheduled'
                ? 'No scheduled announcements waiting in the queue.'
                : 'No announcements in this view yet.'}
            </p>
          ) : (
            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-0.5">
              {filteredItems.map((a) => {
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
                  ? `Scheduled: ${new Date(a.scheduledFor).toLocaleString('en-IN')}`
                  : `Sent: ${new Date(a.sentAt || a.createdAt).toLocaleString('en-IN')}`;

                return (
                  <article key={a.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      <span
                        className={`font-semibold ${
                          isScheduled
                            ? 'text-amber-700 dark:text-amber-400'
                            : isFailed
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {isScheduled ? 'Scheduled' : isFailed ? 'Failed' : 'Delivered'}
                      </span>
                      {' · '}
                      {audienceLabel}
                      {' · '}
                      {isScheduled
                        ? `~${a.attemptedCount ?? a.recipientCount} targeted`
                        : `${a.sentCount ?? a.recipientCount}/${a.attemptedCount ?? a.recipientCount} delivered`}
                      {' · '}
                      {timestamp}
                    </p>
                    <div className="flex items-start gap-3">
                      {a.imageUrl && (
                        <img
                          src={a.imageUrl}
                          alt={a.title}
                          className="w-16 h-16 object-cover rounded-lg border border-slate-200 dark:border-slate-800 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <h4 className="font-display text-sm font-semibold">{a.title}</h4>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 whitespace-pre-wrap">{a.body}</p>
                        {a.error && <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{a.error}</p>}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      {(isScheduled || isFailed) && (
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => sendScheduledNow(a)}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold"
                        >
                          <Send className="w-3 h-3" />
                          {busyId === a.id ? 'Sending...' : 'Send Now'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => deleteAnnouncement(a)}
                        aria-label={`Delete announcement ${a.title}`}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:text-red-600 text-xs font-medium disabled:opacity-60"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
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
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight">Help & Support Inbox</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Replies sync directly to the student in Telegram and the Mini App.</p>
      </div>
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

// ---- Results & Analytics ----
export function ResultsAnalyticsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [results, setResults] = useState<Array<{
    examId: string; title: string; courseName: string; status: string; participants: number; avgPercentage: number; highestScore: number; maxMarks: number; leaderboard: LeaderboardEntry[];
  }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminApi
      .get<{ examResults: typeof results }>('/api/admin/analytics/results')
      .then((r) => setResults(r.examResults))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  const exportCsv = (exam: typeof results[number]) => {
    const lines = [
      'rank,student,score,max_marks,percentage,accuracy,time_seconds',
      ...exam.leaderboard.map((l) => `${l.rank},"${l.displayName}",${l.finalScore},${l.maxMarks},${l.percentage},${l.accuracy},${l.timeTakenSeconds}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exam.examId}-leaderboard.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight">Results & Leaderboards</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Backend-calculated examination rankings with deterministic tie-breakers.</p>
      </div>
      {loading && results.length === 0 ? (
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading exam results..." />
      ) : null}
      {results.map((ex) => (
        <section key={ex.examId} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-500">{ex.courseName} · {ex.participants} participants · Avg {ex.avgPercentage}% · Highest {ex.highestScore}/{ex.maxMarks}</p>
              <h3 className="font-display text-base font-semibold mt-0.5">{ex.title}</h3>
            </div>
            <button type="button" onClick={() => exportCsv(ex)} className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 self-start">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50">
                <tr>
                  <th className="text-left px-3 py-2">Rank</th>
                  <th className="text-left px-3 py-2">Candidate</th>
                  <th className="text-right px-3 py-2">Score</th>
                  <th className="text-right px-3 py-2">Percentage</th>
                  <th className="text-right px-3 py-2">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ex.leaderboard.map((row) => (
                  <tr key={row.studentId}>
                    <td className="px-3 py-2 font-mono font-semibold tabular-nums">#{row.rank}</td>
                    <td className="px-3 py-2 font-medium">{row.displayName}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{row.finalScore}/{row.maxMarks}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{row.percentage}%</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{row.accuracy}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight">Question Performance Analytics</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">Identify confusing or low-accuracy questions without altering historical exam snapshots.</p>
        </div>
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
        <AppPreloader variant="admin_list" fullScreen={false} message="Loading question analytics..." />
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
                  <td className="px-3 py-3 text-right font-mono tabular-nums">{q.totalAttempts}</td>
                  <td className={`px-3 py-3 text-right font-mono tabular-nums font-semibold ${q.needsReview ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {q.correctPct}%
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums">{q.incorrectPct}%</td>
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
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight">Notification Queue & Delivery Log</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Exam reminders, payment confirmations, expiry notices, and support replies.</p>
      </div>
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
    mode: 'supabase' | 'local_empty' | 'supabase_error';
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

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const mergedIdentity = {
      ownerName: (settings.businessIdentity?.ownerName ?? 'Arman Kumar Mohanty').trim(),
      supportEmail: (settings.businessIdentity?.supportEmail ?? settings.supportContact ?? 'support@adyansh.academy').trim(),
      supportPhone: (settings.businessIdentity?.supportPhone ?? '+91 98765 43210').trim(),
      businessAddress: (settings.businessIdentity?.businessAddress ?? 'Bhubaneswar, Odisha, India — 751024').trim(),
      supportAvailability: (settings.businessIdentity?.supportAvailability ?? 'Monday to Saturday, 9:00 AM – 7:00 PM IST').trim(),
    };
    const payload: PlatformSettings = {
      ...settings,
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

  const handleLogoFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !settings) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please select a PNG, JPG, SVG, or WebP image file for your logo.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const maxSide = 256;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 128) * scale));
        const h = Math.max(1, Math.round((img.height || 128) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          toast.error('Unable to process logo image in this browser.');
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const pngDataUrl = canvas.toDataURL('image/png');
        if (pngDataUrl.length > 440000) {
          toast.error('Compressed logo is still too large. Please use a simpler square logo image.');
          return;
        }
        setSettings((prev) => (prev ? { ...prev, logoUrl: pngDataUrl } : prev));
        toast.info('Logo loaded — click "Save Platform Settings" below to apply everywhere.');
      };
      img.onerror = () => {
        toast.error('Could not read the selected image file.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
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
  const curlSnippet = `curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" -H "Content-Type: application/json" -d '{"url":"${webhookUrl}","secret_token":"<TELEGRAM_WEBHOOK_SECRET>","allowed_updates":["message","callback_query","poll_answer","chat_member","my_chat_member"]}'`;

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
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight">Telegram Bot & Mini App Settings</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Works with your current hosted URL now and lets you swap to a production domain anytime. Secret bot tokens stay strictly server-side.
          </p>
        </div>
        {/^https?:\/\/(localhost|127\.0\.0\.1|ais-dev-)/i.test(effectiveBaseUrl) && (
          <div className="p-4 rounded-[12px] bg-amber-50 dark:bg-primary/10 border border-amber-200 dark:border-primary/30 text-xs text-amber-900 dark:text-primary space-y-1">
            <p className="font-semibold">Private Preview URL Detected — Action Needed for Mini App Launch</p>
            <p>
              <span className="font-mono">{effectiveBaseUrl}</span> requires Google Sign-In, so Telegram buttons currently reply in-chat instead of trapping students on a login screen. Once you publish the app, paste your public <span className="font-mono">https://</span> URL (e.g. <span className="font-mono">ais-pre-...</span> or your custom domain) below, save, and click <strong>Register Webhook &amp; Menu Button</strong>.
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
            <p className="font-mono mt-0.5">@{settings.telegramBotUsername.replace(/^@/, '')}</p>
          </div>

          <div className="md:col-span-3 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            {[
              { key: 'webhook', label: 'Telegram Webhook Endpoint', value: webhookUrl },
              { key: 'miniapp', label: 'Telegram Mini App URL (BotFather Menu Button)', value: miniAppUrl },
            ].map((item) => (
              <div key={item.key} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-slate-500">{item.label}</p>
                  <p className="font-mono text-xs mt-0.5 break-all">{item.value}</p>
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
                className="w-full h-9 px-3 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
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
                  <p><span className="text-slate-500">Registered URL:</span> <span className="font-mono break-all">{webhookInfo.url || '(none)'}</span></p>
                  <p><span className="text-slate-500">Pending updates:</span> <span className="font-mono">{webhookInfo.pendingUpdateCount ?? 0}</span></p>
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
          <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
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
      <div>
        <h2 className="font-display text-2xl font-bold tracking-tight">General, Payment & Examination Settings</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">Configure platform branding, UPI instructions, default marking schemes, and inspect audit logs.</p>
      </div>
      {database && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <div className="space-y-0.5 min-w-0">
            <p className="text-xs text-slate-500">
              Database Connection{database.keyRole ? ` · Key Role: ${database.keyRole}` : ''}
            </p>
            <p className={`font-semibold ${database.connected ? 'text-emerald-700 dark:text-emerald-400' : database.mode === 'supabase_error' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}`}>
              {database.connected
                ? 'Supabase PostgreSQL Connected'
                : database.mode === 'supabase_error'
                  ? 'Supabase Connection Error'
                  : 'Empty Local Store (awaiting SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY)'}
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
                if (res.database?.connected) toast.success('Reconnected to Supabase PostgreSQL.');
                else toast.error(res.database?.detail || 'Still unable to connect to Supabase.');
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
            Your App Name, Logo, Brand Color, and Default Theme apply across the Admin Console, Student Mini App, Telegram Bot messages, Live Quiz Scorecards (PDF), and Enrollment Receipts (PDF).
          </p>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            <div className="md:col-span-5 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">App Logo (shown in headers &amp; PDFs)</p>
              <div className="flex items-center gap-3.5">
                <BrandLogo name={settings.platformName} logoUrl={settings.logoUrl} size="lg" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      Upload Logo
                      <input type="file" accept="image/*" onChange={handleLogoFileUpload} className="hidden" />
                    </label>
                    {settings.logoUrl && (
                      <button
                        type="button"
                        onClick={() => setSettings({ ...settings, logoUrl: '' })}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">PNG/JPG resized automatically for fast web &amp; PDF rendering.</p>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Or paste HTTPS Image URL</label>
                <input
                  value={settings.logoUrl.startsWith('data:') ? '' : settings.logoUrl}
                  onChange={(e) => setSettings({ ...settings, logoUrl: e.target.value })}
                  placeholder={settings.logoUrl.startsWith('data:') ? 'Uploaded image active (paste URL to replace)' : 'https://example.com/logo.png'}
                  className="w-full h-8 px-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="md:col-span-7 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    placeholder="Official Learning & Live Exam Portal"
                    className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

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
                  <label className="inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-mono cursor-pointer">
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
            Single source of truth for your legal owner name (use your exact full legal name from KYC documents), support email, phone number, address, and support hours. Changes update the Global Footer, all dedicated public pages (About Us, Contact Us, Terms, Privacy, Refund, Delivery), PDF receipts, and Telegram bot support automatically.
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
          <p className="text-[11px] font-mono text-slate-500">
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
                className="w-full h-9 px-3 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">Applied automatically on discounted course subtotal during checkout. Leave 0 if tax is not charged.</p>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 flex flex-col justify-center">
              <p>Webhook endpoint: <span className="font-mono text-slate-900 dark:text-slate-200">/api/payments/razorpay/webhook</span></p>
              <p>Webhook secret: <span className="font-semibold">{razorpayStatus?.webhookSecretPresent ? 'Configured' : 'Not set'}</span></p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2"><label className="block text-xs font-medium mb-1">Customer Support Bot (Telegram Link or @username)</label><input value={settings.supportBotUrl || ''} onChange={(e) => setSettings({ ...settings, supportBotUrl: e.target.value })} placeholder="https://t.me/your_support_bot or @your_support_bot" className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
          <div><label className="block text-xs font-medium mb-1">Legacy UPI ID (optional fallback)</label><input value={settings.upiId} onChange={(e) => setSettings({ ...settings, upiId: e.target.value })} placeholder="yourupi@bank" className="w-full h-9 px-3 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
          <div><label className="block text-xs font-medium mb-1">Merchant Display Name</label><input value={settings.upiMerchantName} onChange={(e) => setSettings({ ...settings, upiMerchantName: e.target.value })} className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" /></div>
          <div>
            <label className="block text-xs font-medium mb-1">Payment Instructions</label>
            <input value={settings.paymentInstructions} onChange={(e) => setSettings({ ...settings, paymentInstructions: e.target.value })} className="w-full h-9 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Receipt Image Retention (Days)</label>
            <input
              type="number"
              min={1}
              max={365}
              value={settings.upiReceiptRetentionDays ?? 30}
              onChange={(e) => setSettings({ ...settings, upiReceiptRetentionDays: Math.min(365, Math.max(1, Number(e.target.value) || 30)) })}
              className="w-full h-9 px-3 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
            <p className="text-[11px] text-slate-500 mt-1">Uploaded receipt images are automatically purged from private storage after this window.</p>
          </div>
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
              Sent automatically to enrolled students&apos; Telegram bot chats when publishing a chapter MCQ set. Placeholders: <code className="font-mono">{'{studentName}'}</code>, <code className="font-mono">{'{courseName}'}</code>, <code className="font-mono">{'{chapterName}'}</code>, <code className="font-mono">{'{setTitle}'}</code>, <code className="font-mono">{'{questionCount}'}</code>, <code className="font-mono">{'{durationMinutes}'}</code>, <code className="font-mono">{'{marksPerCorrect}'}</code>, <code className="font-mono">{'{negativeMarking}'}</code>.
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
