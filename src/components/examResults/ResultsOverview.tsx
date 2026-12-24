import { useState } from 'react';
import { Link } from '../../lib/router';
import {
  median,
  scoreDistribution,
  taskBreakdown,
  VERDICT_ORDER,
  type TaskBreakdown,
} from '../../lib/examResultsView';
import { statusGlyph } from '../../lib/status';
import type { ExamResults, SubmissionOverallStatus, TaskResultColumn } from '../../types/exam';
import { Section } from '../layout/Section';
import { StatStrip } from '../layout/StatStrip';
import { ObjectiveTable } from './ObjectiveTable';
import { TaskFailures } from './TaskFailures';
import { formatDuration } from './format';
import { NO_VALUE } from '../../lib/noValue';

const VERDICT_FILL: Record<SubmissionOverallStatus, string> = {
  AC: 'bg-success',
  WA: 'bg-danger',
  CE: 'bg-caution',
  TLE: 'bg-warning',
  MLE: 'bg-warning',
};

// How many students got each tenth of the full marks.
function ScoreDistribution({ scores, totalPoints }: { scores: number[]; totalPoints: number }) {
  const bins = scoreDistribution(scores, totalPoints);
  const max = Math.max(...bins, 1);
  const labels = bins.map((_, i) => (i === 9 ? '90〜100%' : `${i * 10}〜${i * 10 + 9}%`));
  return (
    <figure className="card card--compact">
      <figcaption className="card__header">
        <span className="card__title">得点の分布</span>
        <span className="card__meta">得点率ごとの人数（提出した生徒）</span>
      </figcaption>
      <ol className="flex items-end gap-1 text-center text-xs" aria-label="得点率ごとの人数">
        {bins.map((n, i) => (
          <li key={labels[i]} className="min-w-0 flex-1" title={`${labels[i]}: ${n}人`}>
            <span aria-hidden="true">
              <span className="block tabular-nums">{n > 0 ? n : ''}</span>
              <span className="flex h-24 items-end border-b border-default">
                <span className="block w-full rounded-sm bg-accent" style={{ height: `${(n / max) * 100}%` }} />
              </span>
              <span className="block text-muted">{i * 10}%〜</span>
            </span>
            <span className="sr-only">
              {labels[i]}: {n}人
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function verdictText(b: TaskBreakdown): string {
  return VERDICT_ORDER.filter((v) => b.counts[v] > 0)
    .map((v) => `${v} ${b.counts[v]}`)
    .join(' ・ ');
}

// One task: the verdicts as a stacked bar, and on opening it how many passed
// each test case — which one trips people up.
function TaskBreakdownRow({
  examId,
  task,
  breakdown: b,
}: {
  examId: string;
  task: TaskResultColumn;
  breakdown: TaskBreakdown;
}) {
  // Loaded on opening, and again when the submissions or verdicts changed.
  const [opened, setOpened] = useState(false);
  const refreshKey = JSON.stringify([b.counts, b.averageScore]);
  const rate = b.submitted ? Math.round((b.counts.AC / b.submitted) * 100) : 0;
  return (
    <li className="text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="w-40 shrink-0 truncate font-bold" title={task.title}>
          {task.order + 1}. {task.title}
        </span>
        <span
          aria-hidden="true"
          className="flex h-2 min-w-32 flex-1 overflow-hidden rounded bg-base"
          style={{ gap: 2 }}
        >
          {VERDICT_ORDER.map(
            (v) =>
              b.counts[v] > 0 && (
                <span
                  key={v}
                  className={`h-full ${VERDICT_FILL[v]}`}
                  style={{ flexGrow: b.counts[v], flexBasis: 0 }}
                  title={`${v}: ${b.counts[v]}人`}
                />
              ),
          )}
        </span>
        <span className="shrink-0 text-right">
          正答率 {b.submitted ? `${rate}%` : NO_VALUE}
          <span className="text-muted">（{verdictText(b) || '提出なし'}）</span>
        </span>
      </div>
      {b.submitted > 0 && (
        <details className="mt-1 pl-3" onToggle={(e) => e.target === e.currentTarget && setOpened(e.currentTarget.open)}>
          <summary className="cursor-pointer text-muted">
            平均 {b.averageScore!.toFixed(1)} / {task.points} 点 ・ 平均の解答時間{' '}
            {formatDuration(b.averageSeconds === null ? null : Math.round(b.averageSeconds))} ・ テストケース別の通過
          </summary>
          {opened && <TaskFailures key={refreshKey} examId={examId} taskId={task.id} review />}
          <Link
            to={`/teacher/exams/${examId}/results/review?task=${encodeURIComponent(task.id)}`}
            className="link"
          >
            この問題の提出を順に見る
          </Link>
        </details>
      )}
    </li>
  );
}

/** 概要: the class's figures. Students taken off the course don't count. */
export function ResultsOverview({ results }: { results: ExamResults }) {
  const students = results.students.filter((s) => s.enrolled);
  const submitters = students.filter((s) => s.lastSubmittedAt !== null);
  const scores = submitters.map((s) => s.totalScore);
  const totalPoints = results.tasks.reduce((sum, t) => sum + t.points, 0);
  const sum = scores.reduce((a, b) => a + b, 0);
  const inProgress = students.filter((s) => s.state === 'IN_PROGRESS').length;
  const grading = students.filter((s) => s.state === 'GRADING').length;
  const ofTotal = (n: number | null) => (n === null ? NO_VALUE : `${Number(n.toFixed(1))} / ${totalPoints}`);
  return (
    <Section title="概要">
      <div className="space-y-3">
        <StatStrip
          label="成績の概要"
          items={[
            { label: '提出人数', value: `${submitters.length} / ${students.length}` },
            { label: '受験中', value: `${inProgress}人`, tone: inProgress > 0 ? 'accent' : undefined },
            ...(grading > 0 ? [{ label: '採点中', value: `${grading}人`, tone: 'warning' as const }] : []),
            { label: '平均点（提出者）', value: ofTotal(scores.length ? sum / scores.length : null) },
            { label: '平均点（全体）', value: ofTotal(students.length ? sum / students.length : null) },
            { label: '中央値（提出者）', value: ofTotal(median(scores)) },
            { label: '最高点', value: ofTotal(scores.length ? Math.max(...scores) : null) },
          ]}
        />
        {submitters.length > 0 && <ScoreDistribution scores={scores} totalPoints={totalPoints} />}
        <div className="card card--compact">
          <div className="card__header">
            <h3 className="card__title">問題別の判定</h3>
            <span className="card__meta flex flex-wrap gap-x-3">
              {VERDICT_ORDER.map((v) => (
                <span key={v} className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-sm ${VERDICT_FILL[v]}`} />
                  {statusGlyph(v)} {v}
                </span>
              ))}
            </span>
          </div>
          <ul className="space-y-2">
            {results.tasks.map((task) => (
              <TaskBreakdownRow
                key={task.id}
                examId={results.exam.id}
                task={task}
                breakdown={taskBreakdown(students, task.id)}
              />
            ))}
          </ul>
        </div>
        <ObjectiveTable
          scored
          objectives={results.objectives}
          tasks={results.tasks.map((t) => {
            const b = taskBreakdown(students, t.id);
            return {
              order: t.order,
              objectiveId: t.objectiveId,
              // Of everyone who handed the exam in: an answer left out counts as 0.
              solvedRate: submitters.length ? b.counts.AC / submitters.length : null,
              scoreRate:
                submitters.length && t.points > 0 ? ((b.averageScore ?? 0) * b.submitted) / submitters.length / t.points : null,
            };
          })}
        />
      </div>
    </Section>
  );
}
