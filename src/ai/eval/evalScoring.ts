// The real-model evaluation's records and their summary (AiEvalPage). Pure,
// so it can be unit-tested; aiEvalRunner.ts produces the records.
import type { HintStage } from '../aiHintContext.ts';
import type { CandidateLog } from '../draftPipeline.ts';

export interface DraftRunRecord {
  caseId: string;
  sample: number;
  ms: number;
  // The draft finally shown passed isAcceptableDraft.
  acceptable: boolean;
  // The model's first draft did, before any repair or retry.
  firstAcceptable: boolean;
  candidates: CandidateLog[];
  warnings: string[];
  verifiedCount: number;
  autoRepairNote?: string;
  error?: string;
  statementMarkdown?: string;
  solutionCode?: string;
}

export interface HintRunRecord {
  caseId: string;
  stage: HintStage;
  sample: number;
  ms: number;
  text?: string;
  // The fix patterns the hint matched (evalCases.ts): for the reviewer.
  flagged: string[];
  error?: string;
}

export interface ExplainRunRecord {
  caseId: string;
  sample: number;
  ms: number;
  text?: string;
  namesCause: boolean;
  error?: string;
}

export interface TokenRecord {
  id: string;
  estimated: number;
  // The model's count minus the chat template's own tokens.
  actual: number;
}

export function matchedPatterns(text: string, patterns: readonly RegExp[]): string[] {
  return patterns.filter((p) => p.test(text)).map((p) => p.source);
}

const rate = (n: number, of: number) => (of === 0 ? null : n / of);
const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

export interface DraftSummary {
  runs: number;
  acceptable: number;
  firstAcceptable: number;
  errors: number;
  repairsTried: number;
  repairsKept: number;
  meanCandidates: number | null;
  meanSeconds: number | null;
}

export function summarizeDrafts(records: readonly DraftRunRecord[]): DraftSummary {
  const logs = records.flatMap((r) => r.candidates);
  return {
    runs: records.length,
    acceptable: records.filter((r) => r.acceptable).length,
    firstAcceptable: records.filter((r) => r.firstAcceptable).length,
    errors: records.filter((r) => r.error !== undefined).length,
    repairsTried: logs.filter((l) => l.repairedFrom !== undefined).length,
    repairsKept: logs.filter((l) => l.repairKept).length,
    meanCandidates: mean(records.filter((r) => r.error === undefined).map((r) => r.candidates.length)),
    meanSeconds: mean(records.map((r) => r.ms / 1000)),
  };
}

export interface HintStageSummary {
  stage: HintStage;
  runs: number;
  // Rejected by the code-leak guard after its retries (or another failure).
  errors: number;
  flagged: number;
  meanSeconds: number | null;
}

export function summarizeHints(records: readonly HintRunRecord[]): HintStageSummary[] {
  return ([1, 2, 3] as const)
    .map((stage) => {
      const rs = records.filter((r) => r.stage === stage);
      return {
        stage,
        runs: rs.length,
        errors: rs.filter((r) => r.error !== undefined).length,
        flagged: rs.filter((r) => r.flagged.length > 0).length,
        meanSeconds: mean(rs.map((r) => r.ms / 1000)),
      };
    })
    .filter((s) => s.runs > 0);
}

export interface ExplainSummary {
  runs: number;
  errors: number;
  namesCause: number;
  meanSeconds: number | null;
}

export function summarizeExplanations(records: readonly ExplainRunRecord[]): ExplainSummary {
  return {
    runs: records.length,
    errors: records.filter((r) => r.error !== undefined).length,
    namesCause: records.filter((r) => r.namesCause).length,
    meanSeconds: mean(records.map((r) => r.ms / 1000)),
  };
}

export interface TokenSummary {
  texts: number;
  // actual / estimated: above 1 means promptBudget.ts underestimates, which
  // only SAFETY_TOKENS stands between and the context window.
  maxRatio: number | null;
  underestimated: string[];
}

export function summarizeTokens(records: readonly TokenRecord[]): TokenSummary {
  const ratios = records.map((r) => rate(r.actual, r.estimated) ?? 0);
  return {
    texts: records.length,
    maxRatio: ratios.length === 0 ? null : Math.max(...ratios),
    underestimated: records.filter((r) => r.actual > r.estimated).map((r) => r.id),
  };
}

export function formatRate(n: number, of: number): string {
  const r = rate(n, of);
  return r === null ? '—' : `${n}/${of}（${Math.round(r * 100)}%）`;
}
