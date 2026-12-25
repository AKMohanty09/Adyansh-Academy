import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDashboardAnalytics } from './dashboardAnalytics.ts';
import type { Course, Chapter, ExamSession, LiveExamination, McqSet, PaymentOrder, PracticeAttempt, Student, Subject, TelegramQuizAnswer } from '../shared/types.ts';

const NOW = new Date('2026-12-23T12:00:00Z').getTime();

function isoDaysAgo(days: number): string {
  return new Date(NOW - days * 86_400_000).toISOString();
}

test('buildDashboardAnalytics computes separate course-wise CBT and Live exam graphs plus time buckets', () => {
  const courses: Course[] = [
    {
      id: 'c1',
      name: 'Indian Polity Foundation',
      description: 'Polity',
      thumbnailUrl: '',
      isFree: false,
      priceInr: 499,
      validityDays: 180,
      status: 'published',
      sortOrder: 1,
      createdAt: isoDaysAgo(60),
      updatedAt: isoDaysAgo(10),
    },
    {
      id: 'c2',
      name: 'Geography Mastery',
      description: 'Geography',
      thumbnailUrl: '',
      isFree: false,
      priceInr: 699,
      validityDays: 180,
      status: 'published',
      sortOrder: 2,
      createdAt: isoDaysAgo(50),
      updatedAt: isoDaysAgo(8),
    },
    {
      id: 'c_arch',
      name: 'Old Archived Batch',
      description: 'Archived',
      thumbnailUrl: '',
      isFree: true,
      priceInr: 0,
      validityDays: 90,
      status: 'archived',
      sortOrder: 3,
      createdAt: isoDaysAgo(90),
      updatedAt: isoDaysAgo(40),
    },
  ];

  const subjects: Subject[] = [
    { id: 's1', courseId: 'c1', name: 'Constitutional Framework', sortOrder: 1, createdAt: isoDaysAgo(50) },
    { id: 's2', courseId: 'c2', name: 'Physical Geography', sortOrder: 1, createdAt: isoDaysAgo(45) },
  ];

  const chapters: Chapter[] = [
    { id: 'ch1', subjectId: 's1', name: 'Preamble', isPublished: true, sortOrder: 1, createdAt: isoDaysAgo(40) },
    { id: 'ch2', subjectId: 's2', name: 'Climatology', isPublished: true, sortOrder: 1, createdAt: isoDaysAgo(40) },
  ];

  const mcqSets: McqSet[] = [
    {
      id: 'set1',
      chapterId: 'ch1',
      title: 'Preamble CBT 01',
      description: '',
      marksPerCorrect: 2,
      negativeMarking: 0.66,
      durationMinutes: 30,
      practiceAttemptLimit: 0,
      status: 'published',
      showExplanations: true,
      sortOrder: 1,
      createdAt: isoDaysAgo(30),
    },
    {
      id: 'set2',
      chapterId: 'ch2',
      title: 'Monsoon CBT 01',
      description: '',
      marksPerCorrect: 2,
      negativeMarking: 0.66,
      durationMinutes: 30,
      practiceAttemptLimit: 0,
      status: 'published',
      showExplanations: true,
      sortOrder: 1,
      createdAt: isoDaysAgo(30),
    },
  ];

  const practiceAttempts: PracticeAttempt[] = [
    {
      id: 'pa1',
      studentId: 'st1',
      mcqSetId: 'set1',
      startedAt: isoDaysAgo(2),
      submittedAt: isoDaysAgo(2),
      status: 'submitted',
      answers: {},
      result: {
        totalQuestions: 10,
        attempted: 10,
        correct: 8,
        incorrect: 2,
        unattempted: 0,
        marksObtained: 16,
        negativeMarks: 1.32,
        finalScore: 14.68,
        maxMarks: 20,
        percentage: 80,
        accuracy: 80,
        timeTakenSeconds: 400,
        topicBreakdown: [],
      },
    },
    {
      id: 'pa2',
      studentId: 'st2',
      mcqSetId: 'set1',
      startedAt: isoDaysAgo(4),
      submittedAt: isoDaysAgo(4),
      status: 'submitted',
      answers: {},
      result: {
        totalQuestions: 10,
        attempted: 10,
        correct: 6,
        incorrect: 4,
        unattempted: 0,
        marksObtained: 12,
        negativeMarks: 2.64,
        finalScore: 9.36,
        maxMarks: 20,
        percentage: 60,
        accuracy: 60,
        timeTakenSeconds: 420,
        topicBreakdown: [],
      },
    },
    {
      id: 'pa_old',
      studentId: 'st1',
      mcqSetId: 'set2',
      startedAt: isoDaysAgo(20),
      submittedAt: isoDaysAgo(20),
      status: 'submitted',
      answers: {},
      result: {
        totalQuestions: 10,
        attempted: 10,
        correct: 5,
        incorrect: 5,
        unattempted: 0,
        marksObtained: 10,
        negativeMarks: 3.3,
        finalScore: 6.7,
        maxMarks: 20,
        percentage: 50,
        accuracy: 50,
        timeTakenSeconds: 500,
        topicBreakdown: [],
      },
    },
  ];

  const examinations: LiveExamination[] = [
    {
      id: 'ex1',
      title: 'Live Polity Marathon',
      description: '',
      instructions: '',
      courseId: 'c1',
      selectedSetIds: [],
      selectedQuestionIds: [],
      randomCount: 0,
      durationMinutes: 30,
      marksPerCorrect: 2,
      negativeMarking: 0.66,
      scheduledStartAt: isoDaysAgo(1),
      scheduledEndAt: isoDaysAgo(1),
      maxAttempts: 1,
      eligibilityType: 'enrolled_only',
      status: 'completed',
      leaderboardEnabled: true,
      provisionalLeaderboard: true,
      hideStudentNames: false,
      resultReleasePolicy: 'immediate',
      tieBreaker: 'time_taken',
      reminderMinutes: [],
      snapshotLocked: true,
      snapshotQuestions: [
        { id: 'q1', sourceQuestionId: 'q1', order: 1, questionText: 'Q1', options: ['A', 'B', 'C', 'D'], correctOptionIndex: 0, explanation: '', topicTag: 'Polity', difficulty: 'easy' },
        { id: 'q2', sourceQuestionId: 'q2', order: 2, questionText: 'Q2', options: ['A', 'B', 'C', 'D'], correctOptionIndex: 1, explanation: '', topicTag: 'Polity', difficulty: 'easy' },
      ],
      createdAt: isoDaysAgo(5),
    },
  ];

  const examSessions: ExamSession[] = [
    {
      id: 'es1',
      examinationId: 'ex1',
      studentId: 'st1',
      state: 'submitted',
      joinedWaitingAt: isoDaysAgo(1),
      deadlineAt: isoDaysAgo(1),
      submittedAt: isoDaysAgo(1),
      lastSeenAt: isoDaysAgo(1),
      answers: {},
      result: {
        totalQuestions: 2,
        attempted: 2,
        correct: 2,
        incorrect: 0,
        unattempted: 0,
        marksObtained: 4,
        negativeMarks: 0,
        finalScore: 4,
        maxMarks: 4,
        percentage: 100,
        accuracy: 100,
        timeTakenSeconds: 45,
        topicBreakdown: [],
      },
    },
  ];

  // st2 answered via Telegram group polls without creating an ExamSession
  const telegramQuizAnswers: TelegramQuizAnswer[] = [
    {
      id: 'qa1',
      examinationId: 'ex1',
      telegramPollId: 'p1',
      studentId: 'st2',
      telegramUserId: '2002',
      selectedOptionIndex: 0,
      isCorrect: true,
      answeredAt: isoDaysAgo(1),
    },
    {
      id: 'qa2',
      examinationId: 'ex1',
      telegramPollId: 'p2',
      studentId: 'st2',
      telegramUserId: '2002',
      selectedOptionIndex: 0,
      isCorrect: false,
      answeredAt: isoDaysAgo(1),
    },
  ];

  const students: Student[] = [
    {
      id: 'st1',
      name: 'Aarav',
      telegramId: '1001',
      telegramUsername: 'aarav',
      avatarUrl: '',
      mobile: '',
      status: 'active',
      registeredAt: isoDaysAgo(3),
      lastActiveAt: isoDaysAgo(1),
    },
  ];

  const payments: PaymentOrder[] = [
    {
      id: 'pay1',
      orderCode: 'ORD-1',
      studentId: 'st1',
      courseId: 'c1',
      expectedAmount: 499,
      status: 'verified',
      utrReference: '123456789012',
      screenshotUrl: '',
      reviewerNotes: '',
      verifiedAt: isoDaysAgo(2),
      createdAt: isoDaysAgo(2),
      updatedAt: isoDaysAgo(2),
      logs: [],
    },
  ];

  const out7 = buildDashboardAnalytics(
    { courses, subjects, chapters, mcqSets, students, payments, practiceAttempts, examinations, examSessions, telegramQuizAnswers },
    7,
    NOW,
  );

  // Archived course excluded
  assert.equal(out7.courseWiseCbt.length, 2);
  assert.equal(out7.courseWiseLive.length, 2);

  // CBT 7-day window: c1 has 2 attempts (avg 70%), c2 has 0 attempts in 7d window
  assert.equal(out7.courseWiseCbt[0].courseId, 'c1');
  assert.equal(out7.courseWiseCbt[0].attempts, 2);
  assert.equal(out7.courseWiseCbt[0].avgScore, 70);
  assert.equal(out7.courseWiseCbt[1].attempts, 0);

  // Live 7-day window: c1 has 2 participants (st1 100%, st2 50% -> avg 75%)
  assert.equal(out7.courseWiseLive[0].attempts, 2);
  assert.equal(out7.courseWiseLive[0].avgScore, 75);

  // Total time-bucket attempts in 7-day window = 2 CBT + 2 Live = 4
  const totalAttempts7d = out7.charts.reduce((sum, b) => sum + b.attempts, 0);
  assert.equal(totalAttempts7d, 4);
  const totalRevenue7d = out7.charts.reduce((sum, b) => sum + b.revenue, 0);
  assert.equal(totalRevenue7d, 499);

  // 30-day window includes pa_old for c2
  const out30 = buildDashboardAnalytics(
    { courses, subjects, chapters, mcqSets, students, payments, practiceAttempts, examinations, examSessions, telegramQuizAnswers },
    30,
    NOW,
  );
  assert.equal(out30.courseWiseCbt[1].attempts, 1);
  assert.equal(out30.courseWiseCbt[1].avgScore, 50);
});

