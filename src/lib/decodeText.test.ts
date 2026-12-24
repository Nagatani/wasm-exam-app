import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeText } from './decodeText.ts';

describe('decodeText', () => {
  it('reads UTF-8 (with or without a BOM) and falls back to Shift_JIS', () => {
    const utf8 = new TextEncoder().encode('学籍番号,氏名');
    assert.deepEqual(decodeText(utf8), { text: '学籍番号,氏名', shiftJis: false });
    assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8])).text, '学籍番号,氏名');
    // 「山田」 in Shift_JIS.
    assert.deepEqual(decodeText(new Uint8Array([0x8e, 0x52, 0x93, 0x63, 0x2c, 0x31])), { text: '山田,1', shiftJis: true });
  });
});
