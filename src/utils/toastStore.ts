export type ToastVariant = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  id?: string;
  title?: string;
  description?: string;
  durationMs?: number;
  action?: ToastAction;
  cancel?: ToastAction;
  dismissible?: boolean;
  dedupeKey?: string;
  nowMs?: number;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title?: string;
  message: string;
  description?: string;
  durationMs: number;
  remainingMs: number;
  paused: boolean;
  exiting: boolean;
  count: number;
  action?: ToastAction;
  cancel?: ToastAction;
  dismissible: boolean;
  dedupeKey?: string;
  createdAt: number;
  timerStartedAt: number | null;
}

export interface ToastPromiseMessages<T> {
  loading: string;
  success: string | ((value: T) => string);
  error: string | ((err: unknown) => string);
  description?: string;
}

type ToastListener = (items: ToastItem[]) => void;

const DEFAULT_DURATIONS: Record<ToastVariant, number> = {
  success: 4000,
  info: 4200,
  warning: 5200,
  error: 6200,
  loading: 0, // Persistent until updated or dismissed
};

const MAX_TOASTS = 5;
const DEDUPE_WINDOW_MS = 2200;
const EXIT_ANIMATION_MS = 210;

let nextSeq = 1;
let toasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();
const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>();
const exitTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  const snapshot = [...toasts];
  listeners.forEach((listener) => listener(snapshot));
}

function clearItemTimer(id: string) {
  const t = dismissTimers.get(id);
  if (t) {
    clearTimeout(t);
    dismissTimers.delete(id);
  }
}

function clearExitTimer(id: string) {
  const t = exitTimers.get(id);
  if (t) {
    clearTimeout(t);
    exitTimers.delete(id);
  }
}

function scheduleAutoDismiss(item: ToastItem, delayMs?: number) {
  clearItemTimer(item.id);
  if (item.exiting) return;
  const effectiveDelay = delayMs ?? item.remainingMs;
  if (effectiveDelay <= 0 || item.durationMs <= 0) return;
  const t = setTimeout(() => {
    dismissToast(item.id);
  }, effectiveDelay);
  dismissTimers.set(item.id, t);
}

export function pushToast(
  variant: ToastVariant,
  rawMessage: string,
  options?: ToastOptions,
): ToastItem | null {
  const message = String(rawMessage || '').trim();
  const title = options?.title ? String(options.title).trim() : undefined;
  const description = options?.description ? String(options.description).trim() : undefined;
  if (!message && !title) return null;

  const now = options?.nowMs ?? Date.now();
  const durationMs = options?.durationMs ?? DEFAULT_DURATIONS[variant];
  const dismissible = options?.dismissible ?? true;

  // Explicit ID allows smooth in-place replacement (e.g. loading -> success)
  if (options?.id) {
    const existingById = toasts.find((t) => t.id === options.id);
    if (existingById) {
      clearExitTimer(existingById.id);
      const updated: ToastItem = {
        ...existingById,
        variant,
        title,
        message,
        description,
        durationMs,
        remainingMs: durationMs,
        paused: false,
        exiting: false,
        action: options.action,
        cancel: options.cancel,
        dismissible,
        dedupeKey: options.dedupeKey,
        createdAt: now,
        timerStartedAt: durationMs > 0 ? now : null,
      };
      toasts = toasts.map((t) => (t.id === existingById.id ? updated : t));
      scheduleAutoDismiss(updated, durationMs);
      emit();
      return updated;
    }
  }

  // Deduplicate identical messages fired back-to-back and increment repeat counter
  const matchKey = options?.dedupeKey;
  const existing = toasts.find((t) => {
    if (t.exiting) return false;
    if (now - t.createdAt > DEDUPE_WINDOW_MS) return false;
    if (matchKey) return t.dedupeKey === matchKey && t.variant === variant;
    return t.variant === variant && t.message === message && t.title === title;
  });

  if (existing) {
    const refreshed: ToastItem = {
      ...existing,
      message,
      description: description ?? existing.description,
      action: options?.action ?? existing.action,
      cancel: options?.cancel ?? existing.cancel,
      count: existing.count + 1,
      durationMs,
      remainingMs: durationMs,
      paused: false,
      createdAt: now,
      timerStartedAt: durationMs > 0 ? now : null,
    };
    toasts = toasts.map((t) => (t.id === existing.id ? refreshed : t));
    scheduleAutoDismiss(refreshed, durationMs);
    emit();
    return refreshed;
  }

  const item: ToastItem = {
    id: options?.id || `toast-${nextSeq++}`,
    variant,
    title,
    message,
    description,
    durationMs,
    remainingMs: durationMs,
    paused: false,
    exiting: false,
    count: 1,
    action: options?.action,
    cancel: options?.cancel,
    dismissible,
    dedupeKey: options?.dedupeKey,
    createdAt: now,
    timerStartedAt: durationMs > 0 ? now : null,
  };

  // Newest at the end of array; UI renders newest on top
  const nextList = [...toasts, item];
  while (nextList.length > MAX_TOASTS) {
    const dropped = nextList.shift();
    if (dropped) {
      clearItemTimer(dropped.id);
      clearExitTimer(dropped.id);
    }
  }
  toasts = nextList;
  scheduleAutoDismiss(item, durationMs);
  emit();
  return item;
}

