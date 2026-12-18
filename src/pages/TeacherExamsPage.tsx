import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { TeacherExamList } from '../components/teacher/TeacherExamList';
import { useTeacherOverview } from '../hooks/useTeacherOverview';

// 試験・演習: the dashboard's exam / practice list as a page of its own.
export function TeacherExamsPage() {
  const { exams, loading, error, reload } = useTeacherOverview();
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験・演習' }]} />
      <main id="main-content" tabIndex={-1} className="max-w-5xl outline-none">
        <PageHeader
          title="試験・演習"
          description="作成した試験と演習セットの一覧です。新規作成・複製・インポートもここから行えます。"
        />
        <TeacherExamList exams={exams} loading={loading} loadError={error} onChanged={reload} />
      </main>
    </div>
  );
}
