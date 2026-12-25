import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MCQ_PUBLISH_TEMPLATE,
  formatMcqPublishTelegramHtml,
  renderMcqPublishMessage,
  shouldAutoNotifyOnMcqSetSave,
} from './mcqNotification';

test('renderMcqPublishMessage interpolates all MCQ set placeholders cleanly', () => {
  const msg = renderMcqPublishMessage(DEFAULT_MCQ_PUBLISH_TEMPLATE, {
    studentName: 'Riya',
    courseName: 'CDS Maths',
    subjectName: 'Algebra',
    chapterName: 'Quadratic Equations',
    setTitle: 'Practice Set 01',
    durationMinutes: 45,
    marksPerCorrect: 2,
    negativeMarking: 0.66,
    questionCount: 25,
    platformName: 'Adyansh Academy',
  });
  assert.match(msg, /Practice Set 01/);
  assert.match(msg, /CDS Maths \(Quadratic Equations\)/);
  assert.match(msg, /25 \| Duration: 45 min/);
  assert.match(msg, /best rank/i);
});

test('formatMcqPublishTelegramHtml escapes HTML entities safely in user-provided text', () => {
  const html = formatMcqPublishTelegramHtml('Hi {studentName}, <script>alert(1)</script> join {setTitle}', {
    studentName: 'A & B',
    courseName: 'Physics <101>',
    subjectName: 'Optics',
    chapterName: 'Lenses',
    setTitle: 'Test <A>',
    durationMinutes: 20,
    marksPerCorrect: 4,
    negativeMarking: 1,
    questionCount: 15,
    platformName: 'Adyansh Academy',
  });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<b>📝 Test &lt;A&gt; — Now Live!</b>'));
  assert.ok(html.includes('<i>Physics &lt;101&gt;</i>'));
});

test('shouldAutoNotifyOnMcqSetSave triggers accurately on create/edit publish flows', () => {
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'create', nextStatus: 'published', notifyStudents: true }),
    true,
  );
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'create', nextStatus: 'published', notifyStudents: false }),
    false,
  );
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'edit', previousStatus: 'draft', nextStatus: 'published' }),
    true,
  );
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'edit', previousStatus: 'published', nextStatus: 'published' }),
    false,
  );
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'edit', previousStatus: 'draft', nextStatus: 'published', notifyStudents: false }),
    false,
  );
  assert.equal(
    shouldAutoNotifyOnMcqSetSave({ mode: 'edit', previousStatus: 'published', nextStatus: 'draft', notifyStudents: true }),
    false,
  );
});
