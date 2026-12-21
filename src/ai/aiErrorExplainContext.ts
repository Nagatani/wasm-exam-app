import type { Language } from '../types/exam';
import type { JudgeVerdict, PerTestCaseStatus } from '../types/student';
import { ioEnvironmentNote } from './languageIo.ts';

// Pure, dependency-free context builder for beginner-friendly compiler/runtime
// error explanations in PRACTICE mode. Deliberately excludes the problem
// statement, reference solutions, and ALL hidden test case outputs so no
// answer or hidden test data can ever enter the prompt.

export const ERROR_EXPLAIN_NO_CODE_RULE =
  '重要な制約: 修正後のコード・擬似コード・具体的な条件式や行（for文、if文、比較の式、代入文、引数を書いた関数呼び出しなど）を一切書かないでください。記号や名前を1つだけ挙げること（例: 「;」が足りない、「}」が閉じていない、Scanner が見つからない）は構いません。エラーの意味と確認すべき観点だけを、自然な日本語の文章で説明してください。';

export interface ErrorExplainContext {
  language: Language;
  code: string;
  verdict: JudgeVerdict;
  compileStderr: string | null;
  // stderr of the last run's failing test cases, by test case id (the
  // browser's runner, or the judge for Java). Not secret: it comes from the
  // student's own code and a test's input, and every input is sent to the
  // student anyway; no expected output ever reaches a runner.
  runtimeStderr?: Record<string, string>;
}

const RUNTIME_ERROR_STATUSES: ReadonlySet<PerTestCaseStatus> = new Set(['RE', 'TLE', 'MLE']);

const RUNTIME_STATUS_DESC: Record<'RE' | 'TLE' | 'MLE', string> = {
  RE: '実行時エラー（RE）',
  TLE: '実行時間超過（TLE）',
  MLE: 'メモリ超過（MLE）',
};

export function hasExplainableError(
  verdict: JudgeVerdict | null,
  compileStderr: string | null,
): boolean {
  if (!verdict) return false;
  if (verdict.overallStatus === 'CE') return true;
  if (compileStderr && compileStderr.trim() !== '') return true;
  if (verdict.overallStatus === 'TLE' || verdict.overallStatus === 'MLE') return true;
  return verdict.results.some((r) => RUNTIME_ERROR_STATUSES.has(r.status));
}

function findErrorLineNumber(compileStderr: string | null): number | null {
  if (!compileStderr) return null;
  // Matches typical compiler/interpreter line references:
  //   main.c:12:5: error: ...
  //   Main.java:8: error: ...
  //   File "<string>", line 14
  //   (line 7:3)
  const patterns = [
    /:(\d+):\d+:/,
    /\.java:(\d+):/,
    /line\s+(\d+)/i,
    /:(\d+):/,
  ];
  for (const re of patterns) {
    const m = compileStderr.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return null;
}

/**
 * Extracts a short, line-numbered snippet around the error line (when known)
 * or the first ~60 lines of student code, capped to keep the prompt compact.
 */
export function extractCodeSnippet(
  code: string,
  compileStderr: string | null,
  runtimeLine: number | null = null,
): string {
  if (!code.trim()) return '(コードが入力されていません)';
  const lines = code.split(/\r?\n/);
  const targetLine = findErrorLineNumber(compileStderr) ?? runtimeLine;

  let startIdx = 0;
  let endIdx = Math.min(lines.length, 60);
  if (targetLine !== null && targetLine <= lines.length) {
    startIdx = Math.max(0, targetLine - 6);
    endIdx = Math.min(lines.length, targetLine + 5);
  }

  const numbered = lines
    .slice(startIdx, endIdx)
    .map((line, offset) => `${startIdx + offset + 1}: ${line}`)
    .join('\n');

  return numbered.slice(0, 1500);
}

const MAX_RUNTIME_EXCERPT_CHARS = 600;

/**
 * The part of a runtime error's stderr worth showing the model: Python's
 * traceback ends with the exception (keep the tail), Java's stack trace and
 * JS's error start with it (keep the head). Of a JS/TS stack only the
 * program's own frames are kept (`at f (main.js:3:7)`, as the harness writes
 * them); any other `at …` line points into the runner (an older or raw V8
 * stack) and only costs tokens. Asset URLs elsewhere are noise and are
 * dropped too.
 */
export function runtimeStderrExcerpt(language: Language, stderr: string): string {
  let text = stderr;
  if (language === 'JS' || language === 'TS') {
    text = text
      .split('\n')
      .filter((line) => !/^\s*at\s/.test(line) || /\bmain\.(?:js|ts):\d+/.test(line))
      .join('\n');
  }
  text = text.replace(/\b(?:https?|blob):[^\s)]+/g, '…').trim();
  if (text.length <= MAX_RUNTIME_EXCERPT_CHARS) return text;
  if (language === 'PYTHON') {
    const tail = text.slice(-MAX_RUNTIME_EXCERPT_CHARS);
    const nl = tail.indexOf('\n');
    return `…${nl >= 0 ? tail.slice(nl) : tail}`;
  }
  const head = text.slice(0, MAX_RUNTIME_EXCERPT_CHARS);
  const nl = head.lastIndexOf('\n');
  return `${nl > 0 ? head.slice(0, nl) : head}\n…`;
}

