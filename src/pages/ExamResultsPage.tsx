import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from '../lib/routerContext';
import { deleteStudentExamResults, downloadExamResultsCsv, getCodeClaims, getExamResults } from '../api/exams';
import { ApiError } from '../api/client';
import type { ExamResults, StudentResultRow } from '../types/exam';
import { filtersFromParams, filterStudents, isFiltering, type StateFilter } from '../lib/examResultsView';
import { TopBar } from '../components/layout/TopBar';
import { SegmentedControl } from '../components/SegmentedControl';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { GuardedLink } from '../components/layout/GuardedLink';
import { PageSkeleton } from '../components/Skeleton';
import { RefreshButton } from '../components/RefreshButton';
import { isAiAssistEnabled, onAiAssistSettingsChanged } from '../ai/aiAssistSettings';
import {
  defaultDir,
  isSortKey,
  sortFromParam,
  sortRows,
  sortToParam,
  sortValue,
  type SortKey,
} from '../components/examResults/sorting';
import { SortHeader } from '../components/examResults/ResultsTableParts';
import { ResultsOverview } from '../components/examResults/ResultsOverview';
import { VerdictFilters } from '../components/examResults/VerdictFilters';
import { Section } from '../components/layout/Section';
import { StudentResultRowGroup } from '../components/examResults/StudentResultRowGroup';
import { useRegradeJob } from '../hooks/useRegradeJob';
import { ExamLiveTools } from '../components/examResults/ExamLiveTools';
import { CodeClaims } from '../components/examResults/CodeClaims';
import { SignalOverview } from '../components/AttemptSignals';
import { ErrorText } from '../components/ErrorText';
import { RegradeStatus } from '../components/examResults/RegradeStatus';
import { MenuButton } from '../components/MenuButton';
import { MoreIcon } from '../components/layout/icons';
import { useFeedbackDrafts } from '../hooks/useFeedbackDrafts';
import { usePolledData } from '../hooks/usePolledData';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useUrlParams } from '../hooks/useUrlParams';
import { ReleasePanel } from '../components/examResults/ReleasePanel';
import { CSV_HINT } from '../lib/csvHint';
import { NAME_LEFT, pinStyle, TOGGLE_WIDTH } from '../components/examResults/pinnedColumns';
import { CrashPanel } from '../components/CrashNotice';
import { ErrorBoundary } from '../components/ErrorBoundary';

const AiMisconceptionPanel = lazy(() => import('../components/AiMisconceptionPanel'));

// Above this many tasks the per-task columns start hidden.
const MAX_TASK_COLUMNS = 8;

// While something is going on: often during grading (normally seconds), else
// enough to watch a room take the exam.
function refreshInterval(results: ExamResults): number {
  return results.students.some((s) => s.grading) ? 10_000 : 30_000;
}

const count = (n: number, label: string, unit: string) => (n > 0 ? [`${label} ${n}${unit}`] : []);

// Past the class's figures, down to the one student asked for.
const scrollToOnly = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'start' });

