import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { getExamResults, getSubmissionDetail, getTaskFailures } from '../api/exams';
import { ApiError } from '../api/client';
import type { SubmissionDetail, TaskFailures } from '../types/exam';
import { filtersFromParams, filterStudents } from '../lib/examResultsView';
import { formatDateTime } from '../lib/datetime';
import { TopBar } from '../components/layout/TopBar';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
import { PageSkeleton } from '../components/Skeleton';
import { SubmissionTaskCard } from '../components/examResults/SubmissionTaskCard';
import { SimilarSubmissions } from '../components/examResults/SimilarSubmissions';
import { VerdictFilters } from '../components/examResults/VerdictFilters';
import { useFeedbackDrafts } from '../hooks/useFeedbackDrafts';
import { usePolledData } from '../hooks/usePolledData';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useUrlParams } from '../hooks/useUrlParams';

/**
 * 提出の確認 (/teacher/exams/:examId/results/review): one task's submissions,
 * student after student, to read and comment on. The task, the filters and the
 * student shown are in the URL. Always the graded (last submitted) attempt.
 */
export function SubmissionReviewPage() {
  const { examId } = useParams<{ examId: string }>();
  const { data: results, error } = usePolledData(
    examId ?? '',
    () => getExamResults(examId!),
    // Not by itself: the list must not change under the teacher's hands.
    () => null,
    '成績の取得に失敗しました。',
  );
  const [params, setParams] = useUrlParams();
  const feedback = useFeedbackDrafts(examId, results?.exam.canEdit ?? false);
  useUnsavedGuard(feedback.dirty);
  const beforeNavigate = confirmLeaveIfDirty(feedback.dirty);

  const [details, setDetails] = useState<Record<string, SubmissionDetail>>({});
  const [detailError, setDetailError] = useState<string | null>(null);

  const filters = useMemo(() => {
    const f = filtersFromParams(params);
    const taskId = results?.tasks.some((t) => t.id === f.taskId) ? f.taskId : (results?.tasks[0]?.id ?? '');
    return { ...f, state: 'submitted' as const, taskId };
  }, [params, results]);
  // ?testCase=: only the submissions that failed it.
  const testCaseId = params.get('testCase');
  const [failures, setFailures] = useState<{ of: string; data: TaskFailures } | null>(null);
  const failuresOf = testCaseId ? filters.taskId : '';
  useEffect(() => {
    if (!failuresOf) return;
    let cancelled = false;
    getTaskFailures(examId!, failuresOf)
      .then((data) => {
        if (!cancelled) setFailures({ of: failuresOf, data });
      })
      .catch((err) => {
        if (!cancelled) setDetailError(err instanceof ApiError ? err.message : 'テストケース別の結果の取得に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [examId, failuresOf]);
  const testCases = failures?.of === failuresOf ? failures.data.testCases : [];
  const testCaseIndex = testCases.findIndex((tc) => tc.id === testCaseId);
  const waitingForTestCase = failuresOf !== '' && failures?.of !== failuresOf;
  const failedIds = testCases[testCaseIndex]?.failedStudentIds;
  const students = useMemo(
    () =>
      results && !waitingForTestCase
        ? filterStudents(results.students, filters).filter(
            (s) =>
              s.results.some((c) => c.taskId === filters.taskId && c.status !== null) &&
              (!failedIds || failedIds.includes(s.id)),
          )
        : [],
    [results, filters, failedIds, waitingForTestCase],
  );
  const index = Math.max(0, students.findIndex((s) => s.id === params.get('student')));
  const student = students[index];
  const nextId = students[index + 1]?.id;
  const hideNames = params.get('anon') === '1';

  const loadDetail = useCallback(
    (studentId: string) =>
      getSubmissionDetail(examId!, studentId).then((d) => setDetails((prev) => ({ ...prev, [studentId]: d }))),
    [examId],
  );
  const currentId = student?.id;
  const loaded = currentId !== undefined && currentId in details;
  const nextLoaded = nextId === undefined || nextId in details;
  useEffect(() => {
    if (currentId === undefined) return;
    if (!loaded) {
      let cancelled = false;
      loadDetail(currentId)
        .then(() => {
          if (!cancelled) setDetailError(null);
        })
        .catch((err) => {
          if (!cancelled) setDetailError(err instanceof ApiError ? err.message : '提出内容の取得に失敗しました。');
        });
      return () => {
        cancelled = true;
      };
    }
    // The next one ahead of time, so going on doesn't wait. If that fails,
    // it is loaded (and its error shown) when it is opened.
    if (nextId !== undefined && !nextLoaded) loadDetail(nextId).catch(() => {});
  }, [currentId, loaded, nextId, nextLoaded, loadDetail]);

  const crumbs = [
    { label: 'ダッシュボード', to: '/teacher' },
    { label: '試験・演習', to: '/teacher/exams' },
    { label: results?.exam.title ?? '試験', to: `/teacher/exams/${examId}` },
    { label: '成績', to: `/teacher/exams/${examId}/results` },
    { label: '提出の確認' },
  ];
  if (!results) {
    return error ? <PageError message={error} breadcrumbs={crumbs} /> : <PageSkeleton />;
  }

  const detail = currentId !== undefined ? details[currentId] : undefined;
  const task = detail?.tasks.find((t) => t.taskId === filters.taskId);
  const attempt = detail?.attempts.find((a) => a.attemptNumber === detail.attemptNumber);
  const unsavedCount = Object.keys(feedback.drafts).length;
  const go = (i: number) => setParams({ student: students[i].id });

  return (
    <div className="page">
      <TopBar breadcrumbs={crumbs} beforeNavigate={beforeNavigate} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <ExamPageHeader
          examId={results.exam.id}
          title={results.exam.title}
          mode="EXAM"
          beforeNavigate={beforeNavigate}
        />
        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}
        <h2 className="sr-only">提出の確認</h2>
        <search aria-label="確認する提出の絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
          <VerdictFilters
            tasks={results.tasks}
            filters={filters}
            // A test case belongs to one task.
            set={(patch) => setParams('task' in patch ? { ...patch, testCase: '' } : patch)}
            verdicts={['all', 'AC', 'not-ac', 'WA', 'CE', 'TLE', 'MLE']}
          />
          {testCaseIndex >= 0 && (
            <button type="button" className="btn btn--sm" onClick={() => setParams({ testCase: '' })}>
              テストケース {testCaseIndex + 1} が通らなかった提出 ✕
            </button>
          )}
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={hideNames}
              onChange={(e) => setParams({ anon: e.target.checked ? '1' : '' })}
            />
            氏名を隠す
          </label>
        </search>

        <SimilarSubmissions key={filters.taskId} examId={results.exam.id} taskId={filters.taskId} hideNames={hideNames} />

        {!student ? (
          <p className="text-muted">{waitingForTestCase ? (detailError ?? '読み込み中...') : '条件に一致する提出がありません。'}</p>
        ) : (
          <>
            <nav aria-label="提出の移動" className="mb-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn" disabled={index === 0} onClick={() => go(index - 1)}>
                ← 前の生徒
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={index >= students.length - 1}
                onClick={() => go(index + 1)}
              >
                次の生徒 →
              </button>
              <span role="status" className="text-sm">
                <span className="text-muted">
                  {index + 1} / {students.length} 人目{' '}
                </span>
                {!hideNames && (
                  <span className="font-bold">
                    {student.studentNumber} {student.displayName}
                  </span>
                )}
              </span>
              {unsavedCount > 0 && (
                <span className="text-xs font-bold text-warning">● 未保存のコメント {unsavedCount} 件</span>
              )}
            </nav>
            {detailError && !detail && (
              <p role="alert" className="text-sm text-danger">
                {detailError}
              </p>
            )}
            {!detail && !detailError && <p className="text-sm text-muted">読み込み中...</p>}
            {attempt && (
              <p className="mb-2 text-xs text-muted">
                {attempt.attemptNumber} 回目の受験 ・ 提出 {formatDateTime(attempt.submittedAt)}
              </p>
            )}
            {detail && task && (
              <SubmissionTaskCard
                // Another student: the code and the lists start at the top.
                key={student.id}
                examId={results.exam.id}
                task={task}
                activity={detail.activity.find((a) => a.taskId === task.taskId) ?? null}
                readOnly={!results.exam.canEdit}
                feedback={feedback}
                onFeedbackSaved={(submissionId, comment) =>
                  setDetails((prev) => ({
                    ...prev,
                    [student.id]: {
                      ...prev[student.id],
                      tasks: prev[student.id].tasks.map((t) =>
                        t.submissionId === submissionId ? { ...t, feedback: comment } : t,
                      ),
                    },
                  }))
                }
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
