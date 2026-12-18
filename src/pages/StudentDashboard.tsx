import { useEffect, useMemo, useState } from 'react';
import { Link } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { ProgressBar, ScoreBarChart } from '../components/DashboardCharts';
import { StatStrip } from '../components/layout/StatStrip';
import { getStudentExam, listStudentExams, startAttempt } from '../api/student';
import { StartExamDialog } from '../components/StartExamDialog';
import { AiFeatureCard } from '../components/AiFeatureCard';
import { PracticeShortcuts } from '../components/student/PracticeShortcuts';
import { AnnouncementsCard } from '../components/student/AnnouncementsCard';
import { scheduleLabel, sortExamsBySchedule, sortExamsForTrend } from '../lib/examSchedule';
import { SegmentedControl } from '../components/SegmentedControl';
import { filterPractice, PRACTICE_FILTER_OPTIONS, type PracticeFilter } from '../lib/practiceFilter';
import { listPracticeExams } from '../api/practice';
import {
  getRuntimeReadiness,
  prewarmClientRunner,
  type RunnerReadiness,
} from '../runner/clientRunner';
import { neededHeavyRuntimes, type HeavyRuntime } from '../lib/runtimeNeeds';
import { ApiError } from '../api/client';
import { LANGUAGE_LABEL } from '../lib/language';
import { formatDateTime } from '../lib/datetime';
import type { Language } from '../types/exam';
import type { StudentExamSummary } from '../types/student';
import type { PracticeExamSummary } from '../types/practice';

type Readiness = { c: RunnerReadiness; python: RunnerReadiness };

// Poll once per StudentDashboard mount and share the result between the
// summary card and each exam row's start-button gate, instead of each
// spinning up its own interval.
function useRuntimeReadiness(): Readiness {
  const [ready, setReady] = useState<Readiness>(getRuntimeReadiness());
  useEffect(() => {
    const id = setInterval(() => setReady(getRuntimeReadiness()), 1500);
    return () => clearInterval(id);
  }, []);
  return ready;
}

// Languages this exam needs that aren't ready yet — only C/Python ever need
// warm-up, so JS/TS/Java always come back clear.
function missingRuntimes(languages: Language[], ready: Readiness): Language[] {
  return languages.filter(
    (l) => (l === 'C' && ready.c !== 'ready') || (l === 'PYTHON' && ready.python !== 'ready'),
  );
}

const READINESS_LABEL: Record<RunnerReadiness, string> = {
  idle: '未取得',
  loading: '準備中...',
  ready: '準備完了',
  error: '取得に失敗',
};

const RUNTIME_ROW_LABEL: Record<HeavyRuntime, string> = {
  C: 'C（コンパイラ ~106MB）',
  PYTHON: 'Python（~10MB）',
};

// Shows (and offers to fetch) only the runtimes this student's exams and
// practice sets actually use; nothing at all when none are needed or once
// every needed one is ready (each exam row's start button already reflects
// readiness, so a "準備完了" card would only take space).
function RuntimeReadinessCard({ ready, needed }: { ready: Readiness; needed: HeavyRuntime[] }) {
  const stateOf = (l: HeavyRuntime) => (l === 'C' ? ready.c : ready.python);
  if (needed.every((l) => stateOf(l) === 'ready')) return null;
  const row = (label: string, state: RunnerReadiness) => (
    <span className="flex items-center gap-1">
      <span
        aria-hidden="true"
        className={
          state === 'ready'
            ? 'text-success'
            : state === 'error'
              ? 'text-danger'
              : state === 'loading'
                ? 'text-accent'
                : 'text-muted'
        }
      >
        {state === 'ready' ? '✓' : state === 'loading' ? '…' : state === 'error' ? '✗' : '·'}
      </span>
      {label}: {READINESS_LABEL[state]}
    </span>
  );

  return (
    <section className="card card--compact mb-6 text-sm">
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="font-bold text-muted">実行環境の準備状況</h2>
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-4 gap-y-1"
        >
          {needed.map((l) => (
            <span key={l}>{row(RUNTIME_ROW_LABEL[l], stateOf(l))}</span>
          ))}
        </div>
        <button
          type="button"
          onClick={() => needed.forEach((l) => prewarmClientRunner(l))}
          className="btn btn--sunken btn--xs text-xs"
        >
          今すぐ準備する
        </button>
      </div>
      <p className="text-xs text-muted">
        C / Python の問題は初回にランタイムのダウンロードが必要です（以降はブラウザにキャッシュ）。
        準備が終わるとこの表示は消えます。受験前に済ませておくと、最初の「実行」で待たされません。
      </p>
    </section>
  );
}

