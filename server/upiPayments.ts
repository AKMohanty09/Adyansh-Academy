import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { GoogleGenAI } from '@google/genai';
import { store, uid } from './store.ts';
import { emitRealtimeEvent } from './realtime.ts';
import { createSingleUseInviteLink, escapeTelegramHtml, isValidTelegramInviteUrl, sendTelegramDocument, sendTelegramMessage } from './telegram.ts';
import { generateEnrollmentReceiptPdfBuffer } from './pdfReport.ts';
import {
  extractTransactionsFromMatrix,
  normalizePaymentStatus,
  normalizeUtr,
  parseBankStatementCsv,
  extractTextBankTransactions,
  type ParsedBankTransactionRow,
} from '../src/utils/upiReconciliation.ts';
import type {
  CourseEnrollment,
  PaymentOcrData,
  PaymentOrder,
} from '../src/shared/types.ts';

const PRIVATE_ROOT = path.resolve(process.cwd(), 'data', 'private-uploads');
const RECEIPTS_DIR = path.join(PRIVATE_ROOT, 'receipts');
const STATEMENTS_DIR = path.join(PRIVATE_ROOT, 'statements');

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_STATEMENT_BYTES = 15 * 1024 * 1024; // 15 MB

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function safeResolve(baseDir: string, storageKey: string): string | null {
  if (!storageKey || storageKey.includes('..') || storageKey.includes('\0')) return null;
  const cleaned = path.basename(storageKey);
  const resolved = path.resolve(baseDir, cleaned);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function parseDataUrlOrBase64(input: string): { buffer: Buffer; declaredMime: string } | null {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const match = raw.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return {
      declaredMime: match[1].trim().toLowerCase(),
      buffer: Buffer.from(match[2].replace(/\s+/g, ''), 'base64'),
    };
  }
  try {
    return {
      declaredMime: '',
      buffer: Buffer.from(raw.replace(/\s+/g, ''), 'base64'),
    };
  } catch {
    return null;
  }
}

export function detectImageMimeFromMagicBytes(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function detectStatementType(
  buf: Buffer,
  fileName: string,
  declaredMime?: string,
): 'csv' | 'xlsx' | 'pdf' | null {
  const ext = path.extname(fileName || '').toLowerCase();
  const mime = (declaredMime || '').toLowerCase();

  // PDF magic bytes %PDF-
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'pdf';
  }
  // XLSX / OOXML ZIP magic bytes PK\x03\x04
  if (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04 &&
    (ext === '.xlsx' || mime.includes('spreadsheet') || mime.includes('excel') || mime.includes('zip'))
  ) {
    return 'xlsx';
  }
  // CSV: UTF-8 text without null bytes
  if (ext === '.csv' || ext === '.txt' || mime.includes('csv') || mime.includes('text/plain')) {
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0)) return null;
    return 'csv';
  }
  return null;
}

