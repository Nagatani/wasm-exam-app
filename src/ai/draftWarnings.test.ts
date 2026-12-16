import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftWarnings, starterHasProblem, type DraftForWarnings } from './draftWarnings.ts';

function draft(over: Partial<DraftForWarnings> = {}): DraftForWarnings {
  return {
    statementMarkdown: '整数 n を読み、2倍を出力せよ。',
    starterCode: 'n = int(input())\n',
    solutionCode: 'n = int(input())\nprint(n * 2)\n',
    verified: [
      { input: '1\n', expectedOutput: '2\n' },
      { input: '5\n', expectedOutput: '10\n' },
    ],
    unverifiedJava: false,
    language: 'PYTHON',
    ...over,
  };
}

test('a sound draft has no warnings', () => {
  assert.deepEqual(draftWarnings(draft()), []);
});

test('a solution that prints nothing is reported', () => {
  const w = draftWarnings(draft({ verified: [{ input: '1', expectedOutput: '' }, { input: '2', expectedOutput: '\n' }] }));
  assert.equal(w.length, 1);
  assert.match(w[0], /何も出力しません/);
});

test('the same output for different inputs is reported, but not for one input or repeated inputs', () => {
  const same = [
    { input: '1', expectedOutput: '15' },
    { input: '2', expectedOutput: '15\n' },
  ];
  assert.match(draftWarnings(draft({ verified: same }))[0], /すべて同じ値/);
  assert.deepEqual(draftWarnings(draft({ verified: [same[0]] })), []);
  assert.deepEqual(draftWarnings(draft({ verified: [same[0], { input: '1\n', expectedOutput: '15' }] })), []);
});

test('Java without a judge (empty outputs on purpose) is not reported', () => {
  const w = draftWarnings(
    draft({ unverifiedJava: true, verified: [{ input: '1', expectedOutput: '' }, { input: '2', expectedOutput: '' }] }),
  );
  assert.deepEqual(w, []);
});

test('starter code equal to the solution (modulo whitespace) is reported', () => {
  const w = draftWarnings(draft({ starterCode: 'n = int(input())  \r\nprint(n * 2)' }));
  assert.equal(w.length, 1);
  assert.match(w[0], /初期コードが解答例と同じ/);
  assert.deepEqual(draftWarnings(draft({ starterCode: '' })), []);
});

test('a statement quoting the ねらい is reported', () => {
  const w = draftWarnings(draft({ statementMarkdown: '## 学習のねらい\n- while 文\n\n問題…' }));
  assert.equal(w.length, 1);
  assert.match(w[0], /ねらい/);
});

test('Chinese or Korean text in the code or statement is reported, Japanese is not', () => {
  const w = draftWarnings(
    draft({ starterCode: 'def main():\n    n = int(input())\n    # 在這裡寫入邏輯\n', solutionCode: '# 输入一个整数\nn = int(input())\nprint(n * 2)\n' }),
  );
  assert.equal(w.length, 1);
  assert.match(w[0], /初期コード・解答例に中国語/);
  assert.match(w[0], /在這裡寫入邏輯/);
  assert.match(draftWarnings(draft({ statementMarkdown: '정수 n 을 입력' }))[0], /問題文に/);
  const japanese = draftWarnings(
    draft({
      statementMarkdown: '整数を読み、過去の記録と進捗を数える。請求書の写しを輸入する。',
      starterCode: '# 入力処理を書く\nn = int(input())\n',
    }),
  );
  assert.deepEqual(japanese, []);
});

test('a JS/TS draft using Node.js APIs is reported', () => {
  const nodeSolution = "const lines = require('fs').readFileSync(0, 'utf8').split('\\n');\nprint(lines[0]);\n";
  const w = draftWarnings(draft({ language: 'JS', solutionCode: nodeSolution, starterCode: '' }));
  assert.equal(w.length, 1);
  assert.match(w[0], /解答例が Node\.js の機能/);
  const ts = draftWarnings(draft({ language: 'TS', starterCode: 'process.stdin.on("data", () => {});\n' }));
  assert.match(ts[0], /初期コードが Node\.js/);
  // The same text in Python is not a JS idiom.
  assert.deepEqual(draftWarnings(draft({ solutionCode: 'import sys\nprint(sys.stdin.read())\n' })), []);
  // readline()/print() is fine.
  assert.deepEqual(
    draftWarnings(draft({ language: 'JS', solutionCode: 'const n = Number(readline());\nprint(n * 2);\n', starterCode: '' })),
    [],
  );
});

test('a JS/TS draft defining readline()/print() itself is reported', () => {
  const own = "function readline() {\n  return '';\n}\nconst n = Number(readline());\nprint(n);\n";
  const w = draftWarnings(draft({ language: 'JS', solutionCode: own, starterCode: "const readline = () => '';\n" }));
  assert.equal(w.length, 1);
  assert.match(w[0], /解答例（readline）・初期コード（readline）が、入出力用に用意されている関数を自分で定義しています/);
});

test('starterHasProblem: Node.js APIs, its own readline() or a copy of the solution', () => {
  const ok = { language: 'JS' as const, solutionCode: 'const n = Number(readline());\nprint(n * 2);\n' };
  assert.equal(starterHasProblem({ ...ok, starterCode: '// ここに書く\nconst n = Number(readline());\n' }), false);
  assert.equal(starterHasProblem({ ...ok, starterCode: "const readline = require('readline');\n" }), true);
  assert.equal(starterHasProblem({ ...ok, starterCode: "function readline() { return ''; }\n" }), true);
  assert.equal(starterHasProblem({ ...ok, starterCode: ok.solutionCode }), true);
  assert.equal(starterHasProblem({ ...ok, starterCode: '' }), false);
});
