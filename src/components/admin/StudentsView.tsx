import { useEffect, useMemo, useRef, useState } from 'react';
import { useDebounce } from '../../hooks/useDebounce';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileCheck2,
  Layers,
  MessageSquare,
  Radio,
  Search,
  ShieldBan,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserMinus,
  X,
} from 'lucide-react';
import { adminApi, downloadProtectedPdf } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { StudentAvatar } from '../StudentAvatar';
import { AppPreloader } from '../AppPreloader';
import {
  buildCourseScopedProfiles,
  filterAndPaginateStudents,
  type StudentCardSummary,
  type StudentCbtRecord,
  type StudentEnrollmentFilter,
  type StudentEnrollmentRecord,
  type StudentGroupRecord,
  type StudentLiveExamRecord,
  type StudentStatusFilter,
} from '../../utils/studentProfile';
import type { Course } from '../../shared/types';

interface StudentProfileData {
  student: StudentCardSummary;
  enrollments: StudentEnrollmentRecord[];
  payments: Array<{
    id: string;
    orderCode: string;
    courseId?: string;
    courseName: string;
    expectedAmount: number;
    status: string;
    utrReference: string;
    createdAt: string;
  }>;
  practiceAttempts: StudentCbtRecord[];
  examSessions: StudentLiveExamRecord[];
  memberships: StudentGroupRecord[];
  tickets: Array<{ id: string; ticketNumber: string; subject: string; status: string }>;
  auditLogs: Array<{ id: string; action: string; details: string; createdAt: string }>;
}

const PAGE_SIZE = 10;

