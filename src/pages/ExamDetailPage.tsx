import type { DeletionImpact } from '../types/exam';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from '../lib/routerContext';
import {
  deleteExam,
  getExamDeletionImpact,
  exportExam,
  getExam,
  getPublishCheck,
  updateExam,
  type PublishIssue,
} from '../api/exams';
import { createNextTask, deleteTask, duplicateTask, getTaskDeletionImpact, updateTask } from '../api/tasks';
import { listCourses } from '../api/courses';
import { ApiError } from '../api/client';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../lib/language';
import type { ExamDetail, ExamMode, ExamStatus, Language, TaskSummary } from '../types/exam';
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
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { datetimeLocalToIso, toDatetimeLocalValue } from '../lib/datetime';
import { changedFields } from '../lib/changedFields';
import { changedOrders, moveItem } from '../lib/reorder';
import { useBatchVerify } from '../hooks/useBatchVerify';
import { BatchVerifyPanel } from '../components/examDetail/BatchVerifyPanel';
import { ExamEditorsPanel } from '../components/examDetail/ExamEditorsPanel';
import { ReadOnlyNotice } from '../components/ReadOnlyNotice';
import { Section } from '../components/layout/Section';
import { SettingsSection } from '../components/layout/SideNavLayout';
import { MenuButton } from '../components/MenuButton';
import { MoreIcon } from '../components/layout/icons';
import { ObjectivesSection } from '../components/examDetail/ObjectivesSection';
import { CopyTaskDialog } from '../components/examDetail/CopyTaskDialog';
import { COMPARISON_MODE_SHORT } from '../lib/compareOutput';
import { PublishDialog } from '../components/examDetail/PublishDialog';
import { GradingSettingsDialog, type GradingSettings } from '../components/examDetail/GradingSettingsDialog';
import { DistributePointsDialog } from '../components/examDetail/DistributePointsDialog';
import { TaskPointsInput } from '../components/examDetail/TaskPointsInput';
import { ScaffoldDialog } from '../components/examDetail/ScaffoldDialog';
import { objectiveLabel } from '../lib/learningUnits';
import { useLatestRef } from '../hooks/useLatestRef';
import { deletionMessage } from '../lib/deletionMessage';
import { askEditConflict } from '../lib/editConflict';
import { useOnChange } from '../hooks/useOnChange';
import { ErrorText } from '../components/ErrorText';
import { GuardedLink } from '../components/layout/GuardedLink';

const EDITOR_COMPLETION_HELP_TEXT =
  'オンにすると、解答画面のエディタで、その言語のキーワードや基本的な関数（Java の IO.println、Python の print・input、C の printf・scanf など）とコード中にある名前が入力候補に出ます。オフにすると、入力候補は一切出ません。候補を確定して入力した文字もキー入力数には1回分しか数えられないため、オンの試験ではキー入力数が少なめに出ます。';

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
    resultsReleased: e.resultsReleased,
    solutionsReleased: e.solutionsReleased,
    isTrial: e.isTrial,
    editorCompletion: e.editorCompletion,
    practiceDuringExam: e.practiceDuringExam,
    dueAt: e.dueAt,
    scoresHeld: e.scoresHeld,
    startCode: e.startCode,
  });
}

// A task's grading settings that aren't the default ones, for its row.
function gradingNotes(task: TaskSummary, practice: boolean): string[] {
  return [
    task.comparisonMode === 'FLOAT'
      ? `誤差 ${task.floatTolerance}`
      : task.comparisonMode !== 'EXACT' && COMPARISON_MODE_SHORT[task.comparisonMode],
    task.allowPartialCredit && '部分点あり',
    practice && task.aiHintEnabled && 'AIヒント',
  ].filter((note) => note !== false);
}

export type ExamDetailSection = 'tasks' | 'settings';

