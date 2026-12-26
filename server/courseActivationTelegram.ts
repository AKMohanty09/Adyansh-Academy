import { store, uid } from './store.ts';
import {
  buildCourseActivationCaption,
  buildEnrollmentReceiptPdfInput,
  generateEnrollmentReceiptPdfBuffer,
} from './pdfReport.ts';
import {
  createSingleUseInviteLink,
  isPublicMiniAppUrl,
  isValidTelegramInviteUrl,
  resolveBaseUrl,
  sendTelegramDocument,
  sendTelegramMessage,
  sendTelegramPhoto,
} from './telegram.ts';
import type { CourseEnrollment, PaymentOrder } from '../src/shared/types.ts';

export interface CourseActivationButtonInput {
  inviteUrl?: string;
  paymentOrderId?: string;
  enrollmentId?: string;
  includeReceiptButton?: boolean;
  miniAppBaseUrl?: string;
}

export function buildCourseActivationReplyMarkup(
  input: CourseActivationButtonInput,
): Record<string, unknown> | undefined {
  const inline_keyboard: Array<Array<Record<string, unknown>>> = [];
  const cleanInvite = (input.inviteUrl || '').trim();
  if (cleanInvite && /^https:\/\//i.test(cleanInvite)) {
    inline_keyboard.push([{ text: '💬 Join Course Telegram Group', url: cleanInvite }]);
  }

  if (input.includeReceiptButton) {
    const callbackData = input.paymentOrderId
      ? `receipt_pay:${input.paymentOrderId}`
      : input.enrollmentId
        ? `receipt_enr:${input.enrollmentId}`
        : '';
    if (callbackData) {
      inline_keyboard.push([{ text: '📄 Download Official Receipt (PDF)', callback_data: callbackData }]);
    }
  }

  const base = (input.miniAppBaseUrl || '').trim().replace(/\/+$/, '').replace(/\/miniapp$/i, '');
  if (base && isPublicMiniAppUrl(base)) {
    inline_keyboard.push([{ text: '🚀 Open Course in App', web_app: { url: `${base}/miniapp?tab=courses` } }]);
  }

  return inline_keyboard.length > 0 ? { inline_keyboard } : undefined;
}

export interface DispatchCourseActivationTelegramParams {
  student: {
    id: string;
    name: string;
    telegramId: string;
    telegramUsername: string;
    email?: string;
    mobile?: string;
  };
  course: {
    id: string;
    name: string;
    validityDays: number;
    thumbnailUrl?: string;
    priceInr?: number;
    originalPriceInr?: number;
    isFree?: boolean;
  };
  enrollment?: CourseEnrollment;
  payment?: PaymentOrder;
  enrollmentSourceOverride?: 'payment' | 'free' | 'admin_grant';
  paymentStatusOverride?: string;
  issuedAtOverride?: string;
  isExtended?: boolean;
  existingInviteUrl?: string;
  persistInviteMutation?: boolean;
}

export interface DispatchCourseActivationTelegramResult {
  sent: boolean;
  deliveryMethod: 'photo' | 'document' | 'text' | 'none';
  messageId?: number;
  inviteUrl?: string;
  inviteWarning?: string;
  receiptNumber: string;
}

/**
 * Consolidates course activation confirmation, official receipt details, PDF receipt access,
 * course thumbnail banner, and single-use Telegram group invite link into ONE unified message.
 */
