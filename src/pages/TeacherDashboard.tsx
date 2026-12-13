import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { NumberInput } from '../components/NumberInput';
import { Link } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { AppHeader } from '../components/AppHeader';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { HelpPopover } from '../components/HelpPopover';
import { KpiCard, ProgressBar, ScoreBarChart } from '../components/DashboardCharts';
import { EXAM_MODE_HELP_TEXT } from '../lib/examModeHelp';
import {
  createExam,
  duplicateExam,
  getTeacherDashboard,
  importExam,
  createSampleExam,
  listExams,
} from '../api/exams';
import { listCourses } from '../api/courses';
import { ApiError } from '../api/client';
import { datetimeLocalToIso } from '../lib/datetime';
import { ALL_LANGUAGES, LANGUAGE_LABEL } from '../lib/language';
import type {
  CourseDashboardSummary,
  ExamSummary,
  ExamStatus,
  ExamMode,
  Language,
  TeacherDashboardSummary,
} from '../types/exam';
import type { CourseSummary } from '../types/course';

const STATUS_LABEL: Record<ExamStatus, string> = {
  DRAFT: '非公開',
  PUBLISHED: '公開中',
};

const UNSCOPED_KEY = '__unscoped__';
function courseKey(id: string | null): string {
  return id ?? UNSCOPED_KEY;
}