/**
 * The line of the student's code a runtime error points at, when the
 * language's trace says so: the innermost `main.py` frame of a Python
 * traceback (the last one; `<main>` in older runners), the top `Main.java`
 * frame of a Java trace, the top `main.js` / `main.ts` frame of a JS/TS
 * error.
 */
export function runtimeErrorLine(language: Language, stderr: string): number | null {
  let m: RegExpMatchArray | null | undefined = null;
  if (language === 'PYTHON') {
    m = [...stderr.matchAll(/File "(?:main\.py|<main>)", line (\d+)/g)].at(-1);
  } else if (language === 'JAVA') {
    m = stderr.match(/\(Main\.java:(\d+)\)/);
  } else if (language === 'JS' || language === 'TS') {
    m = stderr.match(/\bmain\.(?:js|ts):(\d+)/);
  }
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Builds the user message for `explainErrorStream`.
 * Strictly omits:
 * - Problem statement / reference solutions
 * - Any hidden test case's actualOutput, expectedOutput, or WA hint (its
 *   stderr may appear: see `runtimeStderr`)
 * - Passing (AC) and wrong-answer (WA) test cases
 */
export function buildErrorExplainContext(ctx: ErrorExplainContext): string {
  const lines: string[] = [];

  if (ctx.verdict.overallStatus === 'CE' || (ctx.compileStderr && ctx.compileStderr.trim() !== '')) {
    lines.push('エラー種別: コンパイル／構文エラー（CE）');
    if (ctx.compileStderr && ctx.compileStderr.trim() !== '') {
      lines.push('', 'エラーメッセージ:', ctx.compileStderr.slice(0, 2000));
    }
  }

  let addedHiddenRuntimeSummary = false;
  for (const r of ctx.verdict.results) {
    if (r.status !== 'RE' && r.status !== 'TLE' && r.status !== 'MLE') continue;
    if (r.isSample) {
      lines.push(
        '',
        `サンプルテストケースで${RUNTIME_STATUS_DESC[r.status]}が発生しました。`,
        `  実際の出力: ${r.actualOutput ? r.actualOutput.slice(0, 500) : '(なし)'}`,
      );
    } else if (!addedHiddenRuntimeSummary) {
      // Hidden test case: never include actualOutput, expectedOutput, or hint.
      lines.push('', `非公開テストケースで${RUNTIME_STATUS_DESC[r.status]}が発生しました。`);
      addedHiddenRuntimeSummary = true;
    }
  }

  if (
    lines.length === 0 &&
    (ctx.verdict.overallStatus === 'TLE' || ctx.verdict.overallStatus === 'MLE')
  ) {
    lines.push(`エラー種別: ${RUNTIME_STATUS_DESC[ctx.verdict.overallStatus]}`);
  }

  // The error output of one failing test case (a sample first): the
  // exception and where it happened are what an explanation needs most.
  const failing = ctx.verdict.results
    .filter((r) => RUNTIME_ERROR_STATUSES.has(r.status) && ctx.runtimeStderr?.[r.testCaseId]?.trim())
    .sort((a, b) => Number(b.isSample) - Number(a.isSample));
  let runtimeLine: number | null = null;
  if (failing.length > 0) {
    const r = failing[0];
    const stderr = ctx.runtimeStderr![r.testCaseId];
    lines.push(
      '',
      `${r.isSample ? 'サンプル' : '非公開'}テストケースでのエラー出力（抜粋）:`,
      runtimeStderrExcerpt(ctx.language, stderr),
    );
    runtimeLine = runtimeErrorLine(ctx.language, stderr);
  }

  lines.push(
    '',
    `該当箇所の周辺コード（${ctx.language}）:`,
    extractCodeSnippet(ctx.code, ctx.compileStderr, runtimeLine),
  );

  return lines.join('\n');
}

