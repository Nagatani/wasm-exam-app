import { useEffect, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { getExam, getPublishCheck, type PublishIssue } from '../api/exams';
import { ApiError } from '../api/client';
import type { ExamDetail } from '../types/exam';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
import { PageSkeleton } from '../components/Skeleton';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ReadOnlyNotice } from '../components/ReadOnlyNotice';
import { useOnChange } from '../hooks/useOnChange';
import { ExamTasksTab } from '../components/examDetail/ExamTasksTab';
import { ExamSettingsTab } from '../components/examDetail/ExamSettingsTab';
import { examFormKey, type SavedExam } from '../lib/examForm';

export type ExamDetailSection = 'tasks' | 'settings';

// One component for an exam's 問題 tab (/teacher/exams/:examId) and its 設定
// tab (…/settings): App.tsx mounts it with a different `key` per tab, so
// leaving the settings tab drops unsaved form edits after the confirm.
export function ExamDetailPage({ section = 'tasks' }: { section?: ExamDetailSection }) {
  const { examId } = useParams<{ examId: string }>();
  const [exam, setExam] = useState<ExamDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [publishIssues, setPublishIssues] = useState<PublishIssue[] | null>(null);
  // examFormKey of the exam as the server holds it ('' until loaded).
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [objectivesDirty, setObjectivesDirty] = useState(false);

  function refreshPublishCheck(id: string) {
    getPublishCheck(id)
      .then(({ issues }) => setPublishIssues(issues))
      .catch(() => setPublishIssues(null));
  }

  useOnChange(examId, () => setLoading(true));
  useEffect(() => {
    if (!examId) return;
    getExam(examId)
      .then(({ exam }) => {
        setExam(exam);
        setSavedSnapshot(examFormKey(exam));
        refreshPublishCheck(examId);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [examId]);

  // Same fetch as the initial load, but without the `loading` flip — used to refresh
  // the task list after a bank picker action (add / import) without
  // replacing the whole page with <PageSkeleton /> (which would unmount the
  // still-open picker modal along with it, discarding its in-progress
  // search).
  // Only the task list (and the 学習のねらい, saved on their own) is taken
  // from the response: the metadata form may hold unsaved edits.
  async function reloadTasksQuietly() {
    if (!examId) return;
    try {
      const { exam: fresh } = await getExam(examId);
      setExam((prev) =>
        prev ? { ...prev, tasks: fresh.tasks, objectives: fresh.objectives } : fresh,
      );
      refreshPublishCheck(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '試験の取得に失敗しました。');
    }
  }

  const formDirty = exam ? examFormKey(exam) !== savedSnapshot : false;
  const dirty = formDirty || objectivesDirty;
  useUnsavedGuard(dirty);
  const readOnly = exam ? !exam.canEdit : false;
  // The header, breadcrumbs and tabs follow the saved exam, not the form's
  // unsaved edits (a mode switch changes the tabs only once saved).
  const saved: SavedExam | null = savedSnapshot
    ? JSON.parse(savedSnapshot)
    : null;

  if (loading) {
    return <PageSkeleton />;
  }

  if (!exam) {
    return (
      <PageError
        message={error ?? '試験が見つかりません。'}
        breadcrumbs={[{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験・演習', to: '/teacher/exams' }, { label: '試験詳細' }]}
      />
    );
  }

  const savedTitle = saved?.title || exam.title;
  const pageBreadcrumbs =
    section === 'settings'
      ? [
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: savedTitle || '試験詳細', to: `/teacher/exams/${exam.id}` },
          { label: '設定' },
        ]
      : [{ label: 'ダッシュボード', to: '/teacher' }, { label: '試験・演習', to: '/teacher/exams' }, { label: savedTitle || '試験詳細' }];

  return (
    <div className="page">
      <TopBar breadcrumbs={pageBreadcrumbs} beforeNavigate={confirmLeaveIfDirty(dirty)} />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <ExamPageHeader
          examId={exam.id}
          title={saved?.title ?? exam.title}
          mode={saved?.mode ?? exam.mode}
          badges={
            (saved?.status ?? exam.status) === 'PUBLISHED' ? (
              <span className="badge badge--success badge--solid">公開中</span>
            ) : (
              <span className="badge badge--neutral">下書き</span>
            )
          }
          beforeNavigate={confirmLeaveIfDirty(dirty)}
        />
        {readOnly && <ReadOnlyNotice createdBy={exam.createdBy} />}

        {section === 'tasks' ? (
          <ExamTasksTab
            exam={exam}
            setExam={setExam}
            saved={saved}
            dirty={dirty}
            readOnly={readOnly}
            publishIssues={publishIssues}
            onPublishCheck={refreshPublishCheck}
            onReload={reloadTasksQuietly}
            onObjectivesDirty={setObjectivesDirty}
            error={error}
            setError={setError}
          />
        ) : (
          <ExamSettingsTab
            exam={exam}
            setExam={setExam}
            saved={saved}
            dirty={dirty}
            readOnly={readOnly}
            publishIssues={publishIssues}
            onPublishCheck={refreshPublishCheck}
            savedSnapshot={savedSnapshot}
            setSavedSnapshot={setSavedSnapshot}
          />
        )}
      </main>
    </div>
  );
}
