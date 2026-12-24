import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundaryCandidates, boundaryInputs, comparisonConstants } from './boundaryInputs.ts';

// The draft seen in the dev check: inputs 20 / 10 / 30 / 1 never probe 19 / 21.
const PY = `n = int(input())
if n % 2 == 0:
    print(n // 2)
elif n >= 20:
    print(n - 10)
else:
    print(n + 10)
`;

test('constants compared against, in order, across languages and both sides', () => {
  assert.deepEqual(comparisonConstants(PY), [0, 20]);
  assert.deepEqual(comparisonConstants('if (60 <= score && score < 80) {}'), [60, 80]);
  assert.deepEqual(comparisonConstants('while (i !== -1 && x === 3) {}'), [-1, 3]);
});

test('arrows, shifts, assignments, decimals and identifiers are not comparisons', () => {
  assert.deepEqual(comparisonConstants('const f = (a) => 5; p->x = 2; y = x >> 2; z = 1 << 3; w = 7;'), []);
  assert.deepEqual(comparisonConstants('if (x > 2.5 || y < a1) {}'), []);
  assert.deepEqual(comparisonConstants('if (x >= 1e3) {}'), []);
  assert.deepEqual(comparisonConstants('if (n % 2 == 0 && x < 2 * k && 3 + y > 1) {}'), [0, 1]);
});

test('boundary inputs around each constant, skipping existing and negative ones', () => {
  assert.deepEqual(boundaryInputs(PY, ['20', '10', '30', '1']), ['0', '19', '21']);
  assert.deepEqual(boundaryInputs(PY, ['20\n', '1\n']), ['0\n', '19\n', '21\n']);
  assert.deepEqual(boundaryInputs(PY, ['-5', '20']), ['-1', '0', '1', '19', '21']);
});

test('nothing for multi-value inputs, empty inputs, or no comparisons', () => {
  assert.deepEqual(boundaryInputs(PY, ['1 2', '3']), []);
  assert.deepEqual(boundaryInputs(PY, []), []);
  assert.deepEqual(boundaryInputs('print(int(input()) * 2)', ['1', '2']), []);
});

test('at most `max` inputs', () => {
  const code = 'if (n < 10 || n > 20 || n == 30 || n == 40) {}';
  assert.equal(boundaryInputs(code, ['5'], 4).length, 4);
});

test('candidates for several integers replace one place at a time', () => {
  const code = 'if a >= 5: pass';
  assert.deepEqual(boundaryCandidates(code, ['3 8\n']), ['4 8\n', '5 8\n', '6 8\n', '3 4\n', '3 5\n', '3 6\n']);
  assert.deepEqual(boundaryCandidates(code, ['7']), ['4', '5', '6']);
});

test('candidates leave a leading count alone and skip what cannot be varied', () => {
  const code = 'if x > 0: pass';
  assert.deepEqual(boundaryCandidates(code, ['3\n1 2 3']), ['3\n0 2 3']);
  assert.deepEqual(boundaryCandidates(code, ['2\n5 6\n7 8']), ['2\n0 6\n7 8', '2\n1 6\n7 8']);
  assert.deepEqual(boundaryCandidates(code, ['abc 3']), []);
  assert.equal(boundaryCandidates('x > 1 or x > 9 or x > 20', ['1 2 3'], 5).length, 5);
});
