import { useState } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { hasNewReturn, readReturnedSeen } from '../../lib/returnedSeen';
import { Link } from '../../lib/router';
import { ProgressBar } from '../DashboardCharts';
import { SegmentedControl } from '../SegmentedControl';
import { useNow } from '../../hooks/useNow';
import { dueLabel, sortPracticeByDue } from '../../lib/examSchedule';
import { filterPractice, practiceState, PRACTICE_FILTER_OPTIONS, type PracticeFilter } from '../../lib/practiceFilter';
import type { PracticeExamSummary } from '../../types/practice';
import { EmptyState } from '../EmptyState';

// The 演習 page's filter (未着手 / 挑戦中 / 完了, practiceFilter.ts), shown
// in its section header.
export function PracticeFilterControl({
  value,
  onChange,
}: {
  value: PracticeFilter;
  onChange: (v: PracticeFilter) => void;
}) {
  return (
    <SegmentedControl label="演習の絞り込み" options={PRACTICE_FILTER_OPTIONS} value={value} onChange={onChange} />
  );
}

export function DueLabel({ dueAt, done, now }: { dueAt: string | null; done: boolean; now: number }) {
  const due = dueLabel(dueAt, done, now);
  if (!due) return null;
  const tone = due.tone === 'danger' ? 'text-danger' : due.tone === 'warning' ? 'text-warning' : 'text-muted';
  return <p className={`text-sm font-bold ${tone}`}>{due.text}</p>;
}

// The practice sets with their progress, filtered.
export function PracticeSetList({
  practiceExams,
  filter,
}: {
  practiceExams: PracticeExamSummary[];
  filter: PracticeFilter;
}) {
  const now = useNow(60_000);
  const { profile } = useAuth();
  const [seen] = useState(() => (profile ? readReturnedSeen(profile.id) : {}));
  if (practiceExams.length === 0) {
    return <EmptyState message="現在利用できる演習セットはありません。" />;
  }
  const shown = sortPracticeByDue(filterPractice(practiceExams, filter), (p) => practiceState(p) === 'done', now);
  if (shown.length === 0) return <EmptyState message="該当する演習セットはありません。" />;
  return (
    <ul className="card card--flush card--divided">
      {shown.map((exam) => {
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
                  {hasNewReturn({ id: exam.id, returnedAt: exam.commentedAt }, seen) && (
                    <span className="badge badge--success badge--solid ml-2 text-xs">コメントあり</span>
                  )}
                </p>
                {exam.description && <p className="whitespace-pre-wrap text-sm text-muted">{exam.description}</p>}
                <p className="text-sm text-muted">
                  問題数: {exam.taskCount} ・ 合計 {exam.totalPoints}点 ・ 時間制限なし
                  {exam.submissionCount > 0 && ` ・ 提出 ${exam.submissionCount}回`}
                </p>
                <DueLabel dueAt={exam.dueAt} done={done} now={now} />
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
  );
}
