import fs from 'node:fs';
import path from 'node:path';
import { store, uid } from './store.ts';
import { emitRealtimeEvent } from './realtime.ts';
import { extractMediaIdFromUrl, getImageFromDatabase } from './mediaStore.ts';
import {
  buildMainMenuKeyboard,
  buildSubmenuKeyboard,
  escapeTelegramHtml,
  formatBrowseCoursesHtml,
  formatMyCoursesHtml,
  formatProfileHtml,
  formatStartWelcomeHtml,
  isPrivateDevPreviewUrl,
  isPublicMiniAppUrl,
} from './telegramMenu.ts';
import {
  buildEnrollmentReceiptPdfInput,
  buildTelegramReceiptCaption,
  generateEnrollmentReceiptPdfBuffer,
} from './pdfReport.ts';
import { normalizeTelegramSupportUrl } from './groupScheduler.ts';
import { calendarDaysLeft } from '../src/utils/expiry.ts';
import { shouldAutoRejectUnenrolledJoiner } from '../src/utils/telegramGroup.ts';
import type { TelegramBotPermissions, TelegramCommunity } from '../src/shared/types.ts';

export { escapeTelegramHtml, isPrivateDevPreviewUrl, isPublicMiniAppUrl };

function resolveLocalPhotoAsset(photoInput: string): { buffer: Buffer; mimeType: string; filename: string } | null {
  const raw = (photoInput || '').trim();
  if (!raw) return null;

  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      pathname = u.pathname || '';
    } catch {
      return null;
    }
  }
  pathname = pathname.split('?')[0].split('#')[0].trim();
  if (!pathname || pathname.includes('..') || pathname.includes('\0')) return null;
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;

  const cwd = process.cwd();
  const candidates: Array<{ prefix: string; rootDir: string }> = [
    { prefix: '/src/assets/', rootDir: path.resolve(cwd, 'src', 'assets') },
    { prefix: '/public/assets/', rootDir: path.resolve(cwd, 'public', 'assets') },
    { prefix: '/assets/', rootDir: path.resolve(cwd, 'public', 'assets') },
    { prefix: '/assets/', rootDir: path.resolve(cwd, 'dist', 'assets') },
  ];

  for (const cand of candidates) {
    if (!pathname.startsWith(cand.prefix)) continue;
    const rel = pathname.slice(cand.prefix.length).replace(/^\/+/, '');
    if (!rel) continue;
    const resolved = path.resolve(cand.rootDir, rel);
    if (!resolved.startsWith(cand.rootDir + path.sep)) continue;
    try {
      if (!fs.existsSync(resolved)) continue;
      const stat = fs.statSync(resolved);
      if (!stat.isFile() || stat.size <= 0 || stat.size > 10 * 1024 * 1024) continue;
      const ext = path.extname(resolved).toLowerCase();
      const mimeType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : null;
      if (!mimeType) continue;
      return {
        buffer: fs.readFileSync(resolved),
        mimeType,
        filename: path.basename(resolved) || `photo${ext}`,
      };
    } catch {
      return null;
    }
  }
  return null;
}

function getBotToken(): string {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
}

export function isTelegramConfigured(): boolean {
  return getBotToken().length > 10;
}

export async function sendTelegramMessageWithId(
  chatId: string | number,
  text: string,
  replyMarkup?: Record<string, unknown>,
  options?: { protectContent?: boolean },
): Promise<{ sent: boolean; messageId?: number; mode: 'live' | 'not_configured' | 'error'; detail?: string }> {
  const token = getBotToken();
  if (!token) {
    return { sent: false, mode: 'not_configured', detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(options?.protectContent ? { protect_content: true } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!data.ok) {
      return { sent: false, mode: 'error', detail: data.description || 'Telegram API error' };
    }
    return { sent: true, messageId: data.result?.message_id, mode: 'live' };
  } catch (err) {
    return { sent: false, mode: 'error', detail: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  replyMarkup?: Record<string, unknown>,
  options?: { protectContent?: boolean },
): Promise<{ sent: boolean; mode: 'live' | 'not_configured' | 'error'; detail?: string }> {
  const res = await sendTelegramMessageWithId(chatId, text, replyMarkup, options);
  return { sent: res.sent, mode: res.mode, detail: res.detail };
}

/**
 * Send a PDF or binary document buffer directly to a student's Telegram chat.
 */
export async function sendTelegramDocumentBuffer(
  chatId: string | number,
  filename: string,
  buffer: Buffer,
  caption?: string,
  mimeType = 'application/pdf',
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) {
    return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    const safeName = filename.replace(/[^\w.\-]/g, '_') || 'receipt.pdf';
    form.append('document', new Blob([new Uint8Array(buffer)], { type: mimeType }), safeName);
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    if (!data.ok) {
      return { ok: false, detail: data.description || 'Telegram sendDocument failed.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling sendDocument.' };
  }
}

/**
 * Send a photo (either an https:// URL or a base64 image data URL) to a Telegram chat or group.
 */
export async function sendTelegramPhoto(
  chatId: string | number,
  photo: string,
  caption?: string,
  options?: { protectContent?: boolean; replyMarkup?: Record<string, unknown> },
): Promise<{ ok: boolean; messageId?: number; detail?: string }> {
  const token = getBotToken();
  if (!token) {
    return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  const trimmed = (photo || '').trim();
  if (!trimmed) {
    return { ok: false, detail: 'Photo URL or image data is empty.' };
  }
  const uploadMultipartPhoto = async (bytes: Buffer, mimeType: string, filename: string) => {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
    if (caption) {
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
    }
    if (options?.protectContent) {
      form.append('protect_content', 'true');
    }
    if (options?.replyMarkup) {
      form.append('reply_markup', JSON.stringify(options.replyMarkup));
    }
    return fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
    });
  };

  try {
    const dataUrlMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
    const mediaId = !dataUrlMatch ? extractMediaIdFromUrl(trimmed) : null;
    let res: Response;
    if (dataUrlMatch) {
      const mimeType = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const bytes = Buffer.from(dataUrlMatch[2], 'base64');
      res = await uploadMultipartPhoto(bytes, mimeType, `post.${ext}`);
    } else if (mediaId) {
      const stored = await getImageFromDatabase(mediaId);
      if (!stored) {
        return { ok: false, detail: 'Database image asset could not be found.' };
      }
      const ext = stored.mimeType === 'image/png' ? 'png' : stored.mimeType === 'image/webp' ? 'webp' : 'jpg';
      res = await uploadMultipartPhoto(stored.buffer, stored.mimeType, `post.${ext}`);
    } else {
      const isRemoteHttp = /^https?:\/\//i.test(trimmed);
      const localAsset = !isRemoteHttp ? resolveLocalPhotoAsset(trimmed) : null;
      if (localAsset) {
        res = await uploadMultipartPhoto(localAsset.buffer, localAsset.mimeType, localAsset.filename);
      } else {
        res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            photo: trimmed,
            ...(options?.protectContent ? { protect_content: true } : {}),
            ...(options?.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
            ...(caption ? { caption, parse_mode: 'HTML' } : {}),
          }),
        });
        if (isRemoteHttp && !res.ok) {
          const fallbackAsset = resolveLocalPhotoAsset(trimmed);
          if (fallbackAsset) {
            res = await uploadMultipartPhoto(fallbackAsset.buffer, fallbackAsset.mimeType, fallbackAsset.filename);
          }
        }
      }
    }
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!data.ok && /^https?:\/\//i.test(trimmed)) {
      const fallbackAsset = resolveLocalPhotoAsset(trimmed);
      if (fallbackAsset) {
        const retryRes = await uploadMultipartPhoto(fallbackAsset.buffer, fallbackAsset.mimeType, fallbackAsset.filename);
        const retryData = (await retryRes.json()) as {
          ok: boolean;
          description?: string;
          result?: { message_id?: number };
        };
        if (retryData.ok) {
          return { ok: true, messageId: retryData.result?.message_id };
        }
      }
    }
    if (!data.ok) {
      return { ok: false, detail: data.description || 'Telegram sendPhoto failed.' };
    }
    return { ok: true, messageId: data.result?.message_id };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling sendPhoto.' };
  }
}

export function buildStartTestReplyMarkup(requestOrigin?: string): Record<string, unknown> | undefined {
  const baseUrl = resolveBaseUrl(requestOrigin).trim().replace(/\/+$/, '').replace(/\/miniapp$/i, '');
  if (!isPublicMiniAppUrl(baseUrl)) return undefined;
  return {
    inline_keyboard: [[{ text: '🚀 Start Exam Now', web_app: { url: `${baseUrl}/miniapp?tab=courses` } }]],
  };
}

