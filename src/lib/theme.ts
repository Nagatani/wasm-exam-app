/**
 * The app's color themes, from lightest to darkest. Each id is the value of
 * `<html data-theme>` (palettes in src/styles/tokens.css), of the stored
 * choice, and the key of its editor theme (src/runner/monacoThemes.ts).
 */
export const THEMES = [
  { id: 'white', label: 'ホワイト' },
  { id: 'light', label: 'ライト' },
  { id: 'dark', label: 'ダーク' },
  { id: 'black', label: 'ブラック' },
] as const;

export type Theme = (typeof THEMES)[number]['id'];

export const DEFAULT_THEME: Theme = 'white';

/** The stored choice as a theme; anything unknown (or nothing) is the default. */
export function parseTheme(stored: string | null): Theme {
  return THEMES.find((t) => t.id === stored)?.id ?? DEFAULT_THEME;
}
