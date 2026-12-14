import type { ReactNode } from 'react';
import type { ExamMode } from '../../types/exam';
import { PageHeader } from '../layout/PageHeader';
import { UnderlineNav, type TabItem } from '../layout/UnderlineNav';

function examTabs(examId: string, mode: ExamMode): TabItem[] {
  const base = `/teacher/exams/${examId}`;
  return [
    { to: base, label: '問題', end: true },
    mode === 'EXAM'
      ? { to: `${base}/results`, label: '成績' }
      : { to: `${base}/practice-stats`, label: '演習の状況' },
    { to: `${base}/print`, label: '印刷' },
    { to: `${base}/settings`, label: '設定' },
  ];
}

/**
 * The shared header of an exam's teacher pages (ExamDetailPage,
 * ExamResultsPage, PracticeStatsPage, ExamPrintPage): the exam title with
 * its mode badge, then tabs between those pages.
 */
export function ExamPageHeader({
  examId,
  title,
  mode,
  badges,
  actions,
  beforeNavigate,
}: {
  examId: string;
  title: string;
  mode: ExamMode;
  badges?: ReactNode;
  actions?: ReactNode;
  beforeNavigate?: () => Promise<boolean>;
}) {
  return (
    <PageHeader
      title={title || '（無題の試験）'}
      badges={
        <>
          <span className={`badge ${mode === 'PRACTICE' ? 'badge--highlight' : 'badge--accent'}`}>
            {mode === 'PRACTICE' ? '演習' : '試験'}
          </span>
          {badges}
        </>
      }
      actions={actions}
    >
      <UnderlineNav items={examTabs(examId, mode)} label="試験のページ" beforeNavigate={beforeNavigate} />
    </PageHeader>
  );
}
