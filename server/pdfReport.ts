import PDFDocument from 'pdfkit';
import { formatDurationClock } from '../src/utils/examEngine.ts';
import type { CourseEnrollment, PaymentOrder, PlatformSettings } from '../src/shared/types.ts';
import { extractMediaIdFromUrl, getImageFromDatabase } from './mediaStore.ts';

export interface StudentPdfQuestionItem {
  order: number;
  questionText: string;
  options: [string, string, string, string];
  selectedOptionIndex: number | null;
  correctOptionIndex: number;
  isCorrect: boolean | null;
  explanation: string;
  topicTag?: string;
}

export interface StudentPdfReportInput {
  platformName: string;
  logoUrl?: string;
  brandColor?: string;
  brandTagline?: string;
  examTitle: string;
  courseName: string;
  studentName: string;
  telegramUsername: string;
  telegramId: string;
  rank: number | null;
  totalParticipants: number;
  finalScore: number;
  maxMarks: number;
  percentage: number;
  accuracy: number;
  correctCount: number;
  incorrectCount: number;
  unattemptedCount: number;
  timeTakenSeconds: number;
  marksPerCorrect: number;
  negativeMarking: number;
  generatedAtIso: string;
  items: StudentPdfQuestionItem[];
}

export interface EnrollmentReceiptPdfInput {
  platformName: string;
  logoUrl?: string;
  brandColor?: string;
  brandTagline?: string;
  supportContact?: string;
  ownerName?: string;
  businessAddress?: string;
  supportEmail?: string;
  supportPhone?: string;
  supportAvailability?: string;
  receiptNumber: string;
  issuedAtIso: string;
  studentName: string;
  studentEmail?: string;
  studentMobile?: string;
  telegramUsername: string;
  telegramId: string;
  courseName: string;
  enrollmentSource: 'payment' | 'free' | 'admin_grant';
  paymentGateway?: 'razorpay' | 'upi_legacy' | 'free' | 'coupon_100';
  paymentMethod?: string;
  originalPriceInr?: number;
  batchPriceInr?: number;
  couponCode?: string;
  couponDiscountInr?: number;
  taxRatePercent?: number;
  taxAmountInr?: number;
  amountPaidInr: number;
  utrReference?: string;
  razorpayOrderId?: string;
  paymentStatus: string;
  grantedAtIso: string;
  expiresAtIso: string;
  validityDays: number;
  communityName?: string;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function parseHexRgb(hex?: string): [number, number, number] {
  const clean = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim() : '#D97706';
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g).toString(16).padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

function resolvePdfPalette(brandColor?: string) {
  const [r, g, b] = parseHexRgb(brandColor);
  const headerBg = rgbToHex(r * 0.78, g * 0.78, b * 0.78);
  const accent = rgbToHex(r, g, b);
  // Ensure readable accent text on white paper even if brandColor is bright yellow/amber
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const accentInk = lum > 0.62 ? rgbToHex(r * 0.62, g * 0.52, b * 0.4) : accent;
  const softBg = rgbToHex(r + (255 - r) * 0.92, g + (255 - g) * 0.92, b + (255 - b) * 0.92);
  const headerSub = rgbToHex(r + (255 - r) * 0.72, g + (255 - g) * 0.72, b + (255 - b) * 0.72);
  return { headerBg, accent, accentInk, softBg, headerSub };
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRs(amount: number): string {
  const num = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return `Rs. ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatReceiptDate(iso: string, includeTime = false): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit', hour12: true } : {}),
  });
}

function numberToWordsIndian(n: number): string {
  if (n === 0) return 'Zero';
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const underHundred = (num: number): string => {
    if (num < 20) return ones[num];
    const t = tens[Math.floor(num / 10)];
    const o = ones[num % 10];
    return o ? `${t} ${o}` : t;
  };
  const underThousand = (num: number): string => {
    if (num < 100) return underHundred(num);
    const h = `${ones[Math.floor(num / 100)]} Hundred`;
    const rem = num % 100;
    return rem ? `${h} ${underHundred(rem)}` : h;
  };

  let rem = Math.floor(Math.abs(n));
  const parts: string[] = [];
  if (rem >= 10_000_000) {
    parts.push(`${numberToWordsIndian(Math.floor(rem / 10_000_000))} Crore`);
    rem %= 10_000_000;
  }
  if (rem >= 100_000) {
    parts.push(`${underHundred(Math.floor(rem / 100_000))} Lakh`);
    rem %= 100_000;
  }
  if (rem >= 1000) {
    parts.push(`${underHundred(Math.floor(rem / 1000))} Thousand`);
    rem %= 1000;
  }
  if (rem > 0) {
    parts.push(underThousand(rem));
  }
  return parts.join(' ').trim();
}

export function amountInWordsInr(amount: number): string {
  const safe = Math.max(0, Math.round((Number(amount) || 0) * 100) / 100);
  if (safe === 0) return 'Zero Rupees Only (Free Enrollment)';
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);
  const rupeeWords = numberToWordsIndian(rupees);
  if (paise > 0) {
    return `Rupees ${rupeeWords} and ${numberToWordsIndian(paise)} Paise Only`;
  }
  return `Rupees ${rupeeWords} Only`;
}

function getPlatformInitials(name: string): string {
  const words = (name || 'AA')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return (words[0] || 'AA').slice(0, 2).toUpperCase();
}

function formatPaymentMethodLabel(input: EnrollmentReceiptPdfInput): string {
  if (input.enrollmentSource === 'admin_grant') return 'Admin Grant';
  if (input.enrollmentSource === 'free' || input.paymentGateway === 'free') return 'Free Enrollment';
  if (input.paymentGateway === 'coupon_100') return '100% Coupon';
  const method = (input.paymentMethod || '').trim().toLowerCase();
  const methodPretty =
    method === 'upi'
      ? 'UPI'
      : method === 'card'
        ? 'Card'
        : method === 'netbanking'
          ? 'Netbanking'
          : method === 'wallet'
            ? 'Wallet'
            : method === 'razorpay'
              ? 'Online'
              : method
                ? method.toUpperCase()
                : '';
  if (input.paymentGateway === 'razorpay') {
    return methodPretty && methodPretty !== 'Online' ? `Razorpay (${methodPretty})` : 'Razorpay Secure';
  }
  if (input.paymentGateway === 'upi_legacy') return 'Verified UPI';
  return methodPretty || 'Verified Payment';
}

export function buildEnrollmentReceiptPdfInput(params: {
  settings: PlatformSettings;
  student: {
    name: string;
    email?: string;
    mobile?: string;
    telegramUsername: string;
    telegramId: string;
  };
  course: {
    name: string;
    isFree?: boolean;
    priceInr?: number;
    originalPriceInr?: number;
    validityDays?: number;
  };
  enrollment?: CourseEnrollment;
  payment?: PaymentOrder;
  community?: { groupName?: string };
  enrollmentSourceOverride?: 'payment' | 'free' | 'admin_grant';
  paymentStatusOverride?: string;
  issuedAtOverride?: string;
}): EnrollmentReceiptPdfInput {
  const { settings, student, course, enrollment, payment, community } = params;
  const biz = settings.businessIdentity;
  const platformName = settings.platformName || 'Adyansh Academy';
  const receiptNumber =
    payment?.orderCode ||
    (enrollment ? `ENR-${enrollment.id.slice(0, 8).toUpperCase()}` : `AA-${new Date().getFullYear()}-RECEIPT`);

  const source: 'payment' | 'free' | 'admin_grant' =
    params.enrollmentSourceOverride ||
    enrollment?.source ||
    (course.isFree ? 'free' : 'payment');

  const amountPaid = payment
    ? Number(payment.finalAmount ?? payment.expectedAmount ?? 0)
    : source === 'payment'
      ? Number(course.priceInr || 0)
      : 0;

  const batchPrice = payment?.originalAmount ?? (course.isFree ? 0 : Number(course.priceInr || 0));
  const originalPrice =
    typeof course.originalPriceInr === 'number' && course.originalPriceInr > batchPrice
      ? course.originalPriceInr
      : batchPrice;

  const nowIso = new Date().toISOString();
  const grantedAtIso = enrollment?.grantedAt || payment?.verifiedAt || payment?.createdAt || nowIso;
  const validityDays = course.validityDays || 180;
  const expiresAtIso =
    enrollment?.expiresAt ||
    new Date(new Date(grantedAtIso).getTime() + validityDays * 86_400_000).toISOString();

  const paymentStatus =
    params.paymentStatusOverride ||
    (payment
      ? payment.status.replace(/_/g, ' ')
      : source === 'free'
        ? 'FREE ENROLLMENT'
        : source === 'admin_grant'
          ? 'ADMIN GRANT'
          : 'VERIFIED');

  return {
    platformName,
    logoUrl: settings.logoUrlLight || settings.logoUrl || settings.logoUrlDark || '',
    brandColor: settings.brandColor,
    brandTagline: settings.brandTagline,
    supportContact: settings.supportContact,
    ownerName: biz?.ownerName?.trim() || undefined,
    businessAddress: biz?.businessAddress?.trim() || undefined,
    supportEmail: biz?.supportEmail?.trim() || undefined,
    supportPhone: biz?.supportPhone?.trim() || undefined,
    supportAvailability: biz?.supportAvailability?.trim() || undefined,
    receiptNumber,
    issuedAtIso: params.issuedAtOverride || payment?.verifiedAt || payment?.updatedAt || enrollment?.grantedAt || nowIso,
    studentName: payment?.billingName?.trim() || student.name,
    studentEmail: payment?.billingEmail?.trim() || student.email?.trim() || undefined,
    studentMobile: payment?.billingMobile?.trim() || payment?.studentMobile?.trim() || student.mobile?.trim() || undefined,
    telegramUsername: student.telegramUsername,
    telegramId: student.telegramId,
    courseName: course.name,
    enrollmentSource: source,
    paymentGateway: payment?.paymentGateway || (source === 'free' ? 'free' : undefined),
    paymentMethod: payment?.paymentMethod,
    originalPriceInr: originalPrice,
    batchPriceInr: batchPrice,
    couponCode: payment?.couponCode || undefined,
    couponDiscountInr: Number(payment?.discountAmount || 0) || undefined,
    taxRatePercent: Number(payment?.taxRatePercent || 0) || undefined,
    taxAmountInr: Number(payment?.taxAmount || 0) || undefined,
    amountPaidInr: amountPaid,
    utrReference: payment?.razorpayPaymentId || payment?.utrReference || undefined,
    razorpayOrderId: payment?.razorpayOrderId || undefined,
    paymentStatus,
    grantedAtIso,
    expiresAtIso,
    validityDays,
    communityName: community?.groupName || undefined,
  };
}

export function buildTelegramReceiptCaption(input: EnrollmentReceiptPdfInput): string {
  const paidStr = input.amountPaidInr > 0
    ? `₹${input.amountPaidInr.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(input.amountPaidInr) ? 0 : 2, maximumFractionDigits: 2 })}`
    : 'FREE';
  const batchDisc = Math.max(0, (input.originalPriceInr || 0) - (input.batchPriceInr || 0));
  const totalSaved = Math.round((batchDisc + (input.couponDiscountInr || 0)) * 100) / 100;
  const isVerified = /VERIFIED|ACTIVE|FREE|GRANT/i.test(input.paymentStatus);
  const statusIcon = isVerified ? '✅' : '🧾';

  const lines = [
    `${statusIcon} <b>${escapeHtml(input.platformName)} — Official Receipt</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `📚 <b>Course:</b> ${escapeHtml(input.courseName)}`,
    `🧾 <b>Receipt No:</b> <code>${escapeHtml(input.receiptNumber)}</code>`,
    `💰 <b>Amount Paid:</b> <b>${paidStr}</b>${totalSaved > 0 ? ` <i>(Saved ₹${totalSaved.toLocaleString('en-IN')})</i>` : ''}`,
  ];
  if (input.couponCode) {
    lines.push(`🎟 <b>Coupon:</b> <code>${escapeHtml(input.couponCode)}</code>`);
  }
  if (input.utrReference) {
    lines.push(`🔐 <b>Txn Ref:</b> <code>${escapeHtml(input.utrReference)}</code>`);
  }
  lines.push(`📅 <b>Valid Till:</b> ${escapeHtml(formatReceiptDate(input.expiresAtIso))} (${input.validityDays} days)`);
  lines.push(`📌 <b>Status:</b> ${escapeHtml(input.paymentStatus.toUpperCase())}`);
  if (input.supportEmail || input.supportPhone) {
    const contact = [input.supportEmail, input.supportPhone].filter(Boolean).join(' · ');
    lines.push(`\n💬 Support: ${escapeHtml(contact)}`);
  }
  lines.push(`\n<i>Your official PDF receipt is attached above for your records.</i>`);
  return lines.join('\n');
}

