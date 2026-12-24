import type { LowFilter } from '../../lib/courseGradesView';
import { NumberInput } from '../NumberInput';

/** 「得点率が [60] % 未満の試験が [1] 件以上」: a checkbox, its numbers shown once it is on. */
export function LowFilterControl({
  label,
  before,
  of,
  initial,
  value,
  onChange,
}: {
  label: string;
  before: string;
  of: string;
  initial: LowFilter;
  value: LowFilter | null;
  onChange: (value: LowFilter | null) => void;
}) {
  return (
    <span className="flex flex-wrap items-center gap-1 text-xs">
      <label className="flex items-center gap-1">
        <input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? initial : null)} />
        {label}
      </label>
      {value && (
        <span>
          （{before}{' '}
          <NumberInput
            aria-label={`${label}：何％未満か`}
            className="input input--sm w-16"
            integer
            min={1}
            max={100}
            value={value.under}
            onValueChange={(under) => onChange({ ...value, under })}
          />{' '}
          % 未満{of}{' '}
          <NumberInput
            aria-label={`${label}：何件以上か`}
            className="input input--sm w-16"
            integer
            min={1}
            max={100}
            value={value.count}
            onValueChange={(count) => onChange({ ...value, count })}
          />{' '}
          件以上）
        </span>
      )}
    </span>
  );
}
