import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCourseHighlights,
  computeCourseDiscount,
  formatCourseEndDateLabel,
  formatCoursePrice,
  formatCourseStartLabel,
  formatValidityLabel,
  getCourseBatchStatus,
  getCourseCoverTone,
  getCourseInitials,
  normalizeCourseTeacherIds,
} from './courseCard';

test('formatCoursePrice formats free and INR amounts with Indian grouping', () => {
  assert.equal(formatCoursePrice(true, 499), 'Free');
  assert.equal(formatCoursePrice(false, 0), 'Free');
  assert.equal(formatCoursePrice(false, 499), '₹499');
  assert.equal(formatCoursePrice(false, 1499), '₹1,499');
  assert.equal(formatCoursePrice(false, 125000), '₹1,25,000');
});

test('computeCourseDiscount calculates accurate discount percent and ignores invalid MRPs', () => {
  const discounted = computeCourseDiscount(false, 2999, 4599);
  assert.equal(discounted.hasDiscount, true);
  assert.equal(discounted.sellingPrice, 2999);
  assert.equal(discounted.originalPrice, 4599);
  assert.equal(discounted.discountPercent, 35);
  assert.equal(discounted.savingsAmount, 1600);

  const noMrp = computeCourseDiscount(false, 999, undefined);
  assert.equal(noMrp.hasDiscount, false);
  assert.equal(noMrp.originalPrice, null);
  assert.equal(noMrp.discountPercent, 0);

  const lowerMrp = computeCourseDiscount(false, 1200, 999);
  assert.equal(lowerMrp.hasDiscount, false);
  assert.equal(lowerMrp.discountPercent, 0);

  const freeCourse = computeCourseDiscount(true, 0, 1999);
  assert.equal(freeCourse.hasDiscount, false);
  assert.equal(freeCourse.sellingPrice, 0);
});

test('getCourseBatchStatus switches between Ongoing and Upcoming by calendar day', () => {
  const nowMs = new Date(2026, 11, 20, 12, 0, 0).getTime(); // 20 Dec 2026

  const ongoing = getCourseBatchStatus('2026-12-14', undefined, nowMs);
  assert.ok(ongoing);
  assert.equal(ongoing.status, 'ongoing');
  assert.equal(ongoing.label, 'Ongoing');
  assert.equal(ongoing.prefix, 'Started on');
  assert.ok(ongoing.formattedDate.includes("14th"));
  assert.ok(ongoing.formattedDate.includes("2026"));
  assert.equal(ongoing.formattedDate.includes("'"), false);

  const today = getCourseBatchStatus('2026-12-20', undefined, nowMs);
  assert.equal(today?.status, 'ongoing');

  const upcoming = getCourseBatchStatus('2026-12-28', undefined, nowMs);
  assert.ok(upcoming);
  assert.equal(upcoming.status, 'upcoming');
  assert.equal(upcoming.label, 'Upcoming');
  assert.equal(upcoming.prefix, 'Starts on');
  assert.ok(upcoming.formattedDate.includes("28th"));
});

test('formatValidityLabel handles short and full formats cleanly', () => {
  assert.equal(formatValidityLabel(365, 'short'), '365d Validity');
  assert.equal(formatValidityLabel(365, 'full'), '365 Days');
  assert.equal(formatValidityLabel(1, 'full'), '1 Day');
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

test('formatCourseEndDateLabel formats valid dates in ordinal form without apostrophe and returns null otherwise', () => {
  const formatted = formatCourseEndDateLabel('2027-02-27');
  assert.ok(formatted);
  assert.ok(formatted.includes('27th'));
  assert.ok(formatted.includes('2027'));
  assert.equal(formatted.includes("'"), false);

  assert.equal(formatCourseEndDateLabel(undefined), null);
  assert.equal(formatCourseEndDateLabel(''), null);
  assert.equal(formatCourseEndDateLabel('not-a-date'), null);
});

test('normalizeCourseTeacherIds deduplicates, trims, preserves order, and appends fallback', () => {
  assert.deepEqual(
    normalizeCourseTeacherIds([' t1 ', 't2', 't1', ''], 't3'),
    ['t1', 't2', 't3'],
  );
  assert.deepEqual(
    normalizeCourseTeacherIds(['t1', 't2'], 't1'),
    ['t1', 't2'],
  );
  assert.deepEqual(
    normalizeCourseTeacherIds(undefined, 't-primary'),
    ['t-primary'],
  );
  assert.deepEqual(normalizeCourseTeacherIds(null, ''), []);
});