export async function sendTelegramAnnouncementToStudent(params: {
  chatId: string | number;
  title: string;
  body: string;
  courseLabel?: string;
  imageUrl?: string;
  replyMarkup?: Record<string, unknown>;
}): Promise<{ sent: boolean; detail?: string }> {
  const headerHtml =
    `<b>${escapeTelegramHtml(params.title)}</b>` +
    (params.courseLabel ? `\n<i>${escapeTelegramHtml(params.courseLabel)}</i>` : '');
  const bodyHtml = escapeTelegramHtml(params.body);
  const fullHtml = `${headerHtml}\n\n${bodyHtml}`;
  const image = (params.imageUrl || '').trim();

  if (image) {
    if (fullHtml.length <= 1020) {
      const photoRes = await sendTelegramPhoto(params.chatId, image, fullHtml, {
        replyMarkup: params.replyMarkup,
      });
      return { sent: photoRes.ok, detail: photoRes.detail };
    }
    const photoRes = await sendTelegramPhoto(params.chatId, image, headerHtml.slice(0, 1000));
    if (!photoRes.ok) {
      return { sent: false, detail: photoRes.detail };
    }
    const msgRes = await sendTelegramMessage(params.chatId, bodyHtml, params.replyMarkup);
    return { sent: msgRes.sent, detail: msgRes.detail };
  }

  const msgRes = await sendTelegramMessage(params.chatId, fullHtml, params.replyMarkup);
  return { sent: msgRes.sent, detail: msgRes.detail };
}

export async function editTelegramMessageText(
  chatId: string | number,
  messageId: number,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !messageId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      }),
    });
    const data = (await res.json()) as { ok: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

export async function deleteTelegramMessage(
  chatId: string | number,
  messageId?: number | null,
): Promise<boolean> {
  const token = getBotToken();
  if (!token || !messageId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
      }),
    });
    const data = (await res.json()) as { ok: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

export async function sendTelegramDice(
  chatId: string | number,
  emoji: '🎲' | '🎯' | '🏀' | '⚽' | '🎳' | '🎰' = '🎲',
): Promise<{ ok: boolean; messageId?: number; value?: number; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        emoji,
      }),
    });
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id?: number; dice?: { value?: number } };
    };
    if (!data.ok) {
      return { ok: false, detail: data.description || 'Telegram sendDice failed.' };
    }
    return {
      ok: true,
      messageId: data.result?.message_id,
      value: data.result?.dice?.value,
    };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling sendDice.' };
  }
}

export async function setTelegramGroupChatLocked(
  chatId: string | number,
  locked: boolean,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  const allow = !locked;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setChatPermissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        permissions: {
          can_send_messages: allow,
          can_send_audios: allow,
          can_send_documents: allow,
          can_send_photos: allow,
          can_send_videos: allow,
          can_send_video_notes: allow,
          can_send_voice_notes: allow,
          can_send_polls: false,
          can_send_other_messages: allow,
          can_add_web_page_previews: allow,
        },
      }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    if (!data.ok) {
      return { ok: false, detail: data.description || 'Failed to update Telegram group permissions.' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling setChatPermissions.' };
  }
}

let cachedBotIdentity: { id: number; username: string; expiresAt: number } | null = null;

export async function getTelegramBotIdentity(): Promise<{ ok: boolean; id?: number; username?: string; detail?: string }> {
  if (cachedBotIdentity && cachedBotIdentity.expiresAt > Date.now()) {
    return { ok: true, id: cachedBotIdentity.id, username: cachedBotIdentity.username };
  }
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { id?: number; username?: string };
    };
    if (!data.ok || !data.result?.id) {
      return { ok: false, detail: data.description || 'Unable to fetch bot identity.' };
    }
    cachedBotIdentity = {
      id: data.result.id,
      username: data.result.username || '',
      expiresAt: Date.now() + 10 * 60_000,
    };
    return { ok: true, id: cachedBotIdentity.id, username: cachedBotIdentity.username };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling getMe.' };
  }
}

export async function getTelegramChatInfo(
  chatId: string | number,
): Promise<{
  ok: boolean;
  title?: string;
  description?: string;
  type?: 'group' | 'supergroup' | 'channel' | 'private';
  inviteLink?: string;
  memberCount?: number;
  botIsAdmin?: boolean;
  botPermissions?: TelegramBotPermissions;
  detail?: string;
}> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const [chatRes, countRes, me] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(String(chatId))}`),
      fetch(`https://api.telegram.org/bot${token}/getChatMemberCount?chat_id=${encodeURIComponent(String(chatId))}`),
      getTelegramBotIdentity(),
    ]);
    const chatData = (await chatRes.json()) as {
      ok: boolean;
      description?: string;
      result?: {
        title?: string;
        description?: string;
        type?: 'group' | 'supergroup' | 'channel' | 'private';
        invite_link?: string;
      };
    };
    if (!chatData.ok || !chatData.result) {
      return { ok: false, detail: chatData.description || 'Could not reach Telegram group.' };
    }
    const countData = (await countRes.json()) as { ok: boolean; result?: number };
    let botIsAdmin = false;
    let botPermissions: TelegramBotPermissions | undefined;
    if (me.ok && me.id) {
      const memRes = await fetch(
        `https://api.telegram.org/bot${token}/getChatMember?chat_id=${encodeURIComponent(String(chatId))}&user_id=${encodeURIComponent(String(me.id))}`,
      );
      const memData = (await memRes.json()) as {
        ok: boolean;
        result?: {
          status?: string;
          can_change_info?: boolean;
          can_delete_messages?: boolean;
          can_restrict_members?: boolean;
          can_invite_users?: boolean;
          can_pin_messages?: boolean;
          can_manage_chat?: boolean;
          can_promote_members?: boolean;
        };
      };
      if (memData.ok && memData.result) {
        const st = memData.result.status;
        botIsAdmin = st === 'administrator' || st === 'creator';
        if (st === 'creator') {
          botPermissions = {
            canChangeInfo: true,
            canDeleteMessages: true,
            canRestrictMembers: true,
            canInviteUsers: true,
            canPinMessages: true,
            canManageChat: true,
            canPromoteMembers: true,
          };
        } else if (st === 'administrator') {
          botPermissions = {
            canChangeInfo: Boolean(memData.result.can_change_info),
            canDeleteMessages: Boolean(memData.result.can_delete_messages),
            canRestrictMembers: Boolean(memData.result.can_restrict_members),
            canInviteUsers: Boolean(memData.result.can_invite_users),
            canPinMessages: Boolean(memData.result.can_pin_messages),
            canManageChat: Boolean(memData.result.can_manage_chat ?? true),
            canPromoteMembers: Boolean(memData.result.can_promote_members),
          };
        }
      }
    }
    return {
      ok: true,
      title: chatData.result.title,
      description: chatData.result.description,
      type: chatData.result.type,
      inviteLink: chatData.result.invite_link,
      memberCount: countData.ok && typeof countData.result === 'number' ? countData.result : undefined,
      botIsAdmin,
      botPermissions,
    };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error syncing Telegram group.' };
  }
}

export async function setTelegramChatTitle(
  chatId: string | number,
  title: string,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  const cleanTitle = title.trim().slice(0, 128);
  if (!cleanTitle) return { ok: false, detail: 'Group title cannot be empty.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setChatTitle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, title: cleanTitle }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    return data.ok ? { ok: true } : { ok: false, detail: data.description || 'Failed to update group title.' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling setChatTitle.' };
  }
}

export async function setTelegramChatDescription(
  chatId: string | number,
  description: string,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setChatDescription`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, description: description.trim().slice(0, 255) }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    return data.ok ? { ok: true } : { ok: false, detail: data.description || 'Failed to update group description.' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling setChatDescription.' };
  }
}

export async function setTelegramChatPhoto(
  chatId: string | number,
  photo: string,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  const trimmed = (photo || '').trim();
  if (!trimmed) return { ok: false, detail: 'Group profile image is empty.' };
  try {
    let bytes: Buffer;
    let mimeType = 'image/jpeg';
    let ext = 'jpg';
    const dataUrlMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
    const mediaId = !dataUrlMatch ? extractMediaIdFromUrl(trimmed) : null;
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
      ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      bytes = Buffer.from(dataUrlMatch[2], 'base64');
    } else if (mediaId) {
      const stored = await getImageFromDatabase(mediaId);
      if (!stored) return { ok: false, detail: 'Group image was not found in the database.' };
      bytes = stored.buffer;
      mimeType = stored.mimeType;
      ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    } else if (/^https:\/\//i.test(trimmed)) {
      const imgRes = await fetch(trimmed);
      if (!imgRes.ok) return { ok: false, detail: 'Could not download group image URL.' };
      const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) return { ok: false, detail: 'Image URL did not return an image file.' };
      const arr = await imgRes.arrayBuffer();
      if (arr.byteLength > 5 * 1024 * 1024) return { ok: false, detail: 'Group image must be smaller than 5 MB.' };
      bytes = Buffer.from(arr);
      if (ct.includes('png')) { mimeType = 'image/png'; ext = 'png'; }
      else if (ct.includes('webp')) { mimeType = 'image/webp'; ext = 'webp'; }
    } else {
      return { ok: false, detail: 'Group photo must be an https:// URL or uploaded image.' };
    }
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('photo', new Blob([new Uint8Array(bytes)], { type: mimeType }), `group.${ext}`);
    const res = await fetch(`https://api.telegram.org/bot${token}/setChatPhoto`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    return data.ok ? { ok: true } : { ok: false, detail: data.description || 'Failed to set group profile photo.' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling setChatPhoto.' };
  }
}

