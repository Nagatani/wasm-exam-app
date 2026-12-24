import { useMemo, useState } from 'react';
import { ApiError } from '../api/client';
import { downloadCourseGradesCsv, getCourseGrades } from '../api/courses';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { ErrorText } from '../components/ErrorText';
import { HelpPopover } from '../components/HelpPopover';
import { RefreshButton } from '../components/RefreshButton';
import { PageSkeleton } from '../components/Skeleton';
import { GradeCell } from '../components/courseGrades/GradeCell';
import { NUMBER_WIDTH, pinStyle } from '../components/examResults/pinnedColumns';
import { SortHeader } from '../components/examResults/ResultsTableParts';
import { sortFromParam, sortRows, sortToParam } from '../components/examResults/sorting';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { TopBar } from '../components/layout/TopBar';
import { usePolledData } from '../hooks/usePolledData';
import { useUrlParams } from '../hooks/useUrlParams';
import { filterGradeRows, gradeSortValue, isGradeSortKey, unsettledReasons, type GradeSortKey } from '../lib/courseGradesView';
import { NO_VALUE } from '../lib/noValue';
import { Link } from '../lib/router';
import { useParams } from '../lib/routerContext';

const shorten = (title: string) => (title.length > 10 ? `${title.slice(0, 10)}…` : title);

/**
 * 成績一覧 (/teacher/courses/:courseId/grades): a course's students × its
 * exams and practice sets. A student's name opens their own record.
 */
