import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFloatingPosition } from './pickerPosition';

test('computeFloatingPosition keeps popover strictly inside viewport when opening above trigger', () => {
  // Trigger sits near the bottom of a short 560px screen (common on mobile / teacher dialog)
  const pos = computeFloatingPosition({
    rect: { top: 480, bottom: 520, left: 20 },
    viewportWidth: 390,
    viewportHeight: 560,
    estimatedWidth: 320,
    estimatedHeight: 460,
    actualHeight: 500,
    margin: 10,
    gap: 6,
  });

  assert.equal(pos.openUp, true);
  assert.ok(pos.top >= 10, `expected top >= 10, got ${pos.top}`);
  assert.ok(pos.top + pos.maxHeight <= 550, `expected top+maxHeight <= 550, got ${pos.top + pos.maxHeight}`);
});

test('computeFloatingPosition clamps popover horizontally and vertically on tight viewports', () => {
  const pos = computeFloatingPosition({
    rect: { top: 100, bottom: 140, left: 310 },
    viewportWidth: 390,
    viewportHeight: 400,
    estimatedWidth: 320,
    estimatedHeight: 420,
    margin: 10,
    gap: 6,
  });

  assert.ok(pos.left >= 10);
  assert.ok(pos.left + 320 <= 380);
  assert.ok(pos.top >= 10);
  assert.ok(pos.maxHeight <= 380);
});

test('computeFloatingPosition opens below when sufficient space exists', () => {
  const pos = computeFloatingPosition({
    rect: { top: 60, bottom: 100, left: 40 },
    viewportWidth: 1440,
    viewportHeight: 900,
    estimatedWidth: 308,
    estimatedHeight: 350,
  });

  assert.equal(pos.openUp, false);
  assert.equal(pos.top, 106);
  assert.equal(pos.left, 40);
});
