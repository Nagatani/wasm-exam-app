import type { DeletionImpact } from '../../types/exam';
import { useRef, useState, type ReactNode, type Dispatch, type SetStateAction } from 'react';
import { useNavigate } from '../../lib/routerContext';
import { exportExam, type PublishIssue } from '../../api/exams';
import { createNextTask, deleteTask, duplicateTask, getTaskDeletionImpact, updateTask } from '../../api/tasks';
import { ApiError } from '../../api/client';
import { LANGUAGE_LABEL } from '../../lib/language';
import type { ExamDetail, TaskSummary } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';
import { TaskBankPicker } from '../TaskBankPicker';
import { EmptyState } from '../EmptyState';
import { HelpPopover } from '../HelpPopover';
import { confirmLeaveIfDirty } from '../../hooks/useUnsavedGuard';
import { changedOrders, moveItem } from '../../lib/reorder';
import { useBatchVerify } from '../../hooks/useBatchVerify';
import { BatchVerifyPanel } from './BatchVerifyPanel';
import { Section } from '../layout/Section';
import { MenuButton } from '../MenuButton';
import { MoreIcon } from '../layout/icons';
import { ObjectivesSection } from './ObjectivesSection';
import { CopyTaskDialog } from './CopyTaskDialog';
import { COMPARISON_MODE_SHORT } from '../../lib/compareOutput';
import { GradingSettingsDialog, type GradingSettings } from './GradingSettingsDialog';
import { DistributePointsDialog } from './DistributePointsDialog';
import { TaskPointsInput } from './TaskPointsInput';
import { ScaffoldDialog } from './ScaffoldDialog';
import { objectiveLabel } from '../../lib/learningUnits';
import { deletionMessage } from '../../lib/deletionMessage';
import { ErrorText } from '../ErrorText';
import { GuardedLink } from '../layout/GuardedLink';
import type { SavedExam } from '../../lib/examForm';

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

// An exam's 問題 tab: publish check, ねらい, and the task list with everything
// done to it. Tasks save on their own; nothing here is part of the exam's form.
export function ExamTasksTab({
  exam,
  setExam,
  saved,
  dirty,
  readOnly,
  publishIssues,
  onPublishCheck: refreshPublishCheck,
  onReload: reloadTasksQuietly,
  onObjectivesDirty,
  error,
  setError,
}: {
  exam: ExamDetail;
  setExam: Dispatch<SetStateAction<ExamDetail | null>>;
  /** The exam as saved; the form may hold other values. */
  saved: SavedExam | null;
  /** The page's unsaved edits, asked about before leaving. */
  dirty: boolean;
  readOnly: boolean;
  publishIssues: PublishIssue[] | null;
  onPublishCheck: (examId: string) => void;
  onReload: () => Promise<void>;
  onObjectivesDirty: (dirty: boolean) => void;
  error: string | null;
  setError: (message: string | null) => void;
}) {
  const navigate = useNavigate();
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [bankPickerOpen, setBankPickerOpen] = useState(false);
  const [deletionImpact, setDeletionImpact] = useState<DeletionImpact | 'unknown' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [taskToDelete, setTaskToDelete] = useState<TaskSummary | null>(null);
  const [taskToCopy, setTaskToCopy] = useState<TaskSummary | null>(null);
  const [distributing, setDistributing] = useState(false);
  const [gradingOpen, setGradingOpen] = useState(false);
  // What the last action on the list did.
  const [listNotice, setListNotice] = useState<ReactNode>(null);
  const [addingTask, setAddingTask] = useState(false);
  const [scaffoldOpen, setScaffoldOpen] = useState(false);
  const [scaffoldNotice, setScaffoldNotice] = useState<string | null>(null);
  const reorderingRef = useRef(false);
  const batchVerify = useBatchVerify();
  const totalPoints = exam.tasks.reduce((sum, t) => sum + t.points, 0);

  async function handleExportExam() {
    if (exporting) return;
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
    if (addingTask) return;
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
    const targets = (exam.tasks).filter((t) => keys.some((k) => t[k] !== settings[k]));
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
    const shown = new Map((exam.tasks).map((t) => [t.id, t.points]));
    setError(null);
    setExam((prev) =>
      prev ? { ...prev, tasks: prev.tasks.map((t) => ({ ...t, points: byId.get(t.id) ?? t.points })) } : prev,
    );
    const results = await Promise.allSettled(changes.map((c) => updateTask(c.id, { points: c.points, expected: { points: shown.get(c.id) } })));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      setError(failed.reason instanceof ApiError ? failed.reason.message : '配点の保存に失敗しました。');
      await reloadTasksQuietly();
    } else {
      refreshPublishCheck(exam.id);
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
    if (reorderingRef.current) return;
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

  return (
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
        onDirtyChange={onObjectivesDirty}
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
    </>
  );
}
