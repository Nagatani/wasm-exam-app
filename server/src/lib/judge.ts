// Judging is shared with the frontend (shared/judging.js): compareOutput,
// judgeSubmission — the only place a verdict is computed — and the judging
// wire types. Re-exported so server code imports them from here.
export { compareOutput, judgeSubmission } from '../../../shared/judging.js';
export type {
  ClientTestCaseOutcome,
  Comparison,
  ComparisonMode,
  JudgeInput,
  JudgeVerdict,
  OverallStatus,
  PerTestCaseResult,
  PerTestCaseStatus,
} from '../../../shared/judging.js';
