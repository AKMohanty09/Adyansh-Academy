import PDFDocument from 'pdfkit';
import { formatDurationClock } from '../src/utils/examEngine.ts';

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
  receiptNumber: string;
  issuedAtIso: string;
  studentName: string;
  telegramUsername: string;
  telegramId: string;
  courseName: string;
  enrollmentSource: 'payment' | 'free' | 'admin_grant';
  amountPaidInr: number;
  utrReference?: string;
  paymentStatus: string;
  grantedAtIso: string;
  expiresAtIso: string;
  validityDays: number;
  communityName?: string;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function parseHexRgb(hex?: string): [number, number, number] {
  const clean = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim() : '#4338ca';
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
  const softBg = rgbToHex(r + (255 - r) * 0.91, g + (255 - g) * 0.91, b + (255 - b) * 0.91);
  const headerSub = rgbToHex(r + (255 - r) * 0.72, g + (255 - g) * 0.72, b + (255 - b) * 0.72);
  return { headerBg, accent, softBg, headerSub };
}

async function resolveLogoBuffer(logoUrl?: string): Promise<Buffer | null> {
  const raw = logoUrl?.trim();
  if (!raw) return null;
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
      { label: 'OFFICIAL RANK', value: rankText, color: palette.accent },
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
      margin: 44,
      info: {
        Title: `${input.platformName} — Enrollment Receipt (${input.receiptNumber})`,
        Author: input.platformName,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    // Branded Header Banner
    doc.roundedRect(leftX, 38, pageWidth, 84, 8).fill(palette.headerBg);
    let textLeft = leftX + 18;
    let logoRendered = false;
    if (logoBuffer) {
      try {
        doc.roundedRect(leftX + 16, 52, 56, 56, 8).fill('#ffffff');
        doc.image(logoBuffer, leftX + 20, 56, { fit: [48, 48], align: 'center', valign: 'center' });
        textLeft = leftX + 86;
        logoRendered = true;
      } catch {
        logoRendered = false;
      }
    }

    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(19).text(
      input.platformName,
      textLeft,
      54,
      { width: pageWidth - (logoRendered ? 230 : 165), ellipsis: true },
    );
    doc.fillColor(palette.headerSub).font('Helvetica').fontSize(9.5).text(
      input.brandTagline?.trim() || 'Official Learning & Examination Receipt',
      textLeft,
      78,
      { width: pageWidth - (logoRendered ? 230 : 165), ellipsis: true },
    );

    // Right Receipt Pill
    const badgeW = 132;
    const badgeX = leftX + pageWidth - badgeW - 14;
    doc.roundedRect(badgeX, 54, badgeW, 50, 6).fill('#ffffff');
    doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(8).text('ENROLLMENT RECEIPT', badgeX + 10, 64, {
      width: badgeW - 20,
      align: 'center',
    });
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10.5).text(input.receiptNumber, badgeX + 10, 79, {
      width: badgeW - 20,
      align: 'center',
      ellipsis: true,
    });

    // Meta Strip
    const metaY = 138;
    doc.roundedRect(leftX, metaY, pageWidth, 54, 6).fillAndStroke(palette.softBg, '#cbd5e1');
    const colW = (pageWidth - 28) / 3;
    const metaCols = [
      { label: 'RECEIPT NUMBER', value: input.receiptNumber },
      { label: 'ISSUED ON', value: new Date(input.issuedAtIso).toLocaleString('en-IN') },
      { label: 'VERIFICATION STATUS', value: input.paymentStatus.toUpperCase() },
    ];
    metaCols.forEach((m, i) => {
      const mx = leftX + 14 + i * colW;
      doc.fillColor('#64748b').font('Helvetica-Bold').fontSize(7.5).text(m.label, mx, metaY + 12, { width: colW - 8 });
      doc.fillColor(i === 2 ? '#047857' : '#0f172a').font('Helvetica-Bold').fontSize(10).text(m.value, mx, metaY + 26, {
        width: colW - 8,
        ellipsis: true,
      });
    });

    // Billed To / Student Box
    const stuY = 208;
    doc.roundedRect(leftX, stuY, pageWidth, 76, 6).fillAndStroke('#ffffff', '#cbd5e1');
    doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(8.5).text('STUDENT / RECIPIENT DETAILS', leftX + 14, stuY + 12);
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(13).text(input.studentName, leftX + 14, stuY + 28);
    doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(
      `Telegram Username: @${input.telegramUsername || 'student'}   •   Telegram ID: ${input.telegramId}`,
      leftX + 14,
      stuY + 48,
    );

    // Line-Item Course & Access Details Table
    const tblY = 302;
    doc.roundedRect(leftX, tblY, pageWidth, 28, 4).fill('#0f172a');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
      .text('COURSE / ITEM DESCRIPTION', leftX + 14, tblY + 9)
      .text('VALIDITY', leftX + pageWidth - 190, tblY + 9, { width: 80, align: 'right' })
      .text('AMOUNT (INR)', leftX + pageWidth - 96, tblY + 9, { width: 82, align: 'right' });

    const rowY = tblY + 30;
    doc.roundedRect(leftX, rowY, pageWidth, 92, 4).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text(input.courseName, leftX + 14, rowY + 14, {
      width: pageWidth - 210,
    });
    const sourceLabel =
      input.enrollmentSource === 'payment'
        ? 'Verified UPI Payment'
        : input.enrollmentSource === 'free'
          ? 'Free Course Enrollment'
          : 'Admin Direct Grant';
    doc.fillColor('#475569').font('Helvetica').fontSize(9).text(
      `Access Source: ${sourceLabel}`,
      leftX + 14,
      rowY + 34,
    );
    if (input.utrReference) {
      doc.text(`Transaction / UTR Reference: ${input.utrReference}`, leftX + 14, rowY + 49);
    }
    if (input.communityName) {
      doc.text(`Included Telegram Group: ${input.communityName}`, leftX + 14, rowY + (input.utrReference ? 64 : 49));
    }

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10.5).text(
      `${input.validityDays} days`,
      leftX + pageWidth - 190,
      rowY + 16,
      { width: 80, align: 'right' },
    );
    doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(
      `Till ${new Date(input.expiresAtIso).toLocaleDateString('en-IN')}`,
      leftX + pageWidth - 210,
      rowY + 32,
      { width: 100, align: 'right' },
    );

    const amountDisplay = input.amountPaidInr > 0 ? `INR ${input.amountPaidInr.toFixed(2)}` : 'FREE';
    doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(12).text(
      amountDisplay,
      leftX + pageWidth - 104,
      rowY + 16,
      { width: 90, align: 'right' },
    );

    // Total Bar
    const totY = rowY + 106;
    doc.roundedRect(leftX, totY, pageWidth, 42, 6).fillAndStroke(palette.softBg, palette.accent);
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(
      `Enrollment Activated: ${new Date(input.grantedAtIso).toLocaleDateString('en-IN')}   •   Expires: ${new Date(input.expiresAtIso).toLocaleDateString('en-IN')}`,
      leftX + 14,
      totY + 15,
    );
    doc.fillColor(palette.accent).font('Helvetica-Bold').fontSize(12).text(
      `TOTAL: ${amountDisplay}`,
      leftX + pageWidth - 160,
      totY + 14,
      { width: 146, align: 'right' },
    );

    // Footer Authorization Stamp
    const footY = totY + 70;
    doc.moveTo(leftX, footY).lineTo(leftX + pageWidth, footY).strokeColor('#e2e8f0').stroke();
    doc.fillColor('#475569').font('Helvetica-Bold').fontSize(9).text(
      `Authorized Digital Enrollment Receipt — ${input.platformName}`,
      leftX,
      footY + 14,
    );
    doc.fillColor('#64748b').font('Helvetica').fontSize(8.5).text(
      `This system-generated receipt confirms course access under ${input.platformName}.` +
        (input.supportContact ? ` Support: ${input.supportContact}` : ''),
      leftX,
      footY + 28,
      { width: pageWidth },
    );

    doc.end();
  });
}
