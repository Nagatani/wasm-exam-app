import type { Language } from '../types/exam.ts';

// Every language a teacher can assign to a task (task.language). The student
// answers in exactly that language — there is no student-side picker.
export const ALL_LANGUAGES: Language[] = ['C', 'JAVA', 'JS', 'TS', 'PYTHON'];

// Languages that can actually be compiled/run. If a task's language isn't here
// (e.g. its `judge` service is down / not configured), the student UI disables
// run+submit. Every language's 実行 runs in the browser (Java on Demitasse);
// Java's submits and grading run on the judge (see SERVER_EXEC_LANGUAGES).
export const RUNNABLE_LANGUAGES: Language[] = ['C', 'JAVA', 'JS', 'TS', 'PYTHON'];

// Languages whose browser runtime is not the judge's, so the browser's
// outcomes never grade anything: a practice submit sends the source and the
// judge (JDK 25) runs it, and the teacher's solution checks / preview run
// there too. Java's 実行 and 自由入力で実行 still run in the browser on
// Demitasse, a quick preview whose result may rarely differ from the JDK's.
// For the other languages the browser and the judge share one runtime, so
// the browser's outcomes are what grading would see.
export const SERVER_EXEC_LANGUAGES: Language[] = ['JAVA'];

export function isServerExec(language: Language): boolean {
  return SERVER_EXEC_LANGUAGES.includes(language);
}

export const LANGUAGE_LABEL: Record<Language, string> = {
  C: 'C言語',
  JAVA: 'Java',
  JS: 'JavaScript',
  TS: 'TypeScript',
  PYTHON: 'Python',
};

// Monaco language id for the editor.
export const MONACO_LANGUAGE: Record<Language, 'c' | 'java' | 'javascript' | 'typescript' | 'python'> =
  {
    C: 'c',
    JAVA: 'java',
    JS: 'javascript',
    TS: 'typescript',
    PYTHON: 'python',
  };

// Filename shown above the editor / used as the compile unit name.
export const LANGUAGE_FILENAME: Record<Language, string> = {
  C: 'main.c',
  JAVA: 'Main.java',
  JS: 'main.js',
  TS: 'main.ts',
  PYTHON: 'main.py',
};

// Skeleton starter code the task editor pre-fills when a teacher picks a
// language, so the "初期テンプレートコード" field is never blank. The I/O helpers
// referenced here match each runner: C reads real stdin; Java is a JEP 512
// compact source file (JDK 25 in the judge) with an instance main() and
// java.lang.IO; the JS/TS worker exposes
// readline()/print(); Python runs under a redirected sys.stdin so
// input()/print() work normally.
export const LANGUAGE_TEMPLATE: Record<Language, string> = {
  C: `#include <stdio.h>

int main(void) {
    // ここにコードを書く

    return 0;
}
`,
  JAVA: `// Java 25（JEP 512）: クラス宣言なしのコンパクトソースファイル + インスタンス main
void main() {
    // IO.readln() で標準入力を1行読み、IO.println(...) で出力する
    String line = IO.readln();
    // ここにコードを書く

}
`,
  JS: `// readline() で標準入力を1行読み、print() で出力する
const input = readline();
// ここにコードを書く
`,
  TS: `// readline() で標準入力を1行読み、print() で出力する
const input: string = readline();
// ここにコードを書く
`,
  PYTHON: `# input() で標準入力を1行読み、print() で出力する
line = input()
# ここにコードを書く
`,
};

// The Java skeleton's comment before the judge moved to JDK 25: tasks saved
// with it still count as untouched.
const LEGACY_TEMPLATES = [
  LANGUAGE_TEMPLATE.JAVA.replace(
    'Java 25（JEP 512）: クラス宣言なしのコンパクトソースファイル',
    'JEP 495: クラス宣言なしの簡易ソースファイル',
  ),
];
const TEMPLATE_VALUES = new Set([...Object.values(LANGUAGE_TEMPLATE), ...LEGACY_TEMPLATES]);

// True when `code` is blank or still one of the untouched per-language
// templates — i.e. it's safe to swap in a different language's template
// without discarding anything the teacher actually wrote.
export function isUntouchedTemplate(code: string): boolean {
  return code.trim() === '' || TEMPLATE_VALUES.has(code);
}
