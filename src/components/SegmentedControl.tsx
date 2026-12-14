/**
 * A joined row of toggle buttons choosing one value (list filters, input
 * formats). Each button is aria-pressed; styled by `.segmented`.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  // The group's accessible name.
  label: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="segmented">
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className="segmented__button"
        >
          {text}
        </button>
      ))}
    </div>
  );
}