export async function deleteTelegramChatPhoto(
  chatId: string | number,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteChatPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    return data.ok ? { ok: true } : { ok: false, detail: data.description || 'Failed to delete group profile photo.' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling deleteChatPhoto.' };
  }
}

export async function pinTelegramChatMessage(
  chatId: string | number,
  messageId: number,
  disableNotification = true,
): Promise<{ ok: boolean; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/pinChatMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        disable_notification: disableNotification,
      }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string };
    return data.ok ? { ok: true } : { ok: false, detail: data.description || 'Failed to pin message.' };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling pinChatMessage.' };
  }
}

export async function applyTelegramCommunityConfig(
  comm: TelegramCommunity,
  options?: { sendWelcome?: boolean; updatePhoto?: boolean; removePhoto?: boolean },
): Promise<{
  applied: string[];
  warnings: string[];
  info?: Awaited<ReturnType<typeof getTelegramChatInfo>>;
}> {
  const applied: string[] = [];
  const warnings: string[] = [];
  if (!comm.telegramGroupId?.trim()) {
    return { applied, warnings: ['Group is not yet connected to a Telegram group ID.'] };
  }
  const chatId = comm.telegramGroupId.trim();
  const info = await getTelegramChatInfo(chatId);
  if (!info.ok) {
    comm.lastError = info.detail || 'Could not reach group.';
    comm.botIsAdmin = false;
    comm.setupStatus = 'error';
    return { applied, warnings: [comm.lastError], info };
  }

  comm.botIsAdmin = Boolean(info.botIsAdmin);
  comm.memberCount = info.memberCount ?? comm.memberCount;
  comm.botPermissions = info.botPermissions;
  comm.lastSyncedAt = new Date().toISOString();
  comm.setupStatus = info.botIsAdmin ? 'connected' : 'error';
  comm.lastError = info.botIsAdmin
    ? undefined
    : 'Bot is in the group, but needs to be promoted to Administrator.';

  if (!info.botIsAdmin) {
    warnings.push(comm.lastError!);
    return { applied, warnings, info };
  }

  if (comm.groupName?.trim()) {
    const titleRes = await setTelegramChatTitle(chatId, comm.groupName);
    if (titleRes.ok) applied.push('title');
    else if (titleRes.detail && !/not modified/i.test(titleRes.detail)) warnings.push(`Title: ${titleRes.detail}`);
  }

  if (comm.description !== undefined) {
    const descRes = await setTelegramChatDescription(chatId, comm.description);
    if (descRes.ok) applied.push('description');
    else if (descRes.detail && !/not modified/i.test(descRes.detail)) warnings.push(`Description: ${descRes.detail}`);
  }

  if (options?.removePhoto) {
    const delRes = await deleteTelegramChatPhoto(chatId);
    if (delRes.ok) applied.push('photo_removed');
    else if (delRes.detail) warnings.push(`Remove photo: ${delRes.detail}`);
  } else if (options?.updatePhoto !== false && comm.photoUrl?.trim()) {
    const photoRes = await setTelegramChatPhoto(chatId, comm.photoUrl);
    if (photoRes.ok) applied.push('photo');
    else if (photoRes.detail) warnings.push(`Photo: ${photoRes.detail}`);
  }

  const permRes = await setTelegramGroupChatLocked(chatId, Boolean(comm.chatLocked));
  if (permRes.ok) applied.push(comm.chatLocked ? 'chat_locked' : 'chat_unlocked');
  else if (permRes.detail && !/not modified/i.test(permRes.detail)) warnings.push(`Permissions: ${permRes.detail}`);

  if (info.inviteLink && !comm.inviteUrl) {
    comm.inviteUrl = info.inviteLink;
  }

  if (options?.sendWelcome && comm.welcomeMessage?.trim()) {
    const welcomeRes = await sendTelegramMessageWithId(
      chatId,
      escapeTelegramHtml(comm.welcomeMessage.trim()),
      undefined,
      { protectContent: comm.protectContent },
    );
    if (welcomeRes.sent) {
      applied.push('welcome_message');
      if (welcomeRes.messageId) {
        const pinRes = await pinTelegramChatMessage(chatId, welcomeRes.messageId, true);
        if (pinRes.ok) applied.push('welcome_pinned');
      }
    } else if (welcomeRes.detail) {
      warnings.push(`Welcome: ${welcomeRes.detail}`);
    }
  }

  return { applied, warnings, info };
}

export async function getTelegramChatMember(
  chatId: string | number,
  userId: string | number,
): Promise<{ ok: boolean; isMember: boolean; status?: string; detail?: string }> {
  const token = getBotToken();
  if (!token) return { ok: false, isMember: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  try {
    const url = `https://api.telegram.org/bot${token}/getChatMember?chat_id=${encodeURIComponent(String(chatId))}&user_id=${encodeURIComponent(String(userId))}`;
    const res = await fetch(url);
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { status?: string };
    };
    if (!data.ok || !data.result?.status) {
      return { ok: false, isMember: false, detail: data.description || 'Unable to verify group membership.' };
    }
    const status = data.result.status;
    const isMember = ['member', 'administrator', 'creator', 'restricted'].includes(status);
    return { ok: true, isMember, status };
  } catch (err) {
    return { ok: false, isMember: false, detail: err instanceof Error ? err.message : 'Network error checking group membership.' };
  }
}

const avatarCache = new Map<string, { buffer: Buffer; contentType: string; expiresAt: number }>();

export async function fetchTelegramUserAvatar(
  telegramUserId: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const cached = avatarCache.get(telegramUserId);
  if (cached && cached.expiresAt > Date.now()) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }
  const token = getBotToken();
  if (!token || !telegramUserId) return null;
  try {
    const photosRes = await fetch(
      `https://api.telegram.org/bot${token}/getUserProfilePhotos?user_id=${encodeURIComponent(telegramUserId)}&limit=1`,
    );
    const photosData = (await photosRes.json()) as {
      ok: boolean;
      result?: { total_count?: number; photos?: Array<Array<{ file_id: string }>> };
    };
    const sizes = photosData.result?.photos?.[0];
    const fileId = sizes?.[sizes.length - 1]?.file_id;
    if (!photosData.ok || !fileId) return null;

    const fileRes = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
    );
    const fileData = (await fileRes.json()) as {
      ok: boolean;
      result?: { file_path?: string };
    };
    const filePath = fileData.result?.file_path;
    if (!fileData.ok || !filePath) return null;

    const imgRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!imgRes.ok) return null;
    const arr = await imgRes.arrayBuffer();
    const buffer = Buffer.from(arr);
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
    avatarCache.set(telegramUserId, {
      buffer,
      contentType,
      expiresAt: Date.now() + 5 * 60_000,
    });
    return { buffer, contentType };
  } catch {
    return null;
  }
}

export async function sendTelegramQuizPoll(params: {
  chatId: string | number;
  question: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation?: string;
  openPeriodSeconds?: number;
  revealAnswer?: boolean;
}): Promise<{
  ok: boolean;
  pollId?: string;
  messageId?: number;
  detail?: string;
}> {
  const token = getBotToken();
  if (!token) {
    return { ok: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  const safeQuestion = params.question.trim().slice(0, 300);
  const safeOptions = params.options.map((o) => ({ text: (o || '—').trim().slice(0, 100) }));
  const safeExplanation = (params.explanation || '').trim().slice(0, 200);
  const openPeriod = Math.min(600, Math.max(5, Math.round(params.openPeriodSeconds ?? 30)));
  const reveal = Boolean(params.revealAnswer);

  try {
    const bodyPayload: Record<string, unknown> = {
      chat_id: params.chatId,
      question: safeQuestion,
      options: safeOptions,
      type: reveal ? 'quiz' : 'regular',
      allows_multiple_answers: false,
      is_anonymous: false,
      open_period: openPeriod,
    };
    if (reveal) {
      bodyPayload.correct_option_id = params.correctOptionIndex;
      if (safeExplanation) bodyPayload.explanation = safeExplanation;
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendPoll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    });
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id?: number; poll?: { id?: string } };
    };
    if (!data.ok || !data.result?.poll?.id) {
      return { ok: false, detail: data.description || 'Telegram sendPoll failed.' };
    }
    return {
      ok: true,
      pollId: data.result.poll.id,
      messageId: data.result.message_id,
    };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Network error calling sendPoll.' };
  }
}

