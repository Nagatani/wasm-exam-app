import type { DeletionImpact } from '../../types/exam';
import { useEffect, useState, type FormEvent, type Dispatch, type SetStateAction } from 'react';
import { useNavigate } from '../../lib/routerContext';
import { deleteExam, getExamDeletionImpact, getExam, updateExam, type PublishIssue } from '../../api/exams';
import { listCourses } from '../../api/courses';
import { ApiError } from '../../api/client';
import type { ExamDetail } from '../../types/exam';
import type { CourseSummary } from '../../types/course';
import { ConfirmDialog } from '../ConfirmDialog';
import { confirmLeaveIfDirty } from '../../hooks/useUnsavedGuard';
import { changedFields } from '../../lib/changedFields';
import { ExamSettingsFields } from './ExamSettingsFields';
import { ExamEditorsPanel } from './ExamEditorsPanel';
import { SettingsSection } from '../layout/SideNavLayout';
import { PublishDialog } from './PublishDialog';
import { useLatestRef } from '../../hooks/useLatestRef';
import { deletionMessage } from '../../lib/deletionMessage';
import { askEditConflict } from '../../lib/editConflict';
import { ErrorText } from '../ErrorText';
import { GuardedLink } from '../layout/GuardedLink';
import { examFormKey, type SavedExam } from '../../lib/examForm';

// An exam's 設定 tab: the metadata form, the teachers in charge, and deletion.
export function ExamSettingsTab({
  exam,
  setExam,
  saved,
  dirty,
  readOnly,
  publishIssues,
  onPublishCheck: refreshPublishCheck,
  savedSnapshot,
  setSavedSnapshot,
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
  /** examFormKey of the exam as the server holds it. */
  savedSnapshot: string;
  setSavedSnapshot: (key: string) => void;
}) {
  const navigate = useNavigate();
  const examRef = useLatestRef(exam);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletionImpact, setDeletionImpact] = useState<DeletionImpact | 'unknown' | null>(null);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  // Asked before unpublishing: how many students are answering.
  const [withdrawAnswering, setWithdrawAnswering] = useState<number | 'unknown' | null>(null);
  const errorCount = publishIssues?.filter((i) => i.level === 'error').length ?? 0;
  const warningCount = (publishIssues?.length ?? 0) - errorCount;

  useEffect(() => {
    listCourses()
      .then(({ courses }) => setCourses(courses))
      .catch(() => setCourses([]));
  }, []);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // Publishing is never blocked, only confirmed with what it means.
    const publishing = exam.status === 'PUBLISHED' && saved?.status !== 'PUBLISHED';
    const withdrawing = exam.mode === 'EXAM' && exam.status === 'DRAFT' && saved?.status === 'PUBLISHED';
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
        shuffleTasks: sent.mode === 'EXAM' && sent.shuffleTasks,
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
    try {
      const { exam: next } = await getExam(exam.id);
      const { createdBy, editors, canEdit, canManageEditors } = next;
      setExam((prev) => (prev ? { ...prev, createdBy, editors, canEdit, canManageEditors } : prev));
    } catch {
      setError('変更後の担当教員を読み込めませんでした。ページを開き直してください。');
    }
  }

  function askDelete() {
    setDeletionImpact(null);
    setDeleteConfirmOpen(true);
    getExamDeletionImpact(exam.id)
      .then(setDeletionImpact)
      .catch(() => setDeletionImpact('unknown'));
  }

  async function handleDelete() {
    setError(null);
    try {
      await deleteExam(exam.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の削除に失敗しました。');
      return;
    }
    navigate('/teacher');
  }


  return (
    <div className="max-w-3xl">
      <form onSubmit={handleSubmit} aria-label="試験の設定" className="settings-form">
        <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
          <ExamSettingsFields
            value={exam}
            onChange={(patch) => setExam({ ...exam, ...patch })}
            courses={courses}
            publishNotice={
              publishIssues !== null &&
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
              ))
            }
          />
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

    </div>
  );
}
