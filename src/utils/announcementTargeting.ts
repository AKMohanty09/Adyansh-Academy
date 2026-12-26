import type {
  Announcement,
  AnnouncementRecipientScope,
  Course,
  CourseEnrollment,
  Student,
} from '../shared/types';

export interface TargetResolutionResult {
  recipients: Student[];
  excludedBlockedCount: number;
  reasonIfEmpty?: string;
}

export function isEnrollmentCurrentlyActive(enrollment: CourseEnrollment, nowMs = Date.now()): boolean {
  if (enrollment.status !== 'active') return false;
  const expMs = new Date(enrollment.expiresAt).getTime();
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function resolveAnnouncementRecipients(params: {
  students: Student[];
  enrollments: CourseEnrollment[];
  recipientScope: AnnouncementRecipientScope;
  courseId?: string;
  studentId?: string;
  nowMs?: number;
}): TargetResolutionResult {
  const { students, enrollments, recipientScope, courseId, studentId, nowMs = Date.now() } = params;

  const activeEnrollments = enrollments.filter((e) => isEnrollmentCurrentlyActive(e, nowMs));
  const anyEnrolledStudentIds = new Set(activeEnrollments.map((e) => e.studentId));

  if (recipientScope === 'single_student') {
    const match = students.find((s) => s.id === studentId);
    if (!match) {
      return { recipients: [], excludedBlockedCount: 0, reasonIfEmpty: 'Selected student not found.' };
    }
    if (match.status !== 'active') {
      return {
        recipients: [],
        excludedBlockedCount: 1,
        reasonIfEmpty: 'Selected student is currently blocked and cannot receive announcements.',
      };
    }
    return { recipients: [match], excludedBlockedCount: 0 };
  }

  if (recipientScope === 'course_group') {
    return {
      recipients: [],
      excludedBlockedCount: 0,
      reasonIfEmpty: courseId
        ? undefined
        : 'Please select a course with a linked Telegram group.',
    };
  }

  if (recipientScope === 'course_students') {
    if (!courseId) {
      return { recipients: [], excludedBlockedCount: 0, reasonIfEmpty: 'Please select a course first.' };
    }
    const courseStudentIds = new Set(
      activeEnrollments.filter((e) => e.courseId === courseId).map((e) => e.studentId),
    );
    const matching = students.filter((s) => courseStudentIds.has(s.id));
    const active = matching.filter((s) => s.status === 'active');
    return {
      recipients: active,
      excludedBlockedCount: matching.length - active.length,
      reasonIfEmpty: active.length === 0 ? 'No active enrolled students found in this course.' : undefined,
    };
  }

  if (recipientScope === 'not_enrolled_students') {
    const matching = students.filter((s) => !anyEnrolledStudentIds.has(s.id));
    const active = matching.filter((s) => s.status === 'active');
    return {
      recipients: active,
      excludedBlockedCount: matching.length - active.length,
      reasonIfEmpty: active.length === 0 ? 'Every active student is already enrolled in at least one course.' : undefined,
    };
  }

  if (recipientScope === 'enrolled_any_students') {
    const matching = students.filter((s) => anyEnrolledStudentIds.has(s.id));
    const active = matching.filter((s) => s.status === 'active');
    return {
      recipients: active,
      excludedBlockedCount: matching.length - active.length,
      reasonIfEmpty: active.length === 0 ? 'No students currently hold an active course enrollment.' : undefined,
    };
  }

  const active = students.filter((s) => s.status === 'active');
  return {
    recipients: active,
    excludedBlockedCount: students.length - active.length,
    reasonIfEmpty: active.length === 0 ? 'No active registered students found.' : undefined,
  };
}

export function getDueScheduledAnnouncements(
  announcements: Announcement[],
  nowMs = Date.now(),
): Announcement[] {
  return announcements.filter((a) => {
    if (a.status !== 'scheduled' || !a.scheduledFor) return false;
    const dueMs = new Date(a.scheduledFor).getTime();
    if (!Number.isFinite(dueMs)) return false;
    return dueMs <= nowMs;
  });
}

export function countAudienceVariants(params: {
  students: Student[];
  enrollments: CourseEnrollment[];
  courses: Course[];
  nowMs?: number;
}): {
  allActiveCount: number;
  notEnrolledCount: number;
  enrolledAnyCount: number;
  byCourseId: Record<string, number>;
} {
  const { students, enrollments, courses, nowMs = Date.now() } = params;
  const activeStudents = students.filter((s) => s.status === 'active');
  const activeStudentIdSet = new Set(activeStudents.map((s) => s.id));
  const activeEnrollments = enrollments.filter(
    (e) => activeStudentIdSet.has(e.studentId) && isEnrollmentCurrentlyActive(e, nowMs),
  );
  const enrolledAnySet = new Set(activeEnrollments.map((e) => e.studentId));
  const byCourseId: Record<string, number> = {};
  for (const c of courses) {
    byCourseId[c.id] = new Set(
      activeEnrollments.filter((e) => e.courseId === c.id).map((e) => e.studentId),
    ).size;
  }
  return {
    allActiveCount: activeStudents.length,
    enrolledAnyCount: enrolledAnySet.size,
    notEnrolledCount: activeStudents.filter((s) => !enrolledAnySet.has(s.id)).length,
    byCourseId,
  };
}

export function describeAnnouncementAudience(params: {
  recipientScope?: AnnouncementRecipientScope;
  courseName?: string;
  groupName?: string;
  studentName?: string;
}): string {
  switch (params.recipientScope) {
    case 'course_group':
      if (params.groupName) return `Group: ${params.groupName}`;
      return params.courseName ? `Course Group: ${params.courseName}` : 'Course Telegram Group';
    case 'single_student':
      return params.studentName ? `Student: ${params.studentName}` : 'Single Student';
    case 'not_enrolled_students':
      return 'Not Enrolled in Any Course';
    case 'enrolled_any_students':
      return 'Enrolled Students (Any Course)';
    case 'all_students':
      return 'All Active Students';
    case 'course_students':
    default:
      return params.courseName ? `Course: ${params.courseName}` : 'All Students';
  }
}