export async function sendTelegramDocument(params: {
  chatId: string | number;
  buffer: Buffer;
  filename: string;
  caption?: string;
  replyMarkup?: Record<string, unknown>;
}): Promise<{ sent: boolean; messageId?: number; detail?: string }> {
  const token = getBotToken();
  if (!token) {
    return { sent: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  try {
    const form = new FormData();
    form.append('chat_id', String(params.chatId));
    const blob = new Blob([new Uint8Array(params.buffer)], { type: 'application/pdf' });
    form.append('document', blob, params.filename);
    if (params.caption) {
      form.append('caption', params.caption);
      form.append('parse_mode', 'HTML');
    }
    if (params.replyMarkup) {
      form.append('reply_markup', JSON.stringify(params.replyMarkup));
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!data.ok) {
      return { sent: false, detail: data.description || 'Telegram sendDocument failed.' };
    }
    return { sent: true, messageId: data.result?.message_id };
  } catch (err) {
    return { sent: false, detail: err instanceof Error ? err.message : 'Network error calling sendDocument.' };
  }
}



export function isValidTelegramInviteUrl(url?: string | null): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https:\/\/t\.me\//i.test(trimmed)) return false;
  if (/PendingBotSetup/i.test(trimmed)) return false;
  return true;
}

export async function createSingleUseInviteLink(
  telegramGroupId: string,
  expiresAtUnix: number,
  memberName: string,
  memberLimit = 1,
): Promise<{ ok: boolean; inviteUrl?: string; live: boolean; error?: string }> {
  const token = getBotToken();
  const chatId = telegramGroupId.trim();
  if (!token) {
    return { ok: false, live: false, error: 'TELEGRAM_BOT_TOKEN is not configured on the server.' };
  }
  if (!chatId) {
    return { ok: false, live: false, error: 'Telegram Group ID is missing for this course.' };
  }
  try {
    const safeExpire = Math.max(Math.floor(Date.now() / 1000) + 300, Math.floor(expiresAtUnix));
    const res = await fetch(`https://api.telegram.org/bot${token}/createChatInviteLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        name: `Course - ${memberName}`.slice(0, 32),
        expire_date: safeExpire,
        member_limit: Math.max(1, Math.min(99999, Math.round(memberLimit))),
      }),
    });
    const data = (await res.json()) as { ok: boolean; description?: string; result?: { invite_link?: string } };
    if (data.ok && data.result?.invite_link) {
      return { ok: true, inviteUrl: data.result.invite_link, live: true };
    }
    return {
      ok: false,
      live: false,
      error: data.description || 'Telegram could not create a group invite link. Verify the bot is an admin with "Invite Users via Link" permission.',
    };
  } catch (err) {
    return {
      ok: false,
      live: false,
      error: err instanceof Error ? err.message : 'Network error calling Telegram createChatInviteLink.',
    };
  }
}

export async function revokeInviteLink(telegramGroupId: string, inviteUrl: string): Promise<boolean> {
  const token = getBotToken();
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/revokeChatInviteLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: telegramGroupId, invite_link: inviteUrl }),
    });
    const data = (await res.json()) as { ok: boolean };
    return data.ok;
  } catch {
    return false;
  }
}

export async function removeGroupMember(telegramGroupId: string, telegramUserId: string): Promise<boolean> {
  const token = getBotToken();
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/banChatMember`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramGroupId,
        user_id: Number(telegramUserId),
        until_date: Math.floor(Date.now() / 1000) + 60,
      }),
    });
    const data = (await res.json()) as { ok: boolean };
    return data.ok;
  } catch {
    return false;
  }
}

export function normalizeBaseUrl(raw?: string | null): string {
  if (!raw) return '';
  let trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  // Strip trailing /miniapp so we never produce /miniapp/miniapp
  trimmed = trimmed.replace(/\/miniapp$/i, '').replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function resolveBaseUrl(requestOrigin?: string): string {
  const db = store.read();
  const candidates = [
    normalizeBaseUrl(db.settings.miniAppUrl),
    normalizeBaseUrl(process.env.MINI_APP_URL),
    normalizeBaseUrl(process.env.PUBLIC_APP_URL),
    normalizeBaseUrl(process.env.SHARED_APP_URL),
    normalizeBaseUrl(process.env.APP_URL),
    normalizeBaseUrl(requestOrigin),
  ].filter(Boolean);

  // Always prefer a real public HTTPS URL over private AI Studio ais-dev or localhost URLs
  const publicHttps = candidates.find((u) => isPublicMiniAppUrl(u));
  if (publicHttps) return publicHttps;
  return candidates[0] || '';
}

function buildMainKeyboard(baseUrl: string) {
  const db = store.read();
  const supportBotUrl = normalizeTelegramSupportUrl(db.settings.supportBotUrl);
  return buildMainMenuKeyboard(baseUrl, supportBotUrl);
}

function buildStudentMenuCard(params: {
  studentId: string;
  studentName: string;
  telegramUsername: string;
  telegramId: string;
  baseUrl: string;
  section: 'menu' | 'home' | 'my_courses' | 'support' | 'profile';
}) {
  const db = store.read();
  const isPublicUrl = isPublicMiniAppUrl(params.baseUrl);
  const publishedCourses = db.courses
    .filter((c) => c.status === 'published')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeEnrollments = db.enrollments.filter((e) => store.hasActiveEnrollment(params.studentId, e.courseId));

  if (params.section === 'home') {
    const courses = publishedCourses.map((c) => ({
      name: c.name,
      isFree: c.isFree,
      priceInr: c.priceInr,
      validityDays: c.validityDays,
      hasAccess: store.hasActiveEnrollment(params.studentId, c.id),
    }));
    return {
      html: formatBrowseCoursesHtml({
        platformName: db.settings.platformName,
        courses,
        isPublicUrl,
      }),
      replyMarkup: buildSubmenuKeyboard(params.baseUrl, 'home'),
    };
  }

  if (params.section === 'my_courses') {
    const now = Date.now();
    const enrollments = activeEnrollments
      .map((e) => {
        const course = db.courses.find((c) => c.id === e.courseId);
        if (!course) return null;
        const daysLeft = calendarDaysLeft(new Date(e.expiresAt).getTime(), now);
        return { courseName: course.name, expiresAt: e.expiresAt, daysLeft };
      })
      .filter((x): x is { courseName: string; expiresAt: string; daysLeft: number } => Boolean(x));
    return {
      html: formatMyCoursesHtml({
        platformName: db.settings.platformName,
        enrollments,
        isPublicUrl,
      }),
      replyMarkup: buildSubmenuKeyboard(params.baseUrl, 'courses'),
    };
  }

  if (params.section === 'support') {
    const supportBotUrl = normalizeTelegramSupportUrl(db.settings.supportBotUrl);
    const supportLines = [
      `💬 <b>Customer Support — ${escapeTelegramHtml(db.settings.platformName || 'Adyansh Academy')}</b>`,
      `━━━━━━━━━━━━━━━━━━━━`,
      ``,
    ];
    if (supportBotUrl) {
      supportLines.push(`Need help? Message our dedicated customer support bot directly on Telegram.`);
    } else if (db.settings.supportContact?.trim()) {
      supportLines.push(`📩 Contact: <b>${escapeTelegramHtml(db.settings.supportContact.trim())}</b>`);
    } else {
      supportLines.push(`Customer support contact is being configured. Please check back shortly.`);
    }
    const buttons: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [];
    if (supportBotUrl) {
      buttons.push([{ text: '💬 Open Support Bot', url: supportBotUrl }]);
    }
    buttons.push([{ text: '⬅️ Back to Menu', callback_data: 'menu' }]);
    return {
      html: supportLines.join('\n'),
      replyMarkup: { inline_keyboard: buttons },
    };
  }

  if (params.section === 'profile') {
    const recentOrders = db.payments
      .filter((p) => p.studentId === params.studentId)
      .slice(0, 5)
      .map((p) => {
        const course = db.courses.find((c) => c.id === p.courseId);
        return {
          courseName: course?.name || 'Course',
          amount: p.expectedAmount,
          status: p.status,
        };
      });
    return {
      html: formatProfileHtml({
        platformName: db.settings.platformName,
        studentName: params.studentName,
        telegramUsername: params.telegramUsername,
        telegramId: params.telegramId,
        enrolledCount: activeEnrollments.length,
        recentOrders,
        isPublicUrl,
      }),
      replyMarkup: buildSubmenuKeyboard(params.baseUrl, 'profile'),
    };
  }

  return {
    html: formatStartWelcomeHtml({
      platformName: db.settings.platformName,
      brandTagline: db.settings.brandTagline,
      studentName: params.studentName,
      publishedCoursesCount: publishedCourses.length,
      enrolledCoursesCount: activeEnrollments.length,
      isPublicUrl,
    }),
    replyMarkup: buildMainKeyboard(params.baseUrl),
  };
}

let commandsSynced = false;
async function syncTelegramBotCommands(): Promise<void> {
  const token = getBotToken();
  if (!token || commandsSynced) return;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commands: [
          { command: 'start', description: 'Open the main menu' },
          { command: 'courses', description: 'Browse available courses' },
          { command: 'mycourses', description: 'View enrolled courses' },
          { command: 'profile', description: 'View your profile & purchases' },
          { command: 'help', description: 'Help & support contact' },
        ],
      }),
    });
    const data = (await res.json()) as { ok?: boolean };
    if (data.ok) commandsSynced = true;
  } catch {
    // Non-blocking polish step
  }
}

