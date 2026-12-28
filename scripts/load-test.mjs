#!/usr/bin/env node
/**
 * Safe configurable HTTP load-test script for ADYANSH ACADEMY.
 * Uses only Node.js built-in fetch & performance APIs (zero extra dependencies).
 *
 * Example (local baseline):
 *   node scripts/load-test.mjs --url http://localhost:3000 --concurrency 25 --duration 10
 *
 * Example (staging verification):
 *   node scripts/load-test.mjs --url https://staging.example.com --concurrency 200 --duration 30
 */

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

const baseUrl = String(getArg('url', 'http://localhost:3000')).replace(/\/+$/, '');
const concurrency = Math.max(1, Math.min(5000, Number(getArg('concurrency', 25)) || 25));
const durationSec = Math.max(1, Math.min(300, Number(getArg('duration', 10)) || 10));
const paths = String(getArg('paths', '/api/health,/api/ready,/api/public/platform-info'))
  .split(',')
  .map((p) => p.trim())
  .filter(Boolean);

const deadline = Date.now() + durationSec * 1000;
const latencies = [];
const statusCounts = new Map();
let totalRequests = 0;
let errors = 0;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function worker(workerId) {
  let step = workerId;
  while (Date.now() < deadline) {
    const targetPath = paths[step % paths.length];
    step += 1;
    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl}${targetPath}`, {
        headers: { 'x-load-test-worker': String(workerId) },
        signal: AbortSignal.timeout(10_000),
      });
      await res.arrayBuffer();
      const dt = performance.now() - t0;
      latencies.push(dt);
      statusCounts.set(res.status, (statusCounts.get(res.status) || 0) + 1);
      if (res.status >= 400) errors += 1;
    } catch {
      errors += 1;
      statusCounts.set('ERR', (statusCounts.get('ERR') || 0) + 1);
    } finally {
      totalRequests += 1;
    }
  }
}

console.log(`Starting load test -> ${baseUrl}`);
console.log(`  Concurrency: ${concurrency} | Duration: ${durationSec}s | Paths: ${paths.join(', ')}`);

const startWall = performance.now();
await Promise.all(Array.from({ length: concurrency }, (_, i) => worker(i)));
const elapsedSec = (performance.now() - startWall) / 1000;

latencies.sort((a, b) => a - b);
const avg = latencies.length > 0 ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
const rps = elapsedSec > 0 ? totalRequests / elapsedSec : 0;
const errorRate = totalRequests > 0 ? (errors / totalRequests) * 100 : 0;

const summary = {
  target: baseUrl,
  concurrency,
  durationSeconds: Number(elapsedSec.toFixed(2)),
  totalRequests,
  requestsPerSecond: Number(rps.toFixed(1)),
  errorCount: errors,
  errorRatePercent: Number(errorRate.toFixed(2)),
  latencyMs: {
    avg: Number(avg.toFixed(1)),
    p50: Number(percentile(latencies, 50).toFixed(1)),
    p95: Number(percentile(latencies, 95).toFixed(1)),
    p99: Number(percentile(latencies, 99).toFixed(1)),
    max: Number((latencies[latencies.length - 1] || 0).toFixed(1)),
  },
  statusCodes: Object.fromEntries(statusCounts.entries()),
};

console.log(JSON.stringify(summary, null, 2));
if (errorRate > 5) process.exitCode = 1;
