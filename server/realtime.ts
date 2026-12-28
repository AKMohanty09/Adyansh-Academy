import crypto from 'node:crypto';
import { appCache } from './cache.ts';

export type RealtimeBroadcaster = (
  event: string,
  payload?: unknown,
  options?: { skipRelay?: boolean },
) => void;

interface RelayEnvelope {
  id: string;
  origin: string;
  event: string;
  payload: unknown;
  at: string;
}

const RELAY_CHANNEL_KEY = 'ws:relay';
const RELAY_POLL_INTERVAL_MS = 1_500;
const MAX_SEEN_EVENT_IDS = 500;

const instanceId = `inst_${crypto.randomBytes(6).toString('hex')}`;
const seenEventIds = new Set<string>();
const seenOrder: string[] = [];

let broadcaster: RealtimeBroadcaster | null = null;
let relayTimer: ReturnType<typeof setInterval> | null = null;

function rememberEventId(id: string): boolean {
  if (seenEventIds.has(id)) return false;
  seenEventIds.add(id);
  seenOrder.push(id);
  if (seenOrder.length > MAX_SEEN_EVENT_IDS) {
    const oldest = seenOrder.shift();
    if (oldest) seenEventIds.delete(oldest);
  }
  return true;
}

export function getRealtimeInstanceId(): string {
  return instanceId;
}

export function registerRealtimeBroadcaster(fn: RealtimeBroadcaster | null): void {
  broadcaster = fn;
}

/**
 * Publishes an event envelope to Redis so peer server instances can fan it out
 * to their locally connected WebSocket clients. Non-blocking and safe when Redis is absent.
 */
export function publishRealtimeRelay(event: string, payload: unknown = {}): void {
  if (!appCache.isRedisConfigured()) return;
  const envelope: RelayEnvelope = {
    id: `${instanceId}:${Date.now().toString(36)}:${crypto.randomBytes(3).toString('hex')}`,
    origin: instanceId,
    event,
    payload,
    at: new Date().toISOString(),
  };
  rememberEventId(envelope.id);
  void appCache.publishRelayEvent(RELAY_CHANNEL_KEY, JSON.stringify(envelope), 200);
}

export function emitRealtimeEvent(event: string, payload: unknown = {}): void {
  if (broadcaster) {
    try {
      broadcaster(event, payload, { skipRelay: true });
    } catch {
      // Non-fatal: never break API handlers if a client socket misbehaves
    }
  }
  publishRealtimeRelay(event, payload);
}

/**
 * Polls the capped Redis relay list so WebSocket broadcasts published by other
 * horizontally scaled instances reach clients connected to this process.
 */
export function startRealtimeRelay(onRemoteEvent?: RealtimeBroadcaster): void {
  if (relayTimer) return;
  if (!appCache.isRedisConfigured()) return;
  const target = onRemoteEvent ?? broadcaster;
  if (!target) return;

  let inFlight = false;
  relayTimer = setInterval(() => {
    if (inFlight) return;
    inFlight = true;
    void appCache
      .readRelayEvents(RELAY_CHANNEL_KEY, 40)
      .then((rawItems) => {
        // Items are stored newest-first via LPUSH; replay oldest-first
        for (let i = rawItems.length - 1; i >= 0; i -= 1) {
          try {
            const env = JSON.parse(rawItems[i]) as Partial<RelayEnvelope>;
            if (!env?.id || !env?.event || env.origin === instanceId) continue;
            if (!rememberEventId(env.id)) continue;
            target(env.event, env.payload ?? {}, { skipRelay: true });
          } catch {
            // Skip malformed relay payloads
          }
        }
      })
      .catch(() => {
        // Ignore transient Redis polling failures
      })
      .finally(() => {
        inFlight = false;
      });
  }, RELAY_POLL_INTERVAL_MS);
  relayTimer.unref();
}

export function stopRealtimeRelay(): void {
  if (relayTimer) {
    clearInterval(relayTimer);
    relayTimer = null;
  }
}
