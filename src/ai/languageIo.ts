import type { Language } from '../types/exam';

// How a program reads stdin and writes stdout in *this* system's runners, for
// the AI prompts. Small models write the usual idioms of each language, and
// some of them don't work here: JS/TS run as a function body in a worker where
// `process` / `require` are undefined (judge/runner/shared/jsHarness.js), so a
// solution using `require('readline')` is an RE on every input and AI作問
// サポート's verification keeps no test case at all. Java is JDK 24 with
// compact source files, which the models barely know. Pure, so the wording is
// unit-tested; docs/languages.md is the human-facing version.

const IO_RULES: Record<Language, string[]> = {
  C: [
    '標準入力は scanf などで、標準出力は printf などで行う（int main(void) を書く）。',
    'C 標準ライブラリだけを使う。ファイル入出力やコマンドライン引数は使わない。',
    'WebAssembly（wasm32）で動くため long は4バイト。32ビットを超える整数は long long（%lld）を使う。',
  ],
  JAVA: [
    'JDK 24 で動く。クラス宣言を省略した書き方（void main() { ... }）で書き、IO.readln() で標準入力を1行読み、IO.println(...) で出力する。',
    'クラスを宣言する場合は、名前を必ず Main にする（public class Main）。Main 以外の公開クラス名はコンパイルエラーになる。',
    'JDK 標準ライブラリだけを使う。',
  ],
  JS: [
    'Node.js ではなく、ブラウザの Worker 上で動く。process・require・fs・module・Buffer は存在しない（使うと実行時エラーになる）。',
    '標準入力は組み込み関数 readline() で1行ずつ読む（改行は含まない。行がなくなると空文字列 \'\'）。残りの入力をまとめて読むときは read()。',
    '出力は print(...) か console.log(...) を使う。トップレベルの await は使えない。',
  ],
  TS: [
    'Node.js ではなく、ブラウザの Worker 上で動く（型注釈は取り除かれて JavaScript として実行される）。process・require・fs・module・Buffer は存在しない（使うと実行時エラーになる）。',
    '標準入力は組み込み関数 readline() で1行ずつ読む（改行は含まない。行がなくなると空文字列 \'\'）。残りの入力をまとめて読むときは read()。',
    '出力は print(...) か console.log(...) を使う。import 文・トップレベルの await は使えない。',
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

export function usesUnavailableNodeApi(language: Language, code: string): boolean {
  return (language === 'JS' || language === 'TS') && NODE_ONLY.test(code);
}
