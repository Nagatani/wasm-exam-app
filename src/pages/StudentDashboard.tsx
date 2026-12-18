import { useMemo } from 'react';
import { Link } from '../lib/router';
import { useAuth } from '../contexts/useAuth';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { AiFeatureCard } from '../components/AiFeatureCard';
import { AnnouncementsCard } from '../components/student/AnnouncementsCard';
import { PracticeShortcuts } from '../components/student/PracticeShortcuts';
import { RuntimeReadinessCard } from '../components/student/RuntimeReadinessCard';
import { StudentExamList } from '../components/student/StudentExamList';
import { StudySummary } from '../components/student/StudyRecord';
import { useStudentOverview } from '../hooks/useStudentOverview';
import { needsAttention, studentKpi } from '../lib/studentRecord';

/**
 * The student's home: what needs doing now (the latest お知らせ, the exams to
 * take or resume, 続きから and the 復習リスト) and the record in brief. Every
 * full list is its own page in the menu — 試験, 演習, 成績・受験記録, お知らせ —
 * and each block here links to it.
 */
export function StudentDashboard() {
  const { profile } = useAuth();
  const { exams, practiceExams, loading, practiceLoaded, error, ready, neededRuntimes } = useStudentOverview();
  const current = useMemo(() => exams.filter(needsAttention), [exams]);
  const kpi = useMemo(() => studentKpi(exams, practiceExams), [exams, practiceExams]);
  const solvedSets = practiceExams.filter((p) => p.taskCount > 0 && p.solvedTaskCount >= p.taskCount).length;

  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード' }]} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader title="生徒ダッシュボード" description={`ようこそ、${profile?.displayName ?? ''} さん。`} />

        <div className="main-aside">
          <div className="main-aside__main">
            <AnnouncementsCard />
            <RuntimeReadinessCard ready={ready} needed={neededRuntimes} />

            {error && (
              <p role="alert" className="mb-4 text-sm text-danger">
                {error}
              </p>
            )}

            <section className="page-section" aria-labelledby="exam-list-heading">
              <div className="section-header">
                <h2 id="exam-list-heading" className="section-header__title">
                  受験する試験
                </h2>
                <Link to="/student/exams" className="link text-sm">
                  すべての試験と結果
                </Link>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : current.length === 0 ? (
                <p className="text-sm text-muted">
                  いま受験できる試験はありません。終わった試験の結果は「試験」のページから見られます。
                </p>
              ) : (
                <StudentExamList exams={current} ready={ready} />
              )}
            </section>

            <section className="page-section" aria-labelledby="practice-heading">
              <div className="section-header">
                <h2 id="practice-heading" className="section-header__title">
                  演習
                </h2>
                <Link to="/student/practice" className="link text-sm">
                  演習セットの一覧
                </Link>
              </div>
              {profile && <PracticeShortcuts userId={profile.id} />}
              {practiceLoaded && (
                <p className="text-sm text-muted">
                  {practiceExams.length === 0
                    ? '現在利用できる演習セットはありません。'
                    : `演習セット ${practiceExams.length}件（すべて正解 ${solvedSets}件）。`}
                </p>
              )}
            </section>
          </div>

          <aside aria-labelledby="progress-heading" className="space-y-3">
            <div className="section-header">
              <h2 id="progress-heading" className="section-header__title">
                学習の記録
              </h2>
              <Link to="/student/records" className="link text-sm">
                成績・受験記録
              </Link>
            </div>
            {!loading && practiceLoaded && <StudySummary kpi={kpi} />}
            <AiFeatureCard audience="STUDENT" />
          </aside>
        </div>
      </main>
    </div>
  );
}
