import zlib from 'node:zlib';
import type { Request, Response, NextFunction } from 'express';

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|xml|svg\+xml|x-javascript)|image\/svg\+xml)/i;

export function selectContentEncoding(acceptEncoding: string | undefined): 'br' | 'gzip' | null {
  if (!acceptEncoding) return null;
  const lower = acceptEncoding.toLowerCase();
  if (/\bbr\b/.test(lower)) return 'br';
  if (/\bgzip\b/.test(lower)) return 'gzip';
  return null;
}

/**
 * Lightweight zero-dependency Brotli / Gzip response compression middleware
 * for JSON API payloads and compressible static text assets.
 */
export function compressionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD' || req.headers.range) {
    next();
    return;
  }
  const encoding = selectContentEncoding(req.headers['accept-encoding']);
  if (!encoding) {
    next();
    return;
  }

  res.append('Vary', 'Accept-Encoding');

  const origSend = res.send.bind(res);
  res.send = ((body?: unknown) => {
    if (res.headersSent || res.getHeader('Content-Encoding')) {
      return origSend(body);
    }

    const contentType = String(res.getHeader('Content-Type') || '');
    const inferredJson =
      !contentType &&
      body !== null &&
      typeof body === 'object' &&
      !Buffer.isBuffer(body);

    const effectiveType = contentType || (inferredJson ? 'application/json; charset=utf-8' : '');
    if (!effectiveType || !COMPRESSIBLE_RE.test(effectiveType)) {
      return origSend(body);
    }

    let rawBuf: Buffer;
    if (Buffer.isBuffer(body)) {
      rawBuf = body;
    } else if (typeof body === 'string') {
      rawBuf = Buffer.from(body, 'utf8');
    } else if (body !== undefined && body !== null) {
      rawBuf = Buffer.from(JSON.stringify(body), 'utf8');
      if (!contentType) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    } else {
      return origSend(body);
    }

    if (rawBuf.length < MIN_COMPRESS_BYTES) {
      return origSend(body);
    }

    try {
      const compressed =
        encoding === 'br'
          ? zlib.brotliCompressSync(rawBuf, {
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 4, // fast balanced latency/ratio for dynamic API
              },
            })
          : zlib.gzipSync(rawBuf, { level: 6 });

      if (compressed.length >= rawBuf.length) {
        return origSend(body);
      }

      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Length', String(compressed.length));
      return origSend(compressed);
    } catch {
      return origSend(body);
    }
  }) as Response['send'];

  next();
}
