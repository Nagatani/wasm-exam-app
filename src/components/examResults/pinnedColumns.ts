import type { CSSProperties } from 'react';

// The student columns that stay in view (.data-table__pin). Each needs the
// width of those before it, so all but the last have a fixed one.
export const TOGGLE_WIDTH = '2.75rem';
export const NUMBER_WIDTH = '7.5rem';
export const NAME_LEFT = `calc(${TOGGLE_WIDTH} + ${NUMBER_WIDTH})`;

/** A pinned cell's offset from the left (undefined = not pinned). */
export function pinStyle(left: string | undefined, width?: string): CSSProperties | undefined {
  if (left === undefined) return undefined;
  return { '--pin': left, ...(width && { width, minWidth: width, maxWidth: width }) } as CSSProperties;
}
