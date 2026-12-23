import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { ClassOverview, TeacherOverviewStats } from '../components/teacher/ClassOverview';
import { RefreshButton } from '../components/RefreshButton';
import { useTeacherOverview } from '../hooks/useTeacherOverview';

// クラスの状況: the dashboard's overview numbers and per-class summary as a
// page of its own.
export function TeacherClassStatusPage() {
  const { dashboard, loading, error, updatedAt, reload } = useTeacherOverview();
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: 'クラスの状況' }]} />
      <main id="main-content" tabIndex={-1} className="max-w-5xl outline-none">
        <PageHeader
          title="クラスの状況"
          description="クラスごとに、公開中の試験の平均得点率・提出率と演習の進み具合を表示します。"
          actions={<RefreshButton updatedAt={updatedAt} refreshing={loading} onRefresh={() => void reload()} />}
        />
        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}
        {dashboard ? (
          <>
            <TeacherOverviewStats dashboard={dashboard} />
            <section className="page-section" aria-label="クラスごとの状況">
              <ClassOverview dashboard={dashboard} wide />
            </section>
          </>
        ) : (
          !error && <SkeletonRows />
        )}
      </main>
    </div>
  );
}
