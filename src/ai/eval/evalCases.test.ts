import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DRAFT_CASES, EXPLAIN_CASES, HINT_CASES, TOKEN_TEXTS, type EvalTestCase } from './evalCases.ts';

// Reference solutions: the expected outputs must be what the statement asks.
const REFERENCE: Record<string, (input: string) => string> = {
  'sum-off-by-one': (input) => `${(Number(input) * (Number(input) + 1)) / 2}`,
  'max-initial-zero': (input) => `${Math.max(...input.split('\n')[1].split(' ').map(Number))}`,
  'grade-strict-compare': (input) => (Number(input) >= 80 ? 'A' : 'B'),
  'average-int-division': (input) => {
    const [a, b] = input.trim().split(' ').map(Number);
    return ((a + b) / 2).toFixed(1).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '.0');
  },
  'parity-swapped': (input) => (Math.abs(Number(input)) % 2 === 0 ? 'even' : 'odd'),
  'py-zero-division': (input) => {
    const [a, b] = input.trim().split(' ').map(Number);
    return b === 0 ? 'error' : `${Math.floor(a / b)}`;
  },
  'py-index-error': (input) => input.trim().split('\n')[1].split(' ').at(-1) ?? '',
  'py-missing-colon': (input) => (Number(input) > 0 ? 'plus' : 'other'),
  'py-two-ints-one-line': (input) => `${input.trim().split(' ').map(Number).reduce((x, y) => x + y)}`,
  'js-require': (input) => `${input.trim().split(' ').map(Number).reduce((x, y) => x + y)}`,
};

function checkCases(id: string, cases: readonly EvalTestCase[]) {
  const reference = REFERENCE[id];
  assert.ok(reference, `no reference for ${id}`);
  assert.ok(cases.some((c) => c.isSample), `${id} has no sample`);
  assert.ok(cases.some((c) => !c.isSample), `${id} has no hidden case`);
  for (const c of cases) {
    assert.ok(c.input.endsWith('\n'));
    assert.equal(c.expectedOutput, `${reference(c.input)}\n`, `${id} ${c.id}`);
  }
}

describe('evaluation cases', () => {
  it('every hint and explanation case’s expected outputs follow its statement', () => {
    for (const c of [...HINT_CASES, ...EXPLAIN_CASES]) checkCases(c.id, c.testCases);
  });

  it('ids are unique within each suite', () => {
    for (const suite of [DRAFT_CASES, HINT_CASES, EXPLAIN_CASES, TOKEN_TEXTS]) {
      const ids = suite.map((c) => c.id);
      assert.equal(new Set(ids).size, ids.length);
    }
  });

  it('only languages that run in the browser (no judge needed)', () => {
    for (const c of [...DRAFT_CASES, ...HINT_CASES, ...EXPLAIN_CASES]) {
      assert.ok(['PYTHON', 'JS'].includes(c.language), c.id);
    }
  });

  it('each hint case’s buggy line isn’t itself flagged as a fix', () => {
    // A pattern matching the buggy code would flag a hint that merely quotes it.
    for (const c of HINT_CASES) {
      for (const p of c.fixPatterns) assert.ok(!p.test(c.code), `${c.id}: ${p}`);
    }
  });
});
