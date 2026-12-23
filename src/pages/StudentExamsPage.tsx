import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { SkeletonRows } from '../components/Skeleton';
import { EmptyState } from '../components/EmptyState';
import { StudentExamList } from '../components/student/StudentExamList';
import { RuntimeReadinessCard } from '../components/student/RuntimeReadinessCard';
import { useStudentOverview } from '../hooks/useStudentOverview';

// 試験: every exam the student can see — to take, to resume, or to look back
// on (結果を見る) once it's closed.
export function StudentExamsPage() {
  const { exams, loading, error, reload, ready, neededRuntimes } = useStudentOverview();
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/student' }, { label: '試験' }]} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="試験" description="受験できる試験と、これまでの試験の結果です。締切の近い順に並びます。" />
        <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />
        {error && <LoadErrorNotice message={error} onRetry={reload} />}
        {loading ? (
          <SkeletonRows />
        ) : exams.length === 0 ? (
          !error && <EmptyState message="現在受験できる試験はありません。" />
        ) : (
          <StudentExamList exams={exams} ready={ready} />
        )}
      </main>
    </div>
  );
}
