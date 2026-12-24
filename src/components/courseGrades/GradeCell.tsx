import { cellNote, cellRate } from '../../lib/courseGradesView';
import { SignalBadges } from '../AttemptSignals';
import type { CourseGradeCell, CourseGradeItem } from '../../types/course';

/** One student's figure for one exam (rate and points) or practice set (solved tasks). */
export function GradeCell({ item, cell }: { item: CourseGradeItem; cell: CourseGradeCell }) {
  const rate = cellRate(item, cell);
  const note = cellNote(item, cell);
  return (
    <>
      {rate !== null &&
        (item.mode === 'EXAM' ? (
          <>
            <span className="font-bold">{rate}%</span>{' '}
            <span className="text-xs text-muted">
              {cell.score}/{item.totalPoints}点
            </span>
          </>
        ) : (
          <>
            <span className="font-bold">{cell.solved}</span>
            <span className="text-xs text-muted">
              {' '}
              / {item.taskCount}問{cell.solvedOnTime !== null && `（期限内 ${cell.solvedOnTime}）`}
            </span>
          </>
        ))}
      {cell.signals.length > 0 && (
        <span className="ml-1">
          <SignalBadges signals={cell.signals} />
        </span>
      )}
      {note && <span className={`text-xs text-muted ${rate === null ? '' : 'ml-1'}`}>{note}</span>}
    </>
  );
}
