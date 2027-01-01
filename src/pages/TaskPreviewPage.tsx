import type { TaskFile } from '../../shared/taskFiles.js';
import { useCallback, useEffect, useState } from 'react';
import { Link } from '../lib/router';
import { useParams } from '../lib/routerContext';
import { getTask, checkSolution } from '../api/tasks';
import { ApiError } from '../api/client';
import { CustomInputRunner } from '../components/CustomInputRunner';
import { TaskLimits } from '../components/TaskLimits';
import { SampleCaseList } from '../components/SampleCaseList';
import { MarkdownBody } from '../components/MarkdownBody';
import { TaskSiblingNav } from '../components/taskEditor/TaskSiblingNav';
import { CodeEditor } from '../components/CodeEditor';
import { UserDrawer } from '../components/UserDrawer';
import { ColumnDivider } from '../components/ColumnDivider';
import { TaskColumnToggles } from '../components/TaskColumnToggles';
import { useTaskLayout } from '../hooks/useTaskLayout';
import { PageSkeleton } from '../components/Skeleton';
import { JAVA_BROWSER_RUN_NOTE, RunStatus } from '../components/RunStatus';
import { RunButton } from '../components/RunButton';
import { TaskLoadError } from '../components/TaskLoadError';
import { useLoadRetry } from '../hooks/useLoadRetry';
import { COMPILE_FAILED_VERDICT, runInBrowser, useCodeRun } from '../hooks/useCodeRun';
import { prewarmClientRunner } from '../runner/clientRunner';
import { judgeSubmission } from '../../shared/judging.js';
import { TestCaseResultList } from '../components/TestCaseResultList';
import {
  isServerExec,
  LANGUAGE_FILENAME,
  LANGUAGE_LABEL,
  MONACO_LANGUAGE,
  RUNNABLE_LANGUAGES,
} from '../lib/language';
import type { TaskDetail } from '../types/exam';
import type { JudgeOutcome, JudgeVerdict } from '../types/student';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { useOnChange } from '../hooks/useOnChange';
import { CrashPanel } from '../components/CrashNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';

// What grading would decide: the same judgeSubmission as the server's.
function previewVerdict(task: TaskDetail, outcomes: JudgeOutcome[]): JudgeVerdict {
  return judgeSubmission(
    task.testCases,
    task.points,
    { compileFailed: false, outcomes },
    { mode: task.comparisonMode, floatTolerance: task.floatTolerance },
    task.allowPartialCredit,
  );
}

