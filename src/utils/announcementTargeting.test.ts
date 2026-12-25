import test from 'node:test';
import assert from 'node:assert/strict';
import type { Announcement, Course, CourseEnrollment, Student } from '../shared/types';
import {
  countAudienceVariants,
  getDueScheduledAnnouncements,
  resolveAnnouncementRecipients,
} from './announcementTargeting';

const NOW = new Date('2026-12-24T10:00:00.000Z').getTime();
const FUTURE = '2027-01-15T10:00:00.000Z';
const PAST = '2026-12-20T10:00:00.000Z';

const students: Student[] = [
  {
    id: 'st-1',
    name: 'Aarav',
    telegramId: '1001',
    telegramUsername: 'aarav',
    avatarUrl: '',
    mobile: '',
    status: 'active',
    registeredAt: PAST,
    lastActiveAt: PAST,
  },
  {
    id: 'st-2',
    name: 'Diya',
    telegramId: '1002',
    telegramUsername: 'diya',
    avatarUrl: '',
    mobile: '',
    status: 'active',
    registeredAt: PAST,
    lastActiveAt: PAST,
  },
  {
    id: 'st-3',
    name: 'Kabir',
    telegramId: '1003',
    telegramUsername: 'kabir',
    avatarUrl: '',
    mobile: '',
    status: 'active',
    registeredAt: PAST,
    lastActiveAt: PAST,
  },
  {
    id: 'st-4',
    name: 'Blocked User',
    telegramId: '1004',
    telegramUsername: 'blocked',
    avatarUrl: '',
    mobile: '',
    status: 'blocked',
    registeredAt: PAST,
    lastActiveAt: PAST,
  },
];

const courses: Course[] = [
  {
    id: 'c-1',
    name: 'CDS Maths',
    description: '',
    thumbnailUrl: '',
    isFree: false,
    priceInr: 499,
    validityDays: 180,
    status: 'published',
    sortOrder: 1,
    createdAt: PAST,
    updatedAt: PAST,
  },
  {
    id: 'c-2',
    name: 'AFCAT GS',
    description: '',
    thumbnailUrl: '',
    isFree: false,
    priceInr: 299,
    validityDays: 90,
    status: 'published',
    sortOrder: 2,
    createdAt: PAST,
    updatedAt: PAST,
  },
];

const enrollments: CourseEnrollment[] = [
  { id: 'e-1', studentId: 'st-1', courseId: 'c-1', source: 'payment', grantedAt: PAST, expiresAt: FUTURE, status: 'active' },
  { id: 'e-2', studentId: 'st-2', courseId: 'c-2', source: 'payment', grantedAt: PAST, expiresAt: PAST, status: 'active' }, // expired!
  { id: 'e-3', studentId: 'st-4', courseId: 'c-1', source: 'admin_grant', grantedAt: PAST, expiresAt: FUTURE, status: 'active' }, // blocked student
];

test('resolveAnnouncementRecipients resolves course, single, not-enrolled, enrolled-any, and all variants cleanly', () => {
  const courseRes = resolveAnnouncementRecipients({
    students,
    enrollments,
    recipientScope: 'course_students',
    courseId: 'c-1',
    nowMs: NOW,
  });
  assert.deepEqual(courseRes.recipients.map((s) => s.id), ['st-1']);
  assert.equal(courseRes.excludedBlockedCount, 1);

  const notEnrolledRes = resolveAnnouncementRecipients({
    students,
    enrollments,
    recipientScope: 'not_enrolled_students',
    nowMs: NOW,
  });
  // st-2 had expired enrollment, st-3 never enrolled; st-4 is enrolled & blocked
  assert.deepEqual(notEnrolledRes.recipients.map((s) => s.id), ['st-2', 'st-3']);

  const enrolledAnyRes = resolveAnnouncementRecipients({
    students,
    enrollments,
    recipientScope: 'enrolled_any_students',
    nowMs: NOW,
  });
  assert.deepEqual(enrolledAnyRes.recipients.map((s) => s.id), ['st-1']);

  const singleRes = resolveAnnouncementRecipients({
    students,
    enrollments,
    recipientScope: 'single_student',
    studentId: 'st-3',
    nowMs: NOW,
  });
  assert.deepEqual(singleRes.recipients.map((s) => s.id), ['st-3']);

  const singleBlocked = resolveAnnouncementRecipients({
    students,
    enrollments,
    recipientScope: 'single_student',
    studentId: 'st-4',
    nowMs: NOW,
  });
  assert.equal(singleBlocked.recipients.length, 0);
  assert.equal(singleBlocked.excludedBlockedCount, 1);
});

test('countAudienceVariants computes accurate live variant totals', () => {
  const counts = countAudienceVariants({ students, enrollments, courses, nowMs: NOW });
  assert.equal(counts.allActiveCount, 3);
  assert.equal(counts.enrolledAnyCount, 1);
  assert.equal(counts.notEnrolledCount, 2);
  assert.equal(counts.byCourseId['c-1'], 1);
  assert.equal(counts.byCourseId['c-2'], 0);
});

test('getDueScheduledAnnouncements returns only scheduled announcements whose time has passed', () => {
  const list: Announcement[] = [
    {
      id: 'a-due',
      title: 'Due',
      body: 'Body',
      targetType: 'bot_broadcast',
      status: 'scheduled',
      scheduledFor: '2026-12-24T09:59:00.000Z',
      recipientCount: 0,
      createdAt: PAST,
    },
    {
      id: 'a-future',
      title: 'Future',
      body: 'Body',
      targetType: 'bot_broadcast',
      status: 'scheduled',
      scheduledFor: '2026-12-24T11:00:00.000Z',
      recipientCount: 0,
      createdAt: PAST,
    },
    {
      id: 'a-sent',
      title: 'Sent',
      body: 'Body',
      targetType: 'bot_broadcast',
      status: 'sent',
      scheduledFor: '2026-12-24T08:00:00.000Z',
      recipientCount: 4,
      createdAt: PAST,
    },
  ];
  const due = getDueScheduledAnnouncements(list, NOW);
  assert.deepEqual(due.map((a) => a.id), ['a-due']);
});
