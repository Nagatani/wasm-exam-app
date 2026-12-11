import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampLayout, DEFAULT_TASK_LAYOUT, parseTaskLayout } from './taskLayout.ts';

describe('clampLayout', () => {
  it('keeps each side within 15–50%', () => {
    assert.deepEqual(clampLayout({ left: 5, right: 80 }), { left: 15, right: 50 });
  });

  it('leaves the editor at least 25%: the side just moved gives way', () => {
    assert.deepEqual(clampLayout({ left: 45, right: 40 }, 'left'), { left: 35, right: 40 });
    assert.deepEqual(clampLayout({ left: 45, right: 40 }, 'right'), { left: 45, right: 30 });
  });

  it('replaces non-numbers with the default', () => {
    assert.deepEqual(clampLayout({ left: Number.NaN, right: 20 }), { left: DEFAULT_TASK_LAYOUT.left, right: 20 });
  });
});

describe('parseTaskLayout', () => {
  it('defaults for missing or broken data', () => {
    assert.deepEqual(parseTaskLayout(null), DEFAULT_TASK_LAYOUT);
    assert.deepEqual(parseTaskLayout('{'), DEFAULT_TASK_LAYOUT);
    assert.deepEqual(parseTaskLayout('{"left":"30"}'), DEFAULT_TASK_LAYOUT);
  });

  it('accepts and clamps stored values', () => {
    assert.deepEqual(parseTaskLayout('{"left":25,"right":30}'), { left: 25, right: 30 });
    assert.deepEqual(parseTaskLayout('{"left":60,"right":10}'), { left: 50, right: 15 });
  });
});
