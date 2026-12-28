/**
 * Cloudflare Durable Object: ClassroomHub
 * Uses the WebSocket Hibernation API to support 5,000+ simultaneous viewers
 * for live classroom chat, polls, attendance counts, and global realtime events.
 *
 * Instances are addressed by name:
 * - "global"           -> platform-wide invalidation/sync events (/ws)
 * - "class:<classId>"  -> isolated live classroom room
 */

export class ClassroomHub {
  private readonly state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal HTTP broadcast endpoint invoked by Worker routes
    if (request.method === 'POST' && url.pathname === '/broadcast') {
      const payload = await request.text();
      const sockets = this.state.getWebSockets();
      let sent = 0;
      for (const ws of sockets) {
        try {
          ws.send(payload);
          sent += 1;
        } catch {
          try {
            ws.close(1011, 'Send failed');
          } catch {
            // ignore
          }
        }
      }
      return new Response(JSON.stringify({ ok: true, sent, listeners: sockets.length }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'GET' && url.pathname === '/stats') {
      return new Response(JSON.stringify({ connectedClients: this.state.getWebSockets().length }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // WebSocket upgrade using Hibernation API
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      const role = url.searchParams.get('role') || 'guest';
      this.state.acceptWebSocket(server, [role]);
      server.send(JSON.stringify({ event: 'connected', serverTimeMs: Date.now() }));
      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    try {
      const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
      const parsed = JSON.parse(raw) as { event?: string };
      if (parsed?.event === 'ping') {
        ws.send(JSON.stringify({ event: 'pong', serverTimeMs: Date.now() }));
      }
    } catch {
      // Ignore malformed client frames
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // ignore
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // ignore
    }
  }
}

export async function broadcastToHub(
  namespace: DurableObjectNamespace,
  roomName: string,
  event: string,
  payload: unknown = {},
): Promise<void> {
  const id = namespace.idFromName(roomName);
  const stub = namespace.get(id);
  const body = JSON.stringify({ event, payload, at: new Date().toISOString() });
  try {
    await stub.fetch('https://hub.internal/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  } catch {
    // Non-fatal: never fail API mutations if a realtime room is busy
  }
}
