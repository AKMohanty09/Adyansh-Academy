import test from 'node:test';
import assert from 'node:assert/strict';
import { store, uid } from './store.ts';
import {
  buildGroupQuizLeaderboard,
  buildStudentExamPdf,
  persistResultsAndPurgeExamQuestions,
} from './liveQuizRunner.ts';

test('persistResultsAndPurgeExamQuestions saves verified student scores and removes all quiz questions and polls', async () => {
  const db = store.read();
  const prevStudents = [...db.students];
  const prevCourses = [...db.courses];
  const prevExams = [...db.examinations];
  const prevSessions = [...(db.liveExamSessions || [])];
  const prevExamSessions = [...db.examSessions];
  const prevPolls = [...db.telegramQuizPolls];
  const prevAnswers = [...db.telegramQuizAnswers];

  store.setPersistDisabled(true);

  try {
    const courseId = uid('crs');
    const examId = uid('ex');
    const sessId = uid('lsess');
    const stu1Id = uid('stu');
    const stu2Id = uid('stu');
    const poll1Id = `tg_poll_1_${Date.now()}`;
    const poll2Id = `tg_poll_2_${Date.now()}`;

    db.courses.push({
      id: courseId,
      name: 'UPSC Economy Live Batch',
      description: '',
      thumbnailUrl: '',
      isFree: false,
      priceInr: 999,
      validityDays: 180,
      status: 'published',
      sortOrder: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    db.students.push(
      {
        id: stu1Id,
        name: 'Ananya Sharma',
        telegramId: '700100100',
        telegramUsername: 'ananya_s',
        avatarUrl: '',
        mobile: '',
        status: 'active',
        registeredAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      },
      {
        id: stu2Id,
        name: 'Rohan Kulkarni',
        telegramId: '700200200',
        telegramUsername: 'rohan_k',
        avatarUrl: '',
        mobile: '',
        status: 'active',
        registeredAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      },
    );

    db.examinations.push({
      id: examId,
      title: 'Monetary Policy Live Quiz',
      description: '',
      instructions: '',
      courseId,
      selectedSetIds: [],
      selectedQuestionIds: [],
      randomCount: 0,
      durationMinutes: 15,
      timePerQuestionSeconds: 45,
      questionCount: 2,
      marksPerCorrect: 4,
      negativeMarking: 1,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 900_000).toISOString(),
      maxAttempts: 1,
      eligibilityType: 'enrolled_only',
      status: 'results_published',
      leaderboardEnabled: true,
      provisionalLeaderboard: false,
      hideStudentNames: false,
      resultReleasePolicy: 'immediate',
      tieBreaker: 'time_taken',
      reminderMinutes: [0],
      snapshotLocked: true,
      snapshotQuestions: [
        {
          id: uid('snap'),
          sourceQuestionId: '',
          order: 1,
          questionText: 'Who sets the Repo Rate in India?',
          options: ['RBI MPC', 'SEBI', 'NITI Aayog', 'Finance Commission'],
          correctOptionIndex: 0,
          explanation: 'RBI Monetary Policy Committee sets the policy repo rate.',
          topicTag: 'Banking',
          difficulty: 'easy',
        },
        {
          id: uid('snap'),
          sourceQuestionId: '',
          order: 2,
          questionText: 'CRR stands for?',
          options: ['Credit Reserve Rate', 'Cash Reserve Ratio', 'Capital Reserve Rate', 'Core Ratio Rate'],
          correctOptionIndex: 1,
          explanation: 'Cash Reserve Ratio.',
          topicTag: 'Banking',
          difficulty: 'easy',
        },
      ],
      createdAt: new Date().toISOString(),
    });

    db.liveExamSessions.push({
      id: sessId,
      examinationId: examId,
      courseId,
      telegramGroupId: '-100999888777',
      groupName: 'Economy Group',
      sessionNumber: 1,
      status: 'completed',
      startedBy: 'Admin',
      startedAt: new Date(Date.now() - 600_000).toISOString(),
      endedAt: new Date().toISOString(),
    });

    db.telegramQuizPolls.push(
      {
        id: uid('poll'),
        examinationId: examId,
        liveExamSessionId: sessId,
        questionId: 'q1',
        questionOrder: 1,
        telegramGroupId: '-100999888777',
        telegramPollId: poll1Id,
        questionText: 'Who sets the Repo Rate in India?',
        options: ['RBI MPC', 'SEBI', 'NITI Aayog', 'Finance Commission'],
        correctOptionIndex: 0,
        explanation: 'RBI MPC',
        openPeriodSeconds: 45,
        sentAt: new Date().toISOString(),
        closesAt: new Date().toISOString(),
      },
      {
        id: uid('poll'),
        examinationId: examId,
        liveExamSessionId: sessId,
        questionId: 'q2',
        questionOrder: 2,
        telegramGroupId: '-100999888777',
        telegramPollId: poll2Id,
        questionText: 'CRR stands for?',
        options: ['Credit Reserve Rate', 'Cash Reserve Ratio', 'Capital Reserve Rate', 'Core Ratio Rate'],
        correctOptionIndex: 1,
        explanation: 'CRR',
        openPeriodSeconds: 45,
        sentAt: new Date().toISOString(),
        closesAt: new Date().toISOString(),
      },
    );

    const t0 = Date.now() - 120_000;
    db.telegramQuizAnswers.push(
      {
        id: uid('qans'),
        examinationId: examId,
        liveExamSessionId: sessId,
        telegramPollId: poll1Id,
        studentId: stu1Id,
        telegramUserId: '700100100',
        selectedOptionIndex: 0,
        isCorrect: true,
        answeredAt: new Date(t0).toISOString(),
      },
      {
        id: uid('qans'),
        examinationId: examId,
        liveExamSessionId: sessId,
        telegramPollId: poll2Id,
        studentId: stu1Id,
        telegramUserId: '700100100',
        selectedOptionIndex: 1,
        isCorrect: true,
        answeredAt: new Date(t0 + 15_000).toISOString(),
      },
      {
        id: uid('qans'),
        examinationId: examId,
        liveExamSessionId: sessId,
        telegramPollId: poll1Id,
        studentId: stu2Id,
        telegramUserId: '700200200',
        selectedOptionIndex: 0,
        isCorrect: true,
        answeredAt: new Date(t0 + 5_000).toISOString(),
      },
      {
        id: uid('qans'),
        examinationId: examId,
        liveExamSessionId: sessId,
        telegramPollId: poll2Id,
        studentId: stu2Id,
        telegramUserId: '700200200',
        selectedOptionIndex: 0,
        isCorrect: false,
        answeredAt: new Date(t0 + 25_000).toISOString(),
      },
    );

    const summary = persistResultsAndPurgeExamQuestions(examId, sessId);
    assert.equal(summary.totalQuestions, 2);
    assert.equal(summary.savedCount, 2);

    const examAfter = db.examinations.find((e) => e.id === examId)!;
    assert.equal(examAfter.questionCount, 2);
    assert.equal(examAfter.snapshotQuestions.length, 0);
    assert.equal(examAfter.selectedSetIds.length, 0);
    assert.equal(examAfter.selectedQuestionIds.length, 0);
    assert.equal(db.telegramQuizPolls.filter((p) => p.examinationId === examId).length, 0);
    assert.equal(db.telegramQuizAnswers.filter((a) => a.examinationId === examId).length, 0);

    // Persisted student examSessions retain exact results and ranks
    const savedRows = db.examSessions.filter((s) => s.examinationId === examId);
    assert.equal(savedRows.length, 2);
    const ananyaSession = savedRows.find((s) => s.studentId === stu1Id)!;
    assert.equal(ananyaSession.rank, 1);
    assert.equal(ananyaSession.result?.finalScore, 8);
    assert.equal(ananyaSession.result?.maxMarks, 8);
    const rohanSession = savedRows.find((s) => s.studentId === stu2Id)!;
    assert.equal(rohanSession.rank, 2);
    assert.equal(rohanSession.result?.finalScore, 3); // 4 - 1 negative marking

    // Leaderboard & student PDF generation still work cleanly after questions are purged
    const postPurgeBoard = buildGroupQuizLeaderboard(examAfter, sessId);
    assert.equal(postPurgeBoard.length, 2);
    assert.equal(postPurgeBoard[0].displayName, 'Ananya Sharma');
    assert.equal(postPurgeBoard[0].finalScore, 8);
    assert.equal(postPurgeBoard[1].displayName, 'Rohan Kulkarni');
    assert.equal(postPurgeBoard[1].finalScore, 3);

    const pdf = await buildStudentExamPdf(examAfter, stu1Id, sessId);
    assert.equal(pdf.ok, true);
    assert.ok(pdf.buffer && pdf.buffer.length > 500);
  } finally {
    db.students = prevStudents;
    db.courses = prevCourses;
    db.examinations = prevExams;
    db.liveExamSessions = prevSessions;
    db.examSessions = prevExamSessions;
    db.telegramQuizPolls = prevPolls;
    db.telegramQuizAnswers = prevAnswers;
    store.setPersistDisabled(false);
  }
});
