import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCourseScopedProfiles,
  filterAndPaginateStudents,
  type StudentCardSummary,
} from './studentProfile.ts';

function makeStudent(idx: number, overrides: Partial<StudentCardSummary> = {}): StudentCardSummary {
  return {
    id: `st_${idx}`,
    name: `Student ${idx}`,
    telegramId: `1000${idx}`,
    telegramUsername: `student_${idx}`,
    mobile: '',
    status: idx % 4 === 0 ? 'blocked' : 'active',
    registeredAt: '2026-12-01T10:00:00Z',
    lastActiveAt: '2026-12-22T10:00:00Z',
    enrollments:
      idx % 3 === 0
        ? []
        : [{ courseId: 'c1', courseName: 'Indian Polity', status: 'active', expiresAt: '2027-06-01T00:00:00Z' }],
    paymentsCount: 1,
    examCount: 2,
    ...overrides,
  };
}

test('filterAndPaginateStudents returns strict 10-per-page slices and clamps out-of-range pages', () => {
  const list = Array.from({ length: 24 }, (_, i) => makeStudent(i + 1));

  const page1 = filterAndPaginateStudents(list, {
    search: '',
    statusFilter: 'all',
    enrollmentFilter: 'all',
    page: 1,
    pageSize: 10,
  });
  assert.equal(page1.filteredCount, 24);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.items.length, 10);
  assert.equal(page1.startIndex, 1);
  assert.equal(page1.endIndex, 10);

  const page3 = filterAndPaginateStudents(list, {
    search: '',
    statusFilter: 'all',
    enrollmentFilter: 'all',
    page: 99, // clamps to 3
    pageSize: 10,
  });
  assert.equal(page3.currentPage, 3);
  assert.equal(page3.items.length, 4);
  assert.equal(page3.startIndex, 21);
  assert.equal(page3.endIndex, 24);
});

test('filterAndPaginateStudents filters by @username, status, enrollment, and course', () => {
  const list: StudentCardSummary[] = [
    makeStudent(1, { name: 'Aarav', telegramUsername: 'aarav_upsc', status: 'active', enrollments: [{ courseId: 'c1', courseName: 'Polity', status: 'active', expiresAt: '2027-01-01' }] }),
    makeStudent(2, { name: 'Priya', telegramUsername: 'priya_gs', status: 'blocked', enrollments: [{ courseId: 'c2', courseName: 'History', status: 'active', expiresAt: '2027-01-01' }] }),
    makeStudent(3, { name: 'Rohan', telegramUsername: 'rohan_03', status: 'active', enrollments: [] }),
  ];

  const byHandle = filterAndPaginateStudents(list, {
    search: '@aarav',
    statusFilter: 'all',
    enrollmentFilter: 'all',
    page: 1,
  });
  assert.equal(byHandle.filteredCount, 1);
  assert.equal(byHandle.items[0].id, 'st_1');

  const blockedOnly = filterAndPaginateStudents(list, {
    search: '',
    statusFilter: 'blocked',
    enrollmentFilter: 'all',
    page: 1,
  });
  assert.equal(blockedOnly.filteredCount, 1);
  assert.equal(blockedOnly.items[0].name, 'Priya');

  const notEnrolled = filterAndPaginateStudents(list, {
    search: '',
    statusFilter: 'all',
    enrollmentFilter: 'not_enrolled',
    page: 1,
  });
  assert.equal(notEnrolled.filteredCount, 1);
  assert.equal(notEnrolled.items[0].name, 'Rohan');

  const byCourse = filterAndPaginateStudents(list, {
    search: '',
    statusFilter: 'all',
    enrollmentFilter: 'all',
    courseId: 'c2',
    page: 1,
  });
  assert.equal(byCourse.filteredCount, 1);
  assert.equal(byCourse.items[0].name, 'Priya');
});

test('buildCourseScopedProfiles returns empty array when student has no enrollments and scopes stats only to enrolled courses', () => {
  const empty = buildCourseScopedProfiles({
    enrollments: [],
    practiceAttempts: [{ id: 'pa1', mcqSetId: 's1', setTitle: 'Test', courseId: 'c1', status: 'submitted' }],
    examSessions: [{ id: 'es1', examinationId: 'e1', examTitle: 'Live 1', courseId: 'c1', state: 'submitted' }],
    memberships: [{ id: 'm1', communityId: 'com1', courseId: 'c1', groupName: 'Polity Group', status: 'active' }],
  });
  assert.equal(empty.length, 0);

  const scoped = buildCourseScopedProfiles({
    enrollments: [
      { id: 'en1', courseId: 'c1', courseName: 'Indian Polity', source: 'payment', status: 'active', grantedAt: '2026-12-01', expiresAt: '2027-06-01' },
      { id: 'en2', courseId: 'c2', courseName: 'Geography', source: 'admin_grant', status: 'expired', grantedAt: '2026-06-01', expiresAt: '2026-11-01' },
    ],
    practiceAttempts: [
      { id: 'pa1', mcqSetId: 's1', setTitle: 'Preamble CBT', courseId: 'c1', status: 'submitted' },
      { id: 'pa2', mcqSetId: 's2', setTitle: 'Draft CBT', courseId: 'c1', status: 'in_progress' },
      { id: 'pa3', mcqSetId: 's3', setTitle: 'Unenrolled Course CBT', courseId: 'c99', status: 'submitted' },
    ],
    examSessions: [
      { id: 'es1', examinationId: 'e1', examTitle: 'Live Polity Mock', courseId: 'c1', state: 'submitted' },
      { id: 'es2', examinationId: 'e2', examTitle: 'Live Geo Mock', courseId: 'c2', state: 'submitted' },
    ],
    memberships: [
      { id: 'm1', communityId: 'com1', courseId: 'c1', groupName: 'Polity Batch', status: 'active' },
    ],
  });

  assert.equal(scoped.length, 2);
  assert.equal(scoped[0].courseId, 'c1');
  assert.equal(scoped[0].isActive, true);
  assert.equal(scoped[0].cbtAttempts.length, 1);
  assert.equal(scoped[0].liveExams.length, 1);
  assert.equal(scoped[0].group?.groupName, 'Polity Batch');

  assert.equal(scoped[1].courseId, 'c2');
  assert.equal(scoped[1].isActive, false);
  assert.equal(scoped[1].cbtAttempts.length, 0);
  assert.equal(scoped[1].liveExams.length, 1);
  assert.equal(scoped[1].group, null);
});
