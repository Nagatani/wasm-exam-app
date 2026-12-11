import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from '../lib/router';
import { useNavigate, useParams } from '../lib/routerContext';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor } from '../components/CodeEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UserDrawer } from '../components/UserDrawer';
import {
  getPracticeExam,
  getPracticeTask,
  getPracticeTaskSubmissions,
  runPracticeTask,
  submitPracticeTask,
} from '../api/practice';
import { isAiHintEnabled, onAiHintSettingsChanged } from '../ai/aiHintSettings';
import { prewarmClientRunner, runClientSide } from '../runner/clientRunner';
import { statusGlyph } from '../lib/status';
import {
  isServerExec,
  LANGUAGE_FILENAME,
  LANGUAGE_LABEL,
  MONACO_LANGUAGE,
  RUNNABLE_LANGUAGES,
} from '../lib/language';
import { PageSkeleton } from '../components/Skeleton';
import { SampleDiff } from '../components/SampleDiff';
import { SampleCaseList } from '../components/SampleCaseList';
import { CustomInputRunner } from '../components/CustomInputRunner';
import { ErrorHints } from '../components/ErrorHints';
import type { EditorMarker } from '../components/CodeEditor';
import { parseCompileErrors } from '../lib/compileErrors';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { useFullwidthCheck } from '../hooks/useFullwidthCheck';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { practiceBackupKey } from '../lib/localBackup';
import { useAuth } from '../contexts/useAuth';
import { ApiError } from '../api/client';
import type { JudgeOutcome, JudgeVerdict } from '../types/student';
import type { PracticeSubmissionSummary, PracticeTask, PracticeTaskSummary } from '../types/practice';

// Lazy: HintPanel pulls in @mlc-ai/web-llm (several MB) via ../ai/aiHint —
// only worth fetching once we already know both the task allows it and this
// browser opted in (checked below with the lightweight aiHintSettings.ts,
// which has no such dependency), not just from opening this page.
const HintPanel = lazy(() => import('../components/HintPanel'));

// Practice mode's task page — same judging UI/UX as the exam flow's
// StudentTaskPage, but with every ExamAttempt/TaskDraft/deadline concept
// removed: there's no time limit, no draft, and code lives only in this
// page's state (lost on reload — accepted for this foundation slice, see
// CLAUDE.md "演習モード"). Two actions instead of one: "実行" (ephemeral
// preview, same as the exam flow's) and "提出" (judged + recorded as a
// PracticeSubmission — unlimited history, unlike the exam flow's immutable
// per-attempt Submission).

const STATUS_LABEL: Record<JudgeVerdict['overallStatus'], string> = {
  AC: '✅ AC（全テストケース正解）',
  WA: '❌ WA（不正解）',
  CE: '⚠️ コンパイルエラー',
  TLE: '⌛ TLE（実行時間超過）',
  MLE: '⌛ MLE（メモリ超過）',
};

const STATUS_COLOR: Record<JudgeVerdict['overallStatus'], string> = {
  AC: 'bg-mp-green text-mp-btn-fg',
  WA: 'bg-mp-red text-mp-btn-fg',
  CE: 'bg-mp-yellow text-mp-btn-fg',
  TLE: 'bg-mp-orange text-mp-btn-fg',
  MLE: 'bg-mp-orange text-mp-btn-fg',
};

const STATUS_TEXT_COLOR: Record<JudgeVerdict['overallStatus'], string> = {
  AC: 'text-mp-green',
  WA: 'text-mp-red',
  CE: 'text-mp-yellow',
  TLE: 'text-mp-orange',
  MLE: 'text-mp-orange',
};

const TESTCASE_STATUS_COLOR: Record<string, string> = {
  AC: 'text-mp-green',
  WA: 'text-mp-red',
  RE: 'text-mp-yellow',
  TLE: 'text-mp-orange',
  MLE: 'text-mp-orange',
};

interface ExecutionResult {
  compileFailed: boolean;
  compileStderr: string;
  outcomes: JudgeOutcome[];
}

