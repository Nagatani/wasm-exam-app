import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from '../lib/routerContext';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor } from '../components/CodeEditor';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UserDrawer } from '../components/UserDrawer';
import { getStudentExam, getStudentTask, runTask, saveTaskDraft } from '../api/student';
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
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { useFullwidthCheck } from '../hooks/useFullwidthCheck';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { clearBackup, examBackupKey } from '../lib/localBackup';
import { useAuth } from '../contexts/useAuth';
import { ApiError } from '../api/client';
import type { JudgeOutcome, JudgeVerdict } from '../types/student';
import type { StudentTask, StudentTaskSummary } from '../types/student';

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

// Per-test-case status → text colour.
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

// Structured progress for the preview run so the UI can show a real bar
// instead of a single status string. 'compiling' is indeterminate (the first
// C compile may pull a ~100MB toolchain); 'running' is proportional; 'server'
// is the indeterminate wait while the judge container runs a Java preview.
type RunProgress =
  | { phase: 'compiling' }
  | { phase: 'running'; current: number; total: number }
  | { phase: 'server' }
  | null;

// Result of the last 実行 per task in this attempt, for the ✓/✗ in the task
// navigation. Kept in sessionStorage (this tab only, gone when it closes):
// it is the student's own preview of the current attempt, nothing graded.
type LastRunStatuses = Record<string, JudgeVerdict['overallStatus']>;
const LAST_RUN_KEY_PREFIX = 'wasm-exam-last-run:';

function readLastRuns(attemptId: string): LastRunStatuses {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(LAST_RUN_KEY_PREFIX + attemptId) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as LastRunStatuses) : {};
  } catch {
    return {};
  }
}

