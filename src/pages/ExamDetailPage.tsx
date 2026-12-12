import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { useNavigate, useParams } from '../lib/routerContext';
import {
  deleteExam,
  exportExam,
  getExam,
  getPublishCheck,
  getVerificationBundle,
  updateExam,
  type PublishIssue,
} from '../api/exams';
import { checkSolution, createTask, duplicateTask, updateTask } from '../api/tasks';
import { listCourses } from '../api/courses';
import { ApiError } from '../api/client';
import { ALL_LANGUAGES, isServerExec, LANGUAGE_LABEL } from '../lib/language';
import { compareOutput } from '../lib/compareOutput';
import { runClientSide } from '../runner/clientRunner';
import type { ExamDetail, ExamMode, ExamStatus, Language } from '../types/exam';
import type { CourseSummary } from '../types/course';
import { BackHeader } from '../components/BackHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TaskBankPicker } from '../components/TaskBankPicker';
import { PageSkeleton } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { HelpPopover } from '../components/HelpPopover';
import { EXAM_MODE_HELP_TEXT } from '../lib/examModeHelp';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { datetimeLocalToIso, toDatetimeLocalValue } from '../lib/datetime';
import { changedOrders, moveItem } from '../lib/reorder';

type BatchVerifyStatus = 'AC' | 'WA' | 'CE' | 'NO_SOLUTION' | 'NO_TESTS' | 'ERROR';

interface BatchVerifyRow {
  taskId: string;
  order: number;
  title: string;
  language: Language;
  status: BatchVerifyStatus;
  passed: number;
  total: number;
  maxTimeMs: number | null;
  detail?: string;
}

const VERIFY_STATUS_META: Record<BatchVerifyStatus, { label: string; cls: string }> = {
  AC: { label: 'AC', cls: 'text-mp-green' },
  WA: { label: 'WA', cls: 'text-mp-red' },
  CE: { label: 'CE', cls: 'text-mp-red' },
  NO_SOLUTION: { label: '解答例未登録', cls: 'text-mp-yellow' },
  NO_TESTS: { label: 'テストケース未登録', cls: 'text-mp-muted' },
  ERROR: { label: 'エラー', cls: 'text-mp-red' },
};

// The exam fields the metadata form persists — used to detect unsaved edits.
function examFormKey(e: ExamDetail): string {
  return JSON.stringify({
    title: e.title,
    description: e.description,
    mode: e.mode,
    timeLimitMinutes: e.timeLimitMinutes,
    maxAttempts: e.maxAttempts,
    opensAt: e.opensAt,
    closesAt: e.closesAt,
    courseId: e.courseId,
    defaultLanguage: e.defaultLanguage,
    status: e.status,
  });
}

