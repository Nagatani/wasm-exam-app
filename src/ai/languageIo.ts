import type { Language } from '../types/exam';

// How a program reads stdin and writes stdout in *this* system's runners, for
// the AI prompts. Small models write the usual idioms of each language, and
// some of them don't work here: JS/TS run as a function body in a worker where
// `process` / `require` are undefined (judge/runner/shared/jsHarness.js), so a
// solution using `require('readline')` is an RE on every input and AI作問
// サポート's verification keeps no test case at all. Java is JDK 25 with
// compact source files, which the models barely know. Pure, so the wording is
// unit-tested; docs/languages.md is the human-facing version.

const IO_RULES: Record<Language, string[]> = {
  C: [
    '標準入力は scanf などで、標準出力は printf などで行う（int main(void) を書く）。',
    'C 標準ライブラリだけを使う。ファイル入出力やコマンドライン引数は使わない。',
    'WebAssembly（wasm32）で動くため long は4バイト。32ビットを超える整数は long long（%lld）を使う。',
  ],
  JAVA: [
    'JDK 25 で動く。クラス宣言を省略した書き方（void main() { ... }）で書き、IO.readln() で標準入力を1行読み、IO.println(...) で出力する。',
    'クラスを宣言する場合は、名前を必ず Main にする（public class Main）。Main 以外の公開クラス名はコンパイルエラーになる。',
    'JDK 標準ライブラリだけを使う。',
  ],
  JS: [
    'Node.js ではなく、ブラウザの Worker 上で動く。process・require・module・Buffer は存在しない（使うと実行時エラーになる）。ファイルは、最初から用意されている fs の同期関数（fs.readFileSync(名前, "utf8")・fs.writeFileSync・fs.appendFileSync・fs.existsSync など）だけで読み書きする。',
    '標準入力は組み込み関数 readline() で1行ずつ読む（改行は含まない。行がなくなると空文字列 \'\'）。残りの入力をまとめて読むときは read()。',
    '出力は print(...) か console.log(...) を使う。トップレベルの await は使えない。',
    'readline()・read()・print()・write() は最初から用意されている。自分で定義したり、同じ名前の変数を宣言したりしない（const readline = … はエラーになり、自分で書いた readline() は入力を読めない）。',
  ],
  TS: [
    'Node.js ではなく、ブラウザの Worker 上で動く（型注釈は取り除かれて JavaScript として実行される）。process・require・module・Buffer は存在しない（使うと実行時エラーになる）。ファイルは、最初から用意されている fs の同期関数（fs.readFileSync(名前, "utf8")・fs.writeFileSync・fs.appendFileSync・fs.existsSync など）だけで読み書きする。',
    '標準入力は組み込み関数 readline() で1行ずつ読む（改行は含まない。行がなくなると空文字列 \'\'）。残りの入力をまとめて読むときは read()。',
    '出力は print(...) か console.log(...) を使う。import 文・トップレベルの await は使えない。',
    'readline()・read()・print()・write() は最初から用意されている。自分で定義したり、同じ名前の変数を宣言したりしない（const readline = … はエラーになり、自分で書いた readline() は入力を読めない）。',
  ],
  PYTHON: [
    '標準入力は input() か sys.stdin で読み、print() で出力する。',
    'Python 標準ライブラリだけを使う（numpy などの外部パッケージは使えない）。',
  ],
};

const IO_EXAMPLE: Record<Language, string> = {
  C: `#include <stdio.h>

int main(void) {
    int n;
    scanf("%d", &n);
    printf("%d\\n", n);
    return 0;
}`,
  JAVA: `void main() {
    int n = Integer.parseInt(IO.readln().trim());
    IO.println(n);
}`,
  JS: `const n = Number(readline().trim());
print(n);`,
  TS: `const n: number = Number(readline().trim());
print(n);`,
  PYTHON: `n = int(input())
print(n)`,
};

// A system-prompt block for any request that writes code in `language`
// (solution, starter, repair).
export function ioRulesForCode(language: Language, languageLabel: string): string {
  return `
${languageLabel}の実行環境（このシステム固有。コードは必ずこれに合わせること）:
${IO_RULES[language].map((r) => `- ${r}`).join('\n')}
入出力の書き方の例（整数を1つ読んで出力するだけの例。問題の中身ではない）:
${IO_EXAMPLE[language]}`;
}

// A shorter note for requests that explain or review code rather than write
// it (error explanations, code reviews): what the environment is, so the model
// doesn't blame or "improve" towards idioms that don't work here.
export function ioEnvironmentNote(language: Language, languageLabel: string): string {
  return `
この${languageLabel}の実行環境について（説明や提案はこれを前提にすること）:
${IO_RULES[language].map((r) => `- ${r}`).join('\n')}`;
}

// Idioms in a JS/TS draft that are certain to fail here (draftWarnings.ts).
const NODE_ONLY = /\b(?:require\s*\(|process\s*\.|import\s+[\w{*][^;\n]*\bfrom\b|Buffer\s*\.)/;

// A JS/TS program that defines the harness's own I/O functions: `const
// readline = …` is a SyntaxError against the harness's binding, and a
// `function readline()` of its own shadows it and reads nothing. Seen in
// real Qwen3.5 4B drafts (the real-model evaluation, 2 of 6 JS drafts).
const OWN_IO_FUNCTION =
  /(?:^|[^.\w$])(?:function\s*\*?\s*|(?:const|let|var)\s+)(readline|readLine|read|print|write)\b/m;

export function redefinedIoFunction(language: Language, code: string): string | null {
  if (language !== 'JS' && language !== 'TS') return null;
  return OWN_IO_FUNCTION.exec(code)?.[1] ?? null;
}

export function usesUnavailableNodeApi(language: Language, code: string): boolean {
  return (language === 'JS' || language === 'TS') && NODE_ONLY.test(code);
}

// Told to the repair prompt when a JS/TS solution uses a Node.js idiom: the
// I/O rules alone don't stop it (the second real-model run still had
// `const readline = require('readline')` in 4 of 7 failed JS candidates), so
// the fix is spelled out for this code.
export function nodeIdiomRepairNote(language: Language, code: string): string | null {
  if (!usesUnavailableNodeApi(language, code) && redefinedIoFunction(language, code) === null) return null;
  return [
    'このコードは Node.js の書き方（require(\'readline\')・process.stdin・自分で定義した readline など）を使っていますが、この環境では動きません。',
    'readline()・read()・print() は最初から用意されている組み込み関数です。require・readline モジュールの準備・readline や print の宣言や定義はすべて削除し、const line = readline(); のようにそのまま呼び出す形に書き直してください。',
  ].join('\n');
}
