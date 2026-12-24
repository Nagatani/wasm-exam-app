import { useMemo, useState } from 'react';
import { Link } from '../lib/router';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { SkeletonRows } from '../components/Skeleton';
import { AiFeatureCard } from '../components/AiFeatureCard';
import { AnnouncementsCard } from '../components/student/AnnouncementsCard';
import { PracticeShortcuts } from '../components/student/PracticeShortcuts';
import { RuntimeReadinessCard } from '../components/student/RuntimeReadinessCard';
import { StudentExamList } from '../components/student/StudentExamList';
import { PracticeFilterControl, PracticeSetList } from '../components/student/PracticeSetList';
import { CourseRecord, StudySummary } from '../components/student/StudyRecord';
import { useStudentOverview } from '../hooks/useStudentOverview';
import { needsAttention, studentKpi } from '../lib/studentRecord';
import { hasNewReturn, readReturnedSeen } from '../lib/returnedSeen';
import type { PracticeFilter } from '../lib/practiceFilter';

/**
 * The student's home: the latest お知らせ, the exams to take or resume (nearest
 * deadline first), the practice sets with 続きから / 復習リスト, and the record
 * (summary + each course's trend). The same blocks are also pages of their
 * own in the menu — 試験, 演習, 成績・受験記録, お知らせ — built from the same
 * components, so either way shows the same thing.
 */
export function StudentDashboard() {
  const { profile } = useAuth();
  const { exams, practiceExams, loading, practiceLoaded, error, practiceError, reload, ready, neededRuntimes } =
    useStudentOverview();
  // What needs doing, and results returned since the student last looked.
  const current = useMemo(() => {
    const seen = profile ? readReturnedSeen(profile.id) : {};
    return exams.filter((e) => needsAttention(e) || hasNewReturn(e, seen));
  }, [exams, profile]);
  const kpi = useMemo(() => studentKpi(exams, practiceExams), [exams, practiceExams]);
  const [practiceFilter, setPracticeFilter] = useState<PracticeFilter>('all');

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード' }]} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="生徒ダッシュボード" description={`ようこそ、${profile?.displayName ?? ''} さん。`} />

        <div className="main-aside">
          <div className="main-aside__main">
            <AnnouncementsCard />
            <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />

            {error && <LoadErrorNotice message={error} onRetry={reload} />}

            <section className="page-section" aria-labelledby="exam-list-heading">
              <div className="section-header">
                <h2 id="exam-list-heading" className="section-header__title">
                  受験する試験・返却された結果
                </h2>
                <Link to="/student/exams" className="link text-sm">
                  すべての試験と結果
                </Link>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : current.length === 0 ? (
                !error && (
                <p className="text-sm text-muted">
                  いま受験できる試験はありません。終わった試験の結果は「試験」のページから見られます。
                </p>
                )
              ) : (
                <StudentExamList exams={current} ready={ready} />
              )}
            </section>

            <section className="page-section" aria-labelledby="practice-heading">
              <div className="section-header">
                <h2 id="practice-heading" className="section-header__title">
                  演習
                </h2>
                {practiceExams.length > 0 && (
                  <PracticeFilterControl value={practiceFilter} onChange={setPracticeFilter} />
                )}
              </div>
              {profile && <PracticeShortcuts userId={profile.id} />}
              {practiceError && <LoadErrorNotice message={practiceError} onRetry={reload} />}
              {practiceLoaded ? (
                (!practiceError || practiceExams.length > 0) && (
                  <PracticeSetList practiceExams={practiceExams} filter={practiceFilter} />
                )
              ) : (
                <SkeletonRows />
              )}
            </section>
          </div>

          <aside aria-labelledby="progress-heading" className="space-y-3">
            <div className="section-header">
              <h2 id="progress-heading" className="section-header__title">
                学習の記録
              </h2>
              <Link to="/student/records" className="link text-sm">
                受験の記録
              </Link>
            </div>
            {!loading && practiceLoaded && (exams.length > 0 || practiceExams.length > 0) && (
              <>
                <StudySummary kpi={kpi} />
                <CourseRecord exams={exams} practiceExams={practiceExams} />
              </>
            )}
            <AiFeatureCard audience="STUDENT" />
          </aside>
        </div>
      </main>
    </div>
  );
}
