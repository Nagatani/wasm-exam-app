import { useState } from 'react';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { SkeletonRows } from '../components/Skeleton';
import { PracticeShortcuts } from '../components/student/PracticeShortcuts';
import { PracticeFilterControl, PracticeSetList } from '../components/student/PracticeSetList';
import { RuntimeReadinessCard } from '../components/student/RuntimeReadinessCard';
import { useStudentOverview } from '../hooks/useStudentOverview';
import type { PracticeFilter } from '../lib/practiceFilter';

// 演習: 続きから and the 復習リスト, then every practice set with a filter.
export function StudentPracticePage() {
  const { profile } = useAuth();
  const { practiceExams, practiceLoaded, practiceError, reload, ready, neededRuntimes } = useStudentOverview();
  const [filter, setFilter] = useState<PracticeFilter>('all');
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/student' }, { label: '演習' }]} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="演習" description="時間制限なしで何度でも提出できる練習問題です。" />
        <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />
        {profile && <PracticeShortcuts userId={profile.id} />}
        <section className="page-section" aria-labelledby="practice-sets-heading">
          <div className="section-header">
            <h2 id="practice-sets-heading" className="section-header__title">
              演習セット
            </h2>
            {practiceExams.length > 0 && <PracticeFilterControl value={filter} onChange={setFilter} />}
          </div>
          {practiceError && <LoadErrorNotice message={practiceError} onRetry={reload} />}
          {practiceLoaded ? (
            (!practiceError || practiceExams.length > 0) && (
              <PracticeSetList practiceExams={practiceExams} filter={filter} />
            )
          ) : (
            <SkeletonRows />
          )}
        </section>
      </main>
    </div>
  );
}
