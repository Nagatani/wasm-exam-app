import { withFiles, type TaskFile } from '../../shared/taskFiles.js';
import type { Language } from '../types/exam';
import type { JudgeVerdict } from '../types/student';
import { renderWithinBudget, truncateToTokens } from './promptBudget.ts';

// The pure, dependency-free half of ./aiHint.ts — what the model is shown
// per stage and the code-leak guard applied to its answer. Split out so it
// can be unit-tested without pulling in @mlc-ai/web-llm (aiHint.ts's model
// loading), and so the "never shows a hidden test's output" rule has a test.

export type HintStage = 1 | 2 | 3;

export const HINT_STAGE_LABEL: Record<HintStage, string> = {
  1: 'ヒント1: 着眼点',
  2: 'ヒント2: 確かめ方',
  3: 'ヒント3: 見直す場所',
};

export interface HintContext {
  language: Language;
  statementMarkdown: string;
  code: string;
  verdict: JudgeVerdict;
  compileStderr: string | null;
  // The task's test cases as the student has them: every input, an expected
  // output only for samples (only a sample's is ever used here anyway).
  testCases?: ReadonlyArray<HintTestCase>;
}

interface HintTestCase {
  id: string;
  input: string;
  isSample: boolean;
  expectedOutput?: string;
  // C, Java, Python tasks (shared/taskFiles.js); `content` of a sample's expected ones only.
  files?: readonly TaskFile[];
  expectedFiles?: readonly { name: string; content?: string }[];
}

const inputOf = (tc: HintTestCase) => block(withFiles(tc.input, tc.files));
// A sample's only.
const expectedOf = (tc: HintTestCase) =>
  block(withFiles(tc.expectedOutput ?? '', tc.expectedFiles?.map(({ name, content = '' }) => ({ name, content }))));

// Per input / output shown to the model; a sample is usually a few lines.
const MAX_EXAMPLE_TOKENS = 120;
// Failing hidden test cases whose input is shown (stage 2 on).
const MAX_HIDDEN_INPUTS = 2;

function block(text: string): string {
  const t = text.replace(/\n+$/, '');
  return t === '' ? '(空)' : truncateToTokens(t, MAX_EXAMPLE_TOKENS);
}

const OVERALL_STATUS_LABEL: Record<JudgeVerdict['overallStatus'], string> = {
  AC: '全テストケース正解',
  WA: '不正解（一部または全部のテストケースで出力が一致しない）',
  CE: 'コンパイルエラー',
  TLE: '実行時間超過',
  MLE: 'メモリ超過',
};

// What the model is allowed to see, built up progressively by stage. Never
// includes a hidden test case's expected output — PracticeTask's testCases
// only ever carry it for samples in the first place (see
// server/src/routes/practice.ts), so there's nothing to redact here beyond
// simply not asking for it.
// The user message of a hint request. Stage 1 never shows the model the
// student's code: measured with real models (2026-12-13), any stage that saw
// the code tended to name the bug or the fix, and a stage-1 hint is meant to
// point at the problem statement only — so it structurally can't.
// `budget` (promptBudget.ts) is the rest of the request and its reply size:
// the statement and the code are cut to fit the context window.
export function buildHintUserMessage(
  stage: HintStage,
  ctx: HintContext,
  languageLabel: string,
  budget?: { others: string; maxReplyTokens: number },
): string {
  const render = (p: { statement: string; code: string; context: string }) => {
    const code = stage === 1 ? '' : `【生徒の現在のコード（${languageLabel}）】\n${p.code}\n\n`;
    return `【問題文】\n${p.statement}\n\n${code}【${p.context}】`;
  };
  const parts = {
    statement: { text: ctx.statementMarkdown, minTokens: 300 },
    code: { text: stage === 1 ? '' : ctx.code || '(まだ何も書かれていません)', minTokens: 400 },
    context: { text: buildStageContext(stage, ctx), minTokens: 150 },
  };
  if (!budget) {
    return render({ statement: parts.statement.text, code: parts.code.text, context: parts.context.text });
  }
  return renderWithinBudget(
    budget.others,
    parts,
    ['context', 'statement', 'code'],
    budget.maxReplyTokens,
    render,
  );
}

