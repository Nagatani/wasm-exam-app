import { useState } from 'react';

/**
 * Calls `onChange` while rendering when `value` differs from the previous
 * render's (never on the first one), to reset state that belongs to the old
 * value: another task opened on the same page, say. React renders again before
 * showing anything, so the old state never appears next to the new value, which
 * a `setState` in an effect would let happen. `onChange` may only set state of
 * the calling component; refs and other side effects belong in an effect.
 */
export function useOnChange<T extends string | number | boolean | null | undefined>(
  value: T,
  onChange: (value: T) => void,
): void {
  const [previous, setPrevious] = useState(value);
  if (!Object.is(previous, value)) {
    setPrevious(value);
    onChange(value);
  }
}
