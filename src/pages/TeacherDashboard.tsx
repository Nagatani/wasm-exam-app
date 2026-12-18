import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { NumberInput } from '../components/NumberInput';
import { Link } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { AiFeatureCard } from '../components/AiFeatureCard';
import { PageHeader } from '../components/layout/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { SegmentedControl } from '../components/SegmentedControl';
import { MenuButton } from '../components/MenuButton';
import { MoreIcon } from '../components/layout/icons';
import { HelpPopover } from '../components/HelpPopover';
import { ProgressBar, ScoreBarChart } from '../components/DashboardCharts';
import { StatStrip } from '../components/layout/StatStrip';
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
  const importInputRef = useRef<HTMLInputElement>(null);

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

  const gradingCount = dashboard
    ? dashboard.courses.reduce((n, c) => n + c.exams.reduce((m, ex) => m + ex.gradingCount, 0), 0)
    : 0;

  function openForm(which: 'create' | 'sample') {
    setShowCreateForm(which === 'create');
    setShowSampleForm(which === 'sample');
  }

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード' }]} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="教師ダッシュボード" description={`ようこそ、${profile?.displayName ?? ''} さん。`} />

        {dashboard && (
          <section aria-label="概要統計" className="page-section">
            <StatStrip
              label="概要"
              items={[
                {
                  label: '公開中の試験',
                  value: `${dashboard.overview.publishedExams}件`,
                },
                { label: '公開中の演習', value: `${dashboard.overview.publishedPractices}件` },
                {
                  label: '非公開（下書き）',
                  value: `${dashboard.overview.draftCount}件`,
                },
                {
                  label: '採点中',
                  value: `${gradingCount}人`,
                  sub: gradingCount > 0 ? '採点が終わるまでお待ちください' : undefined,
                  tone: gradingCount > 0 ? 'warning' : undefined,
                },
                {
                  label: '登録生徒数',
                  value: `${dashboard.overview.totalStudents}人`,
                  sub: `${dashboard.overview.totalCourses}クラス`,
                },
              ]}
            />
          </section>
        )}

        <div className="page-section main-aside">
          <section aria-labelledby="exam-list-heading" className="main-aside__main">
            <div className="section-header">
              <div className="section-header__titles">
                <h2 id="exam-list-heading" className="section-header__title">試験・演習</h2>
                {exams.length > 0 && <span className="section-header__meta">{exams.length}件</span>}
              </div>
              <div className="section-header__actions">
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json"
                  aria-label="試験のJSONファイル"
                  className="sr-only"
                  tabIndex={-1}
                  disabled={importing}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void handleImportExamFile(file);
                  }}
                />
                <MenuButton
                  label={importing ? 'インポート中...' : '+ 新規作成'}
                  className="btn btn--primary"
                  items={[
                    {
                      label: '空の試験・演習を作成',
                      description: 'タイトルと形式を決めて、問題を1つずつ追加します',
                      onSelect: () => openForm('create'),
                    },
                    {
                      label: 'サンプルから作成',
                      description: '問題・テスト・解答例がそろった3問のサンプル',
                      onSelect: () => openForm('sample'),
                    },
                    {
                      label: 'JSONからインポート',
                      description: 'エクスポートした試験ファイルを読み込みます',
                      disabled: importing,
                      onSelect: () => importInputRef.current?.click(),
                    },
                  ]}
                />
              </div>
            </div>

            {showSampleForm && <CreateSampleForm onCancel={() => setShowSampleForm(false)} />}

            {showCreateForm && (
              <CreateExamForm
                onCancel={() => setShowCreateForm(false)}
                onCreated={() => {
                  setShowCreateForm(false);
                  loadExams();
                }}
              />
            )}

            {importMsg && (
              <p role="status" className="mb-2 text-sm font-bold text-success">
                {importMsg}
              </p>
            )}
            {importWarn && (
              <p role="status" className="mb-2 text-sm text-caution">
                {importWarn}
              </p>
            )}
            {importError && (
              <p role="alert" className="mb-2 text-sm text-danger">
                {importError}
              </p>
            )}
            {error && (
              <p role="alert" className="mb-2 text-sm text-danger">
                {error}
              </p>
            )}

            {exams.length > 0 && (
              <search aria-label="試験一覧の絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
                <SegmentedControl
                  label="種別で絞り込み"
                  options={[
                    ['ALL', 'すべて'],
                    ['EXAM', '試験'],
                    ['PRACTICE', '演習'],
                  ]}
                  value={listModeFilter}
                  onChange={setListModeFilter}
                />
                {(listCourseOptions.entries.length > 0 || listCourseOptions.hasUnscoped) && (
                  <select
                    aria-label="講義で絞り込み"
                    value={listCourseFilter}
                    onChange={(e) => setListCourseFilter(e.target.value)}
                    className="input input--sm input--surface text-xs px-2.5 py-1.5"
                  >
                    <option value="ALL">すべての講義</option>
                    {listCourseOptions.entries.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                    {listCourseOptions.hasUnscoped && <option value={UNSCOPED_KEY}>共通（クラス未設定）</option>}
                  </select>
                )}
                {filteredExams.length !== exams.length && (
                  <span className="text-xs text-muted">
                    表示 {filteredExams.length} / {exams.length} 件
                  </span>
                )}
              </search>
            )}

            {loading ? (
              <SkeletonRows />
            ) : exams.length === 0 ? (
              <EmptyState
                message="まだ試験が登録されていません。"
                action={
                  <button type="button" onClick={() => openForm('create')} className="btn btn--primary">
                    + 新規作成
                  </button>
                }
              />
            ) : filteredExams.length === 0 ? (
              <EmptyState message="条件に一致する試験・演習はありません。" />
            ) : (
              <ul className="card card--flush card--divided">
                {filteredExams.map((exam) => (
                  <li key={exam.id} className="list-row">
                    <Link to={`/teacher/exams/${exam.id}`} className="list-row__main">
                      <span className="list-row__title">{exam.title}</span>
                      <span className="list-row__meta">
                        {exam.mode === 'PRACTICE' ? '演習（時間制限なし）' : `試験 ${exam.timeLimitMinutes}分`} ・ {exam.taskCount}問
                        {exam.courseName ? ` ・ ${exam.courseName}` : ' ・ クラス未設定'}
                      </span>
                    </Link>
                    <span className="list-row__badges">
                      {exam.isTrial && (
                        <span className="badge badge--neutral" title="操作体験用の試験。成績の平均・提出率には含めません。">
                          お試し
                        </span>
                      )}
                      {!exam.canEdit && (
                        <span
                          className="badge badge--warning"
                          title="ほかの教員の試験です。編集できるのは作成者・共同担当者・管理者です。"
                        >
                          閲覧のみ
                        </span>
                      )}
                      <span
                        className={
                          exam.status === 'PUBLISHED' ? 'badge badge--success badge--solid' : 'badge badge--neutral'
                        }
                      >
                        {STATUS_LABEL[exam.status]}
                      </span>
                    </span>
                    <MenuButton
                      label={<MoreIcon />}
                      ariaLabel={`「${exam.title}」のその他の操作`}
                      className="icon-btn icon-btn--boxed"
                      items={[
                        {
                          label: duplicatingId === exam.id ? '複製中...' : '複製',
                          description: '非公開のコピーを作ります',
                          disabled: duplicatingId === exam.id,
                          onSelect: () => void handleDuplicate(exam.id),
                        },
                        ...(exam.mode === 'EXAM'
                          ? [
                              {
                                label: '演習として複製',
                                description: '時間制限なしの演習セットとして非公開でコピーします（復習用など）',
                                disabled: duplicatingId === exam.id,
                                onSelect: () => void handleDuplicate(exam.id, true),
                              },
                            ]
                          : []),
                      ]}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside aria-labelledby="course-overview-heading" className="main-aside__aside">
            <div className="section-header">
              <h2 id="course-overview-heading" className="section-header__title">クラスの状況</h2>
            </div>
            {!dashboard ? null : dashboard.courses.length === 0 || !selectedCourse ? (
              <p className="text-sm text-muted">
                クラスがまだありません。<Link to="/teacher/courses" className="link">クラス管理</Link>
                から作成して生徒を登録すると、ここにクラスごとの状況が表示されます。
              </p>
            ) : (
              <div className="space-y-3">
                {dashboard.courses.length > 1 && (
                  <select
                    aria-label="クラスを選択"
                    value={courseKey(selectedCourse.id)}
                    onChange={(e) => setSelectedCourseKey(e.target.value)}
                    className="input input--sm w-full"
                  >
                    {dashboard.courses.map((c) => (
                      <option key={courseKey(c.id)} value={courseKey(c.id)}>
                        {c.name}
                        {c.term ? `（${c.term}）` : ''}・{c.studentCount}人
                      </option>
                    ))}
                  </select>
                )}
                {dashboard.courses.length === 1 && (
                  <p className="text-sm">
                    <span className="font-bold">{selectedCourse.name}</span>
                    {selectedCourse.term && <span className="text-muted">（{selectedCourse.term}）</span>}
                    <span className="text-muted"> ・ {selectedCourse.studentCount}人</span>
                  </p>
                )}

                <div className="main-aside__cards">
                <div className="card">
                  <div className="card__header">
                    <h3 className="card__title">試験の成績・提出率</h3>
                    <span className="card__meta">{selectedCourse.exams.length}件</span>
                  </div>
                  <ScoreBarChart
                    caption={`${selectedCourse.name} の公開試験ごとの平均得点率と提出率`}
                    primarySeriesName="平均得点率"
                    secondarySeriesName="提出率"
                    emptyMessage="公開中の試験はありません。"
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

                <div className="card">
                  <div className="card__header">
                    <h3 className="card__title">演習の進行状況</h3>
                    <span className="card__meta">{selectedCourse.practices.length}セット</span>
                  </div>
                  {selectedCourse.practices.length === 0 ? (
                    <p className="text-sm text-muted">公開中の演習はありません。</p>
                  ) : (
                    <ul className="space-y-4">
                      {selectedCourse.practices.map((p) => (
                        <li key={p.id}>
                          <div className="mb-1.5 flex items-baseline justify-between gap-2">
                            <Link
                              to={`/teacher/exams/${p.id}/practice-stats`}
                              className="link min-w-0 truncate text-sm font-bold"
                              title={p.title}
                            >
                              {p.title}
                            </Link>
                            <span className="shrink-0 text-xs font-bold tabular-nums">{p.avgProgressRate}%</span>
                          </div>
                          <ProgressBar
                            value={p.avgProgressRate}
                            label={`${p.title} の平均進捗率 ${p.avgProgressRate}%`}
                            colorClass="bg-success"
                            size="sm"
                          />
                          <p className="mt-1.5 text-xs text-muted">
                            取り組み {p.activeStudentCount}/{selectedCourse.studentCount}人 ・ 全問正解{' '}
                            {p.completedStudentCount}人 ・ 提出 {p.totalSubmissions}回
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                </div>
              </div>
            )}

            <div className="mt-4">
              <AiFeatureCard audience="TEACHER" />
            </div>
          </aside>
        </div>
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

function CreateSampleForm({ onCancel }: { onCancel: () => void }) {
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
      className="card mb-4"
    >
      <FormHeader title="サンプルから作成" onCancel={onCancel} />
      <p className="mb-3 text-sm text-muted">
        問題文・テストケース・解答例がそろったサンプルを下書きとして作成します。作成後に自由に編集できます。
      </p>
      <div className="mb-3 flex flex-wrap gap-4">
        <div>
          <label className="field-label" htmlFor="sample-mode">
            種類
          </label>
          <select
            id="sample-mode"
            className="input"
            value={mode}
            onChange={(e) => setMode(e.target.value as ExamMode)}
          >
            <option value="EXAM">サンプル試験</option>
            <option value="PRACTICE">サンプル演習</option>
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
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="btn btn--primary btn--lg"
      >
        {submitting ? '作成中...' : 'サンプルを作成する'}
      </button>
    </form>
  );
}

function CreateExamForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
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
      aria-label="新しい試験・演習"
      className="card mb-4"
    >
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
      <select
        id="exam-mode"
        className="input mb-3"
        value={mode}
        onChange={(e) => setMode(e.target.value as ExamMode)}
      >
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
          <p className="mb-3 text-xs text-muted">
            複数回受験できる場合、最後に提出した回の点数が成績になります。
          </p>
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
      <select
        id="exam-course"
        className="input mb-3"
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
        </div>
      )}

      {error && <p className="mb-3 text-sm text-danger">{error}</p>}

      <button
        type="submit"
        disabled={submitting}
        className="btn btn--primary btn--lg"
      >
        {submitting ? '作成中...' : '作成する'}
      </button>
    </form>
  );
}