function formatAmountShort(amount: number): string {
  if (amount <= 0) return 'FREE';
  return `₹${amount.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildCourseActivationCaption(
  input: EnrollmentReceiptPdfInput,
  options?: {
    inviteUrl?: string;
    isExtended?: boolean;
    attachedAsDocument?: boolean;
  },
): string {
  const paidStr =
    input.enrollmentSource === 'admin_grant' && input.amountPaidInr <= 0
      ? 'ADMIN GRANT'
      : formatAmountShort(input.amountPaidInr);
  const batchDisc = Math.max(0, (input.originalPriceInr || 0) - (input.batchPriceInr || 0));
  const totalSaved = Math.round((batchDisc + (input.couponDiscountInr || 0)) * 100) / 100;
  const methodLabel = formatPaymentMethodLabel(input);
  const inviteUrl = options?.inviteUrl?.trim() || '';
  const heading = options?.isExtended ? 'Course Access Extended!' : 'Course Activated!';

  const safeCourse = input.courseName.trim().slice(0, 120);
  const safeGroup = (input.communityName || '').trim().slice(0, 80);

  const lines: string[] = [
    `✅ <b>${escapeHtml(input.platformName)} — ${heading}</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `📚 <b>Course:</b> ${escapeHtml(safeCourse)}`,
    `🧾 <b>Receipt No:</b> <code>${escapeHtml(input.receiptNumber)}</code>`,
    `💰 <b>Amount:</b> <b>${paidStr}</b>${totalSaved > 0 ? ` <i>(Saved ₹${totalSaved.toLocaleString('en-IN')})</i>` : ''}`,
    `💳 <b>Method:</b> ${escapeHtml(methodLabel)}`,
  ];
  if (input.couponCode) {
    lines.push(`🎟 <b>Coupon:</b> <code>${escapeHtml(input.couponCode)}</code>`);
  }
  if (input.utrReference) {
    lines.push(`🔐 <b>Txn Ref:</b> <code>${escapeHtml(input.utrReference)}</code>`);
  }
  lines.push(`📅 <b>Valid Till:</b> ${escapeHtml(formatReceiptDate(input.expiresAtIso))} (${input.validityDays} days)`);
  lines.push(`📌 <b>Status:</b> ${escapeHtml(input.paymentStatus.toUpperCase())}`);

  if (inviteUrl) {
    lines.push(
      '',
      safeGroup
        ? `👥 <b>Telegram Group (${escapeHtml(safeGroup)}):</b>`
        : `👥 <b>Telegram Study Group:</b>`,
      `🔗 ${escapeHtml(inviteUrl)}`,
    );
  } else if (safeGroup) {
    lines.push('', `👥 <b>Telegram Group:</b> ${escapeHtml(safeGroup)}`);
  }

  const contact = [input.supportEmail, input.supportPhone].filter(Boolean).join(' · ');
  if (contact) {
    lines.push('', `💬 <b>Support:</b> ${escapeHtml(contact)}`);
  }

  lines.push(
    '',
    options?.attachedAsDocument
      ? `<i>Official receipt PDF attached above · Tap below to join the course group.</i>`
      : `<i>Tap the buttons below to join the course group or download your official PDF receipt.</i>`,
  );

  // Enforce Telegram's 1024-character rendered caption limit safely
  const joined = lines.join('\n');
  const plainLen = joined.replace(/<[^>]+>/g, '').length;
  if (plainLen <= 1020) return joined;

  // Fallback compact version preserving essential receipt, group link & support info
  const compact: string[] = [
    `✅ <b>${escapeHtml(input.platformName)} — ${heading}</b>`,
    `📚 <b>Course:</b> ${escapeHtml(safeCourse.slice(0, 70))}`,
    `🧾 <b>Receipt:</b> <code>${escapeHtml(input.receiptNumber)}</code> · <b>${paidStr}</b>`,
    ...(input.utrReference ? [`🔐 <b>Txn Ref:</b> <code>${escapeHtml(input.utrReference)}</code>`] : []),
    `📅 <b>Valid Till:</b> ${escapeHtml(formatReceiptDate(input.expiresAtIso))} (${input.validityDays}d)`,
    ...(inviteUrl ? [`🔗 <b>Group Link:</b> ${escapeHtml(inviteUrl)}`] : []),
    ...(contact ? [`💬 ${escapeHtml(contact)}`] : []),
  ];
  return compact.join('\n');
}

