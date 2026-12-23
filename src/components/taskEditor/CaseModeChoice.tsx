import { useId } from 'react';

// What a template or an AI draft does with the test cases already there.
export type CaseMode = 'replace' | 'append';

export function CaseModeChoice({
  existing,
  value,
  onChange,
}: {
  // How many there are.
  existing: number;
  value: CaseMode;
  onChange: (mode: CaseMode) => void;
}) {
  const name = useId();
  return (
    <fieldset className="mb-3 space-y-1 text-sm">
      <legend className="mb-1 font-bold">いまあるテストケース（{existing}件）</legend>
      {(
        [
          ['replace', '新しいものに置き換える（いまあるものは削除されます）'],
          ['append', '残して、後ろに追加する'],
        ] as const
      ).map(([mode, label]) => (
        <label key={mode} className="flex items-start gap-2">
          <input
            type="radio"
            name={name}
            className="mt-0.5"
            checked={value === mode}
            onChange={() => onChange(mode)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
