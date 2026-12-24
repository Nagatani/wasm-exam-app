import { useEffect, useState } from 'react';
import { Link } from '../lib/router';
import { useParams } from '../lib/routerContext';
import { getPracticeExam } from '../api/practice';
import { ApiError } from '../api/client';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { PageSkeleton } from '../components/Skeleton';
import { LANGUAGE_LABEL } from '../lib/language';
import type { PracticeExamDetail } from '../types/practice';
import { useAuth } from '../contexts/useAuth';
import { markReturnedSeen } from '../lib/returnedSeen';
import { useNow } from '../hooks/useNow';
import { DueLabel } from '../components/student/PracticeSetList';
import { useOnChange } from '../hooks/useOnChange';

// Read-only task list for one practice set (Exam, mode: PRACTICE) — the
// practice-mode counterpart to picking a task inside an exam. No attempt to
// start: every task is directly enterable, any number of times.
export function PracticeSetPage() {
  const { examId } = useParams<{ examId: string }>();
  const [exam, setExam] = useState<PracticeExamDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(60_000);
  const profileId = useAuth().profile?.id;

  useOnChange(examId, () => setLoading(true));
  useEffect(() => {
    if (!examId) return;
    getPracticeExam(examId)
      .then(({ exam }) => {
        setExam(exam);
        if (profileId && exam.commentedAt) markReturnedSeen(profileId, exam.id, exam.commentedAt);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '演習セットの取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [examId, profileId]);

  if (loading) {
    return <PageSkeleton />;
  }

  if (!exam) {
    return (
      <PageError
        message={error ?? '演習セットが見つかりません。'}
        breadcrumbs={[{ label: 'ダッシュボード', to: '/student' }, { label: '演習', to: '/student/practice' }]}
      />
    );
  }

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/student' },
          { label: '演習', to: '/student/practice' },
          { label: exam.title },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={exam.title}
          badges={<span className="badge badge--highlight">演習</span>}
          description={`時間制限はありません。何度でも実行・提出できます。合計 ${exam.totalPoints}点 ・ 問題数 ${exam.tasks.length}`}
        />
        <DueLabel dueAt={exam.dueAt} done={exam.tasks.every((t) => t.progress === 'solved')} now={now} />
        {exam.description && <p className="mb-4 whitespace-pre-wrap text-muted">{exam.description}</p>}
        <p className="mb-3 text-xs text-muted">
          問題に取り組んでいる間の「実行」・コピー・貼り付け・画面から離れた操作（ほかのタブやアプリへの切り替え）の回数と時刻が記録され、先生が確認できます。
        </p>

        <ul className="card card--flush card--divided">
          {exam.tasks.map((task) => (
            <li key={task.id}>
              <Link
                to={`/student/practice/exams/${exam.id}/tasks/${task.id}`}
                className="flex items-center justify-between gap-2 px-4 py-3 hover:bg-raised"
              >
                <span>
                  {task.order + 1}. {task.title}
                </span>
                <span className="flex items-center gap-3 text-sm text-muted">
                  {task.commentCount > 0 && <span className="text-accent">💬 先生からのコメント {task.commentCount}件</span>}
                  {task.progress === 'solved' ? (
                    <span className="font-bold text-success">✓ 正解済み</span>
                  ) : task.progress === 'attempted' ? (
                    <span className="text-warning">挑戦中</span>
                  ) : null}
                  <span>
                    {LANGUAGE_LABEL[task.language]} ・ {task.points}点
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
