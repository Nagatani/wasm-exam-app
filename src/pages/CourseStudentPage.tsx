import { getCourseStudentRecord } from '../api/courses';
import { GradeCell } from '../components/courseGrades/GradeCell';
import { SignalList } from '../components/AttemptSignals';
import { PageError } from '../components/layout/PageError';
import { PageHeader } from '../components/layout/PageHeader';
import { Section } from '../components/layout/Section';
import { TopBar } from '../components/layout/TopBar';
import { PageSkeleton } from '../components/Skeleton';
import { usePolledData } from '../hooks/usePolledData';
import { formatDateTime } from '../lib/datetime';
import { NO_VALUE } from '../lib/noValue';
import { Link } from '../lib/router';
import { statusGlyph, statusTextColor } from '../lib/status';
import { useParams } from '../lib/routerContext';
import type { CourseStudentItem } from '../types/course';

/**
 * One student in one course (/teacher/courses/:courseId/students/:studentId):
 * every exam with its attempts and the comments given, every practice set
 * task by task.
 */
export function CourseStudentPage() {
  const { courseId, studentId } = useParams<{ courseId: string; studentId: string }>();
  const { data, error } = usePolledData(
    `${courseId}/${studentId}`,
    () => getCourseStudentRecord(courseId!, studentId!),
    () => null,
    '生徒の記録の取得に失敗しました。',
  );
  const crumbs = [
    { label: 'ダッシュボード', to: '/teacher' },
    { label: 'クラス管理', to: '/teacher/courses' },
    { label: data?.course.name ?? 'クラス', to: `/teacher/courses/${courseId}` },
    { label: '成績一覧', to: `/teacher/courses/${courseId}/grades` },
    { label: data?.student.displayName ?? '生徒' },
  ];
  if (!data) return error ? <PageError message={error} breadcrumbs={crumbs} /> : <PageSkeleton />;

  const { student } = data;
  const exams = data.items.filter((i) => i.mode === 'EXAM');
  const practices = data.items.filter((i) => i.mode === 'PRACTICE');
  const search = `q=${encodeURIComponent(student.studentNumber)}`;
  return (
    <div className="page">
      <TopBar breadcrumbs={crumbs} />
      <main id="main-content" tabIndex={-1} className="outline-none">
        <PageHeader
          title={student.displayName}
          badges={
            <>
              {!student.enrolled && <span className="badge">履修外</span>}
              {student.disabled && <span className="badge">無効</span>}
            </>
          }
          description={`${student.studentNumber} ・ ${data.course.name}${data.course.term ? `（${data.course.term}）` : ''} ・ 未提出 ${student.missingCount}件`}
          actions={
            <>
              {data.previous && (
                <Link to={`/teacher/courses/${courseId}/students/${data.previous.id}`} className="btn">
                  ← 前の生徒<span className="sr-only">（{data.previous.displayName}）</span>
                </Link>
              )}
              {data.next && (
                <Link to={`/teacher/courses/${courseId}/students/${data.next.id}`} className="btn">
                  次の生徒 →<span className="sr-only">（{data.next.displayName}）</span>
                </Link>
              )}
            </>
          }
        />

        <Section title="試験" meta={`${exams.length}件`}>
          {exams.length === 0 ? (
            <p className="text-sm text-muted">このクラスの試験はまだありません。</p>
          ) : (
            <ul className="space-y-3">
              {exams.map((exam) => (
                <li key={exam.id} className="card">
                  <ItemHeading item={exam} to={`/teacher/exams/${exam.id}/results?student=${student.id}`} />
                  {exam.results.length > 0 && (
                    <ul aria-label={`${exam.title}の問題ごとの得点`} className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {exam.results.map((t) => (
                        <li key={t.order}>
                          {t.order + 1}. {t.title}：
                          <span className={t.status ? statusTextColor(t.status) : 'text-muted'}>
                            {t.status ? `${statusGlyph(t.status)} ${t.status}` : '未提出'}
                          </span>{' '}
                          {t.score}/{t.points}点
                        </li>
                      ))}
                    </ul>
                  )}
                  {(exam.cell.signals.length > 0 || exam.cell.signalReview) && (
                    <div className="mt-2">
                      <SignalList signals={exam.cell.signals} review={exam.cell.signalReview} label={`${exam.title}の気になる点`} />
                      <ReviewNote note={exam.cell.signalReview?.note} />
                    </div>
                  )}
                  {exam.attempts.length > 1 && (
                    <p className="mt-1 text-xs text-muted">
                      {exam.attempts
                        .map((a) => `${a.attemptNumber}回目 ${a.score === null ? NO_VALUE : `${a.score}点`}`)
                        .join(' ・ ')}
                    </p>
                  )}
                  {exam.attempts.map(
                    (a) =>
                      a.feedback && (
                        <p key={a.attemptNumber} className="mt-2 whitespace-pre-wrap text-sm">
                          <span className="text-xs text-muted">
                            {exam.attempts.length > 1 && `${a.attemptNumber}回目 ・ `}講評：
                          </span>{' '}
                          {a.feedback}
                        </p>
                      ),
                  )}
                  {exam.comments.length > 0 && (
                    <ul aria-label={`${exam.title}へのコメント`} className="mt-2 space-y-1 text-sm">
                      {exam.comments.map((c) => (
                        <li key={`${c.attemptNumber}-${c.taskOrder}`} className="whitespace-pre-wrap">
                          <span className="text-xs text-muted">
                            {exam.attempts.length > 1 && `${c.attemptNumber}回目 ・ `}
                            {c.taskOrder + 1}. {c.taskTitle}：
                          </span>{' '}
                          {c.comment}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="演習" meta={`${practices.length}件`}>
          {practices.length === 0 ? (
            <p className="text-sm text-muted">このクラスの演習はまだありません。</p>
          ) : (
            <ul className="space-y-3">
              {practices.map((set) => (
                <li key={set.id} className="card">
                  <ItemHeading item={set} to={`/teacher/exams/${set.id}/practice-stats?${search}`} />
                  <ul aria-label={`${set.title}の問題ごとの状況`} className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {set.tasks.map((t) => (
                      <li key={t.order} className={t.solved ? 'text-success' : t.submissionCount > 0 ? 'text-danger' : 'text-muted'}>
                        {t.order + 1}. {t.title}：
                        {t.solved ? '✓ 正解' : t.submissionCount > 0 ? '✗ 未正解' : '未着手'}
                        {t.submissionCount > 0 && `（${t.submissionCount}回）`}
                      </li>
                    ))}
                  </ul>
                  {(set.cell.signals.length > 0 || set.cell.signalReview) && (
                    <div className="mt-2">
                      <SignalList signals={set.cell.signals} review={set.cell.signalReview} label={`${set.title}の気になる点`} />
                      <ReviewNote note={set.cell.signalReview?.note} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </main>
    </div>
  );
}

function ReviewNote({ note }: { note: string | undefined }) {
  if (!note) return null;
  return (
    <p className="mt-1 whitespace-pre-wrap text-xs">
      <span className="text-muted">確認のメモ（教員だけ）：</span>
      {note}
    </p>
  );
}

function ItemHeading({ item, to }: { item: CourseStudentItem; to: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <h3 className="min-w-0 flex-1 font-bold">
        <Link to={to} className="link">
          {item.title}
        </Link>
        {!item.published && <span className="badge ml-2 text-xs">非公開</span>}
      </h3>
      <span className="tabular-nums">
        <GradeCell item={item} cell={item.cell} />
      </span>
      <span className="text-xs text-muted">クラス平均 {item.averageRate === null ? NO_VALUE : `${item.averageRate}%`}</span>
      <span className="text-xs text-muted">最終提出 {formatDateTime(item.cell.lastSubmittedAt)}</span>
    </div>
  );
}