async function answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  const token = getBotToken();
  if (!token) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackQueryId, ...(text ? { text } : {}) }),
    });
  } catch {
    // Ignore transient network errors
  }
}

function upsertStudentFromTelegram(from: { id: number; first_name?: string; last_name?: string; username?: string }) {
  const db = store.read();
  const tgId = String(from.id);
  const fullName = [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Student';
  const username = from.username || `user_${tgId.slice(-4)}`;

  let student = db.students.find((s) => s.telegramId === tgId);
  if (!student) {
    student = {
      id: uid('stu'),
      name: fullName,
      telegramId: tgId,
      telegramUsername: username,
      avatarUrl: '',
      mobile: '',
      status: 'active',
      registeredAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };
    db.students.push(student);
    store.save();
    emitRealtimeEvent('student:updated', { studentId: student.id, name: student.name, isNew: true });
  } else {
    // Keep identity strictly tied to Telegram user ID even if username changes
    student.telegramUsername = username;
    student.lastActiveAt = new Date().toISOString();
    store.save();
    emitRealtimeEvent('student:updated', { studentId: student.id, isNew: false });
  }
  return student;
}

async function syncJoinedCommunityMember(params: {
  chatId: string | number;
  user: { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean };
  memberStatus?: string;
  onMembershipUpdate?: (payload: { communityId: string; studentId: string; courseId: string; status: string }) => void;
}) {
  if (params.user.is_bot) return;
  const db = store.read();
  const chatIdStr = String(params.chatId).trim();
  const comm = db.communities.find((c) => String(c.telegramGroupId).trim() === chatIdStr);
  if (!comm) return;

  const student = upsertStudentFromTelegram(params.user);
  const course = db.courses.find((c) => c.id === comm.courseId);
  const hasEnrollment = store.hasActiveEnrollment(student.id, comm.courseId);
  const isAdminOrCreator = params.memberStatus === 'administrator' || params.memberStatus === 'creator';
  const nowIso = new Date().toISOString();

  // Strict Enrollment Guard: auto-remove unenrolled non-admin joiners when enabled
  if (
    shouldAutoRejectUnenrolledJoiner({
      community: comm,
      hasActiveEnrollment: hasEnrollment,
      isBot: Boolean(params.user.is_bot),
      isAdminOrCreator,
    })
  ) {
    const removed = await removeGroupMember(comm.telegramGroupId, String(params.user.id));
    const existing = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
    if (existing) {
      existing.status = 'removed';
      existing.removedAt = nowIso;
    } else {
      db.memberships.push({
        id: uid('mem'),
        communityId: comm.id,
        studentId: student.id,
        status: 'removed',
        removedAt: nowIso,
      });
    }
    store.addAudit(
      'Bot Guard',
      'Unauthorized Join Blocked',
      'community',
      comm.id,
      `Auto-removed ${student.name} (${student.telegramId}) — no active enrollment for ${course?.name || comm.courseId}.`,
    );
    await sendTelegramMessage(
      student.telegramId,
      `<b>Enrollment Required</b>\n<b>${escapeTelegramHtml(comm.groupName)}</b> is strictly for enrolled students${course ? ` of <b>${escapeTelegramHtml(course.name)}</b>` : ''}.\n${removed ? 'You were removed automatically.' : 'Please enroll to receive an official join link.'} Enroll via the bot menu to get instant access.`,
    );
    await store.saveNow();
    params.onMembershipUpdate?.({
      communityId: comm.id,
      studentId: student.id,
      courseId: comm.courseId,
      status: 'removed',
    });
    return;
  }

  const existing = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
  const wasAlreadyActive = existing?.status === 'active';

  if (existing) {
    existing.status = 'active';
    existing.joinedAt = existing.joinedAt || nowIso;
    existing.removedAt = undefined;
  } else {
    db.memberships.push({
      id: uid('mem'),
      communityId: comm.id,
      studentId: student.id,
      status: 'active',
      joinedAt: nowIso,
    });
  }

  if (!wasAlreadyActive) {
    db.notifications.unshift({
      id: uid('ntf'),
      studentId: student.id,
      type: 'community_verified',
      title: `Verified in ${comm.groupName}`,
      body: hasEnrollment
        ? `Your membership in ${comm.groupName} is verified and active.`
        : `You joined ${comm.groupName}.`,
      channel: 'telegram_bot',
      status: 'sent',
      createdAt: nowIso,
    });

    await sendTelegramMessage(
      comm.telegramGroupId,
      `✅ <b>Verified Member!</b>\nWelcome <b>${escapeTelegramHtml(student.name)}</b> to <b>${escapeTelegramHtml(comm.groupName)}</b>.`,
      undefined,
      { protectContent: comm.protectContent },
    );
    await sendTelegramMessage(
      student.telegramId,
      `✅ <b>Group Membership Verified!</b>\nYou have joined <b>${escapeTelegramHtml(comm.groupName)}</b>${course ? ` (${escapeTelegramHtml(course.name)})` : ''}. Your access is active.`,
    );
  }

  await store.saveNow();
  params.onMembershipUpdate?.({
    communityId: comm.id,
    studentId: student.id,
    courseId: comm.courseId,
    status: 'active',
  });
}

async function syncLeftCommunityMember(params: {
  chatId: string | number;
  user: { id: number; is_bot?: boolean };
  onMembershipUpdate?: (payload: { communityId: string; studentId: string; courseId: string; status: string }) => void;
}) {
  if (params.user.is_bot) return;
  const db = store.read();
  const chatIdStr = String(params.chatId).trim();
  const comm = db.communities.find((c) => String(c.telegramGroupId).trim() === chatIdStr);
  if (!comm) return;

  const student = db.students.find((s) => s.telegramId === String(params.user.id));
  if (!student) return;
  const existing = db.memberships.find((m) => m.communityId === comm.id && m.studentId === student.id);
  if (!existing || existing.status === 'removed') return;

  existing.status = 'removed';
  existing.removedAt = new Date().toISOString();
  await store.saveNow();
  params.onMembershipUpdate?.({
    communityId: comm.id,
    studentId: student.id,
    courseId: comm.courseId,
    status: 'removed',
  });
}

export async function handleTelegramWebhookUpdate(
  update: Record<string, unknown>,
  requestOrigin?: string,
  onQuizAnswer?: (payload: { examinationId: string; liveExamSessionId?: string; studentId: string; telegramPollId: string }) => void,
  onMembershipUpdate?: (payload: { communityId: string; studentId: string; courseId: string; status: string }) => void,
): Promise<void> {
  const db = store.read();
  const baseUrl = resolveBaseUrl(requestOrigin);

  // Handle bot added / promoted / removed in a Telegram group (my_chat_member)
  const myChatMemberUpdate = update.my_chat_member as
    | {
        chat?: { id: number; title?: string; type?: string };
        new_chat_member?: {
          status?: string;
          can_change_info?: boolean;
          can_delete_messages?: boolean;
          can_restrict_members?: boolean;
          can_invite_users?: boolean;
          can_pin_messages?: boolean;
          can_manage_chat?: boolean;
          can_promote_members?: boolean;
        };
      }
    | undefined;

  if (
    myChatMemberUpdate?.chat?.id &&
    myChatMemberUpdate.chat.type &&
    ['group', 'supergroup', 'channel'].includes(myChatMemberUpdate.chat.type) &&
    myChatMemberUpdate.new_chat_member
  ) {
    const chatIdStr = String(myChatMemberUpdate.chat.id);
    const title = (myChatMemberUpdate.chat.title || `Group ${chatIdStr}`).trim();
    const st = myChatMemberUpdate.new_chat_member.status || '';
    const isAdmin = st === 'administrator' || st === 'creator';
    const isLeft = st === 'left' || st === 'kicked';
    const permissions: TelegramBotPermissions | undefined = isAdmin
      ? {
          canChangeInfo: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_change_info),
          canDeleteMessages: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_delete_messages),
          canRestrictMembers: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_restrict_members),
          canInviteUsers: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_invite_users),
          canPinMessages: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_pin_messages),
          canManageChat: Boolean(st === 'creator' || (myChatMemberUpdate.new_chat_member.can_manage_chat ?? true)),
          canPromoteMembers: Boolean(st === 'creator' || myChatMemberUpdate.new_chat_member.can_promote_members),
        }
      : undefined;

    db.detectedTelegramGroups = db.detectedTelegramGroups || [];
    const existingDetectedIdx = db.detectedTelegramGroups.findIndex((g) => g.telegramGroupId === chatIdStr);
    let matchedComm = db.communities.find((c) => String(c.telegramGroupId).trim() === chatIdStr);

    if (!isLeft) {
      // Auto-attach ONLY if there is a single pending course group waiting for bot addition
      if (!matchedComm && isAdmin) {
        const pendingComms = db.communities.filter((c) => !c.telegramGroupId?.trim() || c.setupStatus === 'pending_bot_add');
        if (pendingComms.length === 1) {
          matchedComm = pendingComms[0];
          matchedComm.telegramGroupId = chatIdStr;
          matchedComm.setupStatus = 'connected';
          matchedComm.botIsAdmin = true;
          matchedComm.botPermissions = permissions;
          await applyTelegramCommunityConfig(matchedComm, { sendWelcome: true });
          store.addAudit(
            'Telegram Bot',
            'Group Auto-Connected',
            'community',
            matchedComm.id,
            `Auto-connected "${title}" (${chatIdStr}) and applied configured profile & protection.`,
          );
        }
      } else if (matchedComm) {
        matchedComm.botIsAdmin = isAdmin;
        matchedComm.botPermissions = permissions;
        matchedComm.lastSyncedAt = new Date().toISOString();
        if (isAdmin && matchedComm.setupStatus !== 'connected') {
          matchedComm.setupStatus = 'connected';
          matchedComm.lastError = undefined;
          await applyTelegramCommunityConfig(matchedComm, { sendWelcome: true });
        }
      }

      const detectedRecord = {
        telegramGroupId: chatIdStr,
        title: matchedComm?.groupName || title,
        chatType: myChatMemberUpdate.chat.type as 'group' | 'supergroup' | 'channel',
        botIsAdmin: isAdmin,
        permissions,
        detectedAt: new Date().toISOString(),
        attachedCommunityId: matchedComm?.id,
      };
      if (existingDetectedIdx >= 0) {
        db.detectedTelegramGroups[existingDetectedIdx] = detectedRecord;
      } else {
        db.detectedTelegramGroups.unshift(detectedRecord);
      }
      db.detectedTelegramGroups = db.detectedTelegramGroups.slice(0, 30);
    } else {
      if (existingDetectedIdx >= 0) {
        db.detectedTelegramGroups.splice(existingDetectedIdx, 1);
      }
      if (matchedComm) {
        matchedComm.botIsAdmin = false;
        matchedComm.setupStatus = 'error';
        matchedComm.lastError = 'Bot was removed from the Telegram group.';
      }
    }

    await store.saveNow();
    emitRealtimeEvent('community:updated', { telegramGroupId: chatIdStr, botIsAdmin: isAdmin, detected: true });
    if (matchedComm) {
      emitRealtimeEvent('course:updated', { courseId: matchedComm.courseId });
    }
    return;
  }

  // Handle Telegram group member join / leave updates (chat_member)
  const chatMemberUpdate = update.chat_member as
    | {
        chat?: { id: number; type?: string };
        new_chat_member?: {
          status?: string;
          user?: { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean };
        };
      }
    | undefined;

  if (chatMemberUpdate?.chat?.id && chatMemberUpdate.new_chat_member?.user) {
    const st = chatMemberUpdate.new_chat_member.status || '';
    if (['member', 'administrator', 'creator', 'restricted'].includes(st)) {
      await syncJoinedCommunityMember({
        chatId: chatMemberUpdate.chat.id,
        user: chatMemberUpdate.new_chat_member.user,
        memberStatus: st,
        onMembershipUpdate,
      });
    } else if (['left', 'kicked'].includes(st)) {
      await syncLeftCommunityMember({
        chatId: chatMemberUpdate.chat.id,
        user: chatMemberUpdate.new_chat_member.user,
        onMembershipUpdate,
      });
    }
    return;
  }

  // Handle native Telegram Quiz Poll answers from course groups
  const pollAnswer = update.poll_answer as
    | {
        poll_id?: string;
        user?: { id: number; first_name?: string; last_name?: string; username?: string };
        option_ids?: number[];
      }
    | undefined;

  if (pollAnswer?.poll_id && pollAnswer.user && Array.isArray(pollAnswer.option_ids) && pollAnswer.option_ids.length > 0) {
    recordPollAnswerReceived();
    const poll = db.telegramQuizPolls.find((p) => p.telegramPollId === pollAnswer.poll_id);
    if (poll) {
      const exam = db.examinations.find((e) => e.id === poll.examinationId);
      const session = poll.liveExamSessionId
        ? (db.liveExamSessions || []).find((s) => s.id === poll.liveExamSessionId)
        : null;

      // Validate session isolation: if bound to a session, group must match and session must be live/paused
      // OR answer must arrive within the 120-second late-delivery grace window after poll closesAt.
      const groupMatches = !session || session.telegramGroupId === poll.telegramGroupId;
      const withinGraceWindow = poll.closesAt
        ? Date.now() <= new Date(poll.closesAt).getTime() + 120_000
        : true;
      const sessionAccepting = !session || session.status === 'live' || session.status === 'paused' || withinGraceWindow;

      if (exam && groupMatches && sessionAccepting) {
        const student = upsertStudentFromTelegram(pollAnswer.user);
        const selectedIdx = Number(pollAnswer.option_ids[0]);
        const isCorrect = selectedIdx === poll.correctOptionIndex;
        const existing = db.telegramQuizAnswers.find(
          (a) =>
            a.telegramPollId === poll.telegramPollId &&
            a.studentId === student.id &&
            (a.liveExamSessionId || undefined) === (poll.liveExamSessionId || undefined),
        );
        if (!existing) {
          db.telegramQuizAnswers.push({
            id: uid('qans'),
            examinationId: poll.examinationId,
            liveExamSessionId: poll.liveExamSessionId,
            telegramPollId: poll.telegramPollId,
            studentId: student.id,
            telegramUserId: String(pollAnswer.user.id),
            selectedOptionIndex: selectedIdx,
            isCorrect,
            answeredAt: new Date().toISOString(),
          });
          const saved = await store.saveNow();
          if (!saved.ok) {
            console.error('[Supabase poll_answer save failed]', {
              pollId: poll.telegramPollId,
              studentId: student.id,
              error: saved.error,
            });
          }
          onQuizAnswer?.({
            examinationId: poll.examinationId,
            liveExamSessionId: poll.liveExamSessionId,
            studentId: student.id,
            telegramPollId: poll.telegramPollId,
          });
        }
      }
    }
    return;
  }

  const callbackQuery = update.callback_query as
    | {
        id: string;
        from?: { id: number; first_name?: string; last_name?: string; username?: string };
        message?: { chat?: { id: number }; message_id?: number };
        data?: string;
      }
    | undefined;

  if (callbackQuery?.id && callbackQuery.from) {
    const student = upsertStudentFromTelegram(callbackQuery.from);
    const action = (callbackQuery.data || 'menu') as string;
    const chatId = callbackQuery.message?.chat?.id ?? student.telegramId;

    if (action.startsWith('receipt_pay:')) {
      const orderId = action.slice('receipt_pay:'.length).trim();
      const order = db.payments.find((p) => p.id === orderId && p.studentId === student.id);
      if (!order) {
        await answerCallbackQuery(callbackQuery.id, 'Receipt not found for your account.');
        return;
      }
      await answerCallbackQuery(callbackQuery.id, 'Preparing your official PDF receipt...');
      try {
        const course = db.courses.find((c) => c.id === order.courseId) || {
          id: order.courseId,
          name: 'Course',
          validityDays: 180,
        };
        const enr = db.enrollments.find((e) => e.studentId === student.id && e.courseId === order.courseId);
        const comm = db.communities.find((c) => c.courseId === order.courseId && c.isEnabled);
        const receiptInput = buildEnrollmentReceiptPdfInput({
          settings: db.settings,
          student,
          course,
          enrollment: enr,
          payment: order,
          community: comm,
          enrollmentSourceOverride: 'isFree' in course && course.isFree ? 'free' : 'payment',
          paymentStatusOverride: order.status,
        });
        const pdfBuffer = await generateEnrollmentReceiptPdfBuffer(receiptInput);
        await sendTelegramDocument({
          chatId,
          buffer: pdfBuffer,
          filename: `${receiptInput.receiptNumber}_Receipt.pdf`,
          caption: buildTelegramReceiptCaption(receiptInput),
        });
      } catch {
        // Non-fatal PDF delivery failure
      }
      return;
    }

    if (action.startsWith('receipt_enr:')) {
      const enrollmentId = action.slice('receipt_enr:'.length).trim();
      const enr = db.enrollments.find((e) => e.id === enrollmentId && e.studentId === student.id);
      if (!enr) {
        await answerCallbackQuery(callbackQuery.id, 'Enrollment receipt not found.');
        return;
      }
      await answerCallbackQuery(callbackQuery.id, 'Preparing your official PDF receipt...');
      try {
        const course = db.courses.find((c) => c.id === enr.courseId) || {
          id: enr.courseId,
          name: 'Course',
          validityDays: 180,
        };
        const order = enr.paymentOrderId
          ? db.payments.find((p) => p.id === enr.paymentOrderId && p.studentId === student.id)
          : undefined;
        const comm = db.communities.find((c) => c.courseId === enr.courseId && c.isEnabled);
        const receiptInput = buildEnrollmentReceiptPdfInput({
          settings: db.settings,
          student,
          course,
          enrollment: enr,
          payment: order,
          community: comm,
          enrollmentSourceOverride: enr.source,
          paymentStatusOverride:
            enr.source === 'free'
              ? 'FREE ENROLLMENT'
              : enr.source === 'admin_grant'
                ? 'ADMIN GRANTED'
                : order?.status || 'ACTIVE',
          issuedAtOverride: order?.verifiedAt || enr.grantedAt,
        });
        const pdfBuffer = await generateEnrollmentReceiptPdfBuffer(receiptInput);
        await sendTelegramDocument({
          chatId,
          buffer: pdfBuffer,
          filename: `${receiptInput.receiptNumber}_Receipt.pdf`,
          caption: buildTelegramReceiptCaption(receiptInput),
        });
      } catch {
        // Non-fatal PDF delivery failure
      }
      return;
    }

    await answerCallbackQuery(callbackQuery.id);
    if (callbackQuery.message?.chat?.id) {
      const section: 'menu' | 'home' | 'my_courses' | 'support' | 'profile' =
        action === 'home' || action === 'my_courses' || action === 'support' || action === 'profile'
          ? action
          : 'menu';
      const card = buildStudentMenuCard({
        studentId: student.id,
        studentName: student.name,
        telegramUsername: student.telegramUsername,
        telegramId: student.telegramId,
        baseUrl,
        section,
      });
      const edited = callbackQuery.message.message_id
        ? await editTelegramMessageText(
            callbackQuery.message.chat.id,
            callbackQuery.message.message_id,
            card.html,
            card.replyMarkup as unknown as Record<string, unknown>,
          )
        : false;
      if (!edited) {
        await sendTelegramMessage(
          callbackQuery.message.chat.id,
          card.html,
          card.replyMarkup as unknown as Record<string, unknown>,
        );
      }
    }
    return;
  }

  const message = update.message as
    | {
        text?: string;
        chat?: { id: number; type?: string };
        from?: { id: number; first_name?: string; last_name?: string; username?: string };
        new_chat_members?: Array<{ id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean }>;
        left_chat_member?: { id: number; is_bot?: boolean };
      }
    | undefined;

  if (message?.chat?.id && Array.isArray(message.new_chat_members) && message.new_chat_members.length > 0) {
    for (const joinedUser of message.new_chat_members) {
      await syncJoinedCommunityMember({
        chatId: message.chat.id,
        user: joinedUser,
        onMembershipUpdate,
      });
    }
    return;
  }

  if (message?.chat?.id && message.left_chat_member) {
    await syncLeftCommunityMember({
      chatId: message.chat.id,
      user: message.left_chat_member,
      onMembershipUpdate,
    });
    return;
  }

  if (!message?.from || !message.chat) return;
  const student = upsertStudentFromTelegram(message.from);
  const text = (message.text || '').trim();

  // Only respond to slash commands in private chat (ignore normal chat or commands in other contexts cleanly)
  if (message.chat.type && message.chat.type !== 'private') return;

  if (text.startsWith('/start') || text.startsWith('/menu')) {
    const card = buildStudentMenuCard({
      studentId: student.id,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      baseUrl,
      section: 'menu',
    });
    await sendTelegramMessage(
      message.chat.id,
      card.html,
      card.replyMarkup as unknown as Record<string, unknown>,
    );
  } else if (text.startsWith('/mycourses')) {
    const card = buildStudentMenuCard({
      studentId: student.id,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      baseUrl,
      section: 'my_courses',
    });
    await sendTelegramMessage(
      message.chat.id,
      card.html,
      card.replyMarkup as unknown as Record<string, unknown>,
    );
  } else if (text.startsWith('/courses')) {
    const card = buildStudentMenuCard({
      studentId: student.id,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      baseUrl,
      section: 'home',
    });
    await sendTelegramMessage(
      message.chat.id,
      card.html,
      card.replyMarkup as unknown as Record<string, unknown>,
    );
  } else if (text.startsWith('/profile')) {
    const card = buildStudentMenuCard({
      studentId: student.id,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      baseUrl,
      section: 'profile',
    });
    await sendTelegramMessage(
      message.chat.id,
      card.html,
      card.replyMarkup as unknown as Record<string, unknown>,
    );
  } else if (text.startsWith('/help')) {
    const card = buildStudentMenuCard({
      studentId: student.id,
      studentName: student.name,
      telegramUsername: student.telegramUsername,
      telegramId: student.telegramId,
      baseUrl,
      section: 'support',
    });
    await sendTelegramMessage(
      message.chat.id,
      card.html,
      card.replyMarkup as unknown as Record<string, unknown>,
    );
  }
}

