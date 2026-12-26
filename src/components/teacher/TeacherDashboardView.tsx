import { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  CalendarClock,
  FileText,
  Layers,
  Lock,
  Megaphone,
  Radio,
  Users,
} from 'lucide-react';
import { teacherApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import type { Announcement, LiveExamination, LiveQuizGlobalLock } from '../../shared/types';
import type { TeacherNavSection } from './TeacherLayout';

interface AssignedCourseCard {
  id: string;
  name: string;
  thumbnailUrl?: string;
  status: string;
  studentCount?: number;
  categoryName?: string;
  categoryIconUrl?: string;
  categoryBgColor?: string;
  subcategoryName?: string;
  upcomingExamAt?: string | null;
}

interface DashboardPayload {
  stats: {
    totalAssignedCourses: number;
    totalEnrolledStudents: number;
    upcomingExaminations: number;
    totalSubjects: number;
    totalChapters: number;
    upcomingLiveSessions: number;
  };
  courses: AssignedCourseCard[];
  upcomingExams: Array<LiveExamination & { courseName: string }>;
  recentAnnouncements: Announcement[];
  recentActivities: Array<{ id: string; action: string; details: string; createdAt: string }>;
  globalLock: LiveQuizGlobalLock;
}

interface TeacherDashboardViewProps {
  onOpenCourse: (courseId: string) => void;
  onNavigate: (section: TeacherNavSection) => void;
  refreshSignal?: number;
}

export function TeacherDashboardView({
  onOpenCourse,
  onNavigate,
  refreshSignal = 0,
}: TeacherDashboardViewProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    teacherApi
      .get<DashboardPayload>('/api/teacher/dashboard')
      .then(setData)
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Unable to load dashboard.'))
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  if (loading || !data) {
    return <AppPreloader variant="admin_dashboard" fullScreen={false} message="Loading overview..." />;
  }

  const statCards = [
    { label: 'Assigned Courses', value: data.stats.totalAssignedCourses, icon: BookOpen },
    { label: 'Enrolled Students', value: data.stats.totalEnrolledStudents, icon: Users },
    { label: 'Subjects', value: data.stats.totalSubjects, icon: Layers },
    { label: 'Chapters', value: data.stats.totalChapters, icon: FileText },
    { label: 'Upcoming Exams', value: data.stats.upcomingExaminations, icon: CalendarClock },
    { label: 'Live Sessions', value: data.stats.upcomingLiveSessions, icon: Radio },
  ];

  return (
    <div className="space-y-6">
      {data.globalLock?.isLocked && (
        <div className="p-4 rounded-[14px] border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 text-xs">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Global Live MCQ Session Active
            </p>
            <p className="text-amber-800 dark:text-amber-300/90 mt-0.5">
              &ldquo;{data.globalLock.activeExamTitle || 'Live Quiz'}&rdquo;
              {data.globalLock.courseName ? ` · ${data.globalLock.courseName}` : ''}
              {data.globalLock.ownerName ? ` (started by ${data.globalLock.ownerName})` : ''}.
              Only one live MCQ session can run across the platform at a time.
            </p>
          </div>
        </div>
      )}

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {statCards.map((s) => {
          const Icon = s.icon;
          return (
            <div
              key={s.label}
              className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2"
            >
              <div className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                <Icon className="w-4 h-4" />
              </div>
              <div>
                <p className="font-display text-xl font-bold text-slate-900 dark:text-on-surface tabular-nums">
                  {s.value}
                </p>
                <p className="text-[11px] font-medium text-slate-500 dark:text-outline truncate">
                  {s.label}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Assigned Courses */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
            Your Assigned Courses
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('courses')}
            className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
          >
            View All
          </button>
        </div>

        {data.courses.length === 0 ? (
          <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-xs text-slate-500 dark:text-outline">
            No courses have been assigned to your account yet. Contact the Administrator to receive course assignments.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.courses.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => onOpenCourse(c.id)}
                className="text-left rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden hover:border-[var(--brand-border)] transition-colors flex flex-col cursor-pointer group"
              >
                <div className="aspect-[16/9] bg-slate-100 dark:bg-surface-high overflow-hidden w-full border-b border-slate-100 dark:border-outline-variant">
                  {c.thumbnailUrl ? (
                    <img
                      src={c.thumbnailUrl}
                      alt={c.name}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <BookOpen className="w-7 h-7" />
                    </div>
                  )}
                </div>
                <div className="p-4 flex-1 flex flex-col gap-2 w-full">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold capitalize text-emerald-700 dark:text-emerald-400">
                      {c.status}
                    </span>
                    <span className="font-medium text-slate-500 dark:text-outline inline-flex items-center gap-1 tabular-nums">
                      <Users className="w-3 h-3" />
                      {c.studentCount ?? 0} students
                    </span>
                  </div>
                  <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface line-clamp-2">
                    {c.name}
                  </h3>
                  {c.categoryName && (
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-outline">
                      <span
                        className="w-5 h-5 rounded-[5px] border border-black/10 p-0.5 inline-flex items-center justify-center shrink-0"
                        style={{ backgroundColor: c.categoryBgColor || '#E0F2FE' }}
                      >
                        {c.categoryIconUrl && (
                          <img src={c.categoryIconUrl} alt="" className="w-full h-full object-contain" />
                        )}
                      </span>
                      <span className="truncate">
                        {c.categoryName}
                        {c.subcategoryName ? ` · ${c.subcategoryName}` : ''}
                      </span>
                    </div>
                  )}
                  {c.upcomingExamAt && (
                    <p className="text-[11.5px] font-medium text-[var(--brand-text)] mt-auto pt-1 tabular-nums">
                      Next Live Exam: {new Date(c.upcomingExamAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Split: Recent Announcements & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface inline-flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-[var(--brand-text)]" />
              Recent Announcements
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('announcements')}
              className="text-xs font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          {data.recentAnnouncements.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-outline py-4">No recent announcements.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-outline-variant/60">
              {data.recentAnnouncements.map((a) => (
                <div key={a.id} className="py-2.5 space-y-0.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-on-surface truncate">{a.title}</p>
                  <p className="text-xs text-slate-500 dark:text-outline line-clamp-1">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface inline-flex items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--brand-text)]" />
            Recent Activity
          </h3>
          {data.recentActivities.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-outline py-4">No recent activity logged yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-outline-variant/60">
              {data.recentActivities.map((act) => (
                <div key={act.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-on-surface truncate">
                      {act.action}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-outline truncate">{act.details}</p>
                  </div>
                  <span className="text-[11px] font-medium text-slate-400 shrink-0 tabular-nums">
                    {new Date(act.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