// One component for an exam's 問題 tab (/teacher/exams/:examId) and its 設定
// tab (…/settings): App.tsx mounts it with a different `key` per tab, so
// leaving the settings tab drops unsaved form edits after the confirm.
export function ExamDetailPage({ section = 'tasks' }: { section?: ExamDetailSection }) {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const examRef = useLatestRef(exam);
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
  const [deletionImpact, setDeletionImpact] = useState<DeletionImpact | 'unknown' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  // Asked before unpublishing: how many students are answering.
  const [withdrawAnswering, setWithdrawAnswering] = useState<number | 'unknown' | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<TaskSummary | null>(null);
  const [taskToCopy, setTaskToCopy] = useState<TaskSummary | null>(null);
  const [distributing, setDistributing] = useState(false);
  const [gradingOpen, setGradingOpen] = useState(false);
  // What the last action on the list did.
  const [listNotice, setListNotice] = useState<ReactNode>(null);
  // examFormKey of the exam as the server holds it ('' until loaded).
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [objectivesDirty, setObjectivesDirty] = useState(false);
  const [scaffoldOpen, setScaffoldOpen] = useState(false);
  const [scaffoldNotice, setScaffoldNotice] = useState<string | null>(null);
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

  useOnChange(examId, () => setLoading(true));
  useEffect(() => {
    if (!examId) return;
    getExam(examId)
      .then(({ exam }) => {
        setExam(exam);
        setSavedSnapshot(examFormKey(exam));
        refreshPublishCheck(examId);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [examId]);

  // Same fetch as the initial load, but without the `loading` flip — used to refresh
  // the task list after a bank picker action (add / import) without
  // replacing the whole page with <PageSkeleton /> (which would unmount the
  // still-open picker modal along with it, discarding its in-progress
  // search).
  // Only the task list (and the 学習のねらい, saved on their own) is taken
  // from the response: the metadata form may hold unsaved edits.
  async function reloadTasksQuietly() {
    if (!examId) return;
    try {
      const { exam: fresh } = await getExam(examId);
      setExam((prev) =>
        prev ? { ...prev, tasks: fresh.tasks, objectives: fresh.objectives } : fresh,
      );
      refreshPublishCheck(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。');
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // Publishing is never blocked, only confirmed with what it means.
    const publishing = exam?.status === 'PUBLISHED' && saved?.status !== 'PUBLISHED';
    const withdrawing = exam?.mode === 'EXAM' && exam.status === 'DRAFT' && saved?.status === 'PUBLISHED';
    if (publishing) setPublishConfirmOpen(true);
    else if (withdrawing) void askWithdraw(exam.id);
    else void handleSave();
  }

  // Making an exam private stops everyone who is answering it.
  async function askWithdraw(id: string) {
    setSaving(true);
    const answering = await getExamDeletionImpact(id).then(
      (impact) => impact.answering ?? 0,
      () => 'unknown' as const,
    );
    setSaving(false);
    if (answering === 0) void handleSave();
    else setWithdrawAnswering(answering);
  }

  async function handleSave(sent = exam, baseline = savedSnapshot) {
    if (!sent) return;
    const sentKey = examFormKey(sent);
    setSaving(true);
    setError(null);
    try {
      const { exam: updated } = await updateExam(sent.id, changedFields(JSON.parse(baseline) as Partial<ExamDetail>, {
        title: sent.title,
        description: sent.description,
        mode: sent.mode,
        timeLimitMinutes: sent.mode === 'PRACTICE' ? null : sent.timeLimitMinutes,
        maxAttempts: sent.mode === 'PRACTICE' ? null : sent.maxAttempts,
        opensAt: sent.opensAt,
        closesAt: sent.mode === 'PRACTICE' ? null : sent.closesAt,
        courseId: sent.courseId,
        defaultLanguage: sent.defaultLanguage,
        status: sent.status,
        resultsReleased: sent.mode === 'EXAM' && sent.resultsReleased,
        solutionsReleased: sent.mode === 'EXAM' && sent.solutionsReleased,
        isTrial: sent.mode === 'EXAM' && sent.isTrial,
        editorCompletion: sent.editorCompletion,
        practiceDuringExam: sent.mode === 'EXAM' && sent.practiceDuringExam,
        dueAt: sent.mode === 'PRACTICE' ? sent.dueAt : null,
        scoresHeld: sent.mode === 'EXAM' && sent.scoresHeld,
        startCode: (sent.mode === 'EXAM' && sent.startCode?.trim()) || null,
      }));
      setSavedSnapshot(examFormKey({ ...sent, ...updated }));
      // Edits typed while the save was in flight stay (and stay unsaved).
      const current = examRef.current;
      if (current && examFormKey(current) === sentKey) {
        setExam((prev) => (prev ? { ...prev, ...updated, tasks: prev.tasks } : prev));
      }
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 2000);
      refreshPublishCheck(sent.id);
    } catch (err) {
      const answer = await askEditConflict(err, JSON.parse(sentKey));
      if (answer) {
        const theirs = answer.current as Partial<ExamDetail>;
        const nextBaseline = examFormKey({ ...JSON.parse(baseline), ...theirs });
        setSavedSnapshot(nextBaseline);
        if (answer.choice === 'mine') return await handleSave(sent, nextBaseline);
        setExam((prev) => (prev ? { ...prev, ...theirs } : prev));
        return await handleSave({ ...sent, ...theirs }, nextBaseline);
      }
      setError(err instanceof ApiError ? err.message : '保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  }

  // Who may edit, after the creator changed; unsaved form edits stay.
  async function reloadAccess() {
    if (!exam) return;
    try {
      const { exam: next } = await getExam(exam.id);
      const { createdBy, editors, canEdit, canManageEditors } = next;
      setExam((prev) => (prev ? { ...prev, createdBy, editors, canEdit, canManageEditors } : prev));
    } catch {
      setError('変更後の担当教員を読み込めませんでした。ページを開き直してください。');
    }
  }

  function askDelete() {
    if (!exam) return;
    setDeletionImpact(null);
    setDeleteConfirmOpen(true);
    getExamDeletionImpact(exam.id)
      .then(setDeletionImpact)
      .catch(() => setDeletionImpact('unknown'));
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
      const { task } = await createNextTask(exam.id, exam.tasks.length + 1, exam.defaultLanguage, exam.tasks.at(-1));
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

  // 採点設定をまとめて変更: only the tasks that differ.
  async function saveGradingSettings(settings: GradingSettings) {
    const keys = Object.keys(settings) as (keyof GradingSettings)[];
    const targets = (exam?.tasks ?? []).filter((t) => keys.some((k) => t[k] !== settings[k]));
    setError(null);
    const results = await Promise.allSettled(
      targets.map((t) => updateTask(t.id, { ...settings, expected: Object.fromEntries(keys.map((k) => [k, t[k]])) })),
    );
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) setError(failed.reason instanceof ApiError ? failed.reason.message : '採点設定の保存に失敗しました。');
    else setListNotice(targets.length > 0 ? `${targets.length} 問の採点設定を変更しました。` : 'すべての問題が、すでにその設定です。');
    await reloadTasksQuietly();
  }

  // Shown at once, saved one PATCH per changed task; what failed goes back.
  async function savePoints(changes: { id: string; points: number }[]) {
    if (changes.length === 0) return;
    const byId = new Map(changes.map((c) => [c.id, c.points]));
    const shown = new Map((exam?.tasks ?? []).map((t) => [t.id, t.points]));
    setError(null);
    setExam((prev) =>
      prev ? { ...prev, tasks: prev.tasks.map((t) => ({ ...t, points: byId.get(t.id) ?? t.points })) } : prev,
    );
    const results = await Promise.allSettled(changes.map((c) => updateTask(c.id, { points: c.points, expected: { points: shown.get(c.id) } })));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      setError(failed.reason instanceof ApiError ? failed.reason.message : '配点の保存に失敗しました。');
      await reloadTasksQuietly();
    } else if (examId) {
      refreshPublishCheck(examId);
    }
  }

  function askDeleteTask(task: TaskSummary) {
    setDeletionImpact(null);
    setTaskToDelete(task);
    getTaskDeletionImpact(task.id)
      .then(setDeletionImpact)
      .catch(() => setDeletionImpact('unknown'));
  }

  async function handleDeleteTask(task: TaskSummary) {
    setTaskToDelete(null);
    setError(null);
    try {
      await deleteTask(task.id);
      setListNotice(`「${task.title}」を削除しました。`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '問題の削除に失敗しました。');
    }
    await reloadTasksQuietly();
  }

  async function openPreview(task: TaskSummary) {
    if (await confirmLeaveIfDirty(dirty)()) navigate(`/teacher/tasks/${task.id}/preview`);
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
  const formDirty = exam ? examFormKey(exam) !== savedSnapshot : false;
  const dirty = formDirty || objectivesDirty;
  const handleObjectivesDirty = useCallback((d: boolean) => setObjectivesDirty(d), []);
  useUnsavedGuard(dirty);
  const readOnly = exam ? !exam.canEdit : false;
  // The header, breadcrumbs and tabs follow the saved exam, not the form's
  // unsaved edits (a mode switch changes the tabs only once saved).
  const saved: Pick<ExamDetail, 'title' | 'mode' | 'status'> | null = savedSnapshot
    ? JSON.parse(savedSnapshot)
    : null;

  const errorCount = publishIssues?.filter((i) => i.level === 'error').length ?? 0;
  const warningCount = (publishIssues?.length ?? 0) - errorCount;

  if (loading) {
    return <PageSkeleton />;
  }

  if (!exam) {
    return (
      <PageError
        message={error ?? '試験が見つかりません。'}
        breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験・演習', to: '/teacher/exams' }, { label: '試験詳細' }]}
      />
    );
  }

  const totalPoints = exam.tasks.reduce((sum, t) => sum + t.points, 0);
  const savedTitle = saved?.title || exam.title;
  const pageBreadcrumbs =
    section === 'settings'
      ? [
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: savedTitle || '試験詳細', to: `/teacher/exams/${exam.id}` },
          { label: '設定' },
        ]
      : [{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験・演習', to: '/teacher/exams' }, { label: savedTitle || '試験詳細' }];

  return (
    <div className="page">
      <TopBar breadcrumbs={pageBreadcrumbs} beforeNavigate={confirmLeaveIfDirty(dirty)} />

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

        {section === 'tasks' ? (
          <>
            {publishIssues !== null && publishIssues.length > 0 && (
              <section
                aria-label="公開前チェック"
                className={`callout ${publishIssues.some((i) => i.level === 'error') ? 'callout--danger' : 'callout--warning'} page-section text-sm`}
              >
                <p className="mb-1 flex items-center font-bold">
                  公開前チェック
                  {publishIssues.some((i) => i.level === 'error') && (
                    <HelpPopover
                      label="公開前チェックについて"
                      text="エラーがある状態でも公開はできますが、生徒が正しく受験できない可能性があります。"
                    />
                  )}
                </p>
                <ul className="space-y-1">
                  {publishIssues.map((issue, i) => (
                    <li key={i} className={issue.level === 'error' ? 'text-danger' : 'text-caution'}>
                      {issue.level === 'error' ? '⚠ ' : '△ '}
                      {issue.message}
                      {issue.taskId && (
                        <GuardedLink
                          to={`/teacher/exams/${exam.id}/tasks/${issue.taskId}`}
                          beforeNavigate={confirmLeaveIfDirty(dirty)}
                          className="link ml-2 text-xs"
                        >
                          編集する
                        </GuardedLink>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <ObjectivesSection
              exam={exam}
              readOnly={readOnly}
              onSaved={reloadTasksQuietly}
              onDirtyChange={handleObjectivesDirty}
              onOpenScaffold={() => {
                setScaffoldNotice(null);
                setScaffoldOpen(true);
              }}
            />
            {scaffoldOpen && (
              <ScaffoldDialog
                examId={exam.id}
                mode={saved?.mode ?? exam.mode}
                language={exam.defaultLanguage}
                onClose={() => setScaffoldOpen(false)}
                onCreated={({ objectiveCount, taskCount }) => {
                  setScaffoldOpen(false);
                  setScaffoldNotice(
                    `ねらい ${objectiveCount} 件と問題枠 ${taskCount} 問を作成しました。各問題を開いて「【要記入】」の箇所を書き換えてください。`,
                  );
                  void reloadTasksQuietly();
                }}
              />
            )}

            <Section
              title="問題"
              meta={
                <>
                  {exam.tasks.length}問 ・ 合計 {totalPoints} 点
                  {publishIssues !== null && publishIssues.length === 0 && (
                    <span className="text-success"> ・ ✓ 公開前チェック：問題なし</span>
                  )}
                </>
              }
              actions={
                <>
                  {!readOnly && (
                    <>
                      <button type="button" onClick={() => setBankPickerOpen(true)} className="btn">
                        問題バンクから追加
                      </button>
                      <button
                        type="button"
                        onClick={handleAddTask}
                        disabled={addingTask}
                        className="btn btn--primary"
                      >
                        + 問題を追加
                      </button>
                    </>
                  )}
                  <MenuButton
                    label={<MoreIcon />}
                    ariaLabel="試験のその他の操作"
                    className="btn px-2.5"
                    items={[
                      {
                        label: batchVerify.running ? '一括検証中...' : '全問題の解答例を一括検証',
                        description: '各問題の解答例をテストケースで実行して、期待される出力と比べます',
                        disabled: batchVerify.running || exam.tasks.length === 0,
                        onSelect: () => void batchVerify.verifyAll(exam.id).then(() => refreshPublishCheck(exam.id)),
                      },
                      ...(readOnly
                        ? []
                        : [
                            {
                              label: '配点を均等に割り当て',
                              description: '合計（例：100点）を決めて、全問題に割り振ります',
                              disabled: exam.tasks.length === 0,
                              onSelect: () => setDistributing(true),
                            },
                            {
                              label: '採点設定をまとめて変更',
                              description: '比較方法・部分点などを、全問題で同じにします',
                              disabled: exam.tasks.length === 0,
                              onSelect: () => setGradingOpen(true),
                            },
                          ]),
                      {
                        label: exporting ? 'エクスポート中...' : '試験をJSONエクスポート',
                        description: '問題・テストケース・解答例ごと、ファイルに書き出します',
                        disabled: exporting,
                        onSelect: () => void handleExportExam(),
                      },
                    ]}
                  />
                </>
              }
            >
              <ErrorText className="mb-2 text-sm">{error}</ErrorText>
              {listNotice && (
                <p role="status" className="callout callout--success mb-2 px-3 py-2 text-sm">
                  {listNotice}
                </p>
              )}
              {scaffoldNotice && (
                <p role="status" className="callout callout--success mb-2 px-3 py-2 text-sm">
                  {scaffoldNotice}
                </p>
              )}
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
                    readOnly ? undefined : (
                      <div className="flex flex-wrap justify-center gap-2">
                        <button type="button" onClick={() => setBankPickerOpen(true)} className="btn">
                          問題バンクから追加
                        </button>
                        <button
                          type="button"
                          onClick={handleAddTask}
                          disabled={addingTask}
                          className="btn btn--primary"
                        >
                          + 問題を追加
                        </button>
                      </div>
                    )
                  }
                />
              ) : (
                <>
                  <ErrorText className="mb-2 text-sm">{reorderError}</ErrorText>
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
                        className={`list-row${dragIndex === i ? ' opacity-50' : ''}`}
                      >
                        {!readOnly && (
                          <span className="flex shrink-0 items-center gap-1">
                            <span
                              aria-hidden="true"
                              className="cursor-grab select-none text-muted active:cursor-grabbing"
                              title="ドラッグして並び替え"
                            >
                              ⠿
                            </span>
                            <span className="flex flex-col">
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
                            </span>
                          </span>
                        )}
                        <GuardedLink
                          to={`/teacher/exams/${exam.id}/tasks/${task.id}`}
                          beforeNavigate={confirmLeaveIfDirty(dirty)}
                          className="list-row__main"
                        >
                          <span className="list-row__title">
                            {task.order + 1}. {task.title}
                          </span>
                          <span className="list-row__meta">
                            {LANGUAGE_LABEL[task.language]} ・ テスト {task._count.testCases} 件（サンプル {task._count.samples}）
                            {gradingNotes(task, (saved?.mode ?? exam.mode) === 'PRACTICE').map((note) => ` ・ ${note}`)}
                            {readOnly && ` ・ ${task.points}点`}
                            {(() => {
                              const index = exam.objectives.findIndex((o) => o.id === task.objectiveId);
                              return index < 0 ? null : ` ・ ${objectiveLabel(index, exam.objectives[index]!.unit)}`;
                            })()}
                          </span>
                        </GuardedLink>
                        <span className="list-row__badges">
                          {task._count.solutions > 0 ? (
                            <span className="badge badge--success">解答例あり</span>
                          ) : (
                            <span className="badge badge--warning">解答例なし</span>
                          )}
                        </span>
                        {!readOnly && (
                          <TaskPointsInput
                            title={task.title}
                            points={task.points}
                            onSave={(points) => void savePoints([{ id: task.id, points }])}
                          />
                        )}
                        {!readOnly && (
                          <MenuButton
                            label={<MoreIcon />}
                            ariaLabel={`問題「${task.title}」のその他の操作`}
                            className="icon-btn icon-btn--boxed"
                            items={[
                              {
                                label: duplicatingId === task.id ? '複製中...' : '複製',
                                description: 'この試験の末尾にコピーを追加します',
                                disabled: duplicatingId === task.id,
                                onSelect: () => void handleDuplicateTask(task.id),
                              },
                              {
                                label: '別の試験へコピー',
                                description: '選んだ試験・演習の末尾に追加します',
                                onSelect: () => setTaskToCopy(task),
                              },
                              {
                                label: 'プレビュー',
                                description: '生徒の画面で表示します',
                                onSelect: () => void openPreview(task),
                              },
                              {
                                label: '削除',
                                danger: true,
                                onSelect: () => askDeleteTask(task),
                              },
                            ]}
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>
          </>
        ) : (
          <div className="max-w-3xl">
            <form onSubmit={handleSubmit} aria-label="試験の設定" className="settings-form">
              <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
                <SettingsSection title="基本情報">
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
                    説明・受験前の連絡（任意）
                  </label>
                  <p className="mb-1 text-xs text-muted">
                    生徒の一覧と、試験を開始する前の確認画面に表示されます。試験範囲や持ち込み・準備するものなどを書いておくと便利です（改行はそのまま表示されます）。
                  </p>
                  <textarea
                    id="description"
                    rows={3}
                    className="input w-full"
                    value={exam.description ?? ''}
                    onChange={(e) => setExam({ ...exam, description: e.target.value })}
                  />
                </SettingsSection>

                <SettingsSection title="形式と解答">
                  <div className="flex flex-wrap gap-4">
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
                    <div>
                      <label className="mb-1 flex items-center text-sm text-muted" htmlFor="exam-default-language">
                        既定の解答言語
                        <HelpPopover text="新しく追加する問題はこの言語で作成されます。既存の問題の言語は変わりません（問題ごとに個別に変更できます）。" />
                      </label>
                      <select
                        id="exam-default-language"
                        className="input"
                        value={exam.defaultLanguage}
                        onChange={(e) => setExam({ ...exam, defaultLanguage: e.target.value as Language })}
                      >
                        {ALL_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {LANGUAGE_LABEL[lang]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {exam.mode === 'EXAM' && (
                    <div className="mt-3 flex flex-wrap gap-4">
                      <div>
                        <label className="mb-1 flex items-center text-sm text-muted" htmlFor="time-limit">
                          制限時間（分）
                          <HelpPopover text="各回とも、受験を開始したときからのカウントダウンです。" />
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
                        <label className="mb-1 flex items-center text-sm text-muted" htmlFor="max-attempts">
                          受験可能回数
                          <HelpPopover text="複数回受験できる場合、最後に提出した回の点数が成績になります。" />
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
                              onChange={(e) => setExam({ ...exam, maxAttempts: e.target.checked ? null : 1 })}
                            />
                            無制限
                          </label>
                        </div>
                      </div>
                    </div>
                  )}
                  {exam.mode === 'EXAM' && (
                    <div className="mt-3">
                      <label className="mb-1 flex items-center text-sm text-muted" htmlFor="start-code">
                        開始の合言葉（任意）
                        <HelpPopover text="設定すると、生徒が受験を始めるときに入力を求めます。教室で伝えて一斉に始めるときに使います。大文字・小文字と全角・半角は区別しません。受験を再開するときは求めません。合言葉は教室の外にも伝えられるので、出席や会場の証明にはなりません。続けて5回間違えると、1分間入力できなくなります。受験中に変えても、始めている生徒には影響しません。" />
                      </label>
                      <input
                        id="start-code"
                        className="input w-64"
                        maxLength={50}
                        autoComplete="off"
                        value={exam.startCode ?? ''}
                        onChange={(e) => setExam({ ...exam, startCode: e.target.value || null })}
                      />
                    </div>
                  )}
                  {exam.mode === 'EXAM' && (
                    <label className="mt-3 flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={exam.isTrial}
                        onChange={(e) => setExam({ ...exam, isTrial: e.target.checked })}
                      />
                      <span>
                        お試し試験にする
                        <span className="block text-xs text-muted">
                          タイマー・自動保存・最終提出の流れに慣れるための試験です。採点はされますが、ダッシュボードの成績の平均や提出率には含めません。生徒の一覧には「お試し」と表示されます。
                        </span>
                      </span>
                    </label>
                  )}
                  {exam.mode === 'EXAM' && (
                    <label className="mt-3 flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={exam.practiceDuringExam}
                        onChange={(e) => setExam({ ...exam, practiceDuringExam: e.target.checked })}
                      />
                      <span>
                        受験中も演習や過去の結果を開けるようにする
                        <span className="block text-xs text-muted">
                          オフのままなら、受験中は演習の問題・提出履歴・メモと、ほかの試験の結果の詳細を開けません。資料の持ち込みを認める試験ではオンにします。
                        </span>
                      </span>
                    </label>
                  )}
                  <div className="mt-3 flex items-center text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={exam.editorCompletion}
                        onChange={(e) => setExam({ ...exam, editorCompletion: e.target.checked })}
                      />
                      コードエディタの入力補完を使えるようにする
                    </label>
                    <HelpPopover text={EDITOR_COMPLETION_HELP_TEXT} />
                  </div>
                </SettingsSection>

                <SettingsSection title="公開">
                  {publishIssues !== null &&
                    (publishIssues.length === 0 ? (
                      <p className="mb-3 text-sm text-success">✓ 公開前チェック：問題なし</p>
                    ) : (
                      <p className={`callout ${errorCount > 0 ? 'callout--danger' : 'callout--warning'} mb-3 text-sm`}>
                        公開前チェック：
                        {[errorCount > 0 && `⚠ 要修正 ${errorCount} 件`, warningCount > 0 && `△ 注意 ${warningCount} 件`]
                          .filter(Boolean)
                          .join('、')}
                        <GuardedLink to={`/teacher/exams/${exam.id}`} beforeNavigate={confirmLeaveIfDirty(dirty)} className="link ml-2">
                          「問題」タブで確認する
                        </GuardedLink>
                      </p>
                    ))}
                  <div className="flex flex-wrap gap-4">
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
                      <label className="field-label" htmlFor="exam-course">
                        クラス（任意）
                      </label>
                      <select
                        id="exam-course"
                        className="input"
                        value={exam.courseId ?? ''}
                        onChange={(e) => setExam({ ...exam, courseId: e.target.value || null })}
                      >
                        <option value="">（クラスなし・全生徒に公開）</option>
                        {courses.filter((c) => !c.archivedAt || c.id === exam.courseId).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {c.term ? `（${c.term}）` : ''}
                            {c.archivedAt ? '・アーカイブ済み' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4">
                    <div>
                      <label className="mb-1 flex items-center text-sm text-muted" htmlFor="opens-at">
                        公開開始日時（任意）
                        <HelpPopover
                          text={
                            exam.mode === 'EXAM'
                              ? '公開開始前は一覧に表示されても受験を開始できません。'
                              : '公開中にしておくと、この日時に生徒の一覧へ自動で出ます。それまで生徒には見えません。'
                          }
                        />
                      </label>
                      <input
                        id="opens-at"
                        type="datetime-local"
                        className="input"
                        value={toDatetimeLocalValue(exam.opensAt)}
                        onChange={(e) => setExam({ ...exam, opensAt: datetimeLocalToIso(e.target.value) })}
                      />
                    </div>
                    {exam.mode === 'EXAM' ? (
                      <div>
                        <label className="mb-1 flex items-center text-sm text-muted" htmlFor="closes-at">
                          受付終了日時（任意）
                          <HelpPopover text="受付終了後は新しい受験を開始できず、受験中の回は終了時刻で自動提出されます。" />
                        </label>
                        <input
                          id="closes-at"
                          type="datetime-local"
                          className="input"
                          value={toDatetimeLocalValue(exam.closesAt)}
                          onChange={(e) => setExam({ ...exam, closesAt: datetimeLocalToIso(e.target.value) })}
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="mb-1 flex items-center text-sm text-muted" htmlFor="due-at">
                          目安の期限（任意）
                          <HelpPopover text="生徒の一覧に「あと3日」のように出ます。過ぎても提出でき、点数や正解の扱いは変わりません。期限内に正解した問題数は、演習の状況・成績一覧・CSV で確認できます。" />
                        </label>
                        <input
                          id="due-at"
                          type="datetime-local"
                          className="input"
                          value={toDatetimeLocalValue(exam.dueAt)}
                          onChange={(e) => setExam({ ...exam, dueAt: datetimeLocalToIso(e.target.value) })}
                        />
                      </div>
                    )}
                  </div>
                </SettingsSection>

                {exam.mode === 'EXAM' && (
                  <SettingsSection title="結果の公開">
                    <label className="mb-3 flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={exam.scoresHeld}
                        onChange={(e) => setExam({ ...exam, scoresHeld: e.target.checked })}
                      />
                      <span>
                        得点と判定を、返却するまで生徒に見せない
                        <span className="block text-xs text-muted">
                          オンの間、生徒には「提出済み・返却待ち」とだけ出ます（コメントと下の詳細も、返却まで見えません）。確認が済んだら、「成績」タブの「得点を返却する」で返却します。
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={exam.resultsReleased}
                        onChange={(e) =>
                          setExam({
                            ...exam,
                            resultsReleased: e.target.checked,
                            solutionsReleased: e.target.checked ? exam.solutionsReleased : false,
                          })
                        }
                      />
                      <span>
                        結果の詳細を生徒に公開する
                        <span className="block text-xs text-muted">
                          問題ごとに、問題文・自分の提出コード・テストケースごとの判定を見られます。非公開テストケースは判定だけで、入力・期待出力・実際の出力は表示しません。
                        </span>
                      </span>
                    </label>
                    <label className="mt-3 flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        disabled={!exam.resultsReleased}
                        checked={exam.solutionsReleased}
                        onChange={(e) => setExam({ ...exam, solutionsReleased: e.target.checked })}
                      />
                      <span>
                        解答例（模範解答）も公開する
                        <span className="block text-xs text-muted">
                          受付が終了したか、受験回数を使い切った生徒にだけ表示します（再受験に持ち込めないように）。
                        </span>
                      </span>
                    </label>
                    {exam.solutionsReleased && !exam.closesAt && exam.maxAttempts === null && (
                      <p className="callout callout--caution mt-3 text-xs">
                        受付終了日時がなく受験回数も無制限のため、このままでは解答例はどの生徒にも表示されません。
                      </p>
                    )}
                  </SettingsSection>
                )}
              </fieldset>

              <ErrorText className="mt-3 text-sm">{error}</ErrorText>

              {!readOnly && (
                <div className="form-actions">
                  <button type="submit" disabled={saving || !dirty} className="btn btn--primary">
                    {saving ? '保存中...' : '保存'}
                  </button>
                  {dirty ? (
                    <span className="text-xs font-bold text-warning">● 未保存の変更があります</span>
                  ) : savedFlash ? (
                    <span className="text-xs font-bold text-success">保存しました</span>
                  ) : null}
                </div>
              )}
            </form>

            <SettingsSection
              title="担当教員"
              description="編集できるのは作成者・共同担当者・管理者です。ほかの教員は閲覧だけできます。"
            >
              <ExamEditorsPanel
                examId={exam.id}
                createdBy={exam.createdBy}
                editors={exam.editors}
                canManage={exam.canManageEditors}
                onChange={(editors) => setExam((prev) => (prev ? { ...prev, editors } : prev))}
                onTransferred={() => void reloadAccess()}
              />
              <p className="mt-3 text-sm">
                <GuardedLink
                  to={`/teacher/admin/history?exam=${exam.id}`}
                  beforeNavigate={confirmLeaveIfDirty(dirty)}
                  className="link underline"
                >
                  この{exam.mode === 'PRACTICE' ? '演習' : '試験'}の操作履歴
                </GuardedLink>
              </p>
            </SettingsSection>

            {!readOnly && (
              <SettingsSection title="危険な操作" danger>
                <div className="danger-zone">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold">この試験を削除する</p>
                      <p className="text-xs text-muted">
                        問題・テストケースのほか、生徒の受験記録と提出もすべて削除します。この操作は取り消せません。
                      </p>
                    </div>
                    <button type="button" onClick={askDelete} className="btn btn--danger">
                      試験を削除
                    </button>
                  </div>
                </div>
              </SettingsSection>
            )}
          </div>
        )}

        <ConfirmDialog
          open={deleteConfirmOpen}
          title="試験を削除"
          message={deletionMessage(exam.title, deletionImpact)}
          confirmLabel="削除する"
          onConfirm={() => {
            setDeleteConfirmOpen(false);
            void handleDelete();
          }}
          onCancel={() => setDeleteConfirmOpen(false)}
        />

        {publishConfirmOpen && (
          <PublishDialog
            exam={exam}
            course={courses.find((c) => c.id === exam.courseId)}
            errorCount={errorCount}
            warningCount={warningCount}
            onConfirm={() => {
              setPublishConfirmOpen(false);
              void handleSave();
            }}
            onCancel={() => setPublishConfirmOpen(false)}
          />
        )}

        <ConfirmDialog
          open={withdrawAnswering !== null}
          title="受験中の試験を非公開にする"
          message={`${
            withdrawAnswering === 'unknown'
              ? '受験中の生徒がいるかどうかを確認できませんでした。'
              : `いま ${withdrawAnswering} 人が受験中です。`
          }非公開にすると、受験中の生徒は問題の表示・下書きの保存・提出ができなくなります（保存済みの下書きは残ります）。その間も制限時間は進み、時間切れになると保存済みの下書きで採点されます。非公開にしますか？`}
          confirmLabel="非公開にする"
          onConfirm={() => {
            setWithdrawAnswering(null);
            void handleSave();
          }}
          onCancel={() => setWithdrawAnswering(null)}
        />

        <ConfirmDialog
          open={taskToDelete !== null}
          title="問題を削除"
          message={deletionMessage(taskToDelete?.title ?? '', deletionImpact)}
          confirmLabel="削除する"
          onConfirm={() => taskToDelete && void handleDeleteTask(taskToDelete)}
          onCancel={() => setTaskToDelete(null)}
        />

        {taskToCopy && (
          <CopyTaskDialog
            task={taskToCopy}
            examId={exam.id}
            onClose={() => setTaskToCopy(null)}
            onCopied={(target) => {
              setListNotice(
                <>
                  「{taskToCopy.title}」を
                  <GuardedLink to={`/teacher/exams/${target.id}`} beforeNavigate={confirmLeaveIfDirty(dirty)} className="link">
                    {target.title}
                  </GuardedLink>
                  にコピーしました。
                </>,
              );
              setTaskToCopy(null);
            }}
          />
        )}

        {gradingOpen && (
          <GradingSettingsDialog
            count={exam.tasks.length}
            practice={(saved?.mode ?? exam.mode) === 'PRACTICE'}
            onClose={() => setGradingOpen(false)}
            onApply={(settings) => {
              setGradingOpen(false);
              void saveGradingSettings(settings);
            }}
          />
        )}

        {distributing && (
          <DistributePointsDialog
            count={exam.tasks.length}
            onClose={() => setDistributing(false)}
            onApply={(points) => {
              setDistributing(false);
              void savePoints(
                exam.tasks.flatMap((t, i) => (t.points === points[i] ? [] : [{ id: t.id, points: points[i]! }])),
              );
            }}
          />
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
