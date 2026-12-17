// Text a small model wrote in another language than Japanese. Qwen3.5 slips
// into Chinese now and then: a draft's comment (「# 在這裡寫入邏輯」) and a
// student's error explanation (「インデント（縮进）」). AI作問サポート warns
// about it (draftWarnings.ts); the student-facing replies are rejected and
// generated again (aiHint.ts, aiErrorExplain.ts). Pure.

// Characters of Chinese (simplified or traditional) that Japanese text doesn't
// use, plus Hangul. Han characters alone can't tell Chinese from Japanese
// (「入力処理」 is Japanese), so only forms Japanese writes differently count
// (not 過・進・数・写・請・輸・据・還, which Japanese uses too):
// e.g. the draft seen in the dev check had 「# 在這裡寫入邏輯」.
const NON_JAPANESE =
  /[\u3131-\u318E\uAC00-\uD7A3这這們们吗嗎么麼还过说說读讀寫输逻邏辑輯據进处處实實现应该时为从從对對个码碼计數结裡样樣请变组环语记]/u;

// The first line of `text` written in another language than Japanese, trimmed.
export function nonJapaneseLine(text: string): string | null {
  for (const line of text.split('\n')) {
    if (NON_JAPANESE.test(line)) {
      const t = line.trim();
      return t.length > 40 ? `${t.slice(0, 40)}…` : t;
    }
  }
  return null;
}

export function looksNonJapanese(text: string): boolean {
  return NON_JAPANESE.test(text);
}
