import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Calendar,
  Clock,
  Copy,
  Eye,
  ImagePlus,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { teacherApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { ActionSpinner } from '../ActionLoaderViewport';
import { CustomSelect } from '../CustomSelect';
import { DateTimePicker, formatDisplayDateTime, formatLocalDateTimeFromDate } from '../DateTimePickers';
import type { Announcement, AnnouncementRecipientScope } from '../../shared/types';

interface TeacherCourseMeta {
  id: string;
  name: string;
  hasLinkedGroup: boolean;
  groupName?: string;
  botIsAdmin: boolean;
  studentCount: number;
}

interface EnrolledStudentBrief {
  id: string;
  name: string;
  telegramUsername?: string;
  status: string;
}

interface TeacherAnnouncementRow extends Announcement {
  courseName?: string;
  groupName?: string;
  targetStudentName?: string;
  audienceLabel?: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageToDataUrl(file: File, maxDim = 1080, quality = 0.82): Promise<string> {
  const raw = await readFileAsDataUrl(file);
  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(raw);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      resolve(canvas.toDataURL(mime, quality));
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

export function TeacherAnnouncementsView({
  fixedCourseId,
  refreshSignal = 0,
}: {
  fixedCourseId?: string;
  refreshSignal?: number;
}) {
  const [courses, setCourses] = useState<TeacherCourseMeta[]>([]);
  const [studentsByCourse, setStudentsByCourse] = useState<Record<string, EnrolledStudentBrief[]>>({});
  const [items, setItems] = useState<TeacherAnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Composer state
  const [editingId, setEditingId] = useState('');
  const [courseId, setCourseId] = useState(fixedCourseId || '');
  const [recipientScope, setRecipientScope] = useState<AnnouncementRecipientScope>('course_group');
  const [studentId, setStudentId] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'now' | 'schedule'>('now');
  const [scheduledFor, setScheduledFor] = useState(() =>
    formatLocalDateTimeFromDate(new Date(Date.now() + 3600_000)),
  );
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [sending, setSending] = useState(false);

  // History state
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'sent' | 'failed'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [busyId, setBusyId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  useEffect(() => {
    if (fixedCourseId) setCourseId(fixedCourseId);
  }, [fixedCourseId]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      try {
        const qs = fixedCourseId ? `?courseId=${encodeURIComponent(fixedCourseId)}` : '';
        const res = await teacherApi.get<{
          announcements: TeacherAnnouncementRow[];
          courses: TeacherCourseMeta[];
          enrolledStudentsByCourse: Record<string, EnrolledStudentBrief[]>;
        }>(`/api/teacher/announcements${qs}`);
        setItems(res.announcements || []);
        setCourses(res.courses || []);
        setStudentsByCourse(res.enrolledStudentsByCourse || {});
        if (!fixedCourseId && !courseId && res.courses?.length) {
          setCourseId(res.courses[0].id);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Unable to load announcements.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fixedCourseId, courseId],
  );

  useEffect(() => {
    loadData(true);
  }, [fixedCourseId, refreshSignal]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === (fixedCourseId || courseId)) || null,
    [courses, fixedCourseId, courseId],
  );

  const enrolledStudents = useMemo(
    () => (activeCourse ? studentsByCourse[activeCourse.id] || [] : []),
    [activeCourse, studentsByCourse],
  );

  useEffect(() => {
    if (recipientScope === 'single_student' && enrolledStudents.length > 0) {
      if (!enrolledStudents.some((s) => s.id === studentId)) {
        setStudentId(enrolledStudents[0].id);
      }
    }
  }, [recipientScope, enrolledStudents, studentId]);

  const counts = useMemo(() => {
    let scheduled = 0;
    let sent = 0;
    let failed = 0;
    let totalDelivered = 0;
    for (const a of items) {
      if (a.status === 'scheduled') scheduled += 1;
      else if (a.status === 'failed') failed += 1;
      else sent += 1;
      if (a.status !== 'scheduled') totalDelivered += Number(a.recipientCount || 0);
    }
    return { all: items.length, scheduled, sent, failed, totalDelivered };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return items.filter((a) => {
      if (statusFilter === 'scheduled' && a.status !== 'scheduled') return false;
      if (statusFilter === 'failed' && a.status !== 'failed') return false;
      if (statusFilter === 'sent' && (a.status === 'scheduled' || a.status === 'failed')) return false;
      if (q) {
        const hay = `${a.title} ${a.body} ${a.audienceLabel || ''} ${a.courseName || ''} ${a.targetStudentName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, searchInput]);

  const selectedStudent = enrolledStudents.find((s) => s.id === studentId);
  const reachLabel =
    recipientScope === 'course_group'
      ? activeCourse?.hasLinkedGroup
        ? `1 Telegram group (${activeCourse.groupName})`
        : 'No Telegram group linked'
      : recipientScope === 'single_student'
        ? selectedStudent
          ? `1 student (${selectedStudent.name})`
          : 'Select an enrolled student'
        : `${enrolledStudents.length} active ${enrolledStudents.length === 1 ? 'student' : 'students'}`;

  const previewAudience =
    recipientScope === 'course_group'
      ? activeCourse?.groupName
        ? `Group: ${activeCourse.groupName}`
        : `Course Group: ${activeCourse?.name || 'Course'}`
      : recipientScope === 'single_student'
        ? selectedStudent
          ? `Student: ${selectedStudent.name}`
          : 'Single Student'
        : `Course: ${activeCourse?.name || 'Course'}`;

  const resetComposer = () => {
    setEditingId('');
    setTitle('');
    setBody('');
    setImageUrl('');
    setDeliveryMode('now');
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please pick a PNG, JPG, or WebP image.');
      return;
    }
    setUploadingImage(true);
    try {
      const dataUrl = await compressImageToDataUrl(file);
      const uploaded = await teacherApi.post<{ url: string }>('/api/teacher/media/upload', {
        dataUrl,
        category: 'announcement',
        filename: file.name,
      });
      setImageUrl(uploaded.url);
      toast.success('Image attached to announcement.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to upload image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const targetCourseId = fixedCourseId || courseId;
    if (!targetCourseId) {
      toast.error('Please select an assigned course.');
      return;
    }
    if (recipientScope === 'course_group' && deliveryMode === 'now' && !activeCourse?.hasLinkedGroup) {
      toast.error('No Telegram group is linked to this course yet. Send to Enrolled Students or ask Admin to link the group.');
      return;
    }
    if (recipientScope === 'single_student' && !studentId) {
      toast.error('Please select an enrolled student from this course.');
      return;
    }
    if (deliveryMode === 'schedule' && !scheduledFor) {
      toast.error('Please choose a valid schedule date and time.');
      return;
    }

    setSending(true);
    try {
      if (editingId) {
        await teacherApi.patch(`/api/teacher/announcements/${editingId}`, {
          title: title.trim(),
          body: body.trim(),
          imageUrl: imageUrl.trim(),
          recipientScope,
          studentId: recipientScope === 'single_student' ? studentId : undefined,
          scheduledFor: deliveryMode === 'schedule' ? new Date(scheduledFor).toISOString() : undefined,
        });
        toast.success('Announcement updated.');
      } else {
        const res = await teacherApi.post<{
          scheduled?: boolean;
          estimatedRecipients?: number;
          delivery?: { attempted: number; sent: number; failed: number; errors: string[] };
        }>('/api/teacher/announcements', {
          courseId: targetCourseId,
          title: title.trim(),
          body: body.trim(),
          imageUrl: imageUrl.trim() || undefined,
          recipientScope,
          studentId: recipientScope === 'single_student' ? studentId : undefined,
          deliveryMode,
          scheduledFor: deliveryMode === 'schedule' ? new Date(scheduledFor).toISOString() : undefined,
        });

        if (res.scheduled) {
          toast.success(`Announcement scheduled for ${formatDisplayDateTime(scheduledFor)}.`);
        } else if (res.delivery) {
          const targetWord = recipientScope === 'course_group' ? 'Telegram group' : 'student chat(s)';
          if (res.delivery.sent > 0) {
            toast.success(`Delivered via Telegram bot to ${res.delivery.sent}/${res.delivery.attempted} ${targetWord}.`);
          }
          if (res.delivery.failed > 0) {
            toast.error(`Delivery issue: ${res.delivery.errors.join(' · ') || 'Telegram bot could not deliver message.'}`);
          }
        }
      }
      resetComposer();
      await loadData(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit announcement.');
    } finally {
      setSending(false);
    }
  };

  const handleSendNow = async (ann: TeacherAnnouncementRow) => {
    setBusyId(ann.id);
    try {
      const res = await teacherApi.post<{
        delivery?: { attempted: number; sent: number; failed: number; errors: string[] };
      }>(`/api/teacher/announcements/${ann.id}/send-now`, {});
      if (res.delivery && res.delivery.sent > 0) {
        toast.success(`Dispatched "${ann.title}" (${res.delivery.sent}/${res.delivery.attempted} delivered).`);
      } else if (res.delivery && res.delivery.errors.length > 0) {
        toast.error(res.delivery.errors.join(' · '));
      } else {
        toast.success(`Dispatched "${ann.title}".`);
      }
      await loadData(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send announcement.');
    } finally {
      setBusyId('');
    }
  };

  const handleEdit = (ann: TeacherAnnouncementRow) => {
    setEditingId(ann.id);
    if (ann.courseId && !fixedCourseId) setCourseId(ann.courseId);
    setRecipientScope(ann.recipientScope || 'course_group');
    if (ann.targetStudentId) setStudentId(ann.targetStudentId);
    setTitle(ann.title);
    setBody(ann.body);
    setImageUrl(ann.imageUrl || '');
    if (ann.scheduledFor) {
      setDeliveryMode('schedule');
      setScheduledFor(formatLocalDateTimeFromDate(new Date(ann.scheduledFor)));
    } else {
      setDeliveryMode('schedule');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDuplicate = (ann: TeacherAnnouncementRow) => {
    setEditingId('');
    if (ann.courseId && !fixedCourseId) setCourseId(ann.courseId);
    setRecipientScope(ann.recipientScope || 'course_group');
    if (ann.targetStudentId) setStudentId(ann.targetStudentId);
    setTitle(ann.title);
    setBody(ann.body);
    setImageUrl(ann.imageUrl || '');
    setDeliveryMode('now');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    toast.info('Loaded announcement into composer.');
  };

  const handleDelete = async (ann: TeacherAnnouncementRow) => {
    setBusyId(ann.id);
    try {
      await teacherApi.del(`/api/teacher/announcements/${ann.id}`);
      toast.info(`Deleted "${ann.title}".`);
      setConfirmDeleteId('');
      if (editingId === ann.id) resetComposer();
      await loadData(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete announcement.');
    } finally {
      setBusyId('');
    }
  };

  if (loading) {
    return <AppPreloader variant="admin_announcements" fullScreen={false} message="Loading announcements..." />;
  }

  if (courses.length === 0) {
    return (
      <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-10 text-center">
        <p className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface">
          No assigned courses yet
        </p>
        <p className="mt-1 text-xs text-slate-500 dark:text-outline">
          Announcements become available once an administrator assigns a course to your account.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Compact Metrics Strip */}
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
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Delivered</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {counts.sent}
          </p>
        </div>
        <div className="px-5 py-4 border-l border-slate-200 dark:border-outline-variant lg:border-l-0">
          <p className="text-xs font-medium text-slate-500 dark:text-outline">Failed</p>
          <p className="mt-1 font-display text-2xl font-bold text-red-600 dark:text-red-400 tabular-nums">
            {counts.failed}
          </p>
        </div>
      </div>

      {/* Composer + Live Telegram Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 p-5 sm:p-6 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-outline-variant">
            <div className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 dark:bg-surface-high">
              <button
                type="button"
                disabled={Boolean(editingId)}
                onClick={() => setDeliveryMode('now')}
                className={`inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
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
                    setScheduledFor(formatLocalDateTimeFromDate(new Date(Date.now() + 3600_000)));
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

            <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-on-surface-variant">
              <Users className="w-3.5 h-3.5 text-[var(--brand-text)]" />
              <span className="truncate max-w-[240px]">{reachLabel}</span>
            </p>
          </div>

          {editingId && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-[10px] border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 text-xs text-amber-800 dark:text-amber-300">
              <span>Editing scheduled/failed announcement</span>
              <button type="button" onClick={resetComposer} className="underline font-semibold cursor-pointer">
                Cancel Edit
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!fixedCourseId && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Assigned Course
                </label>
                <CustomSelect
                  size="md"
                  value={courseId}
                  onChange={(val) => {
                    setCourseId(val);
                    setStudentId('');
                  }}
                  options={courses.map((c) => ({
                    value: c.id,
                    label: c.name,
                    sublabel: c.hasLinkedGroup
                      ? `Group linked · ${c.studentCount} student(s)`
                      : `${c.studentCount} student(s) · No group linked`,
                  }))}
                  searchable={courses.length > 5}
                  placeholder="Select assigned course"
                  ariaLabel="Assigned course"
                />
              </div>
            )}

            <div className={fixedCourseId ? 'sm:col-span-2' : ''}>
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
                    label: activeCourse?.hasLinkedGroup
                      ? `Course Telegram Group (${activeCourse.groupName})`
                      : 'Course Telegram Group (Not linked yet)',
                    sublabel: 'Deliver directly inside this course’s Telegram group',
                  },
                  {
                    value: 'course_students',
                    label: `All Enrolled Students (${enrolledStudents.length})`,
                    sublabel: 'Direct Telegram bot DM to every active student in this course',
                  },
                  {
                    value: 'single_student',
                    label: 'Individual Student (1-to-1)',
                    sublabel: 'Direct Telegram bot DM to one student in this course',
                  },
                ]}
                ariaLabel="Target audience"
              />
            </div>

            {recipientScope === 'single_student' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Select Enrolled Student
                </label>
                <CustomSelect
                  size="md"
                  value={studentId}
                  onChange={setStudentId}
                  options={
                    enrolledStudents.length === 0
                      ? [{ value: '', label: 'No active enrolled students in this course', disabled: true }]
                      : enrolledStudents.map((s) => ({
                          value: s.id,
                          label: s.name,
                          sublabel: s.telegramUsername ? `@${s.telegramUsername.replace(/^@/, '')}` : 'Telegram linked',
                        }))
                  }
                  searchable
                  searchPlaceholder="Search course students..."
                  placeholder="Select student"
                  ariaLabel="Select enrolled student"
                />
              </div>
            )}

            {deliveryMode === 'schedule' && (
              <div className="sm:col-span-2">
                <label
                  htmlFor="t-ann-schedule"
                  className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5"
                >
                  Schedule Date &amp; Time
                </label>
                <DateTimePicker
                  id="t-ann-schedule"
                  required
                  value={scheduledFor}
                  onChange={setScheduledFor}
                  placeholder="Pick schedule date & time"
                  ariaLabel="Schedule announcement date and time"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="t-ann-title" className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                Announcement Title
              </label>
              <span className="text-[11px] text-slate-400 dark:text-outline tabular-nums">
                {title.length} / 160
              </span>
            </div>
            <input
              id="t-ann-title"
              required
              minLength={2}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Live doubt session at 7:00 PM today"
              className="w-full h-10 px-3.5 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="t-ann-body" className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                Message Content
              </label>
              <span className="text-[11px] text-slate-400 dark:text-outline tabular-nums">
                {body.length} / 3000
              </span>
            </div>
            <textarea
              id="t-ann-body"
              required
              rows={5}
              maxLength={3000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write the message students will receive via Telegram bot..."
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
                  {uploadingImage ? <ActionSpinner size="xs" /> : <ImagePlus className="w-3.5 h-3.5" />}
                  <span>{uploadingImage ? 'Uploading...' : imageUrl ? 'Replace Image' : 'Attach Image'}</span>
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
                  alt="Attachment preview"
                  referrerPolicy="no-referrer"
                  className="w-24 h-16 object-cover rounded-[8px] border border-slate-200 dark:border-outline-variant shrink-0"
                />
                <p className="text-xs text-slate-500 dark:text-outline">
                  Sent directly as a photo with caption via your Telegram bot.
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-400 dark:text-outline">
                Attach a PNG, JPG, or WebP notice banner, timetable, or worksheet preview.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {(title || body || imageUrl || editingId) ? (
              <button
                type="button"
                onClick={resetComposer}
                className="h-10 px-4 rounded-[12px] border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer"
              >
                {editingId ? 'Cancel Edit' : 'Clear Draft'}
              </button>
            ) : (
              <span className="text-xs text-slate-400 dark:text-outline">
                Delivered via Adyansh Telegram bot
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
                {editingId
                  ? 'Save Changes'
                  : sending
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

        {/* Live Telegram Preview Card */}
        <aside className="lg:col-span-5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-100 dark:border-outline-variant">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-on-surface">
              <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-outline" />
              <span>Telegram Preview</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-outline">
              {deliveryMode === 'schedule' ? 'Scheduled' : 'Instant send'}
            </span>
          </div>
          <div className="p-5 bg-slate-50/70 dark:bg-surface-lowest">
            <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="Preview attachment"
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover border-b border-slate-100 dark:border-outline-variant"
                />
              )}
              <div className="p-4 space-y-2">
                <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface leading-snug">
                  {title.trim() || 'Announcement title appears here'}
                </p>
                <p className="text-xs text-slate-600 dark:text-on-surface-variant whitespace-pre-wrap leading-relaxed min-h-[72px]">
                  {body.trim() || 'Compose your announcement to preview how it will look in your Telegram group or student chat.'}
                </p>
                <div className="pt-2 border-t border-slate-100 dark:border-outline-variant/80 flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-outline tabular-nums">
                  <span className="truncate">{previewAudience}</span>
                  <span className="shrink-0">
                    {deliveryMode === 'schedule' && scheduledFor
                      ? formatDisplayDateTime(scheduledFor)
                      : 'Now'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* History Table */}
      <section className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-outline-variant flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-on-surface">
              Announcement Queue &amp; History
            </h3>
            <p className="text-xs text-slate-500 dark:text-outline tabular-nums">
              Showing {filteredItems.length} of {items.length} announcement(s)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search title or audience..."
                className="w-full h-9 pl-8 pr-7 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-slate-400 focus:outline-none focus:border-[var(--brand-primary)]"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 dark:bg-surface-high text-xs">
              {([
                ['all', `All (${counts.all})`],
                ['scheduled', `Scheduled (${counts.scheduled})`],
                ['sent', `Sent (${counts.sent})`],
                ['failed', `Failed (${counts.failed})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 h-7 rounded-[7px] font-medium whitespace-nowrap tabular-nums cursor-pointer ${
                    statusFilter === key
                      ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                      : 'text-slate-600 dark:text-on-surface-variant'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => loadData(false)}
              disabled={refreshing}
              className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-medium inline-flex items-center gap-1.5 text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-outline">
            No announcements found for this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest/70 text-[11px] font-semibold text-slate-500 dark:text-outline">
                  <th className="py-3 pl-5 pr-3">Announcement</th>
                  <th className="py-3 px-3 whitespace-nowrap">Audience</th>
                  <th className="py-3 px-3 whitespace-nowrap">Status</th>
                  <th className="py-3 px-3 whitespace-nowrap text-right">Reach</th>
                  <th className="py-3 px-3 whitespace-nowrap">Time</th>
                  <th className="py-3 pl-3 pr-5 whitespace-nowrap text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-outline-variant/80 text-xs">
                {filteredItems.map((a) => {
                  const isScheduled = a.status === 'scheduled';
                  const isFailed = a.status === 'failed';
                  const ts = new Date(
                    isScheduled && a.scheduledFor ? a.scheduledFor : a.sentAt || a.createdAt,
                  ).toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-surface-high/40">
                      <td className="py-3.5 pl-5 pr-3 max-w-[300px]">
                        <div className="flex items-start gap-2.5">
                          {a.imageUrl && (
                            <img
                              src={a.imageUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-[8px] object-cover border border-slate-200 dark:border-outline-variant shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="font-display font-semibold text-slate-900 dark:text-on-surface truncate">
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
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-slate-600 dark:text-on-surface-variant whitespace-nowrap max-w-[180px] truncate">
                        {a.audienceLabel || a.courseName || 'Course'}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-[7px] text-[11px] font-semibold ${
                            isScheduled
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                              : isFailed
                                ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          }`}
                        >
                          {isScheduled ? 'Scheduled' : isFailed ? 'Failed' : 'Sent'}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right tabular-nums text-slate-700 dark:text-on-surface font-medium whitespace-nowrap">
                        {a.recipientCount}/{a.attemptedCount ?? a.recipientCount}
                      </td>
                      <td className="py-3.5 px-3 text-slate-500 dark:text-outline whitespace-nowrap tabular-nums">
                        {ts}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {(isScheduled || isFailed) && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === a.id}
                                onClick={() => handleSendNow(a)}
                                title="Send now"
                                className="h-7 px-2.5 rounded-[7px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                {busyId === a.id ? <ActionSpinner size="xs" /> : <Send className="w-3 h-3" />}
                                Send
                              </button>
                              <button
                                type="button"
                                onClick={() => handleEdit(a)}
                                title="Edit"
                                className="h-7 w-7 rounded-[7px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDuplicate(a)}
                            title="Duplicate into composer"
                            className="h-7 w-7 rounded-[7px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          {confirmDeleteId === a.id ? (
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => handleDelete(a)}
                              className="h-7 px-2 rounded-[7px] bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(a.id)}
                              title="Delete"
                              className="h-7 w-7 rounded-[7px] border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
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
      </section>
    </div>
  );
}