export async function registerTelegramWebhook(
  baseUrlInput: string,
): Promise<{
  ok: boolean;
  webhookUrl: string;
  miniAppUrl: string;
  menuButtonUpdated: boolean;
  detail?: string;
}> {
  const token = getBotToken();
  const baseUrl = normalizeBaseUrl(baseUrlInput);
  if (!baseUrl || !baseUrl.startsWith('https://')) {
    return {
      ok: false,
      webhookUrl: '',
      miniAppUrl: '',
      menuButtonUpdated: false,
      detail: 'A valid public https:// URL is required for Telegram webhooks.',
    };
  }
  const webhookUrl = `${baseUrl}/api/telegram/webhook`;
  const miniAppUrl = `${baseUrl}/miniapp`;
  if (!token) {
    return {
      ok: false,
      webhookUrl,
      miniAppUrl,
      menuButtonUpdated: false,
      detail: 'TELEGRAM_BOT_TOKEN is not configured on the server yet.',
    };
  }

  try {
    const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined;
    const webhookRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        ...(secretToken ? { secret_token: secretToken } : {}),
        allowed_updates: ['message', 'callback_query', 'poll_answer', 'chat_member', 'my_chat_member'],
      }),
    });
    const webhookData = (await webhookRes.json()) as { ok: boolean; description?: string };
    if (!webhookData.ok) {
      return {
        ok: false,
        webhookUrl,
        miniAppUrl,
        menuButtonUpdated: false,
        detail: webhookData.description || 'Telegram setWebhook failed.',
      };
    }

    let menuButtonUpdated = false;
    commandsSynced = false;
    await syncTelegramBotCommands();
    if (isPublicMiniAppUrl(baseUrl)) {
      try {
        const brandLabel = (store.read().settings.platformName || 'Portal').slice(0, 24);
        const menuRes = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            menu_button: {
              type: 'web_app',
              text: `Open ${brandLabel}`.slice(0, 32),
              web_app: { url: miniAppUrl },
            },
          }),
        });
        const menuData = (await menuRes.json()) as { ok: boolean };
        menuButtonUpdated = Boolean(menuData.ok);
      } catch {
        menuButtonUpdated = false;
      }
    }

    return {
      ok: true,
      webhookUrl,
      miniAppUrl,
      menuButtonUpdated,
      detail: 'Webhook registered with Telegram.',
    };
  } catch (err) {
    return {
      ok: false,
      webhookUrl,
      miniAppUrl,
      menuButtonUpdated: false,
      detail: err instanceof Error ? err.message : 'Network error contacting Telegram API.',
    };
  }
}

