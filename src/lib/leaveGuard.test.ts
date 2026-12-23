import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { answerDiscard, confirmDiscard, currentDiscardQuestion, guardBack, isBackGuarded } from './leaveGuard.ts';

describe('confirmDiscard', () => {
  it('asks, and resolves to the answer', async () => {
    const asked = confirmDiscard();
    assert.match(currentDiscardQuestion()!.title, /保存していない/);
    answerDiscard(true);
    assert.equal(currentDiscardQuestion(), null);
    assert.equal(await asked, true);
  });

  it('a second question means staying as far as the first is concerned', async () => {
    const first = confirmDiscard();
    const second = confirmDiscard({ title: 'b', message: '', confirmLabel: '' });
    assert.equal(await first, false);
    assert.equal(currentDiscardQuestion()!.title, 'b');
    answerDiscard(false);
    assert.equal(await second, false);
  });
});

describe('guardBack', () => {
  it('holds until every page that asked for it let go', () => {
    const a = guardBack();
    const b = guardBack();
    a();
    assert.equal(isBackGuarded(), true);
    b();
    assert.equal(isBackGuarded(), false);
  });
});
