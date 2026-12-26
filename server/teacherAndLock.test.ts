import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSecureTempPassword,
  generateUniqueTeacherEmail,
  hashPassword,
  verifyPassword,
} from './security.ts';
import { sanitizeSvgIcon } from './svgSanitizer.ts';
import {
  GLOBAL_LIVE_QUIZ_CONFLICT_MESSAGE,
  tryAcquireGlobalLiveLock,
  releaseGlobalLiveLock,
  resetLocalGlobalLiveLockForTest,
} from './liveQuizLock.ts';
import {
  verifyTeacherOwnsCourse,
  verifyTeacherOwnsSubject,
  verifyTeacherOwnsChapter,
  verifyTeacherOwnsMcqSet,
  verifyTeacherOwnsQuestion,
} from './teacherAuth.ts';
import { store } from './store.ts';

test('generateSecureTempPassword generates strong unique CSPRNG passwords', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const pw = generateSecureTempPassword(14);
    assert.equal(pw.length, 14);
    assert.match(pw, /[A-Z]/, 'must contain uppercase');
    assert.match(pw, /[a-z]/, 'must contain lowercase');
    assert.match(pw, /[0-9]/, 'must contain digit');
    assert.match(pw, /[@#$%&*!?]/, 'must contain symbol');
    seen.add(pw);
  }
  assert.equal(seen.size, 20, 'passwords must be unique');

  // Verify Argon2id hash & verify round-trip
  const sample = generateSecureTempPassword(16);
  const hash = hashPassword(sample);
  assert.ok(hash.startsWith('$argon2id$'));
  assert.equal(verifyPassword(sample, hash), true);
  assert.equal(verifyPassword(`${sample}!`, hash), false);
});

test('generateUniqueTeacherEmail deduplicates emails cleanly', () => {
  const first = generateUniqueTeacherEmail('Ramesh Kumar Panda', [], 'adyansh.academy');
  assert.equal(first, 'ramesh.kumar@adyansh.academy');

  const second = generateUniqueTeacherEmail('Ramesh Kumar Panda', [first], 'adyansh.academy');
  assert.equal(second, 'ramesh.kumar2@adyansh.academy');

  const third = generateUniqueTeacherEmail('Ramesh Kumar Panda', [first, second], 'adyansh.academy');
  assert.equal(third, 'ramesh.kumar3@adyansh.academy');

  const accent = generateUniqueTeacherEmail('Ananya Mishra', [], 'adyansh.academy');
  assert.equal(accent, 'ananya.mishra@adyansh.academy');
});

test('sanitizeSvgIcon rejects XSS/XXE payloads and allows clean vector SVG', () => {
  const xssScript = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="10" cy="10" r="5"/></svg>';
  assert.equal(sanitizeSvgIcon(xssScript).ok, false);

  const foreignObj = '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>hi</div></foreignObject></svg>';
  assert.equal(sanitizeSvgIcon(foreignObj).ok, false);

  const doctype = '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg></svg>';
  assert.equal(sanitizeSvgIcon(doctype).ok, false);

  const jsUri = '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><circle cx="5" cy="5" r="2"/></a></svg>';
  assert.equal(sanitizeSvgIcon(jsUri).ok, false);

  const eventHandlerAndExternalHref =
    '<svg viewBox="0 0 24 24"><image href="https://evil.example/x.png" onload="alert(1)" /><path d="M0 0h24v24H0z" fill="url(https://evil.example/g)"/></svg>';
  const cleanedRes = sanitizeSvgIcon(eventHandlerAndExternalHref);
  assert.equal(cleanedRes.ok, true);
  if (cleanedRes.ok) {
    assert.ok(!/onload=/i.test(cleanedRes.sanitizedSvg), 'event handler must be stripped');
    assert.ok(!/evil\.example/i.test(cleanedRes.sanitizedSvg), 'external href/url must be stripped');
    assert.ok(cleanedRes.sanitizedSvg.includes('xmlns="http://www.w3.org/2000/svg"'));
  }

  const valid = '<svg viewBox="0 0 32 32"><defs><linearGradient id="g1"/></defs><circle cx="16" cy="16" r="12" fill="url(#g1)"/></svg>';
  const validRes = sanitizeSvgIcon(valid);
  assert.equal(validRes.ok, true);
  if (validRes.ok) {
    assert.ok(validRes.sanitizedSvg.includes('url(#g1)'));
  }
});

