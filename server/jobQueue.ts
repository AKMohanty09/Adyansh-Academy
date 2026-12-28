import { appCache } from './cache.ts';

/**
 * Lightweight in-process async background job queue with bounded concurrency,
 * exponential backoff retries, optional dedupe keys (with Redis lock coordination),
 * dead-letter tracking, and graceful shutdown drain.
 */

export interface BackgroundJob {
  id: string;
  type: string;
  attempts: number;
  maxAttempts: number;
  dedupeKey?: string;
  lockTtlSeconds?: number;
  run: () => Promise<void>;
  enqueuedAt: string;
  lastError?: string;
}

export interface JobQueueStats {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  skippedDuplicates: number;
  deadLetterCount: number;
  recentDeadLetters: Array<{ id: string; type: string; attempts: number; error: string; at: string }>;
}

const MAX_DEAD_LETTERS = 50;

export class BackgroundJobQueue {
  private pending: BackgroundJob[] = [];
  private running = 0;
  private completed = 0;
  private failed = 0;
  private skippedDuplicates = 0;
  private activeDedupeKeys = new Set<string>();
  private deadLetters: Array<{ id: string; type: string; attempts: number; error: string; at: string }> = [];
  private counter = 0;
  private accepting = true;
  private drainWaiters: Array<() => void> = [];
  private readonly concurrency: number;

  constructor(concurrency = 3) {
    this.concurrency = concurrency;
  }

  enqueue(
    type: string,
    run: () => Promise<void>,
    opts: { maxAttempts?: number; dedupeKey?: string; lockTtlSeconds?: number } = {},
  ): string {
    if (!this.accepting) {
      throw new Error('Job queue is draining for shutdown.');
    }
    const dedupeKey = opts.dedupeKey?.trim() || undefined;
    if (dedupeKey) {
      if (this.activeDedupeKeys.has(dedupeKey)) {
        this.skippedDuplicates += 1;
        return `deduped:${dedupeKey}`;
      }
      this.activeDedupeKeys.add(dedupeKey);
    }
    const id = `job_${Date.now().toString(36)}_${++this.counter}`;
    this.pending.push({
      id,
      type,
      attempts: 0,
      maxAttempts: Math.max(1, opts.maxAttempts ?? 3),
      dedupeKey,
      lockTtlSeconds: Math.max(5, Math.min(300, Math.floor(opts.lockTtlSeconds ?? 60))),
      run,
      enqueuedAt: new Date().toISOString(),
    });
    queueMicrotask(() => this.pump());
    return id;
  }

  private pump(): void {
    while (this.running < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      this.running += 1;
      void this.executeJob(job);
    }
    if (this.running === 0 && this.pending.length === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters.splice(0, this.drainWaiters.length);
      for (const w of waiters) w();
    }
  }

  private async executeJob(job: BackgroundJob): Promise<void> {
    job.attempts += 1;
    let shouldRetry = false;
    let distributedLockKey: string | null = null;
    try {
      if (job.dedupeKey && appCache.isRedisConfigured()) {
        const lockKey = `job:${job.dedupeKey}`;
        const gotLock = await appCache.acquireLock(lockKey, job.lockTtlSeconds ?? 60, job.id);
        if (!gotLock) {
          this.skippedDuplicates += 1;
          return;
        }
        distributedLockKey = lockKey;
      }
      await job.run();
      this.completed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      job.lastError = message;
      if (job.attempts < job.maxAttempts) {
        shouldRetry = true;
        const delayMs = Math.min(8_000, 250 * Math.pow(2, job.attempts - 1));
        setTimeout(() => {
          this.pending.push(job);
          this.pump();
        }, delayMs).unref();
      } else {
        this.failed += 1;
        this.deadLetters.unshift({
          id: job.id,
          type: job.type,
          attempts: job.attempts,
          error: message.slice(0, 240),
          at: new Date().toISOString(),
        });
        if (this.deadLetters.length > MAX_DEAD_LETTERS) {
          this.deadLetters.length = MAX_DEAD_LETTERS;
        }
      }
    } finally {
      if (distributedLockKey) {
        await appCache.releaseLock(distributedLockKey);
      }
      if (!shouldRetry && job.dedupeKey) {
        this.activeDedupeKeys.delete(job.dedupeKey);
      }
      this.running -= 1;
      this.pump();
    }
  }

  async drain(timeoutMs = 5_000): Promise<void> {
    this.accepting = false;
    if (this.running === 0 && this.pending.length === 0) return;
    await Promise.race([
      new Promise<void>((resolve) => this.drainWaiters.push(resolve)),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  getStats(): JobQueueStats {
    return {
      pending: this.pending.length,
      running: this.running,
      completed: this.completed,
      failed: this.failed,
      skippedDuplicates: this.skippedDuplicates,
      deadLetterCount: this.deadLetters.length,
      recentDeadLetters: this.deadLetters.slice(0, 10),
    };
  }
}

export const backgroundQueue = new BackgroundJobQueue(3);