export function TeacherDashboard() {
  const { profile } = useAuth();
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [dashboard, setDashboard] = useState<TeacherDashboardSummary | null>(null);
  const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
  const [listModeFilter, setListModeFilter] = useState<'ALL' | ExamMode>('ALL');
  const [listCourseFilter, setListCourseFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showSampleForm, setShowSampleForm] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importWarn, setImportWarn] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  async function loadExams() {
    setLoading(true);
    try {
      const [{ exams }, dash] = await Promise.all([listExams(), getTeacherDashboard()]);
      setExams(exams);
      setDashboard(dash);
      setSelectedCourseKey((prev) => {
        if (prev && dash.courses.some((c) => courseKey(c.id) === prev)) return prev;
        // Prefer the first course that has at least one published exam or practice.
        const active = dash.courses.find((c) => c.exams.length > 0 || c.practices.length > 0);
        return active ? courseKey(active.id) : dash.courses[0] ? courseKey(dash.courses[0].id) : null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験一覧の取得に失敗しました。');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadExams();
  }, []);

  const selectedCourse: CourseDashboardSummary | null = useMemo(() => {
    if (!dashboard || dashboard.courses.length === 0) return null;
    return (
      dashboard.courses.find((c) => courseKey(c.id) === selectedCourseKey) ?? dashboard.courses[0]
    );
  }, [dashboard, selectedCourseKey]);

  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (listModeFilter !== 'ALL' && e.mode !== listModeFilter) return false;
      if (listCourseFilter !== 'ALL') {
        if (listCourseFilter === UNSCOPED_KEY && e.courseId !== null) return false;
        if (listCourseFilter !== UNSCOPED_KEY && e.courseId !== listCourseFilter) return false;
      }
      return true;
    });
  }, [exams, listModeFilter, listCourseFilter]);

  const listCourseOptions = useMemo(() => {
    const map = new Map<string, string>();
    let hasUnscoped = false;
    for (const e of exams) {
      if (e.courseId && e.courseName) {
        map.set(e.courseId, e.courseName);
      } else {
        hasUnscoped = true;
      }
    }
    return { entries: [...map.entries()], hasUnscoped };
  }, [exams]);

  async function handleDuplicate(examId: string, asPractice = false) {
    setDuplicatingId(examId);
    setError(null);
    try {
      await duplicateExam(examId, { asPractice });
      await loadExams();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の複製に失敗しました。');
    } finally {
      setDuplicatingId(null);
    }
  }

  async function handleImportExamFile(file: File) {
    setImporting(true);
    setImportMsg(null);
    setImportWarn(null);
    setImportError(null);
    try {
      const text = await file.text();
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error('JSONとして読み込めませんでした。エクスポートした試験ファイルを指定してください。');
      }
      const { exam, hasUploadReferences } = await importExam(payload);
      setImportMsg(`「${exam.title}」（${exam.taskCount}問）を非公開（下書き）としてインポートしました。`);
      if (hasUploadReferences) {
        setImportWarn(
          '問題文に /uploads/ 画像への参照が含まれています。別サーバーから移行した場合は画像ファイルを再アップロードしてください。',
        );
      }
      await loadExams();
    } catch (err) {
      setImportError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : '試験のインポートに失敗しました。',
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <AppHeader title="教師ダッシュボード" />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <p className="mb-4 text-mp-muted">ようこそ、{profile?.displayName} さん。</p>

        {dashboard && (
          <section aria-label="概要統計" className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="講義（クラス）"
              value={`${dashboard.overview.totalCourses}件`}
              sub="クラス管理から編集可能"
              accent="cyan"
            />
            <KpiCard
              label="登録生徒数"
              value={`${dashboard.overview.totalStudents}人`}
              sub="全クラス合計"
              accent="purple"
            />
            <KpiCard
              label="公開中の試験"
              value={`${dashboard.overview.publishedExams}件`}
              sub={
                dashboard.overview.draftCount > 0
                  ? `非公開（下書き） ${dashboard.overview.draftCount}件`
                  : '下書きなし'
              }
              accent="green"
            />
            <KpiCard
              label="公開中の演習"
              value={`${dashboard.overview.publishedPractices}件`}
              sub="演習セット"
              accent="yellow"
            />
          </section>
        )}

        {dashboard && dashboard.courses.length > 0 && selectedCourse && (
          <section className="mb-8">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">講義ごとの成績・演習状況</h2>
              <div
                role="group"
                aria-label="講義を選択"
                className="flex flex-wrap gap-1.5"
              >
                {dashboard.courses.map((c) => {
                  const key = courseKey(c.id);
                  const active = key === courseKey(selectedCourse.id);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedCourseKey(key)}
                      className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                        active
                          ? 'border-mp-cyan bg-mp-cyan text-mp-btn-fg'
                          : 'border-mp-border bg-mp-surface text-mp-fg hover:bg-mp-surface-hover'
                      }`}
                    >
                      {c.name}
                      {c.term ? `（${c.term}）` : ''}
                      <span className="ml-1 opacity-80">{c.studentCount}人</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* 左: 講義ごとの試験成績グラフ */}
              <div className="rounded-lg border border-mp-border bg-mp-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-mp-fg">
                    試験の成績・提出率（{selectedCourse.name}）
                  </h3>
                  <span className="text-xs text-mp-muted">
                    対象生徒 {selectedCourse.studentCount}人
                  </span>
                </div>
                <ScoreBarChart
                  caption={`${selectedCourse.name} の公開試験ごとの平均得点率と提出率`}
                  primarySeriesName="平均得点率"
                  secondarySeriesName="提出率"
                  emptyMessage="この講義には公開中の試験がありません。"
                  items={selectedCourse.exams.map((ex) => ({
                    id: ex.id,
                    label: ex.title,
                    primaryValue: ex.avgRate,
                    primaryLabel:
                      ex.avgScore !== null && ex.avgRate !== null
                        ? `${ex.avgRate}%（平均 ${ex.avgScore}/${ex.totalPoints}点）`
                        : '提出者なし',
                    secondaryValue: ex.submissionRate,
                    secondaryLabel: `${ex.submissionRate}%（${ex.submittedCount}/${selectedCourse.studentCount}人${ex.gradingCount > 0 ? `・採点中 ${ex.gradingCount}人` : ''}）`,
                    href: `/teacher/exams/${ex.id}/results`,
                    statusBadge: ex.gradingCount > 0 ? `採点中 ${ex.gradingCount}` : undefined,
                  }))}
                />
              </div>

              {/* 右: 講義ごとの演習の進行状況 */}
              <div className="rounded-lg border border-mp-border bg-mp-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-mp-fg">
                    演習の進行状況（{selectedCourse.name}）
                  </h3>
                  <span className="text-xs text-mp-muted">
                    {selectedCourse.practices.length}セット
                  </span>
                </div>
                {selectedCourse.practices.length === 0 ? (
                  <p className="py-6 text-center text-sm text-mp-muted">
                    この講義には公開中の演習がありません。
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {selectedCourse.practices.map((p) => (
                      <li
                        key={p.id}
                        className="rounded-md border border-mp-border bg-mp-bg p-3"
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <Link
                            to={`/teacher/exams/${p.id}/practice-stats`}
                            className="text-sm font-bold text-mp-cyan hover:underline"
                          >
                            {p.title}
                          </Link>
                          <span className="text-xs font-bold tabular-nums text-mp-green">
                            平均進捗 {p.avgProgressRate}%
                          </span>
                        </div>
                        <ProgressBar
                          value={p.avgProgressRate}
                          label={`${p.title} の平均進捗率 ${p.avgProgressRate}%`}
                          colorClass="bg-mp-green"
                        />
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-mp-muted">
                          <span>
                            取り組み中 {p.activeStudentCount}/{selectedCourse.studentCount}人 ・
                            全問正解 {p.completedStudentCount}人
                          </span>
                          <span>
                            問題数 {p.taskCount} ・ 総提出 {p.totalSubmissions}回
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        )}

        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">試験一覧</h2>
            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover focus-within:outline-2 focus-within:outline-mp-cyan focus-within:outline-offset-2">
                {importing ? 'インポート中...' : 'JSONから試験をインポート'}
                <input
                  type="file"
                  accept="application/json"
                  className="sr-only"
                  disabled={importing}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void handleImportExamFile(file);
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowSampleForm((v) => !v);
                  setShowCreateForm(false);
                }}
                aria-expanded={showSampleForm}
                className="rounded border border-mp-border bg-mp-surface px-3 py-1.5 text-sm font-bold hover:bg-mp-surface-hover"
              >
                {showSampleForm ? 'キャンセル' : 'サンプルから作成'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCreateForm((v) => !v);
                  setShowSampleForm(false);
                }}
                className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
              >
                {showCreateForm ? 'キャンセル' : '+ 新規試験作成'}
              </button>
            </div>
          </div>

          {exams.length > 0 && (
            <search
              aria-label="試験一覧の絞り込み"
              className="mb-3 flex flex-wrap items-center gap-2"
            >
              <div
                role="group"
                aria-label="種別で絞り込み"
                className="flex overflow-hidden rounded border border-mp-border text-xs"
              >
                {(
                  [
                    ['ALL', 'すべて'],
                    ['EXAM', '試験'],
                    ['PRACTICE', '演習'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={listModeFilter === val}
                    onClick={() => setListModeFilter(val)}
                    className={`px-3 py-1.5 font-bold ${
                      listModeFilter === val
                        ? 'bg-mp-cyan text-mp-btn-fg'
                        : 'bg-mp-surface text-mp-muted hover:bg-mp-surface-hover'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {(listCourseOptions.entries.length > 0 || listCourseOptions.hasUnscoped) && (
                <select
                  aria-label="講義で絞り込み"
                  value={listCourseFilter}
                  onChange={(e) => setListCourseFilter(e.target.value)}
                  className="rounded border border-mp-border bg-mp-surface px-2.5 py-1.5 text-xs text-mp-fg"
                >
                  <option value="ALL">すべての講義</option>
                  {listCourseOptions.entries.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                  {listCourseOptions.hasUnscoped && (
                    <option value={UNSCOPED_KEY}>共通（クラス未設定）</option>
                  )}
                </select>
              )}
              <span className="text-xs text-mp-muted">
                表示 {filteredExams.length} / {exams.length} 件
              </span>
            </search>
          )}

          {importMsg && (
            <p role="status" className="mb-2 text-sm font-bold text-mp-green">
              {importMsg}
            </p>
          )}
          {importWarn && (
            <p role="status" className="mb-2 text-sm text-mp-yellow">
              {importWarn}
            </p>
          )}
          {importError && (
            <p role="alert" className="mb-2 text-sm text-mp-red">
              {importError}
            </p>
          )}

          {showSampleForm && <CreateSampleForm />}

          {showCreateForm && (
            <CreateExamForm
              onCreated={() => {
                setShowCreateForm(false);
                loadExams();
              }}
            />
          )}

          {error && (
            <p role="alert" className="mb-4 text-sm text-mp-red">
              {error}
            </p>
          )}
          {loading ? (
            <SkeletonRows />
          ) : exams.length === 0 ? (
            <EmptyState
              message="まだ試験が登録されていません。"
              action={
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="rounded bg-mp-cyan px-3 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
                >
                  + 新規試験作成
                </button>
              }
            />
          ) : filteredExams.length === 0 ? (
            <EmptyState message="条件に一致する試験・演習はありません。" />
          ) : (
            <ul className="divide-y divide-mp-border rounded-lg border border-mp-border bg-mp-surface">
              {filteredExams.map((exam) => (
            <li key={exam.id} className="flex items-center gap-2 px-4 py-3 hover:bg-mp-surface-hover">
              <Link
                to={`/teacher/exams/${exam.id}`}
                className="flex flex-1 items-center justify-between gap-2"
              >
                <div>
                  <p className="font-bold">{exam.title}</p>
                  <p className="text-sm text-mp-muted">
                    問題数: {exam.taskCount} ・{' '}
                    {exam.mode === 'PRACTICE' ? '演習（時間制限なし）' : `制限時間: ${exam.timeLimitMinutes}分`}
                    {exam.courseName && ` ・ クラス: ${exam.courseName}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {!exam.canEdit && (
                    <span
                      className="rounded border border-mp-orange/60 px-2 py-1 text-xs font-bold text-mp-orange"
                      title="ほかの教員の試験です。編集できるのは作成者・共同担当者・管理者です。"
                    >
                      閲覧のみ
                    </span>
                  )}
                  {exam.mode === 'PRACTICE' && (
                    <span className="rounded border border-mp-cyan/50 px-2 py-1 text-xs font-bold text-mp-cyan">
                      演習
                    </span>
                  )}
                  <span
                    className={
                      exam.status === 'PUBLISHED'
                        ? 'rounded bg-mp-green px-2 py-1 text-xs font-bold text-mp-btn-fg'
                        : 'rounded border border-mp-border bg-mp-surface-hover px-2 py-1 text-xs text-mp-muted'
                    }
                  >
                    {STATUS_LABEL[exam.status]}
                  </span>
                </div>
              </Link>
              <button
                type="button"
                onClick={() => handleDuplicate(exam.id)}
                disabled={duplicatingId === exam.id}
                className="shrink-0 rounded border border-mp-border bg-mp-surface px-2 py-1 text-xs font-bold hover:bg-mp-surface-hover disabled:opacity-50"
              >
                {duplicatingId === exam.id ? '複製中...' : '複製'}
              </button>
              {exam.mode === 'EXAM' && (
                <button
                  type="button"
                  onClick={() => handleDuplicate(exam.id, true)}
                  disabled={duplicatingId === exam.id}
                  title="時間制限なしの演習セットとして、非公開でコピーします（復習用に過去の試験を開放するときなど）"
                  className="shrink-0 rounded border border-mp-border bg-mp-surface px-2 py-1 text-xs font-bold hover:bg-mp-surface-hover disabled:opacity-50"
                >
                  演習として複製
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
        </section>
      </main>
    </div>
  );
}

const SAMPLE_CONTENTS: Record<ExamMode, string> = {
  EXAM: '制限時間60分・受験1回の試験。「2つの整数の和」「偶数か奇数か」「最大値」（部分点あり）の3問、合計100点。',
  PRACTICE:
    '時間制限なしの演習（AIヒント2段階まで）。「Hello, World!」「1 から N までの合計」「FizzBuzz」の3問。',
};

// 作問サポート: one-click sample exam / practice set (server-side fixed content),
// created as DRAFT and opened for editing.
function CreateSampleForm() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<ExamMode>('EXAM');
  const [language, setLanguage] = useState<Language>('C');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { exam } = await createSampleExam(mode, language);
      navigate(`/teacher/exams/${exam.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'サンプルの作成に失敗しました。');
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-label="サンプルから作成"
      className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4"
    >
      <p className="mb-3 text-sm text-mp-muted">
        問題文・テストケース・解答例がそろったサンプルを下書きとして作成します。作成後に自由に編集できます。
      </p>
      <div className="mb-3 flex flex-wrap gap-4">
        <div>
          <label className="mb-1 block text-sm text-mp-muted" htmlFor="sample-mode">
            種類
          </label>
          <select
            id="sample-mode"
            className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
            value={mode}
            onChange={(e) => setMode(e.target.value as ExamMode)}
          >
            <option value="EXAM">サンプル試験</option>
            <option value="PRACTICE">サンプル演習</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm text-mp-muted" htmlFor="sample-language">
            解答言語
          </label>
          <select
            id="sample-language"
            className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {ALL_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {LANGUAGE_LABEL[lang]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="mb-3 text-sm">{SAMPLE_CONTENTS[mode]}</p>

      {error && (
        <p role="alert" className="mb-3 text-sm text-mp-red">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? '作成中...' : 'サンプルを作成する'}
      </button>
    </form>
  );
}

function CreateExamForm({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ExamMode>('EXAM');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(60);
  const [unlimitedAttempts, setUnlimitedAttempts] = useState(false);
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [courseId, setCourseId] = useState('');
  const [defaultLanguage, setDefaultLanguage] = useState<Language>('C');
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    listCourses()
      .then(({ courses }) => setCourses(courses))
      .catch(() => setCourses([]));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createExam({
        title,
        description: description || null,
        mode,
        timeLimitMinutes: mode === 'PRACTICE' ? null : timeLimitMinutes,
        maxAttempts: mode === 'PRACTICE' ? null : unlimitedAttempts ? null : maxAttempts,
        opensAt: mode === 'PRACTICE' ? null : datetimeLocalToIso(opensAt),
        closesAt: mode === 'PRACTICE' ? null : datetimeLocalToIso(closesAt),
        courseId: courseId || null,
        defaultLanguage,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '作成に失敗しました。');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-4"
    >
      <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-title">
        タイトル
      </label>
      <input
        id="exam-title"
        className="mb-3 w-full rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
      />

      <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-description">
        説明（任意）
      </label>
      <textarea
        id="exam-description"
        className="mb-3 w-full rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />

      <label className="mb-1 flex items-center text-sm text-mp-muted" htmlFor="exam-mode">
        モード
        <HelpPopover text={EXAM_MODE_HELP_TEXT} />
      </label>
      <select
        id="exam-mode"
        className="mb-3 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
        value={mode}
        onChange={(e) => setMode(e.target.value as ExamMode)}
      >
        <option value="EXAM">試験（時間制限あり）</option>
        <option value="PRACTICE">演習（時間制限なし・何度でも挑戦可）</option>
      </select>

      {mode === 'EXAM' && (
        <>
          <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-time-limit">
            制限時間（分）
          </label>
          <NumberInput
            id="exam-time-limit"
            integer
            min={1}
            max={10080}
            className="mb-3 w-32 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
            value={timeLimitMinutes}
            onValueChange={setTimeLimitMinutes}
            required
          />

          <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-max-attempts">
            受験可能回数
          </label>
          <div className="mb-3 flex items-center gap-3">
            <NumberInput
              id="exam-max-attempts"
              integer
              min={1}
              max={100}
              disabled={unlimitedAttempts}
              className="w-24 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg disabled:opacity-50"
              value={maxAttempts}
              onValueChange={setMaxAttempts}
            />
            <label className="flex items-center gap-1.5 text-sm text-mp-muted">
              <input
                type="checkbox"
                checked={unlimitedAttempts}
                onChange={(e) => setUnlimitedAttempts(e.target.checked)}
              />
              無制限
            </label>
          </div>
          <p className="mb-3 text-xs text-mp-muted">
            複数回受験できる場合、最後に提出した回の点数が成績になります。
          </p>
        </>
      )}

      <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-default-language">
        既定の解答言語
      </label>
      <select
        id="exam-default-language"
        className="mb-1 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
        value={defaultLanguage}
        onChange={(e) => setDefaultLanguage(e.target.value as Language)}
      >
        {ALL_LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {LANGUAGE_LABEL[lang]}
          </option>
        ))}
      </select>
      <p className="mb-3 text-xs text-mp-muted">
        新しく追加する問題の初期値として使われます（問題ごとに個別に変更できます）。
      </p>

      <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-course">
        クラス（任意）
      </label>
      <select
        id="exam-course"
        className="mb-3 rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
        value={courseId}
        onChange={(e) => setCourseId(e.target.value)}
      >
        <option value="">（クラスなし・全生徒に公開）</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.term ? `（${c.term}）` : ''}
          </option>
        ))}
      </select>

      {mode === 'EXAM' && (
        <div className="mb-3 flex flex-wrap gap-4">
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-opens-at">
              公開開始日時（任意）
            </label>
            <input
              id="exam-opens-at"
              type="datetime-local"
              className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
              value={opensAt}
              onChange={(e) => setOpensAt(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-mp-muted" htmlFor="exam-closes-at">
              受付終了日時（任意）
            </label>
            <input
              id="exam-closes-at"
              type="datetime-local"
              className="rounded border border-mp-border bg-mp-bg px-3 py-2 text-mp-fg"
              value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)}
            />
          </div>
        </div>
      )}

      {error && <p className="mb-3 text-sm text-mp-red">{error}</p>}

      <button
        type="submit"
        disabled={submitting}
        className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
      >
        {submitting ? '作成中...' : '作成する'}
      </button>
    </form>
  );
}
