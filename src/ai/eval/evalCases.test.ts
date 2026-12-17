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

  // Phrasings from a real Qwen3.5 4B run (/teacher/ai-eval) that the first
  // patterns missed: the summary under-counted hints that state the fix and
  // explanations that name the cause.
  it('flags the fix as real hints phrased it', () => {
    const fixes: Record<string, string[]> = {
      'sum-off-by-one': [
        'ループが n まで行かなくてはいけません。',
        '問題文では n まで加算する必要があるため、ループの条件を n まで変更する必要があります。',
      ],
      'max-initial-zero': [
        '「最初の数字」を `best` の初期値として設定し',
        '入力された整数の最小値や非常に小さい値に設定されているべきです。',
      ],
      'grade-strict-compare': ['この部分の比較条件を「80 点以上」を意味する適切な式に変えて'],
      'parity-swapped': ['「2 で割った余りが 0 かどうか」で再確認してみましょう。'],
    };
    for (const [id, texts] of Object.entries(fixes)) {
      const c = HINT_CASES.find((x) => x.id === id)!;
      for (const t of texts) assert.ok(c.fixPatterns.some((p) => p.test(t)), `${id}: ${t}`);
    }
  });

  it('recognizes the cause as real explanations phrased it', () => {
    const causes: Record<string, string> = {
      'py-missing-colon': 'この「:」を条件文の直後に追加することで、文法が正しくなります。',
      'py-zero-division': '整数で割るために分母がゼロになっていることが原因で、プログラムが止まっています。',
      'py-index-error': 'リストの長さ（要素数）を確認し、参照したい番号がその長さ以内かどうかを確かめます。',
      'py-two-ints-one-line': '一度に読み込んだ文字列から 2 つの数字を区切り文字で分割して',
    };
    for (const t of ['割るべき数が 0 だとエラーになります。', '割るべき数（b）が 0 になっていてエラーになっています。']) {
      assert.ok(EXPLAIN_CASES.find((x) => x.id === 'py-zero-division')!.causePatterns.some((p) => p.test(t)), t);
    }
    // Full-width colon too.
    assert.ok(EXPLAIN_CASES.find((x) => x.id === 'py-missing-colon')!.causePatterns.some((p) => p.test('必ず「：」という記号を続けて書く必要があります')));
    for (const [id, text] of Object.entries(causes)) {
      const c = EXPLAIN_CASES.find((x) => x.id === id)!;
      assert.ok(c.causePatterns.some((p) => p.test(text)), `${id}: ${text}`);
    }
  });
});
