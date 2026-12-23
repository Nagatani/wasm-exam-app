import { useState } from 'react';
import { NumberInput } from '../NumberInput';

/** A task's 配点 in the exam's task list, saved on Enter or on leaving the field. */
export function TaskPointsInput({
  title,
  points,
  onSave,
}: {
  title: string;
  points: number;
  onSave: (points: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  return (
    <label className="flex shrink-0 items-center gap-1 text-sm text-muted">
      <NumberInput
        integer
        min={0}
        max={10000}
        aria-label={`「${title}」の配点`}
        className="input input--sm w-20"
        value={draft ?? points}
        onValueChange={setDraft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          if (draft !== null && draft !== points) onSave(draft);
          setDraft(null);
        }}
      />
      点
    </label>
  );
}
