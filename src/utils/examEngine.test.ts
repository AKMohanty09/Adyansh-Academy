import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRemainingSeconds,
  scoreAttempt,
  rankResults,
  computeAverageResponseTimeSeconds,
  rankMcqLeaderboard,
  formatLeaderboardShareText,
  parseCsvQuestions,
  formatDurationClock,
  formatGroupLeaderboardHtml,
} from './examEngine';

test('computeRemainingSeconds enforces server deadline for late joiners', () => {
  const start = 1_000_000;
  const end = start + 60 * 60_000;
  const res = computeRemainingSeconds({
    officialStartMs: start,
    officialEndMs: end,
    durationMinutes: 60,
    nowMs: start + 5 * 60_000, // joined 5 minutes late
  });
  assert.equal(res.phase, 'live');
  assert.equal(res.remainingSeconds, 55 * 60);
});

test('computeRemainingSeconds returns before_start countdown before official open', () => {
  const start = 1_000_000;
  const res = computeRemainingSeconds({
    officialStartMs: start,
    officialEndMs: start + 60 * 60_000,
    durationMinutes: 60,
    nowMs: start - 120_000,
  });
  assert.equal(res.phase, 'before_start');
  assert.equal(res.startsInSeconds, 120);
  assert.equal(res.remainingSeconds, 3600);
});

test('computeRemainingSeconds returns ended after deadline', () => {
  const start = 1_000_000;
  const res = computeRemainingSeconds({
    officialStartMs: start,
    officialEndMs: start + 30 * 60_000,
    durationMinutes: 30,
    nowMs: start + 31 * 60_000,
  });
  assert.equal(res.phase, 'ended');
  assert.equal(res.remainingSeconds, 0);
});

test('scoreAttempt calculates marks, negative marking, accuracy, and topic breakdown', () => {
  const questions = [
    { id: 'q1', correctOptionIndex: 1, topicTag: 'Polity' },
    { id: 'q2', correctOptionIndex: 0, topicTag: 'Polity' },
    { id: 'q3', correctOptionIndex: 2, topicTag: 'Algebra' },
    { id: 'q4', correctOptionIndex: 3, topicTag: 'Algebra' },
  ];
  const result = scoreAttempt({
    questions,
    answers: { q1: 1, q2: 2, q3: 2, q4: null },
    marksPerCorrect: 2,
    negativeMarking: 0.5,
    timeTakenSeconds: 185,
  });
  assert.equal(result.totalQuestions, 4);
  assert.equal(result.attempted, 3);
  assert.equal(result.correct, 2);
  assert.equal(result.incorrect, 1);
  assert.equal(result.unattempted, 1);
  assert.equal(result.marksObtained, 4);
  assert.equal(result.negativeMarks, 0.5);
  assert.equal(result.finalScore, 3.5);
  assert.equal(result.maxMarks, 8);
  assert.equal(result.percentage, 43.75);
  assert.equal(result.accuracy, 66.67);
  assert.equal(result.topicBreakdown.length, 2);
});

test('rankResults breaks score ties deterministically by time taken', () => {
  const ranked = rankResults(
    [
      { studentId: 's1', displayName: 'Aarav', finalScore: 10, maxMarks: 12, percentage: 83.3, accuracy: 85, correct: 5, timeTakenSeconds: 400 },
      { studentId: 's2', displayName: 'Diya', finalScore: 10, maxMarks: 12, percentage: 83.3, accuracy: 85, correct: 5, timeTakenSeconds: 320 },
      { studentId: 's3', displayName: 'Kabir', finalScore: 12, maxMarks: 12, percentage: 100, accuracy: 100, correct: 6, timeTakenSeconds: 500 },
    ],
    'time_taken',
  );
  assert.deepEqual(ranked.map((r) => r.studentId), ['s3', 's2', 's1']);
  assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3]);
});

test('computeAverageResponseTimeSeconds excludes unanswered questions and handles empty attempts', () => {
  const avgExplicit = computeAverageResponseTimeSeconds({
    startedAt: '2026-12-22T10:00:00.000Z',
    submittedAt: '2026-12-22T10:01:00.000Z',
    timeTakenSeconds: 60,
    attemptedCount: 2,
    answers: {
      q1: { questionId: 'q1', selectedIndex: 1, isMarkedForReview: false, responseTimeSeconds: 11.4, updatedAt: '2026-12-22T10:00:11.000Z' },
      q2: { questionId: 'q2', selectedIndex: 2, isMarkedForReview: false, responseTimeSeconds: 13.4, updatedAt: '2026-12-22T10:00:25.000Z' },
      q3: { questionId: 'q3', selectedIndex: null, isMarkedForReview: false, responseTimeSeconds: 20, updatedAt: '2026-12-22T10:00:45.000Z' },
    },
  });
  assert.equal(avgExplicit, 12.4);

  const avgSpan = computeAverageResponseTimeSeconds({
    startedAt: '2026-12-22T10:00:00.000Z',
    submittedAt: '2026-12-22T10:01:00.000Z',
    timeTakenSeconds: 60,
    attemptedCount: 2,
    answers: {
      q1: { questionId: 'q1', selectedIndex: 0, isMarkedForReview: false, updatedAt: '2026-12-22T10:00:10.000Z' },
      q2: { questionId: 'q2', selectedIndex: 1, isMarkedForReview: false, updatedAt: '2026-12-22T10:00:25.000Z' },
      q3: { questionId: 'q3', selectedIndex: null, isMarkedForReview: false, updatedAt: '2026-12-22T10:00:55.000Z' },
    },
  });
  assert.equal(avgSpan, 12.5);

  const noneAttempted = computeAverageResponseTimeSeconds({
    startedAt: '2026-12-22T10:00:00.000Z',
    submittedAt: '2026-12-22T10:00:30.000Z',
    timeTakenSeconds: 30,
    attemptedCount: 0,
    answers: {
      q1: { questionId: 'q1', selectedIndex: null, isMarkedForReview: false, updatedAt: '2026-12-22T10:00:10.000Z' },
    },
  });
  assert.equal(noneAttempted, null);
});

