import { useEffect, useMemo, useState } from 'react';
import { useParams } from '../lib/routerContext';
import {
  downloadPracticeStatsCsv,
  getPracticeHistory,
  getPracticeStats,
  getPracticeSubmissionResults,
  setPracticeFeedback,
} from '../api/exams';
import { SignalBadges, SignalOverview, SignalPanel } from '../components/AttemptSignals';
import { hasSignal, signalFilterFromParam, signalSortValue } from '../lib/attemptSignalsView';
import { ActivityCompact, ActivityLogDetail } from '../components/ActivityLogView';
import { ApiError } from '../api/client';
import type {
  PracticeHistory,
  PracticeStats,
  PracticeStudentRow,
  PracticeStudentTaskCell,
  PracticeSubmissionResults,
  PracticeTaskStats,
} from '../types/exam';
import { TopBar } from '../components/layout/TopBar';
import { SegmentedControl } from '../components/SegmentedControl';
import { PageError } from '../components/layout/PageError';
import { ExamPageHeader } from '../components/examDetail/ExamPageHeader';
import { PageSkeleton } from '../components/Skeleton';
import { statusGlyph, statusTextColor } from '../lib/status';
import { formatDateTime } from '../lib/datetime';
import { Section } from '../components/layout/Section';
import { HelpPopover } from '../components/HelpPopover';
import { StatStrip } from '../components/layout/StatStrip';
import { isStruggling, STRUGGLE_MIN_SUBMISSIONS, strugglingTaskIds } from '../lib/practiceFollowUp';
import { matchesText, median } from '../lib/examResultsView';
import { activityAttention } from '../lib/activityTracker';
import { useOnChange } from '../hooks/useOnChange';
import { useFeedbackDrafts, type FeedbackDrafts } from '../hooks/useFeedbackDrafts';
import { confirmLeaveIfDirty, useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { FeedbackEditor } from '../components/examResults/FeedbackEditor';
import { usePolledData } from '../hooks/usePolledData';
import { useUrlParams } from '../hooks/useUrlParams';
import { useRegradeJob } from '../hooks/useRegradeJob';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RegradeStatus } from '../components/examResults/RegradeStatus';
import { RefreshButton } from '../components/RefreshButton';
import { SubmissionDiffDialog } from '../components/SubmissionDiffDialog';
import { SortHeader } from '../components/examResults/ResultsTableParts';
import { sortFromParam, sortRows, sortToParam } from '../components/examResults/sorting';
import { TestCaseResultTable } from '../components/examResults/TestCaseResultTable';
import { CSV_HINT } from '../lib/csvHint';
import { SimilarSubmissions } from '../components/examResults/SimilarSubmissions';
import { TaskFailures } from '../components/examResults/TaskFailures';
import { ObjectiveTable } from '../components/examResults/ObjectiveTable';
import { NO_VALUE } from '../lib/noValue';
import { ErrorText } from '../components/ErrorText';
import { NUMBER_WIDTH, pinStyle } from '../components/examResults/pinnedColumns';

type RowFilter = 'all' | 'active' | 'inactive' | 'struggling';
const ROW_FILTERS: RowFilter[] = ['all', 'active', 'inactive', 'struggling'];

const SORT_KEYS = ['studentNumber', 'displayName', 'solvedCount', 'submissionCount', 'lastSubmittedAt', 'activity', 'signals'] as const;
type PracticeSortKey = (typeof SORT_KEYS)[number];
const isPracticeSortKey = (key: string): key is PracticeSortKey => (SORT_KEYS as readonly string[]).includes(key);

function practiceSortValue(key: PracticeSortKey, s: PracticeStudentRow): string | number | null {
  if (key === 'signals') return signalSortValue(s.signals);
  if (key === 'activity') return activityAttention(s.activity);
  if (key === 'lastSubmittedAt') return s.lastSubmittedAt ? Date.parse(s.lastSubmittedAt) : null;
  return s[key];
}

// Every 30s while the class is on it (someone submitted in the last hour).
// While students work, else rarely: enough to notice the first submission.
function refreshInterval(stats: PracticeStats): number {
  const hourAgo = Date.now() - 60 * 60_000;
  return stats.students.some((s) => s.lastSubmittedAt && Date.parse(s.lastSubmittedAt) > hourAgo) ? 30_000 : 180_000;
}

