/**
 * Lightweight in-process async background job queue with bounded concurrency,
 * exponential backoff retries, dead-letter tracking, and graceful shutdown drain.
 */

export interface BackgroundJob {
  id: string;
  type: string;
  attempts: number;
  maxAttempts: number;
  run: () => Promise<void>;
  enqueuedAt: string;
  lastError?: string;
}

export interface JobQueueStats {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  deadLetterCount: number;
  recentDeadLetters: Array<{ id: string; type: string; attempts: number; error: string; at: string }>;
}

const MAX_DEAD_LETTERS = 50;

export class BackgroundJobQueue {
  private pending: BackgroundJob[] = [];
  private running = 0;
  private completed = 0;
  private failed = 0;
  private deadLetters: Array<{ id: string; type: string; attempts: number; error: string; at: string }> = [];
  private counter = 0;
  private accepting = true;
  private drainWaiters: Array<() => void> = [];
  private readonly concurrency: number;

  constructor(concurrency = 3) {
    this.concurrency = concurrency;
  }

  enqueue(type: string, run: () => Promise<void>, opts: { maxAttempts?: number } = {}): string {
    if (!this.accepting) {
      throw new Error('Job queue is draining for shutdown.');
    }
    const id = `job_${Date.now().toString(36)}_${++this.counter}`;
    this.pending.push({
      id,
      type,
      attempts: 0,
      maxAttempts: Math.max(1, opts.maxAttempts ?? 3),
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
    try {
      await job.run();
      this.completed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      job.lastError = message;
      if (job.attempts < job.maxAttempts) {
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
      deadLetterCount: this.deadLetters.length,
      recentDeadLetters: this.deadLetters.slice(0, 10),
    };
  }
}

export const backgroundQueue = new BackgroundJobQueue(3);
