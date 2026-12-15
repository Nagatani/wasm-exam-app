// AI作問サポート: when a generated draft still has a problem after its
// verification (and auto-repair), generate another one and keep the best —
// measured with real models, a draft's quality varies a lot from sample to
// sample (6/15 usable for Qwen3.5 4B), so a second try often succeeds where
// a repair of the first can't. Pure, so it can be unit-tested; AiAssistPanel
// runs the loop.
import { draftWarnings, type DraftForWarnings } from './draftWarnings.ts';
import { diagnoseVerification } from './solutionDiagnosis.ts';
import type { InputVerification } from './verifyInputs.ts';

// Drafts generated at most for one request (each one is a full generation,
// so the worst case takes this many times as long).
export const MAX_DRAFT_CANDIDATES = 3;

export type DraftCandidate = DraftForWarnings & InputVerification;

const SEVERITY = { runtime: 3, empty: 2, constant: 1 } as const;

// Lower is better, compared element by element: what's wrong with the
// solution's run, how many preview warnings, then fewer usable test cases.
export function draftRank(draft: DraftCandidate): [number, number, number] {
  const problem = diagnoseVerification(draft);
  const severity = problem === null || problem.kind === 'compile' ? 0 : SEVERITY[problem.kind];
  return [severity, draftWarnings(draft).length, -draft.verified.length];
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

// Whether `candidate` is strictly better than `best` (the earlier one wins a tie).
export function isBetterDraft(candidate: DraftCandidate, best: DraftCandidate): boolean {
  return compareRanks(draftRank(candidate), draftRank(best)) < 0;
}

// Good enough to stop generating: the solution runs properly, nothing to
// warn about, and at least half of the requested test cases. A draft
// without real outputs (Java without a judge) can't be judged, so another
// try wouldn't be either.
export function isAcceptableDraft(draft: DraftCandidate, requestedCases: number): boolean {
  if (draft.unverifiedJava) return true;
  const [severity, warnings] = draftRank(draft);
  return severity === 0 && warnings === 0 && draft.verified.length * 2 >= requestedCases;
}