test('rankMcqLeaderboard ranks by secured marks, then accuracy, then lower average response time', () => {
  const base = {
    avatarUrl: '/avatar.png',
    totalMarks: 20,
    percentage: 50,
    correct: 5,
    incorrect: 1,
    unattempted: 4,
    attempted: 6,
    timeTakenSeconds: 80,
    submittedAt: '2026-12-22T10:05:00.000Z',
  };
  const ranked = rankMcqLeaderboard([
    { ...base, studentId: 's4', displayName: 'Slow Same Acc', securedMarks: 10, accuracy: 83.3, avgResponseTimeSeconds: 15.2 },
    { ...base, studentId: 's3', displayName: 'Fast Same Acc', securedMarks: 10, accuracy: 83.3, avgResponseTimeSeconds: 9.8 },
    { ...base, studentId: 's2', displayName: 'Higher Acc', securedMarks: 10, accuracy: 90, avgResponseTimeSeconds: 18.0 },
    { ...base, studentId: 's1', displayName: 'Top Marks', securedMarks: 14, accuracy: 70, avgResponseTimeSeconds: 20.0 },
  ]);
  assert.deepEqual(ranked.map((r) => r.studentId), ['s1', 's2', 's3', 's4']);
  assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3, 4]);
});

test('formatLeaderboardShareText produces formatted mobile share text', () => {
  const text = formatLeaderboardShareText({
    brandName: 'Adyansh',
    mcqSetTitle: 'Polity Practice Set 1',
    studentName: 'Rahul Kumar',
    rank: 4,
    securedMarks: 142,
    totalMarks: 200,
    accuracy: 85.5,
  });
  assert.ok(text.startsWith('ADYANSH – MCQ LEADERBOARD'));
  assert.ok(text.includes('MCQ Set: Polity Practice Set 1'));
  assert.ok(text.includes('Student: Rahul Kumar'));
  assert.ok(text.includes('My Rank: #4'));
  assert.ok(text.includes('Secured Marks: 142 / 200 Marks'));
  assert.ok(text.includes('Accuracy: 85.5%'));
});

test('parseCsvQuestions validates fields and flags duplicates', () => {
  const csv = [
    'question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic',
    '"What is 2 + 2?",2,3,4,5,C,"Basic sum",easy,Arithmetic',
    '"What is 2 + 2?",2,3,4,5,C,"Duplicate",easy,Arithmetic',
    '"Incomplete question?",1,2,,,Z,"Bad",medium,General',
  ].join('\n');

  const parsed = parseCsvQuestions(csv);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.validCount, 1);
  assert.equal(parsed.errorCount, 2);
  assert.equal(parsed.rows[1].isDuplicate, true);
  assert.ok(parsed.rows[2].errors.length >= 2);
});

test('formatDurationClock formats mm:ss and hh:mm:ss cleanly', () => {
  assert.equal(formatDurationClock(125), '02:05');
  assert.equal(formatDurationClock(3661), '01:01:01');
});

test('formatGroupLeaderboardHtml escapes HTML and displays medal ranks cleanly', () => {
  const msg = formatGroupLeaderboardHtml({
    examTitle: 'Polity <Live>',
    isFinal: true,
    totalQuestions: 5,
    entries: [
      { rank: 1, studentId: 's1', displayName: 'Aarav & Co', finalScore: 10, maxMarks: 10, percentage: 100, accuracy: 100, correct: 5, timeTakenSeconds: 45 },
      { rank: 4, studentId: 's2', displayName: 'Diya', finalScore: 6, maxMarks: 10, percentage: 60, accuracy: 75, correct: 3, timeTakenSeconds: 70 },
    ],
  });
  assert.ok(msg.includes('FINAL OFFICIAL RESULTS'));
  assert.ok(msg.includes('Polity &lt;Live&gt;'));
  assert.ok(msg.includes('🥇 <b>Aarav &amp; Co</b>'));
  assert.ok(msg.includes('#4 <b>Diya</b>'));
});
