import type { ScheduledGroupMessage } from '../src/shared/types.ts';

/**
 * Normalize a Telegram customer support bot handle or link into a safe https://t.me/... URL.
 * Returns empty string if empty or invalid.
 */
export function normalizeTelegramSupportUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_]+(\?.*)?$/i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  const handle = trimmed.replace(/^@+/, '');
  if (/^[A-Za-z0-9_]{4,64}$/.test(handle)) {
    return `https://t.me/${handle}`;
  }
  return '';
}

/**
 * Pure helper to determine which scheduled Telegram group posts are due right now.
 */
export function getDueScheduledMessages(
  messages: ScheduledGroupMessage[],
  nowMs: number = Date.now(),
): ScheduledGroupMessage[] {
  return messages.filter((msg) => {
    if (msg.status !== 'pending') return false;
    const dueMs = new Date(msg.scheduledAt).getTime();
    if (!Number.isFinite(dueMs)) return false;
    return dueMs <= nowMs;
  });
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let schedulerRunning = false;

export interface GroupSchedulerDeps {
  listMessages: () => ScheduledGroupMessage[];
  sendMessage: (
    chatId: string,
    text: string,
    imageUrl?: string,
    options?: { protectContent?: boolean; pinMessage?: boolean },
  ) => Promise<{ ok: boolean; detail?: string }>;
  onStatusChange: () => Promise<void>;
  onBroadcast?: (event: string, payload?: unknown) => void;
}

export async function runScheduledGroupMessagesTick(deps: GroupSchedulerDeps): Promise<number> {
  if (schedulerRunning) return 0;
  schedulerRunning = true;
  let processed = 0;
  try {
    const due = getDueScheduledMessages(deps.listMessages());
    if (due.length === 0) return 0;

    for (const msg of due) {
      try {
        const res = await deps.sendMessage(msg.chatId, msg.messageText, msg.imageUrl, {
          protectContent: msg.protectContent,
          pinMessage: msg.pinMessage,
        });
        if (res.ok) {
          msg.status = 'sent';
          msg.sentAt = new Date().toISOString();
          msg.error = undefined;
        } else {
          msg.status = 'failed';
          msg.error = res.detail || 'Telegram rejected the message.';
        }
      } catch (err) {
        msg.status = 'failed';
        msg.error = err instanceof Error ? err.message : 'Unexpected delivery error.';
      }
      processed += 1;
    }

    await deps.onStatusChange();
    deps.onBroadcast?.('scheduled_posts:updated', { processed });
    return processed;
  } finally {
    schedulerRunning = false;
  }
}

export function startGroupMessageScheduler(deps: GroupSchedulerDeps, intervalMs = 15_000): void {
  if (schedulerTimer) clearInterval(schedulerTimer);
  // Kick off one safe check shortly after startup, then poll regularly
  setTimeout(() => {
    void runScheduledGroupMessagesTick(deps);
  }, 4_000);
  schedulerTimer = setInterval(() => {
    void runScheduledGroupMessagesTick(deps);
  }, intervalMs);
}