function writeLastRuns(attemptId: string, runs: LastRunStatuses) {
  try {
    sessionStorage.setItem(LAST_RUN_KEY_PREFIX + attemptId, JSON.stringify(runs));
  } catch {
    // Storage unavailable: the marks just don't survive a page change.
  }
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

export function StudentTaskPage() {
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [task, setTask] = useState<StudentTask | null>(null);
  const [examTasks, setExamTasks] = useState<StudentTaskSummary[]>([]);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // No in-progress attempt for this exam → the student shouldn't be on this
  // page. Redirect to the review/result page.
  const [noAttempt, setNoAttempt] = useState(false);

  const [running, setRunning] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftSavedFlash, setDraftSavedFlash] = useState(false);
  const [progress, setProgress] = useState<RunProgress>(null);
  const [verdict, setVerdict] = useState<JudgeVerdict | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compileMarkers, setCompileMarkers] = useState<EditorMarker[]>([]);
  // 自由入力で実行 (CustomInputRunner): kept per page visit, never saved.
  const [customInput, setCustomInput] = useState('');
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [lastRuns, setLastRuns] = useState<LastRunStatuses>({});
  const [draftedTaskIds, setDraftedTaskIds] = useState<string[]>([]);
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [timerAlert, setTimerAlert] = useState('');
  const announcedMilestoneRef = useRef<'none' | '5m' | '1m' | 'timeup'>('none');

  // Ctrl/Cmd+Enter in the editor triggers a preview run. Registered once on
  // mount, so it calls through this ref to always see the latest state.
  const runActionRef = useRef<() => void>(() => {});
  const handleCmdEnter = useCallback(() => runActionRef.current(), []);
  // The last code value persisted to the server draft — used to detect unsaved
  // edits (there's a beforeunload guard and an on-navigate save).
  const savedCodeRef = useRef('');

  // Accumulated for the whole time the student spends on this task, seeded
  // from the saved draft so revisiting continues rather than resets.
  const keystrokeCountRef = useRef(0);
  const pasteCountRef = useRef(0);
  const pastedCharCountRef = useRef(0);
  const taskStartTimeRef = useRef(Date.now());
  const draftBaseTimeRef = useRef(0);

  useEffect(() => {
    if (!taskId || !examId) return;
    setLoading(true);
    setVerdict(null);
    setCompileError(null);
    setNoAttempt(false);
    Promise.all([getStudentTask(taskId), getStudentExam(examId)])
      .then(([{ task, draft }, state]) => {
        if (!state.attempt) {
          setNoAttempt(true);
          return;
        }
        setTask(task);
        const initial = draft?.code ?? task.starterCode ?? '';
        setCode(initial);
        savedCodeRef.current = initial;
        keystrokeCountRef.current = draft?.keystrokeCount ?? 0;
        pasteCountRef.current = draft?.pasteCount ?? 0;
        pastedCharCountRef.current = draft?.pastedCharCount ?? 0;
        draftBaseTimeRef.current = draft?.timeSpentSeconds ?? 0;
        taskStartTimeRef.current = Date.now();
        setExamTasks(state.exam.tasks);
        setDraftedTaskIds(state.attempt.draftedTaskIds);
        setDeadline(new Date(state.attempt.deadline).getTime());
        setAttemptId(state.attempt.id);
        setLastRuns(readLastRuns(state.attempt.id));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [taskId, examId]);

  useEffect(() => {
    if (noAttempt && examId) {
      navigate(`/student/exams/${examId}/finished`, { replace: true });
    }
  }, [noAttempt, examId, navigate]);

  // Ticks once a second so the countdown stays live; the deadline itself is
  // anchored to the server-recorded attempt start.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Start any heavy runtime download (clang for C, Pyodide for Python) as soon
  // as the page opens so it overlaps with the student reading the statement.
  useEffect(() => {
    if (task) prewarmClientRunner(task.language);
  }, [task]);

  useUnsavedGuard(code !== savedCodeRef.current);

  // Browser-local copy of edits made since the last 下書き保存, offered back
  // after a crash/reload (lib/localBackup). Cleared once the draft is saved,
  // on final submit, and on logout.
  const backupKey =
    !loading && profile && attemptId && task ? examBackupKey(profile.id, attemptId, task.id) : null;
  const backup = useCodeBackup(backupKey, code, code !== savedCodeRef.current);

  // Full-width characters typed with the IME on (lib/fullwidthCheck), shown as
  // warnings next to any compile-error markers.
  const { markers: editorMarkers, summary: fullwidthSummary } = useFullwidthCheck(
    task?.language,
    code,
    compileMarkers,
  );

  const timeUp = deadline !== null && now >= deadline;

  // Announce countdown milestones (5 min, 1 min, time-up) once per threshold
  // rather than every second.
  useEffect(() => {
    announcedMilestoneRef.current = 'none';
    setTimerAlert('');
  }, [attemptId]);

  useEffect(() => {
    if (deadline === null) return;
    const rem = deadline - now;
    if (rem <= 0) {
      if (announcedMilestoneRef.current !== 'timeup') {
        announcedMilestoneRef.current = 'timeup';
        setTimerAlert('試験時間が終了しました。編集中のコードを保存して、提出画面に移動します。');
      }
    } else if (rem < 60_000) {
      if (announcedMilestoneRef.current !== '1m' && announcedMilestoneRef.current !== 'timeup') {
        announcedMilestoneRef.current = '1m';
        setTimerAlert('残り時間1分未満です。');
      }
    } else if (rem < 5 * 60_000) {
      if (announcedMilestoneRef.current === 'none') {
        announcedMilestoneRef.current = '5m';
        setTimerAlert('残り時間5分未満です。');
      }
    }
  }, [deadline, now]);

  // When the clock runs out, hand off to the review page, which auto-submits
  // the current drafts (decision: auto-finalize on time-up). Edits not yet
  // saved as a draft are saved first (best effort — the editor is already
  // read-only, so this is exactly the code at the deadline); without it a
  // beginner who never pressed 下書き保存 would be graded on an older draft
  // or on nothing.
  const timeUpHandledRef = useRef(false);
  useEffect(() => {
    if (!timeUp || !examId || loading || !task || timeUpHandledRef.current) return;
    timeUpHandledRef.current = true;
    void (async () => {
      if (code !== savedCodeRef.current) {
        try {
          await persistDraft();
        } catch {
          // The attempt may already be settled server-side; the browser-local
          // backup still holds the code.
        }
      }
      navigate(`/student/exams/${examId}/finished`, { replace: true });
    })();
    // Runs once, at the moment time runs out; `code` is frozen by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp, examId, loading, task, navigate]);

  function currentMetrics() {
    return {
      keystrokeCount: keystrokeCountRef.current,
      pasteCount: pasteCountRef.current,
      pastedCharCount: pastedCharCountRef.current,
      timeSpentSeconds:
        draftBaseTimeRef.current + Math.round((Date.now() - taskStartTimeRef.current) / 1000),
    };
  }

  async function executeAgainstAllTestCases(currentTask: StudentTask): Promise<ExecutionResult> {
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
        const { verdict, compileStderr } = await runTask(task.id, { code });
        if (verdict.overallStatus === 'CE') showCompileError(compileStderr ?? '');
        setVerdict(verdict);
        recordLastRun(task.id, verdict.overallStatus);
        return;
      }
      const { compileFailed, compileStderr, outcomes } = await executeAgainstAllTestCases(task);
      if (compileFailed) {
        showCompileError(compileStderr);
        setVerdict({ overallStatus: 'CE', results: [], score: 0 });
        recordLastRun(task.id, 'CE');
        return;
      }
      const { verdict } = await runTask(task.id, { compileFailed: false, outcomes });
      setVerdict(verdict);
      recordLastRun(task.id, verdict.overallStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : '実行に失敗しました。');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  function recordLastRun(id: string, status: JudgeVerdict['overallStatus']) {
    if (!attemptId) return;
    setLastRuns((prev) => {
      const next = { ...prev, [id]: status };
      writeLastRuns(attemptId, next);
      return next;
    });
  }

  async function persistDraft(): Promise<void> {
    if (!task) return;
    await saveTaskDraft(task.id, code, currentMetrics());
    savedCodeRef.current = code;
    if (backupKey) clearBackup(backupKey);
    setDraftedTaskIds((prev) => (prev.includes(task.id) ? prev : [...prev, task.id]));
  }

  async function handleSaveDraft() {
    if (!task) return;
    setSavingDraft(true);
    setError(null);
    try {
      await persistDraft();
      setDraftSavedFlash(true);
      setTimeout(() => setDraftSavedFlash(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : '下書きの保存に失敗しました。');
    } finally {
      setSavingDraft(false);
    }
  }

  function goToTask(targetId: string) {
    if (!examId || targetId === task?.id) return;
    if (code !== savedCodeRef.current) {
      setPendingTaskId(targetId);
      return;
    }
    navigate(`/student/exams/${examId}/tasks/${targetId}`);
  }

  async function confirmGoToTask() {
    if (!examId || !pendingTaskId) return;
    const targetId = pendingTaskId;
    setPendingTaskId(null);
    setSavingDraft(true);
    setError(null);
    try {
      await persistDraft();
    } catch {
      setError('下書きの保存に失敗したため移動を中止しました。');
      return;
    } finally {
      setSavingDraft(false);
    }
    navigate(`/student/exams/${examId}/tasks/${targetId}`);
  }

  // Drawer navigation / logout mid-exam: save the draft first, same as
  // goToReview, so leaving through the menu never drops typed code.
  async function saveDraftBeforeLeaving(): Promise<boolean> {
    if (code === savedCodeRef.current || !task) return true;
    try {
      await persistDraft();
      return true;
    } catch {
      setError('下書きの保存に失敗したため移動を中止しました。');
      return false;
    }
  }

  async function goToReview() {
    if (!examId) return;
    if (code !== savedCodeRef.current && task) {
      try {
        await persistDraft();
      } catch {
        setError('下書きの保存に失敗しました。もう一度お試しください。');
        return;
      }
    }
    navigate(`/student/exams/${examId}/finished`);
  }

  if (loading || noAttempt) {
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
  const busy = running || savingDraft || customRunning;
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

  const remainingMs = deadline !== null ? deadline - now : null;
  const timeCritical = remainingMs !== null && !timeUp && remainingMs < 60_000;
  const timeLow = remainingMs !== null && !timeUp && !timeCritical && remainingMs < 5 * 60_000;
  const draftedCount = examTasks.filter((t) => draftedTaskIds.includes(t.id)).length;
  const dirty = code !== savedCodeRef.current;

  runActionRef.current = () => {
    if (busy || timeUp || !languageRunnable) return;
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
            問題 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="flex items-center gap-3">
            {remainingMs !== null && (
              <span
                className={`rounded px-2 py-1 text-sm font-bold ${
                  timeUp || timeCritical
                    ? 'bg-mp-red text-mp-btn-fg'
                    : timeLow
                      ? 'text-mp-red'
                      : 'text-mp-muted'
                }`}
              >
                残り時間: {timeUp ? '00:00（時間切れ）' : formatRemaining(remainingMs)}
              </span>
            )}
            <div className="border-l border-mp-border pl-3">
              <button
                onClick={goToReview}
                disabled={busy}
                className="rounded bg-mp-purple px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
              >
                試験を提出する
              </button>
            </div>
            <div className="border-l border-mp-border pl-3">
              <UserDrawer beforeNavigate={saveDraftBeforeLeaving} />
            </div>
          </div>
        </div>

        {examTasks.length > 1 && (
          <nav className="flex flex-wrap items-center gap-1.5" aria-label="問題一覧">
            {examTasks.map((t) => {
              const isCurrent = t.id === task.id;
              const isDrafted = draftedTaskIds.includes(t.id);
              const lastRun = lastRuns[t.id];
              const lastRunLabel = lastRun ? `（最後の実行: ${lastRun}）` : '';
              return (
                <button
                  key={t.id}
                  onClick={() => goToTask(t.id)}
                  disabled={busy || isCurrent}
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-label={`問題 ${t.order + 1}${isDrafted ? '（下書き保存済み）' : ''}${lastRunLabel}`}
                  title={`問題 ${t.order + 1}: ${t.title}${isDrafted ? '（下書き保存済み）' : ''}${lastRunLabel}`}
                  className={`rounded px-2 py-0.5 text-xs font-bold disabled:cursor-default ${
                    isCurrent
                      ? 'bg-mp-cyan text-mp-btn-fg'
                      : isDrafted
                        ? 'bg-mp-green/10 text-mp-green hover:bg-mp-green/15'
                        : 'border border-mp-border text-mp-muted hover:bg-mp-surface-hover'
                  }`}
                >
                  {isDrafted && <span aria-hidden="true">✎ </span>}問題 {t.order + 1}
                  {lastRun && (
                    <span
                      aria-hidden="true"
                      className={`ml-1 ${
                        isCurrent ? '' : lastRun === 'AC' ? 'text-mp-green' : 'text-mp-red'
                      }`}
                    >
                      {lastRun === 'AC' ? '✓' : '✗'}
                    </span>
                  )}
                </button>
              );
            })}
            <span className="ml-1 text-xs text-mp-muted">
              下書き {draftedCount}/{examTasks.length}
            </span>
            <span className="text-xs text-mp-muted">（✎ 下書き保存済み ／ ✓・✗ 最後の実行結果）</span>
          </nav>
        )}
      </header>

      {backup.pending && (
        <RestoreBackupBanner
          backup={backup.pending}
          savedLabel="最後に下書き保存した内容"
          onRestore={() => {
            const restored = backup.restore();
            if (restored !== null) setCode(restored);
          }}
          onDiscard={backup.discard}
        />
      )}

      <div role="alert" className="sr-only">
        {timerAlert}
      </div>

      {timeUp && (
        <div
          role="alert"
          className="border-b border-mp-border bg-mp-red px-4 py-2 text-center text-sm font-bold text-mp-btn-fg"
        >
          試験時間が終了しました。編集中のコードを保存して、提出画面に移動します...
        </div>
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
                  disabled={busy || timeUp}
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
              readOnly={timeUp}
              onCmdEnter={handleCmdEnter}
              onKeystroke={() => {
                keystrokeCountRef.current += 1;
              }}
              onPasteText={(charCount) => {
                pasteCountRef.current += 1;
                pastedCharCountRef.current += charCount;
              }}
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
              disabled={busy || timeUp || !languageRunnable}
              className="flex-1 rounded bg-mp-cyan px-3 py-2 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {running ? '実行中...' : '▶ コンパイル＆テスト実行'}
            </button>
            <button
              onClick={handleSaveDraft}
              disabled={busy || timeUp}
              className="flex-1 rounded bg-mp-green px-3 py-2 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {savingDraft ? '保存中...' : '下書き保存'}
            </button>
          </div>

          <div className="text-xs" role="status" aria-live="polite" aria-atomic="true">
            {dirty ? (
              <span className="font-bold text-mp-orange">● 未保存</span>
            ) : draftSavedFlash ? (
              <span className="font-bold text-mp-green">● 保存しました</span>
            ) : (
              <span className="text-mp-muted">● 下書き保存済み</span>
            )}
          </div>

          <p className="rounded border border-mp-border bg-mp-bg p-2 text-xs text-mp-muted">
            「下書き保存」で解答を一時保存できます。採点は行われません。すべての解答を確認したら、右上の「試験を提出する」から最終提出してください（提出後は再提出できません）。この画面を開いたまま制限時間になると、編集中のコードを保存してから自動で提出します。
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
              disabled={running || savingDraft || timeUp}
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
        message="いまのコードを消して、この問題の初期コードに戻します。保存済みの下書きは、下書き保存するまで変わりません。"
        confirmLabel="初期コードに戻す"
        onConfirm={() => {
          setConfirmReset(false);
          setCode(starterCode);
          setCompileMarkers([]);
        }}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={pendingTaskId !== null}
        title="未保存の変更を保存して移動"
        message="このページの編集内容はまだ下書き保存されていません。保存してから移動しますか？"
        confirmLabel="保存して移動"
        onConfirm={() => void confirmGoToTask()}
        onCancel={() => setPendingTaskId(null)}
      />
    </div>
  );
}
