import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword, needsPasswordRehash, signToken, verifyToken } from './security.js';
import { hasPermission, inferAdminPermission, resolveRolePermissions } from './rbac.js';
import { selectContentEncoding } from './compression.js';
import { appCache } from './cache.js';
import { parsePaginationQuery, paginateArray } from './pagination.js';
import { CircuitBreaker, withExponentialBackoff } from './resilience.js';
import { BackgroundJobQueue } from './jobQueue.js';
import { metricsCollector } from './observability.js';

test('Argon2id hashes, verifies, and flags legacy scrypt for transparent rehash', () => {
  const password = 'Str0ng!Enterprise#Password2026';
  const hashed = hashPassword(password);
  assert.ok(hashed.startsWith('$argon2id$'), 'Expected Argon2id PHC string format');
  assert.equal(verifyPassword(password, hashed), true);
  assert.equal(verifyPassword('wrong-password', hashed), false);
  assert.equal(needsPasswordRehash(hashed), false);

  // Legacy scrypt format verification & migration detection
  const salt = crypto.randomBytes(16).toString('hex');
  const legacyHash = `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
  assert.equal(verifyPassword(password, legacyHash), true);
  assert.equal(verifyPassword('wrong-password', legacyHash), false);
  assert.equal(needsPasswordRehash(legacyHash), true);
});

test('JWT tokens include jti and adminRole claims and reject tampering', () => {
  const token = signToken({ sub: 'admin-1', role: 'admin', adminRole: 'Finance Manager', name: 'Owner' }, 60);
  const verified = verifyToken(token);
  assert.ok(verified);
  assert.equal(verified.sub, 'admin-1');
  assert.equal(verified.role, 'admin');
  assert.equal(verified.adminRole, 'Finance Manager');
  assert.ok(verified.jti && verified.jti.length >= 10);
  assert.equal(verifyToken(`${token}x`), null);
});

test('RBAC matrix enforces least-privilege access per role', () => {
  assert.equal(hasPermission('Super Admin', 'settings:write'), true);
  assert.equal(hasPermission('Super Admin', 'metrics:read'), true);

  assert.equal(hasPermission('Finance Viewer', 'payments:read'), true);
  assert.equal(hasPermission('Finance Viewer', 'payments:decide'), false);
  assert.equal(hasPermission('Finance Viewer', 'courses:write'), false);

  assert.equal(hasPermission('Finance Manager', 'coupons:write'), true);
  assert.equal(hasPermission('Finance Manager', 'settings:write'), false);

  assert.equal(hasPermission('Content Manager', 'courses:write'), true);
  assert.equal(hasPermission('Content Manager', 'payments:decide'), false);

  assert.equal(resolveRolePermissions('Unknown Role').size, 0);
  assert.equal(inferAdminPermission('GET', '/metrics'), 'metrics:read');
  assert.equal(inferAdminPermission('POST', '/payments/123/refund'), 'payments:decide');
  assert.equal(inferAdminPermission('GET', '/payments'), 'payments:read');
  assert.equal(inferAdminPermission('POST', '/coupons'), 'coupons:write');
  assert.equal(inferAdminPermission('DELETE', '/courses/c1'), 'courses:write');
});

test('compression prefers Brotli over Gzip and returns null when unsupported', () => {
  assert.equal(selectContentEncoding('gzip, deflate, br'), 'br');
  assert.equal(selectContentEncoding('gzip, deflate'), 'gzip');
  assert.equal(selectContentEncoding('identity'), null);
  assert.equal(selectContentEncoding(undefined), null);
});

test('appCache supports get/set, getOrCompute, prefix invalidation, and stats', async () => {
  appCache.clearMemory();
  const key = 'test:enterprise:alpha';
  await appCache.set(key, { ok: true, count: 42 }, 30);
  const hit = await appCache.get<{ ok: boolean; count: number }>(key);
  assert.deepEqual(hit, { ok: true, count: 42 });

  let computed = 0;
  const first = await appCache.getOrCompute('test:enterprise:computed', 30, () => {
    computed += 1;
    return 'fresh-value';
  });
  const second = await appCache.getOrCompute('test:enterprise:computed', 30, () => {
    computed += 1;
    return 'should-not-run';
  });
  assert.equal(first.cacheHit, false);
  assert.equal(first.value, 'fresh-value');
  assert.equal(second.cacheHit, true);
  assert.equal(second.value, 'fresh-value');
  assert.equal(computed, 1);

  const removed = await appCache.invalidatePrefix('test:enterprise:');
  assert.ok(removed >= 2);
  assert.equal(await appCache.get(key), null);
  const stats = appCache.getStats();
  assert.ok(stats.hits >= 2);
  assert.ok(stats.sets >= 2);
});

test('pagination preserves backward compatibility and slices accurately when enabled', () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: i + 1 }));

  const disabled = parsePaginationQuery({});
  assert.equal(disabled.enabled, false);
  const full = paginateArray(rows, disabled);
  assert.equal(full.items.length, 25);
  assert.equal(full.pagination.totalPages, 1);

  const pagedParams = parsePaginationQuery({ page: '2', limit: '10', search: '  NDA  ' });
  assert.equal(pagedParams.enabled, true);
  assert.equal(pagedParams.search, 'nda');
  const page2 = paginateArray(rows, pagedParams);
  assert.equal(page2.items.length, 10);
  assert.equal(page2.items[0].id, 11);
  assert.equal(page2.pagination.page, 2);
  assert.equal(page2.pagination.totalPages, 3);
  assert.equal(page2.pagination.hasPrev, true);
  assert.equal(page2.pagination.hasNext, true);
});

test('CircuitBreaker opens after threshold failures and resets after recovery', async () => {
  const breaker = new CircuitBreaker('test_service', 2, 40);
  assert.equal(breaker.canExecute(), true);
  breaker.recordFailure();
  assert.equal(breaker.snapshot().state, 'closed');
  breaker.recordFailure();
  assert.equal(breaker.snapshot().state, 'open');
  assert.equal(breaker.canExecute(), false);

  await new Promise((r) => setTimeout(r, 55));
  assert.equal(breaker.canExecute(), true);
  assert.equal(breaker.snapshot().state, 'half_open');
  breaker.recordSuccess();
  assert.equal(breaker.snapshot().state, 'closed');
});

test('withExponentialBackoff retries transient errors and respects shouldRetry', async () => {
  let calls = 0;
  const result = await withExponentialBackoff(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error('transient');
      return 'ok';
    },
    { retries: 3, baseDelayMs: 50, maxDelayMs: 80 },
  );
  assert.equal(result, 'ok');
  assert.equal(calls, 3);

  let nonRetryCalls = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          nonRetryCalls += 1;
          throw new Error('fatal');
        },
        { retries: 3, baseDelayMs: 50, shouldRetry: () => false },
      ),
    /fatal/,
  );
  assert.equal(nonRetryCalls, 1);
});

test('BackgroundJobQueue retries failing jobs, tracks dead letters, and drains cleanly', async () => {
  const queue = new BackgroundJobQueue(2);
  let successRuns = 0;
  let deadRuns = 0;

  queue.enqueue('ok_job', async () => {
    successRuns += 1;
  });

  queue.enqueue(
    'always_fail_job',
    async () => {
      deadRuns += 1;
      throw new Error('boom');
    },
    { maxAttempts: 1 },
  );

  await queue.drain(2000);
  const stats = queue.getStats();
  assert.equal(successRuns, 1);
  assert.equal(deadRuns, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.failed, 1);
  assert.equal(stats.deadLetterCount, 1);
  assert.throws(() => queue.enqueue('after_drain', async () => {}));
});

test('metricsCollector computes status buckets and P50/P95/P99 latency percentiles', () => {
  const before = metricsCollector.snapshot().totalRequests;
  for (let i = 1; i <= 10; i += 1) {
    metricsCollector.record(i === 10 ? 500 : 200, i * 10);
  }
  const snap = metricsCollector.snapshot();
  assert.equal(snap.totalRequests, before + 10);
  assert.ok(snap.p50Ms > 0);
  assert.ok(snap.p95Ms >= snap.p50Ms);
  assert.ok(snap.p99Ms >= snap.p95Ms);
  assert.ok(snap.statusBuckets['5xx'] >= 1);
});
