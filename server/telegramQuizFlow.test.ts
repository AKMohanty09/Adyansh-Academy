import test from 'node:test';
import assert from 'node:assert/strict';
import { store, uid } from './store.ts';
import { handleTelegramWebhookUpdate } from './telegram.ts';
import { buildGroupQuizLeaderboard } from './liveQuizRunner.ts';

test('handleTelegramWebhookUpdate captures poll_answer and strictly isolates live exam sessions', async () => {
  const db = store.read();
  const prevStudents = [...db.students];
  const prevCourses = [...db.courses];
  const prevExams = [...db.examinations];
  const prevSessions = [...(db.liveExamSessions || [])];
  const prevPolls = [...db.telegramQuizPolls];
  const prevAnswers = [...db.telegramQuizAnswers];

  store.setPersistDisabled(true);

  try {
    const courseId = uid('crs');
    const examId = uid('ex');
    const sess1Id = uid('lsess');
    const sess2Id = uid('lsess');
    const poll1Id = 'tg_poll_s1_' + Date.now();
    const poll2Id = 'tg_poll_s2_' + Date.now();

    db.courses.push({
      id: courseId,
      name: 'Test Polity Course',
      description: '',
      thumbnailUrl: '',
      isFree: false,
      priceInr: 499,
      validityDays: 180,
      status: 'published',
      sortOrder: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    db.examinations.push({
      id: examId,
      title: 'Live Poll Test',
      description: '',
      instructions: '',
      courseId,
      selectedSetIds: [],
      selectedQuestionIds: [],
      randomCount: 0,
      durationMinutes: 15,
      marksPerCorrect: 2,
      negativeMarking: 0.5,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 900_000).toISOString(),
      maxAttempts: 1,
      eligibilityType: 'enrolled_only',
      status: 'live',
      leaderboardEnabled: true,
      provisionalLeaderboard: true,
      hideStudentNames: false,
      resultReleasePolicy: 'immediate',
      tieBreaker: 'time_taken',
      reminderMinutes: [0],
      snapshotLocked: true,
      snapshotQuestions: [
        {
          id: uid('q'),
          sourceQuestionId: '',
          order: 1,
          questionText: 'Capital of India?',
          options: ['New Delhi', 'Mumbai', 'Kolkata', 'Chennai'],
          correctOptionIndex: 0,
          explanation: 'New Delhi is the capital.',
          topicTag: 'GK',
          difficulty: 'easy',
        },
      ],
      createdAt: new Date().toISOString(),
    });

    db.liveExamSessions.push(
      {
        id: sess1Id,
        examinationId: examId,
        courseId,
        telegramGroupId: '-1001234567890',
        groupName: 'Group A',
        sessionNumber: 1,
        status: 'completed',
        startedBy: 'Admin',
        startedAt: new Date(Date.now() - 3600_000).toISOString(),
        endedAt: new Date(Date.now() - 1800_000).toISOString(),
      },
      {
        id: sess2Id,
        examinationId: examId,
        courseId,
        telegramGroupId: '-1001234567890',
        groupName: 'Group A',
        sessionNumber: 2,
        status: 'live',
        startedBy: 'Admin',
        startedAt: new Date().toISOString(),
      },
    );

    db.telegramQuizPolls.push(
      {
        id: uid('poll'),
        examinationId: examId,
        liveExamSessionId: sess1Id,
        questionId: 'q1',
        questionOrder: 1,
        telegramGroupId: '-1001234567890',
        telegramPollId: poll1Id,
        telegramMessageId: 42,
        questionText: 'Capital of India?',
        options: ['New Delhi', 'Mumbai', 'Kolkata', 'Chennai'],
        correctOptionIndex: 0,
        explanation: 'New Delhi is the capital.',
        openPeriodSeconds: 30,
        sentAt: new Date(Date.now() - 3600_000).toISOString(),
        closesAt: new Date(Date.now() - 1800_000).toISOString(),
      },
      {
        id: uid('poll'),
        examinationId: examId,
        liveExamSessionId: sess2Id,
        questionId: 'q1',
        questionOrder: 1,
        telegramGroupId: '-1001234567890',
        telegramPollId: poll2Id,
        telegramMessageId: 99,
        questionText: 'Capital of India?',
        options: ['New Delhi', 'Mumbai', 'Kolkata', 'Chennai'],
        correctOptionIndex: 0,
        explanation: 'New Delhi is the capital.',
        openPeriodSeconds: 30,
        sentAt: new Date().toISOString(),
        closesAt: new Date(Date.now() + 60_000).toISOString(),
      },
    );

    // Seed Session #1 answer from Riya Verma (should NOT leak into Session #2!)
    const riyaId = uid('stu');
    db.students.push({
      id: riyaId,
      name: 'Riya Verma',
      telegramId: '998877665',
      telegramUsername: 'riya_v',
      avatarUrl: '',
      mobile: '',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    });
    db.telegramQuizAnswers.push({
      id: uid('qans'),
      examinationId: examId,
      liveExamSessionId: sess1Id,
      telegramPollId: poll1Id,
      studentId: riyaId,
      telegramUserId: '998877665',
      selectedOptionIndex: 0,
      isCorrect: true,
      answeredAt: new Date(Date.now() - 3500_000).toISOString(),
    });

    const exam = db.examinations.find((e) => e.id === examId)!;

    // Before anyone answers Session #2, its leaderboard must be completely EMPTY
    const s2Before = buildGroupQuizLeaderboard(exam, sess2Id);
    assert.equal(s2Before.length, 0);

    // Late answer to closed Session #1 outside grace window must be rejected
    await handleTelegramWebhookUpdate({
      poll_answer: {
        poll_id: poll1Id,
        user: { id: 111222333, first_name: 'Late', last_name: 'User', username: 'late_u' },
        option_ids: [0],
      },
    });
    assert.equal(db.telegramQuizAnswers.filter((a) => a.liveExamSessionId === sess1Id).length, 1);

    // Answer to active Session #2 from Arjun must be captured ONLY in Session #2
    let callbackFired = false;
    await handleTelegramWebhookUpdate(
      {
        poll_answer: {
          poll_id: poll2Id,
          user: { id: 556677889, first_name: 'Arjun', last_name: 'Nair', username: 'arjun_n' },
          option_ids: [0],
        },
      },
      undefined,
      (evt) => {
        if (evt.examinationId === examId && evt.telegramPollId === poll2Id) {
          callbackFired = true;
        }
      },
    );

    assert.equal(callbackFired, true);
    const s1Board = buildGroupQuizLeaderboard(exam, sess1Id);
    const s2Board = buildGroupQuizLeaderboard(exam, sess2Id);
    assert.equal(s1Board.length, 1);
    assert.equal(s1Board[0].displayName, 'Riya Verma');
    assert.equal(s2Board.length, 1);
    assert.equal(s2Board[0].displayName, 'Arjun Nair');
  } finally {
    db.students = prevStudents;
    db.courses = prevCourses;
    db.examinations = prevExams;
    db.liveExamSessions = prevSessions;
    db.telegramQuizPolls = prevPolls;
    db.telegramQuizAnswers = prevAnswers;
    store.setPersistDisabled(false);
  }
});
