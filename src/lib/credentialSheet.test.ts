import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { credentialCards, credentialList } from './credentialSheet.ts';

const rows = [
  { studentNumber: 's001', displayName: '見本 <b>一郎</b>', initialPassword: 'abc&def' },
  { studentNumber: 's002', displayName: '見本 二郎', initialPassword: 'ghijkl' },
];

describe('credentialCards', () => {
  it('gives each student one card with the address, and nobody else’s password on it', () => {
    const cards = credentialCards('演習 A', 'https://exam.example', rows).split('<section>').slice(1);
    assert.equal(cards.length, 2);
    assert.match(cards[0]!, /https:\/\/exam\.example/);
    assert.match(cards[0]!, /s001/);
    assert.doesNotMatch(cards[0]!, /ghijkl/);
    assert.match(cards[1]!, /ghijkl/);
  });

  it('escapes what a roster contains', () => {
    for (const html of [credentialCards('A', 'u', rows), credentialList('A', rows)]) {
      assert.match(html, /&lt;b&gt;一郎/);
      assert.match(html, /abc&amp;def/);
      assert.doesNotMatch(html, /<b>/);
    }
  });
});
