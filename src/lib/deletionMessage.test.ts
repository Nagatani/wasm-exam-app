import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseDeletionMessage, deletionMessage } from './deletionMessage.ts';

describe('deletionMessage', () => {
  it('names how much student work goes with it', () => {
    const text = deletionMessage('中間試験', { students: 30, submissions: 120 });
    assert.match(text, /「中間試験」/);
    assert.match(text, /生徒 30 人の解答と、提出 120 件/);
  });

  it('says so when there is none, and never claims that when the counts are missing', () => {
    assert.match(deletionMessage('x', { students: 0, submissions: 0 }), /提出はありません/);
    assert.doesNotMatch(deletionMessage('x', null), /提出はありません/);
    assert.match(deletionMessage('x', 'unknown'), /確認できませんでした/);
  });
});

describe('courseDeletionMessage', () => {
  const exam = (status: 'DRAFT' | 'PUBLISHED') => ({ id: status, title: status, status, mode: 'EXAM' as const });

  it('warns that published exams become visible to every student', () => {
    const text = courseDeletionMessage({ name: '1組', exams: [exam('PUBLISHED'), exam('DRAFT')] });
    assert.match(text, /公開中の試験・演習 1 件が、クラスを問わず全生徒に公開されます/);
    assert.match(text, /試験・演習 2 件はクラスの指定が外れて残ります/);
  });

  it('doesn’t warn when none is published', () => {
    assert.doesNotMatch(courseDeletionMessage({ name: '1組', exams: [exam('DRAFT')] }), /注意/);
  });
});
