export type RealtimeBroadcaster = (event: string, payload?: unknown) => void;

let broadcaster: RealtimeBroadcaster | null = null;

export function registerRealtimeBroadcaster(fn: RealtimeBroadcaster | null): void {
  broadcaster = fn;
}

export function emitRealtimeEvent(event: string, payload: unknown = {}): void {
  if (!broadcaster) return;
  try {
    broadcaster(event, payload);
  } catch {
    // Non-fatal: never break API handlers if a client socket misbehaves
  }
}
