import test from 'node:test';
import assert from 'node:assert/strict';
import { store } from './store.ts';
import {
  buildMcqSetLeaderboardPayload,
  buildStudentAvatarProxyUrl,
  isMcqSetResultAccessibleToStudent,
} from './mcqLeaderboard.ts';

test('isMcqSetResultAccessibleToStudent enforces published status and availableFrom schedule', () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const future = new Date(Date.now() + 60_000).toISOString();

  assert.equal(isMcqSetResultAccessibleToStudent({ status: 'draft' }).accessible, false);
  assert.equal(isMcqSetResultAccessibleToStudent({ status: 'archived' }).accessible, false);
  assert.equal(isMcqSetResultAccessibleToStudent({ status: 'published', availableFrom: future }).accessible, false);
  assert.equal(isMcqSetResultAccessibleToStudent({ status: 'published', availableFrom: past }).accessible, true);
  assert.equal(isMcqSetResultAccessibleToStudent({ status: 'published' }).accessible, true);
});

test('buildMcqSetLeaderboardPayload deduplicates official 1st attempts, excludes unanswered response time, and applies 3-tier tie breaking', () => {
  const db = store.read();
  const snapshot = structuredClone(db);

  try {
    db.courses = [
      {
        id: 'crs_lb_test',
        name: 'CDS Foundation',
        description: '',
        thumbnailUrl: '',
        isFree: true,
        priceInr: 0,
        validityDays: 180,
        status: 'published',
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.subjects = [
      {
        id: 'sub_lb_test',
        courseId: 'crs_lb_test',
        name: 'Polity',
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.chapters = [
      {
        id: 'ch_lb_test',
        subjectId: 'sub_lb_test',
        name: 'Constitutional Framework',
        isPublished: true,
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.mcqSets = [
      {
        id: 'set_lb_test',
        chapterId: 'ch_lb_test',
        title: 'Preamble & Fundamental Rights',
        description: '',
        marksPerCorrect: 4,
        negativeMarking: 1,
        practiceAttemptLimit: 0,
        status: 'published',
        showExplanations: true,
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.questions = [
      {
        id: 'q_lb_1',
        mcqSetId: 'set_lb_test',
        questionText: 'Q1',
        options: ['A', 'B', 'C', 'D'],
        correctOptionIndex: 0,
        explanation: '',
        difficulty: 'easy',
        topicTag: 'Polity',
        version: 1,
        versions: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'q_lb_2',
        mcqSetId: 'set_lb_test',
        questionText: 'Q2',
        options: ['A', 'B', 'C', 'D'],
        correctOptionIndex: 1,
        explanation: '',
        difficulty: 'medium',
        topicTag: 'Polity',
        version: 1,
        versions: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    db.students = [
      {
        id: 'stu_a',
        name: 'Aarav Verma',
        telegramId: '1001',
        telegramUsername: 'aarav',
        avatarUrl: '',
        mobile: '',
        status: 'active',
        registeredAt: '2026-01-01T00:00:00.000Z',
        lastActiveAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'stu_b',
        name: 'Diya Nair',
        telegramId: '1002',
        telegramUsername: 'diya',
        avatarUrl: '',
        mobile: '',
        status: 'active',
        registeredAt: '2026-01-01T00:00:00.000Z',
        lastActiveAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'stu_c',
        name: 'Kabir Sen',
        telegramId: '1003',
        telegramUsername: 'kabir',
        avatarUrl: '',
        mobile: '',
        status: 'active',
        registeredAt: '2026-01-01T00:00:00.000Z',
        lastActiveAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    db.practiceAttempts = [
      // stu_a: 2 correct -> 8 marks, 100% acc, 12.0s avg
      {
        id: 'att_a_1',
        studentId: 'stu_a',
        mcqSetId: 'set_lb_test',
        attemptNumber: 1,
        isOfficial: true,
        startedAt: '2026-01-01T10:00:00.000Z',
        submittedAt: '2026-01-01T10:00:24.000Z',
        status: 'submitted',
        answers: {
          q_lb_1: { questionId: 'q_lb_1', selectedIndex: 0, isMarkedForReview: false, responseTimeSeconds: 10, updatedAt: '2026-01-01T10:00:10.000Z' },
          q_lb_2: { questionId: 'q_lb_2', selectedIndex: 1, isMarkedForReview: false, responseTimeSeconds: 14, updatedAt: '2026-01-01T10:00:24.000Z' },
        },
        result: {
          totalQuestions: 2,
          attempted: 2,
          correct: 2,
          incorrect: 0,
          unattempted: 0,
          marksObtained: 8,
          negativeMarks: 0,
          finalScore: 8,
          maxMarks: 8,
          percentage: 100,
          accuracy: 100,
          timeTakenSeconds: 24,
          topicBreakdown: [],
        },
      },
      // stu_b: 2 correct -> 8 marks, 100% acc, 7.5s avg (beats stu_a on avgResponseTimeSeconds!)
      {
        id: 'att_b_1',
        studentId: 'stu_b',
        mcqSetId: 'set_lb_test',
        attemptNumber: 1,
        isOfficial: true,
        startedAt: '2026-01-01T10:00:00.000Z',
        submittedAt: '2026-01-01T10:00:15.000Z',
        status: 'submitted',
        answers: {
          q_lb_1: { questionId: 'q_lb_1', selectedIndex: 0, isMarkedForReview: false, responseTimeSeconds: 6, updatedAt: '2026-01-01T10:00:06.000Z' },
          q_lb_2: { questionId: 'q_lb_2', selectedIndex: 1, isMarkedForReview: false, responseTimeSeconds: 9, updatedAt: '2026-01-01T10:00:15.000Z' },
        },
        result: {
          totalQuestions: 2,
          attempted: 2,
          correct: 2,
          incorrect: 0,
          unattempted: 0,
          marksObtained: 8,
          negativeMarks: 0,
          finalScore: 8,
          maxMarks: 8,
          percentage: 100,
          accuracy: 100,
          timeTakenSeconds: 15,
          topicBreakdown: [],
        },
      },
      // stu_c: attempt 1 -> 1 correct, 1 unattempted -> 4 marks, 100% acc, 8s avg; attempt 2 should be ignored!
      {
        id: 'att_c_1',
        studentId: 'stu_c',
        mcqSetId: 'set_lb_test',
        attemptNumber: 1,
        isOfficial: true,
        startedAt: '2026-01-01T10:00:00.000Z',
        submittedAt: '2026-01-01T10:00:20.000Z',
        status: 'submitted',
        answers: {
          q_lb_1: { questionId: 'q_lb_1', selectedIndex: 0, isMarkedForReview: false, responseTimeSeconds: 8, updatedAt: '2026-01-01T10:00:08.000Z' },
        },
        result: {
          totalQuestions: 2,
          attempted: 1,
          correct: 1,
          incorrect: 0,
          unattempted: 1,
          marksObtained: 4,
          negativeMarks: 0,
          finalScore: 4,
          maxMarks: 8,
          percentage: 50,
          accuracy: 100,
          timeTakenSeconds: 20,
          topicBreakdown: [],
        },
      },
      {
        id: 'att_c_2',
        studentId: 'stu_c',
        mcqSetId: 'set_lb_test',
        attemptNumber: 2,
        isOfficial: false,
        startedAt: '2026-01-01T11:00:00.000Z',
        submittedAt: '2026-01-01T11:00:05.000Z',
        status: 'submitted',
        answers: {
          q_lb_1: { questionId: 'q_lb_1', selectedIndex: 0, isMarkedForReview: false, responseTimeSeconds: 2, updatedAt: '2026-01-01T11:00:02.000Z' },
          q_lb_2: { questionId: 'q_lb_2', selectedIndex: 1, isMarkedForReview: false, responseTimeSeconds: 2, updatedAt: '2026-01-01T11:00:04.000Z' },
        },
        result: {
          totalQuestions: 2,
          attempted: 2,
          correct: 2,
          incorrect: 0,
          unattempted: 0,
          marksObtained: 8,
          negativeMarks: 0,
          finalScore: 8,
          maxMarks: 8,
          percentage: 100,
          accuracy: 100,
          timeTakenSeconds: 5,
          topicBreakdown: [],
        },
      },
    ];

    const payload = buildMcqSetLeaderboardPayload({
      mcqSetId: 'set_lb_test',
      currentStudentId: 'stu_a',
      includeUsername: true,
    });

    assert.ok(payload);
    assert.equal(payload.totalParticipants, 3);
    assert.equal(payload.totalMarks, 8);
    assert.equal(payload.courseName, 'CDS Foundation');
    assert.equal(payload.chapterName, '1. Constitutional Framework');

    // Rank 1: Diya Nair (8 marks, 100% acc, 7.5s)
    // Rank 2: Aarav Verma (8 marks, 100% acc, 12.0s)
    // Rank 3: Kabir Sen (4 marks from 1st attempt; reattempt ignored)
    assert.deepEqual(
      payload.leaderboard.map((e) => ({ rank: e.rank, id: e.studentId, marks: e.securedMarks, avg: e.avgResponseTimeSeconds })),
      [
        { rank: 1, id: 'stu_b', marks: 8, avg: 7.5 },
        { rank: 2, id: 'stu_a', marks: 8, avg: 12 },
        { rank: 3, id: 'stu_c', marks: 4, avg: 8 },
      ],
    );
    assert.equal(payload.leaderboard[0].avatarUrl, buildStudentAvatarProxyUrl('stu_b'));
    assert.equal(payload.leaderboard[2].unattempted, 1);
    assert.equal(payload.leaderboard[2].attempted, 1);
  } finally {
    Object.assign(db, snapshot);
  }
});
