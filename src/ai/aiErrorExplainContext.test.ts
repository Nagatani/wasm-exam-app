import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildErrorExplainContext,
  buildErrorExplainSystemPrompt,
  ERROR_EXPLAIN_NO_CODE_RULE,
  extractCodeSnippet,
  hasExplainableError,
  looksLikeFixCode,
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
});

describe('buildErrorExplainSystemPrompt environment note', () => {
  it('tells the model that JS has no require/process here', () => {
    const system = buildErrorExplainSystemPrompt('JS', 'JavaScript');
    assert.ok(system.includes('process・require'));
    assert.ok(system.includes('readline()'));
  });
});