export function buildStageContext(stage: HintStage, ctx: HintContext): string {
  const lines: string[] = [`直近の実行結果: ${OVERALL_STATUS_LABEL[ctx.verdict.overallStatus]}`];
  const testCaseById = new Map((ctx.testCases ?? []).map((tc) => [tc.id, tc]));

  if (stage === 1) {
    // The samples are part of the problem (stage 1 points at the statement
    // and its examples): input and expected output, never the student's run.
    for (const tc of ctx.testCases ?? []) {
      if (!tc.isSample || tc.expectedOutput === undefined) continue;
      lines.push('', '入出力例（サンプル）:', '入力:', inputOf(tc), '期待される出力:', expectedOf(tc));
    }
    return lines.join('\n');
  }

  if (ctx.verdict.overallStatus === 'CE' && ctx.compileStderr) {
    lines.push('', 'コンパイルエラーの内容:', ctx.compileStderr.slice(0, 2000));
  }

  let hiddenInputs = 0;
  for (const r of ctx.verdict.results) {
    const tc = testCaseById.get(r.testCaseId);
    if (r.isSample) {
      lines.push('', `サンプルテストケース（${r.status}）:`);
      if (tc) lines.push('入力:', inputOf(tc));
      if (tc?.isSample && tc.expectedOutput !== undefined) lines.push('期待される出力:', expectedOf(tc));
      const actual = withFiles(r.actualOutput, r.files);
      lines.push('実際の出力:', actual ? block(actual) : '(なし)');
    } else if (r.status !== 'AC') {
      // Hidden test case: never the actual/expected output, only the
      // non-revealing category hint already computed server-side (same one
      // shown to the student for a non-sample WA — see judge.ts's
      // computeWaHint), the coarse per-test status, and its input (students
      // get every input; only a hidden expected output is secret).
      lines.push('', `非公開テストケース（${r.status}）${r.hint ? `: ${r.hint}` : ''}`);
      if (tc && hiddenInputs < MAX_HIDDEN_INPUTS) {
        hiddenInputs++;
        lines.push('入力:', inputOf(tc));
      }
    }
  }

  return lines.join('\n');
}

// A reply the guard rejected (code, a loop on one phrase) on every one of
// the request's own retries. The student may ask again, but after
// MAX_UNSUITABLE_ROUNDS such rounds for the same request and the same run
// HintPanel stops offering it: the model keeps writing the same kind of
// answer for this code, so more tries only cost time.
export class UnsuitableReplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsuitableReplyError';
  }
}

export const MAX_UNSUITABLE_ROUNDS = 2;

export type GiveUpKind = 'hint' | 'explain' | 'followUp';

const GIVE_UP_SUBJECT: Record<GiveUpKind, string> = {
  hint: 'このヒント',
  explain: 'エラーの解説',
  followUp: '質問への回答',
};

// Shown in place of the button once a request is given up.
export function giveUpMessage(kind: GiveUpKind): string {
  return `${GIVE_UP_SUBJECT[kind]}は、今のコードではAIがうまく作れませんでした（${MAX_UNSUITABLE_ROUNDS}回続けて取り消し）。何度試しても同じになりやすいので、問題文の入出力例と自分のプログラムの出力を見比べるか、先生に質問してみましょう。コードを直して実行し直すと、また使えます。`;
}

export const MAX_FOLLOW_UP_TURNS = 2;
export const MAX_FOLLOW_UP_QUESTION_CHARS = 100;