export function updateToast(
  id: string,
  patch: Partial<Pick<ToastItem, 'variant' | 'title' | 'message' | 'description' | 'durationMs' | 'action' | 'cancel' | 'dismissible'>>,
): ToastItem | null {
  const existing = toasts.find((t) => t.id === id);
  if (!existing) return null;
  const nextVariant = patch.variant ?? existing.variant;
  const nextDuration = patch.durationMs ?? DEFAULT_DURATIONS[nextVariant];
  const now = Date.now();
  const updated: ToastItem = {
    ...existing,
    ...patch,
    variant: nextVariant,
    durationMs: nextDuration,
    remainingMs: nextDuration,
    paused: false,
    exiting: false,
    createdAt: now,
    timerStartedAt: nextDuration > 0 ? now : null,
  };
  clearExitTimer(id);
  toasts = toasts.map((t) => (t.id === id ? updated : t));
  scheduleAutoDismiss(updated, nextDuration);
  emit();
  return updated;
}

export function pauseToastTimer(id: string, nowMs = Date.now()): void {
  const item = toasts.find((t) => t.id === id);
  if (!item || item.paused || item.exiting || item.durationMs <= 0) return;
  clearItemTimer(id);
  const elapsed = item.timerStartedAt !== null ? Math.max(0, nowMs - item.timerStartedAt) : 0;
  const remainingMs = Math.max(0, item.remainingMs - elapsed);
  toasts = toasts.map((t) =>
    t.id === id ? { ...t, paused: true, remainingMs, timerStartedAt: null } : t,
  );
  emit();
}

export function resumeToastTimer(id: string, nowMs = Date.now()): void {
  const item = toasts.find((t) => t.id === id);
  if (!item || !item.paused || item.exiting || item.durationMs <= 0) return;
  const remainingMs = Math.max(600, item.remainingMs);
  const updated: ToastItem = {
    ...item,
    paused: false,
    remainingMs,
    timerStartedAt: nowMs,
  };
  toasts = toasts.map((t) => (t.id === id ? updated : t));
  scheduleAutoDismiss(updated, remainingMs);
  emit();
}

export function pauseAllToasts(): void {
  const now = Date.now();
  toasts.forEach((t) => pauseToastTimer(t.id, now));
}

export function resumeAllToasts(): void {
  const now = Date.now();
  toasts.forEach((t) => resumeToastTimer(t.id, now));
}

export function dismissToast(id: string, immediate = false): void {
  const existing = toasts.find((t) => t.id === id);
  if (!existing) return;
  clearItemTimer(id);

  if (immediate || typeof window === 'undefined') {
    clearExitTimer(id);
    toasts = toasts.filter((t) => t.id !== id);
    emit();
    return;
  }

  if (existing.exiting) return;
  toasts = toasts.map((t) => (t.id === id ? { ...t, exiting: true, paused: true } : t));
  emit();

  clearExitTimer(id);
  const t = setTimeout(() => {
    exitTimers.delete(id);
    toasts = toasts.filter((item) => item.id !== id);
    emit();
  }, EXIT_ANIMATION_MS);
  exitTimers.set(id, t);
}

export function clearToasts(): void {
  dismissTimers.forEach((timer) => clearTimeout(timer));
  dismissTimers.clear();
  exitTimers.forEach((timer) => clearTimeout(timer));
  exitTimers.clear();
  if (toasts.length > 0) {
    toasts = [];
    emit();
  }
}

export function getToasts(): ToastItem[] {
  return [...toasts];
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener([...toasts]);
  return () => {
    listeners.delete(listener);
  };
}

function normalizeArgs(
  arg1?: number | ToastOptions,
): ToastOptions | undefined {
  if (typeof arg1 === 'number') return { durationMs: arg1 };
  return arg1;
}

export const toast = {
  success: (message: string, opts?: number | ToastOptions) =>
    pushToast('success', message, normalizeArgs(opts)),
  error: (message: string, opts?: number | ToastOptions) =>
    pushToast('error', message, normalizeArgs(opts)),
  warning: (message: string, opts?: number | ToastOptions) =>
    pushToast('warning', message, normalizeArgs(opts)),
  info: (message: string, opts?: number | ToastOptions) =>
    pushToast('info', message, normalizeArgs(opts)),
  loading: (message: string, opts?: ToastOptions) =>
    pushToast('loading', message, { durationMs: 0, ...opts }),
  update: updateToast,
  dismiss: (id: string, immediate?: boolean) => dismissToast(id, immediate),
  clear: clearToasts,
  promise: async <T>(
    promise: Promise<T>,
    messages: ToastPromiseMessages<T>,
  ): Promise<T> => {
    const created = pushToast('loading', messages.loading, {
      description: messages.description,
      durationMs: 0,
      dismissible: false,
    });
    try {
      const value = await promise;
      const msg =
        typeof messages.success === 'function'
          ? messages.success(value)
          : messages.success;
      if (created) {
        updateToast(created.id, {
          variant: 'success',
          message: msg,
          dismissible: true,
        });
      }
      return value;
    } catch (err) {
      const msg =
        typeof messages.error === 'function'
          ? messages.error(err)
          : messages.error || (err instanceof Error ? err.message : 'Operation failed.');
      if (created) {
        updateToast(created.id, {
          variant: 'error',
          message: msg,
          dismissible: true,
        });
      }
      throw err;
    }
  },
};
