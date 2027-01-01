import { completionsAt, type CatalogLanguage, type CompletionKind } from '../lib/completionCatalog';
import type { Monaco } from './monacoLoader';

// The code editor's 入力補完, set up once per page when Monaco loads
// (CodeEditor). Whether an editor shows it is decided per editor by its
// options (lib/editorSettings.ts toMonacoOptions: the exam's
// exams.editorCompletion and the browser's setting), so the providers here
// are global.
//
// - C / Java / Python: a fixed list of keywords, basic functions and classes,
//   plus the names already in the code (lib/completionCatalog.ts).
// - JS / TS: Monaco's built-in TypeScript service, limited to what the
//   app's runner has: the ECMAScript library and the harness's
//   readline() / read() / print() / write() / console / fs — not the browser's DOM
//   (document, alert…) nor Node.js (process, require), which the program
//   can't use (judge/runner/shared/jsHarness.js, docs/languages.md).

const CATALOG_LANGUAGES: CatalogLanguage[] = ['c', 'java', 'python'];

// The JS/TS runner's built-in functions (jsHarness.js), as declarations for
// the TypeScript service: completion, and no "Cannot find name 'readline'"
// in a TS task.
const JS_HARNESS_DTS = `
/** 標準入力を1行返します（改行は含みません）。行がなくなったら '' を返します。 */
declare function readline(): string;
/** readline() の別名です。 */
declare function readLine(): string;
/** 残りの標準入力をまとめて文字列で返します。 */
declare function read(): string;
/** 引数をスペース区切りで出力し、最後に改行します。 */
declare function print(...args: unknown[]): void;
/** 改行せずに出力します。 */
declare function write(s: unknown): void;
/** すべて標準出力へ出力します（print と同じ）。 */
declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  info(...args: unknown[]): void;
  debug(...args: unknown[]): void;
};
/** プログラム専用のフォルダーにあるファイルの読み書き。Node.js の fs と同じ名前の、同期の関数だけです。 */
declare const fs: {
  /** ファイルの内容を文字列で返します。 */
  readFileSync(path: string, options: 'utf8' | 'utf-8' | { encoding: 'utf8' | 'utf-8' }): string;
  /** 文字コードを省略すると、バイト列を返します（文字列にするには toString()）。 */
  readFileSync(path: string): Uint8Array;
  /** ファイルを作って書き込みます。もとの内容は消えます。 */
  writeFileSync(path: string, data: string | Uint8Array, options?: string | { encoding?: string; flag?: 'w' | 'a' | 'wx' | 'ax' }): void;
  /** ファイルの最後に書き足します。なければ作ります。 */
  appendFileSync(path: string, data: string | Uint8Array, options?: string): void;
  /** ファイルやフォルダーがあれば true を返します。 */
  existsSync(path: string): boolean;
  /** フォルダーの中にある名前の一覧を返します。 */
  readdirSync(path: string): string[];
  statSync(path: string): { size: number; isFile(): boolean; isDirectory(): boolean };
  mkdirSync(path: string, options?: { recursive?: boolean }): void;
  /** ファイルを消します。 */
  unlinkSync(path: string): void;
  rmdirSync(path: string): void;
  rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  renameSync(from: string, to: string): void;
  copyFileSync(from: string, to: string): void;
};
`;

let registered = false;

export function ensureEditorCompletions(monaco: Monaco): void {
  if (registered) return;
  registered = true;

  const kinds = monaco.languages.CompletionItemKind;
  const kindOf: Record<CompletionKind, number> = {
    keyword: kinds.Keyword,
    function: kinds.Function,
    method: kinds.Method,
    class: kinds.Class,
    module: kinds.Module,
    constant: kinds.Constant,
    property: kinds.Property,
    word: kinds.Text,
  };

  for (const language of CATALOG_LANGUAGES) {
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: ['.', '<', '#'],
      provideCompletionItems(model, position) {
        const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        const { entries, replaceLength } = completionsAt(language, before, model.getValue());
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: position.column - replaceLength,
          endColumn: position.column,
        };
        return {
          suggestions: entries.map((e, i) => ({
            label: e.label,
            kind: kindOf[e.kind],
            detail: e.detail,
            insertText: e.label,
            range,
            // The list's order (the catalog's, then the code's names) among
            // equally good matches.
            sortText: String(i).padStart(4, '0'),
          })),
        };
      },
    });
  }

  const ts = monaco.languages.typescript;
  if (ts) {
    for (const defaults of [ts.javascriptDefaults, ts.typescriptDefaults]) {
      defaults.setCompilerOptions({ ...defaults.getCompilerOptions(), lib: ['es2022'] });
      defaults.addExtraLib(JS_HARNESS_DTS, 'file:///wasm-exam-harness.d.ts');
    }
  }
}
