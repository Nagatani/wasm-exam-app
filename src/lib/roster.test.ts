import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readRoster } from './roster.ts';

const numbers = (text: string) => readRoster(text, { names: false }).rows.map((r) => r.studentNumber);
const accounts = (text: string) => readRoster(text, { names: true });

describe('numbers only (enroll existing students)', () => {
  it('takes the first field of each line (CSV, TSV, space, or bare)', () => {
    assert.deepEqual(numbers('s001,山田\ns002\t佐藤\ns003 鈴木\ns004'), ['s001', 's002', 's003', 's004']);
  });

  it('skips a header row, blank lines, and CRLF', () => {
    assert.deepEqual(readRoster('学籍番号,氏名\r\n\r\ns001,山田\r\n  \r\n', { names: false }), {
      rows: [{ studentNumber: 's001', displayName: '' }],
      problems: [],
      extraColumns: false,
    });
  });
});

describe('numbers and names (create accounts)', () => {
  it('parses 学籍番号,氏名 from CSV and TSV, full-width numbers included', () => {
    assert.deepEqual(accounts('s001,山田 太郎\nｓ００２\t佐藤 花子').rows, [
      { studentNumber: 's001', displayName: '山田 太郎' },
      { studentNumber: 's002', displayName: '佐藤 花子' },
    ]);
  });

  it('reads the first two columns only, and says there were more', () => {
    const roster = accounts('s001,山田 太郎,ヤマダ タロウ,情報学科');
    assert.deepEqual(roster.rows, [{ studentNumber: 's001', displayName: '山田 太郎' }]);
    assert.equal(roster.extraColumns, true);
    assert.equal(accounts('s001,山田,,').extraColumns, false);
  });

  it('names every line it leaves out', () => {
    const { rows, problems } = accounts('学籍番号,氏名\n s001 , 山田 \ns002\n\ns003,\n,鈴木\n学生4,高橋\ns001,別人');
    assert.deepEqual(rows, [{ studentNumber: 's001', displayName: '山田' }]);
    assert.deepEqual(
      problems.map((p) => [p.line, p.reason.slice(0, 11)]),
      [
        [3, '「学籍番号,氏名」の形'],
        [5, '氏名がありません'],
        [6, '学籍番号がありません'],
        [7, '学籍番号の形式が違いま'],
        [8, '同じ学籍番号が前の行に'],
      ],
    );
  });
});

describe('spreadsheet / 学務 system exports', () => {
  it('reads quoted fields, including commas and quotes inside them', () => {
    assert.deepEqual(accounts('"s001","山田, 太郎"\n"s002","佐藤 ""花子"""').rows, [
      { studentNumber: 's001', displayName: '山田, 太郎' },
      { studentNumber: 's002', displayName: '佐藤 "花子"' },
    ]);
    assert.deepEqual(numbers('"s001","山田 太郎"\n"s002"'), ['s001', 's002']);
  });

  it('skips an English or Japanese header row and a leading BOM', () => {
    for (const header of ['student_id,name', 'Student ID,Name', 'studentNumber,displayName', 'ID,氏名', '学生番号,氏名']) {
      assert.deepEqual(accounts(`\uFEFF${header}\ns001,山田`).rows, [{ studentNumber: 's001', displayName: '山田' }], header);
      assert.deepEqual(numbers(`\uFEFF${header}\ns001,山田`), ['s001'], header);
    }
  });
});
