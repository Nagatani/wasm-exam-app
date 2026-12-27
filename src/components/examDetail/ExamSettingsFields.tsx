import type { ReactNode } from 'react';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../../lib/language';
import { datetimeLocalToIso, toDatetimeLocalValue } from '../../lib/datetime';
import { EXAM_MODE_HELP_TEXT } from '../../lib/examModeHelp';
import type { ExamMode, ExamSettings, ExamStatus, Language } from '../../types/exam';
import type { CourseSummary } from '../../types/course';
import { HelpPopover } from '../HelpPopover';
import { SettingsSection } from '../layout/SideNavLayout';
import { NumberInput } from '../NumberInput';

const EDITOR_COMPLETION_HELP_TEXT =
  'オンにすると、解答画面のエディタで、その言語のキーワードや基本的な関数（Java の IO.println、Python の print・input、C の printf・scanf など）とコード中にある名前が入力候補に出ます。オフにすると、入力候補は一切出ません。候補を確定して入力した文字もキー入力数には1回分しか数えられないため、オンの試験ではキー入力数が少なめに出ます。';

/**
 * Every setting of an exam or practice set: the 設定 tab's form, and the
 * import page's, where one stands for each exam in the file (`idPrefix`).
 */
export function ExamSettingsFields({
  value,
  onChange,
  courses,
  publishNotice,
  idPrefix = '',
  headingLevel = 2,
}: {
  value: ExamSettings;
  onChange: (patch: Partial<ExamSettings>) => void;
  courses: CourseSummary[];
  /** Above the publish status. */
  publishNotice?: ReactNode;
  idPrefix?: string;
  headingLevel?: 2 | 3;
}) {
  return (
    <>
    <SettingsSection headingLevel={headingLevel} title="基本情報">
        <label className="field-label" htmlFor={idPrefix + 'title'}>
          タイトル
        </label>
        <input
          id={idPrefix + 'title'}
          className="input mb-3 w-full"
          value={value.title}
          onChange={(e) => onChange({ title: e.target.value })}
          required
        />

        <label className="field-label" htmlFor={idPrefix + 'description'}>
          説明・受験前の連絡（任意）
        </label>
        <p className="mb-1 text-xs text-muted">
          生徒の一覧と、試験を開始する前の確認画面に表示されます。試験範囲や持ち込み・準備するものなどを書いておくと便利です（改行はそのまま表示されます）。
        </p>
        <textarea
          id={idPrefix + 'description'}
          rows={3}
          className="input w-full"
          value={value.description ?? ''}
          onChange={(e) => onChange({ description: e.target.value })}
        />
      </SettingsSection>

      <SettingsSection headingLevel={headingLevel} title="形式と解答">
        <div className="flex flex-wrap gap-4">
          <div>
            <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'exam-mode'}>
              モード
              <HelpPopover text={EXAM_MODE_HELP_TEXT} />
            </label>
            <select
              id={idPrefix + 'exam-mode'}
              className="input"
              value={value.mode}
              onChange={(e) => {
                const mode = e.target.value as ExamMode;
                // The time input shows 60 for an empty limit; store it, or an
                // EXAM would be saved without one.
                onChange({
                  mode,
                  timeLimitMinutes: mode === 'EXAM' ? (value.timeLimitMinutes ?? 60) : value.timeLimitMinutes,
                });
              }}
            >
              <option value="EXAM">試験（時間制限あり）</option>
              <option value="PRACTICE">演習（時間制限なし・何度でも挑戦可）</option>
            </select>
          </div>
          <div>
            <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'exam-default-language'}>
              既定の解答言語
              <HelpPopover text="新しく追加する問題はこの言語で作成されます。既存の問題の言語は変わりません（問題ごとに個別に変更できます）。" />
            </label>
            <select
              id={idPrefix + 'exam-default-language'}
              className="input"
              value={value.defaultLanguage}
              onChange={(e) => onChange({ defaultLanguage: e.target.value as Language })}
            >
              {ALL_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {LANGUAGE_LABEL[lang]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {value.mode === 'EXAM' && (
          <div className="mt-3 flex flex-wrap gap-4">
            <div>
              <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'time-limit'}>
                制限時間（分）
                <HelpPopover text="各回とも、受験を開始したときからのカウントダウンです。" />
              </label>
              <NumberInput
                id={idPrefix + 'time-limit'}
                integer
                min={1}
                max={10080}
                className="well w-32 px-3 py-2 text-default"
                value={value.timeLimitMinutes ?? 60}
                onValueChange={(timeLimitMinutes) => onChange({ timeLimitMinutes })}
                required
              />
            </div>
            <div>
              <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'max-attempts'}>
                受験可能回数
                <HelpPopover text="複数回受験できる場合、最後に提出した回の点数が成績になります。" />
              </label>
              <div className="flex items-center gap-2">
                <NumberInput
                  id={idPrefix + 'max-attempts'}
                  integer
                  min={1}
                  max={100}
                  disabled={value.maxAttempts === null}
                  className="well w-20 px-3 py-2 text-default disabled:opacity-50"
                  value={value.maxAttempts ?? 1}
                  onValueChange={(maxAttempts) => onChange({ maxAttempts })}
                />
                <label className="flex items-center gap-1 text-sm text-muted">
                  <input
                    type="checkbox"
                    checked={value.maxAttempts === null}
                    onChange={(e) => onChange({ maxAttempts: e.target.checked ? null : 1 })}
                  />
                  無制限
                </label>
              </div>
            </div>
          </div>
        )}
        {value.mode === 'EXAM' && (
          <div className="mt-3">
            <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'start-code'}>
              開始の合言葉（任意）
              <HelpPopover text="設定すると、生徒が受験を始めるときに入力を求めます。教室で伝えて一斉に始めるときに使います。大文字・小文字と全角・半角は区別しません。受験を再開するときは求めません。合言葉は教室の外にも伝えられるので、出席や会場の証明にはなりません。続けて5回間違えると、1分間入力できなくなります。受験中に変えても、始めている生徒には影響しません。" />
            </label>
            <input
              id={idPrefix + 'start-code'}
              className="input w-64"
              maxLength={50}
              autoComplete="off"
              value={value.startCode ?? ''}
              onChange={(e) => onChange({ startCode: e.target.value || null })}
            />
          </div>
        )}
        {value.mode === 'EXAM' && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.isTrial}
              onChange={(e) => onChange({ isTrial: e.target.checked })}
            />
            <span>
              お試し試験にする
              <span className="block text-xs text-muted">
                タイマー・自動保存・最終提出の流れに慣れるための試験です。採点はされますが、ダッシュボードの成績の平均や提出率には含めません。生徒の一覧には「お試し」と表示されます。
              </span>
            </span>
          </label>
        )}
        {value.mode === 'EXAM' && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.shuffleTasks}
              onChange={(e) => onChange({ shuffleTasks: e.target.checked })}
            />
            <span>
              問題の順番を生徒ごとに変える
              <span className="block text-xs text-muted">
                生徒の画面の「問題 1」「問題 2」…が人によって別の問題になります。口頭や連絡で問題を指すときは、番号ではなくタイトルを使ってください。前の問題の続きになっている試験には向きません。受験中の生徒がいる間は変えられません。
              </span>
            </span>
          </label>
        )}
        {value.mode === 'EXAM' && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.practiceDuringExam}
              onChange={(e) => onChange({ practiceDuringExam: e.target.checked })}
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
              checked={value.editorCompletion}
              onChange={(e) => onChange({ editorCompletion: e.target.checked })}
            />
            コードエディタの入力補完を使えるようにする
          </label>
          <HelpPopover text={EDITOR_COMPLETION_HELP_TEXT} />
        </div>
      </SettingsSection>

      <SettingsSection headingLevel={headingLevel} title="公開">
        {publishNotice}
        <div className="flex flex-wrap gap-4">
          <div>
            <label className="field-label" htmlFor={idPrefix + 'status'}>
              公開ステータス
            </label>
            <select
              id={idPrefix + 'status'}
              className="input"
              value={value.status}
              onChange={(e) => onChange({ status: e.target.value as ExamStatus })}
            >
              <option value="DRAFT">非公開</option>
              <option value="PUBLISHED">公開中</option>
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor={idPrefix + 'exam-course'}>
              クラス（任意）
            </label>
            <select
              id={idPrefix + 'exam-course'}
              className="input"
              value={value.courseId ?? ''}
              onChange={(e) => onChange({ courseId: e.target.value || null })}
            >
              <option value="">（クラスなし・全生徒に公開）</option>
              {courses.filter((c) => !c.archivedAt || c.id === value.courseId).map((c) => (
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
            <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'opens-at'}>
              公開開始日時（任意）
              <HelpPopover
                text={
                  value.mode === 'EXAM'
                    ? '公開開始前は一覧に表示されても受験を開始できません。'
                    : '公開中にしておくと、この日時に生徒の一覧へ自動で出ます。それまで生徒には見えません。'
                }
              />
            </label>
            <input
              id={idPrefix + 'opens-at'}
              type="datetime-local"
              className="input"
              value={toDatetimeLocalValue(value.opensAt)}
              onChange={(e) => onChange({ opensAt: datetimeLocalToIso(e.target.value) })}
            />
          </div>
          {value.mode === 'EXAM' ? (
            <div>
              <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'closes-at'}>
                受付終了日時（任意）
                <HelpPopover text="受付終了後は新しい受験を開始できず、受験中の回は終了時刻で自動提出されます。" />
              </label>
              <input
                id={idPrefix + 'closes-at'}
                type="datetime-local"
                className="input"
                value={toDatetimeLocalValue(value.closesAt)}
                onChange={(e) => onChange({ closesAt: datetimeLocalToIso(e.target.value) })}
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 flex items-center text-sm text-muted" htmlFor={idPrefix + 'due-at'}>
                目安の期限（任意）
                <HelpPopover text="生徒の一覧に「あと3日」のように出ます。過ぎても提出でき、点数や正解の扱いは変わりません。期限内に正解した問題数は、演習の状況・成績一覧・CSV で確認できます。" />
              </label>
              <input
                id={idPrefix + 'due-at'}
                type="datetime-local"
                className="input"
                value={toDatetimeLocalValue(value.dueAt)}
                onChange={(e) => onChange({ dueAt: datetimeLocalToIso(e.target.value) })}
              />
            </div>
          )}
        </div>
      </SettingsSection>

      {value.mode === 'EXAM' && (
        <SettingsSection headingLevel={headingLevel} title="結果の公開">
          <label className="mb-3 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={value.scoresHeld}
              onChange={(e) => onChange({ scoresHeld: e.target.checked })}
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
              checked={value.resultsReleased}
              onChange={(e) =>
                onChange({
                  resultsReleased: e.target.checked,
                  solutionsReleased: e.target.checked ? value.solutionsReleased : false,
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
              disabled={!value.resultsReleased}
              checked={value.solutionsReleased}
              onChange={(e) => onChange({ solutionsReleased: e.target.checked })}
            />
            <span>
              解答例（模範解答）も公開する
              <span className="block text-xs text-muted">
                受付が終了したか、受験回数を使い切った生徒にだけ表示します（再受験に持ち込めないように）。
              </span>
            </span>
          </label>
          {value.solutionsReleased && !value.closesAt && value.maxAttempts === null && (
            <p className="callout callout--caution mt-3 text-xs">
              受付終了日時がなく受験回数も無制限のため、このままでは解答例はどの生徒にも表示されません。
            </p>
          )}
        </SettingsSection>
      )}
    </>
  );
}
