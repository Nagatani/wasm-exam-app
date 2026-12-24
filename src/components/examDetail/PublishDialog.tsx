import { Fragment } from 'react';
import { formatDayTime } from '../../lib/datetime';
import type { CourseSummary } from '../../types/course';
import type { ExamDetail } from '../../types/exam';
import { ConfirmDialog } from '../ConfirmDialog';

/** What publishing means — who gets it and when — before it is saved. */
export function PublishDialog({
  exam,
  course,
  errorCount,
  warningCount,
  onConfirm,
  onCancel,
}: {
  // As the form has it.
  exam: ExamDetail;
  course: CourseSummary | undefined;
  errorCount: number;
  warningCount: number;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const practice = exam.mode === 'PRACTICE';
  const rows: [string, string, boolean?][] = [
    exam.courseId
      ? ['対象', `${course?.name ?? 'クラス'}（受講者 ${course?.enrollmentCount ?? '?'} 名）`, course?.enrollmentCount === 0]
      : ['対象', 'クラスの指定なし（すべての生徒に公開されます）', true],
    ['開始', exam.opensAt ? formatDayTime(exam.opensAt) : practice ? '公開と同時に取り組めます' : '公開と同時に受験できます'],
    practice
      ? ['目安の期限', exam.dueAt ? formatDayTime(exam.dueAt) : 'なし']
      : ['受付終了', exam.closesAt ? formatDayTime(exam.closesAt) : 'なし（非公開にするまで受験できます）'],
    ...(practice ? [] : ([['制限時間', `${exam.timeLimitMinutes} 分`]] as [string, string][])),
    ['問題', `${exam.tasks.length} 問 ・ 合計 ${exam.tasks.reduce((sum, t) => sum + t.points, 0)} 点`, exam.tasks.length === 0],
    [
      '公開前チェック',
      errorCount + warningCount === 0 ? '問題なし' : `⚠ 要修正 ${errorCount} 件 ・ △ 注意 ${warningCount} 件`,
      errorCount > 0,
    ],
  ];
  return (
    <ConfirmDialog
      open
      tone="primary"
      title={practice ? '演習を公開' : '試験を公開'}
      message="次の内容で公開します。"
      confirmLabel="公開する"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <dl className="well mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 p-3 text-sm">
        {rows.map(([term, text, attention]) => (
          <Fragment key={term}>
            <dt className="text-muted">{term}</dt>
            <dd className={attention ? 'font-bold text-danger' : ''}>{text}</dd>
          </Fragment>
        ))}
      </dl>
    </ConfirmDialog>
  );
}
