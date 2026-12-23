import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from '../lib/router';
import { nextTaskInOrder, nextUnsolvedTask } from '../lib/practiceNavigation';
import { useNavigate, useParams } from '../lib/routerContext';
import { useActivityLog } from '../hooks/useActivityLog';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor } from '../components/CodeEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SubmissionDiffDialog } from '../components/SubmissionDiffDialog';
import { PracticeNotePanel } from '../components/PracticeNotePanel';
import { writePracticeResume } from '../lib/practiceResume';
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
import {
  isServerExec,
  LANGUAGE_FILENAME,
  LANGUAGE_LABEL,
  MONACO_LANGUAGE,
  RUNNABLE_LANGUAGES,
} from '../lib/language';
import { PageSkeleton } from '../components/Skeleton';
import { JAVA_BROWSER_RUN_NOTE, RunStatus, type RunProgress } from '../components/RunStatus';
import { SampleCaseList } from '../components/SampleCaseList';
import { CustomInputRunner } from '../components/CustomInputRunner';
import { TestCaseResultList } from '../components/TestCaseResultList';
import { ColumnDivider } from '../components/ColumnDivider';
import { TaskLimits } from '../components/TaskLimits';
import { useTaskLayout } from '../hooks/useTaskLayout';
import { TaskColumnToggles } from '../components/TaskColumnToggles';
import { QuestionTextCopy } from '../components/QuestionTextCopy';
import { formatDateTime } from '../lib/datetime';
import type { EditorMarker } from '../components/CodeEditor';
import { parseCompileErrors } from '../lib/compileErrors';
import { confirmLeaveIfDirty, guardLeaveClick, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { useFullwidthCheck } from '../hooks/useFullwidthCheck';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { practiceBackupKey } from '../lib/localBackup';
import { useAuth } from '../contexts/useAuth';
import { ApiError } from '../api/client';
import { statusTextColor } from '../lib/status';
import type { JudgeOutcome, JudgeVerdict } from '../types/student';
import type { PracticeSubmissionSummary, PracticeTask, PracticeTaskSummary } from '../types/practice';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { useOnChange } from '../hooks/useOnChange';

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

interface ExecutionResult {
  compileFailed: boolean;
  compileStderr: string;
  outcomes: JudgeOutcome[];
  runtimeStderr: Record<string, string>;
}

export function PracticeTaskPage() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [task, setTask] = useState<PracticeTask | null>(null);
  // 操作の記録 of the loaded task (hooks/useActivityLog.ts).
  const { onEditorCopy } = useActivityLog(task ? `/api/student/practice/tasks/${task.id}/activity` : null);
  const [examTasks, setExamTasks] = useState<PracticeTaskSummary[]>([]);
  const [setTitle, setSetTitle] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<RunProgress>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  // The verdict came from 実行 (in the browser), not 提出 (Java: the judge).
  const [verdictFromRun, setVerdictFromRun] = useState(false);
  // stderr of the last run's failing test cases (for the AI error explanation).
  const [runtimeStderr, setRuntimeStderr] = useState<Record<string, string>>({});
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMarkers, setCompileMarkers] = useState<EditorMarker[]>([]);
  // 自由入力で実行 (CustomInputRunner): kept per page visit, never saved.
  const [customInput, setCustomInput] = useState('');
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [submissions, setSubmissions] = useState<PracticeSubmissionSummary[]>([]);
  // 前の提出との差分: the index (in `submissions`, latest first) of the newer one.
  const [diffIndex, setDiffIndex] = useState<number | null>(null);
  const [lastSubmitFlash, setLastSubmitFlash] = useState(false);
  // The last 提出 on this page was AC: offer the next unsolved task. Cleared
  // by the next run/submit and on a task change.
  const [solvedBySubmit, setSolvedBySubmit] = useState(false);
  const [aiHintOptedIn, setAiHintOptedIn] = useState(isAiHintEnabled);
  const [pendingAction, setPendingAction] = useState<
    | { kind: 'navigate'; targetId: string }
    | { kind: 'loadSubmission'; submission: PracticeSubmissionSummary }
    | null
  >(null);

  useEffect(() => onAiHintSettingsChanged(() => setAiHintOptedIn(isAiHintEnabled())), []);

  // The code as loaded or last submitted: anything else is unsaved.
  const [initialCode, setInitialCode] = useState('');

  // The task the page shows now: a history response for another task (the
  // student switched meanwhile) is dropped.
  const currentTaskIdRef = useLatestRef(taskId);

  const loadSubmissions = useCallback(
    (id: string) => {
      getPracticeTaskSubmissions(id)
        .then(({ submissions }) => {
          if (currentTaskIdRef.current === id) setSubmissions(submissions);
        })
        .catch(() => {
          if (currentTaskIdRef.current === id) setSubmissions([]);
        });
    },
    [currentTaskIdRef],
  );

  // Nothing of the previous task carries over to this one.
  useOnChange(`${examId}/${taskId}`, () => {
    setLoading(true);
    setVerdict(null);
    setRuntimeStderr({});
    setCompileError(null);
    setCompileMarkers([]);
    setProgress(null);
    setCustomInput('');
    setSubmissions([]);
    setDiffIndex(null);
    setSolvedBySubmit(false);
    setError(null);
  });
  useEffect(() => {
    if (!taskId || !examId) return;
    let cancelled = false;
    Promise.all([getPracticeTask(taskId), getPracticeExam(examId)])
      .then(([{ task }, { exam }]) => {
        if (cancelled) return;
        setTask(task);
        const initial = task.starterCode ?? '';
        setCode(initial);
        setInitialCode(initial);
        setExamTasks(exam.tasks);
        setSetTitle(exam.title);
        loadSubmissions(taskId);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [taskId, examId, loadSubmissions]);

  useEffect(() => {
    if (task) prewarmClientRunner(task.language);
  }, [task]);

  // 続きから on the dashboard.
  const profileId = profile?.id;
  useEffect(() => {
    if (profileId && task && examId && setTitle) {
      writePracticeResume(profileId, { examId, examTitle: setTitle, taskId: task.id, taskTitle: task.title });
    }
  }, [profileId, task, examId, setTitle]);

  const dirty = code !== initialCode;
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

  // Draggable column widths (hooks/useTaskLayout), shared by the exam and
  // practice task pages.
  const taskLayout = useTaskLayout();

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
    taskLayout.showPanel('right');
    setVerdictFromRun(true);
    setRunning(true);
    setSolvedBySubmit(false);
    setError(null);
    setVerdict(null);
    setRuntimeStderr({});
    setCompileError(null);
    setCompileMarkers([]);
    try {
      // Every language's 実行 runs in the browser, Java on Demitasse. Java's
      // 提出 still runs on the judge's JDK (handleSubmit).
      const { compileFailed, compileStderr, outcomes, runtimeStderr } = await executeAgainstAllTestCases(task);
      if (compileFailed) {
        showCompileError(compileStderr);
        setVerdict({ overallStatus: 'CE', results: [], score: 0 });
        return;
      }
      const { verdict } = await runPracticeTask(task.id, { compileFailed: false, outcomes, code });
      setRuntimeStderr(runtimeStderr);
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
    taskLayout.showPanel('right');
    setVerdictFromRun(false);
    setSubmitting(true);
    setSolvedBySubmit(false);
    setError(null);
    setVerdict(null);
    setRuntimeStderr({});
    setCompileError(null);
    setCompileMarkers([]);
    try {
      let result;
      if (isServerExec(task.language)) {
        setProgress({ phase: 'server' });
        result = await submitPracticeTask(task.id, { code });
      } else {
        const { compileFailed, compileStderr, outcomes, runtimeStderr: browserStderr } =
          await executeAgainstAllTestCases(task);
        if (compileFailed) {
          showCompileError(compileStderr);
          setVerdict({ overallStatus: 'CE', results: [], score: 0 });
          await submitPracticeTask(task.id, { compileFailed: true, outcomes: [], code });
          markProgress(task.id, false);
          loadSubmissions(task.id);
          return;
        }
        result = await submitPracticeTask(task.id, { compileFailed: false, outcomes, code });
        result = { ...result, runtimeStderr: browserStderr };
      }
      setRuntimeStderr(result.runtimeStderr ?? {});
      if (result.verdict.overallStatus === 'CE') showCompileError(result.compileStderr ?? '');
      setVerdict(result.verdict);
      markProgress(task.id, result.verdict.overallStatus === 'AC');
      setSolvedBySubmit(result.verdict.overallStatus === 'AC');
      setInitialCode(code);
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
    setInitialCode(s.code);
    setVerdict(null);
  }

  function loadSubmissionCode(s: PracticeSubmissionSummary) {
    if (dirty) {
      setPendingAction({ kind: 'loadSubmission', submission: s });
      return;
    }
    applySubmissionCode(s);
  }

  // Ctrl/Cmd+Enter in the editor, registered once on mount: it calls through
  // this ref to always see the latest state.
  const busy = running || submitting || customRunning;
  const runActionRef = useLatestRef(() => {
    if (busy || !task || !RUNNABLE_LANGUAGES.includes(task.language)) return;
    void handleRun();
  });
  const handleCmdEnter = useCallback(() => runActionRef.current(), [runActionRef]);

  if (loading) {
    return <PageSkeleton />;
  }

  if (!task) {
    return (
      <div role="alert" className="min-h-screen bg-base p-6 text-danger">
        {error ?? '問題が見つかりません。'}
      </div>
    );
  }

  const sampleTestCases = task.testCases.filter((tc) => tc.isSample);
  const languageRunnable = RUNNABLE_LANGUAGES.includes(task.language);
  const customRunAvailable = languageRunnable;
  // 「初期コードに戻す」: only offered once the code differs from the task's
  // starter code. The keystroke/paste metrics are cumulative and stay as is.
  const starterCode = task.starterCode ?? '';
  const canReset = code !== starterCode;
  const tryInCustomRunner = (input: string) => {
    setCustomInput(input);
    setCustomFocusSignal((n) => n + 1);
  };

  // 次の問題へ: the standing button skips to the next task in order; the
  // one offered after an AC goes to the next task not yet solved.
  const nextInOrder = nextTaskInOrder(examTasks, task.id);
  const nextUnsolved = nextUnsolvedTask(examTasks, task.id);

  return (
    <div className="task-page">
      <header className="flex flex-col gap-2 border-b border-default bg-surface px-4 py-2">
        <a
          href="#main-content"
          className="skip-link"
        >
          本文へスキップ
        </a>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-sm font-bold text-accent">
            演習 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
            <Link
              to={`/student/practice/exams/${examId}`}
              onClick={guardLeaveClick(dirty)}
              className="btn font-normal"
            >
              演習セットに戻る
            </Link>
            <div className="border-l border-default pl-3">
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
                      ? 'bg-accent text-on-accent'
                      : t.progress === 'solved'
                        ? 'bg-success-soft text-success hover:bg-success-tint'
                        : 'border border-default text-muted hover:bg-raised'
                  }`}
                >
                  {t.progress === 'solved' && <span aria-hidden="true">✓ </span>}
                  問題 {t.order + 1}
                  {t.progress === 'attempted' && (
                    <span aria-hidden="true" className="ml-1 text-warning">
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
        ref={taskLayout.mainRef}
        style={taskLayout.style}
        className="task-main outline-none"
      >
        {/* 左カラム: 問題文 + サンプルテストケース */}
        <div
          hidden={!taskLayout.panels.left}
          className="card flex w-full flex-col overflow-y-auto md:w-(--task-col-left) md:shrink-0"
        >
          <h2 className="mb-2 text-sm font-bold text-muted">問題文</h2>
          <TaskLimits language={task.language} points={task.points} />
          <div className="markdown-body mb-4 text-sm">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>

          <h2 className="mb-2 text-sm font-bold text-muted">サンプルテストケース</h2>
          <SampleCaseList
            samples={sampleTestCases}
            onTryInput={customRunAvailable ? tryInCustomRunner : undefined}
          />

          <h2 className="mb-2 mt-4 text-sm font-bold text-muted">提出履歴</h2>
          {submissions.length === 0 ? (
            <p className="text-sm text-muted">まだ提出していません。</p>
          ) : (
            <ul className="space-y-1">
              {submissions.map((s, i) => (
                <li key={s.id} className="flex items-center gap-1">
                  <button
                    onClick={() => loadSubmissionCode(s)}
                    title="このコードをエディタに読み込む"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded bg-base px-2 py-1.5 text-left text-xs hover:bg-raised"
                  >
                    <span className="text-muted">{formatDateTime(s.submittedAt)}</span>
                    <span className={`font-bold ${statusTextColor(s.overallStatus)}`}>
                      {s.overallStatus}（{s.score}点）
                    </span>
                  </button>
                  {i < submissions.length - 1 && (
                    <button
                      type="button"
                      onClick={() => setDiffIndex(i)}
                      aria-label={`${formatDateTime(s.submittedAt)} の提出と、その前の提出との差分`}
                      title="前の提出との差分"
                      className="btn btn--outline btn--xs shrink-0 text-xs font-normal"
                    >
                      差分
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <PracticeNotePanel key={task.id} taskId={task.id} />
        </div>

        {taskLayout.panels.left && (
          <ColumnDivider
            side="left"
            label="問題文とエディタの境界"
            layout={taskLayout.layout}
            containerRef={taskLayout.mainRef}
            onChange={taskLayout.update}
            onReset={taskLayout.reset}
          />
        )}

        {/* 中央カラム: エディタ */}
        <div className="flex w-full min-w-0 flex-col md:flex-1">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">{LANGUAGE_LABEL[task.language]}</span>
              <span className="text-xs text-muted">{LANGUAGE_FILENAME[task.language]}</span>
            </div>
            <div className="flex items-center gap-2">
              {canReset && (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  disabled={busy}
                  className="btn btn--outline btn--xs text-xs font-normal"
                >
                  初期コードに戻す
                </button>
              )}
              <span className="hidden text-xs text-muted lg:inline">Ctrl / ⌘ + Enter で実行</span>
              {nextInOrder && (
                <button
                  type="button"
                  onClick={() => goToTask(nextInOrder.id)}
                  disabled={busy}
                  title={`問題 ${nextInOrder.order + 1}: ${nextInOrder.title} へ移動します`}
                  className="btn btn--outline btn--xs text-xs font-normal"
                >
                  次の問題へ →
                </button>
              )}
              <TaskColumnToggles panels={taskLayout.panels} onToggle={taskLayout.togglePanel} />
            </div>
          </div>
          <div className="task-editor-slot">
            <CodeEditor
              value={code}
              onCopyText={onEditorCopy}
              onChange={(v) => {
                setCode(v);
                if (compileMarkers.length > 0) setCompileMarkers([]);
              }}
              language={MONACO_LANGUAGE[task.language]}
              completion={task.editorCompletion}
              height="fill"
              markers={editorMarkers}
              onCmdEnter={handleCmdEnter}
            />
          </div>
          <p role="status" aria-live="polite" className={fullwidthSummary ? 'mt-1 text-xs font-bold text-warning' : 'sr-only'}>
            {fullwidthSummary ? `⚠ ${fullwidthSummary}` : ''}
          </p>
        </div>

        {taskLayout.panels.right && (
          <ColumnDivider
            side="right"
            label="エディタと実行結果の境界"
            layout={taskLayout.layout}
            containerRef={taskLayout.mainRef}
            onChange={taskLayout.update}
            onReset={taskLayout.reset}
          />
        )}

        {/* 右カラム: 実行結果 */}
        <div
          hidden={!taskLayout.panels.right}
          className="card flex w-full flex-col gap-3 overflow-y-auto md:w-(--task-col-right) md:shrink-0"
        >
          <div className="flex gap-2">
            <button
              onClick={handleRun}
              disabled={busy || !languageRunnable}
              className="btn btn--primary btn--lg flex-1 text-sm px-3"
            >
              {running ? '実行中...' : '▶ 実行（お試し）'}
            </button>
            <button
              onClick={handleSubmit}
              disabled={busy || !languageRunnable}
              className="btn btn--highlight btn--lg flex-1 text-sm px-3"
            >
              {submitting ? '提出中...' : '提出する'}
            </button>
          </div>

          {solvedBySubmit && (
            <div className="callout callout--success flex flex-col gap-2 text-sm">
              {nextUnsolved ? (
                <>
                  <p className="font-bold">✓ 正解です！</p>
                  <button
                    type="button"
                    onClick={() => goToTask(nextUnsolved.id)}
                    disabled={busy}
                    className="btn btn--success"
                  >
                    次の問題へ →（問題 {nextUnsolved.order + 1}: {nextUnsolved.title}）
                  </button>
                </>
              ) : (
                <>
                  <p className="font-bold">✓ 正解です！この演習セットの問題をすべて解きました。</p>
                  <Link
                    to={`/student/practice/exams/${examId}`}
                    onClick={guardLeaveClick(dirty)}
                    className="btn btn--success"
                  >
                    演習セットに戻る
                  </Link>
                </>
              )}
            </div>
          )}

          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={lastSubmitFlash ? 'text-xs font-bold text-success' : 'sr-only'}
          >
            {lastSubmitFlash ? '提出しました（履歴に記録されました）' : ''}
          </div>

          <p className="well p-2 text-xs text-muted">
            演習モードには時間制限がなく、何度でも提出できます。「実行」は採点のみで記録されません。「提出する」は全テストケースで判定し、提出履歴に記録されます。コードはこのページを離れると保存されません。
          </p>

          {!languageRunnable && (
            <p className="well p-2 text-xs text-muted">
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
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}

          <RunStatus
            language={task.language}
            points={task.points}
            busy={busy}
            progress={progress}
            verdict={verdict}
            compileError={compileError}
            note={task.language === 'JAVA' && verdictFromRun ? JAVA_BROWSER_RUN_NOTE : undefined}
          />

          {task.aiHintEnabled && aiHintOptedIn && (
            <Suspense
              fallback={<p className="text-xs text-muted">読み込み中...</p>}
            >
              <HintPanel
                key={task.id}
                task={task}
                code={code}
                verdict={verdict}
                compileStderr={compileError}
                runtimeStderr={runtimeStderr}
                isAc={verdict?.overallStatus === 'AC'}
              />
            </Suspense>
          )}

          {verdict && verdict.overallStatus !== 'CE' && (
            <TestCaseResultList testCases={task.testCases} verdict={verdict} runtimeStderr={runtimeStderr} />
          )}

          <QuestionTextCopy
            setTitle={setTitle}
            taskNumber={task.order + 1}
            taskTitle={task.title}
            language={task.language}
            code={code}
            testCases={task.testCases}
            verdict={verdict}
            compileError={compileError}
          />
        </div>
      </main>

      {diffIndex !== null && submissions[diffIndex + 1] && (
        <SubmissionDiffDialog
          open
          oldLabel={formatDateTime(submissions[diffIndex + 1]!.submittedAt)}
          newLabel={formatDateTime(submissions[diffIndex]!.submittedAt)}
          oldCode={submissions[diffIndex + 1]!.code}
          newCode={submissions[diffIndex]!.code}
          onClose={() => setDiffIndex(null)}
        />
      )}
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