test('global live MCQ lock enforces single active session and exact conflict message', async () => {
  resetLocalGlobalLiveLockForTest();
  try {
    const first = await tryAcquireGlobalLiveLock({
      examId: 'exam-a',
      examTitle: 'Live Test A',
      sessionId: 'sess-a',
      courseId: 'course-1',
      courseName: 'Course 1',
      ownerRole: 'admin',
      ownerId: 'admin-1',
      ownerName: 'Admin',
    });
    assert.equal(first.ok, true);

    // Concurrent second acquisition by a teacher must fail with 409 and exact message
    const second = await tryAcquireGlobalLiveLock({
      examId: 'exam-b',
      examTitle: 'Live Test B',
      sessionId: 'sess-b',
      courseId: 'course-2',
      courseName: 'Course 2',
      ownerRole: 'teacher',
      ownerId: 'teacher-1',
      ownerName: 'Teacher 1',
    });
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.status, 409);
      assert.equal(
        second.error,
        'Another live MCQ session is currently active. Please wait until the ongoing session has been completed.',
      );
      assert.equal(second.error, GLOBAL_LIVE_QUIZ_CONFLICT_MESSAGE);
    }

    // Wrong session cannot release lock without force
    const wrongRelease = await releaseGlobalLiveLock({ sessionId: 'sess-other', force: false });
    assert.equal(wrongRelease.ok, false);
    assert.equal(wrongRelease.lock.isLocked, true);

    // Matching session releases cleanly
    const goodRelease = await releaseGlobalLiveLock({ sessionId: 'sess-a' });
    assert.equal(goodRelease.ok, true);
    assert.equal(goodRelease.lock.isLocked, false);

    // Now teacher can acquire
    const third = await tryAcquireGlobalLiveLock({
      examId: 'exam-b',
      examTitle: 'Live Test B',
      sessionId: 'sess-b',
      courseId: 'course-2',
      courseName: 'Course 2',
      ownerRole: 'teacher',
      ownerId: 'teacher-1',
      ownerName: 'Teacher 1',
    });
    assert.equal(third.ok, true);
  } finally {
    resetLocalGlobalLiveLockForTest();
  }
});

test('teacher ownership guards prevent cross-teacher access across hierarchy', () => {
  const db = store.read();
  const suffix = `__test_${Date.now()}`;
  const courseAId = `course_a${suffix}`;
  const courseBId = `course_b${suffix}`;
  const subjectAId = `subj_a${suffix}`;
  const chapterAId = `chap_a${suffix}`;
  const mcqSetAId = `set_a${suffix}`;
  const questionAId = `q_a${suffix}`;

  const teacherA = `teacher_a${suffix}`;
  const teacherB = `teacher_b${suffix}`;

  db.courses.push(
    {
      id: courseAId,
      name: 'Course A',
      description: '',
      status: 'active',
      assignedTeacherId: teacherA,
      price: 0,
      validityDays: 365,
      createdAt: new Date().toISOString(),
    } as never,
    {
      id: courseBId,
      name: 'Course B',
      description: '',
      status: 'active',
      assignedTeacherId: teacherB,
      price: 0,
      validityDays: 365,
      createdAt: new Date().toISOString(),
    } as never,
  );
  db.subjects.push({
    id: subjectAId,
    courseId: courseAId,
    name: 'Subject A',
    orderIndex: 1,
    createdAt: new Date().toISOString(),
  } as never);
  db.chapters.push({
    id: chapterAId,
    subjectId: subjectAId,
    courseId: courseAId,
    name: 'Chapter A',
    orderIndex: 1,
    createdAt: new Date().toISOString(),
  } as never);
  db.mcqSets.push({
    id: mcqSetAId,
    chapterId: chapterAId,
    name: 'Set A',
    totalQuestions: 1,
    createdAt: new Date().toISOString(),
  } as never);
  db.questions.push({
    id: questionAId,
    mcqSetId: mcqSetAId,
    questionText: '2+2=?',
    options: ['3', '4', '5', '6'],
    correctIndex: 1,
  } as never);

  try {
    assert.equal(verifyTeacherOwnsCourse(teacherA, courseAId), true);
    assert.equal(verifyTeacherOwnsCourse(teacherA, courseBId), false);
    assert.equal(verifyTeacherOwnsCourse(teacherB, courseAId), false);

    assert.equal(verifyTeacherOwnsSubject(teacherA, subjectAId).ok, true);
    assert.equal(verifyTeacherOwnsSubject(teacherB, subjectAId).ok, false);

    assert.equal(verifyTeacherOwnsChapter(teacherA, chapterAId).ok, true);
    assert.equal(verifyTeacherOwnsChapter(teacherB, chapterAId).ok, false);

    assert.equal(verifyTeacherOwnsMcqSet(teacherA, mcqSetAId).ok, true);
    assert.equal(verifyTeacherOwnsMcqSet(teacherB, mcqSetAId).ok, false);

    assert.equal(verifyTeacherOwnsQuestion(teacherA, questionAId).ok, true);
    assert.equal(verifyTeacherOwnsQuestion(teacherB, questionAId).ok, false);
  } finally {
    db.questions = db.questions.filter((q) => q.id !== questionAId);
    db.mcqSets = db.mcqSets.filter((m) => m.id !== mcqSetAId);
    db.chapters = db.chapters.filter((c) => c.id !== chapterAId);
    db.subjects = db.subjects.filter((s) => s.id !== subjectAId);
    db.courses = db.courses.filter((c) => c.id !== courseAId && c.id !== courseBId);
  }
});
