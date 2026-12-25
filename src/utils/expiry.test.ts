import test from 'node:test';
import assert from 'node:assert/strict';
import { computeExpiryVisuals, interpolateExpiryColor } from './expiry';

test('interpolateExpiryColor smoothly shifts from red through orange to green', () => {
  const red = interpolateExpiryColor(0, true);
  const orange = interpolateExpiryColor(0.35, true);
  const green = interpolateExpiryColor(1, true);
  assert.equal(red.color, 'rgb(255, 138, 128)');
  assert.equal(orange.color, 'rgb(255, 183, 77)');
  assert.equal(green.color, 'rgb(110, 231, 183)');
});

test('computeExpiryVisuals grows progress width as expiry approaches', () => {
  const nowMs = Date.parse('2026-12-23T00:00:00Z');
  const plenty = computeExpiryVisuals({
    expiresAt: new Date(nowMs + 180 * 86_400_000).toISOString(),
    daysLeft: 180,
    validityDays: 200,
    isDark: true,
    nowMs,
  });
  const soon = computeExpiryVisuals({
    expiresAt: new Date(nowMs + 5 * 86_400_000).toISOString(),
    daysLeft: 5,
    validityDays: 200,
    isDark: true,
    nowMs,
  });
  assert.ok(soon.elapsedPercent > plenty.elapsedPercent);
  assert.equal(plenty.label, '180d left');
  assert.equal(soon.label, '5d left');
});

test('computeExpiryVisuals handles zero days remaining cleanly', () => {
  const expired = computeExpiryVisuals({
    expiresAt: '2026-12-23T00:00:00Z',
    daysLeft: 0,
    validityDays: 90,
    isDark: false,
  });
  assert.equal(expired.elapsedPercent, 100);
  assert.equal(expired.label, 'Today');
  assert.equal(expired.remainingRatio, 0);
});

test('computeExpiryVisuals counts down strictly from enrollment grantedAt to expiresAt', () => {
  const enrolledMs = Date.parse('2026-12-01T00:00:00Z');
  const expiresIso = new Date(enrolledMs + 30 * 86_400_000).toISOString();

  const dayZero = computeExpiryVisuals({
    grantedAt: new Date(enrolledMs).toISOString(),
    expiresAt: expiresIso,
    isDark: true,
    nowMs: enrolledMs,
  });
  const dayFifteen = computeExpiryVisuals({
    grantedAt: new Date(enrolledMs).toISOString(),
    expiresAt: expiresIso,
    isDark: true,
    nowMs: enrolledMs + 15 * 86_400_000,
  });

  assert.equal(dayZero.daysLeft, 30);
  assert.equal(dayZero.elapsedPercent, 2);
  assert.equal(dayFifteen.daysLeft, 15);
  assert.equal(dayFifteen.elapsedPercent, 50);
  assert.ok(dayFifteen.enrolledDateLabel.length > 0);
});

test('computeExpiryVisuals decrements remaining days on the next IST calendar day', () => {
  // Enrolled late evening Dec 23 IST (2026-12-23T16:30:00Z == 22:00 IST) for 30 days
  const enrolledMs = Date.parse('2026-12-23T16:30:00Z');
  const expiresIso = new Date(enrolledMs + 30 * 86_400_000).toISOString();

  // Next morning Dec 24 IST (2026-12-24T04:00:00Z == 09:30 IST) — only 11.5h elapsed, still next day!
  const nextMorningMs = Date.parse('2026-12-24T04:00:00Z');
  const nextDay = computeExpiryVisuals({
    grantedAt: new Date(enrolledMs).toISOString(),
    expiresAt: expiresIso,
    isDark: true,
    nowMs: nextMorningMs,
  });

  assert.equal(nextDay.daysLeft, 29);
  assert.equal(nextDay.label, '29d left');
  assert.ok(nextDay.elapsedPercent >= 3);
});