export function savePrivateReceipt(orderId: string, buffer: Buffer, mimeType: string): { storageKey: string } {
  ensureDir(RECEIPTS_DIR);
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const safeOrder = orderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'order';
  const storageKey = `rcpt_${safeOrder}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const target = safeResolve(RECEIPTS_DIR, storageKey);
  if (!target) throw new Error('Invalid receipt storage path.');
  fs.writeFileSync(target, buffer);
  return { storageKey };
}

export function readPrivateReceipt(storageKey?: string | null): Buffer | null {
  if (!storageKey) return null;
  const target = safeResolve(RECEIPTS_DIR, storageKey);
  if (!target || !fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

export function deletePrivateReceipt(storageKey?: string | null): boolean {
  if (!storageKey) return false;
  const target = safeResolve(RECEIPTS_DIR, storageKey);
  if (!target || !fs.existsSync(target)) return false;
  fs.unlinkSync(target);
  return true;
}

export function savePrivateStatement(fileType: 'csv' | 'xlsx' | 'pdf', fileHash: string, buffer: Buffer): { storageKey: string } {
  ensureDir(STATEMENTS_DIR);
  const storageKey = `stmt_${fileHash.slice(0, 16)}_${Date.now()}.${fileType}`;
  const target = safeResolve(STATEMENTS_DIR, storageKey);
  if (!target) throw new Error('Invalid statement storage path.');
  fs.writeFileSync(target, buffer);
  return { storageKey };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function extractReceiptOcr(
  buffer: Buffer,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
): Promise<{ ocrAvailable: boolean; data: PaymentOcrData; error?: string }> {
  const nowIso = new Date().toISOString();
  const emptyFallback: PaymentOcrData = {
    utrReference: '',
    amount: null,
    transactionDate: '',
    transactionTime: '',
    displayedStatus: '',
    payerUpiId: '',
    upiAppName: '',
    confidence: 'manual',
    extractedAt: nowIso,
    rawSummary: '',
  };

  const ai = getGeminiClient();
  if (!ai) {
    return {
      ocrAvailable: false,
      data: emptyFallback,
      error: 'Automatic screenshot scanning is currently unavailable. Please enter your UTR/RRN manually.',
    };
  }

  try {
    const schema = {
      type: 'object',
      properties: {
        utrReference: {
          type: 'string',
          description: '12-digit UPI UTR / RRN / Transaction Reference Number without spaces',
        },
        amount: {
          type: ['number', 'null'],
          description: 'Numeric INR amount paid (no currency symbol)',
        },
        transactionDate: {
          type: 'string',
          description: 'Payment date formatted as YYYY-MM-DD if visible, otherwise empty string',
        },
        transactionTime: {
          type: 'string',
          description: 'Payment time e.g. 14:35 or 02:35 PM if visible, otherwise empty string',
        },
        displayedStatus: {
          type: 'string',
          description: 'Status shown on the screenshot e.g. Success, Completed, Pending, Failed',
        },
        payerUpiId: {
          type: 'string',
          description: 'Sender/payer UPI ID/VPA if visible, otherwise empty string',
        },
        upiAppName: {
          type: 'string',
          description: 'UPI app name e.g. PhonePe, Google Pay, Paytm, BHIM, Amazon Pay, Cred',
        },
        confidence: {
          type: 'string',
          enum: ['high', 'medium', 'low'],
        },
        rawSummary: {
          type: 'string',
          description: 'Brief 1-line summary of the receipt fields visible',
        },
      },
      required: [
        'utrReference',
        'amount',
        'transactionDate',
        'transactionTime',
        'displayedStatus',
        'payerUpiId',
        'upiAppName',
        'confidence',
      ],
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      input: [
        {
          type: 'image',
          data: buffer.toString('base64'),
          mime_type: mimeType,
        },
        {
          type: 'text',
          text:
            'Extract UPI payment receipt fields from this screenshot carefully. Look for UTR, RRN, UPI Ref No., Google/PhonePe/Paytm Transaction ID (usually 12 digits). Never guess digits that are unreadable—return empty string instead. Never treat this screenshot as final verification.',
        },
      ],
    });

    const text = (interaction.output_text || '').trim();
    const parsed = JSON.parse(text) as Partial<PaymentOcrData>;
    const normalizedUtr = normalizeUtr(parsed.utrReference || '');

    return {
      ocrAvailable: true,
      data: {
        utrReference: normalizedUtr,
        amount: typeof parsed.amount === 'number' && Number.isFinite(parsed.amount) ? parsed.amount : null,
        transactionDate: String(parsed.transactionDate || '').trim(),
        transactionTime: String(parsed.transactionTime || '').trim(),
        displayedStatus: String(parsed.displayedStatus || '').trim(),
        payerUpiId: String(parsed.payerUpiId || '').trim().toLowerCase(),
        upiAppName: String(parsed.upiAppName || '').trim(),
        confidence:
          parsed.confidence === 'high' || parsed.confidence === 'medium' || parsed.confidence === 'low'
            ? parsed.confidence
            : normalizedUtr.length >= 12
              ? 'high'
              : 'low',
        extractedAt: nowIso,
        rawSummary: String(parsed.rawSummary || '').trim().slice(0, 200),
      },
    };
  } catch (err) {
    return {
      ocrAvailable: false,
      data: emptyFallback,
      error:
        err instanceof Error
          ? `OCR could not read the receipt automatically (${err.message.slice(0, 120)}). Please verify or enter the UTR/RRN manually.`
          : 'OCR could not read the receipt automatically. Please enter the UTR/RRN manually.',
    };
  }
}

async function extractPdfTransactionsWithGeminiFallback(buffer: Buffer): Promise<ParsedBankTransactionRow[]> {
  const ai = getGeminiClient();
  if (!ai) return [];

  try {
    const schema = {
      type: 'object',
      properties: {
        credits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              txDate: { type: 'string' },
              txTime: { type: 'string' },
              amountInr: { type: 'number' },
              utr: { type: 'string' },
              paymentReference: { type: 'string' },
              narration: { type: 'string' },
              payerUpiId: { type: 'string' },
            },
            required: ['txDate', 'amountInr', 'narration'],
          },
        },
      },
      required: ['credits'],
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
      input: [
        {
          type: 'document',
          data: buffer.toString('base64'),
          mime_type: 'application/pdf',
        },
        {
          type: 'text',
          text:
            'Extract ONLY incoming CREDIT transactions (deposits/UPI CR) from this bank statement PDF. Ignore debits, withdrawals, opening/closing balances, and totals. Return exact amount, date (YYYY-MM-DD), time if shown, UTR/RRN (12 digits if shown), any ADYREF-... reference, payer UPI ID, and narration text.',
        },
      ],
    });

    const parsed = JSON.parse((interaction.output_text || '').trim()) as {
      credits?: Array<{
        txDate?: string;
        txTime?: string;
        amountInr?: number;
        utr?: string;
        paymentReference?: string;
        narration?: string;
        payerUpiId?: string;
      }>;
    };
    const items = Array.isArray(parsed.credits) ? parsed.credits : [];
    const pseudoMatrix: string[][] = [
      ['Date', 'Time', 'Narration', 'UTR', 'Credit', 'Payer UPI'],
      ...items
        .filter((c) => typeof c.amountInr === 'number' && c.amountInr > 0)
        .map((c) => [
          String(c.txDate || ''),
          String(c.txTime || ''),
          `${c.narration || ''} ${c.paymentReference || ''}`.trim(),
          normalizeUtr(c.utr || ''),
          String(c.amountInr),
          String(c.payerUpiId || ''),
        ]),
    ];
    return extractTransactionsFromMatrix(pseudoMatrix).rows;
  } catch {
    return [];
  }
}

export async function parseBankStatementFile(params: {
  buffer: Buffer;
  fileType: 'csv' | 'xlsx' | 'pdf';
}): Promise<{ rows: ParsedBankTransactionRow[]; skippedDebits: number; skippedInvalid: number; parserUsed: string }> {
  const { buffer, fileType } = params;

  if (fileType === 'csv') {
    const text = buffer.toString('utf8');
    const parsed = parseBankStatementCsv(text);
    return { ...parsed, parserUsed: 'csv' };
  }

  if (fileType === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const allRows: ParsedBankTransactionRow[] = [];
    let skippedDebits = 0;
    let skippedInvalid = 0;

    for (const worksheet of workbook.worksheets) {
      const matrix: string[][] = [];
      worksheet.eachRow({ includeEmpty: false }, (row) => {
        const values = Array.isArray(row.values) ? row.values.slice(1) : [];
        const line = values.map((cell) => {
          if (cell == null) return '';
          if (cell instanceof Date) return cell.toISOString().slice(0, 10);
          if (typeof cell === 'object') {
            if ('result' in cell && cell.result != null) return String(cell.result).trim();
            if ('text' in cell && cell.text != null) return String(cell.text).trim();
          }
          return String(cell).trim();
        });
        if (line.some((c) => c.length > 0)) matrix.push(line);
      });
      if (matrix.length > 0) {
        const res = extractTransactionsFromMatrix(matrix);
        allRows.push(...res.rows);
        skippedDebits += res.skippedDebits;
        skippedInvalid += res.skippedInvalid;
      }
    }
    return { rows: allRows, skippedDebits, skippedInvalid, parserUsed: 'xlsx' };
  }

  // PDF extraction using unpdf, with Gemini multimodal fallback if text layer is empty/scanned
  const { extractText } = await import('unpdf');
  const extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
  const rawText = Array.isArray(extracted.text) ? extracted.text.join('\n') : String(extracted.text || '');
  const parsed = extractTextBankTransactions(rawText);

  if (parsed.rows.length > 0) {
    return { ...parsed, parserUsed: 'pdf_text' };
  }

  const aiRows = await extractPdfTransactionsWithGeminiFallback(buffer);
  return {
    rows: aiRows,
    skippedDebits: parsed.skippedDebits,
    skippedInvalid: parsed.skippedInvalid,
    parserUsed: aiRows.length > 0 ? 'pdf_ai' : 'pdf_empty',
  };
}

export async function notifyStudentPaymentEvent(params: {
  studentId: string;
  type:
    | 'payment_submitted'
    | 'payment_verified'
    | 'payment_review_required'
    | 'payment_failed'
    | 'refund_requested'
    | 'refund_approved'
    | 'refund_processing'
    | 'refunded'
    | 'refund_rejected';
  title: string;
  body: string;
  telegramHtml?: string;
}): Promise<boolean> {
  const db = store.read();
  const student = db.students.find((s) => s.id === params.studentId);
  if (!student) return false;

  let tgSent = false;
  if (student.telegramId && params.telegramHtml) {
    const res = await sendTelegramMessage(student.telegramId, params.telegramHtml);
    tgSent = res.sent;
  }

  db.notifications.unshift({
    id: uid('ntf'),
    studentId: student.id,
    type: params.type,
    title: params.title,
    body: params.body,
    channel: tgSent ? 'telegram_bot' : 'in_app',
    status: tgSent ? 'sent' : 'queued',
    createdAt: new Date().toISOString(),
  });
  emitRealtimeEvent('notification:updated', { studentId: student.id, type: params.type, title: params.title });
  return tgSent;
}

/**
 * Atomic, idempotent course activation after genuine bank credit match or verified admin review.
 * Never creates duplicate enrollments and never re-verifies an already VERIFIED order.
 */
export async function activateVerifiedPaymentOrder(params: {
  order: PaymentOrder;
  actorName: string;
  matchMethod: PaymentOrder['matchMethod'];
  bankTransactionId?: string;
  note?: string;
  broadcast?: (event: string, payload: unknown) => void;
  deferSideEffects?: boolean;
}): Promise<{ alreadyVerified: boolean; enrollmentId?: string; inviteUrl?: string; expiresAt?: string; inviteWarning?: string }> {
  const { order, actorName, matchMethod, bankTransactionId, note, broadcast, deferSideEffects } = params;
  const db = store.read();
  const currentStatus = normalizePaymentStatus(order.status);

  if (currentStatus === 'VERIFIED') {
    return { alreadyVerified: true };
  }
  if (
    currentStatus === 'REFUNDED' ||
    currentStatus === 'REFUND_APPROVED' ||
    currentStatus === 'REFUND_PROCESSING'
  ) {
    throw new Error(`Cannot activate order in ${currentStatus} state.`);
  }

  const course = db.courses.find((c) => c.id === order.courseId);
  const student = db.students.find((s) => s.id === order.studentId);
  const nowIso = new Date().toISOString();

  order.status = 'VERIFIED';
  order.verifiedBy = actorName;
  order.verifiedAt = nowIso;
  order.matchMethod = matchMethod;
  if (bankTransactionId) order.matchedBankTransactionId = bankTransactionId;
  order.reviewReason = undefined;
  order.updatedAt = nowIso;
  order.logs.push({
    id: uid('plog'),
    action: 'VERIFIED',
    actor: actorName,
    note: note || `Payment verified (${matchMethod || 'verified'}) and course activated automatically.`,
    reason: note,
    metadata: bankTransactionId ? { bankTransactionId, matchMethod } : { matchMethod },
    at: nowIso,
  });

  let enrollmentId: string | undefined;
  let expiresAt = new Date(Date.now() + ((course?.validityDays || 180) * 86_400_000)).toISOString();
  if (course && student) {
    const existingEnr = db.enrollments.find(
      (e) => e.studentId === student.id && e.courseId === course.id,
    );
    expiresAt = new Date(Date.now() + (course.validityDays || 180) * 86_400_000).toISOString();
    if (existingEnr) {
      if (existingEnr.status !== 'active' || new Date(existingEnr.expiresAt).getTime() <= Date.now()) {
        existingEnr.source = 'payment';
        existingEnr.paymentOrderId = order.id;
        existingEnr.grantedAt = nowIso;
        existingEnr.expiresAt = expiresAt;
        existingEnr.status = 'active';
      }
      enrollmentId = existingEnr.id;
    } else {
      const enr: CourseEnrollment = {
        id: uid('enr'),
        studentId: student.id,
        courseId: course.id,
        source: 'payment',
        paymentOrderId: order.id,
        grantedAt: nowIso,
        expiresAt,
        status: 'active',
      };
      db.enrollments.push(enr);
      enrollmentId = enr.id;
    }

    if (deferSideEffects) {
      store.addAudit(
        actorName,
        'Payment Verified & Activated',
        'payment',
        order.id,
        `${order.orderCode} (₹${order.expectedAmount}) via ${matchMethod || 'verified'}${bankTransactionId ? ` [txn ${bankTransactionId.slice(0, 8)}]` : ''}`,
      );
      return { alreadyVerified: false, enrollmentId, expiresAt };
    }

    await dispatchVerifiedPaymentSideEffects({
      order,
      course,
      student,
      nowIso,
      expiresAt,
      actorName,
      matchMethod,
      bankTransactionId,
      broadcast,
    });
    return { alreadyVerified: false, enrollmentId, expiresAt };
  }

  store.addAudit(
    actorName,
    'Payment Verified & Activated',
    'payment',
    order.id,
    `${order.orderCode} (₹${order.expectedAmount}) via ${matchMethod || 'verified'}${bankTransactionId ? ` [txn ${bankTransactionId.slice(0, 8)}]` : ''}`,
  );

  if (!deferSideEffects) {
    const emit = broadcast ?? emitRealtimeEvent;
    emit('payment:updated', { orderId: order.id, orderCode: order.orderCode, status: order.status, studentId: order.studentId, courseId: order.courseId });
    emit('enrollment:granted', { studentId: order.studentId, courseId: order.courseId });
    emit('course:updated', { courseId: order.courseId, studentId: order.studentId });
    emit('student:updated', { studentId: order.studentId, courseId: order.courseId });
    emit('community:updated', { courseId: order.courseId, studentId: order.studentId });
  }

  return { alreadyVerified: false, enrollmentId, expiresAt };
}

export async function dispatchVerifiedPaymentSideEffects(params: {
  order: PaymentOrder;
  course: { id: string; name: string; validityDays: number };
  student: { id: string; name: string; telegramId: string; telegramUsername: string };
  nowIso: string;
  expiresAt: string;
  actorName: string;
  matchMethod: PaymentOrder['matchMethod'];
  bankTransactionId?: string;
  broadcast?: (event: string, payload: unknown) => void;
}): Promise<void> {
  const { order, course, student, nowIso, expiresAt, actorName, matchMethod, bankTransactionId, broadcast } = params;
  const db = store.read();

  // Create single-use Telegram group invite link if community exists
  let inviteUrl = '';
  let inviteWarning: string | undefined;
  const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);
  if (comm) {
    const inv = await createSingleUseInviteLink(
      comm.telegramGroupId,
      Math.floor(Date.now() / 1000) + 7 * 86_400,
      student.name,
    );
    if (inv.ok && inv.inviteUrl) {
      inviteUrl = inv.inviteUrl;
      db.inviteLinks.unshift({
        id: uid('inv'),
        communityId: comm.id,
        studentId: student.id,
        inviteUrl: inv.inviteUrl,
        memberLimit: 1,
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        isRevoked: false,
        createdAt: nowIso,
      });
    } else {
      inviteWarning = inv.error || 'Telegram could not create a single-use invite link.';
      if (isValidTelegramInviteUrl(comm.inviteUrl)) {
        inviteUrl = comm.inviteUrl.trim();
      }
    }
    if (inviteUrl) {
      const existingMem = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
      if (!existingMem) {
        db.memberships.push({
          id: uid('mem'),
          communityId: comm.id,
          studentId: student.id,
          status: 'invited',
        });
      }
    }
  }

  const brandName = db.settings.platformName || 'Adyansh Academy';
  const paidDisplay = order.finalAmount ?? order.expectedAmount;
  await notifyStudentPaymentEvent({
    studentId: student.id,
    type: 'payment_verified',
    title: `Payment Verified · ${course.name}`,
    body: `Order ${order.orderCode} (₹${paidDisplay}) is verified and your course access is now active.`,
    telegramHtml:
      `✅ <b>${escapeTelegramHtml(brandName)} — Payment Verified!</b>\n\n` +
      `📚 Course: <b>${escapeTelegramHtml(course.name)}</b>\n` +
      `🧾 Order ID: <code>${escapeTelegramHtml(order.orderCode)}</code>\n` +
      `💰 Amount: <b>₹${paidDisplay}</b>\n` +
      `🔢 Ref: <code>${escapeTelegramHtml(order.razorpayPaymentId || order.utrReference || 'Verified')}</code>\n` +
      `📅 Valid Until: ${new Date(expiresAt).toLocaleDateString('en-IN')}` +
      (inviteUrl ? `\n\n🔗 Private Study Group Invite (single use):\n${escapeTelegramHtml(inviteUrl)}` : ''),
  });

  // Send PDF payment receipt DM (non-blocking if fails)
  try {
    const enrRecord = db.enrollments.find((e) => e.studentId === student.id && e.courseId === course.id);
    const pdfBuffer = await generateEnrollmentReceiptPdfBuffer({
      platformName: brandName,
      logoUrl: db.settings.logoUrl,
      brandColor: db.settings.brandColor,
      brandTagline: db.settings.brandTagline,
      supportContact: db.settings.supportContact,
      receiptNumber: order.orderCode,
      issuedAtIso: nowIso,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      courseName: course.name,
      enrollmentSource: 'payment',
      amountPaidInr: paidDisplay,
      utrReference: order.razorpayPaymentId || order.utrReference || undefined,
      paymentStatus: 'VERIFIED',
      grantedAtIso: enrRecord?.grantedAt || nowIso,
      expiresAtIso: enrRecord?.expiresAt || expiresAt,
      validityDays: course.validityDays,
      communityName: comm?.groupName,
    });
    await sendTelegramDocument({
      chatId: student.telegramId,
      buffer: pdfBuffer,
      filename: `${order.orderCode}_Receipt.pdf`,
      caption: `🧾 <b>${escapeTelegramHtml(brandName)} Payment Receipt</b> · ${escapeTelegramHtml(course.name)} (${escapeTelegramHtml(order.orderCode)})`,
    });
  } catch {
    // Non-fatal receipt PDF failure
  }
  if (inviteWarning) {
    order.logs.push({
      id: uid('plog'),
      action: 'INVITE_WARNING',
      actor: 'System',
      note: inviteWarning,
      at: nowIso,
    });
    store.save();
  }

  store.addAudit(
    actorName,
    'Payment Verified & Activated',
    'payment',
    order.id,
    `${order.orderCode} (₹${paidDisplay}) via ${matchMethod || 'verified'}${bankTransactionId ? ` [txn ${bankTransactionId.slice(0, 8)}]` : ''}`,
  );

  const emit = broadcast ?? emitRealtimeEvent;
  emit('payment:updated', { orderId: order.id, orderCode: order.orderCode, status: order.status, studentId: order.studentId, courseId: order.courseId });
  emit('enrollment:granted', { studentId: order.studentId, courseId: order.courseId });
  emit('course:updated', { courseId: order.courseId, studentId: order.studentId });
  emit('student:updated', { studentId: order.studentId, courseId: order.courseId });
  emit('community:updated', { courseId: order.courseId, studentId: order.studentId });
}

/** Delete temporary private receipt images older than configured retention policy while preserving metadata & audit logs. */
export function purgeExpiredReceiptFiles(): number {
  const db = store.read();
  const days = Math.max(1, Number(db.settings.upiReceiptRetentionDays || 30));
  const cutoff = Date.now() - days * 86_400_000;
  let purged = 0;

  for (const order of db.payments) {
    if (!order.receiptStorageKey || order.receiptDeletedAt) continue;
    const uploadedMs = new Date(order.receiptUploadedAt || order.createdAt).getTime();
    if (!Number.isFinite(uploadedMs) || uploadedMs > cutoff) continue;

    // Only remove receipts for terminal/closed states (keep active review/refund receipts intact!)
    const s = normalizePaymentStatus(order.status);
    if (s === 'VERIFIED' || s === 'FAILED' || s === 'REFUNDED' || s === 'REFUND_REJECTED') {
      const removed = deletePrivateReceipt(order.receiptStorageKey);
      order.receiptStorageKey = undefined;
      order.receiptDeletedAt = new Date().toISOString();
      order.logs.push({
        id: uid('plog'),
        action: 'RECEIPT_RETENTION_PURGED',
        actor: 'System',
        note: removed
          ? `Temporary receipt file purged per ${days}-day retention policy. Metadata and audit trail preserved.`
          : `Receipt marked expired per ${days}-day retention policy.`,
        at: order.receiptDeletedAt,
      });
      purged++;
    }
  }

  if (purged > 0) {
    store.save();
  }
  return purged;
}