test('buildDashboardAnalytics counts canonical VERIFIED UPI payments and returns 7 daily buckets for 7d range', () => {
  const payments: PaymentOrder[] = [
    {
      id: 'pay-upi-1',
      orderCode: 'ADY-UPI-01',
      studentId: 'st1',
      courseId: 'c1',
      expectedAmount: 999,
      status: 'VERIFIED',
      utrReference: '435678901234',
      screenshotUrl: '',
      reviewerNotes: '',
      verifiedAt: isoDaysAgo(1),
      createdAt: isoDaysAgo(1),
      updatedAt: isoDaysAgo(1),
      logs: [],
    },
    {
      id: 'pay-legacy-1',
      orderCode: 'ORD-LEG-02',
      studentId: 'st1',
      courseId: 'c1',
      expectedAmount: 500,
      status: 'verified',
      utrReference: '998877665544',
      screenshotUrl: '',
      reviewerNotes: '',
      verifiedAt: isoDaysAgo(3),
      createdAt: isoDaysAgo(3),
      updatedAt: isoDaysAgo(3),
      logs: [],
    },
    {
      id: 'pay-pending-1',
      orderCode: 'ADY-PEND-03',
      studentId: 'st1',
      courseId: 'c1',
      expectedAmount: 799,
      status: 'UNDER_VERIFICATION',
      utrReference: '',
      screenshotUrl: '',
      reviewerNotes: '',
      createdAt: isoDaysAgo(1),
      updatedAt: isoDaysAgo(1),
      logs: [],
    },
  ];

  const out7 = buildDashboardAnalytics(
    {
      courses: [],
      subjects: [],
      chapters: [],
      mcqSets: [],
      students: [],
      payments,
      practiceAttempts: [],
      examinations: [],
      examSessions: [],
      telegramQuizAnswers: [],
    },
    7,
    NOW,
  );

  assert.equal(out7.charts.length, 7);
  const totalRevenue = out7.charts.reduce((sum, b) => sum + b.revenue, 0);
  const totalOrders = out7.charts.reduce((sum, b) => sum + b.purchases, 0);
  assert.equal(totalRevenue, 1499);
  assert.equal(totalOrders, 2);
});

