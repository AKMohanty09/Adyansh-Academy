import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_COURSE_DESCRIPTION_LENGTH,
  isSafeCourseLinkUrl,
  parseCourseHtmlToAst,
  sanitizeCourseHtml,
  stripCourseHtmlToText,
} from './courseHtml';

test('parseCourseHtmlToAst supports rich formatting tags and long (>600 char) content', () => {
  const longPara = 'Structured exam preparation with daily live quizzes and mock tests. '.repeat(20);
  assert.ok(longPara.length > 1000);
  const input = `<h2>Course Overview</h2><p>${longPara}</p><h3>Key Benefits</h3><ul><li><strong>Daily</strong> practice</li><li><em>Detailed</em> solutions</li></ul><p><a href="https://example.com/syllabus" onclick="alert(1)">View Syllabus</a></p>`;

  const clean = sanitizeCourseHtml(input);
  assert.ok(clean.includes('<h2>Course Overview</h2>'));
  assert.ok(clean.includes('<h3>Key Benefits</h3>'));
  assert.ok(clean.includes('<ul><li><strong>Daily</strong> practice</li>'));
  assert.ok(clean.includes('href="https://example.com/syllabus"'));
  assert.ok(clean.includes('rel="noopener noreferrer"'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(clean.length > 1200);
});

test('sanitizeCourseHtml completely strips scripts, styles, iframes, and javascript: links', () => {
  const malicious =
    '<p>Safe intro</p><script>alert("xss")</script><style>body{display:none}</style><iframe src="https://evil.com"></iframe><p><a href="javascript:alert(1)">Bad Link</a><img src=x onerror=alert(1)></p>';
  const clean = sanitizeCourseHtml(malicious);

  assert.ok(clean.includes('<p>Safe intro</p>'));
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('alert("xss")'));
  assert.ok(!clean.includes('<style'));
  assert.ok(!clean.includes('<iframe'));
  assert.ok(!clean.includes('javascript:'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('<img'));
});

test('isSafeCourseLinkUrl allows only http, https, and mailto URLs', () => {
  assert.equal(isSafeCourseLinkUrl('https://adyansh.academy'), 'https://adyansh.academy/');
  assert.equal(isSafeCourseLinkUrl('http://example.com/a'), 'http://example.com/a');
  assert.equal(isSafeCourseLinkUrl('mailto:help@adyansh.academy'), 'mailto:help@adyansh.academy');
  assert.equal(isSafeCourseLinkUrl('javascript:alert(1)'), null);
  assert.equal(isSafeCourseLinkUrl('data:text/html,<script>alert(1)</script>'), null);
});

test('plain text without HTML tags renders into paragraphs and preserves line breaks', () => {
  const ast = parseCourseHtmlToAst('Line 1\nLine 2\n\nSecond paragraph');
  assert.equal(ast.length, 2);
  assert.equal(ast[0].type, 'element');
  if (ast[0].type === 'element') {
    assert.equal(ast[0].tag, 'p');
  }
});

test('stripCourseHtmlToText extracts concise plain text and enforces max length', () => {
  const text = stripCourseHtmlToText('<h2>Title</h2><p>Hello <strong>world</strong>!</p>', 200);
  assert.equal(text, 'Title Hello world!');
  const truncated = stripCourseHtmlToText('a '.repeat(200), 30);
  assert.ok(truncated.length <= 30 && truncated.endsWith('…'));
  assert.ok(MAX_COURSE_DESCRIPTION_LENGTH >= 10000);
});
