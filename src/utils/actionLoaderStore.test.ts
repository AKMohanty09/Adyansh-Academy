import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearActionLoaders,
  inferActionLabel,
  runWithActionLoader,
  startActionLoader,
  stopActionLoader,
  subscribeActionLoader,
  type ActionLoaderSnapshot,
} from './actionLoaderStore.js';

test('actionLoaderStore tracks concurrent actions cleanly and clears on stop', () => {
  clearActionLoaders();
  let latest: ActionLoaderSnapshot = { entries: [], activeCount: 0, current: null };
  const unsub = subscribeActionLoader((snap) => {
    latest = snap;
  });

  const a = startActionLoader('Creating course', { detail: 'Saving course...' });
  assert.equal(latest.activeCount, 1);
  assert.equal(latest.current?.label, 'Creating course');

  const b = startActionLoader('Uploading image');
  assert.equal(latest.activeCount, 2);
  assert.equal(latest.current?.label, 'Uploading image');

  stopActionLoader(b);
  assert.equal(latest.activeCount, 1);
  assert.equal(latest.current?.label, 'Creating course');

  stopActionLoader(a);
  assert.equal(latest.activeCount, 0);
  assert.equal(latest.current, null);

  unsub();
});

test('runWithActionLoader always stops even when the task throws', async () => {
  clearActionLoaders();
  let latestCount = -1;
  const unsub = subscribeActionLoader((s) => {
    latestCount = s.activeCount;
  });

  const ok = await runWithActionLoader('Saving settings', async () => {
    assert.equal(latestCount, 1);
    return 42;
  });
  assert.equal(ok, 42);
  assert.equal(latestCount, 0);

  await assert.rejects(
    () =>
      runWithActionLoader('Deleting course', async () => {
        assert.equal(latestCount, 1);
        throw new Error('network error');
      }),
    /network error/,
  );
  assert.equal(latestCount, 0);
  unsub();
});

test('inferActionLabel maps common routes and methods to clear user-facing labels', () => {
  assert.equal(inferActionLabel('POST', '/api/admin/courses').label, 'Creating course');
  assert.equal(inferActionLabel('PATCH', '/api/admin/courses/123').label, 'Updating course');
  assert.equal(inferActionLabel('DELETE', '/api/admin/courses/123').label, 'Deleting course');
  assert.equal(inferActionLabel('POST', '/api/admin/media/upload').label, 'Uploading image');
  assert.equal(inferActionLabel('PATCH', '/api/admin/settings').label, 'Saving platform settings');
  assert.equal(inferActionLabel('POST', '/api/admin/coupons').label, 'Creating coupon');
  assert.equal(inferActionLabel('POST', '/api/admin/announcements').label, 'Sending announcement');
  assert.equal(inferActionLabel('POST', '/api/student/checkout/c1/create-order').label, 'Preparing checkout');
  assert.equal(inferActionLabel('POST', '/api/admin/unknown').label, 'Processing request');
});
