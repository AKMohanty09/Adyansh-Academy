import { constantTimeEquals, verifyPassword } from './security.ts';
import type { AdminAccount } from '../src/shared/types.ts';

export const ADMIN_SESSION_COOKIE_NAME = 'adyansh_admin_session';
export const REMEMBER_ME_DAYS = 30;
export const REMEMBER_ME_MAX_AGE_SECONDS = REMEMBER_ME_DAYS * 24 * 60 * 60;
export const REMEMBER_ME_TTL_MINUTES = REMEMBER_ME_DAYS * 24 * 60;

export const DEFAULT_ADMIN_AVATAR_URL = '/src/assets/images/admin_avatar_1797940113430.jpg';

export interface MinimalRequestLike {
  secure?: boolean;
  protocol?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

function readHeader(headers: Record<string, string | string[] | undefined>, key: string): string {
  const raw = headers[key] ?? headers[key.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return typeof raw === 'string' ? raw : '';
}

export function isHttpsRequest(req: MinimalRequestLike): boolean {
  if (req.secure) return true;
  if (req.protocol === 'https') return true;
  const forwardedProto = readHeader(req.headers, 'x-forwarded-proto')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  const origin = readHeader(req.headers, 'origin').trim().toLowerCase();
  if (origin.startsWith('https://')) return true;
  const referer = readHeader(req.headers, 'referer').trim().toLowerCase();
  if (referer.startsWith('https://')) return true;
  return false;
}

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader || !name) return undefined;
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return undefined;
}

export function extractAdminTokenFromRequest(req: MinimalRequestLike): {
  token: string | undefined;
  viaCookie: boolean;
} {
  const auth = readHeader(req.headers, 'authorization').trim();
  if (auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) {
      return { token: bearer, viaCookie: false };
    }
  }
  const cookieHeader = readHeader(req.headers, 'cookie');
  const cookieToken = parseCookieHeader(cookieHeader, ADMIN_SESSION_COOKIE_NAME);
  return {
    token: cookieToken || undefined,
    viaCookie: Boolean(cookieToken),
  };
}

export function buildAdminSessionCookie(opts: {
  token?: string;
  rememberMe?: boolean;
  clear?: boolean;
  isHttps: boolean;
}): string {
  const parts: string[] = [
    `${ADMIN_SESSION_COOKIE_NAME}=${opts.clear ? '' : encodeURIComponent(opts.token || '')}`,
    'Path=/',
    'HttpOnly',
  ];

  if (opts.clear) {
    parts.push('Max-Age=0');
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  } else if (opts.rememberMe) {
    parts.push(`Max-Age=${REMEMBER_ME_MAX_AGE_SECONDS}`);
  }

  if (opts.isHttps) {
    parts.push('SameSite=None');
    parts.push('Secure');
    parts.push('Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  return parts.join('; ');
}

export function resolveSessionTtlMinutes(rememberMe: boolean, configuredMinutes?: number): number {
  if (rememberMe) return REMEMBER_ME_TTL_MINUTES;
  const fallback = Number(configuredMinutes) || 480;
  return Math.max(15, fallback);
}

export function verifyCookieMutationOrigin(req: MinimalRequestLike): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  // Custom non-simple header cannot be forged via HTML forms or cross-origin fetches without CORS
  const xRequestedWith = readHeader(req.headers, 'x-requested-with').trim();
  if (xRequestedWith !== 'XMLHttpRequest') {
    return false;
  }

  const origin = readHeader(req.headers, 'origin').trim();
  if (!origin) {
    return true;
  }

  const expectedHost = (
    readHeader(req.headers, 'x-forwarded-host').split(',')[0].trim() ||
    readHeader(req.headers, 'host').trim()
  ).toLowerCase();

  if (!expectedHost) return false;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

export interface ValidatedAdminIdentity {
  sub: string;
  name: string;
  email: string;
  role: string;
  avatarUrl: string;
}

export function validateAdminLoginCredentials(params: {
  email: string;
  password: string;
  envPass: string;
  envEmail?: string;
  storedAdmin: AdminAccount | null;
}): ValidatedAdminIdentity | null {
  const normalizedEmail = params.email.trim().toLowerCase();
  const password = params.password;
  if (!normalizedEmail || !password) return null;

  const envPass = params.envPass.trim();
  if (envPass) {
    if (!constantTimeEquals(password, envPass)) {
      return null;
    }
    const configuredEnvEmail = (params.envEmail || '').trim().toLowerCase();
    if (configuredEnvEmail) {
      if (!constantTimeEquals(normalizedEmail, configuredEnvEmail)) {
        return null;
      }
    } else if (params.storedAdmin?.email) {
      if (!constantTimeEquals(normalizedEmail, params.storedAdmin.email.toLowerCase())) {
        return null;
      }
    }
    return {
      sub: 'env_admin',
      name: params.storedAdmin?.name || 'Administrator',
      email: configuredEnvEmail || params.storedAdmin?.email || normalizedEmail,
      role: params.storedAdmin?.role || 'Super Admin',
      avatarUrl: params.storedAdmin?.avatarUrl || DEFAULT_ADMIN_AVATAR_URL,
    };
  }

  const admin = params.storedAdmin;
  if (!admin) return null;
  if (!constantTimeEquals(normalizedEmail, admin.email.toLowerCase())) {
    return null;
  }
  if (!verifyPassword(password, admin.passwordHash)) {
    return null;
  }

  return {
    sub: admin.id,
    name: admin.name,
    email: admin.email,
    role: admin.role,
    avatarUrl: admin.avatarUrl,
  };
}
