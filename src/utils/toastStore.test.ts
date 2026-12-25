import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearToasts,
  dismissToast,
  getToasts,
  pauseToastTimer,
  pushToast,
  resumeToastTimer,
  subscribeToasts,
  toast,
  updateToast,
} from './toastStore';

test('pushToast adds messages, ignores blank strings, and dismisses immediately', () => {
  clearToasts();
  assert.equal(pushToast('success', '   ', { durationMs: 0 }), null);
  const first = pushToast('success', 'Course saved successfully', {
    title: 'Saved',
    description: 'All changes synced live.',
    durationMs: 0,
    nowMs: 1000,
  });
  const second = pushToast('error', 'Failed to delete item', { durationMs: 0, nowMs: 1100 });
  assert.ok(first && second);
  assert.equal(first.title, 'Saved');
  assert.equal(first.description, 'All changes synced live.');
  assert.equal(first.count, 1);
  assert.equal(getToasts().length, 2);

  dismissToast(first.id, true);
  assert.equal(getToasts().length, 1);
  assert.equal(getToasts()[0].id, second.id);
  clearToasts();
});

test('pushToast deduplicates identical recent toasts with repeat count and caps active stack at 5', () => {
  clearToasts();
  const observedCounts: number[] = [];
  const unsub = subscribeToasts((items) => observedCounts.push(items.length));

  pushToast('info', 'Synced', { durationMs: 0, nowMs: 1000 });
  const deduped = pushToast('info', 'Synced', { durationMs: 0, nowMs: 1500 });
  assert.equal(getToasts().length, 1);
  assert.equal(deduped?.count, 2);

  pushToast('success', 'Two', { durationMs: 0, nowMs: 2000 });
  pushToast('success', 'Three', { durationMs: 0, nowMs: 2100 });
  pushToast('success', 'Four', { durationMs: 0, nowMs: 2200 });
  pushToast('success', 'Five', { durationMs: 0, nowMs: 2300 });
  pushToast('success', 'Six', { durationMs: 0, nowMs: 2400 });

  const current = getToasts();
  assert.equal(current.length, 5);
  assert.equal(current.some((t) => t.message === 'Synced'), false);
  assert.equal(current[4].message, 'Six');
  assert.ok(observedCounts.length >= 2);

  unsub();
  clearToasts();
});

test('pauseToastTimer and resumeToastTimer preserve accurate remaining countdown', () => {
  clearToasts();
  const item = pushToast('info', 'Auto dismiss test', { durationMs: 4000, nowMs: 1000 });
  assert.ok(item);

  pauseToastTimer(item.id, 2200);
  const paused = getToasts()[0];
  assert.equal(paused.paused, true);
  assert.equal(paused.remainingMs, 2800);
  assert.equal(paused.timerStartedAt, null);

  resumeToastTimer(item.id, 5000);
  const resumed = getToasts()[0];
  assert.equal(resumed.paused, false);
  assert.equal(resumed.remainingMs, 2800);
  assert.equal(resumed.timerStartedAt, 5000);
  clearToasts();
});

test('updateToast and toast.promise transition loading toast smoothly to success or error', async () => {
  clearToasts();
  const loadingItem = toast.loading('Uploading statement...', { nowMs: 1000 });
  assert.ok(loadingItem);
  assert.equal(loadingItem.variant, 'loading');
  assert.equal(loadingItem.durationMs, 0);

  const done = updateToast(loadingItem.id, {
    variant: 'success',
    message: 'Statement matched 3 orders.',
  });
  assert.ok(done);
  assert.equal(done.variant, 'success');
  assert.equal(done.message, 'Statement matched 3 orders.');
  assert.ok(done.durationMs > 0);
  clearToasts();

  const val = await toast.promise(Promise.resolve(42), {
    loading: 'Saving...',
    success: (v) => `Saved ${v} items`,
    error: 'Save failed',
  });
  assert.equal(val, 42);
  assert.equal(getToasts()[0].variant, 'success');
  assert.equal(getToasts()[0].message, 'Saved 42 items');
  clearToasts();

  await assert.rejects(
    toast.promise(Promise.reject(new Error('Network down')), {
      loading: 'Syncing...',
      success: 'Synced',
      error: (err) => (err instanceof Error ? err.message : 'Failed'),
    }),
    /Network down/,
  );
  assert.equal(getToasts()[0].variant, 'error');
  assert.equal(getToasts()[0].message, 'Network down');
  clearToasts();
});
