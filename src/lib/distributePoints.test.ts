import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { distributePoints } from './distributePoints.ts';

describe('distributePoints', () => {
  it('adds up to the total, the last tasks taking the remainder', () => {
    assert.deepEqual(distributePoints(100, 3), [33, 33, 34]);
    assert.deepEqual(distributePoints(100, 8), [12, 12, 12, 12, 13, 13, 13, 13]);
    assert.deepEqual(distributePoints(100, 5), [20, 20, 20, 20, 20]);
    assert.deepEqual(distributePoints(2, 3), [0, 1, 1]);
    assert.deepEqual(distributePoints(10, 0), []);
  });
});
