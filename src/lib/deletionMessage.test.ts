import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseDeletable, courseDeletionMessage, deletionMessage } from './deletionMessage.ts';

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
  const exam = (status: 'DRAFT' | 'PUBLISHED', hasRecords = false) => ({ id: status, title: status, status, mode: 'EXAM' as const, hasRecords });

  it('refuses while an exam is published, and says what to do instead', () => {
    const course = { name: '1組', exams: [exam('PUBLISHED'), exam('DRAFT')] };
    assert.equal(courseDeletable(course), false);
    assert.match(courseDeletionMessage(course), /公開中の試験・演習が 1 件あるため、削除できません/);
  });

  it('refuses while students have records on one, published or not', () => {
    const course = { name: '1組', exams: [exam('DRAFT', true), exam('DRAFT')] };
    assert.equal(courseDeletable(course), false);
    assert.match(courseDeletionMessage(course), /記録がある試験・演習が 1 件あるため、削除できません/);
  });

  it('says the exams stay when none is published', () => {
    const course = { name: '1組', exams: [exam('DRAFT')] };
    assert.equal(courseDeletable(course), true);
    assert.match(courseDeletionMessage(course), /試験・演習 1 件はクラスの指定が外れて残ります/);
  });
});
