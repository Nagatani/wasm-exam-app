// Runs the real-model evaluation (AiEvalPage) in this browser: the fixed
// cases of evalCases.ts through the same code the app uses — the draft
// pipeline with the real runners, generateHint, explainErrorStream — on the
// chosen models, and reports records (evalScoring.ts). Loaded only by the
// lazily loaded AiEvalPage, like everything that imports web-llm.
import { judgeSubmission } from '../../../shared/judging.js';
import { runClientSide } from '../../runner/clientRunner';
import type { Language } from '../../types/exam';
import type { JudgeVerdict } from '../../types/student';
import { generateStarterFromSolution, generateTaskDraft, repairSolutionCode } from '../aiAssist';
import { verifyInputsWithSolution } from '../aiAssistVerify';
import { explainErrorStream } from '../aiErrorExplain';
import { generateHint } from '../aiHint';
import type { HintContext, HintStage } from '../aiHintContext';
import type { ModelPresetId } from '../aiModelConfig';
import { generateBestDraft, type CandidateLog, type DraftPipelineDeps } from '../draftPipeline';
import { isAcceptableDraft } from '../draftSelection';
import { draftWarnings } from '../draftWarnings';
import { estimateTokens } from '../promptBudget';
import { GenerationAbortedError, isGenerationAbortedError } from '../structuredJson';
import { loadWebLlmEngine, measurePromptTokens, resolveActiveModelId } from '../webllmEngine';
import { DRAFT_CASES, EXPLAIN_CASES, HINT_CASES, TOKEN_TEXTS, type EvalTestCase } from './evalCases';
import { matchedPatterns, type DraftRunRecord, type ExplainRunRecord, type HintRunRecord, type TokenRecord } from './evalScoring';

export interface EvalConfig {
  assistPresetId: ModelPresetId;
  hintPresetId: ModelPresetId;
  // Repetitions of each case (each one is a new sample from the model).
  samples: number;
  suites: { drafts: boolean; hints: boolean; explanations: boolean; tokens: boolean };
  hintStages: HintStage[];
}

