import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateEnrollmentReceiptPdfBuffer,
  generateStudentExamPdfBuffer,
} from './pdfReport.ts';

// Valid 1x1 transparent PNG data URI for testing embedded PNG logo rendering
const TEST_PNG_LOGO_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('generateStudentExamPdfBuffer generates a valid multi-item PDF scorecard buffer with custom branding', async () => {
  const buffer = await generateStudentExamPdfBuffer({
    platformName: 'Apex Civil Academy',
    logoUrl: TEST_PNG_LOGO_DATA_URL,
    brandColor: '#047857',
    brandTagline: 'Precision Competitive Prep',
    examTitle: 'Indian Polity Live Marathon',
    courseName: 'UPSC GS Foundation 2026',
    studentName: 'Aarav Sharma',
    telegramUsername: 'aarav_sharma',
    telegramId: '5091827364',
    rank: 1,
    totalParticipants: 18,
    finalScore: 1.34,
    maxMarks: 6,
    percentage: 22,
    accuracy: 50,
    correctCount: 1,
    incorrectCount: 1,
    unattemptedCount: 1,
    timeTakenSeconds: 74,
    marksPerCorrect: 2,
    negativeMarking: 0.66,
    generatedAtIso: '2026-12-22T10:00:00.000Z',
    items: [
      {
        order: 1,
        questionText: 'Which Article deals with Equality before Law?',
        options: ['Article 12', 'Article 14', 'Article 19', 'Article 21'],
        selectedOptionIndex: 1,
        correctOptionIndex: 1,
        isCorrect: true,
        explanation: 'Article 14 guarantees equality before law and equal protection of laws.',
        topicTag: 'Fundamental Rights',
      },
      {
        order: 2,
        questionText: 'Who presides over a joint sitting of Parliament?',
        options: ['President', 'Prime Minister', 'Speaker of Lok Sabha', 'Vice President'],
        selectedOptionIndex: 0,
        correctOptionIndex: 2,
        isCorrect: false,
        explanation: 'Under Article 118(4), the Speaker of Lok Sabha presides over a joint sitting.',
        topicTag: 'Parliament',
      },
      {
        order: 3,
        questionText: 'Which Schedule contains anti-defection provisions?',
        options: ['Eighth Schedule', 'Ninth Schedule', 'Tenth Schedule', 'Twelfth Schedule'],
        selectedOptionIndex: null,
        correctOptionIndex: 2,
        isCorrect: null,
        explanation: 'The 52nd Amendment Act added the Tenth Schedule (Anti-Defection Law).',
        topicTag: 'Schedules',
      },
    ],
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1500, `Expected PDF buffer > 1500 bytes, got ${buffer.length}`);
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  const rawPdf = buffer.toString('latin1');
  assert.ok(rawPdf.includes('%%EOF'));
});

test('generateEnrollmentReceiptPdfBuffer generates a valid branded enrollment & payment receipt PDF', async () => {
  const buffer = await generateEnrollmentReceiptPdfBuffer({
    platformName: 'Apex Civil Academy',
    logoUrl: TEST_PNG_LOGO_DATA_URL,
    brandColor: '#be123c',
    brandTagline: 'Verified Enrollment Authority',
    supportContact: '@apex_support_desk',
    receiptNumber: 'RCPT-2026-0042',
    issuedAtIso: '2026-12-22T10:15:00.000Z',
    studentName: 'Meera Iyer',
    telegramUsername: 'meera_iyer',
    telegramId: '6182930475',
    courseName: 'UPSC Mains Ethics & Essay Intensive',
    enrollmentSource: 'payment',
    amountPaidInr: 4999,
    utrReference: '435612897412',
    paymentStatus: 'Verified & Active',
    grantedAtIso: '2026-12-22T10:14:00.000Z',
    expiresAtIso: '2027-06-22T10:14:00.000Z',
    validityDays: 182,
    communityName: 'UPSC Ethics 2026 Group',
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1500, `Expected receipt PDF buffer > 1500 bytes, got ${buffer.length}`);
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  const rawPdf = buffer.toString('latin1');
  assert.ok(rawPdf.includes('%%EOF'));
});
