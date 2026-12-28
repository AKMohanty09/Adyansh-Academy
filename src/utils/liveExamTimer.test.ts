import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCircularTimerMetrics } from './liveExamTimer.ts';

test('computeCircularTimerMetrics shrinks boundary stroke monotonically toward zero', () => {
  const full = computeCircularTimerMetrics({ remainingSeconds: 30, totalSeconds: 30, radius: 26 });
  assert.equal(full.displaySeconds, 30);
  assert.equal(full.progress, 1);
  assert.equal(full.strokeDashoffset, 0);
  assert.equal(full.tone, 'normal');

  const half = computeCircularTimerMetrics({ remainingSeconds: 15, totalSeconds: 30, radius: 26 });
  assert.equal(half.displaySeconds, 15);
  assert.ok(Math.abs(half.progress - 0.5) < 1e-6);
  assert.ok(Math.abs(half.strokeDashoffset - half.circumference * 0.5) < 1e-6);
  assert.equal(half.tone, 'normal');

  const warn = computeCircularTimerMetrics({ remainingSeconds: 9, totalSeconds: 30, radius: 26 });
  assert.equal(warn.tone, 'warning');
  assert.ok(warn.strokeDashoffset > half.strokeDashoffset);

  const crit = computeCircularTimerMetrics({ remainingSeconds: 4.2, totalSeconds: 30, radius: 26 });
  assert.equal(crit.displaySeconds, 5);
  assert.equal(crit.tone, 'critical');
  assert.ok(crit.strokeDashoffset > warn.strokeDashoffset);

  const empty = computeCircularTimerMetrics({ remainingSeconds: 0, totalSeconds: 30, radius: 26 });
  assert.equal(empty.displaySeconds, 0);
  assert.equal(empty.progress, 0);
  assert.ok(Math.abs(empty.strokeDashoffset - empty.circumference) < 1e-6);
});

test('computeCircularTimerMetrics clamps out-of-range inputs safely', () => {
  const over = computeCircularTimerMetrics({ remainingSeconds: 99, totalSeconds: 20, radius: 20 });
  assert.equal(over.displaySeconds, 20);
  assert.equal(over.progress, 1);

  const under = computeCircularTimerMetrics({ remainingSeconds: -5, totalSeconds: 20, radius: 20 });
  assert.equal(under.displaySeconds, 0);
  assert.equal(under.progress, 0);
});
