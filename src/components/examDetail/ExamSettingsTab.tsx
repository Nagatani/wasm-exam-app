import type { DeletionImpact } from '../../types/exam';
import { useEffect, useState, type FormEvent, type Dispatch, type SetStateAction } from 'react';
import { useNavigate } from '../../lib/routerContext';
import { deleteExam, getExamDeletionImpact, getExam, updateExam, type PublishIssue } from '../../api/exams';
import { listCourses } from '../../api/courses';
import { ApiError } from '../../api/client';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../../lib/language';
import type { ExamDetail, ExamMode, ExamStatus, Language } from '../../types/exam';
import type { CourseSummary } from '../../types/course';
import { NumberInput } from '../NumberInput';
import { ConfirmDialog } from '../ConfirmDialog';
import { HelpPopover } from '../HelpPopover';
import { EXAM_MODE_HELP_TEXT } from '../../lib/examModeHelp';
import { confirmLeaveIfDirty } from '../../hooks/useUnsavedGuard';
import { datetimeLocalToIso, toDatetimeLocalValue } from '../../lib/datetime';
import { changedFields } from '../../lib/changedFields';
import { ExamEditorsPanel } from './ExamEditorsPanel';
import { SettingsSection } from '../layout/SideNavLayout';
import { PublishDialog } from './PublishDialog';
import { useLatestRef } from '../../hooks/useLatestRef';
import { deletionMessage } from '../../lib/deletionMessage';
import { askEditConflict } from '../../lib/editConflict';
import { ErrorText } from '../ErrorText';
import { GuardedLink } from '../layout/GuardedLink';
import { examFormKey, type SavedExam } from '../../lib/examForm';

const EDITOR_COMPLETION_HELP_TEXT =
  'オンにすると、解答画面のエディタで、その言語のキーワードや基本的な関数（Java の IO.println、Python の print・input、C の printf・scanf など）とコード中にある名前が入力候補に出ます。オフにすると、入力候補は一切出ません。候補を確定して入力した文字もキー入力数には1回分しか数えられないため、オンの試験ではキー入力数が少なめに出ます。';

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
                  checked={exam.shuffleTasks}
                  onChange={(e) => setExam({ ...exam, shuffleTasks: e.target.checked })}
                />
                <span>
                  問題の順番を生徒ごとに変える
                  <span className="block text-xs text-muted">
                    生徒の画面の「問題 1」「問題 2」…が人によって別の問題になります。口頭や連絡で問題を指すときは、番号ではなくタイトルを使ってください。前の問題の続きになっている試験には向きません。受験中の生徒がいる間は変えられません。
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
                  受験中も演習・自由に試す・過去の結果を開けるようにする
                  <span className="block text-xs text-muted">
                    オフのままなら、受験中は演習の問題・提出履歴・メモ、「自由に試す」、ほかの試験の結果の詳細を開けません。資料の持ち込みを認める試験ではオンにします。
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
