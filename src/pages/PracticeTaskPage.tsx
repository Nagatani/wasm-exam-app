import type { StudentTestCase } from '../types/student';
import type { TaskFile } from '../../shared/taskFiles.js';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { nextTaskInOrder, nextUnsolvedTask } from '../lib/practiceNavigation';
import { useNavigate, useParams } from '../lib/routerContext';
import { useActivityLog } from '../hooks/useActivityLog';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor } from '../components/CodeEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SubmissionDiffDialog } from '../components/SubmissionDiffDialog';
import { PracticeExplanation } from '../components/PracticeExplanation';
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
import { prewarmClientRunner } from '../runner/clientRunner';
import {
  isServerExec,
  LANGUAGE_FILENAME,
  LANGUAGE_LABEL,
  MONACO_LANGUAGE,
  RUNNABLE_LANGUAGES,
} from '../lib/language';
import { PageSkeleton } from '../components/Skeleton';
import { JAVA_BROWSER_RUN_NOTE, RunStatus } from '../components/RunStatus';
import { SampleCaseList } from '../components/SampleCaseList';
import { CustomInputRunner } from '../components/CustomInputRunner';
import { TestCaseResultList } from '../components/TestCaseResultList';
import { ColumnDivider } from '../components/ColumnDivider';
import { TaskLimits } from '../components/TaskLimits';
import { useTaskLayout } from '../hooks/useTaskLayout';
import { TaskColumnToggles } from '../components/TaskColumnToggles';
import { QuestionTextCopy } from '../components/QuestionTextCopy';
import { formatDateTime, formatDateTimeSeconds } from '../lib/datetime';
import { RunButton } from '../components/RunButton';
import { TaskLoadError } from '../components/TaskLoadError';
import { useLoadRetry } from '../hooks/useLoadRetry';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { COMPILE_FAILED_VERDICT, runInBrowser, useCodeRun } from '../hooks/useCodeRun';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { useFullwidthCheck } from '../hooks/useFullwidthCheck';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { practiceBackupKey } from '../lib/localBackup';
import { useAuth } from '../contexts/useAuth';
import { ApiError } from '../api/client';
import { statusLabel, statusName, statusTextColor } from '../lib/status';
import type { PracticeComment, PracticeSubmissionSummary, PracticeTask, PracticeTaskSummary } from '../types/practice';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { useOnChange } from '../hooks/useOnChange';
import { CrashPanel } from '../components/CrashNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { GuardedLink } from '../components/layout/GuardedLink';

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

