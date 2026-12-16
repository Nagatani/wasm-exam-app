import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXT_WINDOW_TOKENS,
  estimateTokens,
  fitPromptParts,
  promptBudget,
  PromptTooLongError,
  renderWithinBudget,
  TRUNCATION_MARK,
  truncateToTokens,
} from './promptBudget.ts';

test('estimateTokens counts a Japanese character, a digit or the space after one as a token and other ASCII at 2.5 characters', () => {
  assert.equal(estimateTokens(''), 0);
  // Qwen tokenizes digits one by one (measured: 40 lines of two numbers).
  assert.equal(estimateTokens('12 345'), 6); // 5 digits + the space after one
  assert.ok(estimateTokens(Array.from({ length: 40 }, (_, i) => `${(i * 37) % 101} ${(i * 53) % 97}`).join('\n')) >= 231);
  assert.equal(estimateTokens('あいう'), 3);
  assert.equal(estimateTokens('abcde'), 2);
  assert.equal(estimateTokens('入力 n'), 3); // 2 + ceil(2 / 2.5)
});

test('truncateToTokens keeps the head (or the tail) within the budget, marked', () => {
  const text = 'あ'.repeat(1000);
  const head = truncateToTokens(text, 100);
  assert.ok(estimateTokens(head) <= 100);
  assert.ok(head.endsWith(TRUNCATION_MARK));
  assert.ok(head.startsWith('あああ'));
  const tail = truncateToTokens(`始${'い'.repeat(500)}終`, 50, 'tail');
  assert.ok(estimateTokens(tail) <= 50);
  assert.ok(tail.endsWith('終'));
  assert.ok(!tail.includes('始'));
  // Short enough: unchanged.
  assert.equal(truncateToTokens('short', 100), 'short');
});

test('fitPromptParts cuts the least important part first, never below its minimum', () => {
  const parts = {
    tests: { text: 'て'.repeat(500), minTokens: 100 },
    statement: { text: 'も'.repeat(500), minTokens: 300 },
  };
  // 1000 + fixed 10 over a budget of 800: 210 must go, all from `tests`.
  const a = fitPromptParts('x'.repeat(25), parts, ['tests', 'statement'], 800);
  assert.deepEqual(a.truncated, ['tests']);
  assert.equal(a.parts.statement, parts.statement.text);
  assert.ok(estimateTokens(a.parts.tests) <= 290);
  // A bigger overflow takes `tests` to its minimum, then cuts `statement`.
  const b = fitPromptParts('', parts, ['tests', 'statement'], 500);
  assert.deepEqual(b.truncated, ['tests', 'statement']);
  assert.ok(estimateTokens(b.parts.tests) + estimateTokens(b.parts.statement) <= 500);
  assert.ok(estimateTokens(b.parts.tests) <= 100);
  // Fits already: nothing is cut.
  assert.deepEqual(fitPromptParts('', parts, ['tests', 'statement'], 2000).truncated, []);
});

test('fitPromptParts refuses when even the minimums do not fit', () => {
  const parts = { a: { text: 'あ'.repeat(500), minTokens: 400 } };
  assert.throws(() => fitPromptParts('い'.repeat(200), parts, ['a'], 500), PromptTooLongError);
});

test('renderWithinBudget fits system + message + reply into the context window', () => {
  const system = 'し'.repeat(1000);
  const maxReply = 2048;
  const user = renderWithinBudget(
    system,
    {
      statement: { text: 'ぶ'.repeat(3500), minTokens: 250 },
      solution: { text: 'x = 1\n'.repeat(700), minTokens: 150 },
    },
    ['solution', 'statement'],
    maxReply,
    (p) => `【問題文】\n${p.statement}\n\n【解答例】\n${p.solution}`,
  );
  assert.ok(user.startsWith('【問題文】\nぶ'));
  assert.ok(user.includes('【解答例】'));
  assert.ok(estimateTokens(system) + estimateTokens(user) <= promptBudget(maxReply));
  assert.ok(estimateTokens(system) + estimateTokens(user) + maxReply < CONTEXT_WINDOW_TOKENS);
});
