import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Calendar,
  Clock,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  Video,
} from 'lucide-react';
import { createClassroomApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { formatClassDateAndTime } from '../../utils/liveClassroom';
import type { LiveClass, RecordedVideo } from '../../shared/types';

interface CatalogChapter {
  id: string;
  name: string;
  isPublished: boolean;
}

interface CatalogSubject {
  id: string;
  name: string;
  chapters: CatalogChapter[];
}

interface CatalogCourse {
  id: string;
  name: string;
  thumbnailUrl?: string;
  subjects: CatalogSubject[];
}

interface EnrichedLiveClass extends LiveClass {
  hostName?: string;
  courseName?: string;
  subjectName?: string;
  chapterName?: string;
  liveViewers?: number;
}

interface LiveClassesManagerProps {
  role: 'admin' | 'teacher';
  refreshSignal: number;
  onEnterClassroom: (classId: string) => void;
}

export function LiveClassesManager({
  role,
  refreshSignal,
  onEnterClassroom,
}: LiveClassesManagerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [courses, setCourses] = useState<CatalogCourse[]>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; fullName: string }>>([]);
  const [classes, setClasses] = useState<EnrichedLiveClass[]>([]);
  const [recordings, setRecordings] = useState<RecordedVideo[]>([]);
  const [courseFilter, setCourseFilter] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Schedule form state
  const [showForm, setShowForm] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [scheduledDate, setScheduledDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scheduledTime, setScheduledTime] = useState('18:00');
  const [playbackUrl, setPlaybackUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setError('');
    const api = createClassroomApi(role);
    try {
      const [catRes, clsRes, recRes] = await Promise.all([
        api.get<{ courses: CatalogCourse[]; teachers: Array<{ id: string; fullName: string }> }>(
          '/api/classroom/catalog',
        ),
        api.get<{ classes: EnrichedLiveClass[] }>('/api/classroom/classes'),
        api.get<{ recordings: RecordedVideo[] }>('/api/classroom/recordings'),
      ]);
      setCourses(catRes.courses || []);
      setTeachers(catRes.teachers || []);
      setClasses(clsRes.classes || []);
      setRecordings(recRes.recordings || []);

      if (catRes.courses?.length && !selectedCourseId) {
        const firstCourse = catRes.courses[0];
        const firstSub = firstCourse.subjects[0];
        const firstChap = firstSub?.chapters[0];
        setSelectedCourseId(firstCourse.id);
        setSelectedSubjectId(firstSub?.id || '');
        setSelectedChapterId(firstChap?.id || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live classes.');
    } finally {
      setLoading(false);
    }
  }, [role, selectedCourseId]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  const activeCourse = courses.find((c) => c.id === selectedCourseId);
  const activeSubjects = activeCourse?.subjects || [];
  const activeSubject = activeSubjects.find((s) => s.id === selectedSubjectId);
  const activeChapters = activeSubject?.chapters || [];

  const handleCourseSelect = (cid: string) => {
    setSelectedCourseId(cid);
    const c = courses.find((x) => x.id === cid);
    const s = c?.subjects[0];
    setSelectedSubjectId(s?.id || '');
    setSelectedChapterId(s?.chapters[0]?.id || '');
  };

  const handleSubjectSelect = (sid: string) => {
    setSelectedSubjectId(sid);
    const s = activeSubjects.find((x) => x.id === sid);
    setSelectedChapterId(s?.chapters[0]?.id || '');
  };

  const handleSchedule = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedChapterId || !title.trim()) {
      toast.error('Select a chapter and enter a class title.');
      return;
    }
    setSubmitting(true);
    try {
      const api = createClassroomApi(role);
      await api.post('/api/classroom/classes', {
        chapterId: selectedChapterId,
        title: title.trim(),
        description: description.trim(),
        scheduledDate,
        scheduledTime,
        teacherId: selectedTeacherId || undefined,
        awsIvsPlaybackUrl: playbackUrl.trim(),
      });
      toast.success('Live class scheduled');
      setTitle('');
      setDescription('');
      setPlaybackUrl('');
      setShowForm(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to schedule live class.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClassAction = async (classId: string, action: 'start' | 'end' | 'delete') => {
    setBusyId(classId);
    const api = createClassroomApi(role);
    try {
      if (action === 'delete') {
        await api.del(`/api/classroom/classes/${encodeURIComponent(classId)}`);
        toast.success('Live class removed');
      } else {
        await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/${action}`, {});
        toast.success(action === 'start' ? 'Class is now LIVE' : 'Class ended');
      }
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const filteredClasses = courseFilter
    ? classes.filter((c) => c.courseId === courseFilter)
    : classes;

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="flex items-center justify-between gap-3">
          <div className="h-7 w-48 rounded-[8px] bg-slate-200 dark:bg-surface-high" />
          <div className="h-10 w-36 rounded-[12px] bg-slate-200 dark:bg-surface-high" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3"
            >
              <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-surface-high" />
              <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-surface-high" />
              <div className="h-9 w-full rounded-[10px] bg-slate-100 dark:bg-surface-high" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
        <div className="w-11 h-11 mx-auto rounded-full bg-red-100 dark:bg-error-container text-red-600 dark:text-error flex items-center justify-center">
          <AlertCircle className="w-5 h-5" />
        </div>
        <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
          Failed to load Live Classes
        </p>
        <p className="text-xs text-slate-500 dark:text-outline">{error}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">
            Live Classes &amp; Classroom Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-outline">
            Schedule Cloudflare Stream live sessions, run live polls, and manage classroom attendance.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by course"
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-medium text-slate-800 dark:text-on-surface"
          >
            <option value="">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {showForm ? 'Close Form' : 'Schedule Live Class'}
          </button>
        </div>
      </div>

      {/* Schedule Live Class Form */}
      {showForm && (
        <form
          onSubmit={handleSchedule}
          className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Course
              </span>
              <select
                value={selectedCourseId}
                onChange={(e) => handleCourseSelect(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Subject
              </span>
              <select
                value={selectedSubjectId}
                onChange={(e) => handleSubjectSelect(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              >
                {activeSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Chapter
              </span>
              <select
                value={selectedChapterId}
                onChange={(e) => setSelectedChapterId(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              >
                {activeChapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Class Title
              </span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Kinematics Lecture 04 — Projectile Motion"
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              />
            </label>

            {role === 'admin' ? (
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                  Host Teacher (Optional)
                </span>
                <select
                  value={selectedTeacherId}
                  onChange={(e) => setSelectedTeacherId(e.target.value)}
                  className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
                >
                  <option value="">Administrator / Any assigned teacher</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.fullName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                  Custom HLS / IVS Playback URL (Optional)
                </span>
                <input
                  type="url"
                  value={playbackUrl}
                  onChange={(e) => setPlaybackUrl(e.target.value)}
                  placeholder="https://...m3u8"
                  className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
                />
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Scheduled Date
              </span>
              <input
                type="date"
                required
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Scheduled Time (IST)
              </span>
              <input
                type="time"
                required
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-on-surface-variant">
                Short Note (Optional)
              </span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Topics covered..."
                className="w-full h-10 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-600 dark:text-on-surface-variant cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedChapterId}
              className="h-9 px-5 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Scheduling...' : 'Save Live Class'}
            </button>
          </div>
        </form>
      )}

      {/* Classes List */}
      {filteredClasses.length === 0 ? (
        <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
          <Radio className="w-8 h-8 mx-auto text-slate-400 dark:text-outline" />
          <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
            No live classes scheduled yet
          </p>
          <p className="text-xs text-slate-500 dark:text-outline">
            Schedule your first live session to enable live chat, polls, and attendance tracking.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredClasses.map((lc) => {
            const { dateLabel, timeLabel } = formatClassDateAndTime(lc.startedAt || lc.scheduledAt);
            const isLive = lc.liveStatus === 'live';
            const isEnded = lc.liveStatus === 'ended';
            return (
              <article
                key={lc.id}
                className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-[var(--brand-text)] truncate">
                        {lc.courseName} · {lc.subjectName} · {lc.chapterName}
                      </p>
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface line-clamp-2">
                        {lc.title}
                      </h3>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-[6px] text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                        isLive
                          ? 'bg-red-600 text-white'
                          : isEnded
                            ? 'bg-slate-200 dark:bg-surface-high text-slate-700 dark:text-on-surface-variant'
                            : 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                      }`}
                    >
                      {lc.liveStatus}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-outline tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" /> {dateLabel}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {timeLabel}
                    </span>
                    {typeof lc.liveViewers === 'number' && isLive && (
                      <span className="font-semibold text-emerald-700 dark:text-success">
                        {lc.liveViewers} watching
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-outline-variant/60">
                  <button
                    type="button"
                    onClick={() => onEnterClassroom(lc.id)}
                    className="h-8 px-3 rounded-[9px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" /> Enter Studio
                  </button>

                  {!isLive && !isEnded && (
                    <button
                      type="button"
                      disabled={busyId === lc.id}
                      onClick={() => void handleClassAction(lc.id, 'start')}
                      className="h-8 px-3 rounded-[9px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Go Live
                    </button>
                  )}
                  {isLive && (
                    <button
                      type="button"
                      disabled={busyId === lc.id}
                      onClick={() => void handleClassAction(lc.id, 'end')}
                      className="h-8 px-3 rounded-[9px] bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      End Class
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label={`Delete live class ${lc.title}`}
                    disabled={busyId === lc.id}
                    onClick={() => void handleClassAction(lc.id, 'delete')}
                    className="ml-auto h-8 w-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 hover:text-red-600 dark:text-outline dark:hover:text-error flex items-center justify-center cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Recorded Videos Summary */}
      {recordings.length > 0 && (
        <section className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
          <div className="flex items-center gap-2">
            <Video className="w-4 h-4 text-[var(--brand-text)]" />
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
              Published Recorded Lectures ({recordings.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {recordings.slice(0, 6).map((rv) => (
              <div
                key={rv.id}
                className="p-2.5 rounded-[10px] border border-slate-200/80 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 text-xs"
              >
                <p className="font-semibold text-slate-900 dark:text-on-surface truncate">
                  {rv.title}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5">
                  Provider: {rv.videoProvider}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
