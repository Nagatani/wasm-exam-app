import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  findFullwidthIssues,
  fullwidthMarkers,
  summarizeFullwidthIssues,
} from './fullwidthCheck.ts';

const pick = (language: Parameters<typeof findFullwidthIssues>[0], src: string) =>
  findFullwidthIssues(language, src).map((i) => [i.line, i.column, i.char, i.replacement]);

describe('findFullwidthIssues', () => {
  it('finds full-width punctuation, letters and spaces in code with 1-based positions', () => {
    const src = 'int main（void) {\n  return 0；\n　}\n';
    assert.deepEqual(pick('C', src), [
      [1, 9, '（', '('],
      [2, 11, '；', ';'],
      [3, 1, '　', ' '],
    ]);
  });

  it('finds the signs typed for a minus, times or divide, but not the ー of a name', () => {
    assert.deepEqual(pick('PYTHON', 'x = 5 ー 1'), [[1, 7, 'ー', '-']]);
    assert.deepEqual(
      pick('PYTHON', 'y=3×2−1÷4〜').map(([, , ch, to]) => [ch, to]),
      [['×', '*'], ['−', '-'], ['÷', '/'], ['〜', '~']],
    );
    assert.deepEqual(pick('PYTHON', 'データ = 1\nユーザー=2'), []);
  });

  it('maps curly quotes and Japanese comma/period to their ASCII counterparts', () => {
    assert.deepEqual(pick('PYTHON', 'print(”a”、1)。'), [
      [1, 7, '”', '"'],
      [1, 9, '”', '"'],
      [1, 10, '、', ','],
      [1, 13, '。', '.'],
    ]);
  });

  it('ignores Japanese text inside string literals', () => {
    assert.deepEqual(pick('C', 'printf("こんにちは；（）\\n");'), []);
    assert.deepEqual(pick('JAVA', "char c = '（';"), []);
    assert.deepEqual(pick('JS', 'console.log(`値：${x}；`);'), []);
  });

  it('ignores comments (line and block) per language', () => {
    assert.deepEqual(pick('C', '// 入力を読む；\nint x; /* 合計（） */ int y;'), []);
    assert.deepEqual(pick('PYTHON', '# 合計を求める（）\nx = 1'), []);
    // `//` is not a comment in Python (floor division) — code after it is checked.
    assert.deepEqual(pick('PYTHON', 'x = 7 // 2；'), [[1, 11, '；', ';']]);
  });

  it('handles escaped quotes inside strings', () => {
    assert.deepEqual(pick('C', 'puts("a\\"b")；'), [[1, 13, '；', ';']]);
  });

  it('Python triple-quoted strings span lines', () => {
    const src = 's = """\n全角（）\n"""\nprint(s)；';
    assert.deepEqual(pick('PYTHON', src), [[4, 9, '；', ';']]);
  });

  it('Java text blocks span lines', () => {
    const src = 'String s = """\n  （）\n  """;\nint x = 1；';
    assert.deepEqual(pick('JAVA', src), [[4, 10, '；', ';']]);
  });

  it('an unterminated ordinary string ends at the newline', () => {
    assert.deepEqual(pick('C', 'printf("abc；\nint x = 1；'), [[2, 10, '；', ';']]);
  });

  it('returns nothing for clean code', () => {
    assert.deepEqual(pick('TS', 'const x: number = 1;\nconsole.log(x);\n'), []);
  });
});

describe('fullwidthMarkers', () => {
  it('turns issues into one-character warning markers', () => {
    assert.deepEqual(fullwidthMarkers(findFullwidthIssues('C', 'x；')), [
      {
        line: 1,
        column: 2,
        endColumn: 3,
        message: '全角の「；」があります。半角の「;」に直してください。',
        severity: 'warning',
      },
    ]);
  });
});

describe('summarizeFullwidthIssues', () => {
  it('is null when there is nothing to report', () => {
    assert.equal(summarizeFullwidthIssues([]), null);
  });

  it('lists the first locations and says when there are more', () => {
    const issues = findFullwidthIssues('C', 'a；\nb（\n　c');
    assert.equal(
      summarizeFullwidthIssues(issues),
      '全角文字が 3 か所あります（1行目「；」、2行目「（」ほか）。半角に直してください。',
    );
    assert.equal(
      summarizeFullwidthIssues(issues.slice(2)),
      '全角文字が 1 か所あります（3行目「全角スペース」）。半角に直してください。',
    );
  });
});
