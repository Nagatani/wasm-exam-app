import type { TaskFile } from '../../shared/taskFiles.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceDeadline } from '../lib/serverClock';
import { useNavigate, useParams } from '../lib/routerContext';
import { useActivityLog } from '../hooks/useActivityLog';
import { MarkdownBody } from '../components/MarkdownBody';
import { CodeEditor } from '../components/CodeEditor';
import { DraftBases, leavingSave, leavingSaveDone } from '../lib/draftBase';
import { DraftConflictDialog } from '../components/DraftConflictDialog';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UserDrawer } from '../components/UserDrawer';
import { getStudentExam, getStudentTask, runTask, DRAFT_SAVE_TIMEOUT_MS, draftConflict, saveTaskDraft, type DraftConflict, type DraftSaveReply } from '../api/student';
import { prewarmClientRunner } from '../runner/clientRunner';
import {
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
import { RunButton } from '../components/RunButton';
import { RemainingTime } from '../components/RemainingTime';
import { TaskLoadError } from '../components/TaskLoadError';
import { DraftSaveFailure } from '../components/DraftSaveStatus';
import { useLoadRetry } from '../hooks/useLoadRetry';
import { runInBrowser, useCodeRun } from '../hooks/useCodeRun';
import { useExamLive } from '../hooks/useExamLive';
import { ExamNotices } from '../components/student/ExamNotices';
import { writeLastTask } from '../lib/examLastTask';
import { correctedTasks, readSeenStatements, writeSeenStatement } from '../lib/examSeen';
import type { ExamNotice } from '../types/exam';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCodeBackup } from '../hooks/useCodeBackup';
import { useDraftAutosave } from '../hooks/useDraftAutosave';
import { useFullwidthCheck } from '../hooks/useFullwidthCheck';
import { RestoreBackupBanner } from '../components/RestoreBackupBanner';
import { clearBackup, examBackupKey, writeBackup } from '../lib/localBackup';
import { useAuth } from '../contexts/useAuth';
import { ApiError } from '../api/client';
import type { StudentTestCase, JudgeVerdict } from '../types/student';
import type { StudentTask, StudentTaskSummary } from '../types/student';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { useOnChange } from '../hooks/useOnChange';
import { statusName } from '../lib/status';
import { CrashPanel } from '../components/CrashNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';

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

// What the banner says when the teacher changed something while
// the student is answering.
type LiveChange = 'deadline' | 'task';

