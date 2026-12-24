import { useMemo, useState } from 'react';
import { Link } from '../../lib/router';
import { ProgressBar, ScoreBarChart } from '../DashboardCharts';
import { StatStrip } from '../layout/StatStrip';
import { formatDateTime } from '../../lib/datetime';
import {
  attemptHistory,
  courseKey,
  groupByCourse,
  type StudentKpi,
} from '../../lib/studentRecord';
import type { StudentExamSummary } from '../../types/student';
import type { PracticeExamSummary } from '../../types/practice';
import { NO_VALUE } from '../../lib/noValue';

// 学習サマリー: the four numbers (studentKpi), on the dashboard and the
// 成績・受験記録 page.
export function StudySummary({ kpi }: { kpi: StudentKpi }) {
  return (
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
            value: kpi.avgExamRate !== null ? `${kpi.avgExamRate}%` : NO_VALUE,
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
            sub: `${kpi.activePracticeSets} / ${kpi.practiceSetCount} セットに取り組み中`,
          },
        ]}
      />
    </section>
  );
}

// Per course: the score trend (with the class average when released) and the
// practice progress.
export function CourseRecord({
  exams,
  practiceExams,
}: {
  exams: StudentExamSummary[];
  practiceExams: PracticeExamSummary[];
}) {
  const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
  const courseGroups = useMemo(() => groupByCourse(exams, practiceExams), [exams, practiceExams]);
  const selectedCourse =
    courseGroups.find((g) => courseKey(g.id) === selectedCourseKey) ?? courseGroups[0] ?? null;
  if (!selectedCourse) return null;
  return (
      <div className="space-y-3">
          {courseGroups.length === 1 && <p className="text-sm font-bold">{selectedCourse.name}</p>}
          {courseGroups.length > 1 && (
            <div role="group" aria-label="クラスを選択" className="flex flex-wrap gap-1.5">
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
          {/* 左: クラスごとの試験成績グラフ */}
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
              emptyMessage="このクラスに公開中の試験はありません。"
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
                    : statusBadge ?? NO_VALUE,
                  secondaryValue: average,
                  secondaryLabel: average !== null ? `${average}%` : NO_VALUE,
                  href:
                    ex.attemptsUsed > 0 && !ex.hasInProgress
                      ? `/student/exams/${ex.id}/finished`
                      : undefined,
                  statusBadge,
                };
              })}
            />
          </div>

          {/* 右: クラスごとの演習進捗 */}
          <div className="card">
            <div className="card__header">
              <h3 className="card__title">演習の進行状況</h3>
              <span className="card__meta">{selectedCourse.practices.length}セット</span>
            </div>
            {selectedCourse.practices.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                このクラスに公開中の演習はありません。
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
  );
}

// 受験の記録: every finished attempt, newest first. 結果を見る opens the
// exam's latest result (the per-task detail is the latest attempt's).
export function AttemptHistory({ exams }: { exams: StudentExamSummary[] }) {
  const rows = attemptHistory(exams);
  if (rows.length === 0) {
    return <p className="text-sm text-muted">まだ提出した試験はありません。</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-default">
      <table className="w-full min-w-max text-sm">
        <caption className="sr-only">受験の記録</caption>
        <thead className="bg-surface text-muted">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-bold">試験</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold">回</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold">提出日時</th>
            <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold">得点</th>
            <th scope="col" className="px-3 py-2">
              <span className="sr-only">操作</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.examId}-${r.attemptNumber}`} className="border-t border-default">
              <td className="px-3 py-2">
                <span className="font-bold">{r.examTitle}</span>
                {r.courseName && <span className="ml-2 text-xs text-muted">{r.courseName}</span>}
                {r.isTrial && <span className="badge badge--neutral ml-2 text-xs">お試し</span>}
              </td>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{r.attemptNumber}回目</td>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTime(r.submittedAt, NO_VALUE)}</td>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                {r.grading ? (
                  <span className="text-muted">採点中</span>
                ) : r.score === null ? (
                  <span className="text-muted" title={r.held ? '先生が確認してから返却します' : '受験中の回が終わると表示されます'}>
                    {r.held ? '返却待ち' : '—'}
                  </span>
                ) : (
                  `${r.score} / ${r.totalPoints}点`
                )}
              </td>
              <td className="whitespace-nowrap px-3 py-2 text-right">
                {r.latest && !r.grading && r.score !== null && (
                  <Link to={`/student/exams/${r.examId}/finished`} className="link">
                    結果を見る
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
