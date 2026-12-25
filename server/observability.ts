import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const MAX_LATENCY_SAMPLES = 2000;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export interface LatencySnapshot {
  totalRequests: number;
  errorCount: number;
  errorRatePercent: number;
  statusBuckets: { '2xx': number; '3xx': number; '4xx': number; '5xx': number };
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  sampleCount: number;
  uptimeSeconds: number;
  memoryMb: { rss: number; heapUsed: number; heapTotal: number };
}

class MetricsCollector {
  private samples: number[] = [];
  private cursor = 0;
  private filled = false;
  private totalRequests = 0;
  private errorCount = 0;
  private statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  private startedAtMs = Date.now();

  record(statusCode: number, durationMs: number): void {
    this.totalRequests += 1;
    if (statusCode >= 500) {
      this.statusBuckets['5xx'] += 1;
      this.errorCount += 1;
    } else if (statusCode >= 400) {
      this.statusBuckets['4xx'] += 1;
    } else if (statusCode >= 300) {
      this.statusBuckets['3xx'] += 1;
    } else {
      this.statusBuckets['2xx'] += 1;
    }

    const safeMs = Math.max(0, Math.round(durationMs * 100) / 100);
    if (this.samples.length < MAX_LATENCY_SAMPLES) {
      this.samples.push(safeMs);
    } else {
      this.samples[this.cursor] = safeMs;
      this.cursor = (this.cursor + 1) % MAX_LATENCY_SAMPLES;
      this.filled = true;
    }
  }

  private percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
  }

  snapshot(): LatencySnapshot {
    const active = this.filled ? this.samples : this.samples.slice();
    const sorted = [...active].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const mem = process.memoryUsage();
    return {
      totalRequests: this.totalRequests,
      errorCount: this.errorCount,
      errorRatePercent:
        this.totalRequests > 0 ? Math.round((this.errorCount / this.totalRequests) * 1000) / 10 : 0,
      statusBuckets: { ...this.statusBuckets },
      avgMs: sorted.length > 0 ? Math.round((sum / sorted.length) * 100) / 100 : 0,
      p50Ms: this.percentile(sorted, 50),
      p95Ms: this.percentile(sorted, 95),
      p99Ms: this.percentile(sorted, 99),
      sampleCount: sorted.length,
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      memoryMb: {
        rss: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsed: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
        heapTotal: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
      },
    };
  }
}

export const metricsCollector = new MetricsCollector();

export function requestTracingMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
  const requestId = incomingId && REQUEST_ID_RE.test(incomingId) ? incomingId : crypto.randomUUID();
  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    if (!req.path.startsWith('/api')) return;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    metricsCollector.record(res.statusCode, durationMs);

    // Log slow API calls (> 750ms) and server errors (5xx) cleanly as structured JSON without secrets or bodies
    if (res.statusCode >= 500 || durationMs > 750) {
      console.log(
        JSON.stringify({
          level: res.statusCode >= 500 ? 'error' : 'warn',
          scope: 'http_request',
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
          at: new Date().toISOString(),
        }),
      );
    }
  });

  next();
}
