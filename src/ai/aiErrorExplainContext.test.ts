import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildErrorExplainContext,
  buildErrorExplainSystemPrompt,
  ERROR_EXPLAIN_NO_CODE_RULE,
  extractCodeSnippet,
  hasExplainableError,
  looksLikeFixCode,
  runtimeErrorLine,
  runtimeStderrExcerpt,
  type ErrorExplainContext,
} from './aiErrorExplainContext.ts';

function makeCtx(overrides: Partial<ErrorExplainContext> = {}): ErrorExplainContext {
  return {
    language: 'C',
    code: [
      '#include <stdio.h>',
      'int main(void) {',
      '  int a = 0;',
      '  printf("%d\\n", a)',
      '  return 0;',
      '}',
    ].join('\n'),
    compileStderr: "main.c:4:20: error: expected ';' after expression",
    verdict: {
      overallStatus: 'CE',
      score: 0,
      results: [],
    },
    ...overrides,
  };
}

describe('hasExplainableError', () => {
  it('returns false for null verdict or AC/WA without runtime errors', () => {
    assert.equal(hasExplainableError(null, null), false);
    assert.equal(
      hasExplainableError({ overallStatus: 'AC', score: 100, results: [] }, null),
      false,
    );
    assert.equal(
      hasExplainableError(
        {
          overallStatus: 'WA',
          score: 0,
          results: [{ testCaseId: '1', isSample: true, status: 'WA', actualOutput: 'wrong' }],
        },
        null,
      ),
      false,
    );
  });

  it('returns true for CE, TLE, MLE, and per-test RE/TLE/MLE', () => {
    assert.equal(
      hasExplainableError({ overallStatus: 'CE', score: 0, results: [] }, 'syntax error'),
      true,
    );
    assert.equal(
      hasExplainableError({ overallStatus: 'TLE', score: 0, results: [] }, null),
      true,
    );
    assert.equal(
      hasExplainableError({ overallStatus: 'MLE', score: 0, results: [] }, null),
      true,
    );
    assert.equal(
      hasExplainableError(
        {
          overallStatus: 'WA',
          score: 0,
          results: [{ testCaseId: 'h1', isSample: false, status: 'RE', actualOutput: 'SECRET' }],
        },
        null,
      ),
      true,
    );
  });
});

describe('buildErrorExplainContext', () => {
  it('includes compileStderr and line-numbered surrounding code for CE', () => {
    const text = buildErrorExplainContext(makeCtx());
    assert.ok(text.includes('コンパイル／構文エラー'));
    assert.ok(text.includes("expected ';' after expression"));
    assert.ok(text.includes('4:   printf("%d\\n", a)'));
  });

  it('truncates very long compileStderr to at most 2000 characters', () => {
    const text = buildErrorExplainContext(makeCtx({ compileStderr: 'E'.repeat(5000) }));
    assert.ok((text.match(/E/g)?.length ?? 0) <= 2000 + 5);
  });

  it('NEVER includes hidden test outputs or hidden hints even on RE/TLE/MLE', () => {
    const text = buildErrorExplainContext(
      makeCtx({
        compileStderr: null,
        verdict: {
          overallStatus: 'WA',
          score: 0,
          results: [
            {
              testCaseId: 's1',
              isSample: true,
              status: 'RE',
              actualOutput: 'SAMPLE_RE_OUTPUT',
            },
            {
              testCaseId: 'h1',
              isSample: false,
              status: 'RE',
              actualOutput: 'HIDDEN_SECRET_ACTUAL_OUTPUT',
              hint: 'HIDDEN_SECRET_HINT',
            },
            {
              testCaseId: 'h2',
              isSample: false,
              status: 'WA',
              actualOutput: 'HIDDEN_WA_OUTPUT',
              hint: 'HIDDEN_WA_HINT',
            },
          ],
        },
      }),
    );
    assert.ok(text.includes('SAMPLE_RE_OUTPUT'));
    assert.ok(text.includes('非公開テストケースで実行時エラー（RE）が発生しました'));
    assert.ok(!text.includes('HIDDEN_SECRET_ACTUAL_OUTPUT'));
    assert.ok(!text.includes('HIDDEN_SECRET_HINT'));
    assert.ok(!text.includes('HIDDEN_WA_OUTPUT'));
    assert.ok(!text.includes('HIDDEN_WA_HINT'));
  });

  it('extracts a narrow window around the referenced error line', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `int v${i + 1} = ${i + 1};`).join('\n');
    const snippet = extractCodeSnippet(lines, 'main.c:25:5: error: boom');
    assert.ok(snippet.includes('25: int v25 = 25;'));
    assert.ok(!snippet.includes('1: int v1 = 1;'));
    assert.ok(!snippet.includes('40: int v40 = 40;'));
  });
});

describe('buildErrorExplainSystemPrompt', () => {
  it('enforces NO_CODE_RULE on initial and retry attempts', () => {
    const first = buildErrorExplainSystemPrompt('C', 'C', 0);
    const retry = buildErrorExplainSystemPrompt('C', 'C', 1);
    assert.ok(first.includes(ERROR_EXPLAIN_NO_CODE_RULE));
    assert.ok(retry.includes(ERROR_EXPLAIN_NO_CODE_RULE));
    assert.ok(retry.includes('却下されました'));
  });
});

