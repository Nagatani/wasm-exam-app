import { withFiles } from '../../shared/taskFiles.js';
import { useEffect, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { getExam } from '../api/exams';
import { getTask } from '../api/tasks';
import { ApiError } from '../api/client';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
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
      <PageError
        message={error}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: '試験', to: `/teacher/exams/${examId}` },
          { label: '印刷' },
        ]}
      />
    );
  }
  if (!exam || !tasks) return <PageSkeleton />;

  const totalPoints = tasks.reduce((n, t) => n + t.points, 0);

  return (
    <div className="page print-sheet print:p-0">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: exam.title, to: `/teacher/exams/${exam.id}` },
          { label: '印刷' },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
      <div className="print:hidden">
        <ExamPageHeader examId={exam.id} title={exam.title} mode={exam.mode} />
        <div className="card card--compact mx-auto mb-6 flex max-w-3xl flex-wrap items-center gap-4">
          <p className="text-sm text-muted">
            全問題の問題文とサンプルを、1問1ページで印刷します（非公開のテストケースは含みません）。
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withSolutions} onChange={(e) => setWithSolutions(e.target.checked)} />
            解答例も印刷する（教員用）
          </label>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn btn--primary ml-auto px-4"
          >
            印刷する
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-3xl">
        <header className="mb-6 border-b border-default pb-3">
          {/* The sheet's own title (the screen's <h1> is the page header above, hidden in print). */}
          <p className="text-xl font-bold">{exam.title}</p>
          <p className="text-sm text-muted">
            {exam.mode === 'EXAM' && exam.timeLimitMinutes !== null ? `制限時間 ${exam.timeLimitMinutes}分 ・ ` : ''}
            全{tasks.length}問 ・ 合計 {totalPoints}点
          </p>
          {exam.description && <p className="mt-1 whitespace-pre-wrap text-sm">{exam.description}</p>}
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
                  <div className="min-w-0">
                    <p className="mb-0.5 font-bold">入力例 {i + 1}</p>
                    <pre className="whitespace-pre-wrap break-words rounded border border-default p-2 font-mono">{withFiles(tc.input, tc.files) || '(なし)'}</pre>
                  </div>
                  <div className="min-w-0">
                    <p className="mb-0.5 font-bold">出力例 {i + 1}</p>
                    <pre className="whitespace-pre-wrap break-words rounded border border-default p-2 font-mono">{withFiles(tc.expectedOutput, tc.expectedFiles) || '(なし)'}</pre>
                  </div>
                </div>
              ))}
              {withSolutions && (
                <div className="mt-4 print:break-inside-avoid">
                  <p className="mb-0.5 text-xs font-bold">解答例（{LANGUAGE_LABEL[task.language]}・教員用）</p>
                  <pre className="whitespace-pre-wrap break-words rounded border border-default p-2 font-mono text-xs">
                    {solution?.code ?? '（解答例は登録されていません）'}
                  </pre>
                </div>
              )}
            </article>
          );
        })}
      </div>
      </main>
    </div>
  );
}
