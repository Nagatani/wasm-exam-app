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
import type { HintContext } from '../aiHintContext';
import type { ModelPresetId } from '../aiModelConfig';
import { generateBestDraft, type CandidateLog, type DraftPipelineDeps } from '../draftPipeline';
import { isAcceptableDraft } from '../draftSelection';
import { draftWarnings } from '../draftWarnings';
import { estimateTokens } from '../promptBudget';
import { GenerationAbortedError, isGenerationAbortedError } from '../structuredJson';
import { discardWebLlmEngine, loadWebLlmEngine, measurePromptTokens, resolveActiveModelId } from '../webllmEngine';
import { DRAFT_CASES, EXPLAIN_CASES, HINT_CASES, TOKEN_TEXTS, type EvalTestCase } from './evalCases';
import {
  completedKeys,
  draftKey,
  explainKey,
  hintKey,
  SleepWatcher,
  SleptError,
  tokenKey,
  type EvalConfig,
  type EvalReport,
} from './evalProgress';
import { matchedPatterns, type DraftRunRecord, type ExplainRunRecord, type HintRunRecord } from './evalScoring';

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export type { EvalConfig, EvalReport } from './evalProgress';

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

// A run the computer slept through is thrown away and started again, at
// most this many times in a row (then the run stops with an error).
const MAX_SLEEP_RETRIES = 3;

