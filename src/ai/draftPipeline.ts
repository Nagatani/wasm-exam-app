// AI作問サポート's draft pipeline, without React: verify a generated
// solution by running it, repair it once when its run has a problem
// (solutionDiagnosis.ts), generate another draft while one still has a
// problem (draftSelection.ts), and add boundary inputs to the one kept
// (boundaryInputs.ts). The model and the runners are passed in, so
// AiAssistPanel and the real-model evaluation (src/ai/eval/) run the same
// steps, and the unit tests run it with fakes.
import type { Language } from '../types/exam';
import { runtimeStderrExcerpt } from './aiErrorExplainContext.ts';
import type { AiTaskDraft } from './aiResponseShapes.ts';
import { boundaryInputs } from './boundaryInputs.ts';
import { draftRank, isAcceptableDraft, isBetterDraft, MAX_DRAFT_CANDIDATES } from './draftSelection.ts';
import { draftWarnings, starterHasProblem } from './draftWarnings.ts';
import {
  diagnoseVerification,
  repairImproved,
  repairNote,
  repairProgressText,
  type SolutionProblem,
} from './solutionDiagnosis.ts';
import { isGenerationAbortedError } from './structuredJson.ts';
import { SolutionCompileError, type InputVerification, type VerifiedCase } from './verifyInputs.ts';

export interface VerifiedDraft extends InputVerification {
  statementMarkdown: string;
  starterCode: string;
  solutionCode: string;
  // Set when the auto-repair's fix was kept: what it fixed (repairNote()).
  autoRepairNote?: string;
  // Drafts generated for this one, when more than one.
  candidateCount?: number;
}

// What happened to one generated draft (for the evaluation's report).
export interface CandidateLog {
  n: number;
  repairedFrom?: SolutionProblem['kind'];
  repairKept?: boolean;
  // What the repair was told (the compile error or a failing input's
  // stderr, cut short), so an evaluation report shows why a draft failed.
  problemDetail?: string;
  rank?: [number, number, number];
  // The starter was replaced by one made from the solution (rewriteStarter).
  starterRewritten?: boolean;
  // The preview warnings of the draft as verified (after any repair).
  warnings?: string[];
  acceptable?: boolean;
  error?: string;
}

const MAX_LOGGED_DETAIL_CHARS = 300;

function problemDetail(problem: SolutionProblem, language: Language): string | undefined {
  const text =
    problem.kind === 'compile'
      ? problem.stderr
      : problem.kind === 'runtime'
        ? runtimeStderrExcerpt(language, problem.example.stderr) || `${problem.example.stage}（エラー出力なし）`
        : problem.kind === 'constant'
          ? `すべての入力で同じ出力: ${problem.output}`
          : undefined;
  return text === undefined ? undefined : text.trim().slice(0, MAX_LOGGED_DETAIL_CHARS);
}

export interface DraftPipelineDeps {
  language: Language;
  // Run the solution on the inputs (aiAssistVerify.ts); throws
  // SolutionCompileError when it doesn't compile.
  verify(solutionCode: string, inputs: string[]): Promise<InputVerification>;
  // Ask the model for a fixed solution (aiAssist.ts repairSolutionCode).
  repair(input: { statementMarkdown: string; brokenSolutionCode: string; problem: SolutionProblem }): Promise<string>;
  onStep?(phase: 'generating' | 'verifying', text: string): void;
  // Make a new starter code from a working solution (aiAssist.ts
  // generateStarterFromSolution). Optional: without it a draft whose only
  // problem is its starter is generated again as a whole.
  rewriteStarter?(input: { statementMarkdown: string; solutionCode: string }): Promise<string>;
  onCandidate?(log: CandidateLog): void;
}

type Verified = InputVerification & { solutionCode: string; autoRepairNote?: string };

// Verify `solutionCode`; when it doesn't compile, fails on most inputs,
// prints nothing or prints one fixed value, ask the model once to fix it. A
// fix that compiles but isn't better than the original run is dropped.
export async function verifyWithAutoRepair(
  deps: DraftPipelineDeps,
  solutionCode: string,
  statementMarkdown: string,
  inputs: string[],
  signal: AbortSignal,
  log: CandidateLog = { n: 1 },
): Promise<Verified> {
  let original: InputVerification | null = null;
  let problem: SolutionProblem;
  try {
    original = await deps.verify(solutionCode, inputs);
    const found = diagnoseVerification(original);
    if (found === null || signal.aborted) return { solutionCode, ...original };
    problem = found;
  } catch (err) {
    if (!(err instanceof SolutionCompileError) || signal.aborted) throw err;
    problem = { kind: 'compile', stderr: err.stderr };
  }
  log.repairedFrom = problem.kind;
  log.problemDetail = problemDetail(problem, deps.language);
  log.repairKept = false;
  deps.onStep?.('generating', repairProgressText(problem));
  let repairedCode: string;
  try {
    repairedCode = await deps.repair({ statementMarkdown, brokenSolutionCode: solutionCode, problem });
  } catch (err) {
    // Only a compile failure has nothing to fall back on.
    if (original === null || isGenerationAbortedError(err)) throw err;
    return { solutionCode, ...original };
  }
  deps.onStep?.('verifying', '修正後の解答例を再検証しています...');
  if (original === null) {
    const verification = await deps.verify(repairedCode, inputs);
    log.repairKept = true;
    return { solutionCode: repairedCode, ...verification, autoRepairNote: repairNote(problem) };
  }
  let repaired: InputVerification;
  try {
    repaired = await deps.verify(repairedCode, inputs);
  } catch (err) {
    if (err instanceof SolutionCompileError) return { solutionCode, ...original };
    throw err;
  }
  if (!repairImproved(original, repaired)) return { solutionCode, ...original };
  log.repairKept = true;
  return { solutionCode: repairedCode, ...repaired, autoRepairNote: repairNote(problem) };
}

