import { useMemo } from 'react';
import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { LoadErrorNotice } from '../components/LoadErrorNotice';
import { SkeletonRows } from '../components/Skeleton';
import { SaveMyCode } from '../components/student/SaveMyCode';
import { AttemptHistory, CourseRecord, StudySummary } from '../components/student/StudyRecord';
import { useStudentOverview } from '../hooks/useStudentOverview';
import { studentKpi } from '../lib/studentRecord';

// 成績・受験記録: the summary, each course's score trend and practice
// progress, and every exam attempt so far.
export function StudentRecordsPage() {
  const { exams, practiceExams, loading, practiceLoaded, error, practiceError, reload } = useStudentOverview();
  const kpi = useMemo(() => studentKpi(exams, practiceExams), [exams, practiceExams]);
  // One entry per course; the exams for every student come last.
  const courses = useMemo(() => {
    const names = new Map([...exams, ...practiceExams].map((e) => [e.courseId, e.courseName ?? '共通の試験・演習']));
    return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => Number(a.id === null) - Number(b.id === null));
  }, [exams, practiceExams]);
  const ready = !loading && practiceLoaded;
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/student' }, { label: '成績・受験記録' }]} />
      <main id="main-content" tabIndex={-1} className="max-w-5xl outline-none">
        <PageHeader
          title="成績・受験記録"
          description="お試し試験は平均や推移には含めず、受験の記録にだけ載せています。"
        />
        {(error ?? practiceError) && (
          <LoadErrorNotice message={error ?? practiceError ?? ''} onRetry={reload} />
        )}
        {!ready ? (
          <SkeletonRows />
        ) : (
          <>
            <div className="mb-6">
              <StudySummary kpi={kpi} />
            </div>
            <section className="page-section" aria-labelledby="course-record-heading">
              <div className="section-header">
                <h2 id="course-record-heading" className="section-header__title">
                  クラスごとの成績と進み具合
                </h2>
              </div>
              {exams.length === 0 && practiceExams.length === 0 ? (
                <p className="text-sm text-muted">試験や演習に取り組むと、ここに成績と進み具合が表示されます。</p>
              ) : (
                <CourseRecord exams={exams} practiceExams={practiceExams} />
              )}
            </section>
            <section className="page-section" aria-labelledby="attempt-history-heading">
              <div className="section-header">
                <h2 id="attempt-history-heading" className="section-header__title">
                  受験の記録
                </h2>
              </div>
              <AttemptHistory exams={exams} />
            </section>
            {courses.length > 0 && (
              <section className="page-section" aria-labelledby="save-code-heading">
                <div className="section-header">
                  <h2 id="save-code-heading" className="section-header__title">
                    自分のコードを保存
                  </h2>
                </div>
                <SaveMyCode courses={courses} />
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