export function CourseGradesPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const { data, error, updatedAt, refreshing, reload } = usePolledData(
    courseId ?? '',
    () => getCourseGrades(courseId!),
    () => null,
    '成績一覧の取得に失敗しました。',
  );
  const [params, setParams] = useUrlParams();
  const query = params.get('q') ?? '';
  const missingOnly = params.get('missing') === '1';
  const sort = useMemo(() => sortFromParam(params.get('sort'), isGradeSortKey), [params]);
  const [csvConfirmOpen, setCsvConfirmOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const rows = useMemo(() => {
    if (!data) return [];
    const shown = filterGradeRows(data.students, query, missingOnly);
    return sort ? sortRows(shown, (r) => gradeSortValue(sort.key, r, data.items), sort.dir) : shown;
  }, [data, query, missingOnly, sort]);

  const crumbs = [
    { label: 'ダッシュボード', to: '/teacher' },
    { label: 'クラス管理', to: '/teacher/courses' },
    { label: data?.course.name ?? 'クラス', to: `/teacher/courses/${courseId}` },
    { label: '成績一覧' },
  ];
  if (!data) return error ? <PageError message={error} breadcrumbs={crumbs} /> : <PageSkeleton />;

  const unsettled = data.items
    .map((item) => ({ item, reasons: unsettledReasons(item) }))
    .filter(({ reasons }) => reasons.length > 0);

  function handleSort(key: GradeSortKey) {
    const first = key === 'studentNumber' || key === 'displayName' ? 'asc' : 'desc';
    const dir = sort?.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : first;
    setParams({ sort: sortToParam({ key, dir }) });
  }

  async function handleDownload() {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadCourseGradesCsv(courseId!);
    } catch (err) {
      setDownloadError(err instanceof ApiError ? err.message : 'CSVのダウンロードに失敗しました。');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="page">
      <TopBar breadcrumbs={crumbs} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={`${data.course.name} の成績一覧`}
          badges={data.course.archived && <span className="badge">アーカイブ</span>}
          description={data.course.term}
          actions={
            <>
              <RefreshButton updatedAt={updatedAt} refreshing={refreshing} onRefresh={() => void reload()} />
              <button type="button" className="btn" disabled={downloading} onClick={() => (unsettled.length > 0 ? setCsvConfirmOpen(true) : void handleDownload())}>
                {downloading ? 'ダウンロード中...' : 'CSVダウンロード'}
              </button>
            </>
          }
        />
        <ErrorText className="mb-4 text-sm">{downloadError ?? error}</ErrorText>

        {unsettled.length > 0 && (
          <div className="callout callout--warning mb-4 text-sm" role="status">
            <p className="font-bold">⚠ 点数がまだ変わる可能性がある試験・演習があります</p>
            <ul className="mt-1 list-disc pl-5">
              {unsettled.map(({ item, reasons }) => (
                <li key={item.id}>
                  <Link to={`/teacher/exams/${item.id}/${item.mode === 'EXAM' ? 'results' : 'practice-stats'}`} className="link">
                    {item.title}
                  </Link>
                  ：{reasons.join('、')}
                </li>
              ))}
            </ul>
          </div>
        )}
        <ConfirmDialog
          open={csvConfirmOpen}
          tone="primary"
          title="点数が確定していない試験・演習があります"
          message={`${unsettled.map(({ item, reasons }) => `「${item.title}」：${reasons.join('、')}`).join('　')}　このままCSVをダウンロードしますか？（いまの点数で出力します）`}
          confirmLabel="ダウンロードする"
          onConfirm={() => {
            setCsvConfirmOpen(false);
            void handleDownload();
          }}
          onCancel={() => setCsvConfirmOpen(false)}
        />

        {data.items.length === 0 ? (
          <EmptyState message="このクラスには、公開した試験・演習がまだありません。" />
        ) : data.students.length === 0 ? (
          <EmptyState message="このクラスには、まだ生徒が登録されていません。" />
        ) : (
          <>
            <search aria-label="生徒の検索と絞り込み" className="mb-3 flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={query}
                onChange={(e) => setParams({ q: e.target.value })}
                placeholder="学籍番号・氏名で検索"
                aria-label="学籍番号・氏名で検索"
                className="input input--sm w-56 px-3 py-1.5"
              />
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={missingOnly}
                  onChange={(e) => setParams({ missing: e.target.checked ? '1' : '' })}
                />
                未提出がある生徒だけ
              </label>
              <span className="text-xs text-muted">
                表示 {rows.length} / {data.students.length} 人
              </span>
              <HelpPopover
                label="成績一覧の見方"
                text="試験は、最後に提出して採点が済んだ回の得点率です。演習は、正解した問題の数です。「未提出」は、受験していない試験と、一度も提出していない演習の数です（開始前の試験は数えません）。お試し試験と、クラスを指定していない試験・演習は含みません。履修から外した生徒は、記録があれば「履修外」として最後に並び、平均には入りません。無効にしたアカウントは、記録がある試験・演習だけを平均に数えます。総合点は計算しないので、必要ならCSVを表計算ソフトで集計してください。"
              />
            </search>

            {rows.length === 0 ? (
              <p className="text-muted">条件に一致する生徒がいません。</p>
            ) : (
              <div className="data-table-box">
                <table className="data-table">
                  <caption className="sr-only">生徒ごとの試験・演習の成績</caption>
                  <thead>
                    <tr>
                      <SortHeader<GradeSortKey> label="学籍番号" sortKey="studentNumber" pin="0" sort={sort} onSort={handleSort} />
                      <SortHeader<GradeSortKey> label="氏名" sortKey="displayName" pin={NUMBER_WIDTH} sort={sort} onSort={handleSort} />
                      <SortHeader<GradeSortKey> label="未提出" sortKey="missingCount" align="end" sort={sort} onSort={handleSort} />
                      {data.items.map((item) => (
                        <SortHeader<GradeSortKey>
                          key={item.id}
                          label={`${unsettledReasons(item).length > 0 ? '⚠ ' : ''}${shorten(item.title)}`}
                          title={`${[item.title, ...unsettledReasons(item)].join('・')}（${item.mode === 'EXAM' ? `試験・${item.totalPoints}点` : `演習・${item.taskCount}問`}${item.published ? '' : '・非公開'}）`}
                          sortKey={`item:${item.id}`}
                          align="end"
                          sort={sort}
                          onSort={handleSort}
                        />
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="data-table__row text-muted">
                      <th scope="row" className="data-table__pin px-3 py-2 text-left" style={pinStyle('0', NUMBER_WIDTH)}>
                        クラス平均
                      </th>
                      <td className="data-table__pin px-3 py-2" style={pinStyle(NUMBER_WIDTH)} />
                      <td />
                      {data.items.map((item) => (
                        <td key={item.id} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          <Link
                            to={`/teacher/exams/${item.id}/${item.mode === 'EXAM' ? 'results' : 'practice-stats'}`}
                            className="link"
                            aria-label={`${item.title}の${item.mode === 'EXAM' ? '成績' : '演習の状況'}を開く（平均 ${item.averageRate ?? 'なし'}${item.averageRate === null ? '' : '%'}）`}
                          >
                            {item.averageRate === null ? NO_VALUE : `${item.averageRate}%`}
                          </Link>
                        </td>
                      ))}
                    </tr>
                  </tbody>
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
                          <Link to={`/teacher/courses/${courseId}/students/${s.id}`} className="link">
                            {s.displayName}
                          </Link>
                          {!s.enrolled && <span className="badge ml-1 text-xs">履修外</span>}
                          {s.disabled && <span className="badge ml-1 text-xs">無効</span>}
                        </td>
                        <td
                          className={`px-3 py-2 text-right tabular-nums ${s.missingCount > 0 ? 'font-bold text-warning' : 'text-muted'}`}
                        >
                          {s.missingCount}
                        </td>
                        {data.items.map((item, i) => (
                          <td key={item.id} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                            <GradeCell item={item} cell={s.cells[i]} />
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