async function resolveLogoBuffer(logoUrl?: string): Promise<Buffer | null> {
  const raw = logoUrl?.trim();
  if (!raw) return null;
  const mediaId = extractMediaIdFromUrl(raw);
  if (mediaId) {
    const stored = await getImageFromDatabase(mediaId);
    if (!stored) return null;
    if (stored.mimeType !== 'image/png' && stored.mimeType !== 'image/jpeg') return null;
    return stored.buffer.length > 0 && stored.buffer.length <= 2 * 1024 * 1024 ? stored.buffer : null;
  }
  const dataMatch = raw.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/i);
  if (dataMatch) {
    try {
      const buf = Buffer.from(dataMatch[2], 'base64');
      return buf.length > 0 && buf.length <= 2 * 1024 * 1024 ? buf : null;
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(raw)) {
    try {
      const res = await fetch(raw, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('png') && !ctype.includes('jpeg') && !ctype.includes('jpg')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 0 && buf.length <= 2 * 1024 * 1024 ? buf : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function generateStudentExamPdfBuffer(input: StudentPdfReportInput): Promise<Buffer> {
  const logoBuffer = await resolveLogoBuffer(input.logoUrl);
  const palette = resolvePdfPalette(input.brandColor);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: {
        Title: `${input.examTitle} — Scorecard (${input.studentName})`,
        Author: input.platformName,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    // Branded Header bar
    doc.roundedRect(leftX, 34, pageWidth, 74, 6).fill(palette.headerBg);
    let textLeft = leftX + 16;
    let logoRendered = false;
    if (logoBuffer) {
      try {
        doc.roundedRect(leftX + 14, 46, 50, 50, 6).fill('#ffffff');
        doc.image(logoBuffer, leftX + 17, 49, { fit: [44, 44], align: 'center', valign: 'center' });
        textLeft = leftX + 76;
        logoRendered = true;
      } catch {
        logoRendered = false;
      }
    }
    const textWidth = pageWidth - (logoRendered ? 92 : 32);

    doc.fillColor(palette.headerSub).font('Helvetica-Bold').fontSize(9).text(
      input.brandTagline?.trim()
        ? `${input.platformName.toUpperCase()}  •  ${input.brandTagline.trim()}`
        : input.platformName.toUpperCase(),
      textLeft,
      46,
      { width: textWidth, ellipsis: true },
    );
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15.5).text(input.examTitle, textLeft, 60, {
      width: textWidth,
      ellipsis: true,
    });
    doc.fillColor(palette.headerSub).font('Helvetica').fontSize(9).text(
      `Course: ${input.courseName}   •   Generated: ${new Date(input.generatedAtIso).toLocaleString('en-IN')}`,
      textLeft,
      84,
      { width: textWidth, ellipsis: true },
    );

    // Student Summary Box
    const summaryY = 120;
    doc.roundedRect(leftX, summaryY, pageWidth, 94, 6).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(13).text(input.studentName, leftX + 14, summaryY + 12);
    doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(
      `Telegram: @${input.telegramUsername || 'student'} (ID: ${input.telegramId})`,
      leftX + 14,
      summaryY + 30,
    );

    const rankText = input.rank ? `#${input.rank} of ${input.totalParticipants}` : 'Unranked';
    const colW = (pageWidth - 28) / 4;
    const statsY = summaryY + 52;

    const metrics = [
      { label: 'OFFICIAL RANK', value: rankText, color: palette.accentInk },
      { label: 'FINAL SCORE', value: `${input.finalScore} / ${input.maxMarks} (${input.percentage}%)`, color: '#0f172a' },
      { label: 'ACCURACY', value: `${input.accuracy}%`, color: '#047857' },
      {
        label: 'BREAKDOWN',
        value: `C:${input.correctCount}  W:${input.incorrectCount}  S:${input.unattemptedCount} (${formatDurationClock(input.timeTakenSeconds)})`,
        color: '#334155',
      },
    ];

    metrics.forEach((m, idx) => {
      const mx = leftX + 14 + idx * colW;
      doc.fillColor('#64748b').font('Helvetica-Bold').fontSize(7.5).text(m.label, mx, statsY, { width: colW - 6 });
      doc.fillColor(m.color).font('Helvetica-Bold').fontSize(10).text(m.value, mx, statsY + 12, { width: colW - 6 });
    });

    doc.y = summaryY + 112;
    doc.fillColor('#334155').font('Helvetica').fontSize(8.5).text(
      `Marking Scheme: +${input.marksPerCorrect} per correct answer, -${input.negativeMarking} per wrong answer. Issued by ${input.platformName}.`,
      leftX,
      doc.y,
    );
    doc.moveDown(0.7);
    if (input.items.length > 0) {
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text('Question-by-Question Review & Explanations', leftX);
      doc.moveDown(0.5);
    } else {
      doc.roundedRect(leftX, doc.y, pageWidth, 42, 5).fillAndStroke('#f8fafc', '#cbd5e1');
      doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(
        'Questions were automatically purged upon completion of the live examination. Official verified student score and rank summary are retained above.',
        leftX + 12,
        doc.y + 13,
        { width: pageWidth - 24 },
      );
      doc.y += 52;
    }

    const ensureSpace = (needed: number) => {
      if (doc.y + needed > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
      }
    };

    for (const item of input.items) {
      const qTitle = `Q${item.order}. ${item.questionText}`;
      const selectedLetter =
        item.selectedOptionIndex !== null && item.selectedOptionIndex >= 0 && item.selectedOptionIndex <= 3
          ? `${OPTION_LETTERS[item.selectedOptionIndex]}) ${item.options[item.selectedOptionIndex] || ''}`
          : 'Not Attempted';
      const correctLetter = `${OPTION_LETTERS[item.correctOptionIndex] ?? 'A'}) ${item.options[item.correctOptionIndex] || ''}`;
      const explText = item.explanation?.trim() || 'No explanation provided.';

      const statusLabel =
        item.isCorrect === true ? 'CORRECT' : item.isCorrect === false ? 'INCORRECT' : 'NOT ATTEMPTED';
      const statusColor =
        item.isCorrect === true ? '#15803d' : item.isCorrect === false ? '#b91c1c' : '#64748b';
      const bgTint =
        item.isCorrect === true ? '#f0fdf4' : item.isCorrect === false ? '#fef2f2' : '#f8fafc';
      const borderTint =
        item.isCorrect === true ? '#bbf7d0' : item.isCorrect === false ? '#fecaca' : '#e2e8f0';

      doc.font('Helvetica-Bold').fontSize(10);
      const qH = doc.heightOfString(qTitle, { width: pageWidth - 24 });
      doc.font('Helvetica').fontSize(9);
      const attemptH = doc.heightOfString(`Your Attempt: ${selectedLetter}`, { width: pageWidth - 24 });
      const ansH = doc.heightOfString(`Correct Answer: ${correctLetter}`, { width: pageWidth - 24 });
      const explH = doc.heightOfString(`Explanation: ${explText}`, { width: pageWidth - 24 });
      const boxHeight = qH + attemptH + ansH + explH + 46;

      ensureSpace(Math.min(boxHeight + 12, 260));
      const boxY = doc.y;
      doc.roundedRect(leftX, boxY, pageWidth, boxHeight, 5).fillAndStroke(bgTint, borderTint);

      let cursorY = boxY + 10;
      doc.fillColor(statusColor).font('Helvetica-Bold').fontSize(8).text(
        item.topicTag ? `${statusLabel}  •  ${item.topicTag}` : statusLabel,
        leftX + 12,
        cursorY,
      );
      cursorY += 13;

      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(qTitle, leftX + 12, cursorY, {
        width: pageWidth - 24,
      });
      cursorY += qH + 5;

      doc.fillColor(statusColor).font('Helvetica-Bold').fontSize(9).text(`Your Attempt: ${selectedLetter}`, leftX + 12, cursorY, {
        width: pageWidth - 24,
      });
      cursorY += attemptH + 3;

      doc.fillColor('#1e293b').font('Helvetica-Bold').fontSize(9).text(`Correct Answer: ${correctLetter}`, leftX + 12, cursorY, {
        width: pageWidth - 24,
      });
      cursorY += ansH + 4;

      doc.fillColor('#475569').font('Helvetica').fontSize(9).text(`Explanation: ${explText}`, leftX + 12, cursorY, {
        width: pageWidth - 24,
      });

      doc.y = boxY + boxHeight + 10;
    }

    doc.end();
  });
}

export async function generateEnrollmentReceiptPdfBuffer(input: EnrollmentReceiptPdfInput): Promise<Buffer> {
  const logoBuffer = await resolveLogoBuffer(input.logoUrl);
  const palette = resolvePdfPalette(input.brandColor);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      info: {
        Title: `${input.platformName} — Official Receipt (${input.receiptNumber})`,
        Author: input.platformName,
        Subject: `Payment & Enrollment Receipt for ${input.courseName}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const W = doc.page.width; // 595.28
    const H = doc.page.height; // 841.89
    const padX = 40;
    const innerW = W - padX * 2; // 515.28

    // Subtle crisp paper background
    doc.rect(0, 0, W, H).fill('#FFFFFF');

    // === 1. OBSIDIAN MASTHEAD WITH AMBER BRAND BAR ===
    doc.rect(0, 0, W, 6).fill(palette.accent);
    doc.rect(0, 6, W, 118).fill('#0D1117');

    // Subtle geometric architectural accent circles in masthead right corner
    doc.save();
    doc.circle(W - 40, 26, 98).lineWidth(0.75).strokeOpacity(0.08).stroke('#FFFFFF');
    doc.circle(W - 40, 26, 138).lineWidth(0.75).strokeOpacity(0.05).stroke(palette.accent);
    doc.restore();

    // Brand Logo or Monogram Crest
    let brandTextX = padX;
    let logoRendered = false;
    if (logoBuffer) {
      try {
        doc.roundedRect(padX, 34, 54, 54, 10).fill('#FFFFFF');
        doc.image(logoBuffer, padX + 4, 38, { fit: [46, 46], align: 'center', valign: 'center' });
        brandTextX = padX + 68;
        logoRendered = true;
      } catch {
        logoRendered = false;
      }
    }
    if (!logoRendered) {
      doc.roundedRect(padX, 34, 52, 52, 10).fillAndStroke('#1A2029', palette.accent);
      doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(18).text(
        getPlatformInitials(input.platformName),
        padX,
        51,
        { width: 52, align: 'center' },
      );
      brandTextX = padX + 66;
    }

    doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(7.5).text(
      'OFFICIAL PAYMENT & ENROLLMENT RECEIPT',
      brandTextX,
      36,
      { width: 260, characterSpacing: 1.1 },
    );
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text(
      input.platformName.toUpperCase(),
      brandTextX,
      49,
      { width: 280, ellipsis: true },
    );
    doc.fillColor('#9CA3AF').font('Helvetica').fontSize(9.5).text(
      input.brandTagline?.trim() || 'Learn. Practice. Achieve.',
      brandTextX,
      74,
      { width: 270, ellipsis: true },
    );

    // Right Receipt Reference Block
    const refBoxW = 166;
    const refBoxX = W - padX - refBoxW;
    doc.roundedRect(refBoxX, 30, refBoxW, 64, 8).fillAndStroke('#161B22', '#2B3340');
    doc.fillColor('#8B95A3').font('Helvetica-Bold').fontSize(7).text(
      'RECEIPT NUMBER',
      refBoxX + 12,
      40,
      { width: refBoxW - 24, align: 'right', characterSpacing: 0.7 },
    );
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text(
      input.receiptNumber,
      refBoxX + 12,
      52,
      { width: refBoxW - 24, align: 'right', ellipsis: true },
    );
    doc.fillColor('#9CA3AF').font('Helvetica').fontSize(8).text(
      formatReceiptDate(input.issuedAtIso, true),
      refBoxX + 12,
      71,
      { width: refBoxW - 24, align: 'right' },
    );

    // === 2. VERIFICATION STATUS STRIP ===
    const statusRaw = (input.paymentStatus || 'VERIFIED').toUpperCase();
    const isVerified = /VERIFIED|ACTIVE|FREE|GRANT/i.test(statusRaw);
    const isFailed = /FAIL|REJECT|REFUND/i.test(statusRaw);
    const statusBg = isVerified ? '#ECFDF5' : isFailed ? '#FEF2F2' : '#FFFBEB';
    const statusBorder = isVerified ? '#A7F3D0' : isFailed ? '#FECACA' : '#FDE68A';
    const statusInk = isVerified ? '#065F46' : isFailed ? '#991B1B' : '#92400E';
    const statusDot = isVerified ? '#059669' : isFailed ? '#DC2626' : '#D97706';

    const stripY = 136;
    doc.roundedRect(padX, stripY, innerW, 42, 8).fillAndStroke(statusBg, statusBorder);

    // Crisp vector check/status emblem
    const cx = padX + 24;
    const cy = stripY + 21;
    doc.circle(cx, cy, 11).fill(statusDot);
    if (isVerified) {
      doc.save();
      doc.moveTo(cx - 4.5, cy + 0.2).lineTo(cx - 1.2, cy + 3.6).lineTo(cx + 5, cy - 3.4)
        .lineWidth(2).lineCap('round').lineJoin('round').stroke('#FFFFFF');
      doc.restore();
    } else {
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text('!', cx - 4, cy - 6, { width: 8, align: 'center' });
    }

    const headlineText =
      input.enrollmentSource === 'free'
        ? 'FREE ENROLLMENT CONFIRMED'
        : input.enrollmentSource === 'admin_grant'
          ? 'ENROLLMENT GRANTED BY ACADEMY'
          : input.paymentGateway === 'coupon_100'
            ? '100% SCHOLARSHIP COUPON VERIFIED'
            : isVerified
              ? 'PAYMENT VERIFIED & COURSE ACTIVATED'
              : `ORDER STATUS: ${statusRaw}`;
    const subStatusText =
      input.enrollmentSource === 'free'
        ? 'Your complimentary batch access is active immediately.'
        : input.enrollmentSource === 'admin_grant'
          ? 'Direct institutional access activated for your Telegram account.'
          : isVerified
            ? 'Transaction securely verified. Full batch access is now active.'
            : 'Refer to the status above or contact academy support for assistance.';

    doc.fillColor(statusInk).font('Helvetica-Bold').fontSize(10).text(headlineText, padX + 44, stripY + 10, {
      width: innerW - 160,
    });
    doc.fillColor('#334155').font('Helvetica').fontSize(8.2).text(subStatusText, padX + 44, stripY + 24, {
      width: innerW - 160,
    });
    doc.fillColor(statusInk).font('Helvetica-Bold').fontSize(7.5).text(
      'STUDENT COPY',
      padX + innerW - 102,
      stripY + 17,
      { width: 88, align: 'right', characterSpacing: 0.7 },
    );

    // === 3. 4-COLUMN TRANSACTION METADATA GRID ===
    const metaY = 190;
    const metaH = 50;
    doc.roundedRect(padX, metaY, innerW, metaH, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
    const colW4 = innerW / 4;
    const txnId = input.utrReference || input.razorpayOrderId || input.receiptNumber;
    const metaItems = [
      { label: 'PAYMENT METHOD', value: formatPaymentMethodLabel(input) },
      { label: 'TRANSACTION REF', value: txnId },
      { label: 'ISSUED DATE', value: formatReceiptDate(input.issuedAtIso, false) },
      { label: 'BATCH VALIDITY', value: `${input.validityDays} Days` },
    ];
    metaItems.forEach((m, i) => {
      const mx = padX + i * colW4;
      if (i > 0) {
        doc.moveTo(mx, metaY + 11).lineTo(mx, metaY + metaH - 11).lineWidth(0.75).strokeColor('#CBD5E1').stroke();
      }
      doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(6.8).text(
        m.label,
        mx + 12,
        metaY + 12,
        { width: colW4 - 20, characterSpacing: 0.5 },
      );
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.8).text(
        m.value,
        mx + 12,
        metaY + 26,
        { width: colW4 - 20, ellipsis: true },
      );
    });

    // === 4. DUAL-COLUMN PARTIES: BILLED TO | ISSUED BY ===
    const partiesY = 252;
    const partyGap = 14;
    const partyW = (innerW - partyGap) / 2;
    const partyH = 98;

    // Left: Billed To
    doc.roundedRect(padX, partiesY, partyW, partyH, 8).fillAndStroke('#FFFFFF', '#E2E8F0');
    doc.fillColor(palette.accentInk).font('Helvetica-Bold').fontSize(7.4).text(
      'BILLED TO (STUDENT)',
      padX + 14,
      partiesY + 11,
      { characterSpacing: 0.7 },
    );
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.8).text(
      input.studentName || 'Student',
      padX + 14,
      partiesY + 25,
      { width: partyW - 28, ellipsis: true },
    );
    let stuLineY = partiesY + 43;
    doc.fillColor('#475569').font('Helvetica').fontSize(8.3).text(
      `Telegram: @${input.telegramUsername || 'student'}  (ID: ${input.telegramId})`,
      padX + 14,
      stuLineY,
      { width: partyW - 28, ellipsis: true },
    );
    stuLineY += 14;
    if (input.studentEmail) {
      doc.text(`Email: ${input.studentEmail}`, padX + 14, stuLineY, { width: partyW - 28, ellipsis: true });
      stuLineY += 13.5;
    }
    if (input.studentMobile) {
      doc.text(`Mobile: ${input.studentMobile}`, padX + 14, stuLineY, { width: partyW - 28, ellipsis: true });
    }

    // Right: Issued By (Legal Identity)
    const rightX = padX + partyW + partyGap;
    doc.roundedRect(rightX, partiesY, partyW, partyH, 8).fillAndStroke('#FFFFFF', '#E2E8F0');
    doc.fillColor(palette.accentInk).font('Helvetica-Bold').fontSize(7.4).text(
      'ISSUED BY',
      rightX + 14,
      partiesY + 11,
      { characterSpacing: 0.7 },
    );
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.5).text(
      input.platformName,
      rightX + 14,
      partiesY + 25,
      { width: partyW - 28, ellipsis: true },
    );
    let issLineY = partiesY + 43;
    doc.fillColor('#475569').font('Helvetica').fontSize(8.1);
    if (input.ownerName) {
      doc.text(`Operated by: ${input.ownerName} (Individual)`, rightX + 14, issLineY, {
        width: partyW - 28,
        ellipsis: true,
      });
      issLineY += 13;
    } else {
      doc.text('Business Type: Individual', rightX + 14, issLineY, { width: partyW - 28 });
      issLineY += 13;
    }
    if (input.businessAddress) {
      doc.text(input.businessAddress, rightX + 14, issLineY, {
        width: partyW - 28,
        height: 22,
        ellipsis: true,
      });
      issLineY += 20;
    }
    const contactLine = [input.supportEmail || input.supportContact, input.supportPhone].filter(Boolean).join('  |  ');
    if (contactLine) {
      doc.text(contactLine, rightX + 14, Math.min(issLineY, partiesY + partyH - 16), {
        width: partyW - 28,
        ellipsis: true,
      });
    }

    // === 5. ITEMIZED COURSE TABLE ===
    const tblY = 364;
    doc.roundedRect(padX, tblY, innerW, 27, 6).fill('#0D1117');
    doc.fillColor('#F3F5F8').font('Helvetica-Bold').fontSize(7.8)
      .text('COURSE / PROGRAM DESCRIPTION', padX + 14, tblY + 10, { width: 270, characterSpacing: 0.5 })
      .text('ACCESS PERIOD', padX + 292, tblY + 10, { width: 112, align: 'right', characterSpacing: 0.5 })
      .text('AMOUNT (INR)', padX + innerW - 104, tblY + 10, { width: 90, align: 'right', characterSpacing: 0.5 });

    const mrpVal =
      typeof input.originalPriceInr === 'number' && input.originalPriceInr >= input.amountPaidInr
        ? input.originalPriceInr
        : (input.batchPriceInr ?? input.amountPaidInr);
    const batchVal =
      typeof input.batchPriceInr === 'number' && input.batchPriceInr >= 0
        ? input.batchPriceInr
        : input.amountPaidInr;
    const batchDiscount = Math.max(0, Math.round((mrpVal - batchVal) * 100) / 100);
    const couponDiscount = Math.max(0, Math.round((input.couponDiscountInr || 0) * 100) / 100);
    const taxAmount = Math.max(0, Math.round((input.taxAmountInr || 0) * 100) / 100);
    const totalSavings = Math.round((batchDiscount + couponDiscount) * 100) / 100;

    const itemRowY = tblY + 31;
    const itemRowH = 68;
    doc.roundedRect(padX, itemRowY, innerW, itemRowH, 6).fillAndStroke('#F8FAFC', '#E2E8F0');

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11.5).text(
      input.courseName,
      padX + 14,
      itemRowY + 12,
      { width: 272, height: 26, ellipsis: true },
    );
    const subParts: string[] = [];
    if (input.communityName) subParts.push(`Includes Telegram Group: ${input.communityName}`);
    if (input.razorpayOrderId) subParts.push(`Gateway Order: ${input.razorpayOrderId}`);
    if (subParts.length === 0) subParts.push('Digital Course, Study Resources & Practice Tests');
    doc.fillColor('#475569').font('Helvetica').fontSize(8.1).text(
      subParts.join('  •  '),
      padX + 14,
      itemRowY + 39,
      { width: 272, ellipsis: true },
    );

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(
      `${input.validityDays} Days Access`,
      padX + 292,
      itemRowY + 14,
      { width: 112, align: 'right' },
    );
    doc.fillColor('#475569').font('Helvetica').fontSize(7.8).text(
      `${formatReceiptDate(input.grantedAtIso)} to\n${formatReceiptDate(input.expiresAtIso)}`,
      padX + 292,
      itemRowY + 29,
      { width: 112, align: 'right', lineGap: 2 },
    );

    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10.5).text(
      mrpVal > 0 ? formatRs(mrpVal) : 'FREE',
      padX + innerW - 104,
      itemRowY + 14,
      { width: 90, align: 'right' },
    );

    // === 6. ACCOUNTING SUMMARY & AMOUNT IN WORDS ===
    const sumY = itemRowY + itemRowH + 12;
    const sumH = 104;
    const leftNoteW = 248;
    const rightSumW = 248;
    const rightSumX = padX + innerW - rightSumW;

    // Left: Amount in Words + Payment Note
    doc.roundedRect(padX, sumY, leftNoteW, sumH, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7).text(
      'AMOUNT IN WORDS',
      padX + 14,
      sumY + 12,
      { width: leftNoteW - 28, characterSpacing: 0.6 },
    );
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9).text(
      amountInWordsInr(input.amountPaidInr),
      padX + 14,
      sumY + 25,
      { width: leftNoteW - 28, lineGap: 2 },
    );
    doc.moveTo(padX + 14, sumY + 60).lineTo(padX + leftNoteW - 14, sumY + 60).lineWidth(0.6).strokeColor('#CBD5E1').stroke();
    doc.fillColor('#475569').font('Helvetica').fontSize(7.6).text(
      `Reference: ${txnId}\nThis receipt confirms your enrollment in ${input.platformName}. Keep it for your records.`,
      padX + 14,
      sumY + 68,
      { width: leftNoteW - 28, lineGap: 2, height: 32, ellipsis: true },
    );

    // Right: Price Breakdown Card
    doc.roundedRect(rightSumX, sumY, rightSumW, sumH, 8).fillAndStroke('#FFFFFF', '#E2E8F0');
    let sy = sumY + 11;
    const drawSumRow = (label: string, val: string, color = '#0F172A', bold = false) => {
      doc.fillColor(bold ? '#0F172A' : '#475569')
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(bold ? 9.5 : 8.4)
        .text(label, rightSumX + 14, sy, { width: 132 });
      doc.fillColor(color)
        .font('Helvetica-Bold')
        .fontSize(bold ? 11.5 : 8.6)
        .text(val, rightSumX + 136, sy - (bold ? 1 : 0), { width: 98, align: 'right' });
      sy += bold ? 20 : 14.5;
    };

    drawSumRow('Course Price (MRP)', mrpVal > 0 ? formatRs(mrpVal) : 'FREE');
    if (batchDiscount > 0) {
      drawSumRow('Batch Discount', `- ${formatRs(batchDiscount)}`, '#047857');
    }
    if (couponDiscount > 0) {
      drawSumRow(input.couponCode ? `Coupon (${input.couponCode})` : 'Coupon Discount', `- ${formatRs(couponDiscount)}`, '#047857');
    }
    if (taxAmount > 0) {
      drawSumRow(`Tax (${input.taxRatePercent || 0}%)`, formatRs(taxAmount), '#0F172A');
    }

    const totalLineY = sumY + 72;
    doc.moveTo(rightSumX + 14, totalLineY).lineTo(rightSumX + rightSumW - 14, totalLineY).lineWidth(1).strokeColor('#CBD5E1').stroke();
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text(
      'TOTAL PAID',
      rightSumX + 14,
      totalLineY + 9,
      { width: 100 },
    );
    doc.fillColor(palette.accentInk).font('Helvetica-Bold').fontSize(13).text(
      input.amountPaidInr > 0 ? formatRs(input.amountPaidInr) : 'FREE',
      rightSumX + 106,
      totalLineY + 6,
      { width: 128, align: 'right' },
    );

    // Optional emerald savings strip below totals
    let nextY = sumY + sumH + 12;
    if (totalSavings > 0) {
      doc.roundedRect(padX, nextY, innerW, 27, 6).fillAndStroke('#ECFDF5', '#A7F3D0');
      doc.fillColor('#065F46').font('Helvetica-Bold').fontSize(8.8).text(
        `Congratulations! You saved ${formatRs(totalSavings)} on this enrollment.`,
        padX + 14,
        nextY + 9,
        { width: innerW - 28, align: 'center' },
      );
      nextY += 40;
    }

    // === 7. NEXT STEPS / ACCESS GUIDE (3 concise columns, cleanly above footer) ===
    const guideY = Math.max(nextY + 4, 622);
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.8).text(
      'WHAT HAPPENS NEXT',
      padX,
      guideY,
      { characterSpacing: 0.7 },
    );
    const gBoxY = guideY + 14;
    const gBoxH = 72;
    const gGap = 12;
    const gW = (innerW - gGap * 2) / 3;
    const guides = [
      {
        num: '01',
        title: 'Start Learning',
        body: 'Open My Courses inside the app for notes, chapters, and MCQ practice tests.',
      },
      {
        num: '02',
        title: 'Join Batch Group',
        body: input.communityName
          ? `Use the single-use invite sent by our bot to join ${input.communityName}.`
          : 'Linked Telegram group updates & schedules arrive via our official bot.',
      },
      {
        num: '03',
        title: 'Student Support',
        body: input.supportAvailability
          ? `Need help? ${input.supportAvailability}`
          : 'Reach support anytime with your receipt number for quick help.',
      },
    ];
    guides.forEach((g, idx) => {
      const gx = padX + idx * (gW + gGap);
      doc.roundedRect(gx, gBoxY, gW, gBoxH, 7).fillAndStroke('#F8FAFC', '#E2E8F0');
      doc.fillColor(palette.accentInk).font('Helvetica-Bold').fontSize(8).text(g.num, gx + 12, gBoxY + 10);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.8).text(g.title, gx + 28, gBoxY + 10, { width: gW - 38 });
      doc.fillColor('#475569').font('Helvetica').fontSize(7.4).text(g.body, gx + 12, gBoxY + 26, {
        width: gW - 24,
        height: 38,
        lineGap: 1.4,
      });
    });

    // === 8. FOOTER + VECTOR VERIFICATION SEAL ===
    const footY = H - 102;
    doc.moveTo(padX, footY).lineTo(W - padX, footY).lineWidth(0.8).strokeColor('#CBD5E1').stroke();

    // Left legal text
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(
      `${input.platformName}  •  Authorized Digital Receipt`,
      padX,
      footY + 13,
      { width: innerW - 104 },
    );
    const legalLines = [
      [
        input.ownerName ? `Business operated by: ${input.ownerName}` : null,
        'Business Type: Individual',
      ].filter(Boolean).join('  |  '),
      [
        input.supportEmail ? `Email: ${input.supportEmail}` : null,
        input.supportPhone ? `Phone: ${input.supportPhone}` : null,
      ].filter(Boolean).join('  |  '),
    ].filter(Boolean);
    let flY = footY + 28;
    for (const ln of legalLines) {
      doc.fillColor('#475569').font('Helvetica').fontSize(7.5).text(ln, padX, flY, {
        width: innerW - 104,
      });
      flY += 11.5;
    }
    doc.fillColor('#64748B').font('Helvetica').fontSize(7).text(
      'This is a computer-generated receipt and does not require a physical signature. All digital course enrollments are final, non-refundable, and subject to academy Terms & Conditions and No Refund Policy.',
      padX,
      flY + 3,
      { width: innerW - 104, lineGap: 1.8 },
    );

    // Right: Crisp Vector Circular Verification Stamp
    const sealX = W - padX - 42;
    const sealY = footY + 42;
    const sealColor = isVerified ? '#047857' : '#475569';
    doc.save();
    doc.circle(sealX, sealY, 32).lineWidth(1.6).strokeColor(sealColor).strokeOpacity(0.85).stroke();
    doc.circle(sealX, sealY, 27).lineWidth(0.7).dash(2.5, { space: 2 }).strokeColor(sealColor).strokeOpacity(0.65).stroke();
    doc.undash();
    doc.restore();
    doc.fillColor(sealColor).font('Helvetica-Bold').fontSize(7).text(
      isVerified ? 'VERIFIED' : 'ISSUED',
      sealX - 24,
      sealY - 12,
      { width: 48, align: 'center', characterSpacing: 0.5 },
    );
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(6.5).text(
      formatReceiptDate(input.issuedAtIso, false),
      sealX - 25,
      sealY - 1,
      { width: 50, align: 'center' },
    );
    doc.fillColor(sealColor).font('Helvetica-Bold').fontSize(5.8).text(
      'OFFICIAL SEAL',
      sealX - 24,
      sealY + 9,
      { width: 48, align: 'center' },
    );

    // Bottom subtle accent strip
    doc.rect(0, H - 8, W, 8).fill('#0D1117');
    doc.rect(0, H - 8, W * 0.35, 8).fill(palette.accent);

    doc.end();
  });
}
