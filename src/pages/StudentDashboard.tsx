import { useEffect, useMemo, useState } from 'react';
import { Link } from '../lib/router';
import { useNavigate } from '../lib/routerContext';
import { useAuth } from '../contexts/useAuth';
import { AppHeader } from '../components/AppHeader';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { KpiCard, ProgressBar, ScoreBarChart } from '../components/DashboardCharts';
import { getStudentExam, listStudentExams, startAttempt } from '../api/student';
import { StartExamDialog } from '../components/StartExamDialog';
import { listPracticeExams } from '../api/practice';
import {
  getRuntimeReadiness,
  prewarmClientRunner,
  type RunnerReadiness,
} from '../runner/clientRunner';
import { neededHeavyRuntimes, type HeavyRuntime } from '../lib/runtimeNeeds';
import { ApiError } from '../api/client';
import { LANGUAGE_LABEL } from '../lib/language';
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
// practice sets actually use; nothing at all when none are needed.
function RuntimeReadinessCard({ ready, needed }: { ready: Readiness; needed: HeavyRuntime[] }) {
  if (needed.length === 0) return null;
  const row = (label: string, state: RunnerReadiness) => (
    <span className="flex items-center gap-1">
      <span
        aria-hidden="true"
        className={
          state === 'ready'
            ? 'text-mp-green'
            : state === 'error'
              ? 'text-mp-red'
              : state === 'loading'
                ? 'text-mp-cyan'
                : 'text-mp-muted'
        }
      >
        {state === 'ready' ? '✓' : state === 'loading' ? '…' : state === 'error' ? '✗' : '·'}
      </span>
      {label}: {READINESS_LABEL[state]}
    </span>
  );

  return (
    <section className="mb-6 rounded-lg border border-mp-border bg-mp-surface p-3 text-sm">
      <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="font-bold text-mp-muted">実行環境の準備状況</h2>
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-4 gap-y-1"
        >
          {needed.map((l) => (
            <span key={l}>{row(RUNTIME_ROW_LABEL[l], l === 'C' ? ready.c : ready.python)}</span>
          ))}
        </div>
        <button
          type="button"
          onClick={() => needed.forEach((l) => prewarmClientRunner(l))}
          className="rounded border border-mp-border bg-mp-bg px-2 py-0.5 text-xs font-bold hover:bg-mp-surface-hover"
        >
          今すぐ準備する
        </button>
      </div>
      <p className="text-xs text-mp-muted">
        C / Python の問題は初回にランタイムのダウンロードが必要です（以降はブラウザにキャッシュ）。
        受験前にこの表示が「準備完了」になっていると、最初の「実行」で待たされません。
      </p>
    </section>
  );
}

function attemptLimitLabel(exam: StudentExamSummary): string {
  if (exam.maxAttempts === null) return '受験回数: 無制限';
  return `受験回数: ${exam.attemptsUsed}/${exam.maxAttempts}`;
}

