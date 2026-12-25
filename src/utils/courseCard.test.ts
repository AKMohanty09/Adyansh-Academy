import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCourseHighlights,
  formatCoursePrice,
  formatCourseStartLabel,
  getCourseCoverTone,
  getCourseInitials,
} from './courseCard';

test('formatCoursePrice formats free and INR amounts with Indian grouping', () => {
  assert.equal(formatCoursePrice(true, 499), 'Free');
  assert.equal(formatCoursePrice(false, 0), 'Free');
  assert.equal(formatCoursePrice(false, 499), '₹499');
  assert.equal(formatCoursePrice(false, 1499), '₹1,499');
  assert.equal(formatCoursePrice(false, 125000), '₹1,25,000');
});

test('formatCourseStartLabel prefers explicit startDate and falls back to createdAt', () => {
  const fromStart = formatCourseStartLabel('2026-05-12T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  assert.ok(fromStart && fromStart.includes('May'));

  const fromCreated = formatCourseStartLabel(undefined, '2026-03-08T00:00:00.000Z');
  assert.ok(fromCreated && fromCreated.includes('Mar'));

  assert.equal(formatCourseStartLabel(undefined, 'not-a-date'), null);
});

test('getCourseInitials extracts concise two-character monogram', () => {
  assert.equal(getCourseInitials('UPSC Prelims Foundation'), 'UP');
  assert.equal(getCourseInitials('Mathematics'), 'MA');
  assert.equal(getCourseInitials('   '), 'AA');
});

test('getCourseCoverTone returns deterministic valid palette entries', () => {
  const a = getCourseCoverTone('course-1');
  const b = getCourseCoverTone('course-1');
  assert.deepEqual(a, b);
  assert.ok(a.bgFrom.startsWith('#') && a.accentHex.startsWith('#'));
});

test('buildCourseHighlights adapts third slot between MCQs and Validity', () => {
  const withQuestions = buildCourseHighlights({
    validityDays: 180,
    subjectCount: 4,
    mcqSetCount: 12,
    questionCount: 360,
  });
  assert.deepEqual(
    withQuestions.map((m) => [m.key, m.value, m.label]),
    [
      ['subjects', '4', 'Subjects'],
      ['tests', '12', 'Test Sets'],
      ['questions', '360', 'MCQs'],
    ],
  );

  const withoutQuestions = buildCourseHighlights({
    validityDays: 90,
    subjectCount: 1,
    mcqSetCount: 1,
    questionCount: 0,
  });
  assert.deepEqual(
    withoutQuestions.map((m) => [m.key, m.value, m.label]),
    [
      ['subjects', '1', 'Subject'],
      ['tests', '1', 'Test Set'],
      ['validity', '90d', 'Access'],
    ],
  );
});