export async function dispatchCourseActivationTelegram(
  params: DispatchCourseActivationTelegramParams,
): Promise<DispatchCourseActivationTelegramResult> {
  const { student, course, enrollment, payment } = params;
  const db = store.read();
  const comm = db.communities.find((c) => c.courseId === course.id && c.isEnabled);

  let inviteUrl = params.existingInviteUrl?.trim() || '';
  let inviteWarning: string | undefined;
  let inviteMutated = false;

  if (!inviteUrl && comm) {
    if (isValidTelegramInviteUrl(comm.inviteUrl)) {
      inviteUrl = comm.inviteUrl.trim();
    } else if (comm.telegramGroupId?.trim()) {
      const expireUnix = Math.floor(Date.now() / 1000) + 30 * 86_400;
      const inv = await createSingleUseInviteLink(
        comm.telegramGroupId,
        expireUnix,
        student.name,
        null,
      );
      if (inv.ok && inv.inviteUrl) {
        inviteUrl = inv.inviteUrl;
        db.inviteLinks.unshift({
          id: uid('inv'),
          communityId: comm.id,
          studentId: student.id,
          inviteUrl: inv.inviteUrl,
          memberLimit: 0,
          expiresAt: new Date(expireUnix * 1000).toISOString(),
          isRevoked: false,
          createdAt: new Date().toISOString(),
        });
        inviteMutated = true;
      } else {
        inviteWarning = inv.error || 'Telegram could not create a group invite link.';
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
        inviteMutated = true;
      }
    }
  }

  if (inviteMutated && params.persistInviteMutation !== false) {
    await store.saveNow().catch(() => store.save());
  }

  const receiptInput = buildEnrollmentReceiptPdfInput({
    settings: db.settings,
    student,
    course,
    enrollment,
    payment,
    community: comm,
    enrollmentSourceOverride: params.enrollmentSourceOverride,
    paymentStatusOverride: params.paymentStatusOverride,
    issuedAtOverride: params.issuedAtOverride,
  });

  if (!student.telegramId) {
    return {
      sent: false,
      deliveryMethod: 'none',
      inviteUrl: inviteUrl || undefined,
      inviteWarning,
      receiptNumber: receiptInput.receiptNumber,
    };
  }

  const miniAppBaseUrl = resolveBaseUrl();
  const thumbnail = (course.thumbnailUrl || '').trim();

  // Primary: Send ONE unified photo message containing course thumbnail, complete receipt + group invite summary,
  // and inline buttons for Joining the Telegram Group + Downloading the Official PDF Receipt.
  if (thumbnail) {
    const caption = buildCourseActivationCaption(receiptInput, {
      inviteUrl: inviteUrl || undefined,
      isExtended: params.isExtended,
      attachedAsDocument: false,
    });
    const replyMarkup = buildCourseActivationReplyMarkup({
      inviteUrl: inviteUrl || undefined,
      paymentOrderId: payment?.id,
      enrollmentId: enrollment?.id,
      includeReceiptButton: Boolean(payment?.id || enrollment?.id),
      miniAppBaseUrl,
    });
    const photoRes = await sendTelegramPhoto(student.telegramId, thumbnail, caption, { replyMarkup });
    if (photoRes.ok) {
      return {
        sent: true,
        deliveryMethod: 'photo',
        messageId: photoRes.messageId,
        inviteUrl: inviteUrl || undefined,
        inviteWarning,
        receiptNumber: receiptInput.receiptNumber,
      };
    }
  }

  // Fallback 1: If no thumbnail or photo upload failed, send ONE unified PDF document message
  // containing the full activation & group invite caption + Join Group inline button.
  try {
    const pdfBuffer = await generateEnrollmentReceiptPdfBuffer(receiptInput);
    const docCaption = buildCourseActivationCaption(receiptInput, {
      inviteUrl: inviteUrl || undefined,
      isExtended: params.isExtended,
      attachedAsDocument: true,
    });
    const docMarkup = buildCourseActivationReplyMarkup({
      inviteUrl: inviteUrl || undefined,
      includeReceiptButton: false,
      miniAppBaseUrl,
    });
    const docRes = await sendTelegramDocument({
      chatId: student.telegramId,
      buffer: pdfBuffer,
      filename: `${receiptInput.receiptNumber}_Receipt.pdf`,
      caption: docCaption,
      replyMarkup: docMarkup,
    });
    if (docRes.sent) {
      return {
        sent: true,
        deliveryMethod: 'document',
        messageId: docRes.messageId,
        inviteUrl: inviteUrl || undefined,
        inviteWarning,
        receiptNumber: receiptInput.receiptNumber,
      };
    }
  } catch {
    // Fall through to text fallback below
  }

  // Fallback 2: Plain HTML message with full details & inline buttons
  const textCaption = buildCourseActivationCaption(receiptInput, {
    inviteUrl: inviteUrl || undefined,
    isExtended: params.isExtended,
    attachedAsDocument: false,
  });
  const textMarkup = buildCourseActivationReplyMarkup({
    inviteUrl: inviteUrl || undefined,
    paymentOrderId: payment?.id,
    enrollmentId: enrollment?.id,
    includeReceiptButton: Boolean(payment?.id || enrollment?.id),
    miniAppBaseUrl,
  });
  const msgRes = await sendTelegramMessage(student.telegramId, textCaption, textMarkup);
  return {
    sent: msgRes.sent,
    deliveryMethod: msgRes.sent ? 'text' : 'none',
    inviteUrl: inviteUrl || undefined,
    inviteWarning,
    receiptNumber: receiptInput.receiptNumber,
  };
}
