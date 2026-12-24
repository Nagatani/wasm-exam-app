import { useMemo, useState } from 'react';
import { Link } from '../../lib/router';
import { ProgressBar, ScoreBarChart } from '../DashboardCharts';
import { StatStrip } from '../layout/StatStrip';
import type { CourseDashboardSummary, TeacherDashboardSummary } from '../../types/exam';

function courseKey(id: string | null): string {
  return id ?? '__unscoped__';
}

// The overview numbers (published exams / practice sets, drafts, grading,
// students), at the top of the dashboard and of クラスの状況.
export function TeacherOverviewStats({ dashboard }: { dashboard: TeacherDashboardSummary }) {
  const gradingCount = dashboard.courses.reduce((n, c) => n + c.exams.reduce((m, ex) => m + ex.gradingCount, 0), 0);
  return (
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
  );
}

/**
 * クラスの状況: one course at a time (a picker when there are several) — each
 * published exam's average score and submission rate, each practice set's
 * progress. In the dashboard's side column and as its own page.
 */
export function ClassOverview({ dashboard, wide = false }: { dashboard: TeacherDashboardSummary; wide?: boolean }) {
  const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
  const selectedCourse: CourseDashboardSummary | null = useMemo(() => {
    if (dashboard.courses.length === 0) return null;
    const chosen = dashboard.courses.find((c) => courseKey(c.id) === selectedCourseKey);
    if (chosen) return chosen;
    // Prefer the first course that has at least one published exam or practice.
    return dashboard.courses.find((c) => c.exams.length > 0 || c.practices.length > 0) ?? dashboard.courses[0];
  }, [dashboard, selectedCourseKey]);

  return dashboard.courses.length === 0 || !selectedCourse ? (
    <p className="text-sm text-muted">
      クラスがまだありません。
      <Link to="/teacher/courses" className="link">
        クラス管理
      </Link>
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

      {selectedCourse.id !== null && (
        <p className="text-sm">
          <Link to={`/teacher/courses/${selectedCourse.id}/grades`} className="link">
            生徒ごとの成績一覧を見る
          </Link>
        </p>
      )}

      <div className={wide ? 'main-aside__cards main-aside__cards--wide' : 'main-aside__cards'}>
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
  );
}
