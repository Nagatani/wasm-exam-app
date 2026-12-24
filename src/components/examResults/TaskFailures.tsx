import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getTaskFailures } from '../../api/exams';
import { Link } from '../../lib/router';
import { statusName } from '../../lib/status';
import type { TaskFailures as Failures } from '../../types/exam';
import { ErrorText } from '../ErrorText';

/**
 * Where the class trips on one task, loaded when it is shown: each test case's
 * passes, how the rest failed and the commonest wrong outputs. `review` links
 * to the submissions a test case failed (exams).
 */
export function TaskFailures({
  examId,
  taskId,
  review = false,
  showVerdicts = false,
}: {
  examId: string;
  taskId: string;
  review?: boolean;
  // The overall verdicts too (a practice set's page doesn't show them otherwise).
  showVerdicts?: boolean;
}) {
  const [data, setData] = useState<Failures | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getTaskFailures(examId, taskId)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'テストケース別の結果の取得に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [examId, taskId]);

  if (!data) {
    return error ? <ErrorText className="mt-1">{error}</ErrorText> : <p className="mt-1 text-muted">読み込み中...</p>;
  }
  return (
    <>
      {showVerdicts && <p className="mt-1">{data.verdicts.map((v) => `${statusName(v.status)} ${v.count}人`).join(' ・ ')}</p>}
      <ul className="mt-1 space-y-1">
        {data.testCases.map((tc, i) => (
          <li key={tc.id}>
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="w-40 shrink-0">
                テストケース {i + 1}
                <span className="text-muted">{tc.isSample ? '' : '（非公開）'}</span>
              </span>
              <span aria-hidden="true" className="h-1.5 min-w-32 flex-1 overflow-hidden rounded bg-base">
                <span
                  className="block h-full bg-success"
                  style={{ width: `${tc.judged ? (tc.passed / tc.judged) * 100 : 0}%` }}
                />
              </span>
              <span className="w-24 shrink-0 text-right tabular-nums">
                {tc.passed} / {tc.judged} 人
              </span>
            </div>
            {tc.failures.length > 0 && (
              <details className="pl-3">
                <summary className="cursor-pointer text-muted">
                  {tc.failures.map((f) => `${statusName(f.status)} ${f.count}人`).join(' ・ ')}
                </summary>
                <dl className="my-1 space-y-1">
                  <Text term="入力" text={tc.input} />
                  <Text term="期待する出力" text={tc.expectedOutput} />
                  {tc.wrongOutputs.map((o, n) => (
                    <Text key={n} term={`${n === 0 ? '多い誤答：' : ''}${o.count}人`} text={o.output} />
                  ))}
                </dl>
                {review && (
                  <Link
                    to={`/teacher/exams/${examId}/results/review?task=${encodeURIComponent(taskId)}&testCase=${encodeURIComponent(tc.id)}`}
                    className="link"
                  >
                    通らなかった提出を見る
                  </Link>
                )}
              </details>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-muted">コンパイルエラーの提出と、採点後に追加したテストケースは数えていません。</p>
    </>
  );
}

function Text({ term, text }: { term: string; text: string }) {
  return (
    <div className="flex items-start gap-3">
      <dt className="w-40 shrink-0 text-muted">{term}</dt>
      <dd className="min-w-0 flex-1">
        <pre className="max-h-40 overflow-auto rounded bg-base px-2 py-1 font-mono">{text === '' ? '（出力なし）' : text}</pre>
      </dd>
    </div>
  );
}