function fmt(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('ja-JP') : '';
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

    // Show exams chronologically (oldest -> newest) in the score chart.
    const sortedExams = [...exams].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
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
    const submittedExams = exams.filter((e) => e.attemptsUsed > 0);
    const inProgressCount = exams.filter((e) => e.hasInProgress).length;
    const gradingCount = exams.filter((e) => e.grading).length;
    const scoredExams = exams.filter(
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
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <AppHeader title="生徒ダッシュボード" />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <p className="mb-4 text-mp-muted">ようこそ、{profile?.displayName} さん。</p>

        {!loading && (exams.length > 0 || practiceExams.length > 0) && (
          <section aria-label="学習サマリー" className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="受験済み試験"
              value={`${kpi.submittedExamCount} / ${exams.length}`}
              sub={
                kpi.inProgressCount > 0
                  ? `受験中 ${kpi.inProgressCount}件`
                  : kpi.gradingCount > 0
                    ? `採点中 ${kpi.gradingCount}件`
                    : '公開中の試験'
              }
              accent="cyan"
            />
            <KpiCard
              label="試験の平均得点率"
              value={kpi.avgExamRate !== null ? `${kpi.avgExamRate}%` : '—'}
              sub={
                kpi.scoredExamCount > 0
                  ? `採点済み ${kpi.scoredExamCount}件の平均`
                  : '採点済みの試験なし'
              }
              accent="purple"
            />
            <KpiCard
              label="演習の正解問題数"
              value={`${kpi.solvedPracticeTasks} / ${kpi.totalPracticeTasks}`}
              sub={
                kpi.totalPracticeTasks > 0 ? `達成率 ${kpi.practiceRate}%` : '演習問題なし'
              }
              accent="green"
            />
            <KpiCard
              label="演習の提出回数"
              value={`${kpi.totalPracticeSubmissions}回`}
              sub={`${kpi.activePracticeSets} / ${practiceExams.length} セットに取り組み中`}
              accent="yellow"
            />
          </section>
        )}

        {!loading && courseGroups.length > 0 && selectedCourse && (
          <section className="mb-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">講義ごとの成績・演習の進捗</h2>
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
                            ? 'border-mp-cyan bg-mp-cyan text-mp-btn-fg'
                            : 'border-mp-border bg-mp-surface text-mp-fg hover:bg-mp-surface-hover'
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* 左: 講義ごとの試験成績グラフ */}
              <div className="rounded-lg border border-mp-border bg-mp-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-mp-fg">
                    試験の成績（{selectedCourse.name}）
                  </h3>
                  <span className="text-xs text-mp-muted">{selectedCourse.exams.length}件</span>
                </div>
                <ScoreBarChart
                  caption={`${selectedCourse.name} の試験ごとの得点率`}
                  primarySeriesName="得点率"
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
                    return {
                      id: ex.id,
                      label: ex.title,
                      primaryValue: rate,
                      primaryLabel: hasScore
                        ? `${rate}%（${ex.latestScore}/${ex.totalPoints}点）`
                        : statusBadge ?? '—',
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
                    この講義に公開中の演習はありません。
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {selectedCourse.practices.map((p) => {
                      const pct =
                        p.taskCount > 0 ? Math.round((p.solvedTaskCount / p.taskCount) * 100) : 0;
                      const done = p.taskCount > 0 && p.solvedTaskCount >= p.taskCount;
                      return (
                        <li key={p.id} className="rounded-md border border-mp-border bg-mp-bg p-3">
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                            <Link
                              to={`/student/practice/exams/${p.id}`}
                              className="text-sm font-bold text-mp-cyan hover:underline"
                            >
                              {p.title}
                            </Link>
                            <span
                              className={`text-xs font-bold tabular-nums ${
                                done ? 'text-mp-green' : 'text-mp-fg'
                              }`}
                            >
                              {p.solvedTaskCount} / {p.taskCount} 問正解（{pct}%）
                            </span>
                          </div>
                          <ProgressBar
                            value={pct}
                            label={`${p.title} の演習進捗 ${pct}%`}
                            colorClass={done ? 'bg-mp-green' : 'bg-mp-cyan'}
                          />
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-mp-muted">
                            <span>
                              着手 {p.attemptedTaskCount}/{p.taskCount}問 ・ 提出 {p.submissionCount}回
                            </span>
                            <span>
                              {p.lastSubmittedAt ? `最終提出: ${fmt(p.lastSubmittedAt)}` : '未提出'}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>
        )}

        <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />

        {error && (
          <p role="alert" className="mb-4 text-sm text-mp-red">
            {error}
          </p>
        )}

        <section>
          <h2 className="mb-4 text-lg font-bold">試験一覧</h2>
          {loading ? (
            <SkeletonRows />
          ) : exams.length === 0 ? (
            <EmptyState message="現在受験できる試験はありません。" />
          ) : (
            <ul className="divide-y divide-mp-border rounded-lg border border-mp-border bg-mp-surface">
              {exams.map((exam) => {
                const busy = busyId === exam.id;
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
                          <span className="ml-2 rounded border border-mp-border bg-mp-bg px-1.5 py-0.5 text-xs font-normal text-mp-muted">
                            {exam.courseName}
                          </span>
                        )}
                        {exam.hasInProgress && (
                          <span className="ml-2 rounded bg-mp-cyan px-1.5 py-0.5 text-xs font-bold text-mp-btn-fg">
                            受験中
                          </span>
                        )}
                        {exam.grading && (
                          <span className="ml-2 rounded bg-mp-purple px-1.5 py-0.5 text-xs font-bold text-mp-btn-fg">
                            採点中
                          </span>
                        )}
                      </p>
                      {exam.description && <p className="text-sm text-mp-muted">{exam.description}</p>}
                      <p className="text-sm text-mp-muted">
                        問題数: {exam.taskCount} ・ 制限時間: {exam.timeLimitMinutes}分 ・{' '}
                        {attemptLimitLabel(exam)}
                        {exam.latestScore !== null &&
                          ` ・ 前回: ${exam.latestScore}/${exam.totalPoints}点`}
                      </p>
                      {exam.notYetOpen && (
                        <p className="text-sm font-bold text-mp-orange">
                          公開開始: {fmt(exam.opensAt)}
                        </p>
                      )}
                      {!exam.notYetOpen && exam.closed && (
                        <p className="text-sm font-bold text-mp-red">
                          受付終了（{fmt(exam.closesAt)}）
                        </p>
                      )}
                      {!exam.notYetOpen && !exam.closed && exam.closesAt && (
                        <p className="text-sm text-mp-muted">受付終了: {fmt(exam.closesAt)}</p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      {exam.attemptsUsed > 0 && !exam.hasInProgress && (
                        <button
                          type="button"
                          onClick={() => navigate(`/student/exams/${exam.id}/finished`)}
                          className="rounded border border-mp-border bg-mp-surface px-4 py-2 font-bold hover:bg-mp-surface-hover"
                        >
                          結果を見る
                        </button>
                      )}
                      {exam.hasInProgress ? (
                        <button
                          type="button"
                          onClick={() => handleResume(exam.id)}
                          disabled={busy}
                          className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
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
                            className="rounded bg-mp-cyan px-4 py-2 font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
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
                              className="text-xs font-bold text-mp-cyan underline hover:opacity-80"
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

        <section>
          <h2 className="mb-4 mt-8 text-lg font-bold">演習</h2>
          {practiceExams.length === 0 ? (
            <p className="text-sm text-mp-muted">現在利用できる演習セットはありません。</p>
          ) : (
            <ul className="divide-y divide-mp-border rounded-lg border border-mp-border bg-mp-surface">
              {practiceExams.map((exam) => {
                const pct =
                  exam.taskCount > 0 ? Math.round((exam.solvedTaskCount / exam.taskCount) * 100) : 0;
                const done = exam.taskCount > 0 && exam.solvedTaskCount >= exam.taskCount;
                return (
                  <li key={exam.id}>
                    <Link
                      to={`/student/practice/exams/${exam.id}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-mp-surface-hover"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">
                          {exam.title}
                          {exam.courseName && (
                            <span className="ml-2 rounded border border-mp-border bg-mp-bg px-1.5 py-0.5 text-xs font-normal text-mp-muted">
                              {exam.courseName}
                            </span>
                          )}
                        </p>
                        {exam.description && <p className="text-sm text-mp-muted">{exam.description}</p>}
                        <p className="text-sm text-mp-muted">
                          問題数: {exam.taskCount} ・ 合計 {exam.totalPoints}点 ・ 時間制限なし
                          {exam.submissionCount > 0 && ` ・ 提出 ${exam.submissionCount}回`}
                        </p>
                        {exam.taskCount > 0 && (
                          <div className="mt-2 flex max-w-xs items-center gap-2">
                            <ProgressBar
                              value={pct}
                              label={`${exam.title} の正解進捗 ${pct}%`}
                              colorClass={done ? 'bg-mp-green' : 'bg-mp-cyan'}
                              size="sm"
                            />
                            <span className="shrink-0 text-xs font-semibold tabular-nums text-mp-muted">
                              {exam.solvedTaskCount}/{exam.taskCount}
                            </span>
                          </div>
                        )}
                      </div>
                      <span
                        className={`rounded border px-2 py-1 text-xs font-bold ${
                          done
                            ? 'border-mp-green/50 bg-mp-green/10 text-mp-green'
                            : 'border-mp-cyan/50 text-mp-cyan'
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
