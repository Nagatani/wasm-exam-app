import { objectiveSummary, type TaskFigure } from '../../lib/examResultsView';
import { NO_VALUE } from '../../lib/noValue';
import type { ResultObjective } from '../../types/exam';

/**
 * ねらい別の達成状況 of an exam or practice set (teachers only); nothing for
 * one without 学習のねらい. `scored`: the tasks' points were graded (exams).
 */
export function ObjectiveTable({
  objectives,
  tasks,
  scored,
}: {
  objectives: ResultObjective[];
  tasks: TaskFigure[];
  scored: boolean;
}) {
  if (objectives.length === 0) return null;
  const percent = (rate: number | null) => (rate === null ? NO_VALUE : `${Math.round(rate * 100)}%`);
  return (
    <div className="card card--compact">
      <div className="card__header">
        <h3 className="card__title">ねらい別の達成状況</h3>
        <span className="card__meta">対応する問題の平均。1問だけのねらいは、目安として見てください</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted">
            <tr>
              <th scope="col" className="py-1 pr-3 text-left">学習のねらい</th>
              <th scope="col" className="px-3 py-1 text-left">問題</th>
              <th scope="col" className="whitespace-nowrap px-3 py-1 text-right">正解した生徒</th>
              {scored && <th scope="col" className="whitespace-nowrap px-3 py-1 text-right">平均得点率</th>}
            </tr>
          </thead>
          <tbody>
            {objectiveSummary(objectives, tasks).map((o) => (
              <tr key={o.id} className="border-t border-faint">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                  {o.unit && <span className="font-bold">{o.unit}：</span>}
                  {o.description}
                </th>
                <td className="px-3 py-1.5">{o.numbers.length ? o.numbers.join('、') : 'なし'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{percent(o.solvedRate)}</td>
                {scored && <td className="px-3 py-1.5 text-right tabular-nums">{percent(o.scoreRate)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
