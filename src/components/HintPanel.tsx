import { useEffect, useRef, useState } from 'react';
import {
  askHintFollowUpStream,
  generateHint,
  HINT_STAGE_LABEL,
  MAX_FOLLOW_UP_QUESTION_CHARS,
  MAX_FOLLOW_UP_TURNS,
  type HintFollowUpExchange,
  type HintStage,
} from '../ai/aiHint';
import { giveUpMessage, MAX_UNSUITABLE_ROUNDS, UnsuitableReplyError, type GiveUpKind } from '../ai/aiHintContext';
import { explainErrorStream, hasExplainableError } from '../ai/aiErrorExplain';
import { reviewAcCodeStream } from '../ai/aiCodeReview';
import {
  getSelectedModelPresetId,
  onModelPresetChanged,
  type ModelPresetId,
} from '../ai/aiModelConfig';
import { interruptGenerate, isGenerationAbortedError } from '../ai/webllmEngine';
import { WebLlmDownloadBanner } from './WebLlmDownloadBanner';
import type { PracticeTask } from '../types/practice';
import type { JudgeVerdict } from '../types/student';
import { ErrorText } from './ErrorText';

const STAGES: HintStage[] = [1, 2, 3];

/**
 * Staged AI hint, error-explanation (L6), and post-AC code review (L7) panel
 * for a practice-mode task (PracticeTaskPage). Strictly PRACTICE mode only —
 * never mounted in EXAM mode.
 *
 * PracticeTaskPage only mounts this (lazily) once it has confirmed both the
 * task's teacher-set `aiHintEnabled` flag and this browser's student opt-in
 * (aiHintSettings.ts) are true — this component doesn't re-check either.
 */