export function PracticeTaskPage() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [task, setTask] = useState<PracticeTask | null>(null);
  // 操作の記録 of the loaded task (hooks/useActivityLog.ts).
  const { onEditorCopy, onRun } = useActivityLog(task ? `/api/student/practice/tasks/${task.id}/activity` : null);
  const [examTasks, setExamTasks] = useState<PracticeTaskSummary[]>([]);
  const [setTitle, setSetTitle] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { loadCount, retryNow, loadFailed, cancelRetry } = useLoadRetry();

  // 実行 / 提出 (hooks/useCodeRun): moving to another task stops a run.
  const run = useCodeRun(`${examId}/${taskId}`);
  // Which of the two the current (or last) one is. A 実行's verdict came from
  // the browser; a 提出's, for Java, from the judge.
  const [runKind, setRunKind] = useState<'run' | 'submit'>('run');
  const submitting = run.running && runKind === 'submit';
  // 自由入力で実行 (CustomInputRunner): kept per page visit, never saved.
  const [customInput, setCustomInput] = useState('');
  // null: the first sample's input files.
  const [customFiles, setCustomFiles] = useState<TaskFile[] | null>(null);
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  // null: not loaded yet, or the load failed (`submissionsFailed`).
  const [loadedSubmissions, setLoadedSubmissions] = useState<PracticeSubmissionSummary[] | null>(null);
  const [comments, setComments] = useState<PracticeComment[]>([]);
  const [submissionsFailed, setSubmissionsFailed] = useState(false);
  // Older submissions than those loaded exist.
  const [moreSubmissions, setMoreSubmissions] = useState(false);
  const submissions = loadedSubmissions ?? [];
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
        .then(({ submissions, hasMore, comments }) => {
          if (currentTaskIdRef.current !== id) return;
          setComments(comments);
          setMoreSubmissions(hasMore);
          setLoadedSubmissions(submissions);
          setSubmissionsFailed(false);
        })
        .catch(() => {
          if (currentTaskIdRef.current === id) setSubmissionsFailed(true);
        });
    },
    [currentTaskIdRef],
  );

  function loadOlderSubmissions(id: string) {
    getPracticeTaskSubmissions(id, submissions.length)
      .then(({ submissions: older, hasMore }) => {
        if (currentTaskIdRef.current !== id) return;
        setMoreSubmissions(hasMore);
        // One handed in meanwhile shifts the pages: drop the repeats.
        setLoadedSubmissions((prev) => {
          const known = new Set((prev ?? []).map((s) => s.id));
          return [...(prev ?? []), ...older.filter((s) => !known.has(s.id))];
        });
        setSubmissionsFailed(false);
      })
      .catch(() => {
        if (currentTaskIdRef.current === id) setSubmissionsFailed(true);
      });
  }

  // Nothing of the previous task carries over to this one.
  useOnChange(`${examId}/${taskId}`, () => {
    setLoading(true);
    setCustomInput('');
    setCustomFiles(null);
    setLoadedSubmissions(null);
    setComments([]);
    setSubmissionsFailed(false);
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
        cancelRetry();
        setError(null);
        setTask(task);
        const initial = task.starterCode ?? '';
        setCode(initial);
        setInitialCode(initial);
        setExamTasks(exam.tasks);
        setSetTitle(exam.title);
        loadSubmissions(taskId);
      })
      .catch((err) => {
        if (cancelled) return;
        // Never the previous task under this one's address.
        setTask(null);
        setCode('');
        setInitialCode('');
        setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
        loadFailed(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [taskId, examId, loadSubmissions, loadCount, loadFailed, cancelRetry]);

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
    run.compileMarkers,
  );

  // Draggable column widths (hooks/useTaskLayout), shared by the exam and
  // practice task pages.
  const taskLayout = useTaskLayout();

  async function handleRun() {
    if (!task) return;
    taskLayout.showPanel('right');
    setRunKind('run');
    setSolvedBySubmit(false);
    setError(null);
    // Every language's 実行 runs in the browser, Java on Demitasse. Java's
    // 提出 still runs on the judge's JDK (handleSubmit).
    const report = await run.start(task.language, (ctx) =>
      runInBrowser(ctx, task.language, code, task.testCases, async ({ outcomes }) => {
        const { verdict } = await runPracticeTask(task.id, { compileFailed: false, outcomes, code });
        return verdict;
      }),
    );
    if (report) onRun(report.verdict.overallStatus);
  }

  async function handleSubmit() {
    if (!task) return;
    taskLayout.showPanel('right');
    setRunKind('submit');
    setSolvedBySubmit(false);
    setError(null);
    const report = await run.start(task.language, async (ctx) => {
      if (isServerExec(task.language)) {
        ctx.onProgress({ phase: 'server' });
        return submitPracticeTask(task.id, { code });
      }
      const executed = await runInBrowser(ctx, task.language, code, task.testCases, async ({ outcomes }) => {
        const { verdict } = await submitPracticeTask(task.id, { compileFailed: false, outcomes, code });
        return verdict;
      });
      if (executed.verdict === COMPILE_FAILED_VERDICT) {
        // A compile error is recorded like any other answer.
        ctx.onProgress({ phase: 'judging' });
        await submitPracticeTask(task.id, { compileFailed: true, outcomes: [], code });
      }
      return executed;
    });
    if (!report) return;
    const solved = report.verdict.overallStatus === 'AC';
    markProgress(task.id, solved);
    setSolvedBySubmit(solved);
    setInitialCode(code);
    setLastSubmitFlash(true);
    setTimeout(() => setLastSubmitFlash(false), 2000);
    loadSubmissions(task.id);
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
    run.clear();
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
  const busy = run.running || customRunning;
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
      <TaskLoadError
        message={error ?? '問題が見つかりません。'}
        backTo={examId ? `/student/practice/exams/${examId}` : '/student/practice'}
        backLabel="演習セットに戻る"
        onRetry={() => {
          setLoading(true);
          retryNow();
        }}
      />
    );
  }

  const sampleTestCases = task.testCases.filter((tc) => tc.isSample);
  const languageRunnable = RUNNABLE_LANGUAGES.includes(task.language);
  const customRunAvailable = languageRunnable;
  // 「初期コードに戻す」: only offered once the code differs from the task's
  // starter code. The keystroke/paste metrics are cumulative and stay as is.
  const starterCode = task.starterCode ?? '';
  const canReset = code !== starterCode;
  // An unchanged starter on a task already submitted: offer the last answer.
  const latestSubmission = submissions[0];
  const canLoadLatest =
    latestSubmission !== undefined && !backup.pending && code === starterCode && latestSubmission.code !== starterCode;
  const tryInCustomRunner = ({ input, files }: StudentTestCase) => {
    setCustomInput(input);
    setCustomFiles(files);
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
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h1 className="text-sm font-bold text-accent">
            演習 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
            <GuardedLink
              to={`/student/practice/exams/${examId}`}
              beforeNavigate={confirmLeaveIfDirty(dirty)}
              className="btn font-normal"
            >
              演習セットに戻る
            </GuardedLink>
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
                  disabled={submitting || isCurrent}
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

      {canLoadLatest && (
        <div className="flex flex-wrap items-center gap-2 border-b border-accent bg-accent-soft px-4 py-2 text-sm">
          <span className="flex-1">
            前回の提出（{formatDateTime(latestSubmission.submittedAt)}・{statusName(latestSubmission.overallStatus)}）があります。続きから書けます。
          </span>
          <button type="button" onClick={() => applySubmissionCode(latestSubmission)} className="btn btn--sm">
            前回の提出を読み込む
          </button>
        </div>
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
          className="card task-col-left flex flex-col overflow-y-auto"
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

          {comments.length > 0 && (
            <section aria-labelledby="practice-comments">
              <h2 id="practice-comments" className="mb-2 mt-4 text-sm font-bold text-muted">
                先生からのコメント
              </h2>
              <ul className="space-y-2">
                {comments.map((c) => (
                  <li key={c.submissionId} className="callout callout--accent p-2 text-sm">
                    <p className="text-xs text-muted">{formatDateTime(c.submittedAt)} の提出へ</p>
                    <p className="whitespace-pre-wrap">{c.comment}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <h2 className="mb-2 mt-4 text-sm font-bold text-muted">提出履歴</h2>
          {submissionsFailed && (
            <LoadErrorNotice message="提出履歴を取得できませんでした。" onRetry={() => loadSubmissions(task.id)} />
          )}
          {submissions.length === 0 ? (
            loadedSubmissions && <p className="text-sm text-muted">まだ提出していません。</p>
          ) : (
            <ul className="space-y-1">
              {submissions.map((s, i) => (
                <li key={s.id} className="flex items-center gap-1">
                  <button
                    onClick={() => loadSubmissionCode(s)}
                    title="このコードをエディタに読み込む"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded bg-base px-2 py-1.5 text-left text-xs hover:bg-raised"
                  >
                    <span className="tabular-nums text-muted" title={formatDateTimeSeconds(s.submittedAt)}>
                      {formatDateTime(s.submittedAt)}
                    </span>
                    <span className={`font-bold ${statusTextColor(s.overallStatus)}`}>
                      {statusLabel(s.overallStatus)} {s.score}点
                      {s.beforeRegrade && (
                        <span className="block text-right font-normal text-muted">
                          先生が再採点（提出時は {s.beforeRegrade.status} {s.beforeRegrade.score}点）
                        </span>
                      )}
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
          {moreSubmissions && (
            <button type="button" onClick={() => loadOlderSubmissions(task.id)} className="btn btn--sunken btn--sm mt-2">
              以前の提出も表示
            </button>
          )}
          <ErrorBoundary resetKey={task.id} fallback={<CrashPanel name="自分用メモ" />}>
            <PracticeNotePanel key={task.id} taskId={task.id} />
          </ErrorBoundary>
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
        <div className="task-col-center">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{LANGUAGE_LABEL[task.language]}</span>
              <span className="text-xs text-muted">{LANGUAGE_FILENAME[task.language]}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
                run.clearMarkers();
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
          className="card task-col-right flex flex-col gap-3 overflow-y-auto"
        >
          <div className="flex gap-2">
            <RunButton
              label="▶ 実行"
              run={runKind === 'run' ? run : { ...run, canStop: false, running: false }}
              onRun={() => void handleRun()}
              disabled={busy || !languageRunnable}
            />
            {submitting && run.canStop ? (
              <button type="button" onClick={run.stop} className="btn btn--danger btn--outline btn--lg flex-1 text-sm px-3">
                ■ 提出をやめる
              </button>
            ) : (
              <button
                onClick={() => void handleSubmit()}
                disabled={busy || !languageRunnable}
                className="btn btn--highlight btn--lg flex-1 text-sm px-3"
              >
                {submitting ? '提出中...' : '提出する'}
              </button>
            )}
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
                  <GuardedLink
                    to={`/student/practice/exams/${examId}`}
                    beforeNavigate={confirmLeaveIfDirty(dirty)}
                    className="btn btn--success"
                  >
                    演習セットに戻る
                  </GuardedLink>
                </>
              )}
            </div>
          )}

          {task.hasExplanation && examTasks.some((t) => t.id === task.id && t.progress === 'solved') && (
            <PracticeExplanation key={task.id} taskId={task.id} />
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
            演習には時間制限がなく、何度でも提出できます。「実行」は試すだけで、提出履歴には残りません。「提出する」は判定の結果を提出履歴に残します。まだ提出していないコードは、このブラウザにだけ24時間残り、次に開いたときに復元できます（ログアウトすると消えます）。
          </p>

          {!languageRunnable && (
            <p className="well p-2 text-xs text-muted">
              {LANGUAGE_LABEL[task.language]}の実行環境は現在準備中です。担当の先生にお問い合わせください。
            </p>
          )}

          {customRunAvailable && (
            <ErrorBoundary resetKey={task.id} fallback={<CrashPanel name="自由入力で実行" />}>
            <CustomInputRunner
              key={task.id}
              language={task.language}
              code={code}
              input={customInput}
              onInputChange={setCustomInput}
              files={customFiles ?? sampleTestCases[0]?.files ?? []}
              onFilesChange={setCustomFiles}
              disabled={run.running}
              onBusyChange={setCustomRunning}
              focusSignal={customFocusSignal}
            />
            </ErrorBoundary>
          )}

          {(error ?? run.error) && (
            <p role="alert" className="text-sm text-danger">
              {error ?? run.error}
            </p>
          )}

          <RunStatus
            language={task.language}
            points={task.points}
            busy={run.running}
            stopped={run.stopped}
            progress={run.progress}
            verdict={run.verdict}
            compileError={run.compileError}
            note={task.language === 'JAVA' && runKind === 'run' ? JAVA_BROWSER_RUN_NOTE : undefined}
          />

          {task.aiHintEnabled && aiHintOptedIn && (
            <ErrorBoundary resetKey={task.id} fallback={<CrashPanel name="AI学習サポート" />}>
            <Suspense
              fallback={<p className="text-xs text-muted">読み込み中...</p>}
            >
              <HintPanel
                key={task.id}
                task={task}
                code={code}
                verdict={run.verdict}
                compileStderr={run.compileError}
                runtimeStderr={run.runtimeStderr}
                isAc={run.verdict?.overallStatus === 'AC'}
              />
            </Suspense>
            </ErrorBoundary>
          )}

          {run.verdict && run.verdict.overallStatus !== 'CE' && (
            <ErrorBoundary resetKey={task.id} fallback={<CrashPanel name="テストケースごとの結果" />}>
              <TestCaseResultList
                testCases={task.testCases}
                verdict={run.verdict}
                runtimeStderr={run.runtimeStderr}
                writtenFiles={run.writtenFiles}
              />
            </ErrorBoundary>
          )}

          <QuestionTextCopy
            setTitle={setTitle}
            taskNumber={task.order + 1}
            taskTitle={task.title}
            language={task.language}
            code={code}
            testCases={task.testCases}
            verdict={run.verdict}
            compileError={run.compileError}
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
          run.clearMarkers();
        }}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={pendingAction !== null}
        title={
          pendingAction?.kind === 'loadSubmission'
            ? '提出コードを読み込む'
            : '提出していない編集があります'
        }
        message={
          pendingAction?.kind === 'loadSubmission'
            ? '現在の編集内容を破棄して、この提出のコードを読み込みますか？'
            : 'まだ提出していない編集があります。移動しても、このブラウザに24時間残り、次に開いたときに復元できます。移動しますか？'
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
