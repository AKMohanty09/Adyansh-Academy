import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeAnnouncementAudience,
  resolveAnnouncementRecipients,
} from './announcementTargeting.ts';

test('describeAnnouncementAudience formats course_group with group or course fallback', () => {
  assert.equal(
    describeAnnouncementAudience({ recipientScope: 'course_group', courseName: 'OSSSC RI', groupName: 'RI Batch 2026' }),
    'Group: RI Batch 2026',
  );
  assert.equal(
    describeAnnouncementAudience({ recipientScope: 'course_group', courseName: 'OSSSC RI' }),
    'Course Group: OSSSC RI',
  );
  assert.equal(
    describeAnnouncementAudience({ recipientScope: 'single_student', studentName: 'Aarav Das' }),
    'Student: Aarav Das',
  );
});

test('resolveAnnouncementRecipients handles course_group cleanly without student fallback', () => {
  const resWithCourse = resolveAnnouncementRecipients({
    students: [],
    enrollments: [],
    recipientScope: 'course_group',
    courseId: 'crs_1',
  });
  assert.equal(resWithCourse.recipients.length, 0);
  assert.equal(resWithCourse.reasonIfEmpty, undefined);

  const resWithoutCourse = resolveAnnouncementRecipients({
    students: [],
    enrollments: [],
    recipientScope: 'course_group',
  });
  assert.ok(resWithoutCourse.reasonIfEmpty);
});