export function HintPanel({
  task,
  code,
  verdict,
  compileStderr,
  runtimeStderr,
  isAc,
}: {
  task: PracticeTask;
  code: string;
  verdict: JudgeVerdict | null;
  compileStderr: string | null;
  runtimeStderr?: Record<string, string>;
  isAc?: boolean;
}) {
  const visibleStages = STAGES.filter((s) => s <= task.aiHintMaxStage);
  const [unlockedStage, setUnlockedStage] = useState<0 | 1 | 2 | 3>(0);
  const [hints, setHints] = useState<Partial<Record<HintStage, string>>>({});
  const [loadingStage, setLoadingStage] = useState<HintStage | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [abortedMessage, setAbortedMessage] = useState<string | null>(null);

  // Beginner-friendly CE / RE / TLE / MLE error explanation (L6)
  const [explainingError, setExplainingError] = useState(false);
  const [errorExplanation, setErrorExplanation] = useState<string | null>(null);
  const [errorExplainStreamText, setErrorExplainStreamText] = useState('');

  // Post-AC code review (L7)
  const [reviewingCode, setReviewingCode] = useState(false);
  const [codeReview, setCodeReview] = useState<string | null>(null);
  const [codeReviewStreamText, setCodeReviewStreamText] = useState('');

  // Follow-up Q&A on unlocked hints (L8, max 2 turns / 100 chars)
  const [followUpHistory, setFollowUpHistory] = useState<HintFollowUpExchange[]>([]);
  const [followUpInput, setFollowUpInput] = useState('');
  const [askingFollowUp, setAskingFollowUp] = useState(false);
  const [followUpStreamText, setFollowUpStreamText] = useState('');
  const [selectedModelPresetId, setSelectedModelPresetId] = useState<ModelPresetId>(() =>
    getSelectedModelPresetId('hint'),
  );

  // Rounds the guard rejected, per request, for the current run only (a new
  // run is a new verdict object and starts over). At MAX_UNSUITABLE_ROUNDS
  // the request is given up (aiHintContext.ts giveUpMessage).
  const [unsuitable, setUnsuitable] = useState<{ verdict: JudgeVerdict | null; counts: Record<string, number> }>({
    verdict: null,
    counts: {},
  });

  const abortControllerRef = useRef<AbortController | null>(null);

  // Leaving the task (unmount, or a key change to another task) stops a
  // generation still running: its result would land nowhere, and it would
  // keep the GPU busy for the next request.
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        interruptGenerate();
      }
    };
  }, []);

  useEffect(() => {
    return onModelPresetChanged(() => {
      setSelectedModelPresetId(getSelectedModelPresetId('hint'));
    });
  }, []);

  const ac = isAc ?? verdict?.overallStatus === 'AC';
  const hasFailedRun = verdict !== null && verdict.overallStatus !== 'AC';
  const showErrorExplain = hasExplainableError(verdict, compileStderr);
  const busy = loadingStage !== null || explainingError || reviewingCode || askingFollowUp;
  const remainingFollowUps = Math.max(0, MAX_FOLLOW_UP_TURNS - followUpHistory.length);

  function gaveUp(key: string): boolean {
    return unsuitable.verdict === verdict && (unsuitable.counts[key] ?? 0) >= MAX_UNSUITABLE_ROUNDS;
  }

  // A failed request: a guard rejection counts towards giving up (and the
  // give-up note replaces the error once reached); anything else is shown.
  function reportFailure(err: unknown, key: string, fallback: string) {
    if (!(err instanceof UnsuitableReplyError)) {
      setError(err instanceof Error ? err.message : fallback);
      return;
    }
    const sameRun = unsuitable.verdict === verdict;
    const rounds = (sameRun ? (unsuitable.counts[key] ?? 0) : 0) + 1;
    setUnsuitable({ verdict, counts: { ...(sameRun ? unsuitable.counts : {}), [key]: rounds } });
    if (rounds < MAX_UNSUITABLE_ROUNDS) setError(err.message);
  }

  function giveUpNote(kind: GiveUpKind) {
    return (
      <p className="mt-1 text-xs text-muted" role="status">
        {giveUpMessage(kind)}
      </p>
    );
  }

  function isStageAvailable(stage: HintStage): boolean {
    if (stage === 1) return hasFailedRun;
    return unlockedStage >= stage - 1;
  }

  function handleAbort() {
    abortControllerRef.current?.abort();
    interruptGenerate();
  }

  async function handleGenerate(stage: HintStage) {
    if (!verdict) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setError(null);
    setAbortedMessage(null);
    setLoadingStage(stage);
    setStreamingText('');
    setProgressText('');
    try {
      const text = await generateHint(
        stage,
        {
          language: task.language,
          statementMarkdown: task.statementMarkdown,
          code,
          verdict,
          compileStderr,
          testCases: task.testCases,
        },
        {
          onProgress: (report) => setProgressText(report.text),
          onDelta: (textSoFar) => {
            setProgressText('');
            setStreamingText(textSoFar);
          },
          signal: controller.signal,
        },
      );
      setHints((prev) => ({ ...prev, [stage]: text }));
      setUnlockedStage((prev) => (prev < stage ? stage : prev) as 0 | 1 | 2 | 3);
    } catch (err) {
      if (isGenerationAbortedError(err)) {
        setAbortedMessage('ヒントの生成を中断しました。');
      } else {
        reportFailure(err, `hint${stage}`, 'ヒントの生成に失敗しました。');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoadingStage(null);
      setStreamingText('');
      setProgressText('');
    }
  }

  async function handleExplainError() {
    if (!verdict) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setError(null);
    setAbortedMessage(null);
    setExplainingError(true);
    setErrorExplanation(null);
    setErrorExplainStreamText('');
    setProgressText('');
    try {
      const text = await explainErrorStream(
        {
          language: task.language,
          code,
          verdict,
          compileStderr,
          runtimeStderr,
        },
        {
          onProgress: (report) => setProgressText(report.text),
          onDelta: (textSoFar) => {
            setProgressText('');
            setErrorExplainStreamText(textSoFar);
          },
          signal: controller.signal,
        },
      );
      setErrorExplanation(text);
    } catch (err) {
      if (isGenerationAbortedError(err)) {
        setAbortedMessage('エラー解説の生成を中断しました。');
      } else {
        reportFailure(err, 'explain', 'エラー解説の生成に失敗しました。');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setExplainingError(false);
      setErrorExplainStreamText('');
      setProgressText('');
    }
  }

  async function handleCodeReview() {
    if (!ac) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setError(null);
    setAbortedMessage(null);
    setReviewingCode(true);
    setCodeReview(null);
    setCodeReviewStreamText('');
    setProgressText('');
    try {
      const text = await reviewAcCodeStream(
        {
          language: task.language,
          statementMarkdown: task.statementMarkdown,
          code,
        },
        {
          onProgress: (report) => setProgressText(report.text),
          onDelta: (textSoFar) => {
            setProgressText('');
            setCodeReviewStreamText(textSoFar);
          },
          signal: controller.signal,
        },
      );
      setCodeReview(text);
    } catch (err) {
      if (isGenerationAbortedError(err)) {
        setAbortedMessage('コードレビューの生成を中断しました。');
      } else {
        setError(err instanceof Error ? err.message : 'コードレビューの生成に失敗しました。');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setReviewingCode(false);
      setCodeReviewStreamText('');
      setProgressText('');
    }
  }

  async function handleAskFollowUp() {
    if (!verdict || unlockedStage === 0) return;
    const question = followUpInput.trim().slice(0, MAX_FOLLOW_UP_QUESTION_CHARS);
    if (!question || followUpHistory.length >= MAX_FOLLOW_UP_TURNS) return;
    const stage = unlockedStage as HintStage;
    const hintText = hints[stage] ?? '';
    if (!hintText) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setError(null);
    setAbortedMessage(null);
    setAskingFollowUp(true);
    setFollowUpStreamText('');
    setProgressText('');
    try {
      const answer = await askHintFollowUpStream(
        {
          stage,
          ctx: {
            language: task.language,
            statementMarkdown: task.statementMarkdown,
            code,
            verdict,
            compileStderr,
            testCases: task.testCases,
          },
          hintText,
          history: followUpHistory,
          question,
        },
        {
          onProgress: (report) => setProgressText(report.text),
          onDelta: (textSoFar) => {
            setProgressText('');
            setFollowUpStreamText(textSoFar);
          },
          signal: controller.signal,
        },
      );
      setFollowUpHistory((prev) => [...prev, { question, answer }]);
      setFollowUpInput('');
    } catch (err) {
      if (isGenerationAbortedError(err)) {
        setAbortedMessage('質問への回答生成を中断しました。');
      } else {
        reportFailure(err, `followUp${stage}`, '質問への回答の生成に失敗しました。');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setAskingFollowUp(false);
      setFollowUpStreamText('');
      setProgressText('');
    }
  }

  return (
    <div className="well p-3">
      <p className="mb-2 text-xs font-bold text-muted">
        <span aria-hidden="true">🤖</span> AI学習サポート
      </p>

      <WebLlmDownloadBanner presetId={selectedModelPresetId} disabled={busy} />

      {ac && (
        <div className="mb-3 border-b border-default pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCodeReview()}
              disabled={busy}
              className="btn flex-1 text-left text-xs border-success-soft"
            >
              {reviewingCode ? (
                'レビューを生成中...'
              ) : (
                <>
                  <span aria-hidden="true">✨</span> AC 後のコードレビュー
                </>
              )}
            </button>
            {reviewingCode && (
              <button
                type="button"
                onClick={handleAbort}
                className="btn btn--danger text-xs px-2.5"
              >
                中断
              </button>
            )}
          </div>
          {reviewingCode && progressText && (
            <p className="mt-1 text-xs text-muted">{progressText}</p>
          )}
          {reviewingCode && codeReviewStreamText && (
            <div className="callout callout--success mt-2 p-2 text-xs">
              <p className="mb-1 font-bold text-success">AC 後のコードレビュー（生成中）</p>
              <p className="whitespace-pre-wrap text-default">{codeReviewStreamText}</p>
            </div>
          )}
          {!reviewingCode && codeReview && (
            <div className="callout callout--success mt-2 p-2 text-xs">
              <p className="mb-1 font-bold text-success">AC 後のコードレビュー</p>
              <p className="whitespace-pre-wrap text-default">{codeReview}</p>
            </div>
          )}
        </div>
      )}

      {showErrorExplain && (
        <div className="mb-3 border-b border-default pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExplainError()}
              disabled={busy || gaveUp('explain')}
              className="btn flex-1 text-left text-xs border-caution-soft"
            >
              {explainingError ? (
                '解説を生成中...'
              ) : (
                <>
                  <span aria-hidden="true">💡</span> エラーをやさしく解説
                </>
              )}
            </button>
            {explainingError && (
              <button
                type="button"
                onClick={handleAbort}
                className="btn btn--danger text-xs px-2.5"
              >
                中断
              </button>
            )}
          </div>
          {gaveUp('explain') && giveUpNote('explain')}
          {explainingError && progressText && (
            <p className="mt-1 text-xs text-muted">{progressText}</p>
          )}
          {explainingError && errorExplainStreamText && (
            <div className="callout callout--caution mt-2 p-2 text-xs">
              <p className="mb-1 font-bold text-caution">エラー解説（生成中）</p>
              <p className="whitespace-pre-wrap text-default">{errorExplainStreamText}</p>
            </div>
          )}
          {!explainingError && errorExplanation && (
            <div className="callout callout--caution mt-2 p-2 text-xs">
              <p className="mb-1 font-bold text-caution">エラー解説</p>
              <p className="whitespace-pre-wrap text-default">{errorExplanation}</p>
            </div>
          )}
        </div>
      )}

      {!hasFailedRun && !ac && (
        <p className="mb-2 text-xs text-muted">
          まずは「実行」して結果を確認してから、ヒントを利用できます。
        </p>
      )}
      <div className="flex flex-col gap-2">
        {visibleStages.map((stage) => {
          const available = isStageAvailable(stage);
          const revealed = hints[stage] !== undefined;
          const isCurrentLoading = loadingStage === stage;
          return (
            <div key={stage}>
              {!revealed && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleGenerate(stage)}
                    disabled={!available || busy || gaveUp(`hint${stage}`)}
                    title={!available ? '前の段階のヒントを先に確認してください。' : undefined}
                    className="btn flex-1 text-left text-xs"
                  >
                    {isCurrentLoading ? '生成中...' : HINT_STAGE_LABEL[stage]}
                  </button>
                  {isCurrentLoading && (
                    <button
                      type="button"
                      onClick={handleAbort}
                      className="btn btn--danger text-xs px-2.5"
                    >
                      中断
                    </button>
                  )}
                </div>
              )}
              {!revealed && gaveUp(`hint${stage}`) && giveUpNote('hint')}
              {isCurrentLoading && progressText && (
                <p className="mt-1 text-xs text-muted">{progressText}</p>
              )}
              {isCurrentLoading && streamingText && (
                <div className="callout callout--accent mt-1 p-2 text-xs">
                  <p className="mb-1 font-bold text-accent">{HINT_STAGE_LABEL[stage]}（生成中）</p>
                  <p className="whitespace-pre-wrap text-default">{streamingText}</p>
                </div>
              )}
              {revealed && (
                <div className="callout callout--accent p-2 text-xs">
                  <p className="mb-1 font-bold text-accent">{HINT_STAGE_LABEL[stage]}</p>
                  <p className="whitespace-pre-wrap text-default">{hints[stage]}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {unlockedStage > 0 && verdict !== null && (
        <div className="mt-3 border-t border-default pt-3">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-muted">
              このヒントについて質問する（最大 {MAX_FOLLOW_UP_TURNS} 往復・{MAX_FOLLOW_UP_QUESTION_CHARS} 文字以内）
            </span>
            <span className="shrink-0 text-muted">残り {remainingFollowUps} 往復</span>
          </div>

          {followUpHistory.length > 0 && (
            <div className="mb-2 space-y-1.5">
              {followUpHistory.map((turn, idx) => (
                <div
                  key={idx}
                  className="well well--surface p-2 text-xs"
                >
                  <p className="mb-1 font-bold text-default">Q: {turn.question}</p>
                  <p className="whitespace-pre-wrap text-default">A: {turn.answer}</p>
                </div>
              ))}
            </div>
          )}

          {askingFollowUp && progressText && (
            <p className="mb-1 text-xs text-muted">{progressText}</p>
          )}
          {askingFollowUp && followUpStreamText && (
            <div className="callout callout--accent mb-2 p-2 text-xs">
              <p className="mb-1 font-bold text-accent">回答（生成中）</p>
              <p className="whitespace-pre-wrap text-default">{followUpStreamText}</p>
            </div>
          )}

          {gaveUp(`followUp${unlockedStage}`) ? (
            giveUpNote('followUp')
          ) : remainingFollowUps > 0 ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskFollowUp();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                maxLength={MAX_FOLLOW_UP_QUESTION_CHARS}
                value={followUpInput}
                onChange={(e) => setFollowUpInput(e.target.value)}
                disabled={busy}
                aria-label="このヒントについての質問"
                placeholder="例: 境界条件とは具体的にどういう意味ですか？"
                className="input input--sm input--surface min-w-0 flex-1 text-xs"
              />
              <span className="shrink-0 text-2xs text-muted">
                {followUpInput.length}/{MAX_FOLLOW_UP_QUESTION_CHARS}
              </span>
              {askingFollowUp ? (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="btn btn--danger btn--sm shrink-0 px-2"
                >
                  中断
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={busy || followUpInput.trim() === ''}
                  className="btn btn--primary btn--sm shrink-0 px-2.5"
                >
                  質問する
                </button>
              )}
            </form>
          ) : (
            <p className="text-xs text-muted">
              質問の上限（{MAX_FOLLOW_UP_TURNS}往復）に達しました。
            </p>
          )}
        </div>
      )}

      {abortedMessage && <p className="mt-2 text-xs text-muted">{abortedMessage}</p>}
      <ErrorText className="mt-2 text-xs">{error}</ErrorText>
    </div>
  );
}

// Default export so PracticeTaskPage can `React.lazy()` this — it (and
// @mlc-ai/web-llm underneath it, via ../ai/aiHint / ../ai/aiErrorExplain /
// ../ai/aiCodeReview → ../ai/webllmEngine) is several MB of JS that shouldn't
// land in the shared main bundle just from opening a practice task page.
export default HintPanel;