// Best-effort safety net, not a guarantee: the system prompt's NO_CODE_RULE
// isn't reliably followed by a 3B model (see the 2026-09-19 note above this
// file's STAGE_INSTRUCTION — stage 3 was observed emitting the literal
// corrected line despite being told not to). This catches common code leaks
// across all 5 supported languages (C, Java, JS, TS, Python) and rejects the
// output rather than showing it, so a retry (new sampling) gets another chance
// instead of the student seeing a near-complete answer. Deliberately simple /
// over-inclusive: a false positive just costs a retry, which is cheap here.
const CODE_LIKE_PATTERN = new RegExp(
  [
    // Markdown code fences
    '```',
    // C-family control flow, braces/semicolons, comparison & inc/dec operators, arrows
    '\\bfor\\s*\\(',
    '\\bwhile\\s*\\(',
    '\\bif\\s*\\(',
    '[{};]',
    '==',
    '!=',
    '<=',
    '>=',
    '\\+\\+',
    '--',
    '=>',
    // C
    '\\bscanf\\s*\\(',
    '\\bprintf\\s*\\(',
    '#include\\b',
    '\\bint\\s+main\\b',
    // Python
    '\\bdef\\s+\\w+\\s*\\(',
    '\\brange\\s*\\(',
    '\\bprint\\s*\\(',
    '\\belif\\b',
    '\\binput\\s*\\(',
    '\\bfor\\s+\\w+\\s+in\\b',
    '\\b(?:if|while)\\s+[A-Za-z0-9_(\\s!=<>+\\-*/%]+\\s*:',
    // JavaScript / TypeScript
    '\\b(?:const|let|var)\\s+\\w+\\s*(?::[^=\\n]+)?=',
    '\\bconsole\\.log\\b',
    '\\bfunction\\s+\\w*\\s*\\(',
    '\\breadline\\s*\\(',
    // Java
    '\\bSystem\\.out\\b',
    '\\bScanner\\b',
    '\\bpublic\\s+(?:static\\s+)?(?:void|class)\\b',
  ].join('|'),
);

const LANGUAGE_EXTRA_CODE_PATTERN: Partial<Record<Language, RegExp>> = {
  PYTHON: /\bimport\s+\w+|\blambda\s+\w+:/,
  JS: /\breturn\s+[A-Za-z0-9_([\s]/,
  TS: /\b(?:interface|type)\s+\w+\s*[={]|\breturn\s+[A-Za-z0-9_([\s]/,
  JAVA: /\bimport\s+java\.|\bnew\s+[A-Z]\w*\s*\(/,
  C: /\b(?:int|long|double|char|void)\s+\w+\s*(?:=|\[)/,
};

// A hint telling the student what to change an expression into — the fix
// itself, even when the expression has none of the operators above (seen in
// real Qwen3.5 4B stage-2 hints: 「(a + b) // 2」から「(a + b) / 2」に変更,
// range の終値を n+1 に変更). Quoting the student's own expression
// (「条件 `s > 80` は偽になり」) stays allowed.
const REPLACEMENT_PATTERNS = [
  // 「old」から「new」に変更 / `old` を `new` に直す, the new one an expression
  /[「`][^」`\n]+[」`]\s*(?:から|を)[^。\n]{0,20}?[「`][^」`\n]*[-+*/%<>=][^」`\n]*[」`]\s*に(?:変更|変え|直|書き換|置き換)/,
  // n+1 に変更 / (a + b) / 2 に直す: an operator between two operands, then the verb
  /[\w)\]]\s*(?:[-+*%]|\/\/?)\s*[\w(][\w).\]]*\s*[」`]?\s*に(?:変更|変え|直|書き換|置き換)/,
];

export function looksLikeCode(text: string, language?: Language): boolean {
  if (CODE_LIKE_PATTERN.test(text)) return true;
  if (REPLACEMENT_PATTERNS.some((p) => p.test(text))) return true;
  if (language) {
    const extra = LANGUAGE_EXTRA_CODE_PATTERN[language];
    if (extra?.test(text)) return true;
  }
  return false;
}

// A small model sometimes loops on one short phrase until max_tokens (seen
// with Qwen3.5 2B: 「正しく正しく正しく…」). Such a reply is rejected and
// retried like one containing code. A longer phrase looping without any
// punctuation is caught too (Qwen3.5 4B, error explanation: 「冒頭が 2 つの
// スペースで始まる行に」 until max_tokens).
export function looksDegenerate(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (/(.{1,8}?)\1{5,}/su.test(compact)) return true;
  if (/(.{9,60}?)\1{2,}/su.test(compact)) return true;
  // The same sentence or clause over and over (numbers ignored, so a
  // counting loop like 「2 個なら 2、3 個なら 3、…」 counts as one).
  const counts = new Map<string, number>();
  for (const part of text.split(/[。、！？!?\n]/)) {
    const key = part.replace(/\s+/g, '').replace(/\d+/g, '#');
    if (key.length < 6) continue;
    const n = (counts.get(key) ?? 0) + 1;
    if (n >= 3) return true;
    counts.set(key, n);
  }
  return false;
}