describe('looksLikeFixCode', () => {
  it('lets an explanation name a single symbol, keyword or function', () => {
    const ok = [
      'セミコロン（;）が足りないというエラーです。5行目の文の終わりを確認しましょう。',
      '「}」が閉じていない可能性があります。波かっこの数を数えてみましょう。',
      'Scanner というクラスが見つからないという意味です。必要な読み込みがあるか確認しましょう。',
      'printf() 関数を使うのに必要な宣言がないと言っています。',
      '`=` は代入、`==` は比較です。どちらを書いたか確認しましょう。',
      '`<=` と `<` の違いに気をつけて、繰り返しの終わりを見直しましょう。',
      "エラーメッセージの expected ';' before 'return' は、return の前にセミコロンがないという意味です。",
      'IndexError: list index out of range は、リストの範囲の外を読もうとしたときに出ます。',
      'int() に数字でない文字列を渡すと ValueError になります。',
      'at Main.main(Main.java:5) は、Main.java の5行目で例外が起きたことを示しています。',
      'List<Integer> のような書き方は C++ ではなく Java のものです。',
    ];
    for (const text of ok) assert.equal(looksLikeFixCode(text), false, text);
  });

  it('rejects fixed code: statements, expressions and calls with arguments', () => {
    const ng = [
      '```c\nint a = 0;\n```',
      'for (int i = 0; i < n; i++) と書きます。',
      'if (x > 0) の条件を確認しましょう。',
      '条件を i <= n にしましょう。',
      'x == 0 のときに注意してください。',
      'int count = 0 と初期化しましょう。',
      'const n = Number(readline()) と書けば読めます。',
      'printf("%d\\n", sum) で出力します。',
      'range(1, n) を使いましょう。',
      'count++ を忘れています。',
      '次のように直します。\n  return 0;',
      'def solve(n): と定義しましょう。',
      'for x in data: で回します。',
      '#include <stdio.h> を先頭に書きます。',
      'total = total + x のようにします。',
    ];
    for (const text of ng) assert.equal(looksLikeFixCode(text), true, text);
  });

  it('rejects `return` with a value in any language, but not the keyword named', () => {
    assert.equal(looksLikeFixCode('最後に return a + b と書きます。'), true);
    assert.equal(looksLikeFixCode('return の前にセミコロンがありません。'), false);
  });

  it('with the language: that language’s own statements are code too', () => {
    const cases: Array<[Parameters<typeof looksLikeFixCode>[1], string, string]> = [
      ['PYTHON', 'import sys を先頭に書きましょう。', 'import の書き忘れはありませんか。'],
      ['PYTHON', 'from math import sqrt と書きます。', 'math モジュールを読み込んでいるか確認しましょう。'],
      ['PYTHON', 'lambda x: x * 2 を渡します。', 'lambda 式の書き方を見直しましょう。'],
      ['JAVA', 'import java.util.Scanner を追加します。', 'Scanner を使うための import がないようです。'],
      ['JS', 'function solve(n) を用意します。', 'function キーワードの綴りを確認しましょう。'],
      ['TS', 'interface Point { x: number } と定義します。', 'interface の名前が重複しています。'],
    ];
    for (const [language, code, prose] of cases) {
      assert.equal(looksLikeFixCode(code, language), true, code);
      assert.equal(looksLikeFixCode(prose, language), false, prose);
    }
    // Another language's patterns don't apply.
    assert.equal(looksLikeFixCode('import sys を先頭に書きましょう。', 'C'), false);
  });
});

describe('buildErrorExplainSystemPrompt environment note', () => {
  it('tells the model that JS has no require/process here', () => {
    const system = buildErrorExplainSystemPrompt('JS', 'JavaScript');
    assert.ok(system.includes('process・require'));
    assert.ok(system.includes('readline()'));
  });
});

