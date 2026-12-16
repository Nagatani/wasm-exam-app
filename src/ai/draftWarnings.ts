// AI作問サポート: problems in a generated draft that running the solution
// doesn't catch (it ran, so the draft looks fine). Measured with real models:
// small models often write a solution that never reads stdin or prints
// nothing, copy the solution into the starter code, or quote the ねらい in
// the statement. Pure, so it can be unit-tested.
import type { Language } from '../types/exam';
import { redefinedIoFunction, usesUnavailableNodeApi } from './languageIo.ts';

export interface DraftForWarnings {
  statementMarkdown: string;
  starterCode: string;
  solutionCode: string;
  verified: ReadonlyArray<{ input: string; expectedOutput: string }>;
  // Java without a judge: expected outputs are empty on purpose.
  unverifiedJava: boolean;
  language: Language;
}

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

function normalizeCode(code: string): string {
  return code.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
}

// A starter code the draft can't ship with (the warnings below that are about
// the starter alone): one using Node.js APIs or defining the harness's I/O
// functions, or a copy of the solution. AI作問サポート then asks for a new
// starter from the (working) solution instead of a whole new draft.
export function starterHasProblem(draft: Pick<DraftForWarnings, 'language' | 'starterCode' | 'solutionCode'>): boolean {
  const starter = normalizeCode(draft.starterCode);
  return (
    usesUnavailableNodeApi(draft.language, draft.starterCode) ||
    redefinedIoFunction(draft.language, draft.starterCode) !== null ||
    (starter !== '' && starter === normalizeCode(draft.solutionCode))
  );
}

export function draftWarnings(draft: DraftForWarnings): string[] {
  const warnings: string[] = [];
  const cases = draft.verified;
  if (!draft.unverifiedJava && cases.length > 0) {
    const outputs = cases.map((c) => c.expectedOutput.trim());
    const distinctInputs = new Set(cases.map((c) => c.input.trim())).size;
    if (outputs.every((o) => o === '')) {
      warnings.push(
        '解答例はどの入力でも何も出力しませんでした。標準入力を読んで結果を出力するプログラムになっているか確認してください。',
      );
    } else if (distinctInputs >= 2 && new Set(outputs).size === 1) {
      warnings.push(
        '解答例は異なる入力に対してすべて同じ値を出力しました。入力を読まずに固定の値を出力していないか確認してください。',
      );
    }
  }
  const nodeOnly = [
    ['解答例', draft.solutionCode],
    ['初期コード', draft.starterCode],
  ].filter(([, code]) => usesUnavailableNodeApi(draft.language, code));
  if (nodeOnly.length > 0) {
    warnings.push(
      `${nodeOnly.map(([label]) => label).join('・')}が Node.js の機能（require・process・import など）を使っています。この環境では使えないため実行時エラーになります。readline() で入力を読み、print() で出力する形に直してください。`,
    );
  }
  const ownIo = [
    ['解答例', draft.solutionCode],
    ['初期コード', draft.starterCode],
  ].flatMap(([label, code]) => {
    const name = redefinedIoFunction(draft.language, code);
    return name === null ? [] : [`${label}（${name}）`];
  });
  if (ownIo.length > 0) {
    warnings.push(
      `${ownIo.join('・')}が、入出力用に用意されている関数を自分で定義しています。この環境では readline()・read()・print()・write() が最初から使えるので、定義を消してそのまま呼び出してください。`,
    );
  }
  const starter = normalizeCode(draft.starterCode);
  if (starter !== '' && starter === normalizeCode(draft.solutionCode)) {
    warnings.push('初期コードが解答例と同じです。反映する前に、初期コードから解答部分を取り除いてください。');
  }
  const foreign = (
    [
      ['問題文', draft.statementMarkdown],
      ['初期コード', draft.starterCode],
      ['解答例', draft.solutionCode],
    ] as const
  )
    .map(([label, text]) => [label, nonJapaneseLine(text)] as const)
    .filter(([, line]) => line !== null);
  if (foreign.length > 0) {
    warnings.push(
      `${foreign.map(([label]) => label).join('・')}に中国語など日本語以外の文があります（「${foreign[0][1]}」）。反映後に日本語に直してください。`,
    );
  }
  if (draft.statementMarkdown.includes('ねらい')) {
    warnings.push(
      '問題文に「ねらい」という語が含まれています。学習のねらいは生徒に見せない前提なので、必要なければ削除してください。',
    );
  }
  return warnings;
}