// One student × task cell: solved ✓ / tried-but-not-solved ✗ (with count) / untouched.
function CellButton({
  cell,
  selected,
  onClick,
}: {
  cell: PracticeStudentTaskCell;
  selected: boolean;
  onClick: () => void;
}) {
  if (cell.submissionCount === 0) {
    return <span className="text-muted">{NO_VALUE}</span>;
  }
  const struggling = isStruggling(cell);
  const label = cell.solved ? `✓ ${cell.attemptsToSolve}回目で正解` : `✗ ${cell.submissionCount}回`;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={selected}
      title={`提出 ${cell.submissionCount} 回 ・ 最高 ${cell.bestScore ?? 0} 点 ・ 最終 ${formatDateTime(cell.lastSubmittedAt)}${
        cell.solvedAt ? ` ・ 正解 ${formatDateTime(cell.solvedAt)}` : ''
      }${
        struggling ? ' ・ つまずき（未正解のまま複数回提出）' : ''
      }`}
      className={`rounded px-1.5 py-0.5 text-xs font-bold ${
        cell.solved ? 'text-success' : 'text-danger'
      } ${struggling ? 'bg-warning-tint' : ''} ${selected ? 'bg-accent-tint ring-1 ring-accent' : 'hover:bg-raised'}`}
    >
      {label}{struggling && <span aria-hidden="true"> ⚑</span>}
    </button>
  );
}