// `resume`: saved progress (evalProgress.ts) to continue — its config and
// models are kept and the runs it holds are skipped. `onUpdate` gets the
// report after every run, to show and to save.
export async function runAiEval(
  config: EvalConfig,
  onUpdate: (report: EvalReport, progress: string) => void,
  signal: AbortSignal,
  resume?: EvalReport,
): Promise<EvalReport> {
  const report: EvalReport = resume
    ? {
        ...resume,
        finishedAt: undefined,
        aborted: undefined,
        resumedAt: [...(resume.resumedAt ?? []), new Date().toISOString()],
      }
    : {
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
  if (resume) config = resume.config;
  const done = completedKeys(report);
  const publish = (progress: string) => onUpdate({ ...report }, progress);
  const samples = Array.from({ length: Math.max(1, config.samples) }, (_, i) => i + 1);
  const watcher = new SleepWatcher({
    now: () => Date.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  });

  // One run, with its own signal: started again when the computer slept
  // during it, after dropping the engine (its GPU device is likely gone —
  // the next run loads the model again from the browser's cache).
  const surviveSleep = async <T>(label: string, run: (runSignal: AbortSignal) => Promise<T>): Promise<T> => {
    for (let retry = 0; ; retry++) {
      const controller = new AbortController();
      const forward = () => controller.abort();
      signal.addEventListener('abort', forward, { once: true });
      try {
        const task = run(controller.signal);
        task.catch(() => {}); // it may settle after being given up on
        return await watcher.run(task);
      } catch (err) {
        if (!(err instanceof SleptError) || signal.aborted) throw err;
        controller.abort();
        discardWebLlmEngine();
        if (retry >= MAX_SLEEP_RETRIES) throw err;
        report.sleepRetries = (report.sleepRetries ?? 0) + 1;
        publish(`スリープから復帰しました。モデルを読み込み直して、${label} をやり直します`);
      } finally {
        signal.removeEventListener('abort', forward);
      }
    }
  };
  const stopping = (err: unknown) => isGenerationAbortedError(err) || signal.aborted || err instanceof SleptError;

  try {
    if (config.suites.drafts) {
      for (const c of DRAFT_CASES) {
        for (const sample of samples) {
          if (done.has(draftKey(c.id, sample))) continue;
          const label = `下書き生成: ${c.id}（${sample}/${samples.length}）`;
          publish(label);
          const record = await surviveSleep(label, async (runSignal): Promise<DraftRunRecord> => {
            const candidates: CandidateLog[] = [];
            const deps: DraftPipelineDeps = {
              language: c.language,
              verify: (code, inputs) => verifyInputsWithSolution({ taskId: '', language: c.language }, code, inputs),
              repair: (input) =>
                repairSolutionCode(
                  { ...input, language: c.language },
                  { signal: runSignal, modelPresetId: config.assistPresetId },
                ),
              rewriteStarter: ({ statementMarkdown, solutionCode }) =>
                generateStarterFromSolution(
                  { title: '', statementMarkdown, language: c.language, testCases: [], solutionCode },
                  { signal: runSignal, modelPresetId: config.assistPresetId },
                ),
              onCandidate: (log) => candidates.push(log),
            };
            const started = performance.now();
            try {
              const draft = await generateBestDraft(
                deps,
                () =>
                  generateTaskDraft(
                    { language: c.language, prompt: c.prompt, testCaseCount: c.testCaseCount },
                    { signal: runSignal, modelPresetId: config.assistPresetId },
                  ),
                c.testCaseCount,
                runSignal,
              );
              const withLanguage = { ...draft, language: c.language };
              return {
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
              if (stopping(err) || runSignal.aborted) throw err;
              return {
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
          });
          report.drafts = [...report.drafts, record];
        }
      }
    }

    const measureTokens = async (presetId: ModelPresetId, scope: 'assist' | 'hint', model: string) => {
      if (!config.suites.tokens) return;
      const pending = TOKEN_TEXTS.filter((t) => !done.has(tokenKey(model, t.id)));
      if (pending.length === 0) return;
      const label = `トークン数の見積もり: ${model}`;
      publish(label);
      const records = await surviveSleep(label, async (runSignal) => {
        const engine = await loadWebLlmEngine(undefined, { scope, presetId });
        // The chat template's own tokens, from a one-character message.
        const overhead = (await measurePromptTokens(engine, [{ role: 'user', content: 'a' }])) - 1;
        const out: EvalReport['tokens'] = [];
        for (const t of pending) {
          if (runSignal.aborted) throw new GenerationAbortedError();
          const actual = (await measurePromptTokens(engine, [{ role: 'user', content: t.text }])) - overhead;
          out.push({ id: t.id, model, estimated: estimateTokens(t.text), actual });
        }
        return out;
      });
      for (const r of records) done.add(tokenKey(model, r.id));
      report.tokens = [...report.tokens, ...records];
    };
    await measureTokens(config.assistPresetId, 'assist', report.models.assist);

    if (config.suites.hints) {
      for (const c of HINT_CASES) {
        const todo = config.hintStages.flatMap((stage) =>
          samples.filter((sample) => !done.has(hintKey(c.id, stage, sample))).map((sample) => ({ stage, sample })),
        );
        if (todo.length === 0) continue;
        publish(`ヒント: ${c.id} のコードを実行しています`);
        const { result, verdict } = await surviveSleep(`${c.id} の実行`, () => runCase(c.language, c.code, c.testCases));
        const ctx: HintContext = {
          language: c.language,
          statementMarkdown: c.statementMarkdown,
          code: c.code,
          verdict,
          compileStderr: result.compileFailed ? result.compileStderr : null,
          testCases: studentTestCases(c.testCases),
        };
        for (const { stage, sample } of todo) {
          const label = `ヒント${stage}: ${c.id}（${sample}/${samples.length}）`;
          publish(label);
          const record = await surviveSleep(label, async (runSignal): Promise<HintRunRecord> => {
            const started = performance.now();
            try {
              const text = await generateHint(stage, ctx, { signal: runSignal, modelPresetId: config.hintPresetId });
              return {
                caseId: c.id,
                stage,
                sample,
                ms: performance.now() - started,
                text,
                flagged: matchedPatterns(text, c.fixPatterns),
              };
            } catch (err) {
              if (stopping(err) || runSignal.aborted) throw err;
              return { caseId: c.id, stage, sample, ms: performance.now() - started, flagged: [], error: errorText(err) };
            }
          });
          report.hints = [...report.hints, record];
        }
      }
    }

    if (config.suites.explanations) {
      for (const c of EXPLAIN_CASES) {
        const todo = samples.filter((sample) => !done.has(explainKey(c.id, sample)));
        if (todo.length === 0) continue;
        publish(`エラー解説: ${c.id} のコードを実行しています`);
        const { result, verdict } = await surviveSleep(`${c.id} の実行`, () => runCase(c.language, c.code, c.testCases));
        for (const sample of todo) {
          const label = `エラー解説: ${c.id}（${sample}/${samples.length}）`;
          publish(label);
          const record = await surviveSleep(label, async (runSignal): Promise<ExplainRunRecord> => {
            const started = performance.now();
            try {
              const text = await explainErrorStream(
                {
                  language: c.language,
                  code: c.code,
                  verdict,
                  compileStderr: result.compileFailed ? result.compileStderr : null,
                  runtimeStderr: result.runtimeStderr,
                },
                { signal: runSignal, modelPresetId: config.hintPresetId },
              );
              return {
                caseId: c.id,
                sample,
                ms: performance.now() - started,
                text,
                namesCause: matchedPatterns(text, c.causePatterns).length > 0,
              };
            } catch (err) {
              if (stopping(err) || runSignal.aborted) throw err;
              return { caseId: c.id, sample, ms: performance.now() - started, namesCause: false, error: errorText(err) };
            }
          });
          report.explanations = [...report.explanations, record];
        }
      }
    }

    await measureTokens(config.hintPresetId, 'hint', report.models.hint);
  } catch (err) {
    if (!(isGenerationAbortedError(err) || signal.aborted)) throw err;
    report.aborted = true;
  } finally {
    watcher.stop();
  }
  report.finishedAt = new Date().toISOString();
  publish(report.aborted ? '中断しました。' : '完了しました。');
  return report;
}
