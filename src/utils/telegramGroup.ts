import type { TelegramBotPermissions, TelegramCommunity } from '../shared/types.ts';

export const TELEGRAM_ADMIN_DEEP_LINK_RIGHTS =
  'change_info+delete_messages+restrict_members+invite_users+pin_messages+manage_chat';

/**
 * Build a Telegram deep link that lets an admin pick or create a group and
 * add the bot with all required admin permissions in one tap.
 * Note: Telegram's HTTP Bot API does not allow bots to create groups without user tap.
 */
export function buildTelegramAddBotToGroupUrl(
  botUsername?: string | null,
  startGroupPayload?: string,
): string {
  const cleanUser = (botUsername || '').trim().replace(/^@+/, '');
  if (!/^[A-Za-z0-9_]{3,64}$/.test(cleanUser)) return '';
  const safePayload = (startGroupPayload || 'course')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 64) || 'course';
  return `https://t.me/${cleanUser}?startgroup=${encodeURIComponent(safePayload)}&admin=${TELEGRAM_ADMIN_DEEP_LINK_RIGHTS}`;
}

export function normalizeTelegramGroupId(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^-?\d{5,20}$/.test(trimmed)) return trimmed;
  if (/^@[A-Za-z0-9_]{4,64}$/.test(trimmed)) return trimmed;
  return '';
}

export function clampInviteExpiryHours(hours?: number | null): number {
  const n = Number(hours);
  if (!Number.isFinite(n)) return 24;
  return Math.min(168, Math.max(1, Math.round(n)));
}

export function computeInviteExpiryUnix(hours: number, nowMs: number = Date.now()): number {
  const safeHours = clampInviteExpiryHours(hours);
  return Math.floor(nowMs / 1000) + safeHours * 3600;
}

export function countGrantedBotPermissions(perms?: TelegramBotPermissions): number {
  if (!perms) return 0;
  return [
    perms.canChangeInfo,
    perms.canDeleteMessages,
    perms.canRestrictMembers,
    perms.canInviteUsers,
    perms.canPinMessages,
    perms.canManageChat,
  ].filter(Boolean).length;
}

export function shouldAutoRejectUnenrolledJoiner(params: {
  community: Pick<TelegramCommunity, 'strictEnrollmentGuard' | 'isEnabled'>;
  hasActiveEnrollment: boolean;
  isBot: boolean;
  isAdminOrCreator?: boolean;
}): boolean {
  if (params.isBot) return false;
  if (params.isAdminOrCreator) return false;
  if (!params.community.isEnabled) return false;
  if (!params.community.strictEnrollmentGuard) return false;
  return !params.hasActiveEnrollment;
}

export function resolveCommunitySetupStatus(
  comm: Pick<TelegramCommunity, 'telegramGroupId' | 'botIsAdmin' | 'lastError' | 'setupStatus'>,
): 'pending_bot_add' | 'connected' | 'error' {
  if (!comm.telegramGroupId || !comm.telegramGroupId.trim()) return 'pending_bot_add';
  if (comm.setupStatus === 'pending_bot_add') return 'pending_bot_add';
  if (comm.lastError && !comm.botIsAdmin) return 'error';
  return comm.botIsAdmin ? 'connected' : 'pending_bot_add';
}
