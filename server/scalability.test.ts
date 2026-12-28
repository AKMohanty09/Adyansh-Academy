import test from 'node:test';
import assert from 'node:assert/strict';
import { signToken, verifyToken, revokeToken } from './security.ts';
import { BackgroundJobQueue } from './jobQueue.ts';
import { appCache } from './cache.ts';
import {
  emitRealtimeEvent,
  getRealtimeInstanceId,
  registerRealtimeBroadcaster,
} from './realtime.ts';
import { buildDefaultSettings } from './store.ts';

test('token revocation immediately invalidates signed jti tokens', () => {
  const token = signToken({ sub: 'adm_test_1', role: 'admin', name: 'Test Admin' }, 15);
  const before = verifyToken(token);
  assert.ok(before);
  assert.equal(before.sub, 'adm_test_1');
  assert.ok(before.jti);

  const revoked = revokeToken(token);
  assert.equal(revoked.revoked, true);
  assert.equal(revoked.jti, before.jti);
  assert.ok((revoked.ttlSeconds ?? 0) > 0);

  // Subsequent verification must reject revoked token
  assert.equal(verifyToken(token), null);

  // Invalid / missing token returns revoked: false cleanly
  assert.equal(revokeToken(undefined).revoked, false);
  assert.equal(revokeToken('invalid.token').revoked, false);
});

test('BackgroundJobQueue deduplicates concurrent jobs with identical dedupeKey and allows re-enqueue after completion', async () => {
  const queue = new BackgroundJobQueue(2);
  let runs = 0;
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const firstId = queue.enqueue(
    'sync_report',
    async () => {
      runs += 1;
      await gate;
    },
    { dedupeKey: 'report:daily:2026-12-28' },
  );

  const dupId = queue.enqueue(
    'sync_report',
    async () => {
      runs += 1;
    },
    { dedupeKey: 'report:daily:2026-12-28' },
  );

  assert.notEqual(firstId, dupId);
  assert.equal(dupId, 'deduped:report:daily:2026-12-28');
  assert.equal(queue.getStats().skippedDuplicates, 1);

  releaseFirst();
  await queue.drain(2000);
  assert.equal(runs, 1);
  assert.equal(queue.getStats().completed, 1);

  // After completion, key is freed — the same queue accepts the key again
  const queue2 = new BackgroundJobQueue(2);
  let runs2 = 0;
  let resolveFirst!: () => void;
  const firstDone = new Promise<void>((r) => { resolveFirst = r; });
  queue2.enqueue(
    'sync_report',
    async () => {
      runs2 += 1;
      resolveFirst();
    },
    { dedupeKey: 'k1' },
  );
  await firstDone;
  // Wait a tick for finally block to release activeDedupeKeys
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runs2, 1);

  const idAfter = queue2.enqueue('sync_report', async () => { runs2 += 1; }, { dedupeKey: 'k1' });
  assert.ok(!idAfter.startsWith('deduped:'));
  await queue2.drain(2000);
  assert.equal(runs2, 2);
});

test('appCache.acquireLock and releaseLock enforce mutual exclusion in memory', async () => {
  const lockKey = `test:lock:${Date.now()}`;
  try {
    const first = await appCache.acquireLock(lockKey, 15, 'owner-a');
    assert.equal(first, true);

    const second = await appCache.acquireLock(lockKey, 15, 'owner-b');
    assert.equal(second, false);

    await appCache.releaseLock(lockKey);

    const third = await appCache.acquireLock(lockKey, 15, 'owner-c');
    assert.equal(third, true);
  } finally {
    await appCache.releaseLock(lockKey);
  }
});

test('realtime broadcaster delivers locally with skipRelay and swallows socket exceptions', () => {
  const instanceId = getRealtimeInstanceId();
  assert.ok(instanceId.startsWith('inst_'));

  const received: Array<{ event: string; payload: unknown; skipRelay?: boolean }> = [];
  registerRealtimeBroadcaster((event, payload, options) => {
    received.push({ event, payload, skipRelay: options?.skipRelay });
  });

  try {
    emitRealtimeEvent('course:updated', { courseId: 'c_1' });
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'course:updated');
    assert.deepEqual(received[0].payload, { courseId: 'c_1' });
    assert.equal(received[0].skipRelay, true);

    // Must not throw when broadcaster throws
    registerRealtimeBroadcaster(() => {
      throw new Error('socket closed');
    });
    assert.doesNotThrow(() => emitRealtimeEvent('student:updated', { id: 's_1' }));
  } finally {
    registerRealtimeBroadcaster(null);
  }
});

test('store default settings align rateLimitPerMinute to 180', () => {
  const defaults = buildDefaultSettings();
  assert.equal(defaults.rateLimitPerMinute, 180);
});