export function TaskPreviewPage() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { taskId } = useParams<{ taskId: string }>();

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [code, setCode] = useState('');
  // Same column widths / visibility as the student pages (one per browser).
  const taskLayout = useTaskLayout();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { loadCount, retryNow, loadFailed, cancelRetry } = useLoadRetry();

  const run = useCodeRun(taskId ?? '');
  const [customInput, setCustomInput] = useState('');
  // null: the first sample's input files.
  const [customFiles, setCustomFiles] = useState<TaskFile[] | null>(null);
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);

  useOnChange(taskId, () => {
    setCustomInput('');
    setCustomFiles(null);
    setCustomFocusSignal(0);
    setLoading(true);
    setError(null);
  });
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    getTask(taskId)
      .then(({ task }) => {
        // A quicker switch to another task already replaced this load.
        if (cancelled) return;
        cancelRetry();
        setError(null);
        setTask(task);
        setCode(task.starterCode ?? '');
      })
      .catch((err) => {
        if (cancelled) return;
        setTask(null);
        loadFailed(err);
        setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [taskId, loadCount, loadFailed, cancelRetry]);

  useEffect(() => {
    if (task) prewarmClientRunner(task.language);
  }, [task]);

  // Java's students run in the browser while grading uses the judge's JDK:
  // `onJudge` shows what grading would decide.
  const [ranOnJudge, setRanOnJudge] = useState(false);
  async function handleRun(onJudge = false) {
    if (!task) return;
    taskLayout.showPanel('right');
    setRanOnJudge(onJudge);
    await run.start(task.language, async (ctx) => {
      if (onJudge) {
        ctx.onProgress({ phase: 'server' });
        const checked = await checkSolution(task.id, code);
        if (checked.compileFailed) return { verdict: COMPILE_FAILED_VERDICT, compileStderr: checked.compileStderr };
        return {
          verdict: previewVerdict(task, checked.outcomes),
          runtimeStderr: Object.fromEntries(
            checked.outcomes.flatMap((o) => (o.stderr ? [[o.testCaseId, o.stderr]] : [])),
          ),
        };
      }
      return runInBrowser(ctx, task.language, code, task.testCases, ({ outcomes }) => previewVerdict(task, outcomes));
    });
  }

  // Ctrl/Cmd+Enter in the editor, registered once on mount: it calls through
  // this ref to always see the latest state.
  const runActionRef = useLatestRef(() => {
    if (run.running || customRunning || !task || !RUNNABLE_LANGUAGES.includes(task.language)) return;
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
        backTo="/teacher/exams"
        backLabel="試験・演習に戻る"
        onRetry={() => {
          setLoading(true);
          retryNow();
        }}
      />
    );
  }

  const solution = task.solutions?.find((s) => s.language === task.language)?.code ?? '';
  const sampleTestCases = task.testCases.filter((tc) => tc.isSample);
  const languageRunnable = RUNNABLE_LANGUAGES.includes(task.language);

  return (
    <div className="task-page">
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-soft bg-warning-tint px-4 py-2 text-xs text-default"
      >
        <span className="font-bold text-warning">
          生徒画面プレビュー（下書き確認用・保存や提出は行われません）
        </span>
        <Link
          to={`/teacher/exams/${task.examId}/tasks/${task.id}`}
          className="link font-semibold"
        >
          ← 問題編集に戻る
        </Link>
      </div>

      <header className="flex flex-col gap-2 border-b border-default bg-surface px-4 py-2">
        <a
          href="#main-content"
          className="skip-link"
        >
          本文へスキップ
        </a>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h1 className="text-sm font-bold text-accent">
            問題 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
            <TaskSiblingNav
              siblings={task.siblings ?? []}
              taskId={task.id}
              path={(id) => `/teacher/tasks/${id}/preview`}
            />
            <UserDrawer />
          </div>
        </div>
      </header>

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
            onTryInput={
              languageRunnable
                ? ({ input, files }) => {
                    taskLayout.showPanel('right');
                    setCustomInput(input);
                    setCustomFiles(files);
                    setCustomFocusSignal((n) => n + 1);
                  }
                : undefined
            }
          />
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
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">{LANGUAGE_LABEL[task.language]}</span>
              <span className="text-xs text-muted">{LANGUAGE_FILENAME[task.language]}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted lg:inline">Ctrl / ⌘ + Enter で実行</span>
              {solution !== '' && (
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={run.running}
                  onClick={() => {
                    setCode(code === solution ? (task.starterCode ?? '') : solution);
                    run.clearMarkers();
                  }}
                >
                  {code === solution ? '初期コードに戻す' : '解答例を入れる'}
                </button>
              )}
              <TaskColumnToggles panels={taskLayout.panels} onToggle={taskLayout.togglePanel} />
            </div>
          </div>
          <div className="task-editor-slot">
            <CodeEditor
              value={code}
              onChange={(v) => {
                setCode(v);
                run.clearMarkers();
              }}
              language={MONACO_LANGUAGE[task.language]}
              completion={task.examEditorCompletion ?? true}
              height="fill"
              markers={run.compileMarkers}
              onCmdEnter={handleCmdEnter}
            />
          </div>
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
              label="▶ 実行（プレビュー）"
              run={run}
              onRun={() => void handleRun()}
              disabled={run.running || customRunning || !languageRunnable}
            />
            {isServerExec(task.language) && !run.running && !customRunning && (
              <button
                type="button"
                className="btn btn--lg flex-1 px-3 text-sm"
                title="採点・提出と同じ JDK で実行します"
                onClick={() => void handleRun(true)}
              >
                採点と同じ環境で実行
              </button>
            )}
          </div>

          <p className="well p-2 text-xs text-muted">
            生徒画面の見え方とテスト実行をプレビューしています。ここでの実行結果は保存されず、受験記録や提出履歴も作成されません。
          </p>

          {!languageRunnable && (
            <p className="well p-2 text-xs text-muted">
              {LANGUAGE_LABEL[task.language]}の実行環境は現在準備中です。
            </p>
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
            note={isServerExec(task.language) && !ranOnJudge ? JAVA_BROWSER_RUN_NOTE : undefined}
          />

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

          {languageRunnable && (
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
        </div>
      </main>
    </div>
  );
}
