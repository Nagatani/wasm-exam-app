import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '../lib/router';
import { useNavigate, useParams } from '../lib/routerContext';
import {
  deleteExam,
  exportExam,
  getExam,
  getPublishCheck,
  updateExam,
  type PublishIssue,
} from '../api/exams';
import { createTask, duplicateTask, updateTask } from '../api/tasks';
import { listCourses } from '../api/courses';
import { ApiError } from '../api/client';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../lib/language';
import type { ExamDetail, ExamMode, ExamStatus, Language } from '../types/exam';
import type { CourseSummary } from '../types/course';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
import { NumberInput } from '../components/NumberInput';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TaskBankPicker } from '../components/TaskBankPicker';
import { PageSkeleton } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { HelpPopover } from '../components/HelpPopover';
import { EXAM_MODE_HELP_TEXT } from '../lib/examModeHelp';
import { confirmLeaveIfDirty, guardLeaveClick, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { datetimeLocalToIso, toDatetimeLocalValue } from '../lib/datetime';
import { changedOrders, moveItem } from '../lib/reorder';
import { useBatchVerify } from '../hooks/useBatchVerify';
import { BatchVerifyPanel } from '../components/examDetail/BatchVerifyPanel';
import { ExamEditorsPanel } from '../components/examDetail/ExamEditorsPanel';
import { ReadOnlyNotice } from '../components/ReadOnlyNotice';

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
  const examRef = useRef(exam);
  examRef.current = exam;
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
  const savedSnapshotRef = useRef('');
  const [addingTask, setAddingTask] = useState(false);
  const reorderingRef = useRef(false);
  const batchVerify = useBatchVerify();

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
  // Only the task list is taken from the response: the metadata form may
  // hold unsaved edits.
  async function reloadTasksQuietly() {
    if (!examId) return;
    try {
      const { exam: fresh } = await getExam(examId);
      setExam((prev) => (prev ? { ...prev, tasks: fresh.tasks } : fresh));
      refreshPublishCheck(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。');
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!exam) return;
    const sent = exam;
    const sentKey = examFormKey(sent);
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
      savedSnapshotRef.current = examFormKey({ ...sent, ...updated });
      // Edits typed while the save was in flight stay (and stay unsaved).
      const current = examRef.current;
      if (current && examFormKey(current) === sentKey) {
        setExam((prev) => (prev ? { ...prev, ...updated, tasks: prev.tasks } : prev));
      }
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
    setError(null);
    try {
      await deleteExam(exam.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の削除に失敗しました。');
      return;
    }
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
    if (!exam || addingTask) return;
    // Opening the new task leaves this page: ask first, before creating it.
    if (!(await confirmLeaveIfDirty(dirty)())) return;
    setAddingTask(true);
    setError(null);
    try {
      const nextOrder = exam.tasks.length;
      const { task } = await createTask(exam.id, {
        order: nextOrder,
        title: `問題${nextOrder + 1}`,
      });
      navigate(`/teacher/exams/${exam.id}/tasks/${task.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の追加に失敗しました。');
      setAddingTask(false);
    }
  }

  async function handleDuplicateTask(taskId: string) {
    setDuplicatingId(taskId);
    setError(null);
    try {
      await duplicateTask(taskId);
      await reloadTasksQuietly();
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
    // One reorder at a time (see TaskEditorPage's reorderTestCases).
    if (!exam || reorderingRef.current) return;
    const reordered = moveItem(exam.tasks, from, to);
    if (reordered === exam.tasks) return;
    reorderingRef.current = true;
    setExam((prev) => (prev ? { ...prev, tasks: reordered.map((t, i) => ({ ...t, order: i })) } : prev));
    setReorderError(null);
    try {
      await Promise.all(
        changedOrders(reordered).map(({ item, order }) => updateTask(item.id, { order })),
      );
    } catch (err) {
      setReorderError(err instanceof ApiError ? err.message : '並び替えの保存に失敗しました。');
      await reloadTasksQuietly();
    } finally {
      reorderingRef.current = false;
    }
  }
  const dirty = exam ? examFormKey(exam) !== savedSnapshotRef.current : false;
  useUnsavedGuard(dirty);
  const leaveGuard = guardLeaveClick(dirty);
  const readOnly = exam ? !exam.canEdit : false;
  // The header, breadcrumbs and tabs follow the saved exam, not the form's
  // unsaved edits (a mode switch changes the tabs only once saved).
  const saved: Pick<ExamDetail, 'title' | 'mode' | 'status'> | null = savedSnapshotRef.current
    ? JSON.parse(savedSnapshotRef.current)
    : null;

  if (loading) {
    return <PageSkeleton />;
  }

  if (!exam) {
    return (
      <PageError
        message={error ?? '試験が見つかりません。'}
        breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験詳細' }]}
      />
    );
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: saved?.title || '試験詳細' }]}
        beforeNavigate={confirmLeaveIfDirty(dirty)}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <ExamPageHeader
          examId={exam.id}
          title={saved?.title ?? exam.title}
          mode={saved?.mode ?? exam.mode}
          badges={
            (saved?.status ?? exam.status) === 'PUBLISHED' ? (
              <span className="badge badge--success badge--solid">公開中</span>
            ) : (
              <span className="badge badge--neutral">下書き</span>
            )
          }
          beforeNavigate={confirmLeaveIfDirty(dirty)}
        />
        {readOnly && <ReadOnlyNotice createdBy={exam.createdBy} />}

        <form
          onSubmit={handleSave}
          className="card mb-6"
        >
        <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
        <label className="field-label" htmlFor="title">
          タイトル
        </label>
        <input
          id="title"
          className="input mb-3 w-full"
          value={exam.title}
          onChange={(e) => setExam({ ...exam, title: e.target.value })}
          required
        />

        <label className="field-label" htmlFor="description">
          説明
        </label>
        <textarea
          id="description"
          rows={2}
          className="input mb-3 w-full"
          value={exam.description ?? ''}
          onChange={(e) => setExam({ ...exam, description: e.target.value })}
        />

        <div className="mb-3 flex flex-wrap gap-4">
          <div>
            <label className="mb-1 flex items-center text-sm text-muted" htmlFor="exam-mode">
              モード
              <HelpPopover text={EXAM_MODE_HELP_TEXT} />
            </label>
            <select
              id="exam-mode"
              className="input"
              value={exam.mode}
              onChange={(e) => {
                const mode = e.target.value as ExamMode;
                // The time input shows 60 for an empty limit; store it, or an
                // EXAM would be saved without one.
                setExam({
                  ...exam,
                  mode,
                  timeLimitMinutes: mode === 'EXAM' ? (exam.timeLimitMinutes ?? 60) : exam.timeLimitMinutes,
                });
              }}
            >
              <option value="EXAM">試験（時間制限あり）</option>
              <option value="PRACTICE">演習（時間制限なし・何度でも挑戦可）</option>
            </select>
          </div>
          {exam.mode === 'EXAM' && (
            <>
              <div>
                <label className="field-label" htmlFor="time-limit">
                  制限時間（分）
                </label>
                <NumberInput
                  id="time-limit"
                  integer
                  min={1}
                  max={10080}
                  className="well w-32 px-3 py-2 text-default"
                  value={exam.timeLimitMinutes ?? 60}
                  onValueChange={(timeLimitMinutes) => setExam({ ...exam, timeLimitMinutes })}
                  required
                />
              </div>
              <div>
                <label className="field-label" htmlFor="max-attempts">
                  受験可能回数
                </label>
                <div className="flex items-center gap-2">
                  <NumberInput
                    id="max-attempts"
                    integer
                    min={1}
                    max={100}
                    disabled={exam.maxAttempts === null}
                    className="well w-20 px-3 py-2 text-default disabled:opacity-50"
                    value={exam.maxAttempts ?? 1}
                    onValueChange={(maxAttempts) => setExam({ ...exam, maxAttempts })}
                  />
                  <label className="flex items-center gap-1 text-sm text-muted">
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
            <label className="field-label" htmlFor="status">
              公開ステータス
            </label>
            <select
              id="status"
              className="input"
              value={exam.status}
              onChange={(e) => setExam({ ...exam, status: e.target.value as ExamStatus })}
            >
              <option value="DRAFT">非公開</option>
              <option value="PUBLISHED">公開中</option>
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="exam-default-language">
              既定の解答言語
            </label>
            <select
              id="exam-default-language"
              className="input"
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
        <p className="mb-3 text-xs text-muted">
          {exam.mode === 'EXAM' &&
            '複数回受験できる場合、最後に提出した回の点数が成績になります。各回とも制限時間は受験開始からのカウントダウンです。'}
          新しく追加する問題は既定の解答言語で作成されます（既存の問題の言語には影響しません。問題ごとに個別に変更できます）。
        </p>

        <label className="field-label" htmlFor="exam-course">
          クラス（任意）
        </label>
        <select
          id="exam-course"
          className="input mb-3"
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
                <label className="field-label" htmlFor="opens-at">
                  公開開始日時（任意）
                </label>
                <input
                  id="opens-at"
                  type="datetime-local"
                  className="input"
                  value={toDatetimeLocalValue(exam.opensAt)}
                  onChange={(e) =>
                    setExam({ ...exam, opensAt: datetimeLocalToIso(e.target.value) })
                  }
                />
              </div>
              <div>
                <label className="field-label" htmlFor="closes-at">
                  受付終了日時（任意）
                </label>
                <input
                  id="closes-at"
                  type="datetime-local"
                  className="input"
                  value={toDatetimeLocalValue(exam.closesAt)}
                  onChange={(e) =>
                    setExam({ ...exam, closesAt: datetimeLocalToIso(e.target.value) })
                  }
                />
              </div>
            </div>
            <p className="mb-3 text-xs text-muted">
              公開開始前は一覧に表示されても受験を開始できません。受付終了後は新しい受験を開始できず、受験中の回は終了時刻で自動提出されます。
            </p>
          </>
        )}

        </fieldset>

        {error && <p className="mb-3 text-sm text-danger">{error}</p>}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {readOnly ? null : dirty ? (
              <span className="text-xs font-bold text-warning">● 未保存の変更があります</span>
            ) : savedFlash ? (
              <span className="text-xs font-bold text-success">保存しました</span>
            ) : null}
            {!readOnly && (
              <button
                type="submit"
                disabled={saving || !dirty}
                className="btn btn--primary btn--lg"
              >
                {saving ? '保存中...' : '保存'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportExam()}
              disabled={exporting}
              className="btn btn--sunken"
            >
              {exporting ? 'エクスポート中...' : '試験をJSONエクスポート'}
            </button>
          </div>
        </div>
      </form>

      <ExamEditorsPanel
        examId={exam.id}
        createdBy={exam.createdBy}
        editors={exam.editors}
        canManage={exam.canManageEditors}
        onChange={(editors) => setExam((prev) => (prev ? { ...prev, editors } : prev))}
      />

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
        <div className="card card--compact mb-6 text-sm">
          <p className="mb-1 font-bold text-muted">公開前チェック</p>
          {publishIssues.length === 0 ? (
            <p className="text-success">✓ 問題は見つかりませんでした。</p>
          ) : (
            <ul className="space-y-1">
              {publishIssues.map((issue, i) => (
                <li
                  key={i}
                  className={issue.level === 'error' ? 'text-danger' : 'text-caution'}
                >
                  {issue.level === 'error' ? '⚠ ' : '△ '}
                  {issue.message}
                  {issue.taskId && (
                    <Link
                      to={`/teacher/exams/${exam.id}/tasks/${issue.taskId}`}
                      onClick={leaveGuard}
                      className="ml-2 text-xs font-semibold text-accent underline hover:opacity-80"
                    >
                      編集する
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          {publishIssues.some((i) => i.level === 'error') && (
            <p className="mt-1 text-xs text-muted">
              エラーがある状態でも公開はできますが、生徒が正しく受験できない可能性があります。
            </p>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-bold">問題一覧</h2>
          <span className="text-sm font-semibold text-muted">
            合計 {exam.tasks.reduce((sum, t) => sum + t.points, 0)} 点
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {exam.tasks.length > 0 && (
            <button
              type="button"
              onClick={() => void batchVerify.verifyAll(exam.id)}
              disabled={batchVerify.running}
              className="btn"
            >
              {batchVerify.running ? '一括検証中...' : '全問題の解答例を一括検証'}
            </button>
          )}
          {!readOnly && (
            <>
              <button
                onClick={() => setBankPickerOpen(true)}
                className="btn"
              >
                問題バンクから追加
              </button>
              <button
                onClick={handleAddTask}
                disabled={addingTask}
                className="btn btn--primary"
              >
                + 問題を追加
              </button>
            </>
          )}
        </div>
      </div>

      {(batchVerify.rows !== null || batchVerify.error || batchVerify.running) && (
        <BatchVerifyPanel
          examId={exam.id}
          rows={batchVerify.rows}
          error={batchVerify.error}
          running={batchVerify.running}
          progress={batchVerify.progress}
          onClose={batchVerify.close}
        />
      )}

      {exam.tasks.length === 0 ? (
        <EmptyState
          message="まだ問題が登録されていません。"
          action={
            readOnly ? undefined : <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => setBankPickerOpen(true)}
                className="btn"
              >
                問題バンクから追加
              </button>
              <button
                onClick={handleAddTask}
                disabled={addingTask}
                className="btn btn--primary"
              >
                + 問題を追加
              </button>
            </div>
          }
        />
      ) : (
        <>
          {reorderError && <p className="mb-2 text-sm text-danger">{reorderError}</p>}
          <ul className="card card--flush card--divided">
            {exam.tasks.map((task, i) => (
              <li
                key={task.id}
                draggable={!readOnly}
                onDragStart={() => setDragIndex(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null) reorderTasks(dragIndex, i);
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`flex items-center gap-2 px-4 py-3 hover:bg-raised ${
                  dragIndex === i ? 'opacity-50' : ''
                }`}
              >
                {!readOnly && (
                <>
                <span
                  aria-hidden="true"
                  className="shrink-0 cursor-grab select-none text-muted active:cursor-grabbing"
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
                    className="icon-btn"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    onClick={() => reorderTasks(i, i + 1)}
                    disabled={i === exam.tasks.length - 1}
                    aria-label={`問題 ${task.order + 1}「${task.title}」を下に移動`}
                    className="icon-btn"
                  >
                    ▼
                  </button>
                </div>
                </>
                )}
                <Link
                  to={`/teacher/exams/${exam.id}/tasks/${task.id}`}
                  onClick={leaveGuard}
                  className="flex flex-1 flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {task.order + 1}. {task.title}
                    </span>
                    <span className="well px-1.5 py-0.5 text-xs text-muted">
                      {LANGUAGE_LABEL[task.language]}
                    </span>
                    <span className="text-xs text-muted">
                      テスト {task._count.testCases} 件
                    </span>
                    {task._count.solutions > 0 ? (
                      <span className="rounded bg-success-soft px-1.5 py-0.5 text-xs font-semibold text-success">
                        解答例あり
                      </span>
                    ) : (
                      <span className="rounded border border-default px-1.5 py-0.5 text-xs text-muted">
                        解答例なし
                      </span>
                    )}
                  </div>
                  <span className="text-sm text-muted">{task.points}点</span>
                </Link>
                {!readOnly && (
                  <button
                    onClick={() => handleDuplicateTask(task.id)}
                    disabled={duplicatingId === task.id}
                    className="btn btn--sm shrink-0 px-2"
                  >
                    {duplicatingId === task.id ? '複製中...' : '複製'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {!readOnly && (
        <section aria-labelledby="danger-zone-heading" className="mt-10">
          <div className="subhead subhead--danger">
            <h2 id="danger-zone-heading" className="subhead__title">
              危険な操作
            </h2>
          </div>
          <div className="danger-zone">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold">この試験を削除する</p>
                <p className="text-xs text-muted">問題・テストケースのほか、生徒の受験記録と提出もすべて削除します。この操作は取り消せません。</p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(true)}
                className="btn btn--danger"
              >
                試験を削除
              </button>
            </div>
          </div>
        </section>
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