export async function fetchTelegramWebhookInfo(): Promise<{
  ok: boolean;
  configured: boolean;
  url?: string;
  pendingUpdateCount?: number;
  allowedUpdates?: string[];
  lastErrorMessage?: string;
  lastErrorDate?: number;
  detail?: string;
}> {
  const token = getBotToken();
  if (!token) {
    return { ok: false, configured: false, detail: 'TELEGRAM_BOT_TOKEN is not configured.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    const data = (await res.json()) as {
      ok: boolean;
      description?: string;
      result?: {
        url?: string;
        pending_update_count?: number;
        allowed_updates?: string[];
        last_error_message?: string;
        last_error_date?: number;
      };
    };
    if (!data.ok || !data.result) {
      return { ok: false, configured: true, detail: data.description || 'Unable to fetch webhook info.' };
    }
    return {
      ok: true,
      configured: true,
      url: data.result.url || '',
      pendingUpdateCount: data.result.pending_update_count ?? 0,
      allowedUpdates: data.result.allowed_updates || [],
      lastErrorMessage: data.result.last_error_message,
      lastErrorDate: data.result.last_error_date,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      detail: err instanceof Error ? err.message : 'Network error contacting Telegram API.',
    };
  }
}

export async function getBotStatus(requestOrigin?: string): Promise<{
  configured: boolean;
  webhookSecretConfigured: boolean;
  username: string;
  baseUrl: string;
  webhookUrl: string;
  miniAppUrl: string;
  isPublicUrl: boolean;
}> {
  const db = store.read();
  const baseUrl = resolveBaseUrl(requestOrigin);
  return {
    configured: isTelegramConfigured(),
    webhookSecretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
    username: db.settings.telegramBotUsername,
    baseUrl,
    webhookUrl: baseUrl ? `${baseUrl}/api/telegram/webhook` : '/api/telegram/webhook',
    miniAppUrl: baseUrl ? `${baseUrl}/miniapp` : '/miniapp',
    isPublicUrl: isPublicMiniAppUrl(baseUrl),
  };
}

