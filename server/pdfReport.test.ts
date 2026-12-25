import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amountInWordsInr,
  buildCourseActivationCaption,
  buildTelegramReceiptCaption,
  generateEnrollmentReceiptPdfBuffer,
  generateStudentExamPdfBuffer,
} from './pdfReport.ts';
import { buildCourseActivationReplyMarkup } from './courseActivationTelegram.ts';

// Valid 1x1 transparent PNG data URI for testing embedded PNG logo rendering
const TEST_PNG_LOGO_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('amountInWordsInr converts INR amounts cleanly using Indian numbering system', () => {
  assert.equal(amountInWordsInr(0), 'Zero Rupees Only (Free Enrollment)');
  assert.equal(amountInWordsInr(3499), 'Rupees Three Thousand Four Hundred Ninety Nine Only');
  assert.equal(amountInWordsInr(3149.1), 'Rupees Three Thousand One Hundred Forty Nine and Ten Paise Only');
  assert.equal(amountInWordsInr(125000), 'Rupees One Lakh Twenty Five Thousand Only');
});

test('buildTelegramReceiptCaption formats savings, escapes HTML, and includes receipt metadata', () => {
  const caption = buildTelegramReceiptCaption({
    platformName: 'ADYANSH ACADEMY',
    receiptNumber: 'AA-2026-10421',
    issuedAtIso: '2026-12-25T10:00:00.000Z',
    studentName: 'Aarav <Test>',
    telegramUsername: 'aarav_test',
    telegramId: '5091827364',
    courseName: 'CDS & NDA <Live> 2027',
    enrollmentSource: 'payment',
    paymentGateway: 'razorpay',
    originalPriceInr: 4799,
    batchPriceInr: 3499,
    couponCode: 'NEWYEAR10',
    couponDiscountInr: 349.9,
    amountPaidInr: 3149.1,
    utrReference: 'pay_ABC123456789',
    paymentStatus: 'VERIFIED',
    grantedAtIso: '2026-12-25T10:00:00.000Z',
    expiresAtIso: '2027-06-25T10:00:00.000Z',
    validityDays: 182,
    supportEmail: 'support@adyansh.academy',
  });

  assert.ok(caption.includes('AA-2026-10421'));
  assert.ok(caption.includes('CDS &amp; NDA &lt;Live&gt; 2027'));
  assert.ok(caption.includes('NEWYEAR10'));
  assert.ok(caption.includes('pay_ABC123456789'));
  assert.ok(caption.includes('Saved ₹1,649.9'));
  assert.ok(caption.includes('support@adyansh.academy'));
});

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