export function ExamDetailPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [publishIssues, setPublishIssues] = useState<PublishIssue[] | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState<{
    current: number;
    total: number;
    title: string;
  } | null>(null);
  const [verifyRows, setVerifyRows] = useState<BatchVerifyRow[] | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const savedSnapshotRef = useRef('');

  function refreshPublishCheck(id: string) {
    getPublishCheck(id)
      .then(({ issues }) => setPublishIssues(issues))
      .catch(() => setPublishIssues(null));
  }

  useEffect(() => {
    listCourses()
      .then(({ courses }) => setCourses(courses))
      .catch(() => setCourses([]));
  }, []);

  async function load() {
    if (!examId) return;
    setLoading(true);
    try {
      const { exam } = await getExam(examId);
      setExam(exam);
      savedSnapshotRef.current = examFormKey(exam);
      refreshPublishCheck(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);

  // Same fetch as `load()`, but without the `loading` flip — used to refresh
  // the task list after a bank picker action (add / import) without
  // replacing the whole page with <PageSkeleton /> (which would unmount the
  // still-open picker modal along with it, discarding its in-progress
  // search).
  async function reloadTasksQuietly() {
    if (!examId) return;
    try {
      const { exam } = await getExam(examId);
      setExam(exam);
      refreshPublishCheck(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。');
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!exam) return;
    setSaving(true);
    setError(null);
    try {
      const { exam: updated } = await updateExam(exam.id, {
        title: exam.title,
        description: exam.description,
        mode: exam.mode,
        timeLimitMinutes: exam.mode === 'PRACTICE' ? null : exam.timeLimitMinutes,
        maxAttempts: exam.mode === 'PRACTICE' ? null : exam.maxAttempts,
        opensAt: exam.mode === 'PRACTICE' ? null : exam.opensAt,
        closesAt: exam.mode === 'PRACTICE' ? null : exam.closesAt,
        courseId: exam.courseId,
        defaultLanguage: exam.defaultLanguage,
        status: exam.status,
      });
      setExam((prev) => {
        const next = prev ? { ...prev, ...updated } : prev;
        if (next) savedSnapshotRef.current = examFormKey(next);
        return next;
      });
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
      refreshPublishCheck(exam.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!exam) return;
    await deleteExam(exam.id);
    navigate('/teacher');
  }

  async function handleExportExam() {
    if (!exam || exporting) return;
    setExporting(true);
    setError(null);
    try {
      await exportExam(exam.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験のエクスポートに失敗しました。');
    } finally {
      setExporting(false);
    }
  }

  async function handleAddTask() {
    if (!exam) return;
    const nextOrder = exam.tasks.length;
    const { task } = await createTask(exam.id, {
      order: nextOrder,
      title: `問題${nextOrder + 1}`,
    });
    navigate(`/teacher/exams/${exam.id}/tasks/${task.id}`);
  }

  async function handleDuplicateTask(taskId: string) {
    setDuplicatingId(taskId);
    setError(null);
    try {
      await duplicateTask(taskId);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の複製に失敗しました。');
    } finally {
      setDuplicatingId(null);
    }
  }

  // Reorders the task list (drag-and-drop or the ▲▼ buttons both call this).
  // Updates the on-screen order immediately, then persists only the rows
  // whose position actually changed — one PATCH each, in parallel. On
  // failure, reload from the server rather than leaving the list showing an
  // order that didn't actually save.
  async function reorderTasks(from: number, to: number) {
    if (!exam) return;
    const reordered = moveItem(exam.tasks, from, to);
    if (reordered === exam.tasks) return;
    setExam({ ...exam, tasks: reordered.map((t, i) => ({ ...t, order: i })) });
    setReorderError(null);
    try {
      await Promise.all(
        changedOrders(reordered).map(({ item, order }) => updateTask(item.id, { order })),
      );
    } catch (err) {
      setReorderError(err instanceof ApiError ? err.message : '並び替えの保存に失敗しました。');
      await load();
    }
  }

  async function handleVerifyAllSolutions() {
    if (!exam || verifyingAll) return;
    setVerifyingAll(true);
    setVerifyError(null);
    setVerifyRows([]);
    setVerifyProgress(null);
    try {
      const { tasks } = await getVerificationBundle(exam.id);
      for (const [idx, task] of tasks.entries()) {
        setVerifyProgress({ current: idx + 1, total: tasks.length, title: task.title });
        if (task.solutionCode === null || task.solutionCode.trim() === '') {
          setVerifyRows((prev) => [
            ...(prev ?? []),
            {
              taskId: task.id,
              order: task.order,
              title: task.title,
              language: task.language,
              status: 'NO_SOLUTION',
              passed: 0,
              total: task.testCases.length,
              maxTimeMs: null,
            },
          ]);
          continue;
        }
        if (task.testCases.length === 0) {
          setVerifyRows((prev) => [
            ...(prev ?? []),
            {
              taskId: task.id,
              order: task.order,
              title: task.title,
              language: task.language,
              status: 'NO_TESTS',
              passed: 0,
              total: 0,
              maxTimeMs: null,
            },
          ]);
          continue;
        }
        try {
          const run = isServerExec(task.language)
            ? await checkSolution(task.id, task.solutionCode)
            : await runClientSide(
                task.language,
                task.solutionCode,
                task.testCases.map((tc) => ({ id: tc.id, input: tc.input })),
                () => {},
              );
          if (run.compileFailed) {
            setVerifyRows((prev) => [
              ...(prev ?? []),
              {
                taskId: task.id,
                order: task.order,
                title: task.title,
                language: task.language,
                status: 'CE',
                passed: 0,
                total: task.testCases.length,
                maxTimeMs: null,
                detail: run.compileStderr || 'コンパイル／構文エラー',
              },
            ]);
            continue;
          }
          let passed = 0;
          let maxTimeMs: number | null = null;
          for (const tc of task.testCases) {
            const outcome = run.outcomes.find((o) => o.testCaseId === tc.id);
            if (outcome && typeof outcome.timeMs === 'number') {
              maxTimeMs = maxTimeMs === null ? outcome.timeMs : Math.max(maxTimeMs, outcome.timeMs);
            }
            if (
              outcome &&
              outcome.stage === 'success' &&
              compareOutput(tc.expectedOutput, outcome.stdout, {
                mode: task.comparisonMode,
                floatTolerance: task.floatTolerance,
              })
            ) {
              passed += 1;
            }
          }
          setVerifyRows((prev) => [
            ...(prev ?? []),
            {
              taskId: task.id,
              order: task.order,
              title: task.title,
              language: task.language,
              status: passed === task.testCases.length ? 'AC' : 'WA',
              passed,
              total: task.testCases.length,
              maxTimeMs,
            },
          ]);
        } catch (err) {
          setVerifyRows((prev) => [
            ...(prev ?? []),
            {
              taskId: task.id,
              order: task.order,
              title: task.title,
              language: task.language,
              status: 'ERROR',
              passed: 0,
              total: task.testCases.length,
              maxTimeMs: null,
              detail: err instanceof ApiError ? err.message : '検証の実行に失敗しました。',
            },
          ]);
        }
      }
    } catch (err) {
      setVerifyError(err instanceof ApiError ? err.message : '検証データの取得に失敗しました。');
    } finally {
      setVerifyingAll(false);
      setVerifyProgress(null);
    }
  }

  const dirty = exam ? examFormKey(exam) !== savedSnapshotRef.current : false;
  useUnsavedGuard(dirty);

  if (loading) {
    return <PageSkeleton />;
  }

  if (!exam) {
    return (
      <main id="main-content" tabIndex={-1} className="min-h-screen bg-mp-bg p-6 text-mp-red outline-none">
        <p role="alert">{error ?? '試験が見つかりません。'}</p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <BackHeader
        to="/teacher"
        label="試験一覧に戻る"
        beforeNavigate={confirmLeaveIfDirty(dirty)}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <h1 className="mb-4 text-xl font-bold text-mp-cyan">{exam.title || '試験詳細'}</h1>

        <form
          onSubmit={handleSave}
          className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4"
        >
        <label className="mb-1 block text-sm text-mp-muted" htmlFor="title">
          タイトル
        </label>
        <input
          id="title"
          className="mb-3 w-full rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
          value={exam.title}
          onChange={(e) => setExam({ ...exam, title: e.target.value })}
          required
        />

        <label className="mb-1 block text-sm text-mp-muted" htmlFor="description">
          説明
        </label>
        <textarea
          id="description"
          rows={2}
          className="mb-3 w-full rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
          value={exam.description ?? ''}
          onChange={(e) => setExam({ ...exam, description: e.target.value })}
        />

        <div className="mb-3 flex flex-wrap gap-4">
          <div>
            <label className="mb-1 flex items-center text-sm text-mp-muted" htmlFor="exam-mode">
              モード
              <HelpPopover text={EXAM_MODE_HELP_TEXT} />
            </label>
            <select
              id="exam-mode"
              className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
              value={exam.mode}
              onChange={(e) => setExam({ ...exam, mode: e.target.value as ExamMode })}
            >
              <option value="EXAM">試験（時間制限あり）</option>
              <option value="PRACTICE">演習（時間制限なし・何度でも挑戦可）</option>
            </select>
          </div>
          {exam.mode === 'EXAM' && (
            <>
              <div>
                <label className="mb-1 block text-sm text-mp-muted" htmlFor="time-limit">
                  制限時間（分）
                </label>
                <input
                  id="time-limit"
                  type="number"
                  min={1}
                  className="w-32 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
                  value={exam.timeLimitMinutes ?? 60}
                  onChange={(e) => setExam({ ...exam, timeLimitMinutes: Number(e.target.value) })}
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-sm text-mp-muted" htmlFor="max-attempts">
                  受験可能回数
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="max-attempts"
                    type="number"
                    min={1}
                    disabled={exam.maxAttempts === null}
                    className="w-20 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg disabled:opacity-50"
                    value={exam.maxAttempts ?? 1}
                    onChange={(e) =>
                      setExam({ ...exam, maxAttempts: Math.max(1, Number(e.target.value)) })
                    }
                  />
                  <label className="flex items-center gap-1 text-sm text-mp-muted">
                    <input
                      type="checkbox"
                      checked={exam.maxAttempts === null}
                      onChange={(e) =>
                        setExam({ ...exam, maxAttempts: e.target.checked ? null : 1 })
                      }
                    />
                    無制限
                  </label>
                </div>
              </div>
            </>
          )}
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="status">
              公開ステータス
            </label>
            <select
              id="status"
              className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
              value={exam.status}
              onChange={(e) => setExam({ ...exam, status: e.target.value as ExamStatus })}
            >
              <option value="DRAFT">非公開</option>
              <option value="PUBLISHED">公開中</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-default-language">
              既定の解答言語
            </label>
            <select
              id="exam-default-language"
              className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
              value={exam.defaultLanguage}
              onChange={(e) =>
                setExam({ ...exam, defaultLanguage: e.target.value as Language })
              }
            >
              {ALL_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {LANGUAGE_LABEL[lang]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="mb-3 text-xs text-mp-muted">
          {exam.mode === 'EXAM' &&
            '複数回受験できる場合、最後に提出した回の点数が成績になります。各回とも制限時間は受験開始からのカウントダウンです。'}
          新しく追加する問題は既定の解答言語で作成されます（既存の問題の言語には影響しません。問題ごとに個別に変更できます）。
        </p>

        <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-course">
          クラス（任意）
        </label>
        <select
          id="exam-course"
          className="mb-3 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
          value={exam.courseId ?? ''}
          onChange={(e) => setExam({ ...exam, courseId: e.target.value || null })}
        >
          <option value="">（クラスなし・全生徒に公開）</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.term ? `（${c.term}）` : ''}
            </option>
          ))}
        </select>

        {exam.mode === 'EXAM' && (
          <>
            <div className="mb-3 flex flex-wrap gap-4">
              <div>
                <label className="mb-1 block text-sm text-mp-muted" htmlFor="opens-at">
                  公開開始日時（任意）
                </label>
                <input
                  id="opens-at"
                  type="datetime-local"
                  className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
                  value={toDatetimeLocalValue(exam.opensAt)}
                  onChange={(e) =>
                    setExam({ ...exam, opensAt: datetimeLocalToIso(e.target.value) })
                  }
                />
              </div>
              <div>
                <label className="mb-1 block text-sm text-mp-muted" htmlFor="closes-at">
                  受付終了日時（任意）
                </label>
                <input
                  id="closes-at"
                  type="datetime-local"
                  className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
                  value={toDatetimeLocalValue(exam.closesAt)}
                  onChange={(e) =>
                    setExam({ ...exam, closesAt: datetimeLocalToIso(e.target.value) })
                  }
                />
              </div>
            </div>
            <p className="mb-3 text-xs text-mp-muted">
              公開開始前は一覧に表示されても受験を開始できません。受付終了後は新しい受験を開始できず、受験中の回は終了時刻で自動提出されます。
            </p>
          </>
        )}

        {error && <p className="mb-3 text-sm text-mp-red">{error}</p>}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {dirty ? (
              <span className="text-xs font-bold text-mp-orange">● 未保存の変更があります</span>
            ) : savedFlash ? (
              <span className="text-xs font-bold text-mp-green">保存しました</span>
            ) : null}
            <button
              type="submit"
              disabled={saving || !dirty}
              className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportExam()}
              disabled={exporting}
              className="rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover disabled:opacity-50"
            >
              {exporting ? 'エクスポート中...' : '試験をJSONエクスポート'}
            </button>
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
              className="rounded border border-mp-red/50 px-3 py-1.5 text-sm text-mp-red hover:bg-mp-red hover:text-mp-btn-fg"
            >
              試験を削除
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="試験を削除"
        message={`「${exam.title}」を削除します。この操作は取り消せません。よろしいですか？`}
        confirmLabel="削除する"
        onConfirm={() => {
          setDeleteConfirmOpen(false);
          void handleDelete();
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      {publishIssues !== null && (
        <div className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-3 text-sm">
          <p className="mb-1 font-bold text-mp-muted">公開前チェック</p>
          {publishIssues.length === 0 ? (
            <p className="text-mp-green">✓ 問題は見つかりませんでした。</p>
          ) : (
            <ul className="space-y-1">
              {publishIssues.map((issue, i) => (
                <li
                  key={i}
                  className={issue.level === 'error' ? 'text-mp-red' : 'text-mp-yellow'}
                >
                  {issue.level === 'error' ? '⚠ ' : '△ '}
                  {issue.message}
                  {issue.taskId && (
                    <Link
                      to={`/teacher/exams/${exam.id}/tasks/${issue.taskId}`}
                      className="ml-2 text-xs font-semibold text-mp-cyan underline hover:opacity-80"
                    >
                      編集する
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          {publishIssues.some((i) => i.level === 'error') && (
            <p className="mt-1 text-xs text-mp-muted">
              エラーがある状態でも公開はできますが、生徒が正しく受験できない可能性があります。
            </p>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-bold">問題一覧</h2>
          <span className="text-sm font-semibold text-mp-muted">
            合計 {exam.tasks.reduce((sum, t) => sum + t.points, 0)} 点
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {exam.tasks.length > 0 && (
            <button
              type="button"
              onClick={() => void handleVerifyAllSolutions()}
              disabled={verifyingAll}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover disabled:opacity-50"
            >
              {verifyingAll ? '一括検証中...' : '全問題の解答例を一括検証'}
            </button>
          )}
          {exam.mode === 'EXAM' && (
            <Link
              to={`/teacher/exams/${exam.id}/results`}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
            >
              成績を見る
            </Link>
          )}
          {exam.mode === 'PRACTICE' && (
            <Link
              to={`/teacher/exams/${exam.id}/practice-stats`}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
            >
              演習の状況を見る
            </Link>
          )}
          {exam.tasks.length > 0 && (
            <Link
              to={`/teacher/exams/${exam.id}/print`}
              className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
            >
              印刷用
            </Link>
          )}
          <button
            onClick={() => setBankPickerOpen(true)}
            className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
          >
            問題バンクから追加
          </button>
          <button
            onClick={handleAddTask}
            className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
          >
            + 問題を追加
          </button>
        </div>
      </div>

      {(verifyRows !== null || verifyError || verifyingAll) && (
        <div className="mb-4 rounded-lg border border-mp-border bg-mp-surface p-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-bold text-mp-muted">
              全問題の解答例検証結果
              {verifyProgress && (
                <span className="ml-2 text-xs font-normal text-mp-cyan">
                  ({verifyProgress.current} / {verifyProgress.total}：{verifyProgress.title} を検証中...)
                </span>
              )}
            </p>
            {!verifyingAll && (
              <button
                type="button"
                onClick={() => {
                  setVerifyRows(null);
                  setVerifyError(null);
                }}
                className="text-xs font-semibold text-mp-cyan hover:underline"
              >
                閉じる
              </button>
            )}
          </div>
          {verifyError && <p className="mb-2 text-xs text-mp-red">{verifyError}</p>}
          {verifyRows && verifyRows.length > 0 && (
            <>
              {!verifyingAll && (
                <p className="mb-2 text-xs text-mp-muted">
                  AC: {verifyRows.filter((r) => r.status === 'AC').length} 問 / 不一致・エラー:{' '}
                  {verifyRows.filter((r) => r.status === 'WA' || r.status === 'CE' || r.status === 'ERROR').length}{' '}
                  問 / 未登録:{' '}
                  {verifyRows.filter((r) => r.status === 'NO_SOLUTION' || r.status === 'NO_TESTS').length} 問
                </p>
              )}
              <ul className="divide-y divide-mp-border rounded border border-mp-border bg-mp-bg">
                {verifyRows.map((r) => {
                  const meta = VERIFY_STATUS_META[r.status];
                  return (
                    <li key={r.taskId} className="px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/teacher/exams/${exam.id}/tasks/${r.taskId}`}
                            className="font-semibold text-mp-cyan hover:underline"
                          >
                            {r.order + 1}. {r.title}
                          </Link>
                          <span className="rounded border border-mp-border px-1.5 py-0.5 text-[11px] text-mp-muted">
                            {LANGUAGE_LABEL[r.language]}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          {r.total > 0 && r.status !== 'NO_SOLUTION' && (
                            <span className="font-mono text-mp-muted">
                              {r.passed} / {r.total} 通過
                            </span>
                          )}
                          {r.maxTimeMs !== null && (
                            <span className="font-mono text-mp-muted">最大 {r.maxTimeMs} ms</span>
                          )}
                          <span className={`font-bold ${meta.cls}`}>{meta.label}</span>
                        </div>
                      </div>
                      {r.detail && (
                        <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-mp-surface p-2 text-[11px] text-mp-red">
                          {r.detail}
                        </pre>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      {exam.tasks.length === 0 ? (
        <EmptyState
          message="まだ問題が登録されていません。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => setBankPickerOpen(true)}
                className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
              >
                問題バンクから追加
              </button>
              <button
                onClick={handleAddTask}
                className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
              >
                + 問題を追加
              </button>
            </div>
          }
        />
      ) : (
        <>
          {reorderError && <p className="mb-2 text-sm text-mp-red">{reorderError}</p>}
          <ul className="divide-y divide-mp-border rounded-lg border border-mp-border bg-mp-surface">
            {exam.tasks.map((task, i) => (
              <li
                key={task.id}
                draggable
                onDragStart={() => setDragIndex(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null) reorderTasks(dragIndex, i);
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`flex items-center gap-2 px-4 py-3 hover:bg-mp-surface-hover ${
                  dragIndex === i ? 'opacity-50' : ''
                }`}
              >
                <span
                  aria-hidden="true"
                  className="shrink-0 cursor-grab select-none text-mp-muted active:cursor-grabbing"
                  title="ドラッグして並び替え"
                >
                  ⠿
                </span>
                <div className="flex shrink-0 flex-col">
                  <button
                    type="button"
                    onClick={() => reorderTasks(i, i - 1)}
                    disabled={i === 0}
                    aria-label={`問題 ${task.order + 1}「${task.title}」を上に移動`}
                    className="inline-flex min-h-6 min-w-6 items-center justify-center leading-none text-mp-muted hover:text-mp-fg disabled:opacity-30"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => reorderTasks(i, i + 1)}
                    disabled={i === exam.tasks.length - 1}
                    aria-label={`問題 ${task.order + 1}「${task.title}」を下に移動`}
                    className="inline-flex min-h-6 min-w-6 items-center justify-center leading-none text-mp-muted hover:text-mp-fg disabled:opacity-30"
                  >
                    ▼
                  </button>
                </div>
                <Link
                  to={`/teacher/exams/${exam.id}/tasks/${task.id}`}
                  className="flex flex-1 flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {task.order + 1}. {task.title}
                    </span>
                    <span className="rounded border border-mp-border bg-mp-bg px-1.5 py-0.5 text-xs text-mp-muted">
                      {LANGUAGE_LABEL[task.language]}
                    </span>
                    <span className="text-xs text-mp-muted">
                      テスト {task._count.testCases} 件
                    </span>
                    {task._count.solutions > 0 ? (
                      <span className="rounded bg-mp-green/10 px-1.5 py-0.5 text-xs font-semibold text-mp-green">
                        解答例あり
                      </span>
                    ) : (
                      <span className="rounded border border-mp-border px-1.5 py-0.5 text-xs text-mp-muted">
                        解答例なし
                      </span>
                    )}
                  </div>
                  <span className="text-sm text-mp-muted">{task.points}点</span>
                </Link>
                <button
                  onClick={() => handleDuplicateTask(task.id)}
                  disabled={duplicatingId === task.id}
                  className="shrink-0 rounded border border-mp-border bg-mp-surface px-2 py-1 text-xs font-bold hover:bg-mp-surface-hover disabled:opacity-50"
                >
                  {duplicatingId === task.id ? '複製中...' : '複製'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {bankPickerOpen && (
        <TaskBankPicker
          examId={exam.id}
          onClose={() => setBankPickerOpen(false)}
          onAdded={() => void reloadTasksQuietly()}
        />
      )}
      </main>
    </div>
  );
}
