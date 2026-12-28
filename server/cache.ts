/**
 * Bounded TTL/LRU in-memory cache for local preview runtime.
 * Production deployments use Cloudflare KV for distributed caching, revocation, and rate limits.
 */

interface CacheEntry {
  value: string;
  expiresAt: number;
}

export interface CacheStats {
  mode: 'memory';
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

class AppCache {
  private mem = new Map<string, CacheEntry>();
  private hits = 0;
  private misses = 0;
  private sets = 0;
  private invalidations = 0;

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
    this.mem.delete(key);
    this.mem.set(key, entry);
    return entry.value;
  }

  isRedisConfigured(): boolean {
    return false;
  }

  async get<T>(key: string): Promise<T | null> {
    const memRaw = this.getMemory(key);
    if (memRaw !== null) {
      this.hits += 1;
      try {
        return JSON.parse(memRaw) as T;
      } catch {
        this.mem.delete(key);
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
  }

  async invalidate(key: string): Promise<void> {
    this.mem.delete(key);
    this.invalidations += 1;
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

  async incrementCounter(_key: string, _windowSeconds: number): Promise<number | null> {
    return null;
  }

  async acquireLock(key: string, ttlSeconds = 15, owner = '1'): Promise<boolean> {
    const safeTtl = Math.max(1, Math.min(300, Math.floor(ttlSeconds)));
    if (this.getMemory(key) !== null) return false;
    this.setMemory(key, JSON.stringify(owner), safeTtl);
    return true;
  }

  async releaseLock(key: string): Promise<void> {
    this.mem.delete(key);
  }

  async publishRelayEvent(_channelKey: string, _payload: string, _maxItems = 200): Promise<boolean> {
    return false;
  }

  async readRelayEvents(_channelKey: string, _count = 40): Promise<string[]> {
    return [];
  }

  async pingRedis(): Promise<boolean> {
    return false;
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses;
    return {
      mode: 'memory',
      redisConfigured: false,
      entries: this.mem.size,
      hits: this.hits,
      misses: this.misses,
      sets: this.sets,
      invalidations: this.invalidations,
      hitRatePercent: total > 0 ? Math.round((this.hits / total) * 1000) / 10 : 0,
      lastRedisError: null,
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
