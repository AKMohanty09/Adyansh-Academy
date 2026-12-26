import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, private,
 * link-local, multicast, or unspecified address ranges.
 */
export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses such as ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice('::ffff:'.length);
    if (net.isIPv4(rest)) return isPrivateOrReservedIp(rest);
    const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIp(ipv4);
    }
    return true;
  }

  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // RFC1918 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // loopback 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
    if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
    if (a === 192 && b === 0) return true; // IETF protocol / TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true; // unspecified / loopback
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // multicast ff00::/8
    return false;
  }

  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'kubernetes.default',
  'kubernetes.default.svc',
]);

export function validateExternalHttpsUrlSyntax(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, reason: 'URL is empty.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only https:// URLs are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URLs with embedded credentials are not allowed.' };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) return { ok: false, reason: 'Missing hostname.' };
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { ok: false, reason: 'Internal or local hostnames are blocked.' };
  }
  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    return { ok: false, reason: 'Private or reserved IP addresses are blocked.' };
  }
  return { ok: true, url: parsed };
}

export async function assertSafeExternalHttpsUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  const syntax = validateExternalHttpsUrlSyntax(rawUrl);
  if (!syntax.ok) return syntax;

  const hostname = syntax.url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    return isPrivateOrReservedIp(hostname)
      ? { ok: false, reason: 'Private or reserved IP addresses are blocked.' }
      : syntax;
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records.length) return { ok: false, reason: 'Could not resolve hostname.' };
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, reason: 'Target host resolves to a restricted network address.' };
      }
    }
    return syntax;
  } catch {
    return { ok: false, reason: 'Could not resolve remote host.' };
  }
}

export interface SafeImageFetchResult {
  ok: true;
  buffer: Buffer;
  contentType: string;
}

export interface SafeImageFetchError {
  ok: false;
  reason: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

/**
 * Fetches a remote image over HTTPS while blocking SSRF targets, unsafe redirects,
 * non-image MIME types, and oversized responses.
 */
export async function fetchSafeRemoteImage(
  rawUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number },
): Promise<SafeImageFetchResult | SafeImageFetchError> {
  const maxBytes = options?.maxBytes ?? 5 * 1024 * 1024;
  const timeoutMs = options?.timeoutMs ?? 8000;
  const maxRedirects = options?.maxRedirects ?? 3;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await assertSafeExternalHttpsUrl(currentUrl);
    if (!check.ok) return check;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(check.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'image/jpeg,image/png,image/webp,image/gif;q=0.8',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return { ok: false, reason: 'Redirect missing location header.' };
        if (hop === maxRedirects) return { ok: false, reason: 'Too many redirects.' };
        currentUrl = new URL(loc, check.url).toString();
        continue;
      }

      if (!res.ok) return { ok: false, reason: `Remote image returned HTTP ${res.status}.` };

      const ctRaw = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(ctRaw)) {
        return { ok: false, reason: 'Remote URL did not return a supported image type.' };
      }

      const contentLenHeader = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(contentLenHeader) && contentLenHeader > maxBytes) {
        return { ok: false, reason: `Remote image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).` };
      }

      const arr = await res.arrayBuffer();
      if (arr.byteLength <= 0) return { ok: false, reason: 'Remote image was empty.' };
      if (arr.byteLength > maxBytes) {
        return { ok: false, reason: `Remote image exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).` };
      }

      const contentType = ctRaw === 'image/jpg' ? 'image/jpeg' : ctRaw;
      return { ok: true, buffer: Buffer.from(arr), contentType };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : 'Failed to fetch remote image.' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, reason: 'Too many redirects.' };
}
