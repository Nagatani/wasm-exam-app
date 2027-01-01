import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildHintUserMessage,
  buildStageContext,
  giveUpMessage,
  looksDegenerate,
  looksLikeCode,
  MAX_UNSUITABLE_ROUNDS,
  UnsuitableReplyError,
  type HintContext,
} from './aiHintContext.ts';
import { estimateTokens, promptBudget, TRUNCATION_MARK } from './promptBudget.ts';

function ctx(overrides: Partial<HintContext> = {}): HintContext {
  return {
    language: 'C',
    statementMarkdown: '2つの整数の和を出力せよ',
    code: 'int main(){}',
    compileStderr: null,
    verdict: {
      overallStatus: 'WA',
      score: 0,
      results: [
        { testCaseId: 's', isSample: true, status: 'WA', actualOutput: 'SAMPLE_ACTUAL' },
        {
          testCaseId: 'h1',
          isSample: false,
          status: 'WA',
          actualOutput: 'HIDDEN_ACTUAL',
          hint: '行末の空白や改行の違いの可能性があります。',
        },
        { testCaseId: 'h2', isSample: false, status: 'AC', actualOutput: 'HIDDEN_AC_ACTUAL' },
      ],
    },
    testCases: [
      { id: 's', input: 'SAMPLE_IN\n', isSample: true, expectedOutput: 'SAMPLE_EXPECTED\n' },
      // A hidden expected output never reaches the client; planted here to
      // prove the builder wouldn't use one anyway.
      { id: 'h1', input: 'HIDDEN_IN\n', isSample: false, expectedOutput: 'HIDDEN_EXPECTED' },
      { id: 'h2', input: 'HIDDEN_AC_IN\n', isSample: false },
    ],
    ...overrides,
  };
}

describe('buildStageContext', () => {
  it('stage 1 shows only the overall verdict', () => {
    const text = buildStageContext(1, ctx());
    assert.ok(text.includes('不正解'));
    assert.ok(!text.includes('SAMPLE_ACTUAL'));
    assert.ok(!text.includes('非公開'));
  });

  it('stages 2/3 add sample output and hidden-test categories', () => {
    for (const stage of [2, 3] as const) {
      const text = buildStageContext(stage, ctx());
      assert.ok(text.includes('SAMPLE_ACTUAL'));
      assert.ok(text.includes('非公開テストケース（WA）: 行末の空白や改行の違いの可能性があります。'));
    }
  });

  it('stage 1 adds the samples (input and expected output) but not the student’s run', () => {
    const text = buildStageContext(1, ctx());
    assert.match(text, /入出力例（サンプル）:\n入力:\nSAMPLE_IN\n期待される出力:\nSAMPLE_EXPECTED/);
    assert.ok(!text.includes('HIDDEN_IN'));
  });

  it('stages 2/3 show a sample’s input, expected and actual output, and a failing hidden test’s input', () => {
    const text = buildStageContext(2, ctx());
    assert.match(
      text,
      /サンプルテストケース（WA）:\n入力:\nSAMPLE_IN\n期待される出力:\nSAMPLE_EXPECTED\n実際の出力:\nSAMPLE_ACTUAL/,
    );
    assert.match(text, /非公開テストケース（WA）: .*\n入力:\nHIDDEN_IN/);
    assert.ok(!text.includes('HIDDEN_AC_IN'));
  });

  it('files: a sample’s in full, a hidden test’s input files only', () => {
    const base = ctx();
    const file = (name: string, content: string) => [{ name, content }];
    const withFiles = ctx({
      testCases: [
        { ...base.testCases![0], files: file('in.txt', 'SAMPLE_FILE'), expectedFiles: file('out.txt', 'SAMPLE_OUT') },
        { ...base.testCases![1], files: file('in.txt', 'HIDDEN_FILE'), expectedFiles: file('out.txt', 'HIDDEN_OUT') },
      ],
    });
    withFiles.verdict!.results[1].files = [{ name: 'out.txt', content: 'HIDDEN_WRITTEN', ok: false }];
    assert.match(buildStageContext(1, withFiles), /【ファイル out\.txt】\nSAMPLE_OUT/);
    const text = buildStageContext(3, withFiles);
    for (const shown of ['SAMPLE_FILE', 'SAMPLE_OUT', 'HIDDEN_FILE']) assert.ok(text.includes(shown), shown);
    for (const hidden of ['HIDDEN_OUT', 'HIDDEN_WRITTEN']) assert.ok(!text.includes(hidden), hidden);
  });

  it('at most two hidden inputs, each cut when long', () => {
    const many = ctx({
      verdict: {
        overallStatus: 'WA',
        score: 0,
        results: ['a', 'b', 'c'].map((id) => ({ testCaseId: id, isSample: false, status: 'WA' as const, actualOutput: '' })),
      },
      testCases: ['a', 'b', 'c'].map((id) => ({ id, input: `IN_${id} ${'9 '.repeat(1000)}`, isSample: false })),
    });
    const text = buildStageContext(3, many);
    assert.equal(text.match(/IN_/g)?.length, 2);
    assert.match(text, /省略/);
    assert.ok(text.length < 1500);
  });

  it('without test cases (older callers) only the outputs are shown', () => {
    const text = buildStageContext(2, ctx({ testCases: undefined }));
    assert.ok(text.includes('SAMPLE_ACTUAL'));
    assert.ok(!text.includes('入力:'));
  });

  it('never includes a hidden test case’s output, and skips passing hidden tests', () => {
    for (const stage of [1, 2, 3] as const) {
      const text = buildStageContext(stage, ctx());
      assert.ok(!text.includes('HIDDEN_ACTUAL'));
      assert.ok(!text.includes('HIDDEN_AC_ACTUAL'));
      assert.ok(!text.includes('HIDDEN_EXPECTED'));
    }
    assert.equal(buildStageContext(2, ctx()).match(/非公開テストケース/g)?.length, 1);
  });

  it('includes (truncated) compile errors from stage 2 on', () => {
    const ce = ctx({
      compileStderr: 'E'.repeat(5000),
      verdict: { overallStatus: 'CE', score: 0, results: [] },
    });
    assert.ok(!buildStageContext(1, ce).includes('EEEE'));
    const text = buildStageContext(2, ce);
    assert.ok(text.includes('コンパイルエラーの内容'));
    assert.ok((text.match(/E/g)?.length ?? 0) <= 2000 + 5);
  });
});

