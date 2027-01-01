import { useEffect, useState, type FormEvent } from 'react';
import { NumberInput } from '../NumberInput';
import { HelpPopover } from '../HelpPopover';
import { useNavigate } from '../../lib/routerContext';
import { EXAM_MODE_HELP_TEXT } from '../../lib/examModeHelp';
import { createExam, createSampleExam, type SampleContent } from '../../api/exams';
import { listCourses } from '../../api/courses';
import { ApiError } from '../../api/client';
import { datetimeLocalToIso } from '../../lib/datetime';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../../lib/language';
import type { ExamMode, Language } from '../../types/exam';
import type { CourseSummary } from '../../types/course';
import { FILE_LANGUAGES, FILE_LANGUAGES_LABEL } from '../../../shared/taskFiles.js';
import { ErrorText } from '../ErrorText';

const SAMPLE_CONTENTS: Record<SampleContent, Record<ExamMode, string>> = {
  BASIC: {
    EXAM: '制限時間90分・受験1回の試験。入出力・演算・条件分岐・繰り返し・文字列・配列の基本を1問ずつ確かめる、やさしい8問（「2つの整数の和」〜「素数判定」）、合計100点。',
    PRACTICE: '時間制限なしの演習（AIヒント2段階まで）。入出力例と「考えてみよう」付きで、境界やつまずきやすい点まで考えさせる5問（「おつりの硬貨」「1年の何日目？」「気温が上がり続けた日数」「文字列の圧縮」「かっこの対応」）。',
  },
  FILES: {
    EXAM: '制限時間60分・受験1回の試験。ファイルの作成・複数行の書き込み・読み込みと集計・1行ずつの加工・追記を1問ずつ確かめる、やさしい5問（「あいさつをファイルに書く」〜「記録を追記する」）、合計100点。',
    PRACTICE: '時間制限なしの演習（AIヒント2段階まで）。入出力例と「考えてみよう」付きの5問（「訪問カウンター」「売上の集計レポート」「合格者と不合格者に分ける」「在庫ファイルの更新」「2つのファイルを合わせる」）。ファイルがない場合や、同じファイルへの書き戻しも扱います。',
  },
};

// 作問サポート: one-click sample exam / practice set (server-side fixed content),
// created as DRAFT and opened for editing.
function FormHeader({ title, onCancel }: { title: string; onCancel: () => void }) {
  return (
    <div className="card__header">
      <h3 className="card__title">{title}</h3>
      <button type="button" onClick={onCancel} className="btn btn--sm">
        キャンセル
      </button>
    </div>
  );
}

