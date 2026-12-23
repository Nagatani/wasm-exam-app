import assert from 'node:assert/strict';
import { it } from 'node:test';
import { changedFields } from './changedFields.ts';

it('keeps only what changed, with what it held', () => {
  const saved = { title: 'A', points: 10, tags: ['x'], closesAt: null as string | null };
  assert.deepEqual(changedFields(saved, { ...saved, points: 20, tags: ['x', 'y'] }), {
    points: 20,
    tags: ['x', 'y'],
    expected: { points: 10, tags: ['x'] },
  });
  assert.deepEqual(changedFields(saved, { ...saved, tags: ['x'] }), { expected: {} });
});

it('a cleared field is sent as null, a missing one equals null', () => {
  assert.deepEqual(changedFields<{ note: string | null }>({ note: 'n' }, { note: null }), {
    note: null,
    expected: { note: 'n' },
  });
  assert.deepEqual(changedFields<{ note: string | null }>({}, { note: null }), { expected: {} });
});