describe('runtime error output', () => {
  const pyCode = ['n = int(input())', 'xs = [1, 2, 3]', 'print(xs[n])'].join('\n');
  const pyTrace = [
    'Traceback (most recent call last):',
    '  File "<exec>", line 9, in <module>',
    '  File "<main>", line 3, in <module>',
    'IndexError: list index out of range',
  ].join('\n');

  it('shows the failing test case\'s stderr, a sample first, and centers the code on its line', () => {
    const msg = buildErrorExplainContext(
      makeCtx({
        language: 'PYTHON',
        code: pyCode,
        compileStderr: null,
        verdict: {
          overallStatus: 'WA',
          score: 0,
          results: [
            { testCaseId: 'h', isSample: false, status: 'RE', actualOutput: 'HIDDEN_ACTUAL' },
            { testCaseId: 's', isSample: true, status: 'RE', actualOutput: '' },
          ],
        },
        runtimeStderr: { h: 'ZeroDivisionError: hidden', s: pyTrace },
      }),
    );
    assert.match(msg, /サンプルテストケースでのエラー出力（抜粋）:\nTraceback/);
    assert.ok(msg.includes('IndexError: list index out of range'));
    assert.ok(!msg.includes('ZeroDivisionError'));
    assert.ok(!msg.includes('HIDDEN_ACTUAL'));
    assert.ok(msg.includes('3: print(xs[n])'));
  });

  it('never uses a hidden test case\'s stderr, even when no sample failed', () => {
    const msg = buildErrorExplainContext(
      makeCtx({
        language: 'JAVA',
        compileStderr: null,
        verdict: {
          overallStatus: 'WA',
          score: 0,
          results: [{ testCaseId: 'h', isSample: false, status: 'RE', actualOutput: 'HIDDEN_ACTUAL' }],
        },
        runtimeStderr: { h: 'Exception in thread "main" java.lang.ArithmeticException: / by zero\n\tat Main.main(Main.java:2)' },
      }),
    );
    assert.ok(msg.includes('非公開テストケースで実行時エラー（RE）が発生しました。'));
    assert.ok(!msg.includes('エラー出力'));
    assert.ok(!msg.includes('ArithmeticException'));
    assert.ok(!msg.includes('HIDDEN_ACTUAL'));
  });

  it('adds nothing without stderr (e.g. a TLE)', () => {
    const msg = buildErrorExplainContext(
      makeCtx({
        compileStderr: null,
        verdict: { overallStatus: 'TLE', score: 0, results: [{ testCaseId: 's', isSample: true, status: 'TLE', actualOutput: '' }] },
        runtimeStderr: {},
      }),
    );
    assert.ok(!msg.includes('エラー出力'));
  });

  it('runtimeErrorLine reads the innermost main.py frame / the top Main.java / main.js frame', () => {
    assert.equal(runtimeErrorLine('PYTHON', pyTrace), 3);
    assert.equal(
      runtimeErrorLine('PYTHON', 'Traceback:\n  File "<main>", line 7, in <module>\n  File "<main>", line 2, in f\nValueError'),
      2,
    );
    assert.equal(
      runtimeErrorLine('JAVA', 'java.lang.NullPointerException\n\tat Main.helper(Main.java:12)\n\tat Main.main(Main.java:4)'),
      12,
    );
    assert.equal(
      runtimeErrorLine('PYTHON', 'Traceback:\n  File "main.py", line 7, in <module>\n    f()\n  File "main.py", line 4, in f\nValueError'),
      4,
    );
    assert.equal(runtimeErrorLine('JS', 'TypeError: x is undefined'), null);
    assert.equal(runtimeErrorLine('JS', 'TypeError: x is undefined\n    at f (main.js:5:3)\n    at main.js:9:1'), 5);
    assert.equal(runtimeErrorLine('TS', 'ReferenceError: y is not defined\n    at f (main.ts:3)'), 3);
  });

  it('runtimeStderrExcerpt keeps Python\'s tail, the others\' head, and drops asset URLs', () => {
    const longPy = `${'  File "<main>", line 1, in f\n'.repeat(100)}RecursionError: maximum recursion depth exceeded`;
    const py = runtimeStderrExcerpt('PYTHON', longPy);
    assert.ok(py.length <= 610);
    assert.ok(py.endsWith('RecursionError: maximum recursion depth exceeded'));
    const longJava = `java.lang.StackOverflowError\n${'\tat Main.f(Main.java:3)\n'.repeat(100)}`;
    const java = runtimeStderrExcerpt('JAVA', longJava);
    assert.ok(java.startsWith('java.lang.StackOverflowError'));
    assert.ok(java.length <= 610);
    const js = runtimeStderrExcerpt('JS', 'TypeError: a is undefined\n    at eval (http://localhost:5173/assets/js.worker-abc.js:1:2)');
    assert.ok(!js.includes('localhost'));
    assert.ok(js.startsWith('TypeError: a is undefined'));
    // The runner's frames are dropped (a real one from the evaluation).
    const harness = runtimeStderrExcerpt(
      'JS',
      "SyntaxError: Identifier 'readline' has already been declared\n    at new Function (<anonymous>)\n    at runJsProgram (http://localhost:5173/judge/runner/shared/jsHarness.js:41:14)\n    at self.onmessage (http://localhost:5173/src/runner/js.worker.ts?worker_file&type=module:12:19)",
    );
    assert.equal(harness, "SyntaxError: Identifier 'readline' has already been declared");
    // The harness's own frames of the program are kept.
    assert.equal(
      runtimeStderrExcerpt('TS', 'ReferenceError: y is not defined\n    at f (main.ts:3)\n    at main.ts:5'),
      'ReferenceError: y is not defined\n    at f (main.ts:3)\n    at main.ts:5',
    );
    // Java keeps its frames: they name the program's own lines.
    assert.match(runtimeStderrExcerpt('JAVA', 'java.lang.ArithmeticException: / by zero\n\tat Main.main(Main.java:4)'), /Main\.java:4/);
  });
});
