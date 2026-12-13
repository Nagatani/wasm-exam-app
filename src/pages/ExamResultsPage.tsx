import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from '../lib/routerContext';
import { deleteStudentExamResults, downloadExamResultsCsv, getExamResults } from '../api/exams';
import { ApiError } from '../api/client';
import type { ExamResults, StudentResultRow } from '../types/exam';
import { BackHeader } from '../components/BackHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageSkeleton } from '../components/Skeleton';
import { isAiAssistEnabled, onAiAssistSettingsChanged } from '../ai/aiAssistSettings';
import { defaultDir, sortValue, type SortKey, type SortState } from '../components/examResults/sorting';
import { SortHeader, StatTile } from '../components/examResults/ResultsTableParts';
import { StudentResultRowGroup } from '../components/examResults/StudentResultRowGroup';

const AiMisconceptionPanel = lazy(() => import('../components/AiMisconceptionPanel'));

type RowFilter = 'all' | 'submitted' | 'not-submitted';

export function ExamResultsPage() {
  const { examId } = useParams<{ examId: string }>();
  const [results, setResults] = useState<ExamResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [revertTarget, setRevertTarget] = useState<{
    studentId: string;
    displayName: string;
    studentNumber: string;
  } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [sort, setSort] = useState<SortState | null>(null);
  const [aiAssistEnabled, setAiAssistEnabled] = useState(() => isAiAssistEnabled());
  // Only show the full-page loading state on the very first fetch — a
  // post-revert refresh should update the table in place, not blank it.
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    return onAiAssistSettingsChanged(() => {
      setAiAssistEnabled(isAiAssistEnabled());
    });
  }, []);

  const loadResults = useCallback(() => {
    if (!examId) return;
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }
    getExamResults(examId)
      .then((data) => {
        setResults(data);
        hasLoadedOnceRef.current = true;
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '成績の取得に失敗しました。'))
      .finally(() => setLoading(false));
  }, [examId]);

  useEffect(() => {
    loadResults();
  }, [loadResults]);

  const stats = useMemo(() => {
    if (!results) return null;
    const all = results.students;
    const submitters = all.filter((s) => s.lastSubmittedAt !== null);
    const totalPoints = results.tasks.reduce((sum, t) => sum + t.points, 0);
    const avg = (rows: StudentResultRow[]) =>
      rows.length ? rows.reduce((sum, r) => sum + r.totalScore, 0) / rows.length : 0;
    const perTask = results.tasks.map((task) => {
      const cells = all
        .map((s) => s.results.find((r) => r.taskId === task.id))
        .filter((c): c is NonNullable<typeof c> => c != null);
      const submittedCount = cells.filter((c) => c.status !== null).length;
      const acCount = cells.filter((c) => c.status === 'AC').length;
      return { task, submittedCount, acCount };
    });
    return {
      totalStudents: all.length,
      submitterCount: submitters.length,
      totalPoints,
      avgAll: avg(all),
      avgSubmitters: avg(submitters),
      maxScore: all.reduce((m, r) => Math.max(m, r.totalScore), 0),
      perTask,
    };
  }, [results]);

  const visibleStudents = useMemo(() => {
    if (!results) return [];
    let rows = results.students;
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (s) =>
          s.studentNumber.toLowerCase().includes(q) || s.displayName.toLowerCase().includes(q),
      );
    }
    if (rowFilter === 'submitted') {
      rows = rows.filter((s) => s.lastSubmittedAt !== null);
    } else if (rowFilter === 'not-submitted') {
      rows = rows.filter((s) => s.lastSubmittedAt === null);
    }
    if (sort) {
      const { key, dir } = sort;
      rows = [...rows].sort((a, b) => {
        const av = sortValue(key, a);
        const bv = sortValue(key, b);
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        const cmp =
          typeof av === 'string'
            ? av.localeCompare(bv as string, 'ja')
            : (av as number) - (bv as number);
        return dir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [results, query, rowFilter, sort]);

  function handleSort(key: SortKey) {
    setSort((prev) =>
      prev && prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: defaultDir(key) },
    );
  }

  async function handleDownload() {
    if (!examId) return;
    setDownloading(true);
    setError(null);
    try {
      await downloadExamResultsCsv(examId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'CSVのダウンロードに失敗しました。');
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
    setError(null);
    try {
      await deleteStudentExamResults(examId, studentId);
      loadResults();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '差し戻しに失敗しました。');
    } finally {
      setRevertingId(null);
    }
  }

  if (loading) {
    return <PageSkeleton />;
  }

  if (!results) {
    return (
      <main id="main-content" tabIndex={-1} className="min-h-screen bg-mp-bg p-6 text-mp-red outline-none">
        <p role="alert">{error ?? '試験が見つかりません。'}</p>
      </main>
    );
  }

  const filterActive = query.trim() !== '' || rowFilter !== 'all';

  return (
    <div className="min-h-screen bg-mp-bg p-6 text-mp-fg">
      <BackHeader to={`/teacher/exams/${examId}`} label="試験詳細に戻る" />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-mp-cyan">
            成績ダッシュボード: {results.exam.title}
          </h1>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="shrink-0 rounded bg-mp-cyan px-4 py-2 text-sm font-bold text-mp-btn-fg hover:opacity-90 disabled:opacity-50"
          >
            {downloading ? (
              'ダウンロード中...'
            ) : (
              <>
                <span aria-hidden="true">📄</span> CSVダウンロード
              </>
            )}
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-4 text-sm text-mp-red">
            {error}
          </p>
        )}

      {results.students.length === 0 ? (
        <p className="text-mp-muted">生徒が登録されていません。</p>
      ) : (
        <>
          {stats && (
            <div className="mb-4 space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatTile
                  label="提出人数"
                  value={`${stats.submitterCount} / ${stats.totalStudents}`}
                />
                <StatTile
                  label="平均点（全体）"
                  value={`${stats.avgAll.toFixed(1)} / ${stats.totalPoints}`}
                />
                <StatTile
                  label="平均点（提出者）"
                  value={`${stats.avgSubmitters.toFixed(1)} / ${stats.totalPoints}`}
                />
                <StatTile label="最高点" value={`${stats.maxScore} / ${stats.totalPoints}`} />
              </div>

              <div className="rounded-lg border border-mp-border bg-mp-surface p-3">
                <p className="mb-2 text-xs font-bold text-mp-muted">問題別 正答率（AC / 提出）</p>
                <div className="space-y-2">
                  {stats.perTask.map(({ task, submittedCount, acCount }) => {
                    const rate = submittedCount ? (acCount / submittedCount) * 100 : 0;
                    return (
                      <div key={task.id} className="flex items-center gap-3 text-xs">
                        <span className="w-40 shrink-0 truncate" title={task.title}>
                          {task.order + 1}. {task.title}
                        </span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded bg-mp-bg">
                          <div className="h-full bg-mp-green" style={{ width: `${rate}%` }} />
                        </div>
                        <span className="w-24 shrink-0 text-right text-mp-muted">
                          {acCount}/{submittedCount}（{Math.round(rate)}%）
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {aiAssistEnabled && results.tasks.length > 0 && (
            <Suspense fallback={null}>
              <AiMisconceptionPanel
                examId={examId!}
                tasks={results.tasks}
                students={results.students}
              />
            </Suspense>
          )}

          <search aria-label="受験者の検索と絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="学籍番号・氏名で検索"
              aria-label="学籍番号・氏名で検索"
              className="w-56 rounded border border-mp-border bg-mp-bg px-3 py-1.5 text-sm text-mp-fg"
            />
            <div
              role="group"
              aria-label="提出状況で絞り込み"
              className="flex overflow-hidden rounded border border-mp-border text-sm"
            >
              {(
                [
                  ['all', 'すべて'],
                  ['submitted', '提出済み'],
                  ['not-submitted', '未提出'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={rowFilter === value}
                  onClick={() => setRowFilter(value)}
                  className={`px-3 py-1.5 font-bold ${
                    rowFilter === value
                      ? 'bg-mp-cyan text-mp-btn-fg'
                      : 'bg-mp-surface text-mp-muted hover:bg-mp-surface-hover'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-xs text-mp-muted">
              表示 {visibleStudents.length} / {results.students.length} 人
            </span>
          </search>

          {visibleStudents.length === 0 ? (
            <p className="text-mp-muted">
              {filterActive ? '条件に一致する生徒がいません。' : '生徒が登録されていません。'}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-mp-border">
              <table className="w-full min-w-max text-sm">
                <caption className="sr-only">生徒別成績一覧</caption>
                <thead className="bg-mp-surface text-mp-muted">
                  <tr>
                    <th scope="col" className="w-8 px-3 py-2">
                      <span className="sr-only">詳細</span>
                    </th>
                    <SortHeader label="学籍番号" sortKey="studentNumber" sort={sort} onSort={handleSort} />
                    <SortHeader label="氏名" sortKey="displayName" sort={sort} onSort={handleSort} />
                    <SortHeader label="合計点" sortKey="totalScore" sort={sort} onSort={handleSort} />
                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold">受験</th>
                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-left font-bold" title="時間延長（分）">
                      延長
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-3 py-2 text-left font-bold"
                      title="この生徒だけに追加で認める受験回数（受験可能回数への上乗せ）"
                    >
                      追加受験
                    </th>
                    <SortHeader label="所要時間" sortKey="elapsedSeconds" sort={sort} onSort={handleSort} />
                    <SortHeader
                      label="最終提出日時"
                      sortKey="lastSubmittedAt"
                      sort={sort}
                      onSort={handleSort}
                    />
                    <th scope="col" className="whitespace-nowrap px-3 py-2 text-left">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleStudents.map((student) => (
                    <StudentResultRowGroup
                      key={student.id}
                      examId={examId!}
                      student={student}
                      tasks={results.tasks}
                      maxAttempts={results.exam.maxAttempts}
                      readOnly={!results.exam.canEdit}
                      expanded={expandedIds.has(student.id)}
                      onToggle={() => toggleExpanded(student.id)}
                      onRevert={() =>
                        setRevertTarget({
                          studentId: student.id,
                          displayName: student.displayName,
                          studentNumber: student.studentNumber,
                        })
                      }
                      reverting={revertingId === student.id}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={revertTarget !== null}
        title="差し戻し"
        message={
          revertTarget
            ? `${revertTarget.displayName}（${revertTarget.studentNumber}）のこの試験の受験結果をすべて削除し、受験をなかったことにします。この操作は取り消せません。よろしいですか？`
            : ''
        }
        confirmLabel="差し戻す"
        onConfirm={() => {
          if (!revertTarget) return;
          const { studentId } = revertTarget;
          setRevertTarget(null);
          void handleRevert(studentId);
        }}
        onCancel={() => setRevertTarget(null)}
      />
      </main>
    </div>
  );
}

