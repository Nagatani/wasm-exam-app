import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { looksNonJapanese, nonJapaneseLine } from './japaneseText.ts';

describe('japaneseText', () => {
  it('flags Chinese forms and Hangul, as real Qwen3.5 replies had them', () => {
    // A real Qwen3.5 4B error explanation (/teacher/ai-eval).
    assert.ok(looksNonJapanese('その下にインデント（縮进）を置くことで、文法が正しく認識されます。'));
    assert.equal(nonJapaneseLine('一行目\n# 在這裡寫入邏輯\n'), '# 在這裡寫入邏輯');
    assert.ok(looksNonJapanese('입력을 읽습니다'));
  });

  it('leaves Japanese alone, including kanji Japanese shares with Chinese', () => {
    for (const t of [
      '入力処理を見直し、繰り返しの範囲が n まで進むか確かめましょう。',
      '数値を写して、過去の出力と比べてください。請求・輸入・根拠・還元',
      '整数除算（//）を使っているため、小数点以下が切り捨てられています。',
    ]) {
      assert.equal(looksNonJapanese(t), false, t);
      assert.equal(nonJapaneseLine(t), null, t);
    }
  });
});