export function buildErrorExplainSystemPrompt(
  language: Language,
  languageLabel: string,
  attempt = 0,
): string {
  const retryNudge =
    attempt > 0
      ? '\n\n（注意: 直前の回答にはコードやそれに近い具体的な記述が含まれていたため却下されました。今回はコードの行・式・引数付きの呼び出しを書かず、記号や名前は1つずつ挙げるだけにして、自然な日本語の文章でエラーの意味を説明し直してください。）'
      : '';

  return `あなたはプログラミング初学者をサポートするアシスタントです。生徒の${languageLabel}コードで発生したコンパイルエラーや実行時エラー（RE / TLE / MLE）の意味を、初学者にも分かるやさしい日本語でかみ砕いて説明してください。

方針:
- 英語のエラーメッセージや専門用語を、初心者向けの言葉に言い換えて説明する。
- 「何のエラーなのか」「どのあたりを見直すとよいか」を2〜4文程度で簡潔に伝える。
- 答えや修正後のコードは教えず、生徒が自分で直せるように導く。
${ioEnvironmentNote(language, languageLabel)}

${ERROR_EXPLAIN_NO_CODE_RULE}${retryNudge}

回答は日本語で、2〜4文程度の短い文章のみにしてください。見出しや箇条書き、コードブロック（\`\`\`）は使わないでください。`;
}

// The guard on an error explanation (aiErrorExplain.ts). Not the hints'
// looksLikeCode: that rejects any `;`, `{`, `<=`, `printf(` or `Scanner`,
// and an explanation of the most common errors names exactly those
// (「セミコロン（;）が足りません」「Scanner が見つかりません」), so it was
// thrown away twice and the student got nothing. This one rejects only what
// is code: a fence, a control-flow header, a declaration, an assignment, a
// comparison or ++/-- with an operand, a call with arguments, or a line with
// no Japanese that reads as a statement. A single symbol or name passes.
const FIX_CODE_PATTERNS: RegExp[] = [
  /```/,
  /\b(?:for|while|if|switch)\s*\(/,
  /\bfor\s+[A-Za-z_]\w*\s+in\b/,
  /\bdef\s+[A-Za-z_]\w*\s*\(/,
  /#include\s*[<"]/,
  /\b(?:int|long|short|double|float|char|void|boolean|String)\s+\**[A-Za-z_]\w*\s*(?:=|\[|;)/,
  /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=\n]+)?=/,
  // An assignment: `x = 1`, `a[i] += 2` (but not `=` named on its own).
  /[A-Za-z_]\w*(?:\[[^\]\n]*\])?\s*[+\-*/%]?=(?!=)\s*[\w"'(-]/,
  // A comparison with operands: `i <= n`, `x==0`, `a < b`.
  /[\w)\]]\s*(?:==|!=|<=|>=)\s*[\w(-]/,
  /[\w)\]]\s[<>]\s[\w(-]/,
  /[A-Za-z_]\w*(?:\+\+|--)|(?:\+\+|--)[A-Za-z_]/,
  // `return x + 1` (but not 「return の前に」 or 'return').
  /\breturn\s+[A-Za-z0-9_([-]/,
];

// Statements only one language has, as code (not the keyword on its own:
// 「import の書き忘れ」 passes, `import sys` doesn't).
const LANGUAGE_FIX_CODE_PATTERNS: Partial<Record<Language, RegExp[]>> = {
  PYTHON: [/\bimport\s+[A-Za-z_][\w.]*/, /\bfrom\s+[A-Za-z_][\w.]*\s+import\b/, /\blambda\s+[A-Za-z_]\w*\s*:/],
  JAVA: [/\bimport\s+java\.[\w.*]+/],
  JS: [/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/],
  TS: [/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/, /\b(?:interface|type)\s+[A-Za-z_]\w*\s*[={]/],
};

// A call with arguments: `printf("%d", x)`, `range(1, n)`. `printf()` is a
// name, and a stack-trace frame's `(Main.java:5)` / `(Native Method)` is a
// location, not code.
const CALL = /[A-Za-z_][\w.$]*\(([^()\n]*)\)/g;
const FRAME_LOCATION = /^(?:[\w$.-]+\.(?:java|c|h|py|js|ts|mjs):\d+(?::\d+)?|Native Method|Unknown Source)$/;

function hasCallWithArguments(text: string): boolean {
  for (const m of text.matchAll(CALL)) {
    const args = m[1].trim();
    if (args !== '' && !FRAME_LOCATION.test(args)) return true;
  }
  return false;
}

const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e]/u;

function isCodeLine(line: string): boolean {
  const t = line.trim();
  if (t.length < 2 || JAPANESE.test(t)) return false;
  return /[;{]$/.test(t) || /^}/.test(t);
}

export function looksLikeFixCode(raw: string, language?: Language): boolean {
  // 「C++」 is a language name, not an increment.
  const text = raw.replace(/\bC\+\+/g, 'C');
  if (FIX_CODE_PATTERNS.some((re) => re.test(text))) return true;
  if (language && LANGUAGE_FIX_CODE_PATTERNS[language]?.some((re) => re.test(text))) return true;
  if (hasCallWithArguments(text)) return true;
  return text.split('\n').some(isCodeLine);
}