export function StudentsView({ refreshSignal = 0 }: { refreshSignal?: number }) {
  const [students, setStudents] = useState<StudentCardSummary[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 200);
  const [statusFilter, setStatusFilter] = useState<StudentStatusFilter>('all');
  const [enrollmentFilter, setEnrollmentFilter] = useState<StudentEnrollmentFilter>('all');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<StudentProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [expandedCourses, setExpandedCourses] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<StudentCardSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [loading, setLoading] = useState(true);

  const filterRef = useRef<HTMLDivElement | null>(null);
  const selectedIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedIdRef.current = selected?.student.id ?? null;
  }, [selected]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilterOpen(false);
        if (deleteTarget) {
          setDeleteTarget(null);
        } else if (selected) {
          setSelected(null);
        }
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [deleteTarget, selected]);

  const load = async () => {
    const [stRes, curRes] = await Promise.all([
      adminApi.get<{ students: StudentCardSummary[] }>('/api/admin/students'),
      adminApi.get<{ courses: Course[] }>('/api/admin/curriculum'),
    ]);
    setStudents(stRes.students);
    const activeCourses = curRes.courses.filter((c) => c.status !== 'archived');
    setCourses(activeCourses);
  };

  useEffect(() => {
    load().catch(() => {}).finally(() => setLoading(false));
    const activeId = selectedIdRef.current;
    if (refreshSignal > 0 && activeId) {
      adminApi
        .get<StudentProfileData>(`/api/admin/students/${activeId}`)
        .then((res) => {
          if (selectedIdRef.current === activeId) {
            setSelected(res);
          }
        })
        .catch((err) => {
          if (err instanceof Error && /404|not found/i.test(err.message)) {
            setSelected((prev) => (prev?.student.id === activeId ? null : prev));
          }
        });
    }
  }, [refreshSignal]);

  const openProfile = async (id: string) => {
    setProfileLoading(true);
    setExpandedCourses({});
    try {
      const res = await adminApi.get<StudentProfileData>(`/api/admin/students/${id}`);
      setSelected(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load student profile.');
    } finally {
      setProfileLoading(false);
    }
  };

  const toggleStatus = async (student: StudentCardSummary) => {
    const next = student.status === 'active' ? 'blocked' : 'active';
    setBusyAction(`status:${student.id}`);
    try {
      await adminApi.post(`/api/admin/students/${student.id}/status`, { status: next });
      toast.success(`${student.name} is now ${next}.`);
      await load();
      if (selected?.student.id === student.id) {
        await openProfile(student.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update student status.');
    } finally {
      setBusyAction('');
    }
  };

  const toggleCourseExpanded = (courseId: string) => {
    setExpandedCourses((prev) => ({
      ...prev,
      [courseId]: !prev[courseId],
    }));
  };

  const revokeAccess = async (courseId: string) => {
    if (!selected) return;
    setBusyAction(`revoke:${courseId}`);
    try {
      await adminApi.post(`/api/admin/students/${selected.student.id}/revoke`, { courseId });
      toast.success('Removed student from course and linked Telegram group.');
      await load();
      await openProfile(selected.student.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to remove student from course.');
    } finally {
      setBusyAction('');
    }
  };

  const confirmDeleteStudent = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await adminApi.del(`/api/admin/students/${deleteTarget.id}`);
      toast.success(`Deleted ${deleteTarget.name} from the platform.`);
      if (selected?.student.id === deleteTarget.id) {
        setSelected(null);
      }
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete student.');
    } finally {
      setDeleting(false);
    }
  };

  const paginated = useMemo(
    () =>
      filterAndPaginateStudents(students, {
        search: debouncedSearch,
        statusFilter,
        enrollmentFilter,
        courseId: courseFilter,
        page,
        pageSize: PAGE_SIZE,
      }),
    [students, debouncedSearch, statusFilter, enrollmentFilter, courseFilter, page],
  );

  const courseProfiles = useMemo(() => {
    if (!selected) return [];
    return buildCourseScopedProfiles({
      enrollments: selected.enrollments,
      practiceAttempts: selected.practiceAttempts,
      examSessions: selected.examSessions,
      memberships: selected.memberships,
    });
  }, [selected]);

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (enrollmentFilter !== 'all' ? 1 : 0) +
    (courseFilter !== 'all' ? 1 : 0);

  const filterButtonLabel =
    activeFilterCount === 0
      ? 'Filter'
      : statusFilter !== 'all' && activeFilterCount === 1
        ? `Filter: ${statusFilter === 'active' ? 'Active' : 'Blocked'}`
        : `Filter (${activeFilterCount})`;

  return (
    <div className="space-y-5">
      {/* Search Bar + Right-Side Dropdown Filter Button (No heading/subheading above) */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search students"
            placeholder="Search student name, @username, Telegram ID, or mobile"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full h-11 pl-10 pr-9 text-sm rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface placeholder:text-slate-400 dark:placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
              aria-label="Clear search"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-on-surface absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Custom Dropdown Filter Button */}
        <div ref={filterRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setFilterOpen((v) => !v)}
            aria-haspopup="true"
            aria-expanded={filterOpen}
            aria-label="Filter students"
            className={`inline-flex items-center gap-2 h-11 px-3.5 sm:px-4 rounded-[12px] border text-xs font-semibold transition-colors duration-[120ms] whitespace-nowrap cursor-pointer ${
              activeFilterCount > 0
                ? 'border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                : 'border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-800 dark:text-on-surface hover:bg-slate-50 dark:hover:bg-surface-high'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>{filterButtonLabel}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${filterOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {filterOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container shadow-xl p-4 space-y-4 z-30 animate-surface-enter">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-900 dark:text-on-surface">
                  Filter Students
                </p>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setEnrollmentFilter('all');
                      setCourseFilter('all');
                      setPage(1);
                    }}
                    className="text-[11px] font-semibold text-[var(--brand-text)] hover:underline cursor-pointer"
                  >
                    Reset all
                  </button>
                )}
              </div>

              {/* Account Status */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-outline">
                  Account Status
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    ['all', 'All'],
                    ['active', 'Active'],
                    ['blocked', 'Blocked'],
                  ] as const).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setStatusFilter(val);
                        setPage(1);
                      }}
                      className={`h-8 rounded-[8px] text-xs font-medium border transition-colors cursor-pointer ${
                        statusFilter === val
                          ? 'border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                          : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Enrollment Filter */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-outline">
                  Course Enrollment
                </p>
                <div className="space-y-1">
                  {([
                    ['all', 'Any Enrollment'],
                    ['enrolled', 'Enrolled Students'],
                    ['not_enrolled', 'Not Enrolled'],
                  ] as const).map(([val, label]) => {
                    const selectedOpt = enrollmentFilter === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setEnrollmentFilter(val);
                          setPage(1);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] text-xs transition-colors cursor-pointer ${
                          selectedOpt
                            ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                            : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                        }`}
                      >
                        <span>{label}</span>
                        {selectedOpt && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Specific Course Filter */}
              {courses.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-outline">
                    Enrolled in Course
                  </p>
                  <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCourseFilter('all');
                        setPage(1);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] text-xs transition-colors cursor-pointer ${
                        courseFilter === 'all'
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                          : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                      }`}
                    >
                      <span>All Courses</span>
                      {courseFilter === 'all' && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                    {courses.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCourseFilter(c.id);
                          setPage(1);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] text-xs text-left transition-colors cursor-pointer ${
                          courseFilter === c.id
                            ? 'bg-[var(--brand-soft)] text-[var(--brand-text)] font-semibold'
                            : 'text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high'
                        }`}
                      >
                        <span className="truncate">{c.name}</span>
                        {courseFilter === c.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Student Cards Grid (10 items per page) */}
      {loading && students.length === 0 ? (
        <AppPreloader variant="admin_students" fullScreen={false} message="Loading students..." />
      ) : paginated.items.length === 0 ? (
        <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-2">
          <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
            No matching students found
          </p>
          <p className="text-xs text-slate-500 dark:text-outline">
            {search || activeFilterCount > 0
              ? 'Try clearing your search or filter selections.'
              : 'Registered Telegram Mini App students will appear here.'}
          </p>
          {(search || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setEnrollmentFilter('all');
                setCourseFilter('all');
                setPage(1);
              }}
              className="mt-2 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
            >
              Clear search &amp; filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {paginated.items.map((st) => {
            const activeCourses = st.enrollments.filter((e) => e.status === 'active').length;
            const totalEnrolled = st.enrollments.length;
            const cbtCount = st.cbtCount ?? 0;
            const liveCount = st.liveExamCount ?? st.examCount ?? 0;
            const groupsCount = st.activeGroupsCount ?? 0;
            const isBlocked = st.status === 'blocked';

            return (
              <article
                key={st.id}
                className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-5 flex flex-col justify-between gap-4 hover:border-[var(--brand-border)] transition-colors duration-[120ms]"
              >
                {/* Top Identity Row */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <StudentAvatar name={st.name} avatarUrl={st.avatarProxyUrl} size="md" />
                    <div className="min-w-0">
                      <h3 className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface truncate">
                        {st.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-on-surface-variant font-mono tabular-nums truncate mt-0.5">
                        {st.telegramUsername ? `@${st.telegramUsername.replace(/^@/, '')} · ` : ''}
                        ID {st.telegramId}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold capitalize shrink-0 ${
                      isBlocked
                        ? 'text-red-700 dark:text-error'
                        : 'text-emerald-700 dark:text-success'
                    }`}
                  >
                    {isBlocked ? (
                      <ShieldBan className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{st.status}</span>
                  </span>
                </div>

                {/* Clean Summary Metrics Strip */}
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/70 text-xs">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-outline">Courses</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums mt-0.5">
                      {activeCourses} active
                      {totalEnrolled > activeCourses ? ` / ${totalEnrolled}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-outline">CBT / Live</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums mt-0.5">
                      {cbtCount} CBT · {liveCount} Live
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-outline">Groups</p>
                    <p className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums mt-0.5">
                      {groupsCount} joined
                    </p>
                  </div>
                </div>

                {/* Card Actions Footer */}
                <div className="pt-3 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openProfile(st.id)}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)] text-[var(--brand-text)] hover:text-[var(--brand-on-primary)] text-xs font-semibold transition-colors duration-[120ms] cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>View Profile</span>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction === `status:${st.id}`}
                      onClick={() => toggleStatus(st)}
                      aria-label={isBlocked ? `Unblock ${st.name}` : `Block ${st.name}`}
                      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] border text-xs font-semibold transition-colors duration-[120ms] cursor-pointer disabled:opacity-50 ${
                        isBlocked
                          ? 'border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-success hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                      }`}
                    >
                      {isBlocked ? (
                        <>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Unblock</span>
                        </>
                      ) : (
                        <>
                          <ShieldBan className="w-3.5 h-3.5" />
                          <span>Block</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(st)}
                      aria-label={`Delete ${st.name}`}
                      className="h-9 w-9 inline-flex items-center justify-center rounded-[10px] border border-red-200 dark:border-red-900/60 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors duration-[120ms] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Bottom Pagination Bar (10 cards per page) */}
      {paginated.filteredCount > 0 && (
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200/80 dark:border-outline-variant">
          <p className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums">
            Showing {paginated.startIndex}–{paginated.endIndex} of {paginated.filteredCount} student
            {paginated.filteredCount === 1 ? '' : 's'}
          </p>

          <div className="flex items-center gap-1.5 self-start sm:self-auto">
            <button
              type="button"
              disabled={paginated.currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: paginated.totalPages }, (_, i) => i + 1)
                .filter(
                  (num) =>
                    num === 1 ||
                    num === paginated.totalPages ||
                    Math.abs(num - paginated.currentPage) <= 1,
                )
                .map((num, idx, arr) => {
                  const prevNum = arr[idx - 1];
                  const showGap = prevNum && num - prevNum > 1;
                  const isCurrent = num === paginated.currentPage;
                  return (
                    <span key={num} className="inline-flex items-center gap-1">
                      {showGap && (
                        <span className="px-1.5 text-xs text-slate-400 dark:text-outline">
                          ...
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPage(num)}
                        aria-current={isCurrent ? 'page' : undefined}
                        className={`h-9 min-w-9 px-2.5 rounded-[10px] text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                            : 'border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high'
                        }`}
                      >
                        {num}
                      </button>
                    </span>
                  );
                })}
            </div>

            <button
              type="button"
              disabled={paginated.currentPage >= paginated.totalPages}
              onClick={() => setPage((p) => Math.min(paginated.totalPages, p + 1))}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs font-semibold text-slate-700 dark:text-on-surface disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-surface-high transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Full Student Profile Overlay */}
      {(selected || profileLoading) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected ? `${selected.student.name} Profile` : 'Loading student profile'}
          className="fixed inset-0 z-50 flex justify-end bg-[#02101A]/75 backdrop-blur-xs"
          onClick={() => {
            if (!profileLoading) setSelected(null);
          }}
        >
          <div
            className="w-full max-w-2xl h-full bg-white dark:bg-surface border-l border-slate-200 dark:border-outline-variant shadow-2xl flex flex-col animate-surface-enter"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Overlay Sticky Header */}
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-low flex items-center justify-between gap-4 shrink-0">
              {profileLoading || !selected ? (
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full shimmer" />
                  <div className="space-y-1.5">
                    <div className="h-4 w-36 rounded-md shimmer" />
                    <div className="h-3 w-24 rounded-md shimmer" />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3.5 min-w-0">
                  <StudentAvatar
                    name={selected.student.name}
                    avatarUrl={selected.student.avatarProxyUrl}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface truncate">
                        {selected.student.name}
                      </h3>
                      <span
                        className={`text-xs font-semibold capitalize shrink-0 ${
                          selected.student.status === 'blocked'
                            ? 'text-red-700 dark:text-error'
                            : 'text-emerald-700 dark:text-success'
                        }`}
                      >
                        · {selected.student.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-on-surface-variant font-mono tabular-nums truncate">
                      {selected.student.telegramUsername
                        ? `@${selected.student.telegramUsername.replace(/^@/, '')} · `
                        : ''}
                      ID {selected.student.telegramId}
                      {selected.student.mobile ? ` · ${selected.student.mobile}` : ''}
                    </p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close student profile overlay"
                className="h-9 w-9 inline-flex items-center justify-center rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Overlay Scrollable Content */}
            {profileLoading || !selected ? (
              <div className="p-5 sm:p-6 flex-1 overflow-y-auto">
                <AppPreloader variant="admin_student_profile" fullScreen={false} message="Loading student profile..." />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
                {/* Account Metadata + Primary Controls (Block/Unblock & Delete) */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-200 dark:border-outline-variant">
                  <div className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums space-y-0.5">
                    <p>
                      Joined:{' '}
                      {new Date(selected.student.registeredAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                    <p>
                      Last active:{' '}
                      {new Date(selected.student.lastActiveAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction === `status:${selected.student.id}`}
                      onClick={() => toggleStatus(selected.student)}
                      className={`inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded-[10px] border transition-colors cursor-pointer disabled:opacity-50 ${
                        selected.student.status === 'active'
                          ? 'border-amber-300 dark:border-amber-800 text-amber-800 dark:text-primary hover:bg-amber-50 dark:hover:bg-amber-950/30'
                          : 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-success hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                      }`}
                    >
                      {selected.student.status === 'active' ? (
                        <>
                          <ShieldBan className="w-3.5 h-3.5" />
                          <span>Block Student</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Unblock Student</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(selected.student)}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded-[10px] border border-red-200 dark:border-red-900/70 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Student</span>
                    </button>
                  </div>
                </div>

                {/* Course-Scoped Enrollments, Groups, CBT & Live Exams (Collapsible per Enrolled Course) */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      Enrolled Courses, Groups &amp; Exams ({courseProfiles.length})
                    </h4>
                  </div>

                  {courseProfiles.length === 0 ? (
                    <div className="p-6 rounded-[14px] border border-dashed border-slate-200 dark:border-outline-variant text-center text-xs text-slate-500 dark:text-outline">
                      Not enrolled in any course yet. Course groups, CBT tests, and live exams appear here once enrolled.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {courseProfiles.map((cp) => {
                        const isExpanded = Boolean(expandedCourses[cp.courseId]);
                        const totalTests = cp.cbtAttempts.length + cp.liveExams.length;

                        return (
                          <div
                            key={cp.courseId}
                            className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden"
                          >
                            {/* Collapsible Header Row + Non-nested Course Actions */}
                            <div className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                onClick={() => toggleCourseExpanded(cp.courseId)}
                                className="flex-1 min-w-0 text-left group cursor-pointer focus-visible:outline-none"
                              >
                                <div className="flex items-center gap-2">
                                  <BookOpen className="w-4 h-4 text-[var(--brand-text)] shrink-0" />
                                  <h5 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate group-hover:text-[var(--brand-text)] transition-colors">
                                    {cp.courseName}
                                  </h5>
                                  <ChevronDown
                                    className={`w-4 h-4 text-slate-400 dark:text-outline shrink-0 transition-transform duration-150 ${
                                      isExpanded ? 'rotate-180 text-[var(--brand-text)]' : ''
                                    }`}
                                  />
                                </div>

                                <p className="text-xs text-slate-500 dark:text-outline mt-1 font-mono tabular-nums">
                                  <span
                                    className={`font-sans font-semibold capitalize ${
                                      cp.isActive
                                        ? 'text-emerald-700 dark:text-success'
                                        : 'text-slate-500 dark:text-outline'
                                    }`}
                                  >
                                    {cp.enrollment.status}
                                  </span>{' '}
                                  · {cp.enrollment.source.replace('_', ' ')} · Enrolled{' '}
                                  {new Date(cp.enrollment.grantedAt).toLocaleDateString('en-IN', {
                                    day: 'numeric',
                                    month: 'short',
                                    year: 'numeric',
                                  })}{' '}
                                  · Exp{' '}
                                  {new Date(cp.enrollment.expiresAt).toLocaleDateString('en-IN', {
                                    day: 'numeric',
                                    month: 'short',
                                    year: 'numeric',
                                  })}
                                </p>

                                <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-1.5 font-mono tabular-nums">
                                  {cp.group ? `${cp.group.groupName} (${cp.group.status})` : 'No group'} ·{' '}
                                  {cp.cbtAttempts.length} CBT · {cp.liveExams.length} Live
                                </p>
                              </button>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    downloadProtectedPdf(
                                      `/api/admin/enrollments/${cp.enrollment.id}/receipt`,
                                      'Enrollment_Receipt.pdf',
                                      'admin',
                                    ).catch((err) =>
                                      toast.error(err instanceof Error ? err.message : 'Receipt failed.'),
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-[var(--brand-text)] hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Receipt</span>
                                </button>

                                {cp.isActive && (
                                  <button
                                    type="button"
                                    disabled={busyAction === `revoke:${cp.courseId}`}
                                    onClick={() => revokeAccess(cp.courseId)}
                                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[8px] border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" />
                                    <span>Remove from Course</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Collapsible Body: Telegram Group, CBT Exams, Live Exams & Full Test List */}
                            {isExpanded && (
                              <div className="px-4 pb-4 pt-3 border-t border-slate-100 dark:border-outline-variant/70 space-y-3 bg-slate-50/50 dark:bg-surface-high/30">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                                  <div className="flex items-start gap-2">
                                    <MessageSquare className="w-3.5 h-3.5 text-slate-400 dark:text-outline mt-0.5 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[11px] text-slate-500 dark:text-outline">Telegram Group</p>
                                      <p className="font-medium text-slate-900 dark:text-on-surface truncate">
                                        {cp.group ? `${cp.group.groupName} (${cp.group.status})` : 'No group joined'}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-start gap-2">
                                    <Layers className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[11px] text-slate-500 dark:text-outline">CBT Exams Given</p>
                                      <p className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums">
                                        {cp.cbtAttempts.length} attempt{cp.cbtAttempts.length === 1 ? '' : 's'}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-start gap-2">
                                    <Radio className="w-3.5 h-3.5 text-sky-500 mt-0.5 shrink-0" />
                                    <div className="min-w-0">
                                      <p className="text-[11px] text-slate-500 dark:text-outline">Live Exams Given</p>
                                      <p className="font-mono font-semibold text-slate-900 dark:text-on-surface tabular-nums">
                                        {cp.liveExams.length} exam{cp.liveExams.length === 1 ? '' : 's'}
                                      </p>
                                    </div>
                                  </div>
                                </div>

                                {totalTests === 0 ? (
                                  <p className="pt-2.5 border-t border-slate-100 dark:border-outline-variant/70 text-xs text-slate-500 dark:text-outline">
                                    No CBT tests or live exams attempted in this course yet.
                                  </p>
                                ) : (
                                  <div className="pt-2.5 border-t border-slate-100 dark:border-outline-variant/70 max-h-64 overflow-y-auto space-y-1.5 pr-1 text-xs">
                                    {cp.cbtAttempts.map((pa) => (
                                      <div key={pa.id} className="flex items-center justify-between gap-3">
                                        <span className="truncate text-slate-600 dark:text-on-surface-variant">
                                          CBT · {pa.setTitle}
                                        </span>
                                        <span className="font-mono tabular-nums text-slate-900 dark:text-on-surface shrink-0">
                                          {pa.result
                                            ? `${pa.result.finalScore}/${pa.result.maxMarks} (${pa.result.percentage}%)`
                                            : pa.status}
                                        </span>
                                      </div>
                                    ))}
                                    {cp.liveExams.map((es) => (
                                      <div key={es.id} className="flex items-center justify-between gap-3">
                                        <span className="truncate text-slate-600 dark:text-on-surface-variant">
                                          Live · {es.examTitle}
                                        </span>
                                        <span className="font-mono tabular-nums text-slate-900 dark:text-on-surface shrink-0">
                                          {es.result
                                            ? `${es.result.finalScore}/${es.result.maxMarks} (${es.result.percentage}%)`
                                            : es.state}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Payment History (if any) */}
                {selected.payments.length > 0 && (
                  <section className="pt-4 border-t border-slate-200 dark:border-outline-variant space-y-2.5">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4 text-[var(--brand-text)]" />
                      <span>Payment History ({selected.payments.length})</span>
                    </h4>
                    <div className="divide-y divide-slate-100 dark:divide-outline-variant rounded-[12px] border border-slate-200 dark:border-outline-variant overflow-hidden">
                      {selected.payments.map((p) => (
                        <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-on-surface truncate">
                              {p.courseName}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-outline truncate">
                              {p.orderCode} {p.utrReference ? `· Ref ${p.utrReference}` : ''} ·{' '}
                              {new Date(p.createdAt).toLocaleDateString('en-IN')}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-on-surface">
                              ₹{p.expectedAmount.toLocaleString('en-IN')}
                            </p>
                            <p
                              className={`text-[11px] font-semibold capitalize ${
                                p.status === 'verified'
                                  ? 'text-emerald-700 dark:text-success'
                                  : p.status === 'verification_pending'
                                    ? 'text-amber-700 dark:text-primary'
                                    : 'text-red-700 dark:text-error'
                              }`}
                            >
                              {p.status.replace('_', ' ')}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Audit Trail */}
                {selected.auditLogs.length > 0 && (
                  <section className="pt-4 border-t border-slate-200 dark:border-outline-variant space-y-1.5">
                    <h4 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                      Admin Activity Log
                    </h4>
                    <div className="space-y-1">
                      {selected.auditLogs.slice(0, 8).map((l) => (
                        <p key={l.id} className="text-xs text-slate-500 dark:text-outline">
                          <span className="font-semibold text-slate-700 dark:text-on-surface-variant">
                            {l.action}
                          </span>{' '}
                          — {l.details}
                        </p>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Student Confirmation Overlay */}
      {deleteTarget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-student-title"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#02101A]/80 backdrop-blur-xs"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            className="w-full max-w-md rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 shadow-2xl space-y-4 animate-surface-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-[12px] bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-error flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="delete-student-title"
                  className="font-display text-base font-bold text-slate-900 dark:text-on-surface"
                >
                  Delete Student Account?
                </h3>
                <p className="text-xs text-slate-600 dark:text-on-surface-variant mt-1 leading-relaxed">
                  You are about to permanently delete <strong>{deleteTarget.name}</strong> (ID{' '}
                  <span className="font-mono">{deleteTarget.telegramId}</span>). All course
                  enrollments, CBT &amp; live exam attempts, payments, and active Telegram group
                  memberships will be removed.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDeleteStudent}
                className="h-9 px-4 rounded-[10px] bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
