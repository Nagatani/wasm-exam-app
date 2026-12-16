// AI作問サポート: is a generated solution's run bad enough to ask the model
// to fix it once (the auto-repair), and was the fix an improvement? Measured
// with real models, the usual failures besides a compile error are a solution
// that crashes on most inputs (e.g. Node's `require` in JS), prints nothing,
// or prints the same fixed value whatever the input. Pure, so it can be
// unit-tested; AiAssistPanel runs the repair.
import type { Language } from '../types/exam';
import { runtimeStderrExcerpt } from './aiErrorExplainContext.ts';
import { truncateToTokens } from './promptBudget.ts';
import type { FailedInput, InputVerification } from './verifyInputs.ts';

export type SolutionProblem =
  | { kind: 'compile'; stderr: string }
  // At least half of the inputs failed (RE / TLE / MLE).
  | { kind: 'runtime'; failed: number; total: number; example: FailedInput }
  | { kind: 'empty' }
  // The same output for at least MIN_DISTINCT_FOR_CONSTANT different inputs.
  | { kind: 'constant'; output: string };

// Two different inputs can legitimately give one answer (both "YES"); three
// all agreeing is rare enough for a correct solution to be worth a check —
// and the repair prompt lets the model keep a correct solution unchanged.
export const MIN_DISTINCT_FOR_CONSTANT = 3;

// What's wrong with a verified run, or null when nothing is. A run without
// real outputs (Java without a judge) is never judged.
export function diagnoseVerification(v: InputVerification): SolutionProblem | null {
  if (v.unverifiedJava) return null;
  const total = v.verified.length + v.failures.length;
  if (total === 0) return null;
  if (v.failures.length > 0 && v.failures.length * 2 >= total) {
    // An input with stderr tells the model the most.
    const example = v.failures.find((f) => f.stderr.trim() !== '') ?? v.failures[0];
    return { kind: 'runtime', failed: v.failures.length, total, example };
  }
  const outputs = v.verified.map((c) => c.expectedOutput.trim());
  if (outputs.length > 0 && outputs.every((o) => o === '')) return { kind: 'empty' };
  const distinctInputs = new Set(v.verified.map((c) => c.input.trim())).size;
  if (distinctInputs >= MIN_DISTINCT_FOR_CONSTANT && new Set(outputs).size === 1) {
    return { kind: 'constant', output: outputs[0] };
  }
  return null;
}

// Worst first; compile isn't ranked (a repaired run is always better than one
// that didn't compile).
const SEVERITY: Record<Exclude<SolutionProblem['kind'], 'compile'>, number> = {
  runtime: 3,
  empty: 2,
  constant: 1,
};

function severity(v: InputVerification): number {
  const p = diagnoseVerification(v);
  return p === null || p.kind === 'compile' ? 0 : SEVERITY[p.kind];
}

// Keep the repaired run only if it is better: a less serious problem (or
// none), or the same one with more inputs handled.
export function repairImproved(original: InputVerification, repaired: InputVerification): boolean {
  // The judge went away in between: no real outputs to compare.
  if (repaired.unverifiedJava) return false;
  const before = severity(original);
  const after = severity(repaired);
  if (after !== before) return after < before;
  return repaired.verified.length > original.verified.length;
}

const STAGE_LABEL: Record<string, string> = {
  runtime_error: '実行時エラー',
  tle: '時間切れ（無限ループの可能性）',
  mle: 'メモリ不足',
  missing: '実行が途中で止まった',
};

// The progress line shown while the repair runs.
export function repairProgressText(problem: SolutionProblem): string {
  switch (problem.kind) {
    case 'compile':
      return '解答例のコンパイルに失敗したため、自動修正を試みています...';
    case 'runtime':
      return '解答例が多くの入力でエラーになったため、自動修正を試みています...';
    case 'empty':
      return '解答例が何も出力しなかったため、自動修正を試みています...';
    case 'constant':
      return '解答例がどの入力にも同じ値を出力したため、確認と修正を試みています...';
  }
}

// The note on the draft preview after a kept repair.
export function repairNote(problem: SolutionProblem): string {
  switch (problem.kind) {
    case 'compile':
      return 'コンパイルエラーを自動修正して検証済み';
    case 'runtime':
      return '実行時エラーを自動修正して検証済み';
    case 'empty':
      return '何も出力しない解答例を自動修正して検証済み';
    case 'constant':
      return 'どの入力にも同じ値を出す解答例を自動修正して検証済み';
  }
}

const MAX_INPUT_TOKENS = 120;

// The repair prompt's description of the problem: a heading and the detail
// (compile output, an input and its error, …). The caller fits `detail` into
// the prompt budget. With the language, a runtime error's stderr is cut to
// what matters (runtimeStderrExcerpt: no JS runner frames).
export function describeProblemForRepair(
  problem: SolutionProblem,
  language?: Language,
): { heading: string; detail: string } {
  switch (problem.kind) {
    case 'compile':
      return { heading: 'コンパイルエラー（または構文エラー）', detail: problem.stderr };
    case 'runtime': {
      const { example } = problem;
      const stage = STAGE_LABEL[example.stage] ?? example.stage;
      const lines = [
        `${problem.total}個の入力のうち${problem.failed}個で、正常に終了しませんでした。`,
        `例: 次の入力で「${stage}」になりました。`,
        '【入力】',
        truncateToTokens(example.input, MAX_INPUT_TOKENS, 'head'),
      ];
      if (example.stderr.trim() !== '') {
        lines.push('【エラー出力】', language ? runtimeStderrExcerpt(language, example.stderr) : example.stderr.trim());
      }
      return { heading: '実行時の失敗', detail: lines.join('\n') };
    }
    case 'empty':
      return {
        heading: '何も出力しない',
        detail:
          'どの入力に対しても標準出力に何も出力しませんでした。標準入力から読み取り、問題文が求める結果を標準出力に出力するようにしてください。',
      };
    case 'constant':
      return {
        heading: 'どの入力にも同じ出力',
        detail: `異なる入力に対して、すべて同じ「${truncateToTokens(problem.output, MAX_INPUT_TOKENS, 'head')}」を出力しました。入力を読まずに固定の値を出力していないか確認してください。問題文の仕様どおりならこの出力が正しいこともあります。その場合はコードを変えずにそのまま出力してください。`,
      };
  }
}