// The opened submission: the code and, loaded on opening, how it did on each
// test case.
function HistoryEntryDetail({ examId, submissionId, title, code }: { examId: string; submissionId: string; title: string; code: string }) {
  const [detail, setDetail] = useState<PracticeSubmissionResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getPracticeSubmissionResults(examId, submissionId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : '判定の詳細の取得に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [examId, submissionId]);
  return (
    <div className="border-t border-default">
      <pre className="max-h-72 overflow-auto p-2 text-xs">{code || '(空)'}</pre>
      <div className="p-2">
        <ErrorText className="text-xs">{error}</ErrorText>
        {!detail && !error && <p className="text-xs text-muted">読み込み中...</p>}
        {detail &&
          (detail.results.length > 0 ? (
            <TestCaseResultTable title={title} testCases={detail.testCases} results={detail.results} />
          ) : (
            <p className="text-xs text-muted">テストケースごとの結果はありません（コンパイルエラーなど）。</p>
          ))}
      </div>
    </div>
  );
}

function HistoryPanel({
  examId,
  student,
  taskId,
  version,
  feedback,
  readOnly,
  onClose,
}: {
  examId: string;
  student: PracticeStudentRow;
  taskId: string;
  // Changes when the cell has other submissions or verdicts than before.
  version: string;
  feedback: FeedbackDrafts;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<PracticeHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  // The submission compared with the one before it.
  const [diffIndex, setDiffIndex] = useState<number | null>(null);
  // Shown data isn't replaced under the reader: a newer version is offered.
  const [shownVersion, setShownVersion] = useState(version);

  useOnChange(`${examId}/${student.id}/${taskId}`, () => {
    setHistory(null);
    setError(null);
    setDiffIndex(null);
    setShownVersion(version);
  });
  useEffect(() => {
    // A quick click on another cell: the slower answer for the previous one
    // must not replace it.
    let cancelled = false;
    getPracticeHistory(examId, student.id, taskId)
      .then((h) => {
        if (cancelled) return;
        setHistory(h);
        setOpenId(h.submissions[0]?.id ?? null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : '提出履歴の取得に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [examId, student.id, taskId, shownVersion]);

  return (
    <section className="rounded-lg border border-accent-soft bg-surface p-4" aria-label="提出履歴">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">
          {student.studentNumber} {student.displayName} の提出履歴
          {history && `：${history.task.title}`}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="提出履歴を閉じる"
          className="rounded px-2 py-1 text-muted hover:bg-raised hover:text-default"
        >
          ✕
        </button>
      </div>
      {version !== shownVersion && (
        <button
          type="button"
          className="btn btn--sm mb-2"
          onClick={() => {
            setDiffIndex(null);
            setShownVersion(version);
          }}
        >
          新しい提出・結果があります。読み込む
        </button>
      )}
      <ErrorText className="text-sm">{error}</ErrorText>
      {!history && !error && <p className="text-sm text-muted">読み込み中...</p>}
      {history && (
        <div className="mb-2">
          <ActivityLogDetail activity={history.activity} label={history.task.title} />
        </div>
      )}
      {history && (
        <ol className="space-y-2">
          {history.submissions.map((s, i) => (
            <li key={s.id} className="well">
              <button
                type="button"
                onClick={() => setOpenId(openId === s.id ? null : s.id)}
                aria-expanded={openId === s.id}
                className="flex w-full flex-wrap items-center gap-3 px-3 py-2 text-left text-xs hover:bg-raised"
              >
                <span className="text-muted">#{history.submissions.length - i}</span>
                <span className={`font-bold ${statusTextColor(s.overallStatus)}`}>
                  {statusGlyph(s.overallStatus)} {s.overallStatus}
                </span>
                <span className="text-muted">
                  {s.score} / {history.task.points} 点
                </span>
                {s.beforeRegrade && (
                  <span className="text-muted">
                    再採点済み（提出時は {s.beforeRegrade.status} {s.beforeRegrade.score}点）
                  </span>
                )}
                <span className="text-muted">{formatDateTime(s.submittedAt)}</span>
                {s.feedback && <span title="コメント済み">💬<span className="sr-only">コメント済み</span></span>}
                <span className="ml-auto text-muted">{openId === s.id ? '▼' : '▶'} コード</span>
              </button>
              {openId === s.id && (
                <>
                  <HistoryEntryDetail examId={examId} submissionId={s.id} title={history.task.title} code={s.code} />
                  <div className="px-2">
                    <FeedbackEditor
                      targetId={s.id}
                      save={(comment) => setPracticeFeedback(examId, s.id, comment)}
                      shownOn="生徒の問題画面"
                      placeholder="例：入力を読む前に計算しています。1行目から順に、値の変化を紙に書いてみましょう。"
                      taskId={taskId}
                      saved={s.feedback}
                      feedback={feedback}
                      readOnly={readOnly}
                      label={`${student.displayName} の #${history.submissions.length - i} へのコメント`}
                      onSaved={(comment) =>
                        setHistory(
                          (h) =>
                            h && {
                              ...h,
                              submissions: h.submissions.map((x) => (x.id === s.id ? { ...x, feedback: comment } : x)),
                            },
                        )
                      }
                    />
                  </div>
                  {i + 1 < history.submissions.length && (
                    <div className="px-2 pb-2">
                      <button type="button" className="btn btn--sm" onClick={() => setDiffIndex(i)}>
                        前の提出との差分
                      </button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {history && diffIndex !== null && (
        <SubmissionDiffDialog
          open
          oldLabel={`#${history.submissions.length - diffIndex - 1}`}
          newLabel={`#${history.submissions.length - diffIndex}`}
          oldCode={history.submissions[diffIndex + 1].code}
          newCode={history.submissions[diffIndex].code}
          onClose={() => setDiffIndex(null)}
        />
      )}
    </section>
  );
}

// One task; opening it shows where those who haven't solved it are stuck.
function TaskRow({ examId, task: t, attempts }: { examId: string; task: PracticeTaskStats; attempts: number | null }) {
  const [opened, setOpened] = useState(false);
  const rate = t.submitterCount === 0 ? 0 : t.solvedCount / t.submitterCount;
  const unsolved = t.submitterCount - t.solvedCount;
  return (
    <li className="text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="w-48 shrink-0 truncate font-bold" title={t.title}>
          {t.order + 1}. {t.title}
        </span>
        <span className="h-2 flex-1 overflow-hidden rounded bg-base">
          <span className="block h-full bg-success" style={{ width: `${Math.round(rate * 100)}%` }} />
        </span>
        <span className="ml-auto w-44 shrink-0 text-right text-muted">
          {t.solvedCount} / {t.submitterCount} 人（提出 {t.submissionCount} 回）
        </span>
      </div>
      {t.submitterCount > 0 && (
        <details className="mt-1 pl-3" onToggle={(e) => e.target === e.currentTarget && setOpened(e.currentTarget.open)}>
          <summary className="cursor-pointer text-muted">
            正解までの提出回数の中央値 {attempts ?? NO_VALUE} ・ 未正解 {unsolved}人のつまずき
          </summary>
          {unsolved === 0 ? (
            <p className="mt-1 text-muted">取り組んだ生徒は全員正解しています。</p>
          ) : (
            opened && (
              <>
                <p className="mt-1 text-muted">まだ正解していない生徒の、最新の提出の結果です。</p>
                <TaskFailures key={`${t.submissionCount}-${t.solvedCount}`} examId={examId} taskId={t.id} showVerdicts />
              </>
            )
          )}
          {opened && t.submitterCount > 1 && <SimilarSubmissions examId={examId} taskId={t.id} />}
        </details>
      )}
    </li>
  );
}

/**
 * 演習の状況 (/teacher/exams/:examId/practice-stats): the PRACTICE-mode
 * counterpart of ExamResultsPage. Practice has no grade (unlimited
 * resubmission), so this shows activity instead — per task how many students
 * tried / solved it, per student which tasks they solved and how many tries
 * it took, and each student's full submission history on click.
 */
export function PracticeStatsPage() {
  const { examId } = useParams<{ examId: string }>();
  const {
    data: stats,
    error,
    updatedAt,
    refreshing,
    reload,
  } = usePolledData(
    examId ?? '',
    () => getPracticeStats(examId!),
    refreshInterval,
    '演習の状況の取得に失敗しました。',
  );
  const [params, setParams] = useUrlParams();
  const query = params.get('q') ?? '';
  const filter = ROW_FILTERS.find((f) => f === params.get('filter')) ?? 'all';
  const signal = signalFilterFromParam(params.get('signal'));
  const sort = useMemo(() => sortFromParam(params.get('sort'), isPracticeSortKey), [params]);
  const feedback = useFeedbackDrafts(examId, stats?.exam.canEdit ?? false);
  useUnsavedGuard(feedback.dirty);
  const beforeNavigate = confirmLeaveIfDirty(feedback.dirty);
  const [selected, setSelected] = useState<{ studentId: string; taskId: string } | null>(null);
  // The student whose 気になる点 are opened.
  const [signalsOf, setSignalsOf] = useState<string | null>(null);
  const [regradeCount, setRegradeCount] = useState(0);
  const regrade = useRegradeJob(examId, stats?.exam.canEdit ?? false, () => {
    setRegradeCount((n) => n + 1);
    void reload();
  });
  const [confirmRegrade, setConfirmRegrade] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const rows = useMemo(() => {
    if (!stats) return [];
    const shown = stats.students.filter((s) => {
      if (filter === 'active' && s.submissionCount === 0) return false;
      if (filter === 'inactive' && s.submissionCount > 0) return false;
      if (filter === 'struggling' && strugglingTaskIds(s.tasks).length === 0) return false;
      return hasSignal(s.signals, signal) && matchesText(s, query);
    });
    return sort ? sortRows(shown, (s) => practiceSortValue(sort.key, s), sort.dir) : shown;
  }, [stats, query, filter, signal, sort]);

  function handleSort(key: PracticeSortKey) {
    const first = key === 'studentNumber' || key === 'displayName' ? 'asc' : 'desc';
    setParams({ sort: sortToParam({ key, dir: sort?.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : first }) });
  }

  async function handleDownload() {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadPracticeStatsCsv(examId!);
    } catch (err) {
      setDownloadError(err instanceof ApiError ? err.message : 'CSVのダウンロードに失敗しました。');
    } finally {
      setDownloading(false);
    }
  }

  if (error && !stats) {
    return (
      <PageError
        message={error}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: '試験', to: `/teacher/exams/${examId}` },
          { label: '演習の状況' },
        ]}
      />
    );
  }
  if (!stats || !examId) return <PageSkeleton />;

  // Students taken off the course are listed, not counted.
  const enrolled = stats.students.filter((s) => s.enrolled);
  const activeCount = enrolled.filter((s) => s.submissionCount > 0).length;
  const strugglingCount = enrolled.filter((s) => strugglingTaskIds(s.tasks).length > 0).length;
  const totalSubmissions = enrolled.reduce((n, s) => n + s.submissionCount, 0);

  const staleTasks = stats.tasks.filter((t) => t.staleCount > 0);

  return (
    <div className="page">
      <TopBar
        beforeNavigate={beforeNavigate}
        breadcrumbs={[
          { label: 'ダッシュボード', to: '/teacher' },
          { label: '試験・演習', to: '/teacher/exams' },
          { label: stats.exam.title, to: `/teacher/exams/${examId}` },
          { label: '演習の状況' },
        ]}
      />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <ExamPageHeader
          examId={examId}
          title={stats.exam.title}
          mode="PRACTICE"
          beforeNavigate={beforeNavigate}
          actions={
            <>
              <RefreshButton updatedAt={updatedAt} refreshing={refreshing} onRefresh={() => void reload()} />
              <button type="button" onClick={() => void handleDownload()} disabled={downloading} className="btn" title={CSV_HINT}>
                {downloading ? 'ダウンロード中...' : 'CSVダウンロード'}
              </button>
            </>
          }
        />
        {(error ?? downloadError) && (
          <p role="alert" className="mb-4 text-sm text-danger">
            {error ?? downloadError}
          </p>
        )}
      <RegradeStatus job={regrade.job} error={regrade.error} />
      {staleTasks.length > 0 && !regrade.busy && (
        <div role="status" className="callout callout--warning mb-4 flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className="font-bold">提出の後に変更された問題があります。</span>
            {staleTasks.map((t) => `${t.order + 1}. ${t.title}（${t.staleCount}件）`).join('、')}
            の判定は、変更前のテストケース・比較設定・配点によるものです。
          </span>
          {stats.exam.canEdit && (
            <button type="button" className="btn" onClick={() => setConfirmRegrade(true)}>
              再採点する
            </button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmRegrade}
        title="提出の再採点"
        message="変更された問題について、生徒ごとの最新の提出と正解した提出を、現在のテストケース・比較設定・配点で採点し直します。生徒の「正解済み」とこの画面は新しい判定になり、提出したときの判定も履歴に残ります。よろしいですか？"
        confirmLabel="再採点する"
        tone="primary"
        onConfirm={() => {
          setConfirmRegrade(false);
          void regrade.start({ scope: 'stale' });
        }}
        onCancel={() => setConfirmRegrade(false)}
      />
      <Section title="概要">
      <StatStrip
        label="演習の概要"
        items={[
          { label: '取り組んだ生徒', value: `${activeCount} / ${enrolled.length}` },
          { label: '提出の総数', value: String(totalSubmissions) },
          { label: '問題数', value: String(stats.tasks.length) },
          {
            label: '全問正解した生徒',
            value: String(
              stats.tasks.length === 0 ? 0 : enrolled.filter((s) => s.solvedCount === stats.tasks.length).length,
            ),
          },
          {
            label: 'つまずいている生徒（⚑）',
            value: String(strugglingCount),
            tone: strugglingCount > 0 ? 'warning' : undefined,
          },
        ]}
      />

      <section className="card card--compact mt-3" aria-label="問題別の状況">
        <div className="card__header">
          <h3 className="card__title">問題別の状況</h3>
          <span className="card__meta">正解した生徒 / 取り組んだ生徒</span>
        </div>
        <ul className="space-y-1.5">
          {stats.tasks.map((t) => (
            <TaskRow
              key={t.id}
              examId={examId}
              task={t}
              attempts={median(enrolled.flatMap((s) => s.tasks.find((c) => c.taskId === t.id)?.attemptsToSolve ?? []))}
            />
          ))}
        </ul>
      </section>
      <div className="mt-3">
        <ObjectiveTable
          scored={false}
          objectives={stats.objectives}
          tasks={stats.tasks.map((t) => ({
            order: t.order,
            objectiveId: t.objectiveId,
            solvedRate: activeCount ? t.solvedCount / activeCount : null,
            scoreRate: null,
          }))}
        />
      </div>
      </Section>

      <Section title="生徒別の状況">
      <SignalOverview
        practice
        students={enrolled}
        value={signal}
        onChange={(next) => setParams({ signal: next === 'all' ? '' : next })}
      />
      <search aria-label="受験者の検索と絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setParams({ q: e.target.value })}
          placeholder="学籍番号・氏名で検索"
          aria-label="学籍番号・氏名で検索"
          className="input input--sm px-3 py-1.5"
        />
        <SegmentedControl
          label="絞り込み"
          options={[
            ['all', 'すべて'],
            ['active', '取り組んだ'],
            ['inactive', '未着手'],
            ['struggling', 'つまずき ⚑'],
          ]}
          value={filter}
          onChange={(f: RowFilter) => setParams({ filter: f === 'all' ? '' : f })}
        />
        <span className="flex items-center text-xs text-muted">
          表示 {rows.length} / {stats.students.length} 人
          <HelpPopover
            label="表の見かた"
            text={`問題の列のセルを押すと、その生徒の提出履歴（コードとテストケースごとの判定）を行の下に表示します。「3回目で正解」は初めて正解した提出が3回目という意味で、正解した後の提出は数えません。⚑ は ${STRUGGLE_MIN_SUBMISSIONS} 回以上提出してまだ正解していない問題です。`}
          />
        </span>
      </search>

      <div className="data-table-box">
        <table className="data-table">
          <caption className="sr-only">生徒別演習状況一覧</caption>
          <thead>
            <tr>
              <SortHeader label="学籍番号" sortKey="studentNumber" pin="0" sort={sort} onSort={handleSort} />
              <SortHeader label="氏名" sortKey="displayName" pin={NUMBER_WIDTH} sort={sort} onSort={handleSort} />
              <SortHeader label="正解" sortKey="solvedCount" align="end" sort={sort} onSort={handleSort} />
              <SortHeader label="提出" sortKey="submissionCount" align="end" sort={sort} onSort={handleSort} />
              {stats.tasks.map((t) => (
                <th key={t.id} scope="col" className="whitespace-nowrap px-3 py-2 text-left" title={t.title}>
                  {t.order + 1}. {t.title.length > 10 ? `${t.title.slice(0, 10)}…` : t.title}
                </th>
              ))}
              <SortHeader label="最終提出" sortKey="lastSubmittedAt" sort={sort} onSort={handleSort} />
              <SortHeader label="気になる点" sortKey="signals" sort={sort} onSort={handleSort} />
              <SortHeader label="操作の記録" sortKey="activity" sort={sort} onSort={handleSort} />
            </tr>
          </thead>
            {rows.map((s) => (
              <tbody key={s.id}>
              <tr className="data-table__row">
                <th
                  scope="row"
                  className="data-table__pin truncate px-3 py-2 text-left font-normal"
                  style={pinStyle('0', NUMBER_WIDTH)}
                  title={s.studentNumber}
                >
                  {s.studentNumber}
                </th>
                <td className="data-table__pin whitespace-nowrap px-3 py-2" style={pinStyle(NUMBER_WIDTH)}>
                  {s.displayName}
                  {!s.enrolled && (
                    <span className="badge ml-1 text-xs" title="今はこの演習のクラスに入っていません。集計には含めていません。">
                      履修外
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">
                  {s.solvedCount} / {stats.tasks.length}
                  {s.onTimeCount !== null && (
                    <span className="block text-xs text-muted" title={`目安の期限 ${formatDateTime(stats.exam.dueAt)} までに正解した問題数`}>
                      期限内 {s.onTimeCount}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{s.submissionCount}</td>
                {s.tasks.map((cell) => (
                  <td key={cell.taskId} className="whitespace-nowrap px-3 py-2">
                    <CellButton
                      cell={cell}
                      selected={selected?.studentId === s.id && selected.taskId === cell.taskId}
                      onClick={() =>
                        setSelected((prev) =>
                          prev?.studentId === s.id && prev.taskId === cell.taskId
                            ? null
                            : { studentId: s.id, taskId: cell.taskId },
                        )
                      }
                    />
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDateTime(s.lastSubmittedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  {s.signals.length > 0 || s.signalReview ? (
                    <button
                      type="button"
                      aria-expanded={signalsOf === s.id}
                      aria-label={`${s.displayName}の気になる点を${signalsOf === s.id ? '閉じる' : '開く'}`}
                      onClick={() => setSignalsOf((prev) => (prev === s.id ? null : s.id))}
                      className="rounded px-1 py-0.5 text-xs hover:bg-raised"
                    >
                      {s.signals.length > 0 ? <SignalBadges signals={s.signals} /> : 'メモ'}
                      {signalsOf === s.id ? '▼' : '▶'}
                    </button>
                  ) : (
                    <span className="text-muted">{NO_VALUE}</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  {s.activity ? <ActivityCompact activity={s.activity} /> : <span className="text-muted">{NO_VALUE}</span>}
                </td>
              </tr>
              {signalsOf === s.id && (
                <tr className="border-t border-default bg-base">
                  <td colSpan={7 + stats.tasks.length} className="p-3">
                    <SignalPanel
                      examId={examId}
                      student={s}
                      attemptId={null}
                      feedback={feedback}
                      readOnly={!stats.exam.canEdit}
                      onChanged={reload}
                    />
                  </td>
                </tr>
              )}
              {selected?.studentId === s.id && (
                <tr className="border-t border-default bg-base">
                  <td colSpan={7 + stats.tasks.length} className="p-3">
                    <HistoryPanel
                      examId={examId}
                      student={s}
                      taskId={selected.taskId}
                      version={`${s.tasks.find((t) => t.taskId === selected.taskId)?.submissionCount}|${regradeCount}`}
                      feedback={feedback}
                      readOnly={!stats.exam.canEdit}
                      onClose={() => setSelected(null)}
                    />
                  </td>
                </tr>
              )}
              </tbody>
            ))}
        </table>
      </div>

      </Section>
      </main>
    </div>
  );
}
