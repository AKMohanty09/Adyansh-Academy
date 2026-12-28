interface AttemptBucket {
  failures: number;
  firstFailureAt: number;
  lockedUntil: number;
}

export interface LoginLockoutOptions {
  maxAttempts?: number;
  windowMs?: number;
  lockoutMs?: number;
  maxBuckets?: number;
}

export interface LockoutStatus {
  locked: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
}

/**
 * In-memory per-account and per-IP failed login tracker with bounded map size.
 * Locks out repeated invalid attempts to stop password stuffing/brute force.
 */
export class LoginLockoutTracker {
  private readonly buckets = new Map<string, AttemptBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly maxBuckets: number;

  constructor(options?: LoginLockoutOptions) {
    this.maxAttempts = options?.maxAttempts ?? 5;
    this.windowMs = options?.windowMs ?? 15 * 60_000;
    this.lockoutMs = options?.lockoutMs ?? 15 * 60_000;
    this.maxBuckets = options?.maxBuckets ?? 5000;
  }

  private normalizeKey(key: string): string {
    return key.trim().toLowerCase().slice(0, 180);
  }

  private prune(now: number) {
    if (this.buckets.size < this.maxBuckets) return;
    for (const [k, v] of this.buckets) {
      if (v.lockedUntil <= now && now - v.firstFailureAt > this.windowMs) {
        this.buckets.delete(k);
      }
      if (this.buckets.size < this.maxBuckets * 0.8) break;
    }
    if (this.buckets.size >= this.maxBuckets) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
  }

  check(keys: string[], now = Date.now()): LockoutStatus {
    let worstRetry = 0;
    let minRemaining = this.maxAttempts;

    for (const rawKey of keys) {
      const key = this.normalizeKey(rawKey);
      if (!key) continue;
      const b = this.buckets.get(key);
      if (!b) continue;
      if (b.lockedUntil > now) {
        const retry = Math.ceil((b.lockedUntil - now) / 1000);
        if (retry > worstRetry) worstRetry = retry;
        minRemaining = 0;
        continue;
      }
      if (now - b.firstFailureAt > this.windowMs) {
        this.buckets.delete(key);
        continue;
      }
      const rem = Math.max(0, this.maxAttempts - b.failures);
      if (rem < minRemaining) minRemaining = rem;
    }

    return {
      locked: worstRetry > 0,
      retryAfterSeconds: worstRetry,
      remainingAttempts: minRemaining,
    };
  }

  recordFailure(keys: string[], now = Date.now()): LockoutStatus {
    this.prune(now);
    let worstRetry = 0;
    let minRemaining = this.maxAttempts;

    for (const rawKey of keys) {
      const key = this.normalizeKey(rawKey);
      if (!key) continue;
      const existing = this.buckets.get(key);
      if (!existing || (existing.lockedUntil <= now && now - existing.firstFailureAt > this.windowMs)) {
        const next: AttemptBucket = {
          failures: 1,
          firstFailureAt: now,
          lockedUntil: this.maxAttempts <= 1 ? now + this.lockoutMs : 0,
        };
        this.buckets.set(key, next);
        if (next.lockedUntil > now) {
          worstRetry = Math.max(worstRetry, Math.ceil((next.lockedUntil - now) / 1000));
          minRemaining = 0;
        } else {
          minRemaining = Math.min(minRemaining, Math.max(0, this.maxAttempts - 1));
        }
        continue;
      }

      if (existing.lockedUntil > now) {
        worstRetry = Math.max(worstRetry, Math.ceil((existing.lockedUntil - now) / 1000));
        minRemaining = 0;
        continue;
      }

      existing.failures += 1;
      if (existing.failures >= this.maxAttempts) {
        existing.lockedUntil = now + this.lockoutMs;
        worstRetry = Math.max(worstRetry, Math.ceil(this.lockoutMs / 1000));
        minRemaining = 0;
      } else {
        minRemaining = Math.min(minRemaining, Math.max(0, this.maxAttempts - existing.failures));
      }
      this.buckets.set(key, existing);
    }

    return {
      locked: worstRetry > 0,
      retryAfterSeconds: worstRetry,
      remainingAttempts: minRemaining,
    };
  }

  reset(keys: string[]) {
    for (const rawKey of keys) {
      const key = this.normalizeKey(rawKey);
      if (key) this.buckets.delete(key);
    }
  }

  private redisKey(key: string): string {
    return `lockout:${this.normalizeKey(key)}`;
  }

  async checkDistributed(keys: string[]): Promise<LockoutStatus> {
    const local = this.check(keys);
    if (local.locked) return local;
    const { appCache } = await import('./cache.ts');
    if (!appCache.isRedisConfigured()) return local;
    const windowSec = Math.max(60, Math.ceil(this.lockoutMs / 1000));
    let minRemaining = local.remainingAttempts;
    for (const rawKey of keys) {
      const key = this.normalizeKey(rawKey);
      if (!key) continue;
      const count = await appCache.get<number>(this.redisKey(key));
      if (typeof count === 'number' && Number.isFinite(count)) {
        if (count >= this.maxAttempts) {
          return { locked: true, retryAfterSeconds: windowSec, remainingAttempts: 0 };
        }
        minRemaining = Math.min(minRemaining, Math.max(0, this.maxAttempts - count));
      }
    }
    return { locked: false, retryAfterSeconds: 0, remainingAttempts: minRemaining };
  }

  async recordFailureDistributed(keys: string[]): Promise<LockoutStatus> {
    const local = this.recordFailure(keys);
    const { appCache } = await import('./cache.ts');
    if (!appCache.isRedisConfigured()) return local;
    const windowSec = Math.max(60, Math.ceil(this.windowMs / 1000));
    let locked = local.locked;
    let minRemaining = local.remainingAttempts;
    for (const rawKey of keys) {
      const key = this.normalizeKey(rawKey);
      if (!key) continue;
      const count = await appCache.incrementCounter(this.redisKey(key), windowSec);
      if (typeof count === 'number' && Number.isFinite(count)) {
        if (count >= this.maxAttempts) {
          locked = true;
          minRemaining = 0;
        } else {
          minRemaining = Math.min(minRemaining, Math.max(0, this.maxAttempts - count));
        }
      }
    }
    return {
      locked,
      retryAfterSeconds: locked ? Math.ceil(this.lockoutMs / 1000) : 0,
      remainingAttempts: minRemaining,
    };
  }

  async resetDistributed(keys: string[]): Promise<void> {
    this.reset(keys);
    const { appCache } = await import('./cache.ts');
    if (!appCache.isRedisConfigured()) return;
    await Promise.all(
      keys
        .map((k) => this.normalizeKey(k))
        .filter(Boolean)
        .map((k) => appCache.invalidate(this.redisKey(k))),
    );
  }
}

export const loginLockout = new LoginLockoutTracker({
  maxAttempts: 5,
  windowMs: 15 * 60_000,
  lockoutMs: 15 * 60_000,
});
