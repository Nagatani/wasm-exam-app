import { useEffect, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { getStudentResultTask } from '../api/student';
import { ApiError } from '../api/client';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { PageSkeleton } from '../components/Skeleton';
import { MarkdownBody } from '../components/MarkdownBody';
import { LANGUAGE_LABEL } from '../lib/language';
import { statusLabel, statusTextColor, verdictLabel } from '../lib/status';
import type { StudentResultTask } from '../types/student';
import { useOnChange } from '../hooks/useOnChange';
import { NO_VALUE } from '../lib/noValue';

// One task of a finished exam, once the teacher released the results: the
// statement, the student's own submitted code, each test case's verdict
// (a hidden one shows only its verdict), the teacher's comment and — when
// released and no attempt is left — the model solution.
export function StudentResultTaskPage() {
  const { examId, taskId } = useParams<{ examId: string; taskId: string }>();
  const [data, setData] = useState<StudentResultTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useOnChange(`${examId}/${taskId}`, () => {
    setLoading(true);
    setError(null);
  });
  useEffect(() => {
    if (!examId || !taskId) return;
    getStudentResultTask(examId, taskId)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : '結果の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [examId, taskId]);

  const resultCrumb = { label: '試験結果', to: `/student/exams/${examId}/finished` };
  if (loading) return <PageSkeleton />;
  if (!data) {
    return (
      <PageError
        message={error ?? '結果が見つかりません。'}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/student' },
          { label: '試験', to: '/student/exams' },
          resultCrumb,
          { label: '問題の詳細' },
        ]}
      />
    );
  }

  const { task } = data;
  const hidden = data.testCases.filter((tc) => !tc.isSample);
  const hiddenPassed = hidden.filter((tc) => tc.status === 'AC').length;

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/student' },
          { label: '試験', to: '/student/exams' },
          { label: `${data.exam.title} の結果`, to: `/student/exams/${data.exam.id}/finished` },
          { label: `${task.order + 1}. ${task.title}` },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={`${task.order + 1}. ${task.title}`}
          badges={<span className="badge badge--neutral">{LANGUAGE_LABEL[task.language]}</span>}
          description={`${data.exam.title}（${data.attemptNumber} 回目の結果）`}
        />

        <section className="card mb-4" aria-labelledby="verdict-heading">
          <h2 id="verdict-heading" className="sr-only">
            判定
          </h2>
          <p className="text-lg font-bold">
            {data.submitted && data.overallStatus ? (
              <span className={statusTextColor(data.overallStatus)}>{verdictLabel(data.overallStatus)}</span>
            ) : (
              <span className="text-muted">未提出</span>
            )}
            <span className="ml-2 text-base font-normal">
              {data.score} / {task.points} 点
            </span>
          </p>
          {data.feedback && (
            <div className="callout callout--accent mt-3 p-3">
              <p className="mb-1 text-xs font-bold">先生からのコメント</p>
              <p className="whitespace-pre-wrap text-sm">{data.feedback}</p>
            </div>
          )}
        </section>

        <section className="page-section" aria-labelledby="statement-heading">
          <h2 id="statement-heading" className="section-header__title mb-2">
            問題文
          </h2>
          <div className="card markdown-body text-sm">
            <MarkdownBody headingOffset={2}>{task.statementMarkdown}</MarkdownBody>
          </div>
        </section>

        <section className="page-section" aria-labelledby="code-heading">
          <h2 id="code-heading" className="section-header__title mb-2">
            提出したコード
          </h2>
          {data.code !== null ? (
            <pre className="well max-h-72 overflow-auto p-3 font-mono text-sm">{data.code || '(空)'}</pre>
          ) : (
            <p className="text-sm text-muted">この問題は提出していません（下書きが保存されていませんでした）。</p>
          )}
        </section>

        {data.submitted && (
          <section className="page-section" aria-labelledby="tests-heading">
            <h2 id="tests-heading" className="section-header__title mb-2">
              テストケースごとの判定
            </h2>
            {hidden.length > 0 && (
              <p className="mb-2 text-sm">
                非公開テストケース: {hiddenPassed} / {hidden.length} 件 正解
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-sm">
                <caption className="sr-only">テストケースごとの判定</caption>
                <thead className="text-xs text-muted">
                  <tr className="border-b border-default">
                    <th scope="col" className="px-2 py-1 text-left">#</th>
                    <th scope="col" className="px-2 py-1 text-left">判定</th>
                    <th scope="col" className="px-2 py-1 text-left">入力</th>
                    <th scope="col" className="px-2 py-1 text-left">期待される出力</th>
                    <th scope="col" className="px-2 py-1 text-left">あなたの出力</th>
                  </tr>
                </thead>
                <tbody>
                  {data.testCases.map((tc) => (
                    <tr key={tc.number} className="border-b border-faint align-top">
                      <th scope="row" className="px-2 py-1 text-left font-normal whitespace-nowrap">
                        {tc.number}
                        <span className="block text-xs text-muted">{tc.isSample ? 'サンプル' : '非公開'}</span>
                      </th>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {tc.status ? (
                          <span className={`font-bold ${statusTextColor(tc.status)}`}>
                            {statusLabel(tc.status)}
                          </span>
                        ) : (
                          NO_VALUE
                        )}
                        {tc.hint && <span className="block text-xs text-muted">{tc.hint}</span>}
                      </td>
                      {tc.isSample ? (
                        <>
                          <td className="px-2 py-1">
                            <pre className="font-mono text-xs whitespace-pre-wrap break-words">{tc.input || '(なし)'}</pre>
                          </td>
                          <td className="px-2 py-1">
                            <pre className="font-mono text-xs whitespace-pre-wrap break-words">
                              {tc.expectedOutput || '(空)'}
                            </pre>
                          </td>
                          <td className="px-2 py-1">
                            <pre className="font-mono text-xs whitespace-pre-wrap break-words">
                              {tc.actualOutput === null ? NO_VALUE : tc.actualOutput || '(空)'}
                            </pre>
                          </td>
                        </>
                      ) : (
                        <td colSpan={3} className="px-2 py-1 text-xs text-muted">
                          非公開テストケースの入力と出力は表示されません。
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="page-section" aria-labelledby="solution-heading">
          <h2 id="solution-heading" className="section-header__title mb-2">
            解答例
          </h2>
          {data.solutionState === 'available' && data.solution ? (
            <>
              <p className="mb-2 text-xs text-muted">
                解答例は書き方の一例です。同じ結果になれば、別の書き方でも正解です。
              </p>
              <pre className="well max-h-72 overflow-auto p-3 font-mono text-sm">{data.solution.code}</pre>
            </>
          ) : (
            <p className="text-sm text-muted">
              {data.solutionState === 'after-attempts'
                ? '解答例は、受付が終了するか受験回数を使い切ると表示されます。'
                : data.solutionState === 'none'
                  ? 'この問題には解答例がありません。'
                  : '解答例は公開されていません。'}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