export function ExamResultsPage() {
  const { examId } = useParams<{ examId: string }>();
  const {
    data: results,
    error: loadError,
    updatedAt,
    refreshing,
    reload,
  } = usePolledData(examId ?? '', () => getExamResults(examId!), refreshInterval, '成績の取得に失敗しました。');
  // Kept apart from the results: its failure must not take the page down.
  const claims = usePolledData(`claims:${examId}`, () => getCodeClaims(examId!), () => 60_000, '申告の取得に失敗しました。');
  const [actionError, setActionError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [revertTarget, setRevertTarget] = useState<StudentResultRow | null>(null);
  const [params, setParams] = useUrlParams();
  // A link to one student (from their record): only their row, opened.
  const onlyId = params.get('student');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(onlyId ? [onlyId] : []));
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const sort = useMemo(() => sortFromParam(params.get('sort'), isSortKey), [params]);
  const feedback = useFeedbackDrafts(examId, results?.exam.canEdit ?? false);
  useUnsavedGuard(feedback.dirty);
  // Bumped when submissions changed under an opened detail (a regrade, an accepted claim).
  const [regradeCount, setRegradeCount] = useState(0);
  const regrade = useRegradeJob(examId, results?.exam.canEdit ?? false, () => {
    setRegradeCount((n) => n + 1);
    void reload();
  });
  const [regradeScope, setRegradeScope] = useState<'all' | 'stale' | null>(null);
  const beforeNavigate = confirmLeaveIfDirty(feedback.dirty);
  const navigate = useNavigate();
  async function openHistory() {
    if (await beforeNavigate()) navigate(`/teacher/admin/history?exam=${examId}`);
  }
  const [aiAssistEnabled, setAiAssistEnabled] = useState(() => isAiAssistEnabled());
  useEffect(() => {
    return onAiAssistSettingsChanged(() => {
      setAiAssistEnabled(isAiAssistEnabled());
    });
  }, []);

  const visibleStudents = useMemo(() => {
    if (!results) return [];
    if (onlyId && results.students.some((s) => s.id === onlyId)) return results.students.filter((s) => s.id === onlyId);
    const rows = filterStudents(results.students, filters);
    return sort ? sortRows(rows, (row) => sortValue(sort.key, row), sort.dir) : rows;
  }, [results, filters, sort, onlyId]);

  function handleSort(key: SortKey) {
    const dir = sort?.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : defaultDir(key);
    setParams({ sort: sortToParam({ key, dir }) });
  }

  async function handleDownload() {
    if (!examId) return;
    setDownloading(true);
    setActionError(null);
    try {
      await downloadExamResultsCsv(examId);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'CSVのダウンロードに失敗しました。');
    } finally {
      setDownloading(false);
    }
  }

  function toggleExpanded(studentId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) {
        next.delete(studentId);
      } else {
        next.add(studentId);
      }
      return next;
    });
  }

  async function handleRevert(studentId: string) {
    if (!examId) return;
    setRevertingId(studentId);
    setActionError(null);
    try {
      await deleteStudentExamResults(examId, studentId);
      await reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '差し戻しに失敗しました。');
    } finally {
      setRevertingId(null);
    }
  }

  if (!results && !loadError) {
    return <PageSkeleton />;
  }

  if (!results) {
    return (
      <PageError
        message={loadError ?? '試験が見つかりません。'}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: '試験', to: `/teacher/exams/${examId}` },
          { label: '成績' },
        ]}
      />
    );
  }

  const error = actionError ?? loadError;
  const only = onlyId ? results.students.find((s) => s.id === onlyId) : undefined;
  const staleTasks = results.tasks.filter((t) => t.staleCount > 0);
  const showTasks = params.has('cols') ? params.get('cols') === '1' : results.tasks.length <= MAX_TASK_COLUMNS;
  const unsavedCount = Object.keys(feedback.drafts).length;
  const reviewParams = new URLSearchParams();
  for (const key of ['task', 'verdict', 'uncommented', 'q']) {
    const value = params.get(key);
    if (value) reviewParams.set(key, value);
  }
  const reviewLink = `/teacher/exams/${results.exam.id}/results/review${reviewParams.size ? `?${reviewParams}` : ''}`;

  return (
    <div className="page">
      <TopBar
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: results.exam.title, to: `/teacher/exams/${results.exam.id}` },
          { label: '成績' },
        ]}
        beforeNavigate={beforeNavigate}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <ExamPageHeader
          examId={results.exam.id}
          title={results.exam.title}
          mode="EXAM"
          beforeNavigate={beforeNavigate}
          actions={
            <>
            <RefreshButton updatedAt={updatedAt} refreshing={refreshing} onRefresh={() => void reload()} />
            <button type="button" onClick={handleDownload} disabled={downloading} className="btn" title={CSV_HINT}>
              {downloading ? 'ダウンロード中...' : 'CSVダウンロード'}
            </button>
            {results.exam.canEdit && (
              <MenuButton
                label={<MoreIcon />}
                ariaLabel="成績のその他の操作"
                className="btn px-2.5"
                items={[
                  {
                    label: '操作履歴',
                    description: '差し戻し・時間延長・再採点などを、誰がいつ行ったか',
                    onSelect: () => void openHistory(),
                  },
                  {
                    label: regrade.busy ? '再採点中...' : 'すべての提出を再採点',
                    description: '全問題の既存の提出を、現在のテストケース・比較設定・配点で採点し直します',
                    disabled: regrade.busy,
                    onSelect: () => setRegradeScope('all'),
                  },
                ]}
              />
            )}
            </>
          }
        />

        {error && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error}
          </p>
        )}

      <ReleasePanel
        exam={results.exam}
        unsettled={[
          ...count(results.students.filter((s) => s.state === 'IN_PROGRESS').length, '受験中', '人'),
          ...count(results.students.filter((s) => s.grading).length, '採点中', '人'),
          ...count(staleTasks.reduce((n, t) => n + t.staleCount, 0), '変更後に再採点していない提出', '件'),
          ...count((claims.data?.claims ?? []).filter((c) => c.status === 'PENDING').length, '未対応の申告', '件'),
        ]}
        onChanged={reload}
      />
      <RegradeStatus job={regrade.job} error={regrade.error} />
      {staleTasks.length > 0 && !regrade.busy && (
        <div role="status" className="callout callout--warning mb-4 flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-bold">採点した後に変更された問題があります。</span>
            {staleTasks.map((t) => `${t.order + 1}. ${t.title}（${t.staleCount}件）`).join('、')}
            の判定と得点は、変更前のテストケース・比較設定・配点によるものです。
          </span>
          {results.exam.canEdit && (
            <button type="button" className="btn" onClick={() => setRegradeScope('stale')}>
              再採点する
            </button>
          )}
        </div>
      )}

      {results.students.length === 0 ? (
        <p className="text-muted">生徒が登録されていません。</p>
      ) : (
        <>
          {results.exam.canEdit && (
            <ExamLiveTools
              examId={results.exam.id}
              taking={results.students.filter((s) => s.state === 'IN_PROGRESS')}
              shown={isFiltering(filters) ? visibleStudents.filter((s) => s.state === 'IN_PROGRESS') : null}
              notices={results.notices}
              shuffled={results.exam.shuffleTasks}
              heldUntil={results.settlingHeldUntil}
              onChanged={reload}
            />
          )}

          <ResultsOverview results={results} />

          <ErrorText className="mb-4 text-sm">{claims.error}</ErrorText>
          <CodeClaims
            examId={results.exam.id}
            claims={claims.data?.claims ?? []}
            readOnly={!results.exam.canEdit}
            onDecided={() => {
              setRegradeCount((n) => n + 1);
              void claims.reload();
              void reload();
            }}
          />

          {aiAssistEnabled && results.tasks.length > 0 && (
            <ErrorBoundary fallback={<CrashPanel name="AIによるつまずきの要約" />}>
          <Suspense fallback={null}>
              <AiMisconceptionPanel
                examId={examId!}
                tasks={results.tasks}
                students={results.students.filter((s) => s.enrolled && s.lastSubmittedAt !== null)}
              />
            </Suspense>
          </ErrorBoundary>
          )}

          <Section
            title="生徒別の成績"
            actions={
              <GuardedLink to={reviewLink} beforeNavigate={beforeNavigate} className="btn">
                提出を順に確認する
              </GuardedLink>
            }
          >
          <SignalOverview
            students={results.students.filter((s) => s.enrolled)}
            value={filters.signal}
            onChange={(signal) => setParams({ signal: signal === 'all' ? '' : signal, student: '' })}
          />
          <search aria-label="受験者の検索と絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={filters.query}
              onChange={(e) => setParams({ q: e.target.value, student: '' })}
              placeholder="学籍番号・氏名で検索"
              aria-label="学籍番号・氏名で検索"
              className="input input--sm w-56 px-3 py-1.5"
            />
            <SegmentedControl
              label="受験の状況で絞り込み"
              options={[
                ['all', 'すべて'],
                ['submitted', '提出済み'],
                ['in-progress', '受験中'],
                ['grading', '採点中'],
                ['not-started', '未受験'],
              ]}
              value={filters.state}
              onChange={(state: StateFilter) => setParams({ state: state === 'all' ? '' : state })}
            />
            <VerdictFilters
              tasks={results.tasks}
              filters={filters}
              set={setParams}
              anyTask
              verdicts={['all', 'AC', 'not-ac', 'WA', 'CE', 'TLE', 'MLE', 'none']}
            />
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={showTasks}
                onChange={(e) => setParams({ cols: e.target.checked ? '1' : '0' })}
              />
              問題ごとの列
            </label>
            <span className="text-xs text-muted">
              表示 {visibleStudents.length} / {results.students.length} 人
            </span>
          </search>
          {only && (
            <p className="callout callout--accent mb-3 flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <span ref={scrollToOnly}>
                {only.studentNumber} {only.displayName} の成績だけを表示しています。
              </span>
              <button type="button" className="btn btn--sm" onClick={() => setParams({ student: '' })}>
                全員を表示する
              </button>
            </p>
          )}
          {unsavedCount > 0 && (
            <p role="status" className="callout callout--warning mb-3 px-3 py-2 text-sm">
              保存していないコメントが {unsavedCount} 件あります。行を閉じても、この画面を離れるまでは残ります。
            </p>
          )}

          {visibleStudents.length === 0 ? (
            <p className="text-muted">
              {isFiltering(filters) ? '条件に一致する生徒がいません。' : '生徒が登録されていません。'}
            </p>
          ) : (
            <div className="data-table-box">
              <table className="data-table">
                <caption className="sr-only">生徒別成績一覧</caption>
                <thead>
                  <tr>
                    <th scope="col" className="data-table__pin px-3 py-2" style={pinStyle('0', TOGGLE_WIDTH)}>
                      <span className="sr-only">詳細</span>
                    </th>
                    <SortHeader label="学籍番号" sortKey="studentNumber" pin={TOGGLE_WIDTH} sort={sort} onSort={handleSort} />
                    <SortHeader label="氏名" sortKey="displayName" pin={NAME_LEFT} sort={sort} onSort={handleSort} />
                    <SortHeader label="合計点" sortKey="totalScore" align="end" sort={sort} onSort={handleSort} />
                    {showTasks &&
                      results.tasks.map((t) => (
                        <SortHeader<SortKey>
                          key={t.id}
                          wrap
                          label={`${t.order + 1}. ${t.title}`}
                          title={`${t.order + 1}. ${t.title}（${t.points}点）`}
                          sortKey={`task:${t.id}`}
                          sort={sort}
                          onSort={handleSort}
                        />
                      ))}
                    <SortHeader label="受験" sortKey="attemptCount" sort={sort} onSort={handleSort} />
                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold">
                      個別対応
                    </th>
                    <SortHeader label="所要時間" sortKey="elapsedSeconds" align="end" sort={sort} onSort={handleSort} />
                    <SortHeader label="気になる点" sortKey="signals" sort={sort} onSort={handleSort} />
                    <SortHeader label="操作の記録" sortKey="activity" sort={sort} onSort={handleSort} />
                    <SortHeader
                      label="最終提出日時"
                      sortKey="lastSubmittedAt"
                      sort={sort}
                      onSort={handleSort}
                    />
                  </tr>
                </thead>
                  {visibleStudents.map((student) => (
                    <StudentResultRowGroup
                      key={student.id}
                      exam={results.exam}
                      student={student}
                      tasks={results.tasks}
                      onChanged={reload}
                      readOnly={!results.exam.canEdit}
                      showTasks={showTasks}
                      feedback={feedback}
                      regradeCount={regradeCount}
                      loadAtOnce={student.id === onlyId}
                      expanded={expandedIds.has(student.id)}
                      onToggle={() => toggleExpanded(student.id)}
                      onRevert={() => setRevertTarget(student)}
                      reverting={revertingId === student.id}
                    />
                  ))}
              </table>
            </div>
          )}
          </Section>
        </>
      )}

      <ConfirmDialog
        open={regradeScope !== null}
        title="提出の再採点"
        message={`${
          regradeScope === 'stale' ? '変更された問題の提出' : 'この試験のすべての提出（過去の回を含む）'
        }を、現在のテストケース・比較設定・配点で採点し直します。判定と得点が上書きされます。よろしいですか？`}
        confirmLabel="再採点する"
        onConfirm={() => {
          if (regradeScope) void regrade.start({ scope: regradeScope });
          setRegradeScope(null);
        }}
        onCancel={() => setRegradeScope(null)}
      />

      <ConfirmDialog
        open={revertTarget !== null}
        title="差し戻し"
        message={
          revertTarget
            ? `${revertTarget.displayName}（${revertTarget.studentNumber}）のこの試験の受験結果をすべて削除し、受験をなかったことにします。${
                revertTarget.state === 'IN_PROGRESS' ? '受験中の解答（保存済みの下書き）も消えます。' : ''
              }この操作は取り消せません。よろしいですか？`
            : ''
        }
        confirmLabel="差し戻す"
        onConfirm={() => {
          if (!revertTarget) return;
          const studentId = revertTarget.id;
          setRevertTarget(null);
          void handleRevert(studentId);
        }}
        onCancel={() => setRevertTarget(null)}
      />
      </main>
    </div>
  );
}