export function StudentTaskPage() {
  // A coding page: keep the screen from dimming while the student (or
  // teacher) is away from the keyboard — see src/lib/screenWakeLock.ts.
  useScreenWakeLock();
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [task, setTask] = useState<StudentTask | null>(null);
  // 操作の記録 of the loaded task (hooks/useActivityLog.ts).
  const { onEditorCopy, onRun } = useActivityLog(task ? `/api/student/tasks/${task.id}/activity` : null);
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
  const { loadCount, retryNow, loadFailed, cancelRetry } = useLoadRetry();

  // A move to another task (or to the review) waiting for its save.
  const [leaving, setLeaving] = useState(false);
  // 実行 (hooks/useCodeRun): moving to another task stops it.
  const run = useCodeRun(`${examId}/${taskId}`);
  // What the teacher changed since the page opened (banner).
  const [liveChanges, setLiveChanges] = useState<LiveChange[]>([]);
  // The deadline as the server sent it, and the task's version, to notice
  // those changes.
  const serverDeadlineRef = useRef<string | null>(null);
  const taskVersionRef = useRef<string | null>(null);
  // Statements as last shown, and as they are now (hooks/useExamLive.ts).
  const [seenStatements, setSeenStatements] = useState<Record<string, string>>({});
  const [statementVersions, setStatementVersions] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<ExamNotice[]>([]);
  // 自由入力で実行 (CustomInputRunner): kept per page visit, never saved.
  const [customInput, setCustomInput] = useState('');
  // null: the first sample's input files.
  const [customFiles, setCustomFiles] = useState<TaskFile[] | null>(null);
  const [customRunning, setCustomRunning] = useState(false);
  const [customFocusSignal, setCustomFocusSignal] = useState(0);
  const [confirmReset, setConfirmReset] = useState(false);
  const [lastRuns, setLastRuns] = useState<LastRunStatuses>({});
  const [draftedTaskIds, setDraftedTaskIds] = useState<string[]>([]);
  const [timerAlert, setTimerAlert] = useState('');
  const announcedMilestoneRef = useRef<'none' | '5m' | '1m' | 'timeup'>('none');

  // The last code value persisted to the server draft — used to detect unsaved
  // edits (autosave, the beforeunload guard and the on-navigate save).
  // The ref is for the saves (current as soon as one finishes), the state for
  // rendering; markSaved() keeps them together.
  const savedCodeRef = useRef('');
  const [savedCode, setSavedCode] = useState('');
  function markSaved(saved: string) {
    savedCodeRef.current = saved;
    setSavedCode(saved);
  }
  const unsaved = code !== savedCode;
  // The server's draft of each task as this page knows it, and the other
  // screen's when they part (DraftConflictDialog). The ref tells a move that
  // was stopped by one; the state is for rendering.
  const basesRef = useRef(new DraftBases());
  const [conflict, setConflict] = useState<(DraftConflict['draft'] & { taskId: string }) | null>(null);
  const conflictRef = useRef(false);
  const inConflict = conflict !== null && conflict.taskId === task?.id;
  const autosaveRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true));
  const taskRef = useLatestRef(task);
  const codeRef = useLatestRef(code);

  // Accumulated for the whole time the student spends on this task, seeded
  // from the saved draft so revisiting continues rather than resets.
  const keystrokeCountRef = useRef(0);
  const pasteCountRef = useRef(0);
  const pastedCharCountRef = useRef(0);
  const taskStartTimeRef = useRef(0); // set when the task has loaded
  const draftBaseTimeRef = useRef(0);

  // Nothing of the previous task carries over to this one.
  useOnChange(`${examId}/${taskId}`, () => {
    setLoading(true);
    setLiveChanges([]);
    setCustomInput('');
    setCustomFiles(null);
    setError(null);
    setNoAttempt(false);
  });
  useEffect(() => {
    if (!taskId || !examId) return;
    let cancelled = false;
    leavingSaveDone(taskId)
      .then(() => Promise.all([getStudentTask(taskId), getStudentExam(examId)]))
      .then(([{ task, draft, taskVersion, statementVersion }, state]) => {
        // A quicker switch to another task already replaced this load.
        if (cancelled) return;
        if (!state.attempt) {
          setNoAttempt(true);
          return;
        }
        cancelRetry();
        setError(null);
        setTask(task);
        taskVersionRef.current = taskVersion;
        // Corrected since the student last had it open.
        const seen = readSeenStatements(state.attempt.id);
        if (seen[task.id] && seen[task.id] !== statementVersion) setLiveChanges(['task']);
        writeSeenStatement(state.attempt.id, task.id, statementVersion);
        setSeenStatements({ ...seen, [task.id]: statementVersion });
        const initial = draft?.code ?? task.starterCode ?? '';
        setCode(initial);
        markSaved(initial);
        basesRef.current.set(task.id, draft?.code ?? null);
        conflictRef.current = false;
        setConflict(null);
        keystrokeCountRef.current = draft?.keystrokeCount ?? 0;
        pasteCountRef.current = draft?.pasteCount ?? 0;
        pastedCharCountRef.current = draft?.pastedCharCount ?? 0;
        draftBaseTimeRef.current = draft?.timeSpentSeconds ?? 0;
        taskStartTimeRef.current = Date.now();
        setExamTasks(state.exam.tasks);
        setDraftedTaskIds(state.attempt.draftedTaskIds);
        serverDeadlineRef.current = state.attempt.deadline;
        setDeadline(deviceDeadline(state.attempt.deadline, state.serverNow));
        writeLastTask(state.attempt.id, task.id);
        setAttemptId(state.attempt.id);
        setLastRuns(readLastRuns(state.attempt.id));
      })
      .catch((err) => {
        if (cancelled) return;
        // 409: no in-progress attempt (not started, or it ended) — same as
        // `state.attempt` being null.
        if (err instanceof ApiError && err.status === 409) setNoAttempt(true);
        else {
          // Never the previous task under this one's address: its code is
          // saved or backed up, and the error page loads this one again.
          setTask(null);
          setCode('');
          markSaved('');
          setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。');
          loadFailed(err);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      // Leaving this task some other way than our own buttons (Back/Forward,
      // unmount): save what's unsaved, best effort. The snapshot is taken
      // now, so it is still this task's code and metrics.
      leavingSave(taskId, autosaveRef.current());
    };
  }, [taskId, examId, loadCount, loadFailed, cancelRetry]);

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

  useUnsavedGuard(unsaved, { back: false });

  // Browser-local copy of edits not yet saved as the draft, offered back
  // after a crash/reload (lib/localBackup). Cleared once the draft is saved,
  // on final submit, and on logout.
  const backupKey =
    !loading && profile && attemptId && task ? examBackupKey(profile.id, attemptId, task.id) : null;
  const backup = useCodeBackup(backupKey, code, unsaved);

  // Draft autosave (hooks/useDraftAutosave): a few seconds after the student
  // stops typing, and before any move. The snapshot pairs the task with its
  // code and metrics of the same moment.
  const autosave = useDraftAutosave({
    code,
    dirty: unsaved,
    enabled: !loading && task !== null && !noAttempt && !inConflict && !(deadline !== null && now >= deadline),
    snapshot: () =>
      task && code !== savedCodeRef.current
        ? { taskId: task.id, code, metrics: currentMetrics(), backupKey }
        : null,
    persist: async ({ taskId: savedTaskId, code: sentCode, metrics, backupKey: savedBackupKey }) => {
      let reply: DraftSaveReply;
      try {
        reply = await sendDraft(savedTaskId, sentCode, metrics);
      } catch (err) {
        const theirs = draftConflict(err);
        if (theirs) {
          // (For a task already left, this browser's backup keeps the code
          // and is offered when the task is opened again.)
          if (taskRef.current?.id === savedTaskId) {
            conflictRef.current = true;
            setConflict({ ...theirs, taskId: savedTaskId });
          }
          throw err;
        }
        // 409: the attempt is over (submitted elsewhere, settled, 差し戻し).
        // Retrying can't help; the finished page shows what became of it.
        if (err instanceof ApiError && err.status === 409 && taskRef.current?.id === savedTaskId) {
          setNoAttempt(true);
        }
        throw err;
      }
      applyDeadline(reply.deadline, reply.serverNow);
      if (taskRef.current?.id === savedTaskId && reply.taskVersion !== taskVersionRef.current) {
        void reloadTask(savedTaskId, attemptId);
      }
      setDraftedTaskIds((prev) => (prev.includes(savedTaskId) ? prev : [...prev, savedTaskId]));
      // Only while this task is still the open one, and only up to the code
      // that was sent: edits typed meanwhile stay unsaved (and backed up).
      if (taskRef.current?.id !== savedTaskId) return;
      markSaved(sentCode);
      if (savedBackupKey && codeRef.current === sentCode) clearBackup(savedBackupKey);
    },
  });
  useEffect(() => {
    autosaveRef.current = autosave.saveNow;
  });

  async function sendDraft(id: string, sent: string, metrics: ReturnType<typeof currentMetrics>) {
    const bases = basesRef.current;
    const send = async () => {
      const expected = bases.get(id);
      bases.sending(id, sent);
      const reply = await saveTaskDraft(id, sent, metrics, expected);
      bases.set(id, sent);
      return reply;
    };
    try {
      return await send();
    } catch (err) {
      const theirs = draftConflict(err);
      // An earlier save of this page that arrived though its answer didn't.
      if (theirs && bases.isOwn(id, theirs.code)) return send();
      throw err;
    }
  }

  // The student chose between this screen's code and the other's. Either way
  // the draft goes on from the other's, whose activity counts too.
  function resolveConflict(keepMine: boolean) {
    if (!conflict) return;
    basesRef.current.set(conflict.taskId, conflict.code);
    markSaved(conflict.code);
    const mine = currentMetrics();
    keystrokeCountRef.current = Math.max(mine.keystrokeCount, conflict.keystrokeCount);
    pasteCountRef.current = Math.max(mine.pasteCount, conflict.pasteCount);
    pastedCharCountRef.current = Math.max(mine.pastedCharCount, conflict.pastedCharCount);
    draftBaseTimeRef.current = Math.max(mine.timeSpentSeconds, conflict.timeSpentSeconds);
    taskStartTimeRef.current = Date.now();
    if (!keepMine) {
      setCode(conflict.code);
      run.clearMarkers();
    }
    setDraftedTaskIds((prev) => (prev.includes(conflict.taskId) ? prev : [...prev, conflict.taskId]));
    // Autosave is enabled again by this, and saves this screen's code if kept.
    conflictRef.current = false;
    setConflict(null);
  }

  // The teacher extended this student's time (or moved the exam's closing
  // time): count down to the new deadline. Compared as the server sends it,
  // since the converted one varies with the response time.
  function applyDeadline(next: string, serverNow: string): boolean {
    if (serverDeadlineRef.current === next) return false;
    serverDeadlineRef.current = next;
    setDeadline(deviceDeadline(next, serverNow));
    announcedMilestoneRef.current = 'none';
    setTimerAlert('');
    setLiveChanges((prev) => (prev.includes('deadline') ? prev : [...prev, 'deadline']));
    return true;
  }

  // The teacher corrected this task: show the new statement and samples. The
  // student's code stays as it is.
  async function reloadTask(id: string, attempt: string | null) {
    try {
      const { task: next, taskVersion, statementVersion } = await getStudentTask(id);
      if (taskRef.current?.id !== id) return;
      taskVersionRef.current = taskVersion;
      setTask(next);
      // Only a hidden test's input: nothing the student could see.
      if (!attempt || readSeenStatements(attempt)[id] === statementVersion) return;
      writeSeenStatement(attempt, id, statementVersion);
      setSeenStatements((prev) => ({ ...prev, [id]: statementVersion }));
      setLiveChanges((prev) => (prev.includes('task') ? prev : [...prev, 'task']));
    } catch {
      // The next save says so again.
    }
  }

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

  const timeUp = deadline !== null && now >= deadline;

  useExamLive(
    examId && attemptId && !loading && !noAttempt && !timeUp ? examId : null,
    (live) => {
      applyDeadline(live.deadline, live.serverNow);
      setNotices(live.notices);
      setStatementVersions(live.statementVersions);
      if (task && attemptId && correctedTasks(readSeenStatements(attemptId), live.statementVersions).includes(task.id)) {
        void reloadTask(task.id, attemptId);
      }
    },
    (err) => {
      // The attempt is over (submitted elsewhere, 差し戻し).
      if (err instanceof ApiError && err.status === 409) setNoAttempt(true);
    },
  );
  const corrected = correctedTasks(seenStatements, statementVersions);

  // Announce countdown milestones (5 min, 1 min, time-up) once per threshold
  // rather than every second.
  useOnChange(attemptId, () => setTimerAlert(''));
  useEffect(() => {
    announcedMilestoneRef.current = 'none';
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
  // read-only, so this is exactly the code at the deadline); without it the
  // last few seconds of typing (not yet autosaved) would be lost.
  const timeUpHandledRef = useRef(false);
  useEffect(() => {
    if (!timeUp || !examId || loading || !task || timeUpHandledRef.current) return;
    timeUpHandledRef.current = true;
    void (async () => {
      // A failure is fine here: the attempt may already be settled
      // server-side, and the browser-local backup still holds the code.
      // Never wait longer than one save may take: an earlier save still in
      // flight on a dead connection would otherwise keep the student here.
      const giveUp = <T,>(work: Promise<T>) =>
        Promise.race([
          work,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), DRAFT_SAVE_TIMEOUT_MS)),
        ]);
      const known = serverDeadlineRef.current;
      await giveUp(autosave.saveNow());
      // Not chosen in time: the server's draft is graded, and this screen's
      // code stays in the browser for a 申告 from the result page.
      if (conflictRef.current && backupKey) writeBackup(backupKey, code);
      // Extended just now, without a save that would have told us?
      const state = await giveUp(getStudentExam(examId).catch(() => null));
      if (state?.attempt) applyDeadline(state.attempt.deadline, state.serverNow);
      if (serverDeadlineRef.current !== known && state?.attempt) {
        timeUpHandledRef.current = false;
        if (deviceDeadline(state.attempt.deadline, state.serverNow) > Date.now()) return;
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

  async function handleRun() {
    if (!task) return;
    taskLayout.showPanel('right');
    setError(null);
    // Every language runs in the browser here, Java on Demitasse; the server
    // compares the outcomes with the (hidden) expected outputs.
    const report = await run.start(task.language, (ctx) =>
      runInBrowser(ctx, task.language, code, task.testCases, async ({ outcomes }) => {
        const { verdict } = await runTask(task.id, { compileFailed: false, outcomes });
        return verdict;
      }),
    );
    if (!report) return;
    recordLastRun(task.id, report.verdict.overallStatus);
    onRun(report.verdict.overallStatus);
  }

  function recordLastRun(id: string, status: JudgeVerdict['overallStatus']) {
    if (!attemptId) return;
    setLastRuns((prev) => {
      const next = { ...prev, [id]: status };
      writeLastRuns(attemptId, next);
      return next;
    });
  }

  // Moves within the exam save first and stay put if the save fails, so a
  // move never drops typed code.
  async function saveThenGo(path: string) {
    setLeaving(true);
    setError(null);
    const saved = await autosave.saveNow();
    setLeaving(false);
    if (!saved) {
      if (conflictRef.current) return; // the dialog asks
      setError('下書きの保存に失敗したため移動を中止しました。通信状況を確認して、もう一度お試しください。');
      return;
    }
    navigate(path);
  }

  function goToTask(targetId: string) {
    if (!examId || targetId === task?.id) return;
    void saveThenGo(`/student/exams/${examId}/tasks/${targetId}`);
  }

  function goToReview() {
    if (!examId) return;
    void saveThenGo(`/student/exams/${examId}/finished`);
  }

  // Drawer navigation / logout mid-exam: save the draft first, same as
  // goToReview, so leaving through the menu never drops typed code.
  async function saveDraftBeforeLeaving(): Promise<boolean> {
    if (await autosave.saveNow()) return true;
    if (conflictRef.current) return false;
    setError('下書きの保存に失敗したため移動を中止しました。');
    return false;
  }

  // Autosave runs in the background and never blocks running the code; a run
  // never blocks moving on or submitting (it is stopped).
  const busy = run.running || customRunning;
  // Ctrl/Cmd+Enter in the editor triggers a preview run. Registered once on
  // mount, so it calls through this ref to always see the latest state.
  const runActionRef = useLatestRef(() => {
    if (busy || timeUp || !task || !RUNNABLE_LANGUAGES.includes(task.language)) return;
    void handleRun();
  });
  const handleCmdEnter = useCallback(() => runActionRef.current(), [runActionRef]);

  if (loading || noAttempt) {
    return <PageSkeleton />;
  }

  if (!task) {
    return (
      <TaskLoadError
        message={error ?? '問題が見つかりません。'}
        backTo="/student/exams"
        backLabel="試験一覧に戻る"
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
  const tryInCustomRunner = ({ input, files }: StudentTestCase) => {
    setCustomInput(input);
    setCustomFiles(files);
    setCustomFocusSignal((n) => n + 1);
  };

  const remainingMs = deadline !== null ? deadline - now : null;
  const draftedCount = examTasks.filter((t) => draftedTaskIds.includes(t.id)).length;
  // 次の問題へ / 提出前の確認へ: the task after this one in exam order, else
  // the review page.
  const orderedTasks = [...examTasks].sort((a, b) => a.order - b.order);
  const nextTask = orderedTasks[orderedTasks.findIndex((t) => t.id === task.id) + 1] ?? null;
  const moveDisabled = leaving || timeUp;
  const moveLabel = leaving ? '保存中...' : nextTask ? '次の問題へ →' : '提出前の確認へ →';
  const moveTitle = nextTask
    ? `下書きを保存して、問題 ${nextTask.order + 1}: ${nextTask.title} へ移動します`
    : '下書きを保存して、提出前の確認画面へ移動します';
  const handleMove = () => (nextTask ? goToTask(nextTask.id) : goToReview());

  return (
    <div className="task-page">
      <header className="task-header">
        <a
          href="#main-content"
          className="skip-link"
        >
          本文へスキップ
        </a>
        <div className="task-header__row">
          <h1 className="task-header__title text-sm font-bold text-accent">
            問題 {task.order + 1}: {task.title}（{task.points}点）
          </h1>
          <div className="task-header__controls">
            {remainingMs !== null && <RemainingTime remainingMs={timeUp ? 0 : remainingMs} />}
            <div className="border-l border-default pl-3">
              <button
                onClick={goToReview}
                disabled={leaving}
                className="btn btn--highlight"
              >
                試験を提出する
              </button>
            </div>
            <div className="border-l border-default pl-3">
              <UserDrawer beforeNavigate={saveDraftBeforeLeaving} />
            </div>
          </div>
        </div>

        {examTasks.length > 1 && (
          <nav className="task-header__tasks flex flex-wrap items-center gap-1.5" aria-label="問題一覧">
            {examTasks.map((t) => {
              const isCurrent = t.id === task.id;
              const isDrafted = draftedTaskIds.includes(t.id);
              const lastRun = lastRuns[t.id];
              const isCorrected = !isCurrent && corrected.includes(t.id);
              const lastRunLabel = `${lastRun ? `（最後の実行: ${statusName(lastRun)}）` : ''}${isCorrected ? '（先生が修正しました）' : ''}`;
              return (
                <button
                  key={t.id}
                  onClick={() => goToTask(t.id)}
                  disabled={leaving || isCurrent}
                  aria-current={isCurrent ? 'page' : undefined}
                  aria-label={`問題 ${t.order + 1}${isDrafted ? '（下書き保存済み）' : ''}${lastRunLabel}`}
                  title={`問題 ${t.order + 1}: ${t.title}${isDrafted ? '（下書き保存済み）' : ''}${lastRunLabel}`}
                  className={`rounded px-2 py-0.5 text-xs font-bold disabled:cursor-default ${
                    isCurrent
                      ? 'bg-accent text-on-accent'
                      : isDrafted
                        ? 'bg-success-soft text-success hover:bg-success-tint'
                        : 'border border-default text-muted hover:bg-raised'
                  }`}
                >
                  {isDrafted && <span aria-hidden="true">✎ </span>}問題 {t.order + 1}
                  {isCorrected && (
                    <span aria-hidden="true" className="ml-1 text-warning">
                      修正あり
                    </span>
                  )}
                  {lastRun && (
                    <span
                      aria-hidden="true"
                      className={`ml-1 ${
                        isCurrent ? '' : lastRun === 'AC' ? 'text-success' : 'text-danger'
                      }`}
                    >
                      {lastRun === 'AC' ? '✓' : '✗'}
                    </span>
                  )}
                </button>
              );
            })}
            <span className="ml-1 text-xs text-muted">
              下書き {draftedCount}/{examTasks.length}
            </span>
            <span className="text-xs text-muted">（✎ 下書き保存済み ／ ✓・✗ 最後の実行結果）</span>
          </nav>
        )}
      </header>

      {backup.pending && (
        <RestoreBackupBanner
          backup={backup.pending}
          savedLabel="保存されている下書き"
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
      {timerAlert && !timeUp && (
        <p key={timerAlert} aria-hidden="true" className="timer-toast">
          ⚠ {timerAlert}
        </p>
      )}

      {attemptId && <ExamNotices key={attemptId} attemptId={attemptId} notices={notices} />}

      {liveChanges.length > 0 && !timeUp && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-accent bg-accent-soft px-4 py-2 text-sm"
        >
          <span className="flex-1 font-bold">
            {liveChanges.includes('deadline') && '先生が試験時間を変更しました。残り時間を更新しました。'}
            {liveChanges.includes('task') &&
              '先生がこの問題を修正しました。問題文とサンプルは最新の内容です（あなたのコードはそのままです）。'}
          </span>
          <button type="button" onClick={() => setLiveChanges([])} className="btn btn--outline btn--sm">
            閉じる
          </button>
        </div>
      )}

      {timeUp && (
        <div
          role="alert"
          className="border-b border-default bg-danger px-4 py-2 text-center text-sm font-bold text-on-accent"
        >
          試験時間が終了しました。編集中のコードを保存して、提出画面に移動します...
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
                  disabled={busy || timeUp}
                  className="btn btn--outline btn--xs text-xs font-normal"
                >
                  初期コードに戻す
                </button>
              )}
              <span className="hidden text-xs text-muted lg:inline">Ctrl / ⌘ + Enter で実行</span>
              {!taskLayout.panels.right && (
                // The results column holds 次の問題へ; keep it reachable
                // while that column is hidden.
                <button
                  type="button"
                  onClick={handleMove}
                  disabled={moveDisabled}
                  title={moveTitle}
                  className="btn btn--outline btn--xs text-xs"
                >
                  {moveLabel}
                </button>
              )}
              <TaskColumnToggles panels={taskLayout.panels} onToggle={taskLayout.togglePanel} />
            </div>
          </div>
          {/* The results column says these; not while it is hidden. */}
          {!taskLayout.panels.right && (autosave.status === 'error' || error) && (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              {autosave.status === 'error' && <DraftSaveFailure autosave={autosave} />}
              {error && (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              )}
            </div>
          )}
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
              run={run}
              onRun={() => void handleRun()}
              disabled={busy || timeUp || !languageRunnable}
            />
            <button
              onClick={handleMove}
              disabled={moveDisabled}
              title={moveTitle}
              className="btn btn--outline btn--lg flex-1 text-sm px-3"
            >
              {moveLabel}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm" role="status" aria-live="polite" aria-atomic="true">
            {autosave.status === 'saving' ? (
              <span className="text-muted">下書きを保存中...</span>
            ) : autosave.status === 'pending' ? (
              <span className="text-muted">● 未保存の変更があります（まもなく自動保存）</span>
            ) : autosave.status === 'error' ? (
              <DraftSaveFailure autosave={autosave} />
            ) : draftedTaskIds.includes(task.id) ? (
              <span className="text-success">✓ 下書きを保存しました</span>
            ) : (
              <span className="text-muted">編集すると下書きが自動で保存されます</span>
            )}
          </div>

          <p className="well p-2 text-xs text-muted">
            解答は編集を止めて数秒後に、下書きとして自動で保存されます（採点はされません）。すべての解答を確認したら、右上の「試験を提出する」から最終提出してください（提出後は再提出できません）。この画面を開いたまま制限時間になると、編集中のコードを保存してから自動で提出します。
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
              disabled={run.running || leaving || timeUp}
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
            note={task.language === 'JAVA' ? JAVA_BROWSER_RUN_NOTE : undefined}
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
        </div>
      </main>

      <DraftConflictDialog
        open={inConflict && !timeUp}
        mine={code}
        theirs={conflict?.code ?? ''}
        theirsSavedAt={conflict?.updatedAt ?? ''}
        onKeepMine={() => resolveConflict(true)}
        onUseTheirs={() => resolveConflict(false)}
      />

      <ConfirmDialog
        open={confirmReset}
        title="初期コードに戻す"
        message="いまのコードを消して、この問題の初期コードに戻します。戻したコードも下書きとして自動で保存されます。"
        confirmLabel="初期コードに戻す"
        onConfirm={() => {
          setConfirmReset(false);
          setCode(starterCode);
          run.clearMarkers();
        }}
        onCancel={() => setConfirmReset(false)}
      />
    </div>
  );
}
