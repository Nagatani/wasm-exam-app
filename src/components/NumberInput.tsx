import { useState, type InputHTMLAttributes } from 'react';
import { parseNumberInput, type NumberInputRule } from '../lib/numberInput';

// A number field that keeps what's typed (so it can be cleared and retyped)
// and hands the form only valid values (lib/numberInput). On blur an invalid
// text snaps back to the last valid value.
export function NumberInput({
  value,
  onValueChange,
  integer,
  min,
  max,
  exclusiveMin,
  ...rest
}: {
  value: number;
  onValueChange: (value: number) => void;
} & NumberInputRule &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max'>) {
  const [text, setText] = useState<string | null>(null);
  const rule = { integer, min, max, exclusiveMin };
  const invalid = text !== null && parseNumberInput(text, rule) === null;
  return (
    <input
      {...rest}
      type="number"
      inputMode={integer ? 'numeric' : 'decimal'}
      step={integer ? 1 : 'any'}
      min={min}
      max={max}
      aria-invalid={invalid || undefined}
      value={text ?? String(value)}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = parseNumberInput(e.target.value, rule);
        if (parsed !== null) onValueChange(parsed);
      }}
      onBlur={(e) => {
        setText(null);
        rest.onBlur?.(e);
      }}
    />
  );
}
