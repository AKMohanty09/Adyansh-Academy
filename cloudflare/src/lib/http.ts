import type { Env } from '../types.ts';

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://checkout.razorpay.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https://*.cloudflarestream.com https://*.videodelivery.net",
    "frame-src 'self' https://*.cloudflarestream.com https://*.videodelivery.net https://challenges.cloudflare.com https://api.razorpay.com https://www.youtube.com https://player.vimeo.com https://drive.google.com",
    "connect-src 'self' wss: https://*.cloudflarestream.com https://*.videodelivery.net https://api.razorpay.com https://challenges.cloudflare.com",
  ].join('; '),
};

export function resolveCorsOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  const allowList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const reqUrl = new URL(request.url);
  if (origin === reqUrl.origin) return origin;
  if (allowList.includes(origin)) return origin;
  return null;
}

export function withSecurityHeaders(res: Response, request: Request, env: Env, requestId: string): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  headers.set('X-Request-Id', requestId);
  const corsOrigin = resolveCorsOrigin(request, env);
  if (corsOrigin) {
    headers.set('Access-Control-Allow-Origin', corsOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function errorResponse(message: string, status = 400, requestId?: string): Response {
  return jsonResponse(requestId ? { error: message, requestId } : { error: message }, status);
}

export async function parseJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes = 2_000_000,
): Promise<{ ok: true; data: T; raw: string } | { ok: false; response: Response }> {
  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, response: errorResponse('Request payload is too large.', 413) };
  }
  const raw = await request.text();
  if (raw.length > maxBytes) {
    return { ok: false, response: errorResponse('Request payload is too large.', 413) };
  }
  try {
    return { ok: true, data: JSON.parse(raw) as T, raw };
  } catch {
    return { ok: false, response: errorResponse('Malformed JSON request body.', 400) };
  }
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function buildSessionCookie(name: string, token: string, maxAgeSeconds: number, isHttps: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (maxAgeSeconds === 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function verifyCookieMutationOrigin(request: Request, env: Env): boolean {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (request.headers.get('X-Requested-With') === 'XMLHttpRequest') return true;
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  return resolveCorsOrigin(request, env) !== null;
}

export function getClientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown';
}

/**
 * KV-backed fixed-window rate limiter (fail-open if KV is temporarily unavailable).
 * Note: For strict high-concurrency limits on login, combine with D1 `login_attempts` lockout.
 */
export async function checkKvRateLimit(
  kv: KVNamespace,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const windowId = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `rl:${bucket}:${windowId}`;
  try {
    const raw = await kv.get(key);
    const current = raw ? Number(raw) : 0;
    if (current >= limit) {
      const retryAfterSeconds = Math.max(1, windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds));
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    await kv.put(key, String(current + 1), { expirationTtl: windowSeconds + 10 });
    return { allowed: true, remaining: Math.max(0, limit - current - 1), retryAfterSeconds: 0 };
  } catch {
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown>,
): void {
  const payload = JSON.stringify({ level, event, ...fields, at: new Date().toISOString() });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}
