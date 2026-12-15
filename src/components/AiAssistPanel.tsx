import { useEffect, useRef, useState } from 'react';
import {
  generateEdgeCaseInputs,
  generateStarterFromSolution,
  generateTaskDraft,
  generateVariationDraft,
  repairSolutionCode,
  reviewTaskStatement,
  type ExistingTaskContext,
} from '../ai/aiAssist';
import {
  getSelectedModelPresetId,
  MODEL_CATALOG,
  onModelPresetChanged,
  setSelectedModelPresetId,
  type ModelPresetId,
} from '../ai/aiModelConfig';
import {
  getCachedPresetIds,
  getLoadedModelId,
  getWebLlmState,
  interruptGenerate,
  isGenerationAbortedError,
  loadWebLlmEngine,
  onWebLlmCacheChanged,
  resolveActiveModelId,
} from '../ai/webllmEngine';
import { WebLlmDownloadBanner } from './WebLlmDownloadBanner';
import { LANGUAGE_LABEL } from '../lib/language';
import { ApiError } from '../api/client';
import type { ComparisonMode, Language } from '../types/exam';
import {
  SolutionCompileError,
  verifyInputsWithSolution,
  type GeneratedDraft,
  type FailedInput,
  type GeneratedEdgeCases,
  type InputVerification,
  type VerifiedCase,
} from '../ai/aiAssistVerify';
import { isAcceptableDraft, isBetterDraft, MAX_DRAFT_CANDIDATES } from '../ai/draftSelection';
import type { AiTaskDraft } from '../ai/aiResponseShapes';
import {
  diagnoseVerification,
  repairImproved,
  repairNote,
  repairProgressText,
  type SolutionProblem,
} from '../ai/solutionDiagnosis';
import type { LearningObjectiveContext } from '../ai/aiObjectiveContext';
import { boundaryInputs } from '../ai/boundaryInputs';
import { DraftPreview } from './aiAssist/DraftPreview';
import { EdgeCasesPreview } from './aiAssist/EdgeCasesPreview';
import { StarterPreview } from './aiAssist/StarterPreview';
import { StatementReview } from './aiAssist/StatementReview';

export interface AiAssistApplyDraft {
  statementMarkdown: string;
  starterCode: string;
  solutionCode: string;
  testCases: { input: string; expectedOutput: string }[];
}

export interface AiAssistExistingTask {
  title: string;
  statementMarkdown: string;
  language: Language;
  comparisonMode: ComparisonMode;
  testCases: { input: string; expectedOutput: string; isSample: boolean }[];
  solutionCode: string;
}

type AssistMode = 'draft' | 'variation' | 'edge-cases' | 'review' | 'starter';
type Phase = 'idle' | 'loading-model' | 'generating' | 'verifying' | 'ready' | 'error';

const RECOMMENDED_MODELS = MODEL_CATALOG.filter((m) => m.category === 'recommended');
const ALTERNATIVE_MODELS = MODEL_CATALOG.filter((m) => m.category === 'alternative');

const MODE_TABS: { id: AssistMode; label: string }[] = [
  { id: 'draft', label: '新規下書き生成' },
  { id: 'variation', label: '類題を生成' },
  { id: 'edge-cases', label: 'エッジケース入力追加' },
  { id: 'review', label: '問題文チェック' },
  { id: 'starter', label: 'スターター生成' },
];

/**
 * Collapsible AI authoring assistant panel for TaskEditorPage.
 * Supports four modes:
 * 1. 新規下書き生成 — full draft from a short prompt, with real-execution verification.
 * 2. エッジケース入力追加 — generates additional boundary inputs only, verified
 *    against the current solution code before selective apply.
 * 3. 問題文チェック — streaming advisory review of statement / constraints / test cases.
 * 4. スターター生成 — generates a clean starter-code skeleton from the current solution.
 *
 * TaskEditorPage only mounts this (lazily — see its own import) once it has
 * already confirmed AI作問サポート is enabled for this browser (see
 * aiAssistSettings.ts); this component doesn't re-check that itself.
 */