// ---- Resilient Telegram Update Transport (Public Webhook OR Built-in getUpdates Long Polling) ----
const ALLOWED_BOT_UPDATES = ['message', 'callback_query', 'poll_answer', 'chat_member', 'my_chat_member'] as const;

export interface TelegramTransportStatus {
  mode: 'webhook' | 'polling' | 'idle' | 'error';
  detail: string;
  pollAnswersReceived: number;
  lastUpdateAt?: string;
  lastPollAnswerAt?: string;
  lastError?: string;
}

const transportState: TelegramTransportStatus = {
  mode: 'idle',
  detail: 'Not started yet.',
  pollAnswersReceived: 0,
};

let pollerAbort: AbortController | null = null;
let pollerRunning = false;
let pollerOffset = 0;
let savedQuizCb: ((payload: { examinationId: string; liveExamSessionId?: string; studentId: string; telegramPollId: string }) => void) | undefined;
let savedMemCb: ((payload: { communityId: string; studentId: string; courseId: string; status: string }) => void) | undefined;

function recordPollAnswerReceived() {
  transportState.pollAnswersReceived += 1;
  transportState.lastPollAnswerAt = new Date().toISOString();
}

export function markTelegramWebhookHit() {
  transportState.lastUpdateAt = new Date().toISOString();
}

export function getTelegramTransportStatus(): TelegramTransportStatus {
  return { ...transportState };
}

async function isPublicWebhookReachable(baseUrl: string): Promise<{ reachable: boolean; reason?: string }> {
  if (!baseUrl || !baseUrl.startsWith('https://')) {
    return { reachable: false, reason: 'No public HTTPS base URL configured.' };
  }
  if (/^https:\/\/(localhost|127\.0\.0\.1)/i.test(baseUrl)) {
    return { reachable: false, reason: 'Localhost URL is not reachable by Telegram servers.' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (res.status === 200) {
      const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      if (json?.ok) return { reachable: true };
    }
    return {
      reachable: false,
      reason: `Preview URL returned HTTP ${res.status} to external unauthenticated requests (e.g. AI Studio dev gate).`,
    };
  } catch (err) {
    return {
      reachable: false,
      reason: err instanceof Error ? err.message : 'External reachability check failed.',
    };
  }
}

export function stopTelegramPoller(): void {
  pollerAbort?.abort();
  pollerAbort = null;
  pollerRunning = false;
}

async function runTelegramPollingLoop(ac: AbortController): Promise<void> {
  pollerRunning = true;
  while (!ac.signal.aborted) {
    const token = getBotToken();
    if (!token) {
      transportState.mode = 'idle';
      transportState.detail = 'TELEGRAM_BOT_TOKEN is not configured.';
      break;
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offset: pollerOffset,
          timeout: 20,
          allowed_updates: [...ALLOWED_BOT_UPDATES],
        }),
        signal: ac.signal,
      });
      const data = (await res.json()) as {
        ok: boolean;
        description?: string;
        result?: Array<{ update_id: number } & Record<string, unknown>>;
      };

      if (!data.ok) {
        transportState.lastError = data.description || 'getUpdates returned an error.';
        if (/webhook is active/i.test(transportState.lastError)) {
          await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ drop_pending_updates: false }),
          }).catch(() => {});
        }
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }

      transportState.lastError = undefined;
      for (const upd of data.result || []) {
        if (typeof upd.update_id === 'number') {
          pollerOffset = Math.max(pollerOffset, upd.update_id + 1);
        }
        transportState.lastUpdateAt = new Date().toISOString();
        try {
          await handleTelegramWebhookUpdate(upd, undefined, savedQuizCb, savedMemCb);
        } catch (err) {
          console.error('[Telegram poller update error]', err);
        }
      }
    } catch (err) {
      if (ac.signal.aborted) break;
      transportState.lastError = err instanceof Error ? err.message : 'Network error polling Telegram.';
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  pollerRunning = false;
}

export async function ensureTelegramUpdateTransport(options?: {
  onQuizAnswer?: (payload: { examinationId: string; liveExamSessionId?: string; studentId: string; telegramPollId: string }) => void;
  onMembershipUpdate?: (payload: { communityId: string; studentId: string; courseId: string; status: string }) => void;
  preferPolling?: boolean;
}): Promise<TelegramTransportStatus> {
  if (options?.onQuizAnswer) savedQuizCb = options.onQuizAnswer;
  if (options?.onMembershipUpdate) savedMemCb = options.onMembershipUpdate;

  const token = getBotToken();
  if (!token) {
    stopTelegramPoller();
    transportState.mode = 'idle';
    transportState.detail = 'TELEGRAM_BOT_TOKEN is not configured.';
    return getTelegramTransportStatus();
  }

  const baseUrl = resolveBaseUrl();
  const reachability = options?.preferPolling
    ? { reachable: false, reason: 'Direct bot polling requested.' }
    : await isPublicWebhookReachable(baseUrl);

  if (reachability.reachable) {
    const info = await fetchTelegramWebhookInfo();
    const expectedUrl = `${baseUrl}/api/telegram/webhook`;
    const needsRegister =
      !info.ok ||
      info.url !== expectedUrl ||
      !info.allowedUpdates?.includes('poll_answer') ||
      Boolean(info.lastErrorMessage);

    if (needsRegister) {
      const reg = await registerTelegramWebhook(baseUrl);
      if (reg.ok) {
        stopTelegramPoller();
        transportState.mode = 'webhook';
        transportState.detail = `Webhook active at ${expectedUrl} (including poll_answer).`;
        transportState.lastError = undefined;
        return getTelegramTransportStatus();
      }
    } else {
      stopTelegramPoller();
      transportState.mode = 'webhook';
      transportState.detail = `Webhook active at ${expectedUrl} (including poll_answer).`;
      transportState.lastError = undefined;
      return getTelegramTransportStatus();
    }
  }

  // Webhook URL is not publicly reachable (e.g. AI Studio ais-dev 302 gate or localhost):
  // Switch cleanly to Telegram Bot API getUpdates long-polling WITHOUT dropping queued updates!
  if (!pollerRunning) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/deleteWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drop_pending_updates: false }),
      });
    } catch {
      // Ignore transient network errors; polling loop retries automatically
    }
    await syncTelegramBotCommands();
    if (!isPublicMiniAppUrl(baseUrl)) {
      // Clear any stale web_app menu button pointing at a private ais-dev URL behind Google Sign-In
      await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menu_button: { type: 'commands' } }),
      }).catch(() => {});
    }
    stopTelegramPoller();
    const ac = new AbortController();
    pollerAbort = ac;
    transportState.mode = 'polling';
    transportState.detail = `Live bot polling active (${reachability.reason || 'collecting poll_answer & group updates directly'}).`;
    transportState.lastError = undefined;
    void runTelegramPollingLoop(ac);
  }

  return getTelegramTransportStatus();
}

