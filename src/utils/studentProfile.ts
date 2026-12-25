export type StudentStatusFilter = 'all' | 'active' | 'blocked';
export type StudentEnrollmentFilter = 'all' | 'enrolled' | 'not_enrolled';

export interface StudentCardSummary {
  id: string;
  name: string;
  telegramId: string;
  telegramUsername: string;
  avatarProxyUrl?: string;
  mobile: string;
  status: 'active' | 'blocked';
  registeredAt: string;
  lastActiveAt: string;
  enrollments: Array<{
    id?: string;
    courseId: string;
    courseName: string;
    status: string;
    grantedAt?: string;
    expiresAt: string;
  }>;
  paymentsCount: number;
  examCount: number;
  cbtCount?: number;
  liveExamCount?: number;
  activeGroupsCount?: number;
}

export interface StudentFilterOptions {
  search: string;
  statusFilter: StudentStatusFilter;
  enrollmentFilter: StudentEnrollmentFilter;
  courseId?: string;
  page: number;
  pageSize?: number;
}

export interface PaginatedStudentsResult<T> {
  items: T[];
  filteredCount: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function filterAndPaginateStudents<T extends StudentCardSummary>(
  students: T[],
  options: StudentFilterOptions,
): PaginatedStudentsResult<T> {
  const pageSize = Math.max(1, options.pageSize ?? 10);
  const query = options.search.trim().toLowerCase().replace(/^@+/, '');

  const filtered = students.filter((st) => {
    if (options.statusFilter !== 'all' && st.status !== options.statusFilter) {
      return false;
    }

    const activeEnrollments = st.enrollments.filter((e) => e.status === 'active');
    if (options.enrollmentFilter === 'enrolled' && activeEnrollments.length === 0) {
      return false;
    }
    if (options.enrollmentFilter === 'not_enrolled' && activeEnrollments.length > 0) {
      return false;
    }

    if (options.courseId && options.courseId !== 'all') {
      const hasCourse = st.enrollments.some((e) => e.courseId === options.courseId);
      if (!hasCourse) return false;
    }

    if (!query) return true;
    return (
      st.name.toLowerCase().includes(query) ||
      st.telegramId.toLowerCase().includes(query) ||
      st.telegramUsername.toLowerCase().replace(/^@+/, '').includes(query) ||
      (st.mobile && st.mobile.toLowerCase().includes(query))
    );
  });

  const filteredCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const currentPage = Math.min(Math.max(1, Math.floor(options.page) || 1), totalPages);
  const startOffset = (currentPage - 1) * pageSize;
  const items = filtered.slice(startOffset, startOffset + pageSize);

  return {
    items,
    filteredCount,
    totalPages,
    currentPage,
    startIndex: filteredCount === 0 ? 0 : startOffset + 1,
    endIndex: Math.min(filteredCount, startOffset + items.length),
  };
}

export interface StudentEnrollmentRecord {
  id: string;
  courseId: string;
  courseName: string;
  source: string;
  status: string;
  grantedAt: string;
  expiresAt: string;
}

export interface StudentCbtRecord {
  id: string;
  mcqSetId: string;
  setTitle: string;
  courseId?: string;
  courseName?: string;
  status: string;
  submittedAt?: string;
  startedAt?: string;
  result?: { finalScore: number; maxMarks: number; percentage: number };
}

export interface StudentLiveExamRecord {
  id: string;
  examinationId: string;
  examTitle: string;
  courseId?: string;
  courseName?: string;
  state: string;
  submittedAt?: string;
  result?: { finalScore: number; maxMarks: number; percentage: number };
  rank?: number;
}

export interface StudentGroupRecord {
  id: string;
  communityId: string;
  courseId?: string;
  groupName: string;
  status: string;
  joinedAt?: string;
  removedAt?: string;
}

export interface CourseScopedStudentProfile {
  courseId: string;
  courseName: string;
  enrollment: StudentEnrollmentRecord;
  isActive: boolean;
  group: StudentGroupRecord | null;
  cbtAttempts: StudentCbtRecord[];
  liveExams: StudentLiveExamRecord[];
}

export function buildCourseScopedProfiles(input: {
  enrollments: StudentEnrollmentRecord[];
  practiceAttempts: StudentCbtRecord[];
  examSessions: StudentLiveExamRecord[];
  memberships: StudentGroupRecord[];
}): CourseScopedStudentProfile[] {
  if (!input.enrollments || input.enrollments.length === 0) {
    return [];
  }

  // Keep one profile per enrolled course (preferring latest/active enrollment if duplicates exist)
  const sortedEnrollments = [...input.enrollments].sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return (b.grantedAt || '').localeCompare(a.grantedAt || '');
  });

  const seenCourseIds = new Set<string>();
  const profiles: CourseScopedStudentProfile[] = [];

  for (const enrollment of sortedEnrollments) {
    if (seenCourseIds.has(enrollment.courseId)) continue;
    seenCourseIds.add(enrollment.courseId);

    const cbtAttempts = input.practiceAttempts.filter(
      (a) => a.courseId === enrollment.courseId && a.status === 'submitted',
    );
    const liveExams = input.examSessions.filter(
      (s) => s.courseId === enrollment.courseId,
    );
    const group =
      input.memberships.find((m) => m.courseId === enrollment.courseId) || null;

    profiles.push({
      courseId: enrollment.courseId,
      courseName: enrollment.courseName,
      enrollment,
      isActive: enrollment.status === 'active',
      group,
      cbtAttempts,
      liveExams,
    });
  }

  return profiles;
}