function attemptLimitLabel(exam: StudentExamSummary): string {
  if (exam.maxAttempts === null) return '受験回数: 無制限';
  return `受験回数: ${exam.attemptsUsed}/${exam.maxAttempts}`;
}

const UNSCOPED_COURSE_KEY = '__unscoped__';
function courseKey(id: string | null): string {
  return id ?? UNSCOPED_COURSE_KEY;
}

interface StudentCourseGroup {
  id: string | null;
  name: string;
  exams: StudentExamSummary[];
  practices: PracticeExamSummary[];
}

export function StudentDashboard() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [exams, setExams] = useState<StudentExamSummary[]>([]);
  const [practiceExams, setPracticeExams] = useState<PracticeExamSummary[]>([]);
  const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [practiceLoaded, setPracticeLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // 受験する → StartExamDialog first; the attempt starts only from its 開始する.
  const [confirmStart, setConfirmStart] = useState<StudentExamSummary | null>(null);
  // For the countdowns; ticks once a minute (they show minutes at most).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [practiceFilter, setPracticeFilter] = useState<PracticeFilter>('all');
  const ready = useRuntimeReadiness();

  useEffect(() => {
    listStudentExams()
      .then(({ exams }) => setExams(exams))
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : '試験一覧の取得に失敗しました。'),
      )
      .finally(() => setLoading(false));
    listPracticeExams()
      .then(({ exams }) => setPracticeExams(exams))
      .catch(() => setPracticeExams([]))
      .finally(() => setPracticeLoaded(true));
  }, []);

  const neededRuntimes = useMemo(
    () => (loading || !practiceLoaded ? [] : neededHeavyRuntimes(exams, practiceExams)),
    [loading, practiceLoaded, exams, practiceExams],
  );
  // Begin fetching the heavy client runtimes this student will need (clang
  // ~106MB, Pyodide ~10MB) so they're likely ready by the time a task opens —
  // but only those: in a 100-student Python class, prewarming clang too would
  // pull ~10GB through the campus network for nothing. Prewarm is idempotent.
  useEffect(() => {
    neededRuntimes.forEach((l) => prewarmClientRunner(l));
  }, [neededRuntimes]);

  async function enterFirstTask(examId: string) {
    const state = await getStudentExam(examId);
    if (state.exam.tasks.length === 0) {
      setError('この試験にはまだ問題が登録されていません。');
      return;
    }
    const drafted = state.attempt?.draftedTaskIds ?? [];
    const next = state.exam.tasks.find((t) => !drafted.includes(t.id)) ?? state.exam.tasks[0];
    navigate(`/student/exams/${examId}/tasks/${next.id}`);
  }

  async function handleResume(examId: string) {
    setBusyId(examId);
    setError(null);
    try {
      await enterFirstTask(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の再開に失敗しました。');
    } finally {
      setBusyId(null);
    }
  }

  async function handleStartNew(examId: string) {
    setBusyId(examId);
    setError(null);
    try {
      await startAttempt(examId);
      await enterFirstTask(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の開始に失敗しました。');
      setConfirmStart(null);
    } finally {
      setBusyId(null);
    }
  }

  const courseGroups = useMemo<StudentCourseGroup[]>(() => {
    const map = new Map<string, StudentCourseGroup>();
    const ensure = (courseId: string | null, courseName: string | null) => {
      const k = courseKey(courseId);
      let g = map.get(k);
      if (!g) {
        g = {
          id: courseId,
          name: courseName ?? '共通（クラス未設定）',
          exams: [],
          practices: [],
        };
        map.set(k, g);
      }
      return g;
    };

    // The score chart is a trend: exams in the order the student submitted
    // them, then the ones without a score yet (oldest first).
    const sortedExams = sortExamsForTrend(exams.filter((e) => !e.isTrial));
    for (const ex of sortedExams) {
      ensure(ex.courseId, ex.courseName).exams.push(ex);
    }
    for (const p of practiceExams) {
      ensure(p.courseId, p.courseName).practices.push(p);
    }

    return [...map.values()].sort((a, b) => {
      if (a.id === null && b.id !== null) return 1;
      if (a.id !== null && b.id === null) return -1;
      return a.name.localeCompare(b.name, 'ja');
    });
  }, [exams, practiceExams]);

  const selectedCourse = useMemo(() => {
    if (courseGroups.length === 0) return null;
    return courseGroups.find((g) => courseKey(g.id) === selectedCourseKey) ?? courseGroups[0];
  }, [courseGroups, selectedCourseKey]);

  const kpi = useMemo(() => {
    // お試し試験 don't count toward the record.
    const graded = exams.filter((e) => !e.isTrial);
    const submittedExams = graded.filter((e) => e.attemptsUsed > 0);
    const inProgressCount = exams.filter((e) => e.hasInProgress).length;
    const gradingCount = exams.filter((e) => e.grading).length;
    const scoredExams = graded.filter(
      (e) => e.latestScore !== null && e.totalPoints > 0 && !e.hasInProgress && !e.grading,
    );
    const avgExamRate =
      scoredExams.length > 0
        ? Math.round(
            (scoredExams.reduce((sum, e) => sum + (e.latestScore! / e.totalPoints) * 100, 0) /
              scoredExams.length) *
              10,
          ) / 10
        : null;

    const totalPracticeTasks = practiceExams.reduce((sum, p) => sum + p.taskCount, 0);
    const solvedPracticeTasks = practiceExams.reduce((sum, p) => sum + p.solvedTaskCount, 0);
    const practiceRate =
      totalPracticeTasks > 0
        ? Math.round((solvedPracticeTasks / totalPracticeTasks) * 1000) / 10
        : 0;
    const totalPracticeSubmissions = practiceExams.reduce((sum, p) => sum + p.submissionCount, 0);
    const activePracticeSets = practiceExams.filter((p) => p.submissionCount > 0).length;

    return {
      submittedExamCount: submittedExams.length,
      gradedExamCount: graded.length,
      inProgressCount,
      gradingCount,
      avgExamRate,
      scoredExamCount: scoredExams.length,
      totalPracticeTasks,
      solvedPracticeTasks,
      practiceRate,
      totalPracticeSubmissions,
      activePracticeSets,
    };
  }, [exams, practiceExams]);

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード' }]} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="生徒ダッシュボード" description={`ようこそ、${profile?.displayName ?? ''} さん。`} />

        <div className="main-aside">
          <div className="main-aside__main">
        <AnnouncementsCard />
        <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />

        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

        <section className="page-section" aria-labelledby="exam-list-heading">
          <div className="section-header">
            <h2 id="exam-list-heading" className="section-header__title">試験一覧</h2>
          </div>
          {loading ? (
            <SkeletonRows />
          ) : exams.length === 0 ? (
            <EmptyState message="現在受験できる試験はありません。" />
          ) : (
            <ul className="card card--flush card--divided">
              {sortExamsBySchedule(exams).map((exam) => {
                const busy = busyId === exam.id;
                const schedule = scheduleLabel(exam, now);
                // Only gate a *fresh* start — an attempt already in progress has
                // its clock running, so blocking resume would just burn more of
                // the student's exam time waiting instead of less.
                const missing = exam.hasInProgress ? [] : missingRuntimes(exam.languages, ready);
                const blockedByRuntime = missing.length > 0;
                return (
                  <li
                    key={exam.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div>
                      <p className="font-bold">
                        {exam.title}
                        {exam.courseName && (
                          <span className="well ml-2 px-1.5 py-0.5 text-xs font-normal text-muted">
                            {exam.courseName}
                          </span>
                        )}
                        {exam.isNew && <span className="badge badge--highlight ml-2 text-xs">新着</span>}
                        {exam.isTrial && (
                          <span
                            className="badge badge--neutral ml-2 text-xs"
                            title="操作に慣れるための試験です。成績の平均には含まれません。"
                          >
                            お試し
                          </span>
                        )}
                        {exam.hasInProgress && (
                          <span className="badge badge--accent badge--solid ml-2 text-xs">
                            受験中
                          </span>
                        )}
                        {exam.grading && (
                          <span className="badge badge--highlight badge--solid ml-2 text-xs">
                            採点中
                          </span>
                        )}
                      </p>
                      {exam.description && (
                        <p className="whitespace-pre-wrap text-sm text-muted">{exam.description}</p>
                      )}
                      <p className="text-sm text-muted">
                        問題数: {exam.taskCount} ・ 制限時間: {exam.timeLimitMinutes}分 ・{' '}
                        {attemptLimitLabel(exam)}
                        {exam.latestScore !== null &&
                          ` ・ 前回: ${exam.latestScore}/${exam.totalPoints}点`}
                      </p>
                      {exam.notYetOpen && (
                        <p className="text-sm font-bold text-warning">
                          公開開始: {formatDateTime(exam.opensAt, '')}
                        </p>
                      )}
                      {schedule && (
                        <p
                          className={`text-sm font-bold ${
                            schedule.tone === 'danger'
                              ? 'text-danger'
                              : schedule.tone === 'warning'
                                ? 'text-warning'
                                : 'text-muted'
                          }`}
                        >
                          {schedule.text}
                        </p>
                      )}
                      {!exam.notYetOpen && exam.closed && (
                        <p className="text-sm font-bold text-danger">
                          受付終了（{formatDateTime(exam.closesAt, '')}）
                        </p>
                      )}
                      {!exam.notYetOpen && !exam.closed && exam.closesAt && (
                        <p className="text-sm text-muted">受付終了: {formatDateTime(exam.closesAt, '')}</p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      {exam.attemptsUsed > 0 && !exam.hasInProgress && (
                        <button
                          type="button"
                          onClick={() => navigate(`/student/exams/${exam.id}/finished`)}
                          className="btn btn--lg"
                        >
                          結果を見る
                        </button>
                      )}
                      {exam.hasInProgress ? (
                        <button
                          type="button"
                          onClick={() => handleResume(exam.id)}
                          disabled={busy}
                          className="btn btn--primary btn--lg"
                        >
                          {busy ? '読み込み中...' : '受験を再開する'}
                        </button>
                      ) : exam.canStart ? (
                        <div className="flex flex-col items-end gap-1">
                          <button
                            type="button"
                            onClick={() => setConfirmStart(exam)}
                            disabled={busy || blockedByRuntime}
                            title={
                              blockedByRuntime
                                ? `${missing.map((l) => LANGUAGE_LABEL[l]).join('・')} の実行環境の準備が完了するまで開始できません（試験時間の浪費を防ぐため）。`
                                : undefined
                            }
                            className="btn btn--primary btn--lg"
                          >
                            {busy
                              ? '読み込み中...'
                              : blockedByRuntime
                                ? '準備中...'
                                : exam.attemptsUsed > 0
                                  ? 'もう一度受験する'
                                  : '受験する'}
                          </button>
                          {blockedByRuntime && (
                            <button
                              type="button"
                              onClick={() => missing.forEach((l) => prewarmClientRunner(l))}
                              className="text-xs font-bold text-accent underline hover:opacity-80"
                            >
                              今すぐ準備する（{missing.map((l) => LANGUAGE_LABEL[l]).join('・')}）
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="page-section" aria-labelledby="practice-list-heading">
          <div className="section-header">
            <h2 id="practice-list-heading" className="section-header__title">演習</h2>
            {practiceExams.length > 0 && (
              <SegmentedControl
                label="演習の絞り込み"
                options={PRACTICE_FILTER_OPTIONS}
                value={practiceFilter}
                onChange={setPracticeFilter}
              />
            )}
          </div>
          {profile && <PracticeShortcuts userId={profile.id} />}
          {practiceExams.length === 0 ? (
            <p className="text-sm text-muted">現在利用できる演習セットはありません。</p>
          ) : filterPractice(practiceExams, practiceFilter).length === 0 ? (
            <p className="text-sm text-muted">該当する演習セットはありません。</p>
          ) : (
            <ul className="card card--flush card--divided">
              {filterPractice(practiceExams, practiceFilter).map((exam) => {
                const pct =
                  exam.taskCount > 0 ? Math.round((exam.solvedTaskCount / exam.taskCount) * 100) : 0;
                const done = exam.taskCount > 0 && exam.solvedTaskCount >= exam.taskCount;
                return (
                  <li key={exam.id}>
                    <Link
                      to={`/student/practice/exams/${exam.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-raised"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">
                          {exam.title}
                          {exam.courseName && (
                            <span className="well ml-2 px-1.5 py-0.5 text-xs font-normal text-muted">
                              {exam.courseName}
                            </span>
                          )}
                          {exam.isNew && <span className="badge badge--highlight ml-2 text-xs">新着</span>}
                        </p>
                        {exam.description && <p className="text-sm text-muted">{exam.description}</p>}
                        <p className="text-sm text-muted">
                          問題数: {exam.taskCount} ・ 合計 {exam.totalPoints}点 ・ 時間制限なし
                          {exam.submissionCount > 0 && ` ・ 提出 ${exam.submissionCount}回`}
                        </p>
                        {exam.taskCount > 0 && (
                          <div className="mt-2 flex max-w-xs items-center gap-2">
                            <ProgressBar
                              value={pct}
                              label={`${exam.title} の正解進捗 ${pct}%`}
                              colorClass={done ? 'bg-success' : 'bg-accent'}
                              size="sm"
                            />
                            <span className="shrink-0 text-xs font-semibold tabular-nums text-muted">
                              {exam.solvedTaskCount}/{exam.taskCount}
                            </span>
                          </div>
                        )}
                      </div>
                      <span
                        className={`rounded border px-2 py-1 text-xs font-bold ${
                          done
                            ? 'border-success-soft bg-success-soft text-success'
                            : 'border-accent-soft text-accent'
                        }`}
                      >
                        {done ? '完了' : '演習'}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
          </div>

          <aside aria-labelledby="progress-heading" className="space-y-3">
            <div className="section-header">
              <h2 id="progress-heading" className="section-header__title">学習の記録</h2>
            </div>
        {!loading && (exams.length > 0 || practiceExams.length > 0) && (
          <section aria-label="学習サマリー">
            <StatStrip
              compact
              label="学習サマリー"
              items={[
                {
                  label: '受験済み試験',
                  value: `${kpi.submittedExamCount} / ${kpi.gradedExamCount}`,
                  sub:
                    kpi.inProgressCount > 0
                      ? `受験中 ${kpi.inProgressCount}件`
                      : kpi.gradingCount > 0
                        ? `採点中 ${kpi.gradingCount}件`
                        : undefined,
                },
                {
                  label: '試験の平均得点率',
                  value: kpi.avgExamRate !== null ? `${kpi.avgExamRate}%` : '—',
                  sub: kpi.scoredExamCount > 0 ? `採点済み ${kpi.scoredExamCount}件の平均` : undefined,
                },
                {
                  label: '演習の正解問題数',
                  value: `${kpi.solvedPracticeTasks} / ${kpi.totalPracticeTasks}`,
                  sub: kpi.totalPracticeTasks > 0 ? `達成率 ${kpi.practiceRate}%` : undefined,
                },
                {
                  label: '演習の提出回数',
                  value: `${kpi.totalPracticeSubmissions}回`,
                  sub: `${kpi.activePracticeSets} / ${practiceExams.length} セットに取り組み中`,
                },
              ]}
            />
          </section>
        )}
        {!loading && courseGroups.length > 0 && selectedCourse && (
          <div className="space-y-3">
              {courseGroups.length === 1 && <p className="text-sm font-bold">{selectedCourse.name}</p>}
              {courseGroups.length > 1 && (
                <div role="group" aria-label="講義を選択" className="flex flex-wrap gap-1.5">
                  {courseGroups.map((g) => {
                    const key = courseKey(g.id);
                    const active = key === courseKey(selectedCourse.id);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedCourseKey(key)}
                        className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                          active
                            ? 'border-accent bg-accent text-on-accent'
                            : 'border-default bg-surface text-default hover:bg-raised'
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {/* 左: 講義ごとの試験成績グラフ */}
              <div className="main-aside__cards">
              <div className="card">
                <div className="card__header">
                  <h3 className="card__title">試験の成績</h3>
                  <span className="card__meta">{selectedCourse.exams.length}件</span>
                </div>
                <ScoreBarChart
                  caption={`${selectedCourse.name} の得点率の推移（受験した順）`}
                  primarySeriesName="得点率"
                  averageLabel="自分の平均"
                  secondarySeriesName={
                    selectedCourse.exams.some((ex) => ex.classAverageScore !== null) ? 'クラス平均' : undefined
                  }
                  emptyMessage="この講義に公開中の試験はありません。"
                  items={selectedCourse.exams.map((ex) => {
                    const hasScore =
                      ex.latestScore !== null &&
                      ex.totalPoints > 0 &&
                      !ex.hasInProgress &&
                      !ex.grading;
                    const rate = hasScore
                      ? Math.round((ex.latestScore! / ex.totalPoints) * 1000) / 10
                      : null;
                    const statusBadge = ex.hasInProgress
                      ? '受験中'
                      : ex.grading
                        ? '採点中'
                        : ex.attemptsUsed === 0
                          ? '未受験'
                          : undefined;
                    const average =
                      ex.classAverageScore !== null && ex.totalPoints > 0
                        ? Math.round((ex.classAverageScore / ex.totalPoints) * 1000) / 10
                        : null;
                    return {
                      id: ex.id,
                      label: ex.title,
                      primaryValue: rate,
                      primaryLabel: hasScore
                        ? `${rate}%（${ex.latestScore}/${ex.totalPoints}点）`
                        : statusBadge ?? '—',
                      secondaryValue: average,
                      secondaryLabel: average !== null ? `${average}%` : '—',
                      href:
                        ex.attemptsUsed > 0 && !ex.hasInProgress
                          ? `/student/exams/${ex.id}/finished`
                          : undefined,
                      statusBadge,
                    };
                  })}
                />
              </div>

              {/* 右: 講義ごとの演習進捗 */}
              <div className="card">
                <div className="card__header">
                  <h3 className="card__title">演習の進行状況</h3>
                  <span className="card__meta">{selectedCourse.practices.length}セット</span>
                </div>
                {selectedCourse.practices.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted">
                    この講義に公開中の演習はありません。
                  </p>
                ) : (
                  <ul className="space-y-4">
                    {selectedCourse.practices.map((p) => {
                      const pct =
                        p.taskCount > 0 ? Math.round((p.solvedTaskCount / p.taskCount) * 100) : 0;
                      const done = p.taskCount > 0 && p.solvedTaskCount >= p.taskCount;
                      return (
                        <li key={p.id}>
                          <div className="mb-1.5 flex items-baseline justify-between gap-2">
                            <Link
                              to={`/student/practice/exams/${p.id}`}
                              className="link min-w-0 truncate text-sm font-bold"
                              title={p.title}
                            >
                              {p.title}
                            </Link>
                            <span
                              className={`shrink-0 text-xs font-bold tabular-nums ${
                                done ? 'text-success' : 'text-default'
                              }`}
                            >
                              {p.solvedTaskCount} / {p.taskCount} 問
                            </span>
                          </div>
                          <ProgressBar
                            value={pct}
                            label={`${p.title} の演習進捗 ${pct}%`}
                            colorClass={done ? 'bg-success' : 'bg-accent'}
                            size="sm"
                          />
                          <p className="mt-1.5 text-xs text-muted">
                            着手 {p.attemptedTaskCount}/{p.taskCount}問 ・ 提出 {p.submissionCount}回
                            {p.lastSubmittedAt && ` ・ 最終 ${formatDateTime(p.lastSubmittedAt, '')}`}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              </div>
          </div>
        )}
            {!loading && exams.length === 0 && practiceExams.length === 0 && (
              <p className="text-sm text-muted">試験や演習に取り組むと、ここに成績と進み具合が表示されます。</p>
            )}

            <AiFeatureCard audience="STUDENT" />
          </aside>
        </div>
      </main>

      <StartExamDialog
        exam={confirmStart}
        starting={confirmStart !== null && busyId === confirmStart.id}
        onStart={() => confirmStart && void handleStartNew(confirmStart.id)}
        onCancel={() => setConfirmStart(null)}
      />
    </div>
  );
}
