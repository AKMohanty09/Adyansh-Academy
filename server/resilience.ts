/**
 * Resilience primitives for outbound integrations (Razorpay, Telegram, webhooks):
 * - Timeout wrapper via AbortController
 * - Retry with exponential backoff + jitter
 * - Lightweight Circuit Breaker (closed -> open -> half_open -> closed)
 */

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerSnapshot {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  totalCalls: number;
  totalFailures: number;
  openUntil: string | null;
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openUntilMs = 0;
  private totalCalls = 0;
  private totalFailures = 0;

  public readonly name: string;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;

  constructor(name: string, failureThreshold = 5, resetTimeoutMs = 30_000) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
  }

  canExecute(): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      if (Date.now() >= this.openUntilMs) {
        this.state = 'half_open';
        return true;
      }
      return false;
    }
    // half_open allows probe requests
    return true;
  }

  recordSuccess(): void {
    this.totalCalls += 1;
    this.consecutiveFailures = 0;
    this.state = 'closed';
    this.openUntilMs = 0;
  }

  recordFailure(): void {
    this.totalCalls += 1;
    this.totalFailures += 1;
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'open';
      this.openUntilMs = Date.now() + this.resetTimeoutMs;
    }
  }

  snapshot(): CircuitBreakerSnapshot {
    return {
      name: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      totalCalls: this.totalCalls,
      totalFailures: this.totalFailures,
      openUntil: this.openUntilMs > Date.now() ? new Date(this.openUntilMs).toISOString() : null,
    };
  }
}

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
}

export async function withExponentialBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 250);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 4_000);
  const shouldRetry = options.shouldRetry ?? (() => true);

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !shouldRetry(err, attempt)) {
        throw err;
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * Math.min(150, exp * 0.25));
      await new Promise((resolve) => setTimeout(resolve, exp + jitter));
    }
  }
  throw lastErr;
}

export const razorpayCircuitBreaker = new CircuitBreaker('razorpay_api', 5, 30_000);
export const telegramCircuitBreaker = new CircuitBreaker('telegram_api', 8, 20_000);
