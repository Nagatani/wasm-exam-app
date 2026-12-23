import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { portableImportError } from '../src/lib/portableErrors.ts';
import { PORTABLE_TASK_FORMAT, parsePortableExam, portableTaskFileSchema } from '../src/lib/taskPortable.ts';

const task = {
  title: '和',
  statementMarkdown: '',
  language: 'JS',
  starterCode: null,
  points: 10,
  comparisonMode: 'EXACT',
  floatTolerance: 1e-6,
  allowPartialCredit: false,
  testCases: [{ input: '1', expectedOutput: '1', isSample: true, order: 0, timeLimitMs: 2000, memoryLimitMb: 128 }],
  solutions: [],
};

function taskFileError(file: unknown): string {
  const parsed = portableTaskFileSchema.safeParse(file);
  expect(parsed.success).toBe(false);
  return portableImportError(file, PORTABLE_TASK_FORMAT, parsed.error?.issues[0]);
}

describe('portableImportError', () => {
  it('says where in the file the problem is', () => {
    const file = (t: object) => ({ format: PORTABLE_TASK_FORMAT, tasks: [task, { ...task, ...t }] });
    expect(taskFileError(file({ points: 'x' }))).toBe(
      'ファイルを読み込めませんでした。2問目：配点（points）の形式が正しくありません。',
    );
    expect(taskFileError(file({ testCases: [task.testCases[0], { ...task.testCases[0], input: 1 }] }))).toBe(
      'ファイルを読み込めませんでした。2問目のテストケース2：入力（input）の形式が正しくありません。',
    );
    expect(taskFileError({ format: PORTABLE_TASK_FORMAT })).toBe(
      'ファイルを読み込めませんでした。問題（tasks）は必須です。',
    );
    const solution = { language: 'JS', code: '' };
    expect(taskFileError(file({ solutions: [solution, solution] }))).toBe(
      'ファイルを読み込めませんでした。2問目：同じ言語の解答例が複数含まれています。',
    );
  });
  it('recognizes the other kind of file, and a foreign one', () => {
    expect(taskFileError({ format: 'wasm-exam/v1', exam: {}, tasks: [] })).toMatch(/試験全体のファイル/);
    expect(taskFileError([1])).toMatch(/書き出したファイルではない/);
    expect(taskFileError(null)).toMatch(/書き出したファイルではない/);
    const file = { format: PORTABLE_TASK_FORMAT, tasks: [task] };
    expect(portableImportError(file, 'wasm-exam/v1', parsePortableExam(file).error?.issues[0])).toMatch(/問題のファイル/);
  });
});
