import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { codeExportFileName, codeExportMarkdown, type CodeExport } from './codeExport.ts';

const data = (over: Partial<CodeExport['exams'][number]['tasks'][number]> = {}): CodeExport => ({
  course: { name: '基礎 A/B', term: '2026 前期' },
  exams: [
    {
      title: '第1回',
      mode: 'PRACTICE',
      tasks: [
        { number: 1, title: '和', statement: null, language: 'PYTHON', code: 'print(1)\n', status: 'AC', submittedAt: null, note: null, ...over },
      ],
    },
  ],
});

describe('codeExportMarkdown', () => {
  it('has the course, set, task and code', () => {
    assert.equal(
      codeExportMarkdown(data()),
      '# 基礎 A/B（2026 前期）\n\n## 第1回（演習）\n\n### 問題1 和\n\nPython ・ AC\n\n```python\nprint(1)\n```\n',
    );
  });

  it('adds the statement and the note, and a task with a note only', () => {
    const text = codeExportMarkdown(data({ statement: '足す。', note: '忘れない', code: null, language: null, status: null }));
    assert.match(text, /### 問題1 和\n\n足す。\n\n自分のメモ：\n\n忘れない\n$/);
  });

  it('keeps a code with backticks inside its fence', () => {
    assert.match(codeExportMarkdown(data({ code: '"""\n```\n"""' })), /\n````python\n"""\n```\n"""\n````\n/);
  });
});

it('codeExportFileName has no character a file system refuses', () => {
  assert.equal(codeExportFileName(data()), '基礎_A_B_2026_前期_自分のコード.md');
});
