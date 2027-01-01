import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildQuestionText, type QuestionTextInput } from './questionText.ts';

const base: QuestionTextInput = {
  setTitle: '第3回 演習',
  taskNumber: 2,
  taskTitle: '和を求める',
  language: 'PYTHON',
  code: 'print(1)\n',
  testCases: [
    { id: 's', order: 0, isSample: true, input: '1 2\n', expectedOutput: '3', files: [], expectedFiles: [] },
    { id: 'h', order: 1, isSample: false, input: '10 20\n', files: [], expectedFiles: [] },
  ],
  verdict: null,
  compileError: null,
};

describe('buildQuestionText', () => {
  it('before any run: task, language, code and a place to write the question', () => {
    assert.equal(
      buildQuestionText(base),
      [
        '【質問】演習「第3回 演習」 問題 2: 和を求める',
        '言語: Python',
        '直前の結果: （まだ実行していません）',
        '',
        'コード:',
        '```',
        'print(1)',
        '```',
        '',
        '困っていること:',
        '（ここに書いてください）',
        '',
      ].join('\n'),
    );
  });

  it('a compile error includes the message', () => {
    const text = buildQuestionText({
      ...base,
      verdict: { overallStatus: 'CE', results: [], score: 0 },
      compileError: "SyntaxError: expected ':'\n",
    });
    assert.match(text, /直前の結果: コンパイルエラー（CE）\n\nエラーメッセージ:\n```\nSyntaxError: expected ':'\n```/);
  });

  it('WA: pass count and the first failing *sample* (never hidden data)', () => {
    const text = buildQuestionText({
      ...base,
      verdict: {
        overallStatus: 'WA',
        score: 0,
        results: [
          { testCaseId: 's', isSample: true, status: 'WA', actualOutput: '1' },
          { testCaseId: 'h', isSample: false, status: 'WA', actualOutput: '1' },
        ],
      },
    });
    assert.match(text, /直前の結果: 不正解（WA）（テストケース 0 \/ 2 件 通過）/);
    assert.match(text, /通らなかったサンプル（テストケース 1・WA）:\n入力:\n```\n1 2\n```\n期待される出力:\n```\n3\n```\n自分の出力:\n```\n1\n```/);
    assert.doesNotMatch(text, /10 20/);
  });

  it('only a hidden case failing: no sample section', () => {
    const text = buildQuestionText({
      ...base,
      setTitle: null,
      verdict: {
        overallStatus: 'WA',
        score: 0,
        results: [
          { testCaseId: 's', isSample: true, status: 'AC', actualOutput: '3' },
          { testCaseId: 'h', isSample: false, status: 'WA', actualOutput: '1' },
        ],
      },
    });
    assert.match(text, /^【質問】演習 問題 2/);
    assert.match(text, /1 \/ 2 件 通過/);
    assert.doesNotMatch(text, /通らなかったサンプル/);
  });
});