describe('looksLikeCode (hint leak guard)', () => {
  for (const text of [
    // C
    'for (int i = 0; i < n; i++) にしてください',
    'while(x) を見直しましょう',
    'if (a == b) の部分',
    'i <= n にします',
    '```c\nint x;\n```',
    'scanf("%d") の回数',
    'printf("%d\\n", ans) とします',
    'i++ を確認',
    '#include <stdio.h> を追加',
    // Python
    'def solve(n): のように関数を定義',
    'for i in range(n): を使いましょう',
    'print(result) で出力します',
    'elif x > 0: で分岐します',
    'n = int(input()) で読み取ります',
    'if x < 0: の条件を見直しましょう',
    // JavaScript / TypeScript
    'const total = 0 として初期化します',
    'let count = 0 を使います',
    'const sum: number = 0 に変更',
    'console.log(ans) で出力します',
    'items.map(x => x * 2) を使います',
    'function calc(n) の戻り値を確認',
    // Java
    'System.out.println(ans) にします',
    'Scanner sc = new Scanner(System.in) を使います',
    'public static void main の引数を変更',
    // Telling what to change an expression into (real Qwen3.5 4B stage-2 hints)
    '計算式を「(a + b) // 2」から「(a + b) / 2」に変更し、もう一度実行してください',
    'range の終値を n+1 に変更してみてください',
    '`total` を `total / 2` に直してみましょう',
  ]) {
    it(`flags ${text}`, () => {
      assert.equal(looksLikeCode(text), true);
    });
  }

  it('flags language-specific patterns when language is specified', () => {
    assert.equal(looksLikeCode('import sys を使ってください', 'PYTHON'), true);
    assert.equal(looksLikeCode('int count = 0 の初期化', 'C'), true);
    assert.equal(looksLikeCode('new ArrayList() で生成します', 'JAVA'), true);
    assert.equal(looksLikeCode('return ans として返します', 'JS'), true);
    assert.equal(looksLikeCode('type Pair = number を定義します', 'TS'), true);
  });

  for (const text of [
    'ループが何回繰り返されるかを、問題文の入力の個数と比べてみましょう。',
    '出力の形式が問題文の指示どおりになっているか確認してみてください。',
    '配列のインデックスが0から始まる点と、最後の要素の扱いに注目してみましょう。',
    '整数同士の割り算と小数点以下の扱いについて、問題文の条件を見直してください。',
    '条件分岐の境界（等しいときを含むかどうか）をもう一度確認してみましょう。',
    // Quoting the student's own expression, or arithmetic in prose, is fine.
    '入力 80 の場合、条件 `s > 80` は偽になり B が出力されます。',
    '入力が 3 のとき、1 + 2 + 3 = 6 になるはずです。',
    'ループの範囲を、問題文の条件に合うように変更してみましょう。',
    '「80 点以上」をどう表現しているかがポイントです。',
  ]) {
    it(`allows prose: ${text}`, () => {
      assert.equal(looksLikeCode(text), false);
      assert.equal(looksLikeCode(text, 'C'), false);
      assert.equal(looksLikeCode(text, 'PYTHON'), false);
      assert.equal(looksLikeCode(text, 'JS'), false);
      assert.equal(looksLikeCode(text, 'TS'), false);
      assert.equal(looksLikeCode(text, 'JAVA'), false);
    });
  }
});

