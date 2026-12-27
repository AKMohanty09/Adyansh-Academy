import { useEffect, useState } from 'react';
import { BookOpen, ChevronRight, Lock, Radio } from 'lucide-react';
import { teacherApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { GroupLiveQuizzesPage } from '../admin/GroupLiveQuizzesPage';
import type { LiveQuizGlobalLock } from '../../shared/types';

interface TeacherCourseOption {
  id: string;
  name: string;
  communityName?: string;
  groupName?: string;
  hasCommunity?: boolean;
  community?: {
    id: string;
    groupName: string;
    telegramGroupId?: string;
    isEnabled?: boolean;
  } | null;
}

export function TeacherLiveQuizzesView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [courses, setCourses] = useState<TeacherCourseOption[]>([]);
  const [globalLock, setGlobalLock] = useState<LiveQuizGlobalLock | null>(null);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [cRes, lockRes] = await Promise.all([
        teacherApi.get<{ courses: TeacherCourseOption[] }>('/api/teacher/courses'),
        teacherApi.get<{ lock: LiveQuizGlobalLock }>('/api/teacher/live-quiz/lock').catch(() => ({ lock: null })),
      ]);
      const list = cRes.courses || [];
      setCourses(list);
      setGlobalLock(lockRes.lock || null);
      if (list.length === 1) {
        setSelectedCourseId((prev) => prev || list[0].id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load assigned courses.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [refreshSignal]);

  if (loading) {
    return <AppPreloader variant="admin_groups" fullScreen={false} message="Loading Live Quiz Studio..." />;
  }

  const selectedCourse = selectedCourseId ? courses.find((c) => c.id === selectedCourseId) || null : null;

  if (selectedCourse) {
    const groupName = selectedCourse.community?.groupName || selectedCourse.groupName || selectedCourse.communityName || `${selectedCourse.name} Group`;
    const hasLinkedGroup = Boolean(
      selectedCourse.hasCommunity ||
      selectedCourse.community?.telegramGroupId ||
      selectedCourse.groupName ||
      selectedCourse.communityName,
    );
    return (
      <GroupLiveQuizzesPage
        role="teacher"
        courseId={selectedCourse.id}
        courseName={selectedCourse.name}
        groupName={groupName}
        hasLinkedGroup={hasLinkedGroup}
        refreshSignal={refreshSignal}
        onBackToGroupHub={() => setSelectedCourseId(null)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
          Live Quiz Studio
        </h2>
        <p className="text-xs text-slate-500 dark:text-outline mt-0.5">
          Select an assigned course to schedule quizzes, upload questions, run live polls, and view leaderboards. Only one live quiz can run across the entire platform at a time.
        </p>
      </div>

      {globalLock?.isLocked && (
        <div className="p-4 rounded-[14px] border border-amber-300 dark:border-amber-700/70 bg-amber-50/85 dark:bg-amber-950/35 flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              Another live quiz is currently running. No other teacher can start a live test right now.
            </p>
            <p className="text-amber-800 dark:text-amber-300/90 mt-0.5">
              Active Quiz: {globalLock.activeExamTitle || 'Live Session'}
              {globalLock.courseName ? ` · ${globalLock.courseName}` : ''}
              {globalLock.ownerName ? ` · Hosted by ${globalLock.ownerName}` : ''}
            </p>
          </div>
        </div>
      )}

      {courses.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
          <Radio className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-display text-base font-bold">No assigned courses</p>
          <p className="text-xs text-slate-500 dark:text-outline">
            Ask Admin to assign you to a course to access its Live Quiz Studio.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {courses.map((course) => {
            const groupLabel = course.community?.groupName || course.groupName || course.communityName || 'Group setup pending';
            return (
              <button
                key={course.id}
                type="button"
                onClick={() => setSelectedCourseId(course.id)}
                className="group p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container hover:border-[var(--brand-primary)] text-left flex items-center gap-3.5 transition-colors cursor-pointer"
              >
                <div className="w-11 h-11 rounded-[12px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)] transition-colors">
                    {course.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-outline truncate mt-0.5">
                    {groupLabel}
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[var(--brand-text)] shrink-0" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
