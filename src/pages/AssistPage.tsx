import { getAssistantView, listAssistedCourses } from '../api/courses';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { TopBar } from '../components/layout/TopBar';
import { RefreshButton } from '../components/RefreshButton';
import { PageSkeleton } from '../components/Skeleton';
import { ErrorText } from '../components/ErrorText';
import { usePolledData } from '../hooks/usePolledData';
import { formatDateTime, formatDayTime } from '../lib/datetime';
import { NO_VALUE } from '../lib/noValue';
import { Link } from '../lib/router';
import { useParams } from '../lib/routerContext';
import type { AssistantView, AssistedCourse } from '../types/course';

const HOME = { label: 'ダッシュボード', to: '/student' };
const REFRESH_MS = 30_000;

/** 担当クラス（TA）: the courses a TA helps with and their exams and practice sets. */
export function AssistPage() {
  const { data, error } = usePolledData(
    'assist',
    listAssistedCourses,
    () => null,
    '担当クラスの取得に失敗しました。',
  );
  const crumbs = [HOME, { label: '担当クラス（TA）' }];
  if (!data) return error ? <PageError message={error} breadcrumbs={crumbs} /> : <PageSkeleton />;
  return (
    <div className="page">
      <TopBar breadcrumbs={crumbs} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title="担当クラス（TA）"
          description="TA として担当しているクラスの、受験の状況と演習の進み具合を見られます。点数やコードは表示されません。"
        />
        {data.courses.length === 0 && <p className="text-muted">担当しているクラスはありません。</p>}
        {data.courses.map((c) => (
          <section key={c.id} className="page-section" aria-labelledby={`course-${c.id}`}>
            <h2 id={`course-${c.id}`} className="section-header__title mb-2">
              {c.name}
              {c.term && <span className="ml-2 text-sm font-normal text-muted">{c.term}</span>}
            </h2>
            {c.exams.length === 0 ? (
              <p className="text-sm text-muted">公開中の試験・演習はありません。</p>
            ) : (
              <ul className="space-y-2">
                {c.exams.map((e) => (
                  <li key={e.id} className="card flex flex-wrap items-center gap-2">
                    <span className={e.mode === 'EXAM' ? 'badge badge--accent' : 'badge badge--highlight'}>
                      {e.mode === 'EXAM' ? '試験' : '演習'}
                    </span>
                    <Link to={`/student/assist/exams/${e.id}`} className="link font-bold">
                      {e.title}
                    </Link>
                    <span className="text-xs text-muted">{schedule(e)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </main>
    </div>
  );
}

function schedule(e: AssistedCourse['exams'][number]): string {
  return [
    e.opensAt && `開始 ${formatDayTime(e.opensAt)}`,
    e.closesAt && `受付終了 ${formatDayTime(e.closesAt)}`,
    e.dueAt && `目安の期限 ${formatDayTime(e.dueAt)}`,
  ]
    .filter(Boolean)
    .join(' ・ ');
}

/** One exam's or practice set's progress, for a TA; reloaded by itself. */
export function AssistExamPage() {
  const { examId } = useParams<{ examId: string }>();
  const { data, error, updatedAt, refreshing, reload } = usePolledData(
    examId ?? '',
    () => getAssistantView(examId!).then((r) => r.view),
    () => REFRESH_MS,
    '状況の取得に失敗しました。',
  );
  const crumbs = [HOME, { label: '担当クラス（TA）', to: '/student/assist' }, { label: data?.title ?? '取り組みの状況' }];
  if (!data) return error ? <PageError message={error} breadcrumbs={crumbs} /> : <PageSkeleton />;
  return (
    <div className="page">
      <TopBar breadcrumbs={crumbs} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={data.title}
          description={data.mode === 'EXAM' ? '受験の状況（30秒ごとに更新）' : '演習の進み具合（30秒ごとに更新）'}
          actions={<RefreshButton updatedAt={updatedAt} refreshing={refreshing} onRefresh={() => void reload()} />}
        />
        <ErrorText className="mb-3 text-sm">{error}</ErrorText>
        {data.students.length === 0 ? (
          <p className="text-muted">受講者がいません。</p>
        ) : data.mode === 'EXAM' ? (
          <ExamStates view={data} />
        ) : (
          <PracticeProgress view={data} />
        )}
      </main>
    </div>
  );
}

type View<M extends AssistantView['mode']> = Extract<AssistantView, { mode: M }>;

const STATE = {
  NOT_STARTED: ['未受験', 'badge badge--neutral'],
  IN_PROGRESS: ['受験中', 'badge badge--accent'],
  GRADING: ['提出済み', 'badge badge--success'],
  SUBMITTED: ['提出済み', 'badge badge--success'],
} as const;

function ExamStates({ view }: { view: View<'EXAM'> }) {
  const count = (label: string) => view.students.filter((s) => STATE[s.state][0] === label).length;
  return (
    <>
      <p className="mb-2 text-sm">
        未受験 {count('未受験')}人 ・ 受験中 {count('受験中')}人 ・ 提出済み {count('提出済み')}人
      </p>
      <div className="data-table-box">
        <table className="data-table">
          <thead>
            <tr>
              {['学籍番号', '氏名', '状況', '開始', '終了予定', '提出'].map((h) => (
                <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 text-left">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.students.map((s) => (
              <tr key={s.studentNumber} className="data-table__row">
                <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-normal">
                  {s.studentNumber}
                </th>
                <td className="px-3 py-2">{s.displayName}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  <span className={STATE[s.state][1]}>{STATE[s.state][0]}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2">{formatDateTime(s.startedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatDateTime(s.deadline)}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatDateTime(s.submittedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PracticeProgress({ view }: { view: View<'PRACTICE'> }) {
  return (
    <>
      <p className="mb-2 text-sm text-muted">✓ 正解済み ・ ✕ 提出したがまだ正解していない（数字は提出回数）</p>
      <div className="data-table-box">
        <table className="data-table">
          <thead>
            <tr>
              {['学籍番号', '氏名', '正解'].map((h) => (
                <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 text-left">
                  {h}
                </th>
              ))}
              {view.tasks.map((t) => (
                <th key={t.id} scope="col" className="max-w-xs truncate px-3 py-2 text-left" title={t.title}>
                  {t.order + 1}. {t.title}
                </th>
              ))}
              <th scope="col" className="whitespace-nowrap px-3 py-2 text-left">
                最終提出
              </th>
            </tr>
          </thead>
          <tbody>
            {view.students.map((s) => (
              <tr key={s.studentNumber} className="data-table__row">
                <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-normal">
                  {s.studentNumber}
                </th>
                <td className="whitespace-nowrap px-3 py-2">{s.displayName}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                  {s.tasks.filter((t) => t.solved).length} / {view.tasks.length}
                </td>
                {s.tasks.map((t) => (
                  <td key={t.taskId} className="whitespace-nowrap px-3 py-2">
                    {t.submissionCount === 0 ? (
                      <span className="text-muted">{NO_VALUE}</span>
                    ) : (
                      <span className={t.solved ? 'text-success' : 'text-danger'}>
                        {t.solved ? '✓' : '✕'} {t.submissionCount}回
                      </span>
                    )}
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-2">{formatDateTime(s.lastSubmittedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
