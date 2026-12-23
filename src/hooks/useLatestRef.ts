import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * A ref holding the value of the last committed render, for code that runs
 * outside rendering (event listeners, timers, code after an `await`). Written
 * in a layout effect, so it is current before any `useEffect` runs. Call it
 * above the effects that read it.
 */
export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
