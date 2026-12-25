import type { Request, Response, NextFunction } from 'express';
import { appCache } from './cache.ts';

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  bucketPrefix: string;
  windowMs: number;
  max: number | ((req: Request) => number);
  keyGenerator?: (req: Request) => string;
  message?: string;
}

const MAX_LOCAL_BUCKETS = 10_000;

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateBucket>();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets.entries()) {
      if (now >= v.resetAt) buckets.delete(k);
    }
  }, Math.min(options.windowMs, 60_000));
  cleanup.unref();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const now = Date.now();
    const limit = typeof options.max === 'function' ? Math.max(1, options.max(req)) : Math.max(1, options.max);
    const id = options.keyGenerator ? options.keyGenerator(req) : req.ip || 'local';
    const key = `rl:${options.bucketPrefix}:${id}`;
    const windowSeconds = Math.max(1, Math.ceil(options.windowMs / 1000));

    // Try distributed Redis counter first when configured; seamlessly fall back to local sliding bucket
    let count: number | null = null;
    if (appCache.isRedisConfigured()) {
      count = await appCache.incrementCounter(key, windowSeconds);
    }

    let resetAt = now + options.windowMs;
    if (count === null) {
      const existing = buckets.get(key);
      if (!existing || now >= existing.resetAt) {
        if (buckets.size >= MAX_LOCAL_BUCKETS) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
        const fresh = { count: 1, resetAt: now + options.windowMs };
        buckets.set(key, fresh);
        count = 1;
        resetAt = fresh.resetAt;
      } else {
        existing.count += 1;
        count = existing.count;
        resetAt = existing.resetAt;
      }
    }

    const remaining = Math.max(0, limit - count);
    const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (count > limit) {
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: options.message || 'Rate limit exceeded. Please wait briefly before retrying.',
      });
      return;
    }

    next();
  };
}
