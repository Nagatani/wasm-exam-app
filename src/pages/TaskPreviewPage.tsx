import { useCallback, useEffect, useState } from 'react';
import { Link } from '../lib/router';
import { useParams } from '../lib/routerContext';
import { getTask, checkSolution } from '../api/tasks';
import { ApiError } from '../api/client';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor, type EditorMarker } from '../components/CodeEditor';
import { UserDrawer } from '../components/UserDrawer';
import { ColumnDivider } from '../components/ColumnDivider';
import { TaskColumnToggles } from '../components/TaskColumnToggles';
import { useTaskLayout } from '../hooks/useTaskLayout';
import { PageSkeleton } from '../components/Skeleton';
import { RunStatus, type RunProgress } from '../components/RunStatus';
import { prewarmClientRunner, runClientSide } from '../runner/clientRunner';
import { judgeSubmission } from '../../shared/judging.js';
import { TestCaseResultList } from '../components/TestCaseResultList';
import { parseCompileErrors } from '../lib/compileErrors';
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

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<RunProgress>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  const [runtimeStderr, setRuntimeStderr] = useState<Record<string, string>>({});
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMarkers, setCompileMarkers] = useState<EditorMarker[]>([]);

  useOnChange(taskId, () => {
    setLoading(true);
    setError(null);
    setVerdict(null);
    setCompileError(null);
    setCompileMarkers([]);
  });
  useEffect(() => {
    if (!taskId) return;
    getTask(taskId)
      .then(({ task }) => {
        setTask(task);
        setCode(task.starterCode ?? '');
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
      })
      .finally(() => setLoading(false));
  }, [taskId]);

  useEffect(() => {
    if (task) prewarmClientRunner(task.language);
  }, [task]);

  function showCompileError(stderr: string) {
    setCompileError(stderr);
    setCompileMarkers(task ? parseCompileErrors(task.language, stderr) : []);
  }

  async function handleRun() {
    if (!task) return;
    taskLayout.showPanel('right');
    setRunning(true);
    setError(null);
    setVerdict(null);
    setCompileError(null);
    setCompileMarkers([]);
    try {
      if (isServerExec(task.language)) {
        setProgress({ phase: 'server' });
        const run = await checkSolution(task.id, code);
        if (run.compileFailed) {
          showCompileError(run.compileStderr || 'コンパイルエラーが発生しました。');
          setVerdict({ overallStatus: 'CE', score: 0, results: [] });
          return;
        }
        setRuntimeStderr(
          Object.fromEntries(run.outcomes.flatMap((o) => (o.stderr ? [[o.testCaseId, o.stderr]] : []))),
        );
        setVerdict(previewVerdict(task, run.outcomes));
        return;
      }

      const run = await runClientSide(
        task.language,
        code,
        task.testCases.map((tc) => ({ id: tc.id, input: tc.input })),
        setProgress,
      );
      if (run.compileFailed) {
        showCompileError(run.compileStderr || 'コンパイル／構文エラーが発生しました。');
        setVerdict({ overallStatus: 'CE', score: 0, results: [] });
        return;
      }
      setRuntimeStderr(run.runtimeStderr);
      setVerdict(previewVerdict(task, run.outcomes));
    } catch (err) {
      setError(err instanceof Error ? err.message : '実行に失敗しました。');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  // Ctrl/Cmd+Enter in the editor, registered once on mount: it calls through
  // this ref to always see the latest state.
  const runActionRef = useLatestRef(() => {
    if (running || !task || !RUNNABLE_LANGUAGES.includes(task.language)) return;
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
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-sm font-bold text-accent">
            問題 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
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
          className="card flex w-full flex-col overflow-y-auto md:w-(--task-col-left) md:shrink-0"
        >
          <h2 className="mb-2 text-sm font-bold text-muted">問題文</h2>
          <div className="markdown-body mb-4 text-sm">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>

          <h2 className="mb-2 text-sm font-bold text-muted">サンプルテストケース</h2>
          {sampleTestCases.length === 0 ? (
            <p className="text-sm text-muted">サンプルはありません。</p>
          ) : (
            <div className="space-y-3">
              {sampleTestCases.map((tc) => (
                <div key={tc.id} className="rounded bg-base p-2.5 text-xs font-mono">
                  <p>
                    <strong>入力例:</strong> {tc.input || '(なし)'}
                  </p>
                  <p>
                    <strong>期待される出力例:</strong> {tc.expectedOutput}
                  </p>
                </div>
              ))}
            </div>
          )}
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
              <span className="hidden text-xs text-muted lg:inline">Ctrl / ⌘ + Enter で実行</span>
              <TaskColumnToggles panels={taskLayout.panels} onToggle={taskLayout.togglePanel} />
            </div>
          </div>
          <div className="task-editor-slot">
            <CodeEditor
              value={code}
              onChange={(v) => {
                setCode(v);
                if (compileMarkers.length > 0) setCompileMarkers([]);
              }}
              language={MONACO_LANGUAGE[task.language]}
              completion={task.examEditorCompletion ?? true}
              height="fill"
              markers={compileMarkers}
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
          className="card flex w-full flex-col gap-3 overflow-y-auto md:w-(--task-col-right) md:shrink-0"
        >
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleRun}
              disabled={running || !languageRunnable}
              className="btn btn--primary btn--lg flex-1 text-sm px-3"
            >
              {running ? '実行中...' : '▶ 実行（プレビュー）'}
            </button>
          </div>

          <p className="well p-2 text-xs text-muted">
            生徒画面の見え方とテスト実行をプレビューしています。ここでの実行結果は保存されず、受験記録や提出履歴も作成されません。
          </p>

          {!languageRunnable && (
            <p className="well p-2 text-xs text-muted">
              {LANGUAGE_LABEL[task.language]}の実行環境は現在準備中です。
            </p>
          )}

          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}

          <RunStatus
            language={task.language}
            points={task.points}
            busy={running}
            progress={progress}
            verdict={verdict}
            compileError={compileError}
          />

          {verdict && verdict.overallStatus !== 'CE' && (
            <TestCaseResultList testCases={task.testCases} verdict={verdict} runtimeStderr={runtimeStderr} />
          )}
        </div>
      </main>
    </div>
  );
}