export function CreateSampleForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<ExamMode>('EXAM');
  const [content, setContent] = useState<SampleContent>('BASIC');
  const [language, setLanguage] = useState<Language>('C');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { exam } = await createSampleExam(mode, language, content);
      navigate(`/teacher/exams/${exam.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'サンプルの作成に失敗しました。');
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="サンプルから作成" className="card mb-4">
      <FormHeader title="サンプルから作成" onCancel={onCancel} />
      <p className="mb-3 text-sm text-muted">
        問題文・テストケース・解答例がそろったサンプルを下書きとして作成します。作成後に自由に編集できます。
      </p>
      <div className="mb-3 flex flex-wrap gap-4">
        <div>
          <label className="field-label" htmlFor="sample-mode">
            種類
          </label>
          <select id="sample-mode" className="input" value={mode} onChange={(e) => setMode(e.target.value as ExamMode)}>
            <option value="EXAM">サンプル試験</option>
            <option value="PRACTICE">サンプル演習</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="sample-content">
            内容
          </label>
          <select
            id="sample-content"
            className="input"
            value={content}
            onChange={(e) => {
              const next = e.target.value as SampleContent;
              setContent(next);
              if (next === 'FILES' && !FILE_LANGUAGES.includes(language)) setLanguage(FILE_LANGUAGES[0]);
            }}
          >
            <option value="BASIC">プログラミングの基本</option>
            <option value="FILES">ファイルの読み書き（{FILE_LANGUAGES_LABEL}）</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="sample-language">
            解答言語
          </label>
          <select
            id="sample-language"
            className="input"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {(content === 'FILES' ? FILE_LANGUAGES : ALL_LANGUAGES).map((lang) => (
              <option key={lang} value={lang}>
                {LANGUAGE_LABEL[lang]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="mb-3 text-sm">{SAMPLE_CONTENTS[content][mode]}</p>

      {error && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}

      <button type="submit" disabled={submitting} className="btn btn--primary btn--lg">
        {submitting ? '作成中...' : 'サンプルを作成する'}
      </button>
    </form>
  );
}

export function CreateExamForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ExamMode>('EXAM');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(60);
  const [unlimitedAttempts, setUnlimitedAttempts] = useState(false);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [courseId, setCourseId] = useState('');
  const [defaultLanguage, setDefaultLanguage] = useState<Language>('C');
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    listCourses()
      .then(({ courses }) => setCourses(courses.filter((c) => !c.archivedAt)))
      .catch(() => setCourses([]));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { exam } = await createExam({
        title,
        description: description || null,
        mode,
        timeLimitMinutes: mode === 'PRACTICE' ? null : timeLimitMinutes,
        maxAttempts: mode === 'PRACTICE' ? null : unlimitedAttempts ? null : maxAttempts,
        opensAt: datetimeLocalToIso(opensAt),
        closesAt: mode === 'PRACTICE' ? null : datetimeLocalToIso(closesAt),
        dueAt: mode === 'PRACTICE' ? datetimeLocalToIso(dueAt) : null,
        courseId: courseId || null,
        defaultLanguage,
      });
      navigate(`/teacher/exams/${exam.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '作成に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-label="新しい試験・演習" className="card mb-4">
      <FormHeader title="新しい試験・演習" onCancel={onCancel} />
      <label className="field-label" htmlFor="exam-title">
        タイトル
      </label>
      <input
        id="exam-title"
        className="input mb-3 w-full"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
      />

      <label className="field-label" htmlFor="exam-description">
        説明（任意）
      </label>
      <textarea
        id="exam-description"
        className="input mb-3 w-full"
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />

      <label className="mb-1 flex items-center text-sm text-muted" htmlFor="exam-mode">
        モード
        <HelpPopover text={EXAM_MODE_HELP_TEXT} />
      </label>
      <select id="exam-mode" className="input mb-3" value={mode} onChange={(e) => setMode(e.target.value as ExamMode)}>
        <option value="EXAM">試験（時間制限あり）</option>
        <option value="PRACTICE">演習（時間制限なし・何度でも挑戦可）</option>
      </select>

      {mode === 'EXAM' && (
        <>
          <label className="field-label" htmlFor="exam-time-limit">
            制限時間（分）
          </label>
          <NumberInput
            id="exam-time-limit"
            integer
            min={1}
            max={10080}
            className="well mb-3 w-32 px-3 py-2 text-default"
            value={timeLimitMinutes}
            onValueChange={setTimeLimitMinutes}
            required
          />

          <label className="field-label" htmlFor="exam-max-attempts">
            受験可能回数
          </label>
          <div className="mb-3 flex items-center gap-3">
            <NumberInput
              id="exam-max-attempts"
              integer
              min={1}
              max={100}
              disabled={unlimitedAttempts}
              className="well w-24 px-3 py-2 text-default disabled:opacity-50"
              value={maxAttempts}
              onValueChange={setMaxAttempts}
            />
            <label className="flex items-center gap-1.5 text-sm text-muted">
              <input
                type="checkbox"
                checked={unlimitedAttempts}
                onChange={(e) => setUnlimitedAttempts(e.target.checked)}
              />
              無制限
            </label>
          </div>
          <p className="mb-3 text-xs text-muted">複数回受験できる場合、最後に提出した回の点数が成績になります。</p>
        </>
      )}

      <label className="field-label" htmlFor="exam-default-language">
        既定の解答言語
      </label>
      <select
        id="exam-default-language"
        className="input mb-1"
        value={defaultLanguage}
        onChange={(e) => setDefaultLanguage(e.target.value as Language)}
      >
        {ALL_LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {LANGUAGE_LABEL[lang]}
          </option>
        ))}
      </select>
      <p className="mb-3 text-xs text-muted">
        新しく追加する問題の初期値として使われます（問題ごとに個別に変更できます）。
      </p>

      <label className="field-label" htmlFor="exam-course">
        クラス（任意）
      </label>
      <select id="exam-course" className="input mb-3" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
        <option value="">（クラスなし・全生徒に公開）</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.term ? `（${c.term}）` : ''}
          </option>
        ))}
      </select>

      <div className="mb-3 flex flex-wrap gap-4">
          <div>
            <label className="field-label" htmlFor="exam-opens-at">
              公開開始日時（任意）
            </label>
            <input
              id="exam-opens-at"
              type="datetime-local"
              className="input"
              value={opensAt}
              onChange={(e) => setOpensAt(e.target.value)}
            />
          </div>
          {mode === 'EXAM' ? (
            <div>
              <label className="field-label" htmlFor="exam-closes-at">
                受付終了日時（任意）
              </label>
              <input
                id="exam-closes-at"
                type="datetime-local"
                className="input"
                value={closesAt}
                onChange={(e) => setClosesAt(e.target.value)}
              />
            </div>
          ) : (
            <div>
              <label className="field-label" htmlFor="exam-due-at">
                目安の期限（任意）
              </label>
              <input
                id="exam-due-at"
                type="datetime-local"
                className="input"
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
              />
            </div>
          )}
      </div>

      <ErrorText className="mb-3 text-sm">{error}</ErrorText>

      <button type="submit" disabled={submitting} className="btn btn--primary btn--lg">
        {submitting ? '作成中...' : '作成する'}
      </button>
    </form>
  );
}