describe('looksDegenerate (a model stuck repeating itself)', () => {
  it('catches one short phrase repeated over and over', () => {
    assert.equal(looksDegenerate('正しく最大値を' + '正しく'.repeat(40)), true);
    assert.equal(looksDegenerate('ループ ループ ループ ループ ループ ループ ループ'), true);
  });

  it('catches a sentence or clause repeated three times, numbers ignored', () => {
    const sentence = '最初の値が最大値の場合の処理を補うようにしてください。';
    assert.equal(looksDegenerate(`はじめに。${sentence}${sentence}${sentence}`), true);
    const counting = Array.from({ length: 6 }, (_, i) => `偶数が ${i} 個ある場合に ${i} が出力されるのが正しく`).join('、');
    assert.equal(looksDegenerate(counting), true);
    assert.equal(looksDegenerate(`${sentence}${sentence}`), false);
  });

  it('catches a longer phrase looping without punctuation', () => {
    // Seen in a real Qwen3.5 4B error explanation.
    const loop = `Python の if 文では、条件の書き方が終わったら必ず「${'冒頭が 2 つのスペースで始まる行に'.repeat(20)}`;
    assert.equal(looksDegenerate(loop), true);
    assert.equal(looksDegenerate('冒頭が 2 つのスペースで始まる行に'.repeat(2)), false);
  });

  it('leaves ordinary hints alone, including a few repeated characters', () => {
    for (const text of [
      '問題文の「60点以上」という条件に注目して、60点ちょうどのときに自分のコードがどう動くか確かめてみましょう。',
      '入力が 3 のとき、1 + 2 + 3 = 6 になるはずです。合計の値を1行ずつ紙に書いてみましょう。',
      'ええと、もう一度問題文を読んでみましょう。',
      '……',
    ]) {
      assert.equal(looksDegenerate(text), false, text);
    }
  });
});

describe('buildHintUserMessage', () => {
  it('stage 1 shows the model the statement and verdict only, never the code', () => {
    const c = ctx({ code: 'SECRET_CODE_MARKER' });
    const msg = buildHintUserMessage(1, c, 'Python');
    assert.ok(msg.includes(c.statementMarkdown));
    assert.ok(!msg.includes('SECRET_CODE_MARKER'));
    assert.ok(!msg.includes('生徒の現在のコード'));
  });

  it('stages 2 and 3 include the code', () => {
    for (const stage of [2, 3] as const) {
      const msg = buildHintUserMessage(stage, ctx({ code: 'SECRET_CODE_MARKER' }), 'Python');
      assert.ok(msg.includes('【生徒の現在のコード（Python）】\nSECRET_CODE_MARKER'), `stage ${stage}`);
    }
  });
});

describe('buildHintUserMessage within the context window', () => {
  it('cuts a long statement and code to the budget, keeping both', () => {
    const c = ctx({ statementMarkdown: '長'.repeat(4000), code: 'x = 1\n'.repeat(2000) });
    const system = 'し'.repeat(800);
    const msg = buildHintUserMessage(2, c, 'Python', { others: system, maxReplyTokens: 300 });
    assert.ok(estimateTokens(system) + estimateTokens(msg) <= promptBudget(300));
    assert.ok(msg.includes('【生徒の現在のコード（Python）】'));
    assert.ok(msg.includes(TRUNCATION_MARK));
    // A short one is unchanged by the budget.
    const short = ctx();
    assert.equal(
      buildHintUserMessage(2, short, 'Python', { others: system, maxReplyTokens: 300 }),
      buildHintUserMessage(2, short, 'Python'),
    );
  });
});

describe('giving up after repeated rejections', () => {
  it('UnsuitableReplyError is an Error with its own name and the message', () => {
    const err = new UnsuitableReplyError('取り消しました');
    assert.ok(err instanceof Error);
    assert.equal(err.name, 'UnsuitableReplyError');
    assert.equal(err.message, '取り消しました');
  });

  it('the give-up note names what was given up, the count, and what to do instead', () => {
    assert.equal(MAX_UNSUITABLE_ROUNDS, 2);
    for (const [kind, subject] of [
      ['hint', 'このヒント'],
      ['explain', 'エラーの解説'],
      ['followUp', '質問への回答'],
    ] as const) {
      const text = giveUpMessage(kind);
      assert.ok(text.startsWith(subject), text);
      assert.match(text, /2回続けて取り消し/);
      assert.match(text, /先生に質問/);
      assert.match(text, /実行し直すと、また使えます/);
    }
  });
});
