import { TopBar } from '../components/layout/TopBar';
import { PageHeader } from '../components/layout/PageHeader';
import { AnnouncementsCard } from '../components/student/AnnouncementsCard';

// お知らせ: every announcement for this student that hasn't expired.
export function StudentAnnouncementsPage() {
  return (
    <div className="page">
      <TopBar breadcrumbs={[{ label: 'ダッシュボード', to: '/student' }, { label: 'お知らせ' }]} />
      <main id="main-content" tabIndex={-1} className="max-w-3xl outline-none">
        <PageHeader title="お知らせ" description="先生からのお知らせです。掲載期限を過ぎたものは表示されません。" />
        <AnnouncementsCard all />
      </main>
    </div>
  );
}