// Boundary inputs from the solution's comparison constants (the model
// rarely writes them), run through the solution like the generated ones.
// Only inputs it handled are kept; a verification without real outputs
// (Java without a judge) gets none.
export async function withBoundaryCases<T extends { solutionCode: string; verified: VerifiedCase[]; unverifiedJava: boolean }>(
  deps: Pick<DraftPipelineDeps, 'verify' | 'onStep'>,
  verification: T,
  generatedInputs: string[],
): Promise<T> {
  if (verification.unverifiedJava) return verification;
  const extra = boundaryInputs(verification.solutionCode, generatedInputs);
  if (extra.length === 0) return verification;
  deps.onStep?.('verifying', '解答例の条件の境界にあたる入力を追加しています...');
  try {
    const more = await deps.verify(verification.solutionCode, extra);
    if (more.unverifiedJava) return verification;
    return {
      ...verification,
      verified: [...verification.verified, ...more.verified.map((c) => ({ ...c, boundary: true }))],
    };
  } catch {
    return verification;
  }
}

// Generate a draft (or a variation) with `generate`, verify it, and while
// it still has a problem try again, up to MAX_DRAFT_CANDIDATES drafts,
// keeping the best. An abort after the first one returns the best so far.
export async function generateBestDraft(
  deps: DraftPipelineDeps,
  generate: () => Promise<AiTaskDraft>,
  requestedCases: number,
  signal: AbortSignal,
): Promise<VerifiedDraft> {
  const { language } = deps;
  let best: { draft: VerifiedDraft; inputs: string[] } | null = null;
  let lastError: unknown = null;
  let tried = 0;
  for (let n = 1; n <= MAX_DRAFT_CANDIDATES; n++) {
    if (n > 1) {
      deps.onStep?.(
        'generating',
        `下書きに問題が残ったため、別の下書きを生成しています（${n}/${MAX_DRAFT_CANDIDATES}）...`,
      );
    }
    const log: CandidateLog = { n };
    let candidate: { draft: VerifiedDraft; inputs: string[] };
    try {
      const generated = await generate();
      deps.onStep?.('verifying', '解答例を実行してテストケースの期待値を求めています...');
      const verification = await verifyWithAutoRepair(
        deps,
        generated.solutionCode,
        generated.statementMarkdown,
        generated.testCaseInputs,
        signal,
        log,
      );
      candidate = {
        draft: { statementMarkdown: generated.statementMarkdown, starterCode: generated.starterCode, ...verification },
        inputs: generated.testCaseInputs,
      };
    } catch (err) {
      tried = n;
      if (isGenerationAbortedError(err) || signal.aborted) {
        if (best) break;
        throw err;
      }
      // A draft that couldn't be generated or verified: try another one.
      lastError = err;
      deps.onCandidate?.({ ...log, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    tried = n;
    // A working solution with an unusable starter (Node.js APIs, its own
    // readline(), a copy of the solution): ask for a starter made from the
    // solution, which is cheaper than a whole new draft. Seen in the second
    // real-model run, where a repaired JS solution kept its starter's
    // require('readline') and the draft was generated again.
    if (
      deps.rewriteStarter &&
      diagnoseVerification(candidate.draft) === null &&
      starterHasProblem({ ...candidate.draft, language })
    ) {
      deps.onStep?.('generating', '初期コードに問題があったため、解答例から作り直しています...');
      try {
        const starterCode = await deps.rewriteStarter({
          statementMarkdown: candidate.draft.statementMarkdown,
          solutionCode: candidate.draft.solutionCode,
        });
        if (!starterHasProblem({ ...candidate.draft, starterCode, language })) {
          candidate = { ...candidate, draft: { ...candidate.draft, starterCode } };
          log.starterRewritten = true;
        }
      } catch (err) {
        if (isGenerationAbortedError(err) || signal.aborted) {
          if (best) break;
          throw err;
        }
        // Keep the draft with its starter; the warning stays.
      }
    }
    log.rank = draftRank({ ...candidate.draft, language });
    const warnings = draftWarnings({ ...candidate.draft, language });
    if (warnings.length > 0) log.warnings = warnings;
    log.acceptable = isAcceptableDraft({ ...candidate.draft, language }, requestedCases);
    deps.onCandidate?.(log);
    if (best === null || isBetterDraft({ ...candidate.draft, language }, { ...best.draft, language })) {
      best = candidate;
    }
    if (isAcceptableDraft({ ...best.draft, language }, requestedCases)) break;
  }
  if (best === null) throw lastError;
  const withBoundary = await withBoundaryCases(deps, best.draft, best.inputs);
  return tried > 1 ? { ...withBoundary, candidateCount: tried } : withBoundary;
}
