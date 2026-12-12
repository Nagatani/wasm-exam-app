import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neededHeavyRuntimes } from './runtimeNeeds.ts';

const exam = (languages: string[], o: Partial<{ closed: boolean; notYetOpen: boolean; canStart: boolean }> = {}) =>
  ({ languages, closed: false, notYetOpen: false, canStart: true, ...o }) as never;

test('nothing heavy when only JS/TS/Java are used', () => {
  assert.deepEqual(neededHeavyRuntimes([exam(['JS', 'TS', 'JAVA'])], [{ languages: ['JS'] } as never]), []);
});

test('collects C and Python from open exams and practice sets, in a fixed order', () => {
  assert.deepEqual(
    neededHeavyRuntimes([exam(['PYTHON'])], [{ languages: ['C', 'JS'] } as never]),
    ['C', 'PYTHON'],
  );
});

test('ignores closed exams and exams the student can no longer start', () => {
  assert.deepEqual(
    neededHeavyRuntimes(
      [exam(['C'], { closed: true }), exam(['PYTHON'], { canStart: false })],
      [],
    ),
    [],
  );
});

test('counts exams that are not open yet', () => {
  assert.deepEqual(neededHeavyRuntimes([exam(['C'], { canStart: false, notYetOpen: true })], []), ['C']);
});
