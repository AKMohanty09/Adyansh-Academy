/**
 * Unified Cache Layer with optional Upstash/REST Redis backend for horizontal scaling
 * and a bounded TTL/LRU in-memory fallback when Redis env vars are not configured.
 *
 * Configure distributed Redis via:
 *   UPSTASH_REDIS_REST_URL=https://...
 *   UPSTASH_REDIS_REST_TOKEN=...
 */

interface CacheEntry {
  value: string;
  expiresAt: number;
}

export interface CacheStats {
  mode: 'redis_rest' | 'memory';
  redisConfigured: boolean;
  entries: number;
  hits: number;
  misses: number;
  sets: number;
  invalidations: number;
  hitRatePercent: number;
  lastRedisError: string | null;
}

const MAX_MEMORY_ENTRIES = 1000;
const MEMORY_SWEEP_INTERVAL_MS = 60_000;

function getRedisRestConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.REDIS_REST_TOKEN || '').trim();
  if (!url || !token || !/^https?:\/\//i.test(url)) return null;
  return { url, token };
}

class AppCache {
  private mem = new Map<string, CacheEntry>();
  private hits = 0;
  private misses = 0;
  private sets = 0;
  private invalidations = 0;
  private lastRedisError: string | null = null;

  constructor() {
    const timer = setInterval(() => this.sweepExpired(), MEMORY_SWEEP_INTERVAL_MS);
    timer.unref();
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.mem.entries()) {
      if (now >= v.expiresAt) this.mem.delete(k);
    }
  }

  private setMemory(key: string, serialized: string, ttlSeconds: number): void {
    if (this.mem.has(key)) {
      this.mem.delete(key);
    } else if (this.mem.size >= MAX_MEMORY_ENTRIES) {
      // Evict oldest (LRU approximation using Map insertion order)
      const oldestKey = this.mem.keys().next().value;
      if (oldestKey !== undefined) this.mem.delete(oldestKey);
    }
    this.mem.set(key, { value: serialized, expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000 });
  }

  private getMemory(key: string): string | null {
    const entry = this.mem.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.mem.delete(key);
      return null;
    }
    // Refresh LRU order
    this.mem.delete(key);
    this.mem.set(key, entry);
    return entry.value;
  }

  private async redisCommand(args: Array<string | number>): Promise<unknown> {
    const cfg = getRedisRestConfig();
    if (!cfg) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(cfg.url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(args),
      });
      if (!res.ok) {
        this.lastRedisError = `Redis REST HTTP ${res.status}`;
        return null;
      }
      const data = (await res.json()) as { result?: unknown };
      this.lastRedisError = null;
      return data.result ?? null;
    } catch (err) {
      this.lastRedisError = err instanceof Error ? err.message : 'redis_unreachable';
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  isRedisConfigured(): boolean {
    return getRedisRestConfig() !== null;
  }

  async get<T>(key: string): Promise<T | null> {
    // Fast L1 memory check first
    const memRaw = this.getMemory(key);
    if (memRaw !== null) {
      this.hits += 1;
      try {
        return JSON.parse(memRaw) as T;
      } catch {
        this.mem.delete(key);
      }
    }

    if (this.isRedisConfigured()) {
      const remote = await this.redisCommand(['GET', key]);
      if (typeof remote === 'string' && remote.length > 0) {
        this.setMemory(key, remote, 30); // short L1 backfill
        this.hits += 1;
        try {
          return JSON.parse(remote) as T;
        } catch {
          // fall through as miss
        }
      }
    }

    this.misses += 1;
    return null;
  }

  async set(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    const serialized = JSON.stringify(value);
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    this.setMemory(key, serialized, safeTtl);
    this.sets += 1;
    if (this.isRedisConfigured()) {
      void this.redisCommand(['SET', key, serialized, 'EX', safeTtl]);
    }
  }

  async invalidate(key: string): Promise<void> {
    this.mem.delete(key);
    this.invalidations += 1;
    if (this.isRedisConfigured()) {
      void this.redisCommand(['DEL', key]);
    }
  }

  async invalidatePrefix(prefix: string): Promise<number> {
    let count = 0;
    for (const k of Array.from(this.mem.keys())) {
      if (k.startsWith(prefix)) {
        this.mem.delete(k);
        count += 1;
      }
    }
    this.invalidations += count;
    if (this.isRedisConfigured()) {
      const keys = await this.redisCommand(['KEYS', `${prefix}*`]);
      if (Array.isArray(keys) && keys.length > 0) {
        void this.redisCommand(['DEL', ...keys.map(String)]);
      }
    }
    return count;
  }

  async getOrCompute<T>(key: string, ttlSeconds: number, loader: () => Promise<T> | T): Promise<{ value: T; cacheHit: boolean }> {
    const cached = await this.get<T>(key);
    if (cached !== null) {
      return { value: cached, cacheHit: true };
    }
    const fresh = await loader();
    await this.set(key, fresh, ttlSeconds);
    return { value: fresh, cacheHit: false };
  }

  /** Helper for Redis atomic increment with TTL (used by distributed rate limiter). */
  async incrementCounter(key: string, windowSeconds: number): Promise<number | null> {
    if (!this.isRedisConfigured()) return null;
    const countRaw = await this.redisCommand(['INCR', key]);
    const count = typeof countRaw === 'number' ? countRaw : Number(countRaw);
    if (!Number.isFinite(count)) return null;
    if (count === 1) {
      void this.redisCommand(['EXPIRE', key, Math.max(1, Math.floor(windowSeconds))]);
    }
    return count;
  }

  async pingRedis(): Promise<boolean> {
    if (!this.isRedisConfigured()) return false;
    const pong = await this.redisCommand(['PING']);
    return pong === 'PONG' || pong === true;
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      mode: this.isRedisConfigured() ? 'redis_rest' : 'memory',
      redisConfigured: this.isRedisConfigured(),
      entries: this.mem.size,
      hits: this.hits,
      misses: this.misses,
      sets: this.sets,
      invalidations: this.invalidations,
      hitRatePercent: total > 0 ? Math.round((this.hits / total) * 1000) / 10 : 0,
      lastRedisError: this.lastRedisError,
    };
  }

  clearMemory(): void {
    this.mem.clear();
  }
}

export const appCache = new AppCache();

/** Centralized cache invalidation helper called on domain mutations. */
export function invalidateCacheForAdminPath(path: string): void {
  if (path.startsWith('/settings')) {
    void appCache.invalidate('public:platform_info');
    void appCache.invalidatePrefix('dashboard:');
  } else if (
    path.startsWith('/courses') ||
    path.startsWith('/subjects') ||
    path.startsWith('/chapters') ||
    path.startsWith('/mcq-sets') ||
    path.startsWith('/questions')
  ) {
    void appCache.invalidatePrefix('courses:');
    void appCache.invalidatePrefix('dashboard:');
  } else if (path.startsWith('/students') || path.startsWith('/payments') || path.startsWith('/coupons') || path.startsWith('/exams')) {
    void appCache.invalidatePrefix('dashboard:');
    void appCache.invalidatePrefix('courses:');
  }
}
