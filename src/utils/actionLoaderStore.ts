export interface ActionLoaderEntry {
  id: string;
  label: string;
  detail: string;
  blocking: boolean;
  startedAt: number;
}

export interface ActionLoaderSnapshot {
  entries: ActionLoaderEntry[];
  activeCount: number;
  current: ActionLoaderEntry | null;
}

export interface ActionLoaderOptions {
  detail?: string;
  blocking?: boolean;
}

type Listener = (snapshot: ActionLoaderSnapshot) => void;

let seq = 1;
let entries: ActionLoaderEntry[] = [];
const listeners = new Set<Listener>();

function buildSnapshot(): ActionLoaderSnapshot {
  return {
    entries: [...entries],
    activeCount: entries.length,
    current: entries.length > 0 ? entries[entries.length - 1] : null,
  };
}

function emit(): void {
  const snap = buildSnapshot();
  listeners.forEach((l) => l(snap));
}

export function startActionLoader(label: string, opts?: ActionLoaderOptions): string {
  const id = `act_${seq++}`;
  const entry: ActionLoaderEntry = {
    id,
    label: label.trim() || 'Processing',
    detail: opts?.detail?.trim() || 'Please wait a moment...',
    blocking: opts?.blocking ?? true,
    startedAt: Date.now(),
  };
  entries = [...entries, entry];
  emit();
  return id;
}

export function stopActionLoader(id: string): void {
  const next = entries.filter((e) => e.id !== id);
  if (next.length !== entries.length) {
    entries = next;
    emit();
  }
}

export function clearActionLoaders(): void {
  if (entries.length > 0) {
    entries = [];
    emit();
  }
}

export function subscribeActionLoader(listener: Listener): () => void {
  listeners.add(listener);
  listener(buildSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

export async function runWithActionLoader<T>(
  label: string,
  fn: () => Promise<T>,
  opts?: ActionLoaderOptions,
): Promise<T> {
  const id = startActionLoader(label, opts);
  try {
    return await fn();
  } finally {
    stopActionLoader(id);
  }
}

/**
 * Generates clear, user-friendly preloader labels automatically from API method & path.
 */
export function inferActionLabel(method: string, url: string): { label: string; detail: string } {
  const m = method.toUpperCase();
  const path = url.split('?')[0].toLowerCase();

  if (path.includes('/media/upload')) {
    return { label: 'Uploading image', detail: 'Optimizing and saving to database...' };
  }
  if (path.includes('/media/')) {
    return m === 'DELETE'
      ? { label: 'Deleting image', detail: 'Removing image from database...' }
      : { label: 'Updating image', detail: 'Please wait a moment...' };
  }
  if (path.includes('/courses')) {
    if (m === 'POST') return { label: 'Creating course', detail: 'Saving course details to database...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating course', detail: 'Applying your changes...' };
    if (m === 'DELETE') return { label: 'Deleting course', detail: 'Removing course and syncing...' };
  }
  if (path.includes('/subjects')) {
    if (m === 'POST') return { label: 'Adding subject', detail: 'Saving to course curriculum...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating subject', detail: 'Applying your changes...' };
    if (m === 'DELETE') return { label: 'Removing subject', detail: 'Updating curriculum structure...' };
  }
  if (path.includes('/chapters')) {
    if (m === 'POST') return { label: 'Adding chapter', detail: 'Saving to subject outline...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating chapter', detail: 'Applying your changes...' };
    if (m === 'DELETE') return { label: 'Removing chapter', detail: 'Updating subject outline...' };
  }
  if (path.includes('/mcq-sets')) {
    if (m === 'POST') return { label: 'Creating MCQ set', detail: 'Setting up practice questions...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating MCQ set', detail: 'Applying your changes...' };
    if (m === 'DELETE') return { label: 'Deleting MCQ set', detail: 'Updating chapter sets...' };
  }
  if (path.includes('/questions')) {
    if (m === 'POST') return { label: 'Saving questions', detail: 'Updating question bank...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating question', detail: 'Saving edits...' };
    if (m === 'DELETE') return { label: 'Deleting question', detail: 'Updating question bank...' };
  }
  if (path.includes('/coupons')) {
    if (m === 'POST') return { label: 'Creating coupon', detail: 'Saving discount rules...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating coupon', detail: 'Applying coupon changes...' };
    if (m === 'DELETE') return { label: 'Deleting coupon', detail: 'Removing discount code...' };
  }
  if (path.includes('/communities')) {
    if (path.includes('/messages') || path.includes('/broadcast')) {
      return { label: 'Sending message', detail: 'Delivering to Telegram group...' };
    }
    if (m === 'POST') return { label: 'Saving Telegram group', detail: 'Syncing group configuration...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating Telegram group', detail: 'Applying group settings...' };
    if (m === 'DELETE') return { label: 'Removing group', detail: 'Updating community records...' };
  }
  if (path.includes('/scheduled-posts')) {
    if (m === 'POST') return { label: 'Scheduling post', detail: 'Queueing Telegram broadcast...' };
    if (m === 'DELETE') return { label: 'Deleting scheduled post', detail: 'Removing from queue...' };
  }
  if (path.includes('/announcements')) {
    if (m === 'POST') return { label: 'Sending announcement', detail: 'Delivering to selected students...' };
    if (m === 'DELETE') return { label: 'Deleting announcement', detail: 'Updating broadcast history...' };
  }
  if (path.includes('/settings')) {
    return { label: 'Saving platform settings', detail: 'Updating branding & configuration...' };
  }
  if (path.includes('/profile/password')) {
    return { label: 'Updating password', detail: 'Securing account with Argon2id...' };
  }
  if (path.includes('/exams')) {
    if (m === 'POST') return { label: 'Saving live exam', detail: 'Updating exam schedule...' };
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating live exam', detail: 'Applying exam changes...' };
    if (m === 'DELETE') return { label: 'Deleting live exam', detail: 'Removing exam session...' };
  }
  if (path.includes('/payments') || path.includes('/checkout')) {
    if (path.includes('/create-order')) return { label: 'Preparing checkout', detail: 'Creating secure Razorpay order...' };
    if (path.includes('/verify-razorpay')) return { label: 'Verifying payment', detail: 'Confirming with Razorpay server...' };
    if (path.includes('/apply-coupon')) return { label: 'Applying coupon', detail: 'Recalculating order total...' };
    return { label: 'Processing payment', detail: 'Please do not close this page...' };
  }
  if (path.includes('/students')) {
    if (m === 'PATCH' || m === 'PUT') return { label: 'Updating student', detail: 'Saving student changes...' };
    if (m === 'DELETE') return { label: 'Removing student', detail: 'Updating student records...' };
    return { label: 'Saving student', detail: 'Syncing enrollment details...' };
  }
  if (path.includes('/support')) {
    return { label: 'Sending reply', detail: 'Updating support ticket...' };
  }
  if (path.includes('/telegram')) {
    return { label: 'Syncing Telegram', detail: 'Connecting with Telegram Bot API...' };
  }
  if (path.includes('/database')) {
    return { label: 'Connecting database', detail: 'Refreshing Cloudflare D1 / storage connection...' };
  }

  if (m === 'DELETE') return { label: 'Deleting item', detail: 'Please wait a moment...' };
  if (m === 'PATCH' || m === 'PUT') return { label: 'Saving changes', detail: 'Please wait a moment...' };
  return { label: 'Processing request', detail: 'Please wait a moment...' };
}

export const actionLoader = {
  start: startActionLoader,
  stop: stopActionLoader,
  clear: clearActionLoaders,
  wrap: runWithActionLoader,
  infer: inferActionLabel,
};
