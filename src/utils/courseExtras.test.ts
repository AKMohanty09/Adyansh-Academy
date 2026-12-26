import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPopularExamCardTheme,
  normalizeCourseIsFor,
  partitionCategoriesByPopular,
  sanitizeCourseFaqs,
} from './courseExtras';
import { contrastRatio } from './iconColorAnalyzer';

test('normalizeCourseIsFor uppercases, collapses spaces, and caps length', () => {
  assert.equal(normalizeCourseIsFor('  ossc   cgl / ri / amin  '), 'OSSC CGL / RI / AMIN');
  assert.equal(normalizeCourseIsFor(''), '');
  assert.equal(normalizeCourseIsFor('a'.repeat(120)).length, 80);
});

test('sanitizeCourseFaqs keeps valid Q&A entries and drops blanks', () => {
  const result = sanitizeCourseFaqs([
    { id: 'f1', question: 'Validity?', answer: '180 days from enrollment.' },
    { id: 'f2', question: '   ', answer: 'Missing question' },
    { question: 'Notes included?', answer: 'Yes, PDF notes.' },
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, 'f1');
  assert.equal(result[1].id, 'faq_3');
});

test('partitionCategoriesByPopular splits Popular vs All Exams and filters by subcategory query', () => {
  const cats = [
    { id: 'c1', name: 'Govt Exams', isActive: true, isPopular: true, sortOrder: 1 },
    { id: 'c2', name: 'Engineering', isActive: true, isPopular: false, sortOrder: 2 },
    { id: 'c3', name: 'Hidden', isActive: false, isPopular: true, sortOrder: 3 },
  ];
  const subs = [
    { id: 's1', categoryId: 'c1', name: 'SSC CGL', isActive: true, sortOrder: 1 },
    { id: 's2', categoryId: 'c2', name: 'GATE CS', isActive: true, sortOrder: 1 },
  ];

  const all = partitionCategoriesByPopular(cats, subs, '');
  assert.deepEqual(all.popular.map((c) => c.id), ['c1']);
  assert.deepEqual(all.allExams.map((c) => c.id), ['c2']);

  const filtered = partitionCategoriesByPopular(cats, subs, 'gate');
  assert.deepEqual(filtered.popular, []);
  assert.deepEqual(filtered.allExams.map((c) => c.id), ['c2']);
});

test('getPopularExamCardTheme derives distinct complementary high-contrast gradients from icon bgColor', () => {
  const swatches = ['#E0F2FE', '#DCFCE7', '#FEF3C7', '#FFE4E6', '#F3E8FF', '#CCFBF1'];
  const themes = swatches.map((bgColor, idx) => getPopularExamCardTheme({ bgColor }, idx));

  const uniqueStarts = new Set(themes.map((t) => t.startHex));
  assert.equal(uniqueStarts.size, swatches.length);

  for (const t of themes) {
    assert.ok(contrastRatio('#FFFFFF', t.startHex) >= 4.8, `Expected contrast >= 4.8 for ${t.startHex}`);
    assert.ok(contrastRatio('#FFFFFF', t.endHex) >= 4.8, `Expected contrast >= 4.8 for ${t.endHex}`);
    assert.match(t.bg, /^linear-gradient\(135deg,/);
  }
});

test('getPopularExamCardTheme falls back cleanly on grayscale or missing bgColor', () => {
  const neutral = getPopularExamCardTheme({ bgColor: '#FFFFFF' }, 1);
  const missing = getPopularExamCardTheme({}, 2);
  assert.ok(contrastRatio('#FFFFFF', neutral.startHex) >= 4.5);
  assert.ok(contrastRatio('#FFFFFF', missing.startHex) >= 4.5);
});