test('generateEnrollmentReceiptPdfBuffer generates a valid world-class branded enrollment & payment receipt PDF', async () => {
  const buffer = await generateEnrollmentReceiptPdfBuffer({
    platformName: 'ADYANSH ACADEMY',
    logoUrl: TEST_PNG_LOGO_DATA_URL,
    brandColor: '#F5A623',
    brandTagline: 'Learn. Practice. Achieve.',
    ownerName: 'Arman Kumar Mohanty',
    businessAddress: 'Bhubaneswar, Odisha, India - 751001',
    supportEmail: 'support@adyansh.academy',
    supportPhone: '+91 98765 43210',
    supportAvailability: 'Mon–Sat, 9 AM – 7 PM IST',
    receiptNumber: 'AA-2026-10421',
    issuedAtIso: '2026-12-25T10:15:00.000Z',
    studentName: 'Meera Iyer',
    studentEmail: 'meera.iyer@example.com',
    studentMobile: '+91 98765 11122',
    telegramUsername: 'meera_iyer',
    telegramId: '6182930475',
    courseName: 'CDS (I) Viraat 2.0 2027',
    enrollmentSource: 'payment',
    paymentGateway: 'razorpay',
    paymentMethod: 'upi',
    originalPriceInr: 4799,
    batchPriceInr: 3499,
    couponCode: 'NEWYEAR10',
    couponDiscountInr: 349.9,
    taxRatePercent: 0,
    taxAmountInr: 0,
    amountPaidInr: 3149.1,
    utrReference: 'pay_ABC123456789',
    razorpayOrderId: 'order_XYZ987654321',
    paymentStatus: 'VERIFIED',
    grantedAtIso: '2026-12-25T10:14:00.000Z',
    expiresAtIso: '2027-06-25T10:14:00.000Z',
    validityDays: 182,
    communityName: 'CDS Viraat 2027 Group',
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 2500, `Expected receipt PDF buffer > 2500 bytes, got ${buffer.length}`);
  assert.equal(buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  const rawPdf = buffer.toString('latin1');
  assert.ok(rawPdf.includes('%%EOF'));
});

test('buildCourseActivationCaption consolidates receipt details, group invite link, and Telegram limit', () => {
  const paidCaption = buildCourseActivationCaption(
    {
      platformName: 'ADYANSH ACADEMY',
      receiptNumber: 'AA-2026-88101',
      issuedAtIso: '2026-12-25T10:00:00.000Z',
      studentName: 'Rohan Verma',
      telegramUsername: 'rohan_v',
      telegramId: '5091827364',
      courseName: 'CDS (I) Viraat & <Elite> 2027',
      enrollmentSource: 'payment',
      paymentGateway: 'razorpay',
      paymentMethod: 'upi',
      originalPriceInr: 4799,
      batchPriceInr: 3499,
      couponCode: 'WIN10',
      couponDiscountInr: 350,
      amountPaidInr: 3149,
      utrReference: 'pay_RZP998877',
      paymentStatus: 'VERIFIED',
      grantedAtIso: '2026-12-25T10:00:00.000Z',
      expiresAtIso: '2027-06-25T10:00:00.000Z',
      validityDays: 182,
      communityName: 'Viraat <Official> Batch',
      supportEmail: 'support@adyansh.academy',
      supportPhone: '+91 98765 43210',
    },
    {
      inviteUrl: 'https://t.me/+AbCdEf123456',
      attachedAsDocument: false,
    },
  );

  assert.ok(paidCaption.includes('Course Activated!'));
  assert.ok(paidCaption.includes('CDS (I) Viraat &amp; &lt;Elite&gt; 2027'));
  assert.ok(paidCaption.includes('AA-2026-88101'));
  assert.ok(paidCaption.includes('WIN10'));
  assert.ok(paidCaption.includes('pay_RZP998877'));
  assert.ok(paidCaption.includes('https://t.me/+AbCdEf123456'));
  assert.ok(paidCaption.includes('Viraat &lt;Official&gt; Batch'));
  assert.ok(paidCaption.includes('download your official PDF receipt'));

  const extendedAdminCaption = buildCourseActivationCaption(
    {
      platformName: 'ADYANSH ACADEMY',
      receiptNumber: 'AA-2026-99002',
      issuedAtIso: '2026-12-25T10:00:00.000Z',
      studentName: 'Meera Iyer',
      telegramUsername: 'meera',
      telegramId: '6182930475',
      courseName: 'A'.repeat(400),
      enrollmentSource: 'admin_grant',
      amountPaidInr: 0,
      paymentStatus: 'VALIDITY EXTENDED',
      grantedAtIso: '2026-12-25T10:00:00.000Z',
      expiresAtIso: '2027-03-25T10:00:00.000Z',
      validityDays: 90,
      communityName: 'B'.repeat(400),
      supportEmail: 'help@adyansh.academy',
    },
    {
      inviteUrl: 'https://t.me/+GrantInvite999',
      isExtended: true,
      attachedAsDocument: true,
    },
  );

  const plainLen = extendedAdminCaption.replace(/<[^>]+>/g, '').length;
  assert.ok(plainLen <= 1020, `Expected Telegram caption <= 1020 plain chars, got ${plainLen}`);
  assert.ok(extendedAdminCaption.includes('Course Access Extended!'));
  assert.ok(extendedAdminCaption.includes('ADMIN GRANT'));
  assert.ok(extendedAdminCaption.includes('https://t.me/+GrantInvite999'));
});

test('buildCourseActivationReplyMarkup builds unified inline buttons cleanly', () => {
  const markup = buildCourseActivationReplyMarkup({
    inviteUrl: 'https://t.me/+SingleUseInvite',
    paymentOrderId: 'pay_12345',
    includeReceiptButton: true,
    miniAppBaseUrl: 'https://academy.example.com',
  }) as { inline_keyboard: Array<Array<Record<string, unknown>>> } | undefined;

  assert.ok(markup);
  assert.equal(markup.inline_keyboard.length, 3);
  assert.equal(markup.inline_keyboard[0][0].url, 'https://t.me/+SingleUseInvite');
  assert.equal(markup.inline_keyboard[1][0].callback_data, 'receipt_pay:pay_12345');
  assert.deepEqual(markup.inline_keyboard[2][0].web_app, { url: 'https://academy.example.com/miniapp?tab=courses' });

  const localDevMarkup = buildCourseActivationReplyMarkup({
    inviteUrl: 'https://t.me/+Invite2',
    enrollmentId: 'enr_999',
    includeReceiptButton: true,
    miniAppBaseUrl: 'http://localhost:3000',
  }) as { inline_keyboard: Array<Array<Record<string, unknown>>> } | undefined;

  assert.ok(localDevMarkup);
  assert.equal(localDevMarkup.inline_keyboard.length, 2);
  assert.equal(localDevMarkup.inline_keyboard[1][0].callback_data, 'receipt_enr:enr_999');
});

