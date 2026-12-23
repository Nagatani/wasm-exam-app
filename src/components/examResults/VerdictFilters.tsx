import { VERDICT_FILTER_LABEL, type ResultFilters, type VerdictFilter } from '../../lib/examResultsView';
import type { TaskResultColumn } from '../../types/exam';

/** The task × verdict filter, shared by 成績 and 提出の確認 (`set` patches the URL). */
export function VerdictFilters({
  tasks,
  filters,
  set,
  anyTask = false,
  verdicts,
}: {
  tasks: TaskResultColumn[];
  filters: ResultFilters;
  set: (patch: Record<string, string>) => void;
  // Offers すべての問題; otherwise one task is always chosen.
  anyTask?: boolean;
  verdicts: VerdictFilter[];
}) {
  return (
    <>
      <select
        aria-label="問題で絞り込み"
        className="input input--sm max-w-xs"
        value={filters.taskId}
        onChange={(e) => set({ task: e.target.value })}
      >
        {anyTask && <option value="">すべての問題</option>}
        {tasks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.order + 1}. {t.title}
          </option>
        ))}
      </select>
      <select
        aria-label="判定で絞り込み"
        className="input input--sm"
        value={filters.verdict}
        onChange={(e) => set({ verdict: e.target.value === 'all' ? '' : e.target.value })}
      >
        {verdicts.map((v) => (
          <option key={v} value={v}>
            {VERDICT_FILTER_LABEL[v]}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-1 text-xs">
        <input
          type="checkbox"
          checked={filters.uncommented}
          onChange={(e) => set({ uncommented: e.target.checked ? '1' : '' })}
        />
        コメントなしだけ
      </label>
    </>
  );
}