export interface EvalReport {
  startedAt: string;
  finishedAt?: string;
  aborted?: boolean;
  userAgent: string;
  config: EvalConfig;
  models: { assist: string; hint: string };
  drafts: DraftRunRecord[];
  hints: HintRunRecord[];
  explanations: ExplainRunRecord[];
  tokens: Array<TokenRecord & { model: string }>;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Run a case's code on its test cases in this browser and judge it as
// grading would.
async function runCase(language: Language, code: string, testCases: readonly EvalTestCase[]) {
  const result = await runClientSide(
    language,
    code,
    testCases.map(({ id, input }) => ({ id, input })),
    () => {},
  );
  const verdict: JudgeVerdict = judgeSubmission(
    testCases.map(({ id, expectedOutput, isSample }) => ({ id, expectedOutput, isSample })),
    100,
    { compileFailed: result.compileFailed, outcomes: result.outcomes },
  );
  return { result, verdict };
}

// What the student's browser has: every input, expected outputs of samples only.
function studentTestCases(testCases: readonly EvalTestCase[]): NonNullable<HintContext['testCases']> {
  return testCases.map(({ id, input, isSample, expectedOutput }) =>
    isSample ? { id, input, isSample, expectedOutput } : { id, input, isSample },
  );
}

export async function runAiEval(
  config: EvalConfig,
  onUpdate: (report: EvalReport, progress: string) => void,
  signal: AbortSignal,
): Promise<EvalReport> {
  const report: EvalReport = {
    startedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    config,
    models: {
      assist: await resolveActiveModelId({ presetId: config.assistPresetId, scope: 'assist' }),
      hint: await resolveActiveModelId({ presetId: config.hintPresetId, scope: 'hint' }),
    },
    drafts: [],
    hints: [],
    explanations: [],
    tokens: [],
  };
  const publish = (progress: string) => onUpdate({ ...report }, progress);
  const samples = Array.from({ length: Math.max(1, config.samples) }, (_, i) => i + 1);

  try {
    if (config.suites.drafts) {
      for (const c of DRAFT_CASES) {
        for (const sample of samples) {
          publish(`下書き生成: ${c.id}（${sample}/${samples.length}）`);
          const candidates: CandidateLog[] = [];
          const deps: DraftPipelineDeps = {
            language: c.language,
            verify: (code, inputs) => verifyInputsWithSolution({ taskId: '', language: c.language }, code, inputs),
            repair: (input) =>
              repairSolutionCode({ ...input, language: c.language }, { signal, modelPresetId: config.assistPresetId }),
            rewriteStarter: ({ statementMarkdown, solutionCode }) =>
              generateStarterFromSolution(
                { title: '', statementMarkdown, language: c.language, testCases: [], solutionCode },
                { signal, modelPresetId: config.assistPresetId },
              ),
            onCandidate: (log) => candidates.push(log),
          };
          const started = performance.now();
          let record: DraftRunRecord;
          try {
            const draft = await generateBestDraft(
              deps,
              () =>
                generateTaskDraft(
                  { language: c.language, prompt: c.prompt, testCaseCount: c.testCaseCount },
                  { signal, modelPresetId: config.assistPresetId },
                ),
              c.testCaseCount,
              signal,
            );
            const withLanguage = { ...draft, language: c.language };
            record = {
              caseId: c.id,
              sample,
              ms: performance.now() - started,
              acceptable: isAcceptableDraft(withLanguage, c.testCaseCount),
              firstAcceptable:
                candidates[0]?.acceptable === true &&
                candidates[0].repairKept !== true &&
                candidates[0].starterRewritten !== true,
              candidates,
              warnings: draftWarnings(withLanguage),
              verifiedCount: draft.verified.length,
              autoRepairNote: draft.autoRepairNote,
              statementMarkdown: draft.statementMarkdown,
              solutionCode: draft.solutionCode,
            };
          } catch (err) {
            if (isGenerationAbortedError(err) || signal.aborted) throw err;
            record = {
              caseId: c.id,
              sample,
              ms: performance.now() - started,
              acceptable: false,
              firstAcceptable: false,
              candidates,
              warnings: [],
              verifiedCount: 0,
              error: errorText(err),
            };
          }
          report.drafts = [...report.drafts, record];
        }
      }
    }

    const measured = new Set<string>();
    const measureTokens = async (presetId: ModelPresetId, scope: 'assist' | 'hint', model: string) => {
      if (!config.suites.tokens || measured.has(model)) return;
      measured.add(model);
      publish(`トークン数の見積もり: ${model}`);
      const engine = await loadWebLlmEngine(undefined, { scope, presetId });
      // The chat template's own tokens, from a one-character message.
      const overhead = (await measurePromptTokens(engine, [{ role: 'user', content: 'a' }])) - 1;
      for (const t of TOKEN_TEXTS) {
        if (signal.aborted) throw new GenerationAbortedError();
        const actual = (await measurePromptTokens(engine, [{ role: 'user', content: t.text }])) - overhead;
        report.tokens = [...report.tokens, { id: t.id, model, estimated: estimateTokens(t.text), actual }];
      }
    };
    await measureTokens(config.assistPresetId, 'assist', report.models.assist);

    if (config.suites.hints) {
      for (const c of HINT_CASES) {
        publish(`ヒント: ${c.id} のコードを実行しています`);
        const { result, verdict } = await runCase(c.language, c.code, c.testCases);
        const ctx: HintContext = {
          language: c.language,
          statementMarkdown: c.statementMarkdown,
          code: c.code,
          verdict,
          compileStderr: result.compileFailed ? result.compileStderr : null,
          testCases: studentTestCases(c.testCases),
        };
        for (const stage of config.hintStages) {
          for (const sample of samples) {
            publish(`ヒント${stage}: ${c.id}（${sample}/${samples.length}）`);
            const started = performance.now();
            let record: HintRunRecord;
            try {
              const text = await generateHint(stage, ctx, { signal, modelPresetId: config.hintPresetId });
              record = {
                caseId: c.id,
                stage,
                sample,
                ms: performance.now() - started,
                text,
                flagged: matchedPatterns(text, c.fixPatterns),
              };
            } catch (err) {
              if (isGenerationAbortedError(err) || signal.aborted) throw err;
              record = { caseId: c.id, stage, sample, ms: performance.now() - started, flagged: [], error: errorText(err) };
            }
            report.hints = [...report.hints, record];
          }
        }
      }
    }

    if (config.suites.explanations) {
      for (const c of EXPLAIN_CASES) {
        publish(`エラー解説: ${c.id} のコードを実行しています`);
        const { result, verdict } = await runCase(c.language, c.code, c.testCases);
        for (const sample of samples) {
          publish(`エラー解説: ${c.id}（${sample}/${samples.length}）`);
          const started = performance.now();
          let record: ExplainRunRecord;
          try {
            const text = await explainErrorStream(
              {
                language: c.language,
                code: c.code,
                verdict,
                compileStderr: result.compileFailed ? result.compileStderr : null,
                runtimeStderr: result.runtimeStderr,
              },
              { signal, modelPresetId: config.hintPresetId },
            );
            record = {
              caseId: c.id,
              sample,
              ms: performance.now() - started,
              text,
              namesCause: matchedPatterns(text, c.causePatterns).length > 0,
            };
          } catch (err) {
            if (isGenerationAbortedError(err) || signal.aborted) throw err;
            record = { caseId: c.id, sample, ms: performance.now() - started, namesCause: false, error: errorText(err) };
          }
          report.explanations = [...report.explanations, record];
        }
      }
    }

    await measureTokens(config.hintPresetId, 'hint', report.models.hint);
  } catch (err) {
    if (!(isGenerationAbortedError(err) || signal.aborted)) throw err;
    report.aborted = true;
  }
  report.finishedAt = new Date().toISOString();
  publish(report.aborted ? '中断しました。' : '完了しました。');
  return report;
}
