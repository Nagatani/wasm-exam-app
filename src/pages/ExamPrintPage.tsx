import { useEffect, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { getExam } from '../api/exams';
import { getTask } from '../api/tasks';
import { ApiError } from '../api/client';
import { BackHeader } from '../components/BackHeader';
import { MarkdownBody } from '../components/MarkdownBody';
import { PageSkeleton } from '../components/Skeleton';
import { TaskLimits } from '../components/TaskLimits';
import { LANGUAGE_LABEL } from '../lib/language';
import type { ExamDetail, TaskDetail } from '../types/exam';

// 印刷用 (/teacher/exams/:examId/print): every task of an exam on one page —
// statement, conditions and sample cases (never hidden ones), one task per
// printed page — for a paper backup, distribution or archiving. Optionally
// with the reference solutions for the teacher's own copy. The browser's
// print dialog does the rest ("PDF に保存" works too).
export function ExamPrintPage() {
  const { examId } = useParams<{ examId: string }>();
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [tasks, setTasks] = useState<TaskDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [withSolutions, setWithSolutions] = useState(false);

  useEffect(() => {
    if (!examId) return;
    getExam(examId)
      .then(async ({ exam }) => {
        setExam(exam);
        const details = await Promise.all(exam.tasks.map((t) => getTask(t.id).then((r) => r.task)));
        setTasks(details.sort((a, b) => a.order - b.order));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '問題の取得に失敗しました。'));
  }, [examId]);

  if (error) {
    return (
      <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
        <BackHeader to={`/teacher/exams/${examId}`} label="試験詳細に戻る" />
        <p role="alert" className="text-mp-red">
          {error}
        </p>
      </div>
    );
  }
  if (!exam || !tasks) return <PageSkeleton />;

  const totalPoints = tasks.reduce((n, t) => n + t.points, 0);

  return (
    <div className="print-sheet min-h-screen bg-mp-bg p-6 text-mp-fg print:p-0">
      <div className="print:hidden">
        <BackHeader to={`/teacher/exams/${exam.id}`} label="試験詳細に戻る" />
        <div className="mx-auto mb-6 flex max-w-3xl flex-wrap items-center gap-4 rounded-lg border border-mp-border bg-mp-surface p-3">
          <p className="text-sm text-mp-muted">
            全問題の問題文とサンプルを、1問1ページで印刷します（非公開のテストケースは含みません）。
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withSolutions} onChange={(e) => setWithSolutions(e.target.checked)} />
            解答例も印刷する（講師用）
          </label>
          <button
            type="button"
            onClick={() => window.print()}
            className="ml-auto rounded bg-mp-cyan px-4 py-1.5 text-sm font-bold text-mp-btn-fg hover:opacity-90"
          >
            印刷する
          </button>
        </div>
      </div>

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-3xl outline-none">
        <header className="mb-6 border-b border-mp-border pb-3">
          <h1 className="text-xl font-bold">{exam.title}</h1>
          <p className="text-sm text-mp-muted">
            {exam.mode === 'EXAM' && exam.timeLimitMinutes !== null ? `制限時間 ${exam.timeLimitMinutes}分 ・ ` : ''}
            全{tasks.length}問 ・ 合計 {totalPoints}点
          </p>
          {exam.description && <p className="mt-1 text-sm">{exam.description}</p>}
        </header>

        {tasks.map((task, index) => {
          const samples = task.testCases.filter((tc) => tc.isSample).sort((a, b) => a.order - b.order);
          const solution = task.solutions.find((s) => s.language === task.language);
          return (
            <article
              key={task.id}
              aria-labelledby={`print-task-${task.id}`}
              className={`mb-10 ${index > 0 ? 'print:break-before-page' : ''}`}
            >
              <h2 id={`print-task-${task.id}`} className="mb-2 text-lg font-bold">
                問題 {index + 1}: {task.title}（{task.points}点）
              </h2>
              <TaskLimits language={task.language} points={task.points} />
              <div className="markdown-body mb-4 text-sm">
                <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
              </div>
              {samples.map((tc, i) => (
                <div key={tc.id} className="mb-3 grid grid-cols-2 gap-3 text-xs print:break-inside-avoid">
                  <div>
                    <p className="mb-0.5 font-bold">入力例 {i + 1}</p>
                    <pre className="whitespace-pre-wrap rounded border border-mp-border p-2 font-mono">{tc.input || '(なし)'}</pre>
                  </div>
                  <div>
                    <p className="mb-0.5 font-bold">出力例 {i + 1}</p>
                    <pre className="whitespace-pre-wrap rounded border border-mp-border p-2 font-mono">{tc.expectedOutput || '(なし)'}</pre>
                  </div>
                </div>
              ))}
              {withSolutions && (
                <div className="mt-4 print:break-inside-avoid">
                  <p className="mb-0.5 text-xs font-bold">解答例（{LANGUAGE_LABEL[task.language]}・講師用）</p>
                  <pre className="whitespace-pre-wrap rounded border border-mp-border p-2 font-mono text-xs">
                    {solution?.code ?? '（解答例は登録されていません）'}
                  </pre>
                </div>
              )}
            </article>
          );
        })}
      </main>
    </div>
  );
}
