import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DraftBases } from './draftBase.ts';

describe('DraftBases', () => {
  it('knows each task’s draft, none at first', () => {
    const bases = new DraftBases();
    bases.set('t1', 'a');
    bases.set('t2', null);
    assert.equal(bases.get('t1'), 'a');
    assert.equal(bases.get('t2'), null);
  });

  it('recognizes its own save whose answer was lost, and goes on from it', () => {
    const bases = new DraftBases();
    bases.set('t', 'a');
    bases.sending('t', 'b'); // timed out, but arrived
    bases.sending('t', 'c');
    assert.equal(bases.isOwn('t', 'b'), true);
    assert.equal(bases.get('t'), 'b');
  });

  it('takes anything else for somebody else’s, also what it saved long ago', () => {
    const bases = new DraftBases();
    bases.set('t', 'a');
    bases.sending('t', 'b');
    assert.equal(bases.isOwn('t', 'x'), false);
    assert.equal(bases.get('t'), 'a');
    bases.set('t', 'b'); // answered
    assert.equal(bases.isOwn('t', 'b'), false);
    assert.equal(bases.isOwn('other', 'b'), false);
  });
});