type RunProgress =
  | { phase: 'compiling' }
  | { phase: 'running'; current: number; total: number }
  | { phase: 'server' }
  | null;

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP');
}

export function PracticeTaskPage() {
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [task, setTask] = useState<PracticeTask | null>(null);
  const [examTasks, setExamTasks] = useState<PracticeTaskSummary[]>([]);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<RunProgress>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMarkers, setCompileMarkers] = useState<EditorMarker[]>([]);
  // 自由入力で実行 (CustomInputRunner): kept per page visit, never saved.
  const [customInput, setCustomInput] = useState('');
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [submissions, setSubmissions] = useState<PracticeSubmissionSummary[]>([]);
  const [lastSubmitFlash, setLastSubmitFlash] = useState(false);
  const [aiHintOptedIn, setAiHintOptedIn] = useState(isAiHintEnabled);
  const [pendingAction, setPendingAction] = useState<
    | { kind: 'navigate'; targetId: string }
    | { kind: 'loadSubmission'; submission: PracticeSubmissionSummary }
    | null
  >(null);

  useEffect(() => onAiHintSettingsChanged(() => setAiHintOptedIn(isAiHintEnabled())), []);

  const runActionRef = useRef<() => void>(() => {});
  const handleCmdEnter = useCallback(() => runActionRef.current(), []);
  const initialCodeRef = useRef('');

  function loadSubmissions(id: string) {
    getPracticeTaskSubmissions(id)
      .then(({ submissions }) => setSubmissions(submissions))
      .catch(() => setSubmissions([]));
  }

  useEffect(() => {
    if (!taskId || !examId) return;
    setLoading(true);
    setVerdict(null);
    setCompileError(null);
    Promise.all([getPracticeTask(taskId), getPracticeExam(examId)])
      .then(([{ task }, { exam }]) => {
        setTask(task);
        const initial = task.starterCode ?? '';
        setCode(initial);
        initialCodeRef.current = initial;
        setExamTasks(exam.tasks);
        loadSubmissions(taskId);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [taskId, examId]);

  useEffect(() => {
    if (task) prewarmClientRunner(task.language);
  }, [task]);

  const dirty = code !== initialCodeRef.current;
  useUnsavedGuard(dirty);

  // Practice has no server-side draft, so this browser-local copy is the only
  // thing that survives a reload (lib/localBackup). Dropped once the code is
  // back to the last submitted/loaded version, and on logout.
  const backupKey = !loading && profile && task ? practiceBackupKey(profile.id, task.id) : null;
  const backup = useCodeBackup(backupKey, code, dirty);

  // Full-width characters typed with the IME on (lib/fullwidthCheck), shown as
  // warnings next to any compile-error markers.
  const { markers: editorMarkers, summary: fullwidthSummary } = useFullwidthCheck(
    task?.language,
    code,
    compileMarkers,
  );

  async function executeAgainstAllTestCases(currentTask: PracticeTask): Promise<ExecutionResult> {
    return runClientSide(
      currentTask.language,
      code,
      currentTask.testCases.map((tc) => ({ id: tc.id, input: tc.input })),
      setProgress,
    );
  }

  function showCompileError(stderr: string) {
    setCompileError(stderr);
    setCompileMarkers(task ? parseCompileErrors(task.language, stderr) : []);
  }

  async function handleRun() {
    if (!task) return;
    setRunning(true);
    setError(null);
    setVerdict(null);
    setCompileError(null);
    setCompileMarkers([]);
    try {
      if (isServerExec(task.language)) {
        setProgress({ phase: 'server' });
        const { verdict, compileStderr } = await runPracticeTask(task.id, { code });
        if (verdict.overallStatus === 'CE') showCompileError(compileStderr ?? '');
        setVerdict(verdict);
        return;
      }
      const { compileFailed, compileStderr, outcomes } = await executeAgainstAllTestCases(task);
      if (compileFailed) {
        showCompileError(compileStderr);
        setVerdict({ overallStatus: 'CE', results: [], score: 0 });
        return;
      }
      const { verdict } = await runPracticeTask(task.id, { compileFailed: false, outcomes, code });
      setVerdict(verdict);
    } catch (err) {
      setError(err instanceof Error ? err.message : '実行に失敗しました。');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  async function handleSubmit() {
    if (!task) return;
    setSubmitting(true);
    setError(null);
    setVerdict(null);
    setCompileError(null);
    setCompileMarkers([]);
    try {
      let result;
      if (isServerExec(task.language)) {
        setProgress({ phase: 'server' });
        result = await submitPracticeTask(task.id, { code });
      } else {
        const { compileFailed, compileStderr, outcomes } = await executeAgainstAllTestCases(task);
        if (compileFailed) {
          showCompileError(compileStderr);
          setVerdict({ overallStatus: 'CE', results: [], score: 0 });
          await submitPracticeTask(task.id, { compileFailed: true, outcomes: [], code });
          markProgress(task.id, false);
          loadSubmissions(task.id);
          return;
        }
        result = await submitPracticeTask(task.id, { compileFailed: false, outcomes, code });
      }
      if (result.verdict.overallStatus === 'CE') showCompileError(result.compileStderr ?? '');
      setVerdict(result.verdict);
      markProgress(task.id, result.verdict.overallStatus === 'AC');
      initialCodeRef.current = code;
      setLastSubmitFlash(true);
      setTimeout(() => setLastSubmitFlash(false), 2000);
      loadSubmissions(task.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '提出に失敗しました。');
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  }

  // Keep the navigation's ✓ / • in step with a submission made on this page.
  function markProgress(id: string, solved: boolean) {
    setExamTasks((prev) =>
      prev.map((t) =>
        t.id !== id || t.progress === 'solved'
          ? t
          : { ...t, progress: solved ? 'solved' : 'attempted' },
      ),
    );
  }

  function goToTask(targetId: string) {
    if (!examId || targetId === task?.id) return;
    if (dirty) {
      setPendingAction({ kind: 'navigate', targetId });
      return;
    }
    navigate(`/student/practice/exams/${examId}/tasks/${targetId}`);
  }

  function applySubmissionCode(s: PracticeSubmissionSummary) {
    setCode(s.code);
    initialCodeRef.current = s.code;
    setVerdict(null);
  }

  function loadSubmissionCode(s: PracticeSubmissionSummary) {
    if (dirty) {
      setPendingAction({ kind: 'loadSubmission', submission: s });
      return;
    }
    applySubmissionCode(s);
  }

  if (loading) {
    return <PageSkeleton />;
  }

  if (!task) {
    return (
      <div role="alert" className="min-h-screen bg-mp-bg p-6 text-mp-red">
        {error ?? '問題が見つかりません。'}
      </div>
    );
  }

  const sampleTestCases = task.testCases.filter((tc) => tc.isSample);
  const languageRunnable = RUNNABLE_LANGUAGES.includes(task.language);
  const busy = running || submitting || customRunning;
  const customRunAvailable = languageRunnable && !isServerExec(task.language);
  // 「初期コードに戻す」: only offered once the code differs from the task's
  // starter code. The keystroke/paste metrics are cumulative and stay as is.
  const starterCode = task.starterCode ?? '';
  const canReset = code !== starterCode;
  const tryInCustomRunner = (input: string) => {
    setCustomInput(input);
    setCustomFocusSignal((n) => n + 1);
  };

  const compilingMessage =
    task.language === 'C'
      ? 'コンパイル中...（初回はコンパイラのダウンロードのため数十秒〜数分かかることがあります）'
      : task.language === 'PYTHON'
        ? 'Python 実行環境を読み込み中...（初回は数十秒かかることがあります）'
        : 'コンパイル中...';

  runActionRef.current = () => {
    if (busy || !languageRunnable) return;
    void handleRun();
  };

  return (
    <div className="flex min-h-screen flex-col bg-mp-bg text-mp-fg">
      <header className="flex flex-col gap-2 border-b border-mp-border bg-mp-surface px-4 py-2">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-mp-cyan focus:px-3 focus:py-2 focus:text-sm focus:font-bold focus:text-mp-btn-fg"
        >
          本文へスキップ
        </a>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-sm font-bold text-mp-cyan">
            演習 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
            <Link
              to={`/student/practice/exams/${examId}`}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm hover:bg-mp-surface-hover"
            >
              演習セットに戻る
            </Link>
            <div className="border-l border-mp-border pl-3">
              <UserDrawer beforeNavigate={confirmLeaveIfDirty(dirty)} />
            </div>
          </div>
        </div>

        {examTasks.length > 1 && (
          <nav className="flex flex-wrap items-center gap-1.5" aria-label="問題一覧">
            {examTasks.map((t) => {
              const isCurrent = t.id === task.id;
              const progressLabel =
                t.progress === 'solved' ? '（正解済み）' : t.progress === 'attempted' ? '（挑戦中）' : '';
              return (
                <button
                  key={t.id}
                  onClick={() => goToTask(t.id)}
                  disabled={busy || isCurrent}
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-label={`問題 ${t.order + 1}${progressLabel}`}
                  title={`問題 ${t.order + 1}: ${t.title}${progressLabel}`}
                  className={`rounded px-2 py-0.5 text-xs font-bold disabled:cursor-default ${
                    isCurrent
                      ? 'bg-mp-cyan text-mp-btn-fg'
                      : t.progress === 'solved'
                        ? 'bg-mp-green/10 text-mp-green hover:bg-mp-green/15'
                        : 'border border-mp-border text-mp-muted hover:bg-mp-surface-hover'
                  }`}
                >
                  {t.progress === 'solved' && <span aria-hidden="true">✓ </span>}
                  問題 {t.order + 1}
                  {t.progress === 'attempted' && (
                    <span aria-hidden="true" className="ml-1 text-mp-orange">
                      •
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {backup.pending && (
        <RestoreBackupBanner
          backup={backup.pending}
          savedLabel="初期コード"
          onRestore={() => {
            const restored = backup.restore();
            if (restored !== null) setCode(restored);
          }}
          onDiscard={backup.discard}
        />
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col gap-4 overflow-hidden p-4 outline-none md:flex-row"
      >
        {/* 左カラム: 問題文 + サンプルテストケース */}
        <div className="flex w-full flex-col overflow-y-auto rounded-lg border border-mp-border bg-mp-surface p-4 md:w-1/3">
          <h2 className="mb-2 text-sm font-bold text-mp-muted">問題文</h2>
          <div className="markdown-body mb-4 text-sm">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>

          <h2 className="mb-2 text-sm font-bold text-mp-muted">サンプルテストケース</h2>
          <SampleCaseList
            samples={sampleTestCases}
            onTryInput={customRunAvailable ? tryInCustomRunner : undefined}
          />

          <h2 className="mb-2 mt-4 text-sm font-bold text-mp-muted">提出履歴</h2>
          {submissions.length === 0 ? (
            <p className="text-sm text-mp-muted">まだ提出していません。</p>
          ) : (
            <ul className="space-y-1">
              {submissions.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => loadSubmissionCode(s)}
                    className="flex w-full items-center justify-between gap-2 rounded bg-mp-bg px-2 py-1.5 text-left text-xs hover:bg-mp-surface-hover"
                  >
                    <span className="text-mp-muted">{formatDateTime(s.submittedAt)}</span>
                    <span className={`font-bold ${STATUS_TEXT_COLOR[s.overallStatus]}`}>
                      {s.overallStatus}（{s.score}点）
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 中央カラム: エディタ */}
        <div className="flex w-full flex-col md:w-1/3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">{LANGUAGE_LABEL[task.language]}</span>
              <span className="text-xs text-mp-muted">{LANGUAGE_FILENAME[task.language]}</span>
            </div>
            <div className="flex items-center gap-2">
              {canReset && (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  disabled={busy}
                  className="rounded border border-mp-border px-2 py-0.5 text-xs hover:bg-mp-surface-hover disabled:opacity-50"
                >
                  初期コードに戻す
                </button>
              )}
              <span className="text-xs text-mp-muted">Ctrl / ⌘ + Enter で実行</span>
            </div>
          </div>
          <div className="flex-1">
            <CodeEditor
              value={code}
              onChange={(v) => {
                setCode(v);
                if (compileMarkers.length > 0) setCompileMarkers([]);
              }}
              language={MONACO_LANGUAGE[task.language]}
              height={500}
              markers={editorMarkers}
              onCmdEnter={handleCmdEnter}
            />
          </div>
          <p role="status" aria-live="polite" className={fullwidthSummary ? 'mt-1 text-xs font-bold text-mp-orange' : 'sr-only'}>
            {fullwidthSummary ? `⚠ ${fullwidthSummary}` : ''}
          </p>
        </div>

        {/* 右カラム: 実行結果 */}
        <div className="flex w-full flex-col gap-3 overflow-y-auto rounded-lg border border-mp-border bg-mp-surface p-4 md:w-1/3">
          <div className="flex gap-2">
            <button
              onClick={handleRun}
              disabled={busy || !languageRunnable}
              className="flex-1 rounded bg-mp-cyan px-3 py-2 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {running ? '実行中...' : '▶ 実行（お試し）'}
            </button>
            <button
              onClick={handleSubmit}
              disabled={busy || !languageRunnable}
              className="flex-1 rounded bg-mp-purple px-3 py-2 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? '提出中...' : '提出する'}
            </button>
          </div>

          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={lastSubmitFlash ? 'text-xs font-bold text-mp-green' : 'sr-only'}
          >
            {lastSubmitFlash ? '提出しました（履歴に記録されました）' : ''}
          </div>

          <p className="rounded border border-mp-border bg-mp-bg p-2 text-xs text-mp-muted">
            演習モードには時間制限がなく、何度でも提出できます。「実行」は採点のみで記録されません。「提出する」は全テストケースで判定し、提出履歴に記録されます。コードはこのページを離れると保存されません。
          </p>

          {!languageRunnable && (
            <p className="rounded border border-mp-border bg-mp-bg p-2 text-xs text-mp-muted">
              {LANGUAGE_LABEL[task.language]}の実行環境は現在準備中です。担当教員にお問い合わせください。
            </p>
          )}

          {customRunAvailable && (
            <CustomInputRunner
              language={task.language}
              code={code}
              input={customInput}
              onInputChange={setCustomInput}
              disabled={running || submitting}
              onBusyChange={setCustomRunning}
              focusSignal={customFocusSignal}
            />
          )}

          {error && (
            <p role="alert" className="text-sm text-mp-red">
              {error}
            </p>
          )}

          <div
            role="status"
            aria-live="polite"
            className={(busy && progress) || verdict ? 'space-y-3' : 'sr-only'}
          >
            {busy && progress && (
              <div className="space-y-1">
                <div
                  role="progressbar"
                  aria-label="テスト実行の進捗"
                  aria-valuemin={progress.phase === 'running' ? 0 : undefined}
                  aria-valuenow={progress.phase === 'running' ? progress.current : undefined}
                  aria-valuemax={progress.phase === 'running' ? progress.total : undefined}
                  className="h-1.5 w-full overflow-hidden rounded bg-mp-bg"
                >
                  <div
                    className={`h-full bg-mp-cyan transition-[width] duration-300 ${
                      progress.phase === 'running' ? '' : 'mp-progress-indeterminate'
                    }`}
                    style={
                      progress.phase === 'running'
                        ? { width: `${(progress.current / Math.max(1, progress.total)) * 100}%` }
                        : undefined
                    }
                  />
                </div>
                <p className="text-xs text-mp-muted">
                  {progress.phase === 'compiling'
                    ? compilingMessage
                    : progress.phase === 'server'
                      ? 'サーバーでコンパイル・実行しています...'
                      : `テストケース ${progress.current}/${progress.total} を実行中...`}
                </p>
              </div>
            )}

            {verdict && (
              <div
                className={`rounded border px-3 py-2 text-center font-bold ${STATUS_COLOR[verdict.overallStatus]}`}
              >
                {STATUS_LABEL[verdict.overallStatus]}
                {verdict.overallStatus !== 'CE' && (
                  <span className="ml-2 font-normal">
                    （{verdict.score}/{task.points}点）
                  </span>
                )}
              </div>
            )}

            {verdict?.overallStatus === 'CE' && compileError && (
              <>
                <pre
                  role="alert"
                  className="whitespace-pre-wrap rounded bg-mp-bg p-3 text-xs text-mp-red"
                >
                  {compileError}
                </pre>
                <ErrorHints language={task.language} message={compileError} />
              </>
            )}
          </div>

          {task.aiHintEnabled && aiHintOptedIn && (
            <Suspense
              fallback={<p className="text-xs text-mp-muted">読み込み中...</p>}
            >
              <HintPanel
                key={task.id}
                task={task}
                code={code}
                verdict={verdict}
                compileStderr={compileError}
                isAc={verdict?.overallStatus === 'AC'}
              />
            </Suspense>
          )}

          {verdict && verdict.overallStatus !== 'CE' && (
            <div className="space-y-2">
              {task.testCases.map((tc) => {
                const result = verdict.results.find((r) => r.testCaseId === tc.id);
                return (
                  <div key={tc.id} className="rounded bg-mp-bg p-2 text-xs">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold">
                        テストケース {tc.order + 1}
                        {tc.isSample ? '' : '（非公開）'}
                      </span>
                      <span className={result?.status ? TESTCASE_STATUS_COLOR[result.status] ?? 'text-mp-red' : ''}>
                        {result?.status ? `${statusGlyph(result.status)} ${result.status}` : '-'}
                        {result?.timeMs !== undefined && (
                          <span className="ml-1 font-normal text-mp-muted" title="実行時間（この端末での目安）">
                            {result.timeMs}ms
                          </span>
                        )}
                      </span>
                    </div>
                    {tc.isSample && result && (
                      <div className="text-mp-muted">
                        <p className="font-mono">入力: {tc.input || '(なし)'}</p>
                        {result.status === 'AC' ? (
                          <p className="font-mono">出力: {result.actualOutput}</p>
                        ) : result.status === 'RE' || result.status === 'TLE' || result.status === 'MLE' ? (
                          <p className="font-mono">
                            出力: {result.actualOutput || '(なし)'}
                            {result.status === 'TLE'
                              ? '（実行時間超過）'
                              : result.status === 'MLE'
                                ? '（メモリ超過）'
                                : '（実行時エラー）'}
                          </p>
                        ) : (
                          <SampleDiff
                            expected={tc.expectedOutput ?? ''}
                            actual={result.actualOutput}
                          />
                        )}
                      </div>
                    )}
                    {!tc.isSample && result?.status === 'WA' && result.hint && (
                      <p className="text-mp-muted">ヒント: {result.hint}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={confirmReset}
        title="初期コードに戻す"
        message="いまのコードを消して、この問題の初期コードに戻します。提出したコードは提出履歴から読み込めます。"
        confirmLabel="初期コードに戻す"
        onConfirm={() => {
          setConfirmReset(false);
          setCode(starterCode);
          setCompileMarkers([]);
        }}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction?.kind === 'loadSubmission'
            ? '提出コードを読み込む'
            : '未保存の変更を破棄して移動'
        }
        message={
          pendingAction?.kind === 'loadSubmission'
            ? '現在の編集内容を破棄して、この提出のコードを読み込みますか？'
            : 'このページの編集内容は保存されません。移動しますか？'
        }
        confirmLabel={pendingAction?.kind === 'loadSubmission' ? '読み込む' : '移動する'}
        onConfirm={() => {
          if (!pendingAction) return;
          const action = pendingAction;
          setPendingAction(null);
          if (action.kind === 'navigate' && examId) {
            navigate(`/student/practice/exams/${examId}/tasks/${action.targetId}`);
          } else if (action.kind === 'loadSubmission') {
            applySubmissionCode(action.submission);
          }
        }}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}
