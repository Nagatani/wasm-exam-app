import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { AiFeatureCard } from '../components/AiFeatureCard';
import { PageHeader } from '../components/layout/PageHeader';
import { ClassOverview, TeacherOverviewStats } from '../components/teacher/ClassOverview';
import { TeacherExamList } from '../components/teacher/TeacherExamList';
import { useTeacherOverview } from '../hooks/useTeacherOverview';
import { GradingBacklogNotice } from '../components/teacher/GradingBacklogNotice';
import { CodeClaimsNotice } from '../components/teacher/CodeClaimsNotice';
import { UpcomingExams } from '../components/teacher/UpcomingExams';
import { ResetRequestsNotice } from '../components/teacher/ResetRequestsNotice';

/**
 * The teacher's home: the overview numbers, every exam / practice set and
 * クラスの状況 side by side. The same blocks are also pages of their own in the
 * menu — 試験・演習 (/teacher/exams) and クラスの状況 (/teacher/class-status) —
 * built from the same components.
 */
export function TeacherDashboard() {
  const { profile } = useAuth();
  const { exams, dashboard, loading, error, reload } = useTeacherOverview();

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード' }]} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="教員ダッシュボード" description={`ようこそ、${profile?.displayName ?? ''} さん。`} />

        <GradingBacklogNotice />
        <ResetRequestsNotice />
        <CodeClaimsNotice />
        <UpcomingExams exams={exams} />
        {dashboard && <TeacherOverviewStats dashboard={dashboard} />}

        <div className="page-section main-aside">
          <TeacherExamList
            exams={exams}
            loading={loading}
            loadError={error}
            onChanged={reload}
            className="main-aside__main"
          />

          <aside aria-labelledby="course-overview-heading" className="main-aside__aside">
            <div className="section-header">
              <h2 id="course-overview-heading" className="section-header__title">
                クラスの状況
              </h2>
            </div>
            {dashboard && <ClassOverview dashboard={dashboard} />}

            <div className="mt-4">
              <AiFeatureCard audience="TEACHER" />
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
