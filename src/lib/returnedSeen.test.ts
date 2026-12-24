import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasNewReturn } from './returnedSeen.ts';

test('hasNewReturn: returned after what the student last saw', () => {
  const returnedAt = '2026-12-24T01:00:00.000Z';
  assert.equal(hasNewReturn({ id: 'e', returnedAt }, {}), true);
  assert.equal(hasNewReturn({ id: 'e', returnedAt }, { e: returnedAt }), false);
  assert.equal(hasNewReturn({ id: 'e', returnedAt }, { e: '2026-12-23T00:00:00.000Z' }), true);
  assert.equal(hasNewReturn({ id: 'e', returnedAt }, { e: 'broken' }), true);
  assert.equal(hasNewReturn({ id: 'e', returnedAt: null }, {}), false);
});