export function AiAssistPanel({
  taskId,
  language,
  objective,
  hasExistingContent,
  existingTask,
  getCurrentSolutionCode,
  onApply,
  onAddTestCases,
  onApplyStarterCode,
}: {
  taskId: string;
  language: Language;
  // The task's 学習のねらい (the form's current choice), if any.
  objective?: LearningObjectiveContext;
  hasExistingContent: boolean;
  existingTask: AiAssistExistingTask;
  getCurrentSolutionCode?: () => string;
  onApply: (draft: AiAssistApplyDraft) => Promise<void>;
  onAddTestCases: (testCases: { input: string; expectedOutput: string }[]) => Promise<void>;
  onApplyStarterCode: (starterCode: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AssistMode>('draft');
  const [selectedModelPresetId, setSelectedModelPresetIdState] = useState<ModelPresetId>(() =>
    getSelectedModelPresetId('assist'),
  );
  const [cachedPresetIds, setCachedPresetIds] = useState<Set<ModelPresetId>>(() => new Set());
  const [prompt, setPrompt] = useState('');
  const [testCaseCount, setTestCaseCount] = useState(4);
  const [variationInstruction, setVariationInstruction] = useState('');
  const [variationTestCaseCount, setVariationTestCaseCount] = useState(4);
  const [edgeCaseCount, setEdgeCaseCount] = useState(3);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [abortedMessage, setAbortedMessage] = useState<string | null>(null);

  // Draft mode state
  const [draft, setDraft] = useState<GeneratedDraft | null>(null);
  const [draftSelected, setDraftSelected] = useState<boolean[]>([]);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  // Edge-case mode state
  const [edgeCases, setEdgeCases] = useState<GeneratedEdgeCases | null>(null);
  const [edgeSelected, setEdgeSelected] = useState<boolean[]>([]);

  // Statement review mode state
  const [reviewText, setReviewText] = useState('');
  const [reviewStreaming, setReviewStreaming] = useState(false);

  // Starter generation mode state
  const [generatedStarter, setGeneratedStarter] = useState<string | null>(null);
  const [confirmStarterOverwrite, setConfirmStarterOverwrite] = useState(false);

  const [applying, setApplying] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return onModelPresetChanged(() => {
      setSelectedModelPresetIdState(getSelectedModelPresetId('assist'));
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const refreshCache = () => {
      void getCachedPresetIds().then((ids) => {
        if (!cancelled) setCachedPresetIds(ids);
      });
    };
    refreshCache();
    const unsubscribe = onWebLlmCacheChanged(refreshCache);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [open]);

  function handleSelectModelPreset(nextPresetId: ModelPresetId) {
    setSelectedModelPresetId(nextPresetId, 'assist');
    setSelectedModelPresetIdState(nextPresetId);
  }

  const busy = phase === 'loading-model' || phase === 'generating' || phase === 'verifying';
  const canAbort = phase === 'loading-model' || phase === 'generating';

  function resolveSolutionCode(): string {
    return (getCurrentSolutionCode?.() ?? existingTask.solutionCode).trim();
  }

  function buildTaskContext(count?: number): ExistingTaskContext {
    return {
      title: existingTask.title,
      statementMarkdown: existingTask.statementMarkdown,
      language,
      comparisonMode: existingTask.comparisonMode,
      testCases: existingTask.testCases,
      solutionCode: getCurrentSolutionCode?.() ?? existingTask.solutionCode,
      count,
      objective,
    };
  }

  function handleAbort() {
    abortControllerRef.current?.abort();
    interruptGenerate();
  }

  function handleSwitchMode(nextMode: AssistMode) {
    if (busy || nextMode === mode) return;
    setMode(nextMode);
    setError(null);
    setAbortedMessage(null);
    setConfirmOverwrite(false);
    setConfirmStarterOverwrite(false);
  }

  // Verify the generated solution; when it doesn't compile, fails on most
  // inputs, prints nothing or prints one fixed value (solutionDiagnosis.ts),
  // ask the model once to fix it. A fix that compiles but isn't better than
  // the original run is dropped.
  async function verifyGeneratedSolutionWithAutoRepair(
    solutionCode: string,
    statementMarkdown: string,
    inputs: string[],
    signal: AbortSignal,
  ): Promise<{
    solutionCode: string;
    verified: VerifiedCase[];
    excludedCount: number;
    failures: FailedInput[];
    unverifiedJava: boolean;
    unverifiedReason?: string;
    autoRepairNote?: string;
  }> {
    let original: InputVerification | null = null;
    let problem: SolutionProblem;
    try {
      original = await verifyInputsWithSolution({ taskId, language }, solutionCode, inputs);
      const found = diagnoseVerification(original);
      if (found === null || signal.aborted) return { solutionCode, ...original };
      problem = found;
    } catch (err) {
      if (!(err instanceof SolutionCompileError) || signal.aborted) {
        throw err;
      }
      problem = { kind: 'compile', stderr: err.stderr };
    }
    setPhase('generating');
    setProgressText(repairProgressText(problem));
    let repairedCode: string;
    try {
      repairedCode = await repairSolutionCode(
        { language, statementMarkdown, brokenSolutionCode: solutionCode, problem },
        { signal, modelPresetId: selectedModelPresetId },
      );
    } catch (err) {
      // Only a compile failure has nothing to fall back on.
      if (original === null || isGenerationAbortedError(err)) throw err;
      return { solutionCode, ...original };
    }
    setPhase('verifying');
    setProgressText('修正後の解答例を再検証しています...');
    if (original === null) {
      const verification = await verifyInputsWithSolution({ taskId, language }, repairedCode, inputs);
      return { solutionCode: repairedCode, ...verification, autoRepairNote: repairNote(problem) };
    }
    let repaired: InputVerification;
    try {
      repaired = await verifyInputsWithSolution({ taskId, language }, repairedCode, inputs);
    } catch (err) {
      if (err instanceof SolutionCompileError) return { solutionCode, ...original };
      throw err;
    }
    return repairImproved(original, repaired)
      ? { solutionCode: repairedCode, ...repaired, autoRepairNote: repairNote(problem) }
      : { solutionCode, ...original };
  }

  // Boundary inputs from the solution's comparison constants (the model
  // rarely writes them), run through the solution like the generated ones.
  // Only inputs it handled are kept; a verification without real outputs
  // (Java without a judge) gets none.
  async function withBoundaryCases<T extends { solutionCode: string; verified: VerifiedCase[]; unverifiedJava: boolean }>(
    verification: T,
    generatedInputs: string[],
  ): Promise<T> {
    if (verification.unverifiedJava) return verification;
    const extra = boundaryInputs(verification.solutionCode, generatedInputs);
    if (extra.length === 0) return verification;
    setProgressText('解答例の条件の境界にあたる入力を追加しています...');
    try {
      const more = await verifyInputsWithSolution({ taskId, language }, verification.solutionCode, extra);
      if (more.unverifiedJava) return verification;
      return {
        ...verification,
        verified: [...verification.verified, ...more.verified.map((c) => ({ ...c, boundary: true }))],
      };
    } catch {
      return verification;
    }
  }

  async function ensureModelLoaded(controller: AbortController): Promise<boolean> {
    const targetModelId = await resolveActiveModelId({
      scope: 'assist',
      presetId: selectedModelPresetId,
    });
    if (getWebLlmState() !== 'ready' || getLoadedModelId() !== targetModelId) {
      setPhase('loading-model');
      await loadWebLlmEngine((report) => setProgressText(report.text), {
        scope: 'assist',
        presetId: selectedModelPresetId,
      });
    }
    if (controller.signal.aborted) {
      setAbortedMessage('生成を中断しました。');
      setPhase('idle');
      return false;
    }
    return true;
  }

  // One AI action: a fresh AbortController (the 中断 button aborts it), the
  // model loaded first, an abort or a failure reported as `label`を中断 /
  // `label`に失敗, and `cleanup` (if any) when it ends either way.
  async function runAiJob(label: string, job: (signal: AbortSignal) => Promise<void>, cleanup?: () => void) {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setError(null);
    setAbortedMessage(null);
    try {
      if (!(await ensureModelLoaded(controller))) return;
      await job(controller.signal);
    } catch (err) {
      if (isGenerationAbortedError(err)) {
        setAbortedMessage(`${label}を中断しました。`);
        setPhase('idle');
      } else {
        setError(err instanceof Error ? err.message : `${label}に失敗しました。`);
        setPhase('error');
      }
    } finally {
      cleanup?.();
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setProgressText('');
    }
  }

  // Generate a draft (or a variation) with `generate`, verify it, and while
  // it still has a problem (draftSelection.ts) try again, up to
  // MAX_DRAFT_CANDIDATES drafts, keeping the best. Stopping with 中断 after
  // the first one shows the best so far.
  async function generateBestDraft(
    generate: () => Promise<AiTaskDraft>,
    requestedCases: number,
    signal: AbortSignal,
  ): Promise<GeneratedDraft> {
    let best: { draft: GeneratedDraft; inputs: string[] } | null = null;
    let lastError: unknown = null;
    let tried = 0;
    for (let n = 1; n <= MAX_DRAFT_CANDIDATES; n++) {
      if (n > 1) {
        setPhase('generating');
        setProgressText(`下書きに問題が残ったため、別の下書きを生成しています（${n}/${MAX_DRAFT_CANDIDATES}）...`);
      }
      let candidate: { draft: GeneratedDraft; inputs: string[] };
      try {
        const generated = await generate();
        setPhase('verifying');
        setProgressText('解答例を実行してテストケースの期待値を求めています...');
        const verification = await verifyGeneratedSolutionWithAutoRepair(
          generated.solutionCode,
          generated.statementMarkdown,
          generated.testCaseInputs,
          signal,
        );
        candidate = {
          draft: { statementMarkdown: generated.statementMarkdown, starterCode: generated.starterCode, ...verification },
          inputs: generated.testCaseInputs,
        };
      } catch (err) {
        if (isGenerationAbortedError(err) || signal.aborted) {
          if (best) break;
          throw err;
        }
        // A draft that couldn't be generated or verified: try another one.
        lastError = err;
        continue;
      } finally {
        tried = n;
      }
      if (best === null || isBetterDraft({ ...candidate.draft, language }, { ...best.draft, language })) {
        best = candidate;
      }
      if (isAcceptableDraft({ ...best.draft, language }, requestedCases)) break;
    }
    if (best === null) throw lastError;
    setPhase('verifying');
    const withBoundary = await withBoundaryCases(best.draft, best.inputs);
    return tried > 1 ? { ...withBoundary, candidateCount: tried } : withBoundary;
  }

  async function handleGenerateDraft() {
    if (prompt.trim() === '' && !objective) return;
    setDraft(null);
    setDraftSelected([]);
    setConfirmOverwrite(false);
    await runAiJob('下書きの生成', async (signal) => {
      setPhase('generating');
      setProgressText('下書きを生成しています...');
      const result = await generateBestDraft(
        () =>
          generateTaskDraft(
            { language, prompt, testCaseCount, objective },
            { signal, modelPresetId: selectedModelPresetId },
          ),
        testCaseCount,
        signal,
      );
      setDraft(result);
      setDraftSelected(result.verified.map(() => true));
      setPhase('ready');
    });
  }

  async function handleGenerateVariation() {
    if (!existingTask.statementMarkdown.trim()) {
      setError('類題を生成するには、元の問題文が入力されている必要があります。');
      return;
    }
    setDraft(null);
    setDraftSelected([]);
    setConfirmOverwrite(false);
    await runAiJob('類題の生成', async (signal) => {
      setPhase('generating');
      setProgressText('現在の問題をもとに類題を生成しています...');
      const result = await generateBestDraft(
        () =>
          generateVariationDraft(buildTaskContext(variationTestCaseCount), variationInstruction, {
            signal,
            modelPresetId: selectedModelPresetId,
          }),
        variationTestCaseCount,
        signal,
      );
      setDraft(result);
      setDraftSelected(result.verified.map(() => true));
      setPhase('ready');
    });
  }

  async function handleGenerateEdgeCases() {
    const solutionCode = resolveSolutionCode();
    if (!solutionCode) {
      setError('エッジケースの期待値を検証するため、先に解答例コードを入力してください。');
      return;
    }
    setEdgeCases(null);
    setEdgeSelected([]);
    await runAiJob('エッジケースの生成', async (signal) => {
      setPhase('generating');
      setProgressText('エッジケースの入力候補を生成しています...');
      const inputs = await generateEdgeCaseInputs(buildTaskContext(edgeCaseCount), {
        signal,
        modelPresetId: selectedModelPresetId,
      });
      if (inputs.length === 0) {
        throw new Error('既存と重複しない新しいエッジケース入力を生成できませんでした。もう一度お試しください。');
      }

      setPhase('verifying');
      setProgressText('解答例を実行して期待値を検証しています...');
      const verification = await verifyInputsWithSolution({ taskId, language }, solutionCode, inputs);
      setEdgeCases(verification);
      setEdgeSelected(verification.verified.map(() => true));
      setPhase('ready');
    });
  }

  async function handleReviewStatement() {
    if (!existingTask.statementMarkdown.trim()) {
      setError('問題文が空のためチェックできません。先に問題文を入力してください。');
      return;
    }
    setReviewText('');
    setReviewStreaming(false);
    await runAiJob('問題文チェック', async (signal) => {
      setPhase('generating');
      setProgressText('問題文をチェックしています...');
      setReviewStreaming(true);
      const result = await reviewTaskStatement(buildTaskContext(), {
        onDelta: (textSoFar) => {
          setProgressText('');
          setReviewText(textSoFar);
        },
        signal,
        modelPresetId: selectedModelPresetId,
      });
      setReviewText(result);
      setPhase('ready');
    }, () => {
      setReviewStreaming(false);
    });
  }

  async function handleGenerateStarter() {
    if (!resolveSolutionCode()) {
      setError('スターターコードを生成するには、先に解答例コードを入力してください。');
      return;
    }
    setGeneratedStarter(null);
    setConfirmStarterOverwrite(false);
    await runAiJob('スターターコードの生成', async (signal) => {
      setPhase('generating');
      setProgressText('解答例からスターターコードを生成しています...');
      const starter = await generateStarterFromSolution(buildTaskContext(), {
        signal,
        modelPresetId: selectedModelPresetId,
      });
      setGeneratedStarter(starter);
      setPhase('ready');
    });
  }

  function requestApplyDraft() {
    if (hasExistingContent) {
      setConfirmOverwrite(true);
      return;
    }
    void doApplyDraft();
  }

  async function doApplyDraft() {
    if (!draft) return;
    setConfirmOverwrite(false);
    setApplying(true);
    setError(null);
    try {
      const selectedCases = draft.verified.filter((_, i) => draftSelected[i] !== false);
      await onApply({
        statementMarkdown: draft.statementMarkdown,
        starterCode: draft.starterCode,
        solutionCode: draft.solutionCode,
        testCases: selectedCases,
      });
      setDraft(null);
      setDraftSelected([]);
      setPrompt('');
      setOpen(false);
    } catch (err) {
      // Nothing was applied (the page creates the test cases first); the
      // draft stays here so the teacher can retry.
      setError(err instanceof ApiError ? err.message : '下書きの反映に失敗しました。');
    } finally {
      setApplying(false);
    }
  }

  async function handleApplyEdgeCases() {
    if (!edgeCases) return;
    const selected = edgeCases.verified.filter((_, i) => edgeSelected[i] !== false);
    if (selected.length === 0) return;
    setApplying(true);
    setError(null);
    try {
      await onAddTestCases(selected);
      setEdgeCases(null);
      setEdgeSelected([]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'テストケースの追加に失敗しました。');
    } finally {
      setApplying(false);
    }
  }

  function requestApplyStarter() {
    if (!generatedStarter) return;
    if (hasExistingContent) {
      setConfirmStarterOverwrite(true);
      return;
    }
    doApplyStarter();
  }

  function doApplyStarter() {
    if (!generatedStarter) return;
    setConfirmStarterOverwrite(false);
    onApplyStarterCode(generatedStarter);
    setGeneratedStarter(null);
  }

  const selectedDraftCount = draft
    ? draft.verified.filter((_, i) => draftSelected[i] !== false).length
    : 0;
  const selectedEdgeCount = edgeCases
    ? edgeCases.verified.filter((_, i) => edgeSelected[i] !== false).length
    : 0;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn"
      >
        {open ? 'AI作問サポートを閉じる' : '🤖 AI作問サポート'}
      </button>

      {open && (
        <div className="card card--compact mt-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-default pb-2">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="AI作問サポートモード">
              {MODE_TABS.map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={busy}
                    onClick={() => handleSwitchMode(tab.id)}
                    className={`rounded px-2.5 py-1 text-xs font-bold transition-colors disabled:opacity-50 ${
                      active
                        ? 'bg-accent text-on-accent'
                        : 'border border-default bg-base text-muted hover:bg-raised'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <span className="shrink-0 font-semibold">モデル:</span>
              <select
                aria-label="作問サポートに使用するAIモデル"
                disabled={busy}
                value={selectedModelPresetId}
                onChange={(e) => handleSelectModelPreset(e.target.value as ModelPresetId)}
                className="input input--sm text-xs"
              >
                <optgroup label="推奨（Qwen3.5）">
                  {RECOMMENDED_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {cachedPresetIds.has(m.id) ? '● ' : '○ '}
                      {m.shortLabel}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="その他のモデル">
                  {ALTERNATIVE_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {cachedPresetIds.has(m.id) ? '● ' : '○ '}
                      {m.shortLabel}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          </div>

          <WebLlmDownloadBanner presetId={selectedModelPresetId} disabled={busy} />

          {mode === 'draft' && (
            <div>
              <p className="mb-2 text-xs text-muted">
                どんな問題を作りたいか（トピック・難易度・条件など）を書いて生成してください。生成される内容は問題文・初期テンプレート・テストケース・解答例（{LANGUAGE_LABEL[language]}）の下書きで、そのまま保存されることはありません。必ず内容を確認してから「反映する」を押してください。
              </p>
              {objective && (
                <p className="well mb-2 px-3 py-2 text-xs">
                  <span className="font-bold">学習のねらい{objective.unit ? `（${objective.unit}）` : ''}:</span>{' '}
                  {objective.description}
                  <span className="block text-muted">
                    このねらいに沿うようAIに伝えます。下の欄は空のままでも生成できます。
                  </span>
                </p>
              )}
              <textarea
                rows={3}
                aria-label="作りたい問題の説明"
                className="input input--sm mb-2 w-full"
                placeholder={
                  objective
                    ? '例（任意）: 入力は1行の整数。題材は気温の判定。'
                    : '例: 配列の中から最大値を求める問題。入力は整数の個数Nと続くN個の整数。'
                }
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={busy}
              />
              <div className="mb-2 flex items-center gap-2 text-sm">
                <label htmlFor="ai-testcase-count" className="text-muted">
                  テストケース数
                </label>
                <input
                  id="ai-testcase-count"
                  type="number"
                  min={1}
                  max={10}
                  value={testCaseCount}
                  onChange={(e) =>
                    setTestCaseCount(Math.min(10, Math.max(1, Number(e.target.value) || 1)))
                  }
                  disabled={busy}
                  className="input input--sm w-16"
                />
                <div className="ml-auto flex items-center gap-2">
                  {canAbort && (
                    <button
                      type="button"
                      onClick={handleAbort}
                      className="btn btn--danger btn--sunken"
                    >
                      中断
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleGenerateDraft()}
                    disabled={busy || (prompt.trim() === '' && !objective)}
                    className="btn btn--primary"
                  >
                    {busy ? '生成中...' : '生成する'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'variation' && (
            <div>
              <p className="mb-2 text-xs text-muted">
                現在の問題文・解答例（{LANGUAGE_LABEL[language]}）をもとに、アルゴリズムや難易度を保ちながら題材・条件を変えた類題（問題文・初期テンプレート・検証済みテストケース・解答例）を生成します。元の問題を上書きしないよう、先に問題を複製してから利用することをおすすめします。
              </p>
              <textarea
                rows={3}
                aria-label="類題の変更方針（任意）"
                className="input input--sm mb-2 w-full"
                placeholder="例: 題材を買い物の合計金額に変え、最小値ではなく平均値を求めるようにする（空欄のままでも生成できます）"
                value={variationInstruction}
                onChange={(e) => setVariationInstruction(e.target.value)}
                disabled={busy}
              />
              <div className="mb-2 flex items-center gap-2 text-sm">
                <label htmlFor="ai-variation-testcase-count" className="text-muted">
                  テストケース数
                </label>
                <input
                  id="ai-variation-testcase-count"
                  type="number"
                  min={1}
                  max={10}
                  value={variationTestCaseCount}
                  onChange={(e) =>
                    setVariationTestCaseCount(
                      Math.min(10, Math.max(1, Number(e.target.value) || 1)),
                    )
                  }
                  disabled={busy}
                  className="input input--sm w-16"
                />
                <div className="ml-auto flex items-center gap-2">
                  {canAbort && (
                    <button
                      type="button"
                      onClick={handleAbort}
                      className="btn btn--danger btn--sunken"
                    >
                      中断
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleGenerateVariation()}
                    disabled={busy || existingTask.statementMarkdown.trim() === ''}
                    className="btn btn--primary"
                  >
                    {busy ? '生成中...' : '類題を生成する'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'edge-cases' && (
            <div>
              <p className="mb-2 text-xs text-muted">
                現在の問題文と既存テストケースをもとに、未カバーの境界値・コーナーケースの<strong>入力のみ</strong>をAIが提案します。期待される出力は現在の解答例（{LANGUAGE_LABEL[language]}）を実際に実行して確定するため、先に解答例コードを入力してください。
              </p>
              <div className="mb-2 flex items-center gap-2 text-sm">
                <label htmlFor="ai-edgecase-count" className="text-muted">
                  追加候補数
                </label>
                <input
                  id="ai-edgecase-count"
                  type="number"
                  min={1}
                  max={10}
                  value={edgeCaseCount}
                  onChange={(e) =>
                    setEdgeCaseCount(Math.min(10, Math.max(1, Number(e.target.value) || 1)))
                  }
                  disabled={busy}
                  className="input input--sm w-16"
                />
                <div className="ml-auto flex items-center gap-2">
                  {canAbort && (
                    <button
                      type="button"
                      onClick={handleAbort}
                      className="btn btn--danger btn--sunken"
                    >
                      中断
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleGenerateEdgeCases()}
                    disabled={busy}
                    className="btn btn--primary"
                  >
                    {busy ? '生成・検証中...' : 'エッジケース入力を生成して検証'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'review' && (
            <div>
              <p className="mb-2 text-xs text-muted">
                現在の問題文・テストケース・出力の比較方法・解答例を突合し、曖昧な表現や制約の抜け漏れ・仕様の矛盾を箇条書きで指摘します（問題文は自動変更されません）。
              </p>
              <div className="mb-2 flex items-center justify-end gap-2">
                {canAbort && (
                  <button
                    type="button"
                    onClick={handleAbort}
                    className="btn btn--danger btn--sunken"
                  >
                    中断
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleReviewStatement()}
                  disabled={busy || existingTask.statementMarkdown.trim() === ''}
                  className="btn btn--primary"
                >
                  {busy ? 'チェック中...' : '問題文をチェック'}
                </button>
              </div>
            </div>
          )}

          {mode === 'starter' && (
            <div>
              <p className="mb-2 text-xs text-muted">
                現在の解答例コード（{LANGUAGE_LABEL[language]}）から解答本体を取り除き、生徒に配布する初期テンプレートコードの骨組みを生成します。
              </p>
              <div className="mb-2 flex items-center justify-end gap-2">
                {canAbort && (
                  <button
                    type="button"
                    onClick={handleAbort}
                    className="btn btn--danger btn--sunken"
                  >
                    中断
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerateStarter()}
                  disabled={busy}
                  className="btn btn--primary"
                >
                  {busy ? '生成中...' : '解答例からスターターを生成'}
                </button>
              </div>
            </div>
          )}

          {busy && progressText && <p className="mb-2 text-xs text-muted">{progressText}</p>}
          {abortedMessage && <p className="mb-2 text-xs text-muted">{abortedMessage}</p>}
          {error && <p className="mb-2 text-sm text-danger">{error}</p>}

          {(mode === 'draft' || mode === 'variation') && draft && (
            <DraftPreview
              draft={draft}
              language={language}
              variation={mode === 'variation'}
              selected={draftSelected}
              selectedCount={selectedDraftCount}
              applying={applying}
              confirmOverwrite={confirmOverwrite}
              onToggle={(i, checked) =>
                setDraftSelected((prev) => prev.map((v, idx) => (idx === i ? checked : v)))
              }
              onApply={requestApplyDraft}
              onDiscard={() => {
                setDraft(null);
                setDraftSelected([]);
              }}
              onConfirmOverwrite={() => void doApplyDraft()}
              onCancelOverwrite={() => setConfirmOverwrite(false)}
            />
          )}

          {mode === 'edge-cases' && edgeCases && (
            <EdgeCasesPreview
              edgeCases={edgeCases}
              selected={edgeSelected}
              selectedCount={selectedEdgeCount}
              applying={applying}
              onToggle={(i, checked) =>
                setEdgeSelected((prev) => prev.map((v, idx) => (idx === i ? checked : v)))
              }
              onApply={() => void handleApplyEdgeCases()}
              onDiscard={() => {
                setEdgeCases(null);
                setEdgeSelected([]);
              }}
            />
          )}

          {mode === 'review' && (reviewText || reviewStreaming) && (
            <StatementReview text={reviewText} streaming={reviewStreaming} onClear={() => setReviewText('')} />
          )}

          {mode === 'starter' && generatedStarter !== null && (
            <StarterPreview
              code={generatedStarter}
              confirmOverwrite={confirmStarterOverwrite}
              onApply={requestApplyStarter}
              onDiscard={() => {
                setGeneratedStarter(null);
                setConfirmStarterOverwrite(false);
              }}
              onConfirmOverwrite={doApplyStarter}
              onCancelOverwrite={() => setConfirmStarterOverwrite(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}

// Default export so TaskEditorPage can `React.lazy()` this — it (and
// @mlc-ai/web-llm underneath it, via ../ai/aiAssist / ../ai/webllmEngine) is
// several MB of JS that shouldn't load just from opening the task editor if
// the teacher never touches AI assist.
export default AiAssistPanel;
