import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCountdown, timeLevel } from './countdown.ts';

test('formatCountdown shows hours only when there are any', () => {
  assert.equal(formatCountdown(59_999), '00:59');
  assert.equal(formatCountdown(60 * 60_000), '1:00:00');
  assert.equal(formatCountdown(61 * 60_000 + 5_000), '1:01:05');
  assert.equal(formatCountdown(-5), '00:00');
});

test('timeLevel changes at 5 minutes, 1 minute and 0', () => {
  assert.equal(timeLevel(5 * 60_000), 'normal');
  assert.equal(timeLevel(5 * 60_000 - 1), 'low');
  assert.equal(timeLevel(60_000), 'low');
  assert.equal(timeLevel(59_999), 'critical');
  assert.equal(timeLevel(0), 'up');
});
